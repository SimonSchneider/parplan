import { useState } from "preact/hooks";
import { genitive, lateDays, PARENTS, suggestedFrom, suggestYears, swedishDate, vacationYears, type Child, type Pool, type SuggestedYear, type YearPart, type YearPartKind } from "../plan/calc.ts";
import { addDays, addYears, isPlanYear, parseDate, toYMD } from "../plan/dates.ts";
import { goalsOf } from "../plan/model.ts";
import { dailyRate, LAGSTA, LAST_AGE, SAVE_UNTIL_AGE, saveable } from "../plan/rules.ts";
import { useApp } from "../ui/context.tsx";
import { count, formatNumber, Icon, NumberField, Sheet, TextField } from "../ui/widgets.tsx";
import { CurrentState } from "./CurrentState.tsx";
import type { PlanView } from "./usePlan.ts";

/** The days for each child: used, reserved and left, and when to use the rest. */
export function DaysLeft({ plan }: { plan: PlanView }) {
  const { result, data, store, row, schedule } = plan;
  const { toast } = useApp();
  const [adding, setAdding] = useState(false);
  const goals = goalsOf(store, row.id);
  const years = suggestYears(schedule, result);
  const most = Math.max(1, ...years.map((y) => y.planned + y.days));
  const names = new Map(data.children.map((c) => [c.id, c.name]));
  if (data.children.length === 0) return <p class="empty">Lägg till ett barn under Familj, så visas dagarna här.</p>;
  return (
    <div class="columns">
      <div>
        {result.pools.map((p) => (
          <Balance key={p.child.id} pool={p} plan={plan} />
        ))}
        <CurrentState plan={plan} />
      </div>
      <div>
        <section>
          <h2>Dagar per år</h2>
          <p class="hint lead">Det som finns i planen, och ett förslag på hur resten kan spridas jämnt. De dagar som går ut först föreslås först.</p>
          <FixedUntil plan={plan} />
          <Split years={years} plan={plan} />
          <ul class="bars years">
            {years.map((y) => (
              <Year key={y.year} year={y} most={most} plan={plan} />
            ))}
          </ul>
        </section>
        <section>
          <div class="with-action">
            <h2>Egna mål</h2>
            {plan.canEdit && (
              <button type="button" class="small" onClick={() => setAdding(true)}>
                <Icon name="plus" /> Lägg till
              </button>
            )}
          </div>
          {goals.length === 0 && <p class="hint">Vill ni spara dagar till ett visst år, till exempel en lång sommar? Sätt ett mål, så fördelas resten på de andra åren.</p>}
          <ul class="rows">
            {goals.map((g) => (
              <li key={g.id}>
                <span>
                  {g.year}: {count(g.days ?? 0, "dag", "dagar")}
                  <small>{names.get(g.child ?? "") ?? "Barnet är borttaget"}
                    {data.fixedUntil && (g.year ?? 0) < suggestedFrom(schedule).getFullYear() && ". Räknas inte, eftersom förslaget börjar senare."}
                  </small>
                </span>
                {plan.canEdit && (
                  <button
                    type="button"
                    class="icon-button quiet"
                    aria-label={`Ta bort målet för ${g.year}`}
                    onClick={() => {
                      store.remove(g);
                      toast({ text: "Målet är borttaget", action: { label: "Ångra", run: () => store.restore(g) } });
                    }}
                  >
                    <Icon name="trash" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
        <Vacation plan={plan} />
      </div>
      {adding && <GoalSheet plan={plan} onClose={() => setAdding(false)} />}
    </div>
  );
}

/** Until when the plan is settled, which is when the suggestion takes over. */
function FixedUntil({ plan }: { plan: PlanView }) {
  const { store, row, schedule, result, data, canEdit } = plan;
  const { toast } = useApp();
  const { fixedUntil } = data;
  const from = toYMD(suggestedFrom(schedule));
  const hint = !fixedUntil
    ? `Utan datum läggs förslaget efter den sista lediga dagen i planen, från ${swedishDate(from)}.`
    : from === toYMD(addDays(parseDate(fixedUntil)!, 1))
      ? `Förslaget börjar ${swedishDate(from)}. Det ni har planerat senare än så räknas ändå som planerat.`
      : `Förslaget börjar ${swedishDate(from)}, eftersom det inte lägger dagar före ${data.from === from ? "nuläget" : "i dag"}.`;
  return (
    <>
      <div class="fixed-until">
        <TextField label="Planen är klar till och med" type="date" value={fixedUntil ?? ""} disabled={!canEdit} onSave={(date) => (date === "" || parseDate(date)) && store.update(row, { fixedUntil: date })} />
        {fixedUntil && canEdit && (
          <button
            type="button"
            class="small"
            onClick={() => {
              store.update(row, { fixedUntil: "" });
              toast({ text: "Datumet är borttaget", action: { label: "Ångra", run: () => store.update(row, { fixedUntil }) } });
            }}
          >
            Ta bort datumet
          </button>
        )}
      </div>
      <p class="hint">{hint}</p>
      <ul class="issues">
        {lateDays(schedule, result).map(({ child, days, age, deadline }) => (
          <li key={`${child.id} ${age}`} class="warn">
            <Icon name="alert" />
            <div>
              <strong>
                {count(days, "dag", "dagar")} för {child.name} hinner inte tas ut
              </strong>
              <p>
                {child.name} fyller {age} den {swedishDate(toYMD(deadline))}. {age === SAVE_UNTIL_AGE ? `Då får högst ${saveable(child.births)} dagar vara kvar, och resten försvinner.` : "Därefter kan inga dagar tas ut."} Välj ett tidigare datum, eller planera in dagarna.
              </p>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

function Vacation({ plan: { schedule, result, data } }: { plan: PlanView }) {
  const years = vacationYears(schedule, result.months);
  return (
    <section>
      <h2 id="vacation">Semester per år</h2>
      <p class="hint lead">
        {years.length > 0
          ? "Semesterdagar i kalendern, utan helger och röda dagar. Åren går från april till mars. Semester tar inga föräldradagar."
          : "Lägg in semester i kalendern, så ser ni här hur många semesterdagar det blir varje år."}
      </p>
      {years.length > 0 && (
        <table class="numbers" aria-labelledby="vacation">
          <thead>
            <tr>
              <td />
              {PARENTS.map((p) => (
                <th key={p}>
                  <i class={`dot p${p}`} /> {data.parents[p].name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {years.map((y) => (
              <tr key={y.year}>
                <th>
                  april {y.year} – mars {y.year + 1}
                </th>
                {PARENTS.map((p) => (
                  <td key={p}>{y.vacation[p]}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** Each child has a color, by its place in the family. The fourth and on are gray, and named like the others. */
const colorOf = (children: Child[], id: string): string => `c${Math.min(3, children.findIndex((c) => c.id === id))}`;
const monthOf = (date: Date): string => date.toLocaleDateString("sv-SE", { month: "long", year: "numeric" });

const KINDS: Record<YearPartKind, string> = { planned: "i planen", goal: "ert mål", before4: `förslag före ${SAVE_UNTIL_AGE} år`, saved: `förslag efter ${SAVE_UNTIL_AGE} år` };

/** What the days of the years consist of, and why the suggestion puts them there. Also the legend. */
function Split({ years, plan }: { years: SuggestedYear[]; plan: PlanView }) {
  const { children } = plan.data;
  const parts = years.flatMap((y) => y.parts);
  const sum = (child: Child, kind: YearPartKind) => parts.reduce((n, p) => (p.child === child.id && p.kind === kind ? n + p.days : n), 0);
  // While one child has days that can't be saved, the saved ones of the others wait.
  const last = children
    .filter((c) => sum(c, "before4") > 0)
    .sort((a, b) => a.birthDate.localeCompare(b.birthDate))
    .at(-1);
  return (
    <div class="split">
      {children.map((c) => {
        const born = parseDate(c.birthDate);
        if (!born || !parts.some((p) => p.child === c.id)) return null;
        const rows: { kind: YearPartKind; label: string; why?: string }[] = [
          { kind: "planned", label: "I planen" },
          { kind: "goal", label: "Era mål" },
          { kind: "before4", label: `Förslag före 4-årsdagen, ${monthOf(addYears(born, SAVE_UNTIL_AGE))}`, why: `Högst ${saveable(c.births)} dagar får sparas längre än så.` },
          {
            kind: "saved",
            label: `Förslag därefter, till ${monthOf(addYears(born, LAST_AGE))}`,
            why: last && last.birthDate > c.birthDate ? `Väntar till ${genitive(last.name)} 4-årsdag, eftersom ${last.name} har dagar som måste tas ut före den.` : `Kan tas ut tills ${c.name} fyller ${LAST_AGE}.`,
          },
        ];
        return (
          <div key={c.id}>
            <h3>{c.name}</h3>
            <dl>
              {rows
                .filter((r) => sum(c, r.kind) > 0)
                .map((r) => (
                  <div key={r.kind}>
                    <dt>
                      <i class={`dot part ${r.kind} ${colorOf(children, c.id)}`} />
                      <span>
                        {r.label}
                        {r.why && <small>{r.why}</small>}
                      </span>
                    </dt>
                    <dd>{sum(c, r.kind)}</dd>
                  </div>
                ))}
            </dl>
          </div>
        );
      })}
    </div>
  );
}

function Year({ year: y, most, plan }: { year: SuggestedYear; most: number; plan: PlanView }) {
  const { children } = plan.data;
  const nameOf = (id: string) => children.find((c) => c.id === id)!.name;
  const look = (p: YearPart) => `part ${p.kind} ${colorOf(children, p.child)}`;
  const birthdays = children.flatMap((c) => {
    const born = parseDate(c.birthDate);
    return [SAVE_UNTIL_AGE, LAST_AGE].filter((age) => born && born.getFullYear() + age === y.year).map((age) => `${c.name} fyller ${age} i ${born!.toLocaleDateString("sv-SE", { month: "long" })}`);
  });
  return (
    <li>
      <span>{y.year}</span>
      <div>
        <div class="bar" aria-hidden="true">
          {y.parts.map((p) => (
            <i key={`${p.child} ${p.kind}`} class={look(p)} title={`${nameOf(p.child)}, ${KINDS[p.kind]}: ${p.days}`} style={{ width: `${(p.days / most) * 100}%` }} />
          ))}
        </div>
        <ul class="legend">
          {y.parts.map((p) => (
            <li key={`${p.child} ${p.kind}`}>
              <i class={`dot ${look(p)}`} /> {nameOf(p.child)}, {KINDS[p.kind]}: {p.days}
            </li>
          ))}
        </ul>
        {birthdays.map((text) => (
          <small key={text}>{text}</small>
        ))}
      </div>
      <strong>
        {y.planned + y.days}
        {y.fixed && <small> mål</small>}
      </strong>
    </li>
  );
}

function Balance({ pool, plan }: { pool: Pool; plan: PlanView }) {
  const { data } = plan;
  const names = PARENTS.map((pi) => data.parents[pi].name);
  const thisYear = new Date().getFullYear();
  const rate = (dailyRate(data.parents[0].salary, thisYear) + dailyRate(data.parents[1].salary, thisYear)) / 2;
  const sjukLeft = pool.reservedLeft(0) + pool.reservedLeft(1) + pool.sharedLeft();
  const born = parseDate(pool.child.birthDate);
  const parts = [
    ...PARENTS.map((pi) => ({ key: `used${pi}`, class: `p${pi}`, days: pool.used[pi].sjuk, label: `${names[pi]} tar ut` })),
    ...PARENTS.map((pi) => ({ key: `reserved${pi}`, class: `p${pi} reserved`, days: pool.reservedLeft(pi), label: `Kvar, bara för ${names[pi]}` })),
    { key: "shared", class: "left", days: pool.sharedLeft(), label: "Kvar, för vem som helst" },
  ];
  const lagsta = [
    ...PARENTS.map((pi) => ({ key: `used${pi}`, class: `p${pi}`, days: pool.used[pi].lagsta, label: `${names[pi]} tar ut` })),
    { key: "left", class: "left", days: pool.lagstaLeft(), label: "Kvar, för vem som helst" },
  ];
  return (
    <section class="panel" aria-label={`Dagar för ${pool.child.name}`}>
      <h2>{pool.child.name}</h2>
      <p class="hero">
        <strong>{pool.left()}</strong> av {pool.total.sjuk + pool.total.lagsta} dagar kvar
      </p>
      <Stack title={`Sjukpenningnivå, ${pool.total.sjuk} dagar`} total={pool.total.sjuk} parts={parts} />
      <Stack title={`Lägstanivå, ${pool.total.lagsta} dagar à ${LAGSTA} kr`} total={pool.total.lagsta} parts={lagsta} />
      <p class="hint">
        Dagarna som är kvar är värda ungefär {formatNumber(sjukLeft * rate + pool.lagstaLeft() * LAGSTA)} kr före skatt.
        {born && ` De ska vara uttagna innan ${pool.child.name} fyller 12, ${addYears(born, 12).toLocaleDateString("sv-SE", { month: "long", year: "numeric" })}.`}
      </p>
    </section>
  );
}

function Stack(props: { title: string; total: number; parts: { key: string; class: string; days: number; label: string }[] }) {
  const parts = props.parts.filter((p) => p.days > 0);
  const total = Math.max(props.total, parts.reduce((n, p) => n + p.days, 0));
  return (
    <div class="stack">
      <h3>{props.title}</h3>
      <div class="bar thick" aria-hidden="true">
        {parts.map((p) => (
          <i key={p.key} class={p.class} title={`${p.label}: ${p.days}`} style={{ width: `${(p.days / total) * 100}%` }} />
        ))}
      </div>
      <dl>
        {parts.map((p) => (
          <div key={p.key}>
            <dt>
              <i class={`dot ${p.class}`} /> {p.label}
            </dt>
            <dd>{p.days}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function GoalSheet({ plan, onClose }: { plan: PlanView; onClose: () => void }) {
  const { data, store, row } = plan;
  const [child, setChild] = useState(data.children[0]!.id);
  const [year, setYear] = useState<number | null>(new Date().getFullYear() + 1);
  const [days, setDays] = useState<number | null>(20);
  const valid = year !== null && isPlanYear(year) && days !== null && days > 0;
  return (
    <Sheet title="Nytt mål" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return;
          store.create("yearGoal", row.id, { child, year, days, createdAt: Date.now() });
          onClose();
        }}
      >
        {data.children.length > 1 && (
          <label class="field">
            <span>Barn</span>
            <select value={child} onChange={(e) => setChild(e.currentTarget.value)}>
              {data.children.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <div class="pair">
          <label class="field">
            <span>År</span>
            <input type="number" min={2000} max={2100} value={year ?? ""} onInput={(e) => setYear(e.currentTarget.value === "" ? null : Number(e.currentTarget.value))} />
          </label>
          <NumberField label="Dagar" value={days} min={1} max={480} onSave={setDays} />
        </div>
        <div class="buttons">
          <button type="submit" class="primary" disabled={!valid}>
            Lägg till
          </button>
        </div>
      </form>
    </Sheet>
  );
}
