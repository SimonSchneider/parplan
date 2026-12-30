import { useState } from "preact/hooks";
import { PARENTS, stateAt, swedishDate, topupMonthsAt, type Child, type Pi, type State } from "../plan/calc.ts";
import { addYears, parseDate, toYMD } from "../plan/dates.ts";
import { saveState } from "../plan/model.ts";
import { daysFor, DOUBLE_DAYS, reservedFor, SAVE_UNTIL_AGE, saveable } from "../plan/rules.ts";
import { useApp } from "../ui/context.tsx";
import { Link } from "../ui/router.tsx";
import { Icon, parseNumber, Sheet } from "../ui/widgets.tsx";
import type { PlanView } from "./usePlan.ts";

/** What was used on a certain day, for the plan to count from there. */
export function CurrentState({ plan }: { plan: PlanView }) {
  const [editing, setEditing] = useState(false);
  const { data, canEdit } = plan;
  const { from } = data;
  if (!from && !canEdit) return null;
  return (
    <section aria-label="Nuläge">
      <div class="with-action">
        <h2>Nuläge</h2>
        {canEdit && (
          <button type="button" class="small" onClick={() => setEditing(true)}>
            <Icon name={from ? "edit" : "plus"} /> {from ? "Ändra" : "Ange nuläget"}
          </button>
        )}
      </div>
      {from ? (
        <>
          <p class="hint">Dagarna räknas från {swedishDate(from)}. Det som är tidigare i planen är bara till för minnet. Före dess hade ni tagit ut:</p>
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
              {data.children.flatMap((c) =>
                (["sjuk", "lagsta"] as const).map((level) => (
                  <tr key={c.id + level}>
                    <th>
                      {data.children.length > 1 && `${c.name}: `}
                      {level === "sjuk" ? "Sjukpenningnivå" : "Lägstanivå"}
                    </th>
                    {PARENTS.map((pi) => (
                      <td key={pi}>{c.state?.used[pi][level] ?? 0}</td>
                    ))}
                  </tr>
                )),
              )}
              {data.children
                .filter((c) => PARENTS.some((pi) => topupsFor(plan, pi, c).length > 0))
                .map((c) => (
                  <tr key={`${c.id}topup`}>
                    <th>
                      {data.children.length > 1 && `${c.name}: `}Föräldralön <small>månader före {monthBefore(from)}</small>
                    </th>
                    {PARENTS.map((pi) => (
                      <td key={pi}>{topupsFor(plan, pi, c).map((t) => topupMonthsAt(data, plan.result.months, pi, t, from)).join(" + ") || "–"}</td>
                    ))}
                  </tr>
                ))}
            </tbody>
          </table>
        </>
      ) : (
        <p class="hint">Har ni redan tagit ut dagar? Ange hur många ni har använt fram till ett visst datum, så räknar planen därifrån.</p>
      )}
      {editing && <StateSheet plan={plan} onClose={() => setEditing(false)} />}
    </section>
  );
}

const topupsFor = ({ data }: PlanView, pi: Pi, child: Child) => data.parents[pi].topups.filter((t) => t.child === child.id);

/** Top-ups go by whole months, so the one with the date in it isn't used yet. */
const monthBefore = (date: string): string => parseDate(date)!.toLocaleDateString("sv-SE", { month: "long", year: "numeric" });

const MOST_MONTHS = 36;

interface Count {
  label: string;
  max: number;
  value: number;
  set: (state: State, n: number) => void;
}

/** What to ask for about a child. Days taken together and since the fourth birthday only matter for some. */
function countsOf(child: Child, state: State, date: string, names: string[]): Count[][] {
  const total = daysFor(child.births);
  const born = parseDate(child.birthDate);
  const most = total.sjuk - reservedFor(born?.getFullYear() ?? 9999);
  const more: Count[] = [];
  if (child.births <= 1) more.push({ label: "Varav dubbeldagar", max: DOUBLE_DAYS, value: state.double, set: (s, n) => (s.double = n) });
  if (born && date > toYMD(addYears(born, SAVE_UNTIL_AGE))) more.push({ label: "Varav efter 4-årsdagen, ni båda", max: saveable(child.births), value: state.since4, set: (s, n) => (s.since4 = n) });
  return [
    ...PARENTS.map((pi) => [
      { label: `${names[pi]}, sjukpenningnivå`, max: most, value: state.used[pi].sjuk, set: (s: State, n: number) => (s.used[pi].sjuk = n) },
      { label: `${names[pi]}, lägstanivå`, max: total.lagsta, value: state.used[pi].lagsta, set: (s: State, n: number) => (s.used[pi].lagsta = n) },
    ]),
    more,
  ].filter((row) => row.length > 0);
}

function StateSheet({ plan, onClose }: { plan: PlanView; onClose: () => void }) {
  const { store, row, data } = plan;
  const { toast } = useApp();
  const [date, setDate] = useState(data.from ?? toYMD(new Date()));
  // What someone typed, by child and field. The rest follows from the plan and the date.
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const valid = parseDate(date) !== undefined;
  const states = valid ? stateAt(data, date) : new Map<string, State>();
  const names = data.parents.map((p) => p.name);
  const topupCounts = (child: Child) =>
    PARENTS.flatMap((pi) =>
      topupsFor(plan, pi, child).map((t) => ({ id: t.id!, label: `${names[pi]}, föräldralön ${t.pct} %`, hint: `Månader före ${monthBefore(date)}, av högst ${t.months}`, value: topupMonthsAt(data, plan.result.months, pi, t, date) })),
    );
  const read = (key: string, max: number, otherwise: number): number | undefined => {
    const text = typed[key];
    if (text === undefined) return otherwise;
    const n = text.trim() === "" ? 0 : parseNumber(text);
    return n === undefined || n < 0 || n > max ? undefined : n;
  };
  const input = (key: string, label: string, value: number, hint?: string) => (
    <label class="field" key={key}>
      <span>{label}</span>
      <input
        inputMode="numeric"
        autocomplete="off"
        value={typed[key] ?? `${value}`}
        onInput={(e) => {
          setTyped({ ...typed, [key]: e.currentTarget.value });
          setError(undefined);
        }}
      />
      {hint && <small>{hint}</small>}
    </label>
  );
  const save = () => {
    if (!valid) return setError("Ange vilket datum det gäller.");
    const topups = new Map<string, number>();
    for (const child of data.children) {
      const refuse = (label: string, max: number) => setError(`${child.name}, ${label}: ange ett antal från 0 till ${max}.`);
      const state = states.get(child.id)!;
      for (const c of countsOf(child, state, date, names).flat()) {
        const n = read(`${child.id} ${c.label}`, c.max, c.value);
        if (n === undefined) return refuse(c.label, c.max);
        c.set(state, n);
      }
      for (const t of topupCounts(child)) {
        const n = read(t.id, MOST_MONTHS, t.value);
        if (n === undefined) return refuse(t.label, MOST_MONTHS);
        topups.set(t.id, n);
      }
    }
    saveState(store, row.id, date, states, topups);
    onClose();
  };
  const remove = () => {
    const before = row.stateDate;
    store.update(row, { stateDate: "" });
    toast({ text: "Nuläget är borttaget. Hela planen räknas igen.", action: { label: "Ångra", run: () => store.update(row, { stateDate: before }) } });
    onClose();
  };
  return (
    <Sheet title="Nuläge" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <label class="field">
          <span>Räkna från och med</span>
          <input
            type="date"
            value={date}
            onInput={(e) => {
              setDate(e.currentTarget.value);
              setError(undefined);
            }}
          />
        </label>
        <p class="hint">Ange alla dagar som är uttagna före det datumet. Vi har fyllt i vad planen säger, så jämför med Mina sidor hos Försäkringskassan. Avrunda delar av dagar till hela.</p>
        {data.children.map((child) => {
          const state = states.get(child.id);
          return (
            state && (
              <fieldset class="group" key={child.id}>
                <legend>{child.name}</legend>
                {countsOf(child, state, date, names).map((pair) => (
                  <div class="pair" key={pair[0]!.label}>
                    {pair.map((c) => input(`${child.id} ${c.label}`, c.label, c.value))}
                  </div>
                ))}
                {topupCounts(child).length > 0 && <div class="pair hinted">{topupCounts(child).map((t) => input(t.id, t.label, t.value, t.hint))}</div>}
              </fieldset>
            )
          );
        })}
        {data.children.some((c) => c.births <= 1) && <p class="hint">Dubbeldagar är dagar då ni båda fick föräldrapenning för samma barn. Räkna varje sådan dag en gång här, och hos var och en ovanför.</p>}
        {data.children.length > 0 && !data.parents.some((p) => p.topups.length > 0) && (
          <p class="hint">
            Får någon av er föräldralön från arbetsgivaren? Lägg till den under <Link href={`/plans/${row.id}/family`}>Familj</Link> först, så kan ni ange hur många månader som är använda.
          </p>
        )}
        {error && (
          <p class="error" role="alert">
            {error}
          </p>
        )}
        <div class="buttons">
          {data.from && (
            <button type="button" class="danger" onClick={remove}>
              Ta bort
            </button>
          )}
          <button type="submit" class="primary">
            Spara
          </button>
        </div>
      </form>
    </Sheet>
  );
}
