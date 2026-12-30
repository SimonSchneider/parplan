// The plan as entities in the store, and what people can do with it.
import { defaults, type Types } from "../schema.gen.ts";
import type { Row, Store } from "../sync/store.ts";
import type { Child, Parent, Pi, PlanData, Rest, Schedule, State } from "./calc.ts";
import { isPlanYear, isWeekday, parseDate } from "./dates.ts";
import type { TaxTable } from "./tax.ts";

export type ParentRow = Types["parent"] & { index: Pi };

// These ids follow from the plan, so that two people who fill in the same
// parent or paint the same day at the same time change one entity.
const parentId = (plan: string, pi: Pi) => `${plan}-parent-${pi}`;
const dayId = (plan: string, date: string, pi: Pi) => `${plan}-${date}-${pi}`;

export interface NewPlan {
  name: string;
  child: { name: string; birthDate: string; births: number };
  parents: { name: string; salary: number | null }[];
}

export function createPlan(store: Store, { name, child, parents }: NewPlan): string {
  return store.batch(() => {
    const plan = store.createRoot("plan", { name });
    store.create("child", plan, { ...child, createdAt: Date.now() });
    for (const pi of [0, 1] as const) saveParent(store, plan, pi, { ...parents[pi] });
    return plan;
  });
}

export function parentOf(store: Store, plan: string, pi: Pi): ParentRow {
  const row = store.get("parent", parentId(plan, pi)) ?? defaults.parent;
  return { ...row, name: row.name || `Förälder ${pi + 1}`, index: pi };
}

export function saveParent(store: Store, plan: string, pi: Pi, fields: Partial<Omit<Types["parent"], "parent">>): void {
  store.put("parent", parentId(plan, pi), plan, { parent: pi, ...fields });
}

/** A period as the store has it, called a rule there. */
export type PeriodFields = Pick<Types["rule"], "parent" | "child" | "start" | "end" | "daysPerWeek" | "rest">;

/** Oldest first, as the order of what someone added shouldn't change. */
const byCreation = (a: { createdAt: number | null; id: string }, b: { createdAt: number | null; id: string }) =>
  (a.createdAt ?? 0) - (b.createdAt ?? 0) || (a.id < b.id ? -1 : 1);

export const childrenOf = (store: Store, plan: string) => store.all("child", plan).sort(byCreation);
export const topupsOf = (store: Store, plan: string, pi: Pi) => store.all("topup", plan).filter((t) => t.parent === pi).sort(byCreation);
export const periodsOf = (store: Store, plan: string) => store.all("rule", plan).sort((a, b) => a.start.localeCompare(b.start) || byCreation(a, b));
export const goalsOf = (store: Store, plan: string) => store.all("yearGoal", plan).sort((a, b) => (a.year ?? 0) - (b.year ?? 0) || byCreation(a, b));
export const daysOf = (store: Store, plan: string) => store.all("day", plan);

export const asRest = (text: string): Rest | undefined => (text === "work" || text === "home" ? text : undefined);
export const asPi = (n: number | null): Pi => (n === 1 ? 1 : 0);

/** What the calculation needs of a plan. */
export function planData(store: Store, plan: string, taxTable: (parent: ParentRow) => TaxTable | undefined = () => undefined): PlanData {
  const children = childrenOf(store, plan).map(
    (c): Child => ({
      id: c.id,
      name: c.name || "Barn",
      birthDate: c.birthDate,
      preschoolDate: c.preschoolDate,
      births: Math.min(4, Math.max(1, Math.round(c.births ?? 1))),
      used: [
        { sjuk: c.usedSjuk0 ?? 0, lagsta: c.usedLagsta0 ?? 0 },
        { sjuk: c.usedSjuk1 ?? 0, lagsta: c.usedLagsta1 ?? 0 },
      ],
      state: {
        used: [
          { sjuk: c.stateSjuk0 ?? 0, lagsta: c.stateLagsta0 ?? 0 },
          { sjuk: c.stateSjuk1 ?? 0, lagsta: c.stateLagsta1 ?? 0 },
        ],
        double: c.stateDouble ?? 0,
        since4: c.stateSince4 ?? 0,
      },
    }),
  );
  const known = new Set(children.map((c) => c.id));
  const parent = (pi: Pi): Parent => {
    const row = parentOf(store, plan, pi);
    const topups = topupsOf(store, plan, pi).map((t) => ({ id: t.id, child: t.child ?? "", pct: t.pct ?? 0, months: t.months ?? 0, used: t.stateMonths ?? undefined }));
    return { name: row.name, salary: row.salary ?? 0, topups, taxTable: taxTable(row) };
  };
  const from = store.get("plan", plan)?.stateDate;
  const fixedUntil = store.get("plan", plan)?.fixedUntil;
  const data: PlanData = {
    from: parseDate(from) && from,
    fixedUntil: parseDate(fixedUntil) && fixedUntil,
    children,
    parents: [parent(0), parent(1)],
    periods: periodsOf(store, plan).map((r) => ({ parent: asPi(r.parent), child: r.child ?? "", start: r.start, end: r.end, daysPerWeek: r.daysPerWeek ?? 7, rest: asRest(r.rest) })),
    goals: goalsOf(store, plan).flatMap((g) => (g.year !== null && isPlanYear(g.year) ? [{ child: g.child ?? "", year: g.year, days: g.days ?? 0 }] : [])),
    vacation: [new Set(), new Set()],
    leave: [new Map(), new Map()],
    rest: [new Map(), new Map()],
  };
  for (const d of daysOf(store, plan)) {
    const pi = asPi(d.parent);
    if (d.vacation) data.vacation[pi].add(d.date);
    const rest = asRest(d.rest);
    if (rest) data.rest[pi].set(d.date, rest);
    if (d.leave === OFF) data.leave[pi].set(d.date, null);
    // A child that was removed meanwhile leaves the day to the periods.
    else if (known.has(d.leave)) data.leave[pi].set(d.date, d.leave);
  }
  return data;
}

/** Counts from a date on, with what was used before it: of each child's days, and the months of each top-up by its id. */
export function saveState(store: Store, plan: string, date: string, states: Map<string, State>, topups: Map<string, number>): void {
  store.batch(() => {
    for (const row of store.all("topup", plan)) {
      const months = topups.get(row.id);
      if (months !== undefined && row.stateMonths !== months) store.update(row, { stateMonths: months });
    }
    for (const child of childrenOf(store, plan)) {
      const state = states.get(child.id);
      if (!state) continue;
      const [a, b] = state.used;
      const fields = { stateSjuk0: a.sjuk, stateLagsta0: a.lagsta, stateSjuk1: b.sjuk, stateLagsta1: b.lagsta, stateDouble: state.double, stateSince4: state.since4 };
      const changed = Object.fromEntries(Object.entries(fields).filter(([name, value]) => (child[name as keyof typeof fields] ?? 0) !== value));
      if (Object.keys(changed).length > 0) store.update(child, changed);
    }
    const row = store.get("plan", plan)!;
    if (row.stateDate !== date) store.update(row, { stateDate: date });
  });
}

/** For a day without leave, although a period says so. */
const OFF = "off";

/** Home is a weekday at home without föräldrapenning. */
export type Brush = { vacation: true } | { child: string } | { home: true };

/** Weekends are free anyway, so there's nothing to say about them. */
export const paintable = (date: string, brush: Brush): boolean => !("home" in brush) || isWeekday(parseDate(date)!);

/** Whether a day has what the brush paints. */
export function painted(schedule: Schedule, pi: Pi, date: string, brush: Brush): boolean {
  if ("home" in brush) return schedule.atHome(pi, date);
  return "child" in brush ? schedule.onLeave(pi, date) === brush.child : schedule.onVacation(pi, date);
}

/** Adds what the brush paints to days, or takes it away. A parent has one thing on a day. At home, taken away, is work. */
export function paint(store: Store, plan: string, schedule: Schedule, pi: Pi, dates: Iterable<string>, brush: Brush, add: boolean): void {
  store.batch(() => {
    for (const date of dates) {
      if (!paintable(date, brush)) continue;
      const fields: Partial<Types["day"]> = {};
      const child = "child" in brush && add ? brush.child : undefined;
      if ("home" in brush) fields.rest = add ? "home" : schedule.homeByPeriods(pi, date) ? "work" : "";
      else if (add && schedule.plan.rest[pi].has(date)) fields.rest = "";
      if ("vacation" in brush || add) fields.vacation = "vacation" in brush && add;
      // Without vacation, only what the day has now changes.
      if ("child" in brush || add) {
        const byPeriod = schedule.byPeriods(pi, date);
        fields.leave = child === byPeriod ? "" : (child ?? OFF);
      }
      store.put("day", dayId(plan, date, pi), plan, { date, parent: pi, ...fields });
    }
  });
}

export const hasOwnLeave = (store: Store, plan: string): boolean => daysOf(store, plan).some((d) => d.leave !== "" || d.rest !== "");

/** Leaves all leave to the periods. */
export function clearOwnLeave(store: Store, plan: string): void {
  store.batch(() => {
    for (const d of daysOf(store, plan)) {
      const changed = { ...(d.leave !== "" && { leave: "" }), ...(d.rest !== "" && { rest: "" }) };
      if (Object.keys(changed).length > 0) store.update(d, changed);
    }
  });
}

export function addChild(store: Store, plan: string): string {
  return store.create("child", plan, { name: `Barn ${childrenOf(store, plan).length + 1}`, createdAt: Date.now() });
}

/** Removes a child along with everything that's about it. */
export function removeChild(store: Store, child: Row<"child">): void {
  const plan = child.scope;
  store.batch(() => {
    store.remove(child);
    for (const row of [...store.all("rule", plan), ...store.all("topup", plan), ...store.all("yearGoal", plan)]) if (row.child === child.id) store.remove(row);
    for (const d of daysOf(store, plan)) if (d.leave === child.id) store.update(d, { leave: "" });
  });
}
