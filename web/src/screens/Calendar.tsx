import { useEffect, useRef, useState } from "preact/hooks";
import { PARENTS, swedishDate, yearStats, type Pi } from "../plan/calc.ts";
import { holidays, isWeekday, parseDate, toYMD, weekRows } from "../plan/dates.ts";
import { clearOwnLeave, hasOwnLeave, paint, paintable, painted, type Brush } from "../plan/model.ts";
import { Confirm, Icon, Segments } from "../ui/widgets.tsx";
import type { PlanView } from "./usePlan.ts";

/** What a drag has gone over so far. It's saved when it ends. */
interface Stroke {
  add: boolean;
  days: Set<string>;
}

/** Both parents' days, to change one by one or many at once. */
export function Calendar({ plan }: { plan: PlanView }) {
  const { store, row, data, schedule, result } = plan;
  const [year, setYear] = useState(() => {
    const now = new Date().getFullYear();
    const years = result.months.map((m) => m.year);
    return years.length === 0 || years.includes(now) ? now : now < years[0]! ? years[0]! : years.at(-1)!;
  });
  const [pi, setPi] = useState<Pi>(0);
  const [kind, setKind] = useState<string>("vacation");
  const [stroke, setStroke] = useState<Stroke>();
  const [resetting, setResetting] = useState(false);
  const grid = useRef<HTMLDivElement>(null);
  const children = data.children;
  const child = children.find((c) => c.id === kind);
  const brush: Brush = child ? { child: child.id } : kind === "home" ? { home: true } : { vacation: true };
  const stats = yearStats(schedule, year, result.months);

  // While dragging, only the calendar follows. The numbers do once it's done.
  const latest = useRef<Stroke>(undefined);
  latest.current = stroke;
  const finish = () => {
    const done = latest.current;
    setStroke(undefined);
    if (done) paint(store, row.id, schedule, pi, done.days, brush, done.add);
  };
  useEffect(() => {
    if (!stroke) return;
    const cancel = () => setStroke(undefined);
    addEventListener("pointerup", finish);
    addEventListener("pointercancel", cancel);
    return () => {
      removeEventListener("pointerup", finish);
      removeEventListener("pointercancel", cancel);
    };
  }, [stroke]);

  const dayAt = (target: EventTarget | null) => (target as Element | null)?.closest<HTMLElement>("[data-date]")?.dataset["date"];
  const toggleWeek = (days: string[]) =>
    // At home is what's left of a week once leave and vacation are in place.
    toggle("home" in brush ? days.filter((d) => isWeekday(parseDate(d)!) && !schedule.onLeave(pi, d) && !schedule.onVacation(pi, d)) : days);
  const toggle = (days: string[]) => paint(store, row.id, schedule, pi, days, brush, !days.every((d) => painted(schedule, pi, d, brush)));

  const inStroke = (who: Pi, date: string) => who === pi && !!stroke?.days.has(date) && paintable(date, brush);
  const onLeave = (who: Pi, date: string) => {
    if (inStroke(who, date)) return child && stroke!.add ? child.id : child || stroke!.add ? undefined : schedule.onLeave(who, date);
    return schedule.onLeave(who, date);
  };
  const onVacation = (who: Pi, date: string) => {
    if (inStroke(who, date)) return "vacation" in brush ? stroke!.add : !stroke!.add && schedule.onVacation(who, date);
    return schedule.onVacation(who, date);
  };
  const atHome = (who: Pi, date: string) => {
    if (inStroke(who, date) && ("home" in brush || stroke!.add)) return "home" in brush && stroke!.add;
    return schedule.atHome(who, date);
  };
  const initial = (id: string) => (children.length > 1 ? (children.find((c) => c.id === id)?.name[0] ?? "") : "");
  const today = toYMD(new Date());
  const free = holidays(year);

  return (
    <div class="calendar">
      {plan.canEdit && (
        <div class="brush">
          <Segments label="Förälder" value={pi} onChange={setPi} options={PARENTS.map((p) => ({ value: p, label: <><i class={`dot p${p}`} /> {data.parents[p].name}</> }))} />
          <Segments label="Vad" value={child || kind === "home" ? kind : "vacation"} onChange={setKind} options={[{ value: "vacation", label: "Semester" }, ...children.map((c) => ({ value: c.id, label: children.length > 1 ? `Ledig med ${c.name}` : "Föräldraledig" })), { value: "home", label: "Hemma obetalt" }]} />
        </div>
      )}
      {plan.canEdit && <p class="hint">Tryck på en dag för att lägga till eller ta bort. Tryck på veckonumret för hela veckan. Med mus kan du dra.</p>}
      {plan.canEdit && kind === "home" && <p class="hint">Hemma obetalt är en vardag utan både lön och föräldrapenning. Ta bort det om {data.parents[pi].name} jobbar den dagen.</p>}
      {data.from && <p class="hint">Dagar före {swedishDate(data.from)} är bleka. De är bara till för minnet och räknas inte.</p>}
      <div class="year">
        <button type="button" class="icon-button" aria-label="Förra året" onClick={() => setYear(year - 1)}>
          <Icon name="back" />
        </button>
        <h2>{year}</h2>
        <button type="button" class="icon-button" aria-label="Nästa år" onClick={() => setYear(year + 1)}>
          <Icon name="next" />
        </button>
        <ul class="legend">
          {PARENTS.map((p) => (
            <li key={p}>
              <i class={`dot p${p}`} /> {data.parents[p].name}
            </li>
          ))}
          <li>
            <i class="dot vacation" /> Semester
          </li>
          <li>
            <i class="dot home" /> Hemma obetalt
          </li>
          <li>Vardag utan färg: jobbar</li>
          <li>
            <span class="holiday">1</span> Helgdag
          </li>
        </ul>
      </div>
      <div
        ref={grid}
        class={plan.canEdit ? "months editable" : "months"}
        onPointerDown={(e) => {
          const date = dayAt(e.target);
          // By touch, a drag scrolls the page, and a tap arrives as a click.
          if (!plan.canEdit || !date || e.pointerType !== "mouse" || e.button !== 0) return;
          e.preventDefault();
          setStroke({ add: !painted(schedule, pi, date, brush), days: new Set([date]) });
        }}
        onPointerOver={(e) => {
          const date = dayAt(e.target);
          if (stroke && date && !stroke.days.has(date)) setStroke({ ...stroke, days: new Set([...stroke.days, date]) });
        }}
        onClick={(e) => {
          const date = dayAt(e.target);
          // The mouse was dealt with above. Keyboards make clicks without a pointer.
          if (plan.canEdit && date && (e as unknown as PointerEvent).pointerType !== "mouse") toggle([date]);
        }}
      >
        {monthsOf(year).map(({ name, weeks }) => (
          <section key={name} aria-label={`${name} ${year}`}>
            <h3>{name}</h3>
            <div class="month">
              <span />
              {["M", "T", "O", "T", "F", "L", "S"].map((d, i) => (
                <span key={i} class="weekday" aria-hidden="true">
                  {d}
                </span>
              ))}
              {weeks.map((w) => [
                <button key={w.week} type="button" class="week" disabled={!plan.canEdit} aria-label={`Vecka ${w.week} i ${name.toLowerCase()}`} onClick={() => toggleWeek(w.days.filter((d) => d !== undefined))}>
                  {w.week}
                </button>,
                ...w.days.map((date, i) => {
                  if (!date) return <span key={`${w.week}-${i}`} />;
                  const what = PARENTS.map((p) => {
                    const id = onLeave(p, date);
                    if (onVacation(p, date)) return `${data.parents[p].name}: semester`;
                    if (id) return `${data.parents[p].name}: ledig med ${children.find((c) => c.id === id)?.name ?? ""}`;
                    if (atHome(p, date)) return `${data.parents[p].name}: hemma obetalt`;
                    // In other weeks it goes without saying.
                    return i < 5 && !free.has(date) && schedule.leaveInWeek(p, date) ? `${data.parents[p].name}: jobbar` : "";
                  }).filter(Boolean);
                  const label = [parseDate(date)!.toLocaleDateString("sv-SE", { weekday: "short", day: "numeric", month: "long" }), free.get(date), ...what].filter(Boolean).join(", ");
                  const classes = ["day", (i > 4 || free.has(date)) && "free", free.has(date) && "holiday", date === today && "today", data.from && date < data.from && "past"].filter(Boolean).join(" ");
                  return (
                    <button key={date} type="button" class={classes} data-date={date} disabled={!plan.canEdit} title={label} aria-label={label}>
                      <span>{Number(date.slice(8))}</span>
                      {PARENTS.map((p) => {
                        const id = onLeave(p, date);
                        const vacation = onVacation(p, date);
                        return <i key={p} class={vacation ? `p${p} vacation` : id ? `p${p}` : atHome(p, date) ? `p${p} home` : ""}>{!vacation && id && initial(id)}</i>;
                      })}
                    </button>
                  );
                }),
              ])}
            </div>
          </section>
        ))}
      </div>
      <h2>Under {year}</h2>
      <table class="numbers">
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
          <tr>
            <th>Dagar med föräldrapenning</th>
            {PARENTS.map((p) => (
              <td key={p}>{stats.leave[p]}</td>
            ))}
          </tr>
          <tr>
            <th>
              Semesterdagar <small>april {year} – mars {year + 1}</small>
            </th>
            {PARENTS.map((p) => (
              <td key={p}>{stats.vacation[p]}</td>
            ))}
          </tr>
        </tbody>
      </table>
      {plan.canEdit && hasOwnLeave(store, row.id) && (
        <button type="button" class="danger below" onClick={() => setResetting(true)}>
          Återställ enstaka lediga dagar
        </button>
      )}
      {resetting && (
        <Confirm
          title="Återställ kalendern?"
          text="Alla föräldradagar som är ändrade i kalendern och dagar hemma går tillbaka till det som perioderna säger. Semestern är kvar."
          action="Återställ"
          onClose={() => setResetting(false)}
          onConfirm={() => {
            clearOwnLeave(store, row.id);
            setResetting(false);
          }}
        />
      )}
    </div>
  );
}

function monthsOf(year: number) {
  const rows = weekRows(year);
  return Array.from({ length: 12 }, (_, m) => {
    const prefix = `${year}-${String(m + 1).padStart(2, "0")}`;
    const name = new Date(year, m, 1).toLocaleDateString("sv-SE", { month: "long" });
    const weeks = rows.map((r) => ({ week: r.week, days: r.days.map((d) => (d?.startsWith(prefix) ? d : undefined)) })).filter((r) => r.days.some(Boolean));
    return { name: name[0]!.toUpperCase() + name.slice(1), weeks };
  });
}
