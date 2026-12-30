import { useState } from "preact/hooks";
import { PARENTS, suggestYears, type Pool } from "../plan/calc.ts";
import { addYears, isPlanYear, parseDate } from "../plan/dates.ts";
import { goalsOf } from "../plan/model.ts";
import { dailyRate, LAGSTA } from "../plan/rules.ts";
import { useApp } from "../ui/context.tsx";
import { count, formatNumber, Icon, NumberField, Sheet } from "../ui/widgets.tsx";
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
          <p class="hint lead">Det som är planerat, och ett förslag på hur resten kan spridas jämnt innan dagarna går ut.</p>
          <ul class="legend">
            <li>
              <i class="dot planned" /> Planerat
            </li>
            <li>
              <i class="dot suggested" /> Förslag
            </li>
          </ul>
          <ul class="bars">
            {years.map((y) => (
              <li key={y.year} title={[`${y.planned} planerade`, ...y.sources.map((s) => `${s.child}, ${s.label}: ${s.days}`)].join("\n")}>
                <span>{y.year}</span>
                <div class="bar">
                  <i class="planned" style={{ width: `${(y.planned / most) * 100}%` }} />
                  <i class="suggested" style={{ width: `${(y.days / most) * 100}%` }} />
                </div>
                <strong>
                  {y.planned + y.days}
                  {y.fixed && <small> mål</small>}
                </strong>
              </li>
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
                  <small>{names.get(g.child ?? "") ?? "Barnet är borttaget"}</small>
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
      </div>
      {adding && <GoalSheet plan={plan} onClose={() => setAdding(false)} />}
    </div>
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
