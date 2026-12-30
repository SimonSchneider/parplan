// Försäkringskassan's rules, one by one, with numbers worked out by hand from
// what they and the law say. See web/src/plan/rules.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { calculate, lateDays, PARENTS, Schedule, stateAt, suggestYears, topupMonthsAt, usualIncome, vacationYears, yearStats, type Child, type Period, type Pi, type PlanData, type Rest, type Result, type State } from "../src/plan/calc.ts";
import { addDays, holidays, isoWeek, parseDate, toYMD, weekRows } from "../src/plan/dates.ts";
import { dailyRate, daysFor, maxSgi, saveable } from "../src/plan/rules.ts";
import { tableNumber, taxOn, type TaxTable } from "../src/plan/tax.ts";

const ada: Child = { id: "ada", name: "Ada", birthDate: "2027-01-04", preschoolDate: "", births: 1, used: [{ sjuk: 0, lagsta: 0 }, { sjuk: 0, lagsta: 0 }] };
const usedUp = (kim: [number, number], robin: [number, number]): Child["used"] => [{ sjuk: kim[0], lagsta: kim[1] }, { sjuk: robin[0], lagsta: robin[1] }];
const period = (parent: Pi, start: string, end: string, daysPerWeek = 7, child = "ada"): Period => ({ parent, child, start, end, daysPerWeek });

function plan(change: Partial<PlanData> = {}): PlanData {
  return {
    children: [ada],
    parents: [{ name: "Kim", salary: 40_000, topups: [] }, { name: "Robin", salary: 30_000, topups: [] }],
    periods: [],
    goals: [],
    vacation: [new Set(), new Set()],
    leave: [new Map(), new Map()],
    rest: [new Map(), new Map()],
    ...change,
  };
}

const used = (r: Result, pi: Pi) => r.pools[0]!.used[pi];
const unpaid = (r: Result, pi: Pi) => r.months.reduce((n, m) => n + m.parents[pi].unpaid, 0);
const titles = (r: Result, type?: string) => r.issues.filter((i) => !type || i.type === type).map((i) => i.title);
/** Days in a row from a date, by date. */
const range = (from: string, n: number) => Array.from({ length: n }, (_, i) => toYMD(addDays(parseDate(from)!, i)));

test("a day pays 80 % of 97 % of the income, between the limits of the year", () => {
  assert.equal(dailyRate(40_000, 2026), 1020); // 480 000 × 0.97 × 0.8 / 365 = 1020.49
  assert.equal(maxSgi(2026), 592_000);
  assert.equal(maxSgi(2027), 596_000);
  assert.equal(dailyRate(80_000, 2026), 1259);
  assert.equal(dailyRate(80_000, 2027), 1267);
  assert.equal(dailyRate(80_000, 2031), 1267); // not known yet
  assert.equal(dailyRate(0, 2027), 250);
});

test("480 days for a child, 660 for twins and 840 for triplets", () => {
  assert.deepEqual([1, 2, 3].map(daysFor), [{ sjuk: 390, lagsta: 90 }, { sjuk: 480, lagsta: 180 }, { sjuk: 660, lagsta: 180 }]);
  assert.deepEqual([1, 2, 3].map(saveable), [96, 132, 168]);
});

test("one parent gets 300 days on sjukpenningnivå and all 90 on lägstanivå, but not the other's 90", () => {
  const r = calculate(plan({ periods: [period(0, "2027-01-04", "2028-02-27")] })); // 420 days
  assert.deepEqual(used(r, 0), { sjuk: 300, lagsta: 90 });
  assert.equal(unpaid(r, 0), 30);
  assert.equal(r.pools[0]!.reservedLeft(1), 90);
  assert.ok(titles(r, "error").includes("Kim har inga dagar kvar för Ada"));
});

test("the other parent can still use the reserved days", () => {
  const r = calculate(plan({ periods: [period(0, "2027-01-04", "2028-01-30"), period(1, "2028-01-31", "2028-06-04")] })); // 392, then 126 days
  assert.deepEqual(used(r, 1), { sjuk: 90, lagsta: 0 });
  assert.equal(unpaid(r, 1), 36);
  assert.equal(r.pools[0]!.left(), 0);
  assert.ok(titles(r, "error").includes("Dagarna för Ada är slut"));
});

test("fewer days are reserved for children born before 2016", () => {
  const old = { ...ada, birthDate: "2015-12-31" };
  assert.equal(calculate(plan({ children: [old] })).pools[0]!.reservedLeft(0), 60);
});

test("both parents on the same day use double days: 60, until 15 months, and not the reserved ones", () => {
  const together = calculate(plan({ periods: [period(0, "2027-01-04", "2027-03-14"), period(1, "2027-01-04", "2027-03-14")] })); // 70 days
  assert.equal(together.pools[0]!.doubleDays, 60);
  assert.equal(used(together, 1).sjuk, 60);
  assert.equal(unpaid(together, 1), 10);
  assert.deepEqual([together.pools[0]!.reservedLeft(0), together.pools[0]!.reservedLeft(1)], [80, 90]); // Kim had 10 days alone
  assert.ok(titles(together, "error").includes("För många dubbeldagar"));

  const late = calculate(plan({ periods: [period(0, "2028-04-03", "2028-04-09"), period(1, "2028-04-03", "2028-04-09")] }));
  assert.equal(used(late, 1).sjuk, 1); // 3 April only: she's 15 months on the 4th
  assert.equal(unpaid(late, 1), 6);
});

test("double days run out when only reserved days are left", () => {
  const almost = { ...ada, used: usedUp([90 + 205, 90], [0, 0]) };
  const r = calculate(plan({ children: [almost], periods: [period(0, "2027-02-01", "2027-02-07"), period(1, "2027-02-01", "2027-02-07")] }));
  // Five shared days are left: Kim, Robin, Kim, Robin, Kim. Then Robin is home alone, with days of their own.
  assert.equal(used(r, 0).sjuk, 295 + 3);
  assert.equal(r.pools[0]!.sharedLeft(), 0);
  assert.equal(unpaid(r, 0), 4);
});

test("parents of twins can be at home at the same time without double days", () => {
  const r = calculate(plan({ children: [{ ...ada, births: 2 }], periods: [period(0, "2027-01-04", "2027-06-20"), period(1, "2027-01-04", "2027-06-20")] }));
  assert.equal(r.pools[0]!.doubleDays, 0);
  assert.deepEqual([used(r, 0).sjuk, used(r, 1).sjuk, unpaid(r, 1)], [168, 168, 0]);
});

test("lägstanivå comes after 180 days on sjukpenningnivå", () => {
  // The better paid days go first, so at least the 210 that aren't reserved.
  const r = calculate(plan({ children: [{ ...ada, used: usedUp([300, 0], [0, 0]) }], periods: [period(0, "2027-02-01", "2027-02-07")] }));
  assert.deepEqual(used(r, 0), { sjuk: 300, lagsta: 7 });
  assert.equal(r.months[0]!.parents[0].benefit, 7 * 180);
});

test("from the fourth birthday, 96 days are left at most", () => {
  const r = calculate(plan({ periods: [period(0, "2031-01-06", "2031-06-01")] })); // 147 days
  assert.equal(used(r, 0).sjuk, 96);
  assert.equal(unpaid(r, 0), 51);
  assert.ok(titles(r, "error").includes("Fler än 96 dagar efter 4-årsdagen"));
  assert.ok(titles(r, "info").includes("384 dagar till före 4-årsdagen"));
  const planned = calculate(plan({ periods: [period(0, "2027-01-04", "2028-01-23"), period(1, "2028-01-24", "2028-01-30")] })); // 385 + 7
  assert.ok(!titles(planned).some((t) => t.includes("4-årsdagen")));
});

test("no days from the twelfth birthday, or more than 60 days before the birth", () => {
  const old = calculate(plan({ periods: [period(0, "2039-01-03", "2039-01-09")] }));
  assert.deepEqual([used(old, 0).sjuk, unpaid(old, 0)], [1, 6]);
  const early = calculate(plan({ periods: [period(0, "2026-11-02", "2026-11-08")] })); // the 60th day before is 5 November
  assert.deepEqual([used(early, 0).sjuk, unpaid(early, 0)], [4, 3]);
});

test("weekends need a workday next to them", () => {
  const weekend = calculate(plan({ leave: [new Map([["2027-02-06", "ada"], ["2027-02-07", "ada"]]), new Map()] }));
  assert.deepEqual(titles(weekend, "warn"), ["Helg utan arbetsdag intill"]);
  for (const workday of ["2027-02-05", "2027-02-08"]) {
    const r = calculate(plan({ leave: [new Map([["2027-02-06", "ada"], ["2027-02-07", "ada"], [workday, "ada"]]), new Map()] }));
    assert.deepEqual(titles(r, "warn"), [], workday);
  }
  // Easter is four free days, and needs one too.
  const easter = calculate(plan({ leave: [new Map([["2027-03-27", "ada"]]), new Map()] }));
  assert.deepEqual(titles(easter, "warn"), ["Helg utan arbetsdag intill"]);
});

test("five days a week protect the SGI after the first birthday", () => {
  const warned = (days: number, change: Partial<Child> = {}) => titles(calculate(plan({ children: [{ ...ada, ...change }], periods: [period(1, "2028-01-10", "2028-03-05", days)] })), "warn").includes("Robin kan förlora sin SGI");
  assert.equal(warned(4), true);
  assert.equal(warned(5), false);
  assert.equal(warned(3, { birthDate: "2027-06-01" }), false); // not one yet
  assert.equal(warned(3, { preschoolDate: "2028-01-10" }), false); // works the other days
  // Starting or ending in the middle of a week is fine, as they work before and after.
  assert.deepEqual(titles(calculate(plan({ periods: [period(1, "2028-01-12", "2028-02-15", 5)] })), "warn"), []);
});

test("vacation goes before leave and counts for the SGI", () => {
  const vacation = new Set(range("2028-01-17", 7));
  const r = calculate(plan({ periods: [period(1, "2028-01-10", "2028-01-30", 5)], vacation: [new Set(), vacation] }));
  assert.equal(used(r, 1).sjuk, 10);
  assert.deepEqual(titles(r, "warn"), []);
});

test("a period says whether the other weekdays are work or at home, and a day can say otherwise", () => {
  const go = (rest: Period["rest"], days: [string, Rest][] = [], preschoolDate = "") =>
    calculate(plan({ children: [{ ...ada, preschoolDate }], periods: [{ ...period(0, "2028-02-07", "2028-02-20", 4), rest }], rest: [new Map(days), new Map()] })); // two weeks, both Fridays without
  const salary = (r: Result) => Math.round((r.months[0]!.parents[0].salary / 40_000) * 21); // of 21 workdays
  assert.deepEqual([salary(go(undefined)), salary(go("home")), salary(go("work"))], [11, 11, 13]);
  assert.deepEqual([salary(go(undefined, [], "2028-01-10")), salary(go("home", [], "2028-01-10"))], [13, 11]);
  assert.deepEqual([salary(go("home", [["2028-02-11", "work"]])), salary(go("work", [["2028-02-11", "home"]]))], [12, 12]);
  for (const r of [go("home"), go("work")]) assert.equal(used(r, 0).sjuk, 8);
  // Only work protects the SGI on the fifth day.
  assert.deepEqual([titles(go("home"), "warn"), titles(go("work"), "warn")], [["Kim kan förlora sin SGI"], []]);
  assert.match(go("work", [["2028-02-11", "home"]]).issues.find((i) => i.type === "warn")!.text, /inte vecka 6 2028/);
});

test("a week marked as at home has no salary, also without any föräldrapenning", () => {
  const r = calculate(plan({ rest: [new Map(range("2028-02-07", 5).map((d) => [d, "home"])), new Map()] }));
  assert.deepEqual([r.months.length, r.months[0]!.parents[0].days, Math.round((r.months[0]!.parents[0].salary / 40_000) * 21)], [1, 0, 16]);
  assert.deepEqual(titles(r, "warn"), ["Kim kan förlora sin SGI"]);
});

test("the salary goes down by the workdays at home", () => {
  const month = (daysPerWeek: number, child: Partial<Child> = {}) => calculate(plan({ children: [{ ...ada, ...child }], periods: [period(0, "2027-02-01", "2027-02-28", daysPerWeek)] })).months[0]!.parents[0]; // four whole weeks
  const all = month(7);
  assert.deepEqual([all.days, all.salary, all.benefit], [28, 0, 28 * 1020]);
  assert.deepEqual([month(5).days, month(5).salary], [20, 0]); // weekends don't pay anything by themselves
  assert.equal(month(3).salary, 0); // at home without benefit on the other days
  assert.equal(month(3, { preschoolDate: "2027-01-01" }).salary, 40_000 * (2 / 5)); // at work then
  const weekends = calculate(plan({ leave: [new Map(range("2027-02-05", 3).map((d) => [d, "ada"])), new Map()] })).months[0]!.parents[0];
  assert.deepEqual([weekends.days, weekends.salary], [3, 40_000 * (19 / 20)]);
});

test("an employer's top-up is for the first months", () => {
  const parents: PlanData["parents"] = [{ name: "Kim", salary: 40_000, topups: [{ child: "ada", pct: 10, months: 2 }] }, plan().parents[1]];
  const r = calculate(plan({ parents, periods: [period(0, "2027-02-01", "2027-04-30")] }));
  assert.deepEqual(r.months.map((m) => m.parents[0].topup), [4000, 4000, 0]);
});

test("clearing a whole week means being back at work, and painted days win over periods", () => {
  const off = new Map<string, string | null>(range("2027-02-08", 7).map((d) => [d, null]));
  const r = calculate(plan({ periods: [period(0, "2027-02-01", "2027-02-28", 5)], leave: [off, new Map()] })).months[0]!.parents[0];
  assert.deepEqual([r.days, r.salary], [15, 10_000]);
});

test("a period takes its days from Monday on, and weekends only above five", () => {
  const days = (n: number) => new Schedule(plan({ periods: [period(0, "2027-02-04", "2027-02-14", n)] })).days[0].map((d) => Number(d.slice(-2)));
  assert.deepEqual(days(2), [4, 5, 8, 9]);
  assert.deepEqual(days(5), [4, 5, 8, 9, 10, 11, 12]);
  assert.deepEqual(days(6), [4, 5, 6, 8, 9, 10, 11, 12, 13]);
});

test("income is taxed together, with credit only for work", () => {
  const table: TaxTable = [
    { from: 1, to: 20_000, col1: 3000, col5: 5000 },
    { from: 20_001, to: 80_000, col1: 9000, col5: 13_000 },
    { from: 80_001, to: 100_000, col1: 33, col5: 38 },
  ];
  assert.equal(taxOn(30_000, 0, table), 9000);
  assert.equal(taxOn(0, 30_000, table), 13_000);
  assert.equal(taxOn(10_000, 20_000, table), 13_000 - 2000);
  assert.equal(taxOn(90_000, 0, table), 29_700);
  assert.equal(usualIncome({ name: "Kim", salary: 30_000, topups: [], taxTable: table }).net, 21_000);
  const at = (rate: number) => tableNumber({ Lund: [{ forsamling: "A", inkl: 0, exkl: rate }] }, { kommun: "Lund", forsamling: "A", churchTax: false });
  assert.deepEqual([32.5, 32.51, 33.49, 32].map(at), [32, 33, 33, 32]);
});

test("the days that are left are spread over the years, and goals are kept", () => {
  const p = plan({ periods: [period(0, "2027-01-04", "2027-07-04")], goals: [{ child: "ada", year: 2029, days: 25 }] });
  const schedule = new Schedule(p);
  const years = suggestYears(schedule, calculate(p, schedule), new Date(2026, 11, 29));
  assert.equal(years.reduce((n, y) => n + y.days + y.planned, 0), 480);
  assert.deepEqual(years.find((y) => y.year === 2029), { year: 2029, days: 25, planned: 0, fixed: true, parts: [{ child: "ada", kind: "goal", days: 25 }] });
  const later = years.filter((y) => y.year > 2031).reduce((n, y) => n + y.days, 0);
  assert.ok(later <= 96 && later > 0);
  assert.ok(years.at(-1)!.year >= 2038);
});

test("a year's days say which child they're for and why they're there", () => {
  const bo: Child = { ...ada, id: "bo", name: "Bo", birthDate: "2029-01-04" };
  const p = plan({ children: [ada, bo], periods: [period(0, "2027-01-04", "2027-07-02"), period(1, "2029-01-04", "2029-07-02", 7, "bo")] }); // 180 days each
  const schedule = new Schedule(p);
  const years = suggestYears(schedule, calculate(p, schedule), new Date(2026, 11, 29));
  const sum = (child: string, kind: string) => years.flatMap((y) => y.parts).reduce((n, x) => (x.child === child && x.kind === kind ? n + x.days : n), 0);
  // 480 - 180 - 96 can't be saved.
  for (const child of ["ada", "bo"]) assert.deepEqual(["planned", "before4", "saved"].map((k) => sum(child, k)), [180, 204, 96]);
  for (const y of years) assert.equal(y.parts.reduce((n, x) => n + x.days, 0), y.planned + y.days);
  const saved = years.filter((y) => y.parts.some((x) => x.kind === "saved"));
  assert.equal(saved[0]!.year, 2033); // Bo's 4th birthday is in January
  // What expires first goes first: never both children's at once, except in the year of the change.
  for (const kind of ["before4", "saved"]) {
    const withKind = (child: string) => years.filter((y) => y.parts.some((x) => x.child === child && x.kind === kind)).map((y) => y.year);
    assert.ok(withKind("ada").at(-1)! <= withKind("bo")[0]!, kind);
  }
  assert.ok(Math.max(...saved.slice(1, 5).map((y) => y.days)) - Math.min(...saved.slice(1, 5).map((y) => y.days)) <= 1);
});

const suggested = (p: PlanData, now = new Date(2026, 11, 29)) => {
  const schedule = new Schedule(p);
  const r = calculate(p, schedule);
  return { years: suggestYears(schedule, r, now), late: lateDays(schedule, r, now).map((x) => [x.child.id, x.days, x.age]) };
};

test("days are suggested after the date that the plan is fixed until", () => {
  // 181 days until 3 July 2027, and 10 in 2028. 480 - 191 - 96 = 193 before the 4th birthday.
  const p = plan({ periods: [period(0, "2027-01-04", "2027-07-03"), period(0, "2028-07-01", "2028-07-10")] });
  const added = (years: ReturnType<typeof suggested>["years"], year: number) => years.find((y) => y.year === year)?.days ?? 0;
  assert.equal(added(suggested(p).years, 2027), 0); // after the last leave, in 2028
  const early = suggested({ ...p, fixedUntil: "2027-09-30" });
  assert.ok(added(early.years, 2027) > 0);
  assert.equal(early.years.find((y) => y.year === 2028)!.planned, 10);
  assert.equal(early.years.reduce((n, y) => n + y.days + y.planned, 0), 480);
  // 2028 to 2030 are whole years, and 2028 has 10 already.
  const totals = [2028, 2029, 2030].map((y) => early.years.find((x) => x.year === y)!).map((y) => y.days + y.planned);
  assert.ok(Math.max(...totals) - Math.min(...totals) <= 1, `${totals}`);
  assert.deepEqual(early.late, []);
  const late = suggested({ ...p, fixedUntil: "2029-12-31" });
  assert.deepEqual([added(late.years, 2028), added(late.years, 2029), late.late.length], [0, 0, 0]);
});

test("it says which days there's no time for when the plan is fixed for long", () => {
  const p = plan({ periods: [period(0, "2027-01-04", "2027-07-02")] }); // 180 days, so 204 must be used by 4 January 2031
  assert.deepEqual(suggested({ ...p, fixedUntil: "2030-12-24" }).late, [["ada", 194, 4]]); // 25 December to 3 January are 10
  const after = suggested({ ...p, fixedUntil: "2031-06-30" });
  assert.deepEqual(after.late, [["ada", 204, 4]]);
  assert.equal(after.years.reduce((n, y) => n + y.days, 0), 96);
  const over = suggested({ ...p, fixedUntil: "2039-06-30" });
  assert.deepEqual(over.late, [["ada", 204, 4], ["ada", 96, 12]]);
  assert.deepEqual(over.years.map((y) => [y.year, y.planned, y.days]), [[2027, 180, 0]]);
});

test("nothing is lost with many years between the children", () => {
  const bo: Child = { ...ada, id: "bo", name: "Bo", birthDate: "2036-01-04" };
  const { years } = suggested(plan({ children: [ada, bo] }));
  assert.equal(years.reduce((n, y) => n + y.days, 0), 960);
});

test("vacation is counted from April until March, without weekends and holidays", () => {
  const vacation = new Set([...range("2027-03-29", 7), ...range("2027-05-03", 7)]); // Easter Monday is 29 March; Ascension Day 6 May
  const schedule = new Schedule(plan({ vacation: [vacation, new Set()] }));
  assert.equal(yearStats(schedule, 2026, []).vacation[0], 2); // 30 and 31 March
  assert.equal(yearStats(schedule, 2027, []).vacation[0], 2 + 4);
});

test("vacation is shown for every year from the first to the last", () => {
  // Midsummer's Eve is 25 June 2027, and 19 April 2030 is Good Friday, so nothing counts in that year.
  const p = plan({ vacation: [new Set(["2027-03-31", "2030-04-19"]), new Set([...range("2027-06-21", 7), "2029-07-02"])] });
  assert.deepEqual(vacationYears(new Schedule(p), []).map((y) => [y.year, ...y.vacation]), [[2026, 1, 0], [2027, 0, 4], [2028, 0, 0], [2029, 0, 1]]);
  assert.deepEqual(vacationYears(new Schedule(plan()), []), []);
  assert.deepEqual(vacationYears(new Schedule(plan({ vacation: [new Set(["2027-07-03"]), new Set()] })), []), []); // a Saturday
});

test("Swedish holidays and weeks", () => {
  const h = holidays(2027);
  assert.deepEqual(["2027-03-26", "2027-03-28", "2027-06-25", "2027-11-06"].map((d) => h.get(d)), ["Långfredagen", "Påskdagen", "Midsommarafton", "Alla helgons dag"]);
  assert.deepEqual(isoWeek(parseDate("2027-01-01")!), { week: 53, year: 2026 });
  const rows = weekRows(2027);
  assert.deepEqual([rows.length, rows[0]!.week, rows[0]!.days[4], rows[0]!.days[3]], [53, 53, "2027-01-01", undefined]);
  assert.deepEqual(["2027-02-30", "0002-01-01", "", "x"].map(parseDate), [undefined, undefined, undefined, undefined]);
});

const state = (kim: [number, number], robin: [number, number], double = 0, since4 = 0): State => ({ used: usedUp(kim, robin), double, since4 });
const counted = (from: string, s: State, change: Partial<PlanData> = {}) => plan({ from, children: [{ ...ada, state: s }], ...change });

test("with a state, days count from its date and what's before is a record", () => {
  // 100 days are known, whatever the period and the old count say about the time before.
  const p = counted("2027-03-10", state([100, 0], [5, 0]), { periods: [period(0, "2027-01-04", "2027-03-16")] });
  p.children[0]!.used = usedUp([50, 0], [0, 0]);
  const r = calculate(p);
  assert.deepEqual(used(r, 0), { sjuk: 107, lagsta: 0 }); // 10–16 March
  assert.deepEqual([r.pools[0]!.planned(0), r.pools[0]!.planned(1), r.pools[0]!.left()], [7, 0, 480 - 112]);
  // The months are whole, so that the income is right.
  assert.deepEqual(r.months.map((m) => m.parents[0].days), [28, 28, 16]);
  // On the date itself, it counts.
  assert.equal(calculate({ ...p, from: "2027-03-16" }).pools[0]!.planned(0), 1);
  assert.equal(calculate({ ...p, from: "2027-03-17" }).pools[0]!.planned(0), 0);
});

test("rules aren't checked before the date of the state", () => {
  const change = { periods: [period(0, "2027-01-04", "2027-03-31"), period(1, "2027-01-04", "2027-03-31")], leave: [new Map([["2028-02-05", "ada"]]), new Map()] as PlanData["leave"] };
  assert.deepEqual(titles(calculate(plan(change))).slice(0, 2), ["För många dubbeldagar", "Helg utan arbetsdag intill"]);
  const r = calculate(counted("2028-03-01", state([87, 0], [87, 0], 60), change));
  assert.deepEqual([titles(r, "error"), titles(r, "warn")], [[], []]);
});

test("days together before the date use up the 60, and don't use up the reserved ones", () => {
  const both = [period(0, "2027-06-07", "2027-06-13"), period(1, "2027-06-07", "2027-06-13")];
  const r = calculate(counted("2027-06-01", state([100, 0], [58, 0], 58), { periods: both }));
  assert.equal(r.pools[0]!.doubleDays, 60);
  assert.equal(unpaid(r, 1), 5);
  // Kim had 42 alone and takes 5 more. Robin had none alone.
  assert.deepEqual([r.pools[0]!.reservedLeft(0), r.pools[0]!.reservedLeft(1)], [90 - 47, 90]);
});

test("after the fourth birthday, a state knows how many of the 96 days are left", () => {
  // 300 were used by then, so 84 of 180 were lost. 10 of the 96 are used since.
  const r = calculate(counted("2031-06-02", state([200, 0], [110, 0], 0, 10), { periods: [period(1, "2031-06-02", "2031-09-07")] })); // 98 days
  assert.equal(r.pools[0]!.planned(1), 86);
  assert.ok(titles(r, "error").includes("Fler än 96 dagar efter 4-årsdagen"));
  // With 450 used by then, there were only 30 left, and nothing was lost.
  const few = calculate(counted("2031-06-02", state([300, 60], [90, 10], 0, 10), { periods: [period(1, "2031-06-02", "2031-07-06")] }));
  assert.equal(few.pools[0]!.planned(1), 20);
});

test("a state can be taken from the plan, and then changes nothing", () => {
  const p = plan({ periods: [period(0, "2027-01-04", "2027-10-31"), period(1, "2027-02-01", "2027-02-28"), period(1, "2027-11-01", "2028-05-31"), period(0, "2031-01-06", "2031-03-02")] });
  const whole = calculate(p);
  for (const date of ["2027-01-01", "2027-02-10", "2027-12-24", "2031-01-04", "2031-02-01", "2032-01-01"]) {
    const s = stateAt(p, date).get("ada")!;
    const from = { ...p, from: date, children: [{ ...ada, state: s }] };
    const r = calculate(from);
    assert.deepEqual([r.pools[0]!.state, r.pools[0]!.left(), r.pools[0]!.leftOn("2032-01-01"), r.months], [whole.pools[0]!.state, whole.pools[0]!.left(), whole.pools[0]!.leftOn("2032-01-01"), whole.months], date);
    assert.deepEqual(stateAt(from, date).get("ada"), s);
    assert.deepEqual(stateAt(from, "2032-01-01").get("ada"), whole.pools[0]!.state);
  }
});

test("the employer's months before the date still count", () => {
  const parents: PlanData["parents"] = [{ name: "Kim", salary: 40_000, topups: [{ child: "ada", pct: 10, months: 2 }] }, plan().parents[1]];
  const r = calculate(counted("2027-03-01", state([28, 0], [0, 0]), { parents, periods: [period(0, "2027-02-01", "2027-04-30")] }));
  assert.deepEqual(r.months.map((m) => m.parents[0].topup), [4000, 4000, 0]);
});

test("months of top-up used before the month of the date can be given", () => {
  const topup = { child: "ada", pct: 10, months: 3, used: 2 };
  const parents: PlanData["parents"] = [{ name: "Kim", salary: 40_000, topups: [topup] }, plan().parents[1]];
  // Records of one month only, but two are used. March is the third, though the date is in the middle of it.
  const p = counted("2027-03-10", state([60, 0], [0, 0]), { parents, periods: [period(0, "2027-02-01", "2027-04-30")] });
  const r = calculate(p);
  assert.deepEqual(r.months.map((m) => m.parents[0].topup), [4000, 4000, 0]);
  assert.deepEqual(["2027-02-20", "2027-03-31", "2027-04-01", "2027-06-01"].map((d) => topupMonthsAt(p, r.months, 0, topup, d)), [0, 2, 3, 3]);
  // Without a date, only the records count.
  assert.deepEqual(calculate({ ...p, from: undefined }).months.map((m) => m.parents[0].topup), [4000, 4000, 4000]);
});

test("nothing breaks without any children or dates", () => {
  for (const p of [plan({ children: [] }), plan(), plan({ children: [{ ...ada, birthDate: "" }], periods: [period(0, "", ""), period(1, "2027-02-01", "2027-01-01")] })]) {
    const schedule = new Schedule(p);
    const r = calculate(p, schedule);
    assert.deepEqual(r.months, []);
    suggestYears(schedule, r);
    for (const pi of PARENTS) assert.deepEqual(schedule.days[pi], []);
  }
});
