// What a plan adds up to: benefit days, income, what's left, and where it
// breaks a rule. The rules themselves are in rules.ts.
import { addDays, addMonths, addYears, daysBetween, holidays, isoWeek, isWeekday, mondayOf, parseDate, toYMD } from "./dates.ts";
import { dailyRate, daysFor, DAYS_BEFORE_BIRTH, DAYS_FOR_SGI, DOUBLE_DAYS, DOUBLE_UNTIL_MONTHS, LAGSTA, LAST_AGE, reservedFor, SAVE_UNTIL_AGE, saveable, SHORT_FREE_TIME, SJUK_FIRST } from "./rules.ts";
import { taxOn, type TaxTable } from "./tax.ts";

/** Which of the two parents. */
export type Pi = 0 | 1;
export const PARENTS = [0, 1] as const;
export type Both<T> = [T, T];
export const both = <T>(f: (pi: Pi) => T): Both<T> => [f(0), f(1)];

export interface Days {
  sjuk: number;
  lagsta: number;
}

/** What was used of a child's days at some point. */
export interface State {
  used: Both<Days>;
  /** How many days both parents took at once. */
  double: number;
  /** How many days they took from the fourth birthday on, together. */
  since4: number;
}

export interface Child {
  id: string;
  name: string;
  birthDate: string;
  preschoolDate: string;
  /** How many were born at once. Twins are one child here, with more days. */
  births: number;
  /** Days that each parent used before this plan. */
  used: Both<Days>;
  /** What was used when the plan starts to count, if it has a date for that. */
  state?: State;
}

/** What an employer pays on top, for the first months with leave for a child. */
export interface Topup {
  id?: string;
  child: string;
  pct: number;
  months: number;
  /** Months used before the one in which the plan starts to count. Without it, they're counted from the records. */
  used?: number | undefined;
}

export interface Parent {
  name: string;
  salary: number;
  topups: Topup[];
  /** For the income after tax, if it's known. */
  taxTable?: TaxTable | undefined;
}

/** What a parent does on a weekday without leave or vacation. */
export type Rest = "work" | "home";

export interface Period {
  parent: Pi;
  child: string;
  start: string;
  end: string;
  daysPerWeek: number;
  /** On the other weekdays. If nobody said, at home until preschool. */
  rest?: Rest | undefined;
}

export interface PlanData {
  /** The first day that counts, on top of each child's state. What's before is only a record. */
  from?: string | undefined;
  /** The last day that's settled. Without it, what's left is suggested after the last leave. */
  fixedUntil?: string | undefined;
  children: Child[];
  parents: Both<Parent>;
  periods: Period[];
  goals: { child: string; year: number; days: number }[];
  /** By parent, the days of vacation. */
  vacation: Both<Set<string>>;
  /** By parent and day, a child to be on leave for, or null for no leave, whatever the periods say. */
  leave: Both<Map<string, string | null>>;
  /** By parent and weekday, what they do without leave, whatever the periods say. */
  rest: Both<Map<string, Rest>>;
}

/** Who is on leave when, and for which child. */
export class Schedule {
  readonly plan: PlanData;
  /** All days with leave, in order. */
  readonly days: Both<string[]>;
  private readonly fromPeriods: Both<Map<string, string>> = [new Map(), new Map()];
  /** By parent, days in a period, with or without leave. */
  private readonly inPeriod: Both<Map<string, Period>> = [new Map(), new Map()];

  constructor(plan: PlanData) {
    this.plan = plan;
    const children = new Set(plan.children.map((c) => c.id));
    for (const p of plan.periods) {
      const start = parseDate(p.start);
      const end = parseDate(p.end);
      if (!start || !end || !children.has(p.child)) continue;
      const perWeek = Math.round(Math.max(1, Math.min(7, p.daysPerWeek)));
      for (let monday = mondayOf(start); monday <= end; monday = addDays(monday, 7)) {
        // Workdays first. Weekends only count for those who take more than five days.
        const left = [Math.min(perWeek, 5), Math.max(perWeek - 5, 0)];
        for (let i = 0; i < 7; i++) {
          const day = addDays(monday, i);
          if (day < start || day > end) continue;
          this.inPeriod[p.parent].set(toYMD(day), p);
          if (left[i < 5 ? 0 : 1]!-- > 0) this.fromPeriods[p.parent].set(toYMD(day), p.child);
        }
      }
    }
    this.days = both((pi) => [...new Set([...this.fromPeriods[pi].keys(), ...plan.leave[pi].keys()])].filter((d) => this.onLeave(pi, d)).sort());
  }

  /** The child that the periods say a parent is on leave for. */
  byPeriods(pi: Pi, date: string): string | undefined {
    return this.fromPeriods[pi].get(date);
  }

  onVacation(pi: Pi, date: string): boolean {
    return this.plan.vacation[pi].has(date);
  }

  /** The child that a parent is on leave for. Nobody gets föräldrapenning on vacation. */
  onLeave(pi: Pi, date: string): string | undefined {
    if (this.onVacation(pi, date)) return undefined;
    const own = this.plan.leave[pi].get(date);
    return own === undefined ? this.byPeriods(pi, date) : (own ?? undefined);
  }

  /** Whether a parent stays at home on a weekday without föräldrapenning or vacation. Otherwise they work. */
  atHome(pi: Pi, date: string): boolean {
    if (!isWeekday(parseDate(date)!) || this.onVacation(pi, date) || this.onLeave(pi, date)) return false;
    const own = this.plan.rest[pi].get(date);
    return own ? own === "home" : this.homeByPeriods(pi, date);
  }

  /** The days that someone marked as at home. */
  ownHome(pi: Pi): string[] {
    return [...this.plan.rest[pi].keys()].filter((d) => parseDate(d) && this.plan.rest[pi].get(d) === "home" && this.atHome(pi, d));
  }

  /** Whether the periods say that a parent is at home on a weekday, if it has no leave. */
  homeByPeriods(pi: Pi, date: string): boolean {
    const period = this.inPeriod[pi].get(date);
    if (!period || period.rest === "work") return false;
    const preschool = this.plan.children.find((c) => c.id === period.child)?.preschoolDate;
    if (!period.rest && preschool && date >= preschool) return false;
    // Whoever cleared all of a week is back at work.
    return this.leaveInWeek(pi, date);
  }

  leaveInWeek(pi: Pi, date: string): boolean {
    return weekOf(date).some((d) => this.onLeave(pi, d));
  }
}

/** The week that a date is in, from Monday. */
function weekOf(date: string): string[] {
  const monday = mondayOf(parseDate(date)!);
  return [0, 1, 2, 3, 4, 5, 6].map((i) => toYMD(addDays(monday, i)));
}

// Counting days

/** Why a day of leave gives no money. */
type Refusal = "early" | "old" | "saved" | "double" | "reserved" | "spent" | "level";

/** The days for one child, as they're used up one by one. */
export class Pool {
  readonly child: Child;
  readonly total: Days;
  readonly reserved: number;
  /** Everything that each parent used, also before this plan. */
  readonly used: Both<Days>;
  /** What was used before the first day that counts. */
  readonly start: Both<Days>;
  doubleDays = 0;
  /** Days used from the fourth birthday on. */
  private since4 = 0;
  /** Of what each parent used on sjukpenningnivå, how much was on double days, which can't be the reserved ones. */
  private readonly double: Both<number> = [0, 0];
  private readonly from: string;
  private readonly age4: string;
  private readonly age12: string;
  private readonly doubleUntil: string;
  /** How many days there still were on the fourth birthday, at most what may be saved. */
  private savedLeft: number | undefined;
  /** The same without that limit. */
  private leftAt4: number | undefined;

  /** Counts from a date and the child's state then, or without a date from the start of the plan. */
  constructor(child: Child, from?: string) {
    this.child = child;
    this.total = daysFor(child.births);
    const none = { sjuk: 0, lagsta: 0 };
    this.start = from ? (child.state?.used ?? [none, none]) : child.used;
    this.used = both((pi) => ({ ...this.start[pi] }));
    const born = parseDate(child.birthDate);
    this.reserved = reservedFor(born?.getFullYear() ?? 9999);
    const at = (d: Date | undefined, otherwise: string) => (d ? toYMD(d) : otherwise);
    this.from = at(born && addDays(born, -DAYS_BEFORE_BIRTH), "0000");
    this.age4 = at(born && addYears(born, SAVE_UNTIL_AGE), "9999");
    this.age12 = at(born && addYears(born, LAST_AGE), "9999");
    this.doubleUntil = at(born && addMonths(born, DOUBLE_UNTIL_MONTHS), "9999");
    if (!from || !child.state) return;
    if (child.births <= 1) {
      this.doubleDays = child.state.double;
      this.double = both((pi) => Math.min(this.doubleDays, this.used[pi].sjuk));
    }
    if (from > this.age4) {
      // Some days may have been lost on the birthday, which the days used don't show.
      this.since4 = child.state.since4;
      this.leftAt4 = this.left() + this.since4;
      this.savedLeft = Math.max(0, Math.min(this.leftAt4, saveable(child.births)) - this.since4);
    }
  }

  get state(): State {
    return { used: both((pi) => ({ ...this.used[pi] })), double: this.doubleDays, since4: this.since4 };
  }

  /** Days that the plan adds to what was used. */
  planned(pi: Pi): number {
    return this.used[pi].sjuk + this.used[pi].lagsta - this.start[pi].sjuk - this.start[pi].lagsta;
  }

  usedOn(level: keyof Days): number {
    return this.used[0][level] + this.used[1][level];
  }

  /** Days on sjukpenningnivå that only this parent can use. */
  reservedLeft(pi: Pi): number {
    return Math.max(0, this.reserved - (this.used[pi].sjuk - this.double[pi]));
  }

  /** Days on sjukpenningnivå that either parent can use. One gives them to the other. */
  sharedLeft(): number {
    return Math.max(0, this.total.sjuk - this.usedOn("sjuk") - this.reservedLeft(0) - this.reservedLeft(1));
  }

  lagstaLeft(): number {
    return Math.max(0, this.total.lagsta - this.usedOn("lagsta"));
  }

  left(): number {
    return this.reservedLeft(0) + this.reservedLeft(1) + this.sharedLeft() + this.lagstaLeft();
  }

  /** What's left of what could be saved, once the child is four. */
  leftOn(date: string): number {
    return this.savedLeft ?? (date >= this.age4 ? Math.min(this.left(), saveable(this.child.births)) : this.left());
  }

  /** How many days are too many to save, unless they're planned before the fourth birthday. */
  tooMany(): number {
    return Math.max(0, (this.leftAt4 ?? this.left()) - saveable(this.child.births));
  }

  /** Uses a day of a parent, on the highest level there is, or says why that isn't possible. */
  take(pi: Pi, date: string, otherToo: boolean): keyof Days | Refusal {
    if (date < this.from) return "early";
    if (date >= this.age12) return "old";
    if (date >= this.age4) {
      this.leftAt4 ??= this.left();
      this.savedLeft ??= this.leftOn(date);
      if (this.savedLeft <= 0) return this.left() > 0 ? "saved" : "spent";
    }
    // Twins aren't the same child, so with them both parents can be at home at any time.
    const double = otherToo && this.child.births <= 1;
    // The day counts for both. The first parent has theirs in any case.
    if (double && pi === 1) {
      if (date >= this.doubleUntil || this.doubleDays >= DOUBLE_DAYS) return "double";
      this.doubleDays++;
    }
    const asDouble = double && date < this.doubleUntil && (pi === 1 || this.doubleDays < DOUBLE_DAYS);
    const level = this.level(pi, asDouble);
    if (level === "sjuk" || level === "lagsta") {
      this.used[pi][level]++;
      if (asDouble && level === "sjuk") this.double[pi]++;
      if (this.savedLeft !== undefined) {
        this.savedLeft--;
        this.since4++;
      }
    }
    return level;
  }

  private level(pi: Pi, double: boolean): keyof Days | Refusal {
    if (this.sharedLeft() > 0 || (!double && this.reservedLeft(pi) > 0)) return "sjuk";
    if (this.lagstaLeft() > 0) return this.usedOn("sjuk") >= SJUK_FIRST ? "lagsta" : "level";
    return this.reservedLeft(0) + this.reservedLeft(1) > 0 ? "reserved" : "spent";
  }
}

type Pools = Map<string, Pool>;

/** Uses a day of each parent who is on leave. */
function takeDay(schedule: Schedule, pools: Pools, date: string): Both<{ pool: Pool; got: keyof Days | Refusal } | undefined> {
  const on = both((pi) => schedule.onLeave(pi, date));
  let together = on[0] === on[1];
  return both((pi) => {
    const pool = pools.get(on[pi] ?? "");
    if (!pool) return undefined;
    const got = pool.take(pi, date, together);
    if (got !== "sjuk" && got !== "lagsta") together = false; // the other one is alone then
    return { pool, got };
  });
}

/** What the plan says is used of each child's days before a date. */
export function stateAt(plan: PlanData, date: string): Map<string, State> {
  // Going back past where the count starts, only the records are left to go by.
  const from = plan.from && plan.from <= date ? plan.from : undefined;
  const pools: Pools = new Map(plan.children.map((c) => [c.id, new Pool(c, from)]));
  const schedule = new Schedule(plan);
  for (const day of [...new Set([...schedule.days[0], ...schedule.days[1]])].sort()) if (day >= (from ?? "") && day < date) takeDay(schedule, pools, day);
  return new Map([...pools].map(([id, pool]) => [id, pool.state]));
}

/** How many months of a top-up are used before the month of a date. */
export function topupMonthsAt(plan: PlanData, months: Month[], pi: Pi, topup: Topup, date: string): number {
  const counted = countsFrom(plan, topup);
  const from = counted !== undefined && counted <= date.slice(0, 7) ? counted : "";
  const since = months.filter((m) => monthOf(m) >= from && monthOf(m) < date.slice(0, 7) && m.parents[pi].byChild[topup.child]).length;
  return Math.min(topup.months, since + (from ? topup.used! : 0));
}

const monthOf = (m: { year: number; month: number }): string => `${m.year}-${String(m.month).padStart(2, "0")}`;

/** Whether a month is at or after the start of the count. The month that it starts in is shown whole. */
export const monthCounts = (plan: PlanData, m: { year: number; month: number }): boolean => !plan.from || monthOf(m) >= plan.from.slice(0, 7);

/** The month from which the months of a top-up come on top of those that are known to be used. */
const countsFrom = (plan: PlanData, topup: Topup): string | undefined => (topup.used === undefined ? undefined : plan.from?.slice(0, 7));

export interface ParentMonth {
  /** Days with föräldrapenning. */
  days: number;
  /** Days of leave that give none. */
  unpaid: number;
  benefit: number;
  salary: number;
  topup: number;
  gross: number;
  net: number | undefined;
  byChild: Record<string, Days>;
}

export interface Month {
  year: number;
  month: number;
  parents: Both<ParentMonth>;
}

export interface Issue {
  /** Against the rules, worth knowing, or something to keep in mind. */
  type: "error" | "warn" | "info";
  title: string;
  text: string;
}

export interface Result {
  /** From the first month with leave or vacation to the last. */
  months: Month[];
  pools: Pool[];
  issues: Issue[];
}

export function calculate(plan: PlanData, schedule = new Schedule(plan)): Result {
  const { from } = plan;
  const pools: Pools = new Map(plan.children.map((c) => [c.id, new Pool(c, from)]));
  // What's before the first day that counts has a count of its own, just for the income then.
  const records: Pools = new Map(from ? plan.children.map((c) => [c.id, new Pool(c)]) : []);
  const refused = new Map<string, { pi: Pi; pool: Pool; why: Refusal; dates: string[] }>();
  const months: Month[] = [];
  const dates = PARENTS.flatMap((pi) => [...schedule.days[pi], ...plan.vacation[pi], ...schedule.ownHome(pi)]).filter((d) => parseDate(d)).sort();
  const [first, last] = [parseDate(dates[0]), parseDate(dates.at(-1))];
  if (first && last) {
    for (let start = new Date(first.getFullYear(), first.getMonth(), 1); start <= last; start = addMonths(start, 1)) {
      const next = addMonths(start, 1);
      const byChild: Both<Record<string, Days>> = [{}, {}];
      const unpaid: Both<number> = [0, 0];
      const workdays: Both<number> = [0, 0];
      let allWorkdays = 0;
      for (let d = start; d < next; d = addDays(d, 1)) {
        const date = toYMD(d);
        const past = from !== undefined && date < from;
        const taken = takeDay(schedule, past ? records : pools, date);
        if (isWeekday(d)) allWorkdays++;
        for (const pi of PARENTS) {
          if (isWeekday(d) && !schedule.onLeave(pi, date) && !schedule.atHome(pi, date)) workdays[pi]++;
          if (!taken[pi]) continue;
          const { pool, got } = taken[pi];
          const id = pool.child.id;
          if (got === "sjuk" || got === "lagsta") {
            (byChild[pi][id] ??= { sjuk: 0, lagsta: 0 })[got]++;
            continue;
          }
          unpaid[pi]++;
          if (past) continue;
          const key = `${id}|${pi}|${got}`;
          const known = refused.get(key);
          if (known) known.dates.push(date);
          else refused.set(key, { pi, pool, why: got, dates: [date] });
        }
      }
      const [year, month] = [start.getFullYear(), start.getMonth() + 1];
      const day = `${monthOf({ year, month })}-01`;
      const topups = both((pi) => plan.parents[pi].topups.filter((t) => byChild[pi][t.child] && topupMonthsAt(plan, months, pi, t, day) < t.months));
      months.push({ year, month, parents: both((pi) => income(plan.parents[pi], year, byChild[pi], unpaid[pi], workdays[pi] / allWorkdays, topups[pi])) });
    }
  }
  return { months, pools: [...pools.values()], issues: findIssues(schedule, [...pools.values()], [...refused.values()]) };
}

function income(parent: Parent, year: number, byChild: Record<string, Days>, unpaid: number, working: number, topups: Topup[]): ParentMonth {
  let days = 0;
  let benefit = 0;
  for (const { sjuk, lagsta } of Object.values(byChild)) {
    days += sjuk + lagsta;
    benefit += sjuk * dailyRate(parent.salary, year) + lagsta * LAGSTA;
  }
  const salary = parent.salary * working;
  let topup = 0;
  for (const t of topups) topup += (parent.salary - salary) * (t.pct / 100);
  const gross = benefit + salary + topup;
  return { days, unpaid, benefit, salary, topup, gross, net: parent.taxTable && gross - taxOn(salary + topup, benefit, parent.taxTable), byChild };
}

/** What a parent has each month without any leave. */
export function usualIncome(parent: Parent): { gross: number; net: number | undefined } {
  return { gross: parent.salary, net: parent.taxTable && parent.salary - taxOn(parent.salary, 0, parent.taxTable) };
}

// Checking the rules

export const swedishDate = (date: string): string => parseDate(date)?.toLocaleDateString("sv-SE", { day: "numeric", month: "short", year: "numeric" }) ?? date;
export const genitive = (name: string): string => (/[sxz]$/i.test(name) ? name : `${name}s`);
const nDays = (n: number): string => (n === 1 ? "1 dag" : `${n} dagar`);

function findIssues(schedule: Schedule, pools: Pool[], refused: { pi: Pi; pool: Pool; why: Refusal; dates: string[] }[]): Issue[] {
  const { plan } = schedule;
  const issues: Issue[] = [];
  for (const { pi, pool, why, dates } of refused) {
    const [me, other, child] = [plan.parents[pi].name, plan.parents[pi === 0 ? 1 : 0].name, pool.child.name];
    const which = `${nDays(dates.length)} för ${me}, från ${swedishDate(dates[0]!)}, ger därför ingen ersättning.`;
    const [title, text] = ({
      early: ["För tidigt före födseln", `Föräldrapenning kan tas ut tidigast ${DAYS_BEFORE_BIRTH} dagar före beräknad födsel. ${which}`],
      old: [`${child} har fyllt ${LAST_AGE}`, `Dagarna måste i regel tas ut före ${LAST_AGE}-årsdagen. ${which}`],
      saved: [`Fler än ${saveable(pool.child.births)} dagar efter 4-årsdagen`, `Från att ${child} fyller fyra finns högst ${saveable(pool.child.births)} dagar kvar att ta ut, för er båda tillsammans. ${which}`],
      double: ["För många dubbeldagar", `Ni kan vara lediga samtidigt med ${child} i högst ${DOUBLE_DAYS} dagar, och bara tills ${child} är ${DOUBLE_UNTIL_MONTHS} månader. ${which}`],
      reserved: [`${me} har inga dagar kvar för ${child}`, `Dagarna som är kvar är reserverade för ${other}, eller kan inte användas som dubbeldagar. ${which}`],
      spent: [`Dagarna för ${child} är slut`, `Alla dagar är uttagna. ${which}`],
      level: ["Lägstanivådagar för tidigt", `De första ${SJUK_FIRST} dagarna för ett barn måste tas ut på sjukpenningnivå. ${which}`],
    } satisfies Record<Refusal, [string, string]>)[why];
    issues.push({ type: "error", title, text });
  }
  for (const pool of pools) {
    if (pool.usedOn("sjuk") > pool.total.sjuk || pool.usedOn("lagsta") > pool.total.lagsta || PARENTS.some((pi) => pool.start[pi].sjuk > pool.total.sjuk - pool.reserved)) {
      issues.push({ type: "error", title: `Fler använda dagar än ${pool.child.name} har`, text: `Kontrollera hur många dagar ni har angett som redan använda. En förälder kan ta ut högst ${pool.total.sjuk - pool.reserved} dagar på sjukpenningnivå.` });
    }
  }
  for (const pi of PARENTS) issues.push(...freeDays(schedule, pi), ...shortWeeks(schedule, pi));
  for (const pool of pools) {
    const born = parseDate(pool.child.birthDate);
    const most = saveable(pool.child.births);
    if (!born) {
      issues.push({ type: "info", title: `När är ${pool.child.name} född?`, text: "Ange födelsedatum, eller beräknat datum, så kan planen kontrolleras mot fler regler." });
      continue;
    }
    const age4 = toYMD(addYears(born, SAVE_UNTIL_AGE));
    const lost = pool.tooMany();
    if (toYMD(new Date()) < age4 && lost > 0) {
      issues.push({ type: "info", title: `${nDays(lost)} till före 4-årsdagen`, text: `Från ${swedishDate(age4)} kan ni bara ha ${most} dagar kvar för ${pool.child.name}. Planera in ${nDays(lost)} till innan dess, annars försvinner de.` });
    }
  }
  return issues;
}

/** Leave on days when people don't work anyway needs leave on a workday next to them. */
function freeDays(schedule: Schedule, pi: Pi): Issue[] {
  const isFree = (d: Date) => !isWeekday(d) || holidays(d.getFullYear()).has(toYMD(d));
  const wrong: string[] = [];
  for (const date of schedule.days[pi]) {
    const day = parseDate(date);
    if (!day || !isFree(day) || date < (schedule.plan.from ?? "")) continue;
    let before = addDays(day, -1);
    let after = addDays(day, 1);
    let length = 1;
    for (; isFree(before); before = addDays(before, -1)) length++;
    for (; isFree(after); after = addDays(after, 1)) length++;
    if (length <= SHORT_FREE_TIME && !schedule.onLeave(pi, toYMD(before)) && !schedule.onLeave(pi, toYMD(after))) wrong.push(date);
  }
  if (wrong.length === 0) return [];
  const name = schedule.plan.parents[pi].name;
  return [
    {
      type: "warn",
      title: "Helg utan arbetsdag intill",
      text: `${name} har föräldrapenning på ${nDays(wrong.length)} då man normalt är ledig, den första ${swedishDate(wrong[0]!)}. Det kräver föräldrapenning även arbetsdagen före eller efter, till exempel fredag eller måndag.`,
    },
  ];
}

/** After a child's first birthday, less than five days a week may lower the SGI, unless the parent works the rest. */
function shortWeeks(schedule: Schedule, pi: Pi): Issue[] {
  const { children, parents } = schedule.plan;
  const byId = new Map(children.map((c) => [c.id, c]));
  const weeks = new Map<string, { monday: Date; child: Child; missing: boolean }>();
  for (const date of [...schedule.days[pi], ...schedule.ownHome(pi)].sort()) {
    if (date < (schedule.plan.from ?? "")) continue;
    // At home without föräldrapenning, the youngest child protects the SGI.
    const child = byId.get(schedule.onLeave(pi, date)!) ?? children.filter((c) => parseDate(c.birthDate) && c.birthDate <= date).sort((a, b) => b.birthDate.localeCompare(a.birthDate))[0];
    const born = parseDate(child?.birthDate);
    const day = parseDate(date);
    if (!child || !born || !day || day < addYears(born, 1)) continue;
    const monday = mondayOf(day);
    const key = toYMD(monday);
    if (weeks.has(key)) continue;
    // Work counts like föräldrapenning. Before and after a period, people work.
    const week = weekOf(date);
    const works = (d: string) => isWeekday(parseDate(d)!) && !schedule.atHome(pi, d);
    const covered = week.filter((d) => schedule.onLeave(pi, d) || schedule.onVacation(pi, d) || works(d)).length;
    weeks.set(key, { monday, child, missing: covered < DAYS_FOR_SGI });
  }
  const short = [...weeks.values()].filter((w) => w.missing);
  const [first, last] = [short[0], short.at(-1)];
  if (!first || !last) return [];
  const weekName = (d: Date) => `vecka ${isoWeek(d).week} ${isoWeek(d).year}`;
  const when = first === last ? weekName(first.monday) : `${short.length} veckor mellan ${weekName(first.monday)} och ${weekName(last.monday)}`;
  return [
    {
      type: "warn",
      title: `${parents[pi].name} kan förlora sin SGI`,
      text: `Efter ${genitive(first.child.name)} 1-årsdag behövs minst ${DAYS_FOR_SGI} dagar föräldrapenning i veckan för den som inte jobbar. Så är det inte ${when}. SGI:n avgör även sjukpenning och vab. Jobbar ${parents[pi].name} de andra dagarna? Ange det på perioden eller i kalendern.`,
    },
  ];
}

export interface YearStats {
  year: number;
  /** Weekdays that aren't holidays, from April until March, as vacation is earned. */
  vacation: Both<number>;
  leave: Both<number>;
}

export function yearStats(schedule: Schedule, year: number, months: Month[]): YearStats {
  const [from, to] = [`${year}-04-01`, `${year + 1}-03-31`];
  return {
    year,
    vacation: both((pi) => {
      const dates = [...schedule.plan.vacation[pi]].filter((d) => d >= from && d <= to);
      return dates.filter((date) => {
        const d = parseDate(date);
        return d && isWeekday(d) && !holidays(d.getFullYear()).has(date);
      }).length;
    }),
    leave: both((pi) => months.reduce((n, m) => (m.year === year ? n + m.parents[pi].days : n), 0)),
  };
}

/** The years with vacation, each from April until March, and those between them. */
export function vacationYears(schedule: Schedule, months: Month[]): YearStats[] {
  const dates = PARENTS.flatMap((pi) => [...schedule.plan.vacation[pi]]).flatMap((d) => parseDate(d) ?? []);
  const years = dates.map((d) => addMonths(d, -3).getFullYear());
  if (years.length === 0) return [];
  const [first, last] = [Math.min(...years), Math.max(...years)];
  const all = Array.from({ length: last - first + 1 }, (_, i) => yearStats(schedule, first + i, months));
  // A holiday or weekend at the ends is no vacation.
  const has = (y: YearStats) => y.vacation[0] + y.vacation[1] > 0;
  return all.slice(all.findIndex(has) < 0 ? all.length : all.findIndex(has), all.findLastIndex(has) + 1);
}

// The days that are left, and how to spread them over the years to come

/**
 * What some days of a year are: in the plan already, a goal, suggested because
 * they can't be saved past the 4th birthday, or suggested from those that can.
 */
export type YearPartKind = "planned" | "goal" | "before4" | "saved";

export interface YearPart {
  /** The id of the child. */
  child: string;
  kind: YearPartKind;
  days: number;
}

interface Portion {
  child: string;
  days: number;
  deadline: Date;
  kind: "before4" | "saved";
  from: Date;
}

interface MonthSlot {
  year: number;
  start: Date;
  end: Date;
  days: number;
  parts: YearPart[];
  /** Someone said how many days to take that year. */
  fixed: boolean;
}

export interface SuggestedYear {
  year: number;
  /** Days to add, on top of what's planned. */
  days: number;
  /** What's planned and what's added, by child. The planned ones come first. */
  parts: YearPart[];
  /** Someone said how many days to take that year. */
  fixed: boolean;
  /** Days that the plan has already. */
  planned: number;
}

/** The first day that days are suggested for: after what's settled, or else after the last leave. Never before today. */
export function suggestedFrom(schedule: Schedule, now = new Date()): Date {
  const { plan } = schedule;
  let start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const fixed = parseDate(plan.fixedUntil);
  for (const day of [parseDate(plan.from), ...(fixed ? [addDays(fixed, 1)] : PARENTS.map((pi) => parseDate(schedule.days[pi].at(-1))))]) {
    if (day && day > start) start = day;
  }
  return start;
}

/** Days that can't be used in time, as the plan is settled for too long. */
export interface LateDays {
  child: Child;
  days: number;
  /** The birthday that they had to be used before. */
  age: number;
  deadline: Date;
}

/** What to spread for each child, and what there's no time for. */
function portionsOf(schedule: Schedule, pools: Pool[], start: Date, now: Date): { portions: Portion[]; late: LateDays[] } {
  const portions: Portion[] = [];
  const late: LateDays[] = [];
  for (const pool of pools) {
    const { child } = pool;
    const born = parseDate(child.birthDate);
    if (!born) continue;
    const [age4, age12] = [addYears(born, SAVE_UNTIL_AGE), addYears(born, LAST_AGE)];
    // Of the days until a deadline, those without leave for this child already.
    const free = (from: Date, until: Date) => {
      const [a, b] = [toYMD(from), toYMD(until)];
      const taken = new Set(PARENTS.flatMap((pi) => schedule.days[pi].filter((d) => d >= a && d < b && schedule.onLeave(pi, d) === child.id)));
      return Math.max(0, daysBetween(from, addDays(until, -1)) - taken.size);
    };
    const add = (kind: Portion["kind"], days: number, from: Date, deadline: Date) => {
      // Only a date that someone chose can be too late. What's over by today is gone anyway.
      const fits = schedule.plan.fixedUntil ? Math.min(days, free(from, deadline)) : from < deadline ? days : 0;
      if (fits > 0) portions.push({ child: child.id, days: fits, deadline, kind, from });
      if (schedule.plan.fixedUntil && days > fits && deadline > now) late.push({ child, days: days - fits, age: kind === "before4" ? SAVE_UNTIL_AGE : LAST_AGE, deadline });
    };
    add("before4", pool.tooMany(), start, age4);
    add("saved", Math.min(pool.leftOn(toYMD(start)), saveable(child.births)), start > age4 ? start : age4, age12);
  }
  return { portions: portions.sort((a, b) => a.deadline.getTime() - b.deadline.getTime()), late };
}

export function lateDays(schedule: Schedule, { pools }: Result, now = new Date()): LateDays[] {
  return portionsOf(schedule, pools, suggestedFrom(schedule, now), now).late;
}

/** Spreads the days that are left evenly over the time in which they can be used. */
export function suggestYears(schedule: Schedule, { pools, months }: Result, now = new Date()): SuggestedYear[] {
  const { plan } = schedule;
  const start = suggestedFrom(schedule, now);
  const { portions } = portionsOf(schedule, pools, start, now);
  // When all are used, there's still what's planned to show.
  if (portions.length === 0 && months.length === 0) return [];

  const ids = new Set(plan.children.map((c) => c.id));
  const goals = plan.goals.filter((g) => portions.length > 0 && ids.has(g.child) && g.days > 0 && g.year >= start.getFullYear());
  const years = [start.getFullYear(), ...portions.map((p) => p.deadline.getFullYear()), ...goals.map((g) => g.year), ...months.map((m) => m.year)];
  const [firstYear, lastYear] = [Math.min(...years), Math.max(...years)];
  const plannedIn = (year: number) => months.reduce((n, m) => (m.year === year ? n + m.parents[0].days + m.parents[1].days : n), 0);
  const slots: MonthSlot[] = [];
  for (let year = start.getFullYear(); year <= lastYear; year++) {
    const inYear: MonthSlot[] = [];
    for (let m = year === start.getFullYear() ? start.getMonth() : 0; m < 12; m++) inYear.push({ year, start: new Date(year, m, 1), end: new Date(year, m + 1, 0), days: 0, parts: [], fixed: false });
    // Years with a goal get exactly that, and nothing more is suggested for them.
    for (const g of goals.filter((g) => g.year === year)) {
      give(inYear[0]!, { child: g.child, kind: "goal", days: g.days });
      for (const slot of inYear) slot.fixed = true;
    }
    slots.push(...inYear);
  }
  for (const id of ids) {
    let toDeduct = goals.reduce((sum, g) => (g.child === id ? sum + g.days : sum), 0);
    for (const portion of portions.filter((p) => p.child === id)) {
      const deduct = Math.min(portion.days, toDeduct);
      portion.days -= deduct;
      toDeduct -= deduct;
    }
  }
  distribute(portions, slots, plannedIn, start.getFullYear(), lastYear);

  const out: SuggestedYear[] = [];
  for (let year = firstYear; year <= lastYear; year++) {
    const inYear = slots.filter((s) => s.year === year);
    const inPlan = months.filter((m) => m.year === year).flatMap((m) => PARENTS.flatMap((pi) => Object.entries(m.parents[pi].byChild)));
    const parts = aggregate([...ids], [...inPlan.map(([child, d]): YearPart => ({ child, kind: "planned", days: d.sjuk + d.lagsta })), ...inYear.flatMap((s) => s.parts)]);
    const planned = parts.reduce((n, p) => (p.kind === "planned" ? n + p.days : n), 0);
    const days = inYear.reduce((sum, s) => sum + s.days, 0);
    if (days + planned > 0) out.push({ year, days, planned, parts, fixed: inYear.some((s) => s.fixed) });
  }
  return out;
}

function give(slot: MonthSlot, part: YearPart): void {
  if (part.days <= 0) return;
  slot.days += part.days;
  slot.parts.push(part);
}

function distribute(portions: Portion[], slots: MonthSlot[], plannedIn: (year: number) => number, firstYear: number, lastYear: number): void {
  // Days that can wait until a child is 12 don't go where another child still has some that can't.
  const latest4 = Math.max(0, ...portions.filter((p) => p.kind === "before4").map((p) => p.deadline.getTime()));
  for (const portion of portions) {
    const { from, deadline: until } = portion;
    const usable = slots.map((slot) => ({ slot, weight: timeFor(portion, slot) })).filter((x) => x.weight > 0);
    const after = usable.filter((x) => portion.kind !== "saved" || x.slot.start.getTime() > latest4);
    // With many years between the children, there may be no time after that.
    const eligible = after.length > 0 ? after : usable;
    if (eligible.length === 0) continue;
    const weigh = (some: typeof eligible) => some.reduce((sum, x) => sum + x.weight, 0);

    const fullYears: number[] = [];
    for (let y = firstYear; y <= lastYear; y++) if (from <= new Date(y, 0, 1) && until >= new Date(y, 11, 31) && eligible.some((x) => x.slot.year === y)) fullYears.push(y);
    const full = eligible.filter((x) => fullYears.includes(x.slot.year));
    const partial = eligible.filter((x) => !fullYears.includes(x.slot.year));
    const forFull = fullYears.length > 0 ? Math.round((portion.days * weigh(full)) / weigh(eligible)) : 0;

    if (forFull > 0) {
      // Whole years should end up equal, also with what's planned and what other children have there.
      const now = fullYears.map((y) => slots.reduce((sum, s) => (s.year === y ? sum + s.days : sum), plannedIn(y)));
      const target = (forFull + now.reduce((a, b) => a + b, 0)) / fullYears.length;
      let amounts = now.map((n) => Math.max(0, target - n));
      const sum = amounts.reduce((a, b) => a + b, 0);
      if (sum <= 0) amounts = fullYears.map(() => forFull / fullYears.length);
      else if (Math.abs(sum - forFull) > 0.5) amounts = amounts.map((a) => (a * forFull) / sum);
      const rounded = roundKeepingSum(amounts);
      for (const [i, year] of fullYears.entries()) {
        const inYear = full.filter((x) => x.slot.year === year);
        const perMonth = roundKeepingSum(inYear.map(() => rounded[i]! / inYear.length));
        for (const [j, x] of inYear.entries()) give(x.slot, { child: portion.child, days: perMonth[j]!, kind: portion.kind });
      }
    }
    const forPartial = portion.days - forFull;
    if (partial.length > 0 && forPartial > 0) {
      const amounts = roundKeepingSum(partial.map((x) => (forPartial * x.weight) / weigh(partial)));
      for (const [i, x] of partial.entries()) give(x.slot, { child: portion.child, days: amounts[i]!, kind: portion.kind });
    }
  }
  earliestFirst(portions, slots);
}

/** How many days of a month a portion can be used on. */
function timeFor(portion: Portion, slot: MonthSlot): number {
  if (slot.fixed) return 0;
  const { from, deadline } = portion;
  return Math.max(0, daysBetween(slot.start > from ? slot.start : from, slot.end < deadline ? slot.end : addDays(deadline, -1)));
}

/**
 * Keeps how many days each month has, but uses those that expire first. All
 * still fit: there was a way, and taking the earliest deadline never closes it.
 */
function earliestFirst(portions: Portion[], slots: MonthSlot[]): void {
  const left = new Map(portions.map((p) => [p, 0]));
  for (const slot of slots) {
    if (slot.fixed) continue;
    for (const part of slot.parts) {
      const portion = portions.find((p) => p.child === part.child && p.kind === part.kind)!;
      left.set(portion, left.get(portion)! + part.days);
    }
  }
  for (const slot of slots) {
    if (slot.fixed) continue;
    let room = slot.days;
    slot.days = 0;
    slot.parts = [];
    for (const portion of portions) {
      if (timeFor(portion, slot) === 0) continue;
      const days = Math.min(room, left.get(portion)!);
      give(slot, { child: portion.child, kind: portion.kind, days });
      room -= days;
      left.set(portion, left.get(portion)! - days);
    }
  }
}

function roundKeepingSum(amounts: number[]): number[] {
  const out = amounts.map(Math.floor);
  const left = Math.round(amounts.reduce((a, b) => a + b, 0)) - out.reduce((a, b) => a + b, 0);
  const byFraction = amounts.map((_, i) => i).sort((a, b) => amounts[b]! - out[b]! - (amounts[a]! - out[a]!));
  for (const i of byFraction.slice(0, left)) out[i]!++;
  return out;
}

/** One part for each kind and child, always in the same order. */
function aggregate(children: string[], parts: YearPart[]): YearPart[] {
  const kinds: YearPartKind[] = ["planned", "goal", "before4", "saved"];
  const out = new Map<string, YearPart>();
  for (const p of parts) {
    const key = `${p.child}|${p.kind}`;
    const known = out.get(key);
    if (known) known.days += p.days;
    else out.set(key, { ...p });
  }
  return [...out.values()].sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind) || children.indexOf(a.child) - children.indexOf(b.child));
}
