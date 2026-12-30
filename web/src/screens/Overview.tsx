import { useState } from "preact/hooks";
import { both, genitive, PARENTS, Schedule, swedishDate, type Issue, type PlanData, type Rest } from "../plan/calc.ts";
import { addDays, addMonths, addYears, daysBetween, monthName, parseDate, toYMD } from "../plan/dates.ts";
import { asPi, asRest, childrenOf, hasOwnLeave, periodsOf, type PeriodFields } from "../plan/model.ts";
import type { Row } from "../sync/store.ts";
import { useApp } from "../ui/context.tsx";
import { Link } from "../ui/router.tsx";
import { count, Icon, Segments, Sheet } from "../ui/widgets.tsx";
import type { PlanView } from "./usePlan.ts";

/** Who is at home when, and what to think of. */
export function Overview({ plan }: { plan: PlanView }) {
  const [editing, setEditing] = useState<Row<"rule"> | "new">();
  const { store, row, data, result } = plan;
  const periods = periodsOf(store, row.id);
  const names = new Map(data.children.map((c) => [c.id, c.name]));
  const { from } = data;
  const planned = both((pi) => result.pools.reduce((n, p) => n + p.planned(pi), 0));
  const past = periods.filter((p) => from && parseDate(p.end) && p.end < from);
  const card = (p: Row<"rule">) => {
    const pi = asPi(p.parent);
    return (
      <li key={p.id}>
        <button type="button" class={`card period p${pi}`} disabled={!plan.canEdit} onClick={() => setEditing(p)}>
          <strong>
            {data.parents[pi].name}
            {names.has(p.child ?? "") ? ` med ${names.get(p.child!)}` : " – välj barn"}
          </strong>
          <span>{dates(p.start, p.end)}</span>
          <span>
            {perWeek(p.daysPerWeek ?? 7)}
            {(p.daysPerWeek ?? 7) < 5 && <small>{restText[restOf(data, p)]}</small>}
          </span>
        </button>
      </li>
    );
  };
  const left = result.pools.reduce((n, p) => n + p.left(), 0);
  return (
    <div class="columns overview">
      <div>
        <ul class="tiles">
          {PARENTS.map((pi) => (
            <li key={pi}>
              <span>
                <i class={`dot p${pi}`} /> {data.parents[pi].name}
              </span>
              <strong>{planned[pi]}</strong>
              <small>dagar{from && ` från ${swedishDate(from)}`}</small>
            </li>
          ))}
          <li>
            <span>Kvar</span>
            <strong>{left}</strong>
            <small>dagar</small>
          </li>
        </ul>
        <Timeline plan={plan} />
      </div>
      <Issues issues={result.issues} />
        <section>
          <div class="with-action">
            <h2>Perioder</h2>
            {plan.canEdit && periods.length > 0 && (
              <button type="button" class="small" onClick={() => setEditing("new")}>
                <Icon name="plus" /> Lägg till
              </button>
            )}
          </div>
          {periods.length === 0 && (
            <div class="empty first">
              <p>Vem är hemma först? Lägg in en period så räknas dagar och pengar ut.</p>
              {plan.canEdit && (
                <button type="button" class="primary" disabled={data.children.length === 0} onClick={() => setEditing("new")}>
                  Lägg till en period
                </button>
              )}
              {data.children.length === 0 && <p class="hint">Lägg först till ett barn under Familj.</p>}
            </div>
          )}
          <ul class="cards">
            {periods.filter((p) => !past.includes(p)).map(card)}
          </ul>
          {past.length > 0 && (
            <details>
              <summary>
                {count(past.length, "period", "perioder")} före {swedishDate(from!)}
              </summary>
              <p class="hint">
                Bara till för minnet. De räknas inte, eftersom planen utgår från <Link href={`/plans/${row.id}/days`}>nuläget</Link>.
              </p>
              <ul class="cards">{past.map(card)}</ul>
            </details>
          )}
          {hasOwnLeave(store, row.id) && (
            <p class="hint">
              Enstaka dagar är också ändrade i <Link href={`/plans/${row.id}/calendar`}>kalendern</Link>.
            </p>
          )}
        </section>
      {editing && <PeriodSheet plan={plan} period={editing === "new" ? undefined : editing} onClose={() => setEditing(undefined)} />}
    </div>
  );
}

/** What a period says about the weekdays without föräldrapenning. */
function restOf({ children }: PlanData, period: PeriodFields): Rest | "both" {
  const preschool = children.find((c) => c.id === period.child)?.preschoolDate;
  return asRest(period.rest) ?? (!parseDate(preschool) || preschool! > period.end ? "home" : preschool! <= period.start ? "work" : "both");
}

const restText = { work: "Jobbar övriga vardagar", home: "Hemma övriga vardagar", both: "Hemma övriga vardagar, jobbar från förskolestarten" };

const perWeek = (n: number) => (n === 7 ? "Alla dagar i veckan" : `${count(n, "dag", "dagar")} i veckan`);

function dates(start: string, end: string): string {
  const [from, to] = [parseDate(start), parseDate(end)];
  if (!from || !to) return "Datum saknas";
  const format = (d: Date, year: boolean) => d.toLocaleDateString("sv-SE", { day: "numeric", month: "short", ...(year && { year: "numeric" }) });
  return `${format(from, from.getFullYear() !== to.getFullYear())} – ${format(to, true)}`;
}

const kinds = { error: "Går inte", warn: "Se upp", info: "Tänk på" };

function Issues({ issues }: { issues: Issue[] }) {
  return (
    <section aria-label="Kontroll mot reglerna">
      <h2>Kontroll mot reglerna</h2>
      <ul class="issues">
        {!issues.some((i) => i.type !== "info") && (
          <li class="good">
            <Icon name="check" />
            <div>
              <strong>Inget bryter mot reglerna</strong>
            </div>
          </li>
        )}
        {issues.map((i) => (
          <li key={i.title + i.text} class={i.type}>
            <Icon name={i.type === "info" ? "info" : "alert"} />
            <div>
              <strong>
                <span class="unseen">{kinds[i.type]}: </span>
                {i.title}
              </strong>
              <p>{i.text}</p>
            </div>
          </li>
        ))}
      </ul>
      <p class="hint">
        Planen är en hjälp, och Försäkringskassan avgör. <Link href="/rules">Så räknar vi</Link>
      </p>
    </section>
  );
}

/** Runs of days, from the first to the last. A few days without don't break a run. */
function runs(days: string[], gap: number): { from: Date; to: Date; days: number }[] {
  const out: { from: Date; to: Date; days: number }[] = [];
  for (const day of days) {
    const d = parseDate(day);
    if (!d) continue;
    const last = out.at(-1);
    if (last && daysBetween(last.to, d) - 2 <= gap) {
      last.to = d;
      last.days++;
    } else out.push({ from: d, to: d, days: 1 });
  }
  return out;
}

function Timeline({ plan }: { plan: PlanView }) {
  const { data, schedule, result } = plan;
  const [first, last] = [result.months[0], result.months.at(-1)];
  if (!first || !last) return null;
  const start = new Date(first.year, first.month - 1, 1);
  const end = new Date(last.year, last.month, 1);
  const total = daysBetween(start, end) - 1;
  const from = parseDate(data.from);
  const at = (d: Date) => ((daysBetween(start, d) - 1) / total) * 100;
  const months = result.months.length;
  const every = months > 48 ? 12 : months > 24 ? 6 : months > 10 ? 3 : 1;
  const ticks = result.months.filter((m) => (m.month - 1) % every === 0);
  const marks = data.children.flatMap((c) => {
    const born = parseDate(c.birthDate);
    const preschool = parseDate(c.preschoolDate);
    return [
      ...(born ? [{ d: born, label: `${c.name} föds` }, { d: addYears(born, 1), label: `${c.name} 1 år` }, { d: addYears(born, 4), label: `${c.name} 4 år` }] : []),
      ...(preschool ? [{ d: preschool, label: `${c.name}: förskola` }] : []),
    ].filter((m) => m.d >= start && m.d < end);
  });
  const text = (r: { from: Date; to: Date; days: number }) => `${dates(toYMD(r.from), toYMD(r.to))}, ${count(r.days, "dag", "dagar")}`;
  return (
    <section aria-label="Tidslinje">
      <h2>Vem är hemma när</h2>
      <figure class="timeline">
        {PARENTS.map((pi) => (
          <div class="lane" key={pi}>
            <span>{data.parents[pi].name}</span>
            <div class="track">
              {runs(schedule.days[pi], 6).map((r) => (
                <i key={+r.from} class={`p${pi}`} role="img" aria-label={`Ledig ${text(r)}`} title={`${data.parents[pi].name}, ledig ${text(r)}`} style={{ left: `${at(r.from)}%`, width: `${at(addDays(r.to, 1)) - at(r.from)}%` }} />
              ))}
              {runs([...data.vacation[pi]].sort(), 2).map((r) => (
                <i key={`v${+r.from}`} class={`p${pi} vacation`} role="img" aria-label={`Semester ${text(r)}`} title={`${data.parents[pi].name}, semester ${text(r)}`} style={{ left: `${at(r.from)}%`, width: `${at(addDays(r.to, 1)) - at(r.from)}%` }} />
              ))}
              {from && from > start && <span class="before" style={{ width: `${Math.min(100, at(from))}%` }} />}
            </div>
          </div>
        ))}
        <div class="lane axis" aria-hidden="true">
          <span />
          <div class="track">
            {ticks.map((m) => (
              <span key={`${m.year}-${m.month}`} style={{ left: `${at(new Date(m.year, m.month - 1, 1))}%` }}>
                {every === 12 ? m.year : monthName(m.month)}
                {every < 12 && (m.month === 1 || m === ticks[0]) && <small>{m.year}</small>}
              </span>
            ))}
          </div>
        </div>
        {from && from > start && <p class="hint">Räknas från {swedishDate(data.from!)}. Det som är blekt är bara till för minnet.</p>}
        {marks.length > 0 && (
          <figcaption>
            {marks
              .sort((a, b) => +a.d - +b.d)
              .map((m) => `${m.label} ${m.d.toLocaleDateString("sv-SE", { day: "numeric", month: "short", year: "numeric" })}`)
              .join(" · ")}
          </figcaption>
        )}
      </figure>
    </section>
  );
}

function PeriodSheet({ plan, period, onClose }: { plan: PlanView; period: Row<"rule"> | undefined; onClose: () => void }) {
  const { store, row, data } = plan;
  const { toast } = useApp();
  const children = childrenOf(store, row.id);
  const [draft, setDraft] = useState<PeriodFields>(() => period ?? suggestion(plan));
  const [error, setError] = useState<string>();
  const change = (fields: Partial<PeriodFields>) => {
    setDraft({ ...draft, ...fields });
    setError(undefined);
  };
  const save = () => {
    const [start, end] = [parseDate(draft.start), parseDate(draft.end)];
    if (!children.some((c) => c.id === draft.child)) return setError("Välj vilket barn det gäller.");
    if (!start || !end) return setError("Ange både första och sista dagen.");
    if (end < start) return setError("Sista dagen är före den första.");
    if (daysBetween(start, end) > 13 * 366) return setError("Perioden är för lång.");
    const { parent, child, daysPerWeek } = draft;
    // With five days or more there are no other weekdays.
    const rest = (daysPerWeek ?? 7) < 5 ? draft.rest : "";
    const fields = { parent, child, start: draft.start, end: draft.end, daysPerWeek, rest };
    if (period) {
      // Only what changed, so that someone else's change to the rest survives.
      const changed = Object.fromEntries(Object.entries(fields).filter(([name, value]) => period[name as keyof PeriodFields] !== value));
      if (Object.keys(changed).length > 0) store.update(period, changed);
    } else store.create("rule", row.id, { ...fields, createdAt: Date.now() });
    onClose();
  };
  const remove = () => {
    store.remove(period!);
    toast({ text: "Perioden är borttagen", action: { label: "Ångra", run: () => store.restore(period!) } });
    onClose();
  };
  const days = daysIn(data, draft);
  return (
    <Sheet title={period ? "Ändra period" : "Ny period"} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <div class="field">
          <span>Vem är hemma?</span>
          <Segments label="Vem är hemma?" value={asPi(draft.parent)} onChange={(parent) => change({ parent })} options={PARENTS.map((pi) => ({ value: pi, label: data.parents[pi].name }))} />
        </div>
        {(children.length > 1 || !children.some((c) => c.id === draft.child)) && (
          <label class="field">
            <span>Med vilket barn?</span>
            <select value={draft.child ?? ""} onChange={(e) => change({ child: e.currentTarget.value || null })}>
              <option value="">Välj barn</option>
              {children.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <div class="pair">
          <label class="field">
            <span>Första dagen</span>
            <input type="date" value={draft.start} onInput={(e) => change({ start: e.currentTarget.value })} />
          </label>
          <label class="field">
            <span>Sista dagen</span>
            <input type="date" value={draft.end} onInput={(e) => change({ end: e.currentTarget.value })} />
          </label>
        </div>
        <div class="field">
          <span>Dagar med föräldrapenning i veckan</span>
          <Segments label="Dagar i veckan" value={draft.daysPerWeek ?? 7} onChange={(daysPerWeek) => change({ daysPerWeek })} options={[1, 2, 3, 4, 5, 6, 7].map((n) => ({ value: n, label: `${n}` }))} />
          {(draft.daysPerWeek ?? 7) >= 5 && <small>{weekHint(plan, draft)}</small>}
        </div>
        {(draft.daysPerWeek ?? 7) < 5 && (
          <div class="field">
            <span>Övriga vardagar</span>
            <Segments
              label="Övriga vardagar"
              value={restOf(data, draft)}
              onChange={(rest) => change({ rest: rest === "both" ? "" : rest })}
              options={[{ value: "work", label: "Jobbar" }, { value: "home", label: "Hemma" }, ...(restOf(data, { ...draft, rest: "" }) === "both" ? [{ value: "both" as const, label: "Hemma till förskolan" }] : [])]}
            />
            <small>{weekHint(plan, draft)}</small>
          </div>
        )}
        {error && (
          <p class="error" role="alert">
            {error}
          </p>
        )}
        <div class="buttons">
          {period && (
            <button type="button" class="danger" onClick={remove}>
              Ta bort
            </button>
          )}
          <button type="submit" class="primary">
            {period ? "Spara" : "Lägg till"}
            {days > 0 && ` · ${count(days, "dag", "dagar")}`}
          </button>
        </div>
      </form>
    </Sheet>
  );
}

/** Continues where the last period ends, with the other parent. */
function suggestion({ store, row, data }: PlanView): PeriodFields {
  const counted = parseDate(data.from);
  const last = periodsOf(store, row.id).at(-1);
  const child = data.children.find((c) => c.id === last?.child) ?? data.children[0];
  const ended = parseDate(last?.end);
  const next = ended ? addDays(ended, 1) : parseDate(child?.birthDate);
  const from = counted && !(next && next > counted) ? counted : next;
  return {
    parent: last ? (asPi(last.parent) === 0 ? 1 : 0) : 0,
    child: child?.id ?? null,
    start: from ? toYMD(from) : "",
    end: from ? toYMD(addDays(addMonths(from, 6), -1)) : "",
    daysPerWeek: last?.daysPerWeek ?? 5,
    rest: "",
  };
}

function daysIn(data: PlanData, draft: PeriodFields): number {
  const [start, end] = [parseDate(draft.start), parseDate(draft.end)];
  if (!start || !end || daysBetween(start, end) > 13 * 366) return 0;
  const only = { ...data, periods: [{ parent: asPi(draft.parent), child: draft.child ?? "", start: draft.start, end: draft.end, daysPerWeek: draft.daysPerWeek ?? 7 }], leave: both(() => new Map<string, string | null>()) };
  return new Schedule(only).days[asPi(draft.parent)].length;
}

function weekHint({ data }: PlanView, draft: PeriodFields): string {
  const n = draft.daysPerWeek ?? 7;
  const child = data.children.find((c) => c.id === draft.child);
  const born = parseDate(child?.birthDate);
  const end = parseDate(draft.end);
  if (n > 5) return n === 7 ? "Måndag till söndag. Ger mest pengar per vecka, men dagarna tar slut fortare." : "Måndag till lördag.";
  if (n === 5) return "Måndag till fredag. Skyddar SGI:n även efter 1-årsdagen.";
  if (restOf(data, draft) === "work") return "Lön för de dagarna. Jobb och föräldrapenning skyddar SGI:n tillsammans.";
  if (born && end && end > addYears(born, 1)) return `Ingen lön eller ersättning de dagarna. Efter ${genitive(child!.name)} 1-årsdag behövs 5 dagar i veckan för att skydda SGI:n, om man inte jobbar resten.`;
  return "Ingen lön eller ersättning de dagarna. Under barnets första år är SGI:n skyddad ändå.";
}
