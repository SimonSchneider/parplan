import { useState } from "preact/hooks";
import { both, PARENTS, swedishDate, usualIncome, type Month, type ParentMonth, type Pi } from "../plan/calc.ts";
import { monthName } from "../plan/dates.ts";
import { dailyRate, LAST_KNOWN_YEAR } from "../plan/rules.ts";
import { taxData } from "../plan/tax.ts";
import { Link } from "../ui/router.tsx";
import { count, formatNumber } from "../ui/widgets.tsx";
import type { PlanView } from "./usePlan.ts";

/** What the leave does to the family's income, month by month. */
export function Money({ plan }: { plan: PlanView }) {
  const { data, result, row } = plan;
  const [open, setOpen] = useState<string>();
  const family = `/plans/${row.id}/family`;
  const noSalary = PARENTS.filter((pi) => data.parents[pi].salary <= 0);
  // The month that the count starts in is shown whole.
  const counts = (m: Month) => !data.from || `${m.year}-${String(m.month).padStart(2, "0")}` >= data.from.slice(0, 7);
  const months = result.months.filter(counts);
  const past = result.months.filter((m) => !counts(m));
  if (months.length === 0) return <p class="empty">Lägg till en period under Plan, så visas inkomsten månad för månad här.</p>;
  const net = data.parents.every((p) => p.taxTable);
  const of = (p: ParentMonth) => (net ? p.net! : p.gross);
  const usual = both((pi) => (net ? usualIncome(data.parents[pi]).net! : usualIncome(data.parents[pi]).gross));
  const total = (m: Month) => of(m.parents[0]) + of(m.parents[1]);
  const all = usual[0] + usual[1];
  const lost = both((pi) => months.reduce((n, m) => n + usual[pi] - of(m.parents[pi]), 0));
  const most = Math.max(1, all, ...result.months.map(total));
  const kr = (n: number) => `${formatNumber(n)} kr`;
  const average = months.reduce((n, m) => n + total(m), 0) / months.length;
  const bars = (some: Month[]) => (
    <ul class="bars months-money">
      {some.map((m, i) => {
        const key = `${m.year}-${m.month}`;
        const [a, b] = [of(m.parents[0]), of(m.parents[1])];
        return (
          <li key={key}>
            <button type="button" aria-expanded={open === key} onClick={() => setOpen(open === key ? undefined : key)}>
              <span>
                {monthName(m.month)} {(i === 0 || m.month === 1) && <small>{m.year}</small>}
              </span>
              <span class="bar">
                <i class="p0" title={`${data.parents[0].name}: ${kr(a)}`} style={{ width: `${(a / most) * 100}%` }} />
                <i class="p1" title={`${data.parents[1].name}: ${kr(b)}`} style={{ width: `${(b / most) * 100}%` }} />
                <b style={{ left: `${(all / most) * 100}%` }} title={`Som vanligt: ${kr(all)}`} />
              </span>
              <strong>
                {formatNumber(a + b)}
                {all > 0 && <small>{Math.round(((a + b) / all) * 100)} %</small>}
              </strong>
            </button>
            {open === key && <Details month={m} plan={plan} net={net} />}
          </li>
        );
      })}
    </ul>
  );
  return (
    <div class="money">
      <ul class="tiles">
        <li>
          <span>Hushållet, i snitt</span>
          <strong>{kr(average)}</strong>
          <small>i månaden {net ? "efter" : "före"} skatt</small>
        </li>
        <li>
          <span>Som vanligt</span>
          <strong>{kr(all)}</strong>
          <small>i månaden {net ? "efter" : "före"} skatt</small>
        </li>
        <li>
          <span>Skillnad</span>
          <strong>{kr(-lost[0] - lost[1])}</strong>
          <small>på {count(months.length, "månad", "månader")}</small>
        </li>
      </ul>
      {noSalary.length > 0 && (
        <p class="note">
          Ange lönen för {noSalary.map((pi) => data.parents[pi].name).join(" och ")} under <Link href={family}>Familj</Link> för att få rätt belopp.
        </p>
      )}
      {!net && (
        <p class="note">
          {taxData.failed ? "Skattetabellerna gick inte att hämta, så beloppen är före skatt." : <>Beloppen är före skatt. Välj kommun och församling för er båda under <Link href={family}>Familj</Link> för att se efter skatt.</>}
        </p>
      )}
      <section>
        <h2>Månad för månad</h2>
        <ul class="legend">
          {PARENTS.map((pi) => (
            <li key={pi}>
              <i class={`dot p${pi}`} /> {data.parents[pi].name}
            </li>
          ))}
        </ul>
        {bars(months)}
        {past.length > 0 && (
          <details>
            <summary>
              {count(past.length, "månad", "månader")} före {swedishDate(data.from!)}
            </summary>
            <p class="hint">Bara till för minnet, och räknat med dagens löner. De är inte med i summorna.</p>
            {bars(past)}
          </details>
        )}
      </section>
      <section>
        <h2>Vad det kostar var och en</h2>
        <table class="numbers">
          <thead>
            <tr>
              <td />
              {PARENTS.map((pi) => (
                <th key={pi}>
                  <i class={`dot p${pi}`} /> {data.parents[pi].name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <th>Föräldrapenning per dag, {new Date().getFullYear()}</th>
              {PARENTS.map((pi) => (
                <td key={pi}>{kr(dailyRate(data.parents[pi].salary, new Date().getFullYear()))}</td>
              ))}
            </tr>
            <tr>
              <th>Lägre inkomst under perioden</th>
              {PARENTS.map((pi) => (
                <td key={pi}>{kr(lost[pi])}</td>
              ))}
            </tr>
          </tbody>
        </table>
        <p class="hint">
          Räknat med dagens löner. {months.at(-1)!.year > LAST_KNOWN_YEAR && `Taket för föräldrapenning efter ${LAST_KNOWN_YEAR} är inte bestämt, så samma tak används för senare år. `}
          {net && `Skatten är en uppskattning efter tabellerna för ${taxData.year}. `}
          <Link href="/rules">Så räknar vi</Link>
        </p>
      </section>
    </div>
  );
}

function Details({ month, plan, net }: { month: Month; plan: PlanView; net: boolean }) {
  const line = (label: string, value: (p: ParentMonth, pi: Pi) => number, unit = "") => {
    const values = PARENTS.map((pi) => value(month.parents[pi], pi));
    if (values.every((v) => Math.round(v) === 0)) return null;
    return (
      <tr>
        <th>{label}</th>
        {values.map((v, pi) => (
          <td key={pi}>
            {formatNumber(v)}
            {unit}
          </td>
        ))}
      </tr>
    );
  };
  return (
    <table class="numbers details">
      <thead>
        <tr>
          <td />
          {PARENTS.map((pi) => (
            <th key={pi}>{plan.data.parents[pi].name}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {line("Dagar med föräldrapenning", (p) => p.days)}
        {line("Lediga dagar utan ersättning", (p) => p.unpaid)}
        {line("Lön", (p) => p.salary, " kr")}
        {line("Föräldrapenning", (p) => p.benefit, " kr")}
        {line("Föräldralön från arbetsgivaren", (p) => p.topup, " kr")}
        {net && line("Skatt", (p) => p.net! - p.gross, " kr")}
      </tbody>
    </table>
  );
}
