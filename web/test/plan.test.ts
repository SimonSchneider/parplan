import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import lz from "lz-string";
import { calculate, Schedule } from "../src/plan/calc.ts";
import { childrenOf, clearOwnLeave, createPlan, daysOf, hasOwnLeave, paint, planData, removeChild } from "../src/plan/model.ts";
import { importOldPlan, readOldLink } from "../src/plan/oldlink.ts";
import { adoptLocal, LOCAL } from "../src/sync/local.ts";
import { Storage } from "../src/sync/storage.ts";
import { Store } from "../src/sync/store.ts";

const open = async (user: string = crypto.randomUUID()) => Store.open(user, await Storage.open(user));

function newPlan(store: Store) {
  const id = createPlan(store, { name: "Vår plan", child: { name: "Ada", birthDate: "2027-01-04", births: 1 }, parents: [{ name: "Kim", salary: 40_000 }, { name: "Robin", salary: null }] });
  return { id, child: childrenOf(store, id)[0]!.id };
}
const schedule = (store: Store, plan: string) => new Schedule(planData(store, plan));

test("painting leave and vacation takes turns, and what the periods say isn't stored", async () => {
  const store = await open();
  const { id, child } = newPlan(store);
  store.create("rule", id, { parent: 0, child, start: "2027-02-01", end: "2027-02-05", daysPerWeek: 5 });
  const go = (dates: string[], brush: Parameters<typeof paint>[5], add: boolean) => paint(store, id, schedule(store, id), 0, dates, brush, add);

  go(["2027-02-02"], { vacation: true }, true);
  assert.equal(schedule(store, id).onLeave(0, "2027-02-02"), undefined);
  go(["2027-02-02"], { vacation: true }, false);
  assert.equal(schedule(store, id).onLeave(0, "2027-02-02"), undefined); // stays off until it's painted again
  go(["2027-02-02", "2027-02-08"], { child }, true);
  assert.deepEqual(schedule(store, id).days, [["2027-02-01", "2027-02-02", "2027-02-03", "2027-02-04", "2027-02-05", "2027-02-08"], []]);
  assert.deepEqual(daysOf(store, id).filter((d) => d.leave).map((d) => d.date), ["2027-02-08"]);
  go(["2027-02-03", "2027-02-08"], { child }, false);
  assert.equal(schedule(store, id).days[0].length, 4);
  assert.ok(hasOwnLeave(store, id));
  clearOwnLeave(store, id);
  assert.equal(schedule(store, id).days[0].length, 5);
});

test("a day without leave can be painted as at home, and back to work", async () => {
  const store = await open();
  const { id, child } = newPlan(store);
  store.create("rule", id, { parent: 0, child, start: "2027-02-01", end: "2027-02-07", daysPerWeek: 4 });
  const go = (dates: string[], brush: Parameters<typeof paint>[5], add: boolean) => paint(store, id, schedule(store, id), 0, dates, brush, add);
  const friday = () => schedule(store, id).atHome(0, "2027-02-05");
  assert.equal(friday(), true); // as periods always have been
  go(["2027-02-05"], { home: true }, false);
  assert.equal(friday(), false);
  go(["2027-02-05", "2027-02-06", "2027-02-04"], { home: true }, true);
  assert.equal(friday(), true);
  assert.equal(schedule(store, id).days[0].length, 3); // it takes the place of leave
  assert.equal(schedule(store, id).atHome(0, "2027-02-06"), false); // a Saturday
  go(["2027-02-04"], { child }, true);
  assert.equal(schedule(store, id).days[0].length, 4);
  go(["2027-02-10"], { home: true }, true);
  assert.equal(schedule(store, id).atHome(0, "2027-02-10"), true);
  go(["2027-02-10"], { vacation: true }, true);
  assert.equal(schedule(store, id).atHome(0, "2027-02-10"), false);
  go(["2027-02-11"], { home: true }, true);
  clearOwnLeave(store, id);
  assert.equal(schedule(store, id).atHome(0, "2027-02-11"), false);
  assert.equal(hasOwnLeave(store, id), false);
});

test("removing a child removes what's about it", async () => {
  const store = await open();
  const { id, child } = newPlan(store);
  store.create("rule", id, { parent: 0, child, start: "2027-02-01", end: "2027-02-05" });
  store.create("topup", id, { parent: 0, child, pct: 10, months: 6 });
  paint(store, id, schedule(store, id), 1, ["2027-02-08"], { child }, true);
  removeChild(store, store.get("child", child)!);
  assert.deepEqual([store.all("rule", id), store.all("topup", id)], [[], []]);
  assert.equal(hasOwnLeave(store, id), false);
  assert.deepEqual(calculate(planData(store, id)).months, []);
});

test("an old link becomes a plan", async () => {
  const old = {
    children: [{ id: "id1_x", name: "Ada", birthDate: "2026-02-10", preschoolDate: "", usedDays: [{ sjuk: 12, lagsta: 0 }, { sjuk: 0, lagsta: 3 }] }],
    parents: [{ name: "Kim", salary: 45000, topups: [{ ci: "id1_x", pct: 10, months: 6 }], kommun: "Lund", forsamling: "Lunds östra", churchTax: true }, { name: "Robin", salary: 40000, topups: [] }],
    rules: [{ id: "id2_x", pi: 1, ci: "id1_x", start: "2026-09-07", end: "2026-09-13", dpw: 5 }],
    yearlyPlans: [{ id: "id3_x", ci: "id1_x", year: 2028, days: 20 }],
    calendarVacation: [{ id: "id4_x", pi: 0, start: "2026-07-06", end: "2026-07-08" }],
    calendarParentalOverrides: { "2026-09-07": "off", "2026-09-21": { 0: "id1_x", 1: null }, "2026-09-22": { pi: 1, ci: "id1_x" } },
  };
  const link = readOldLink(`#${lz.compressToEncodedURIComponent(JSON.stringify(old))}`)!;
  const store = await open();
  const id = importOldPlan(store, link, "Importerad plan");
  const data = planData(store, id);
  const { days } = new Schedule(data);
  assert.deepEqual(days, [["2026-09-21"], ["2026-09-08", "2026-09-09", "2026-09-10", "2026-09-11", "2026-09-22"]]);
  assert.deepEqual([...data.vacation[0]], ["2026-07-06", "2026-07-07", "2026-07-08"]);
  assert.deepEqual(data.children[0]!.used, [{ sjuk: 12, lagsta: 0 }, { sjuk: 0, lagsta: 3 }]);
  assert.deepEqual([data.parents[0].name, data.parents[0].salary, data.parents[0].topups.length, data.goals[0]!.days], ["Kim", 45000, 1, 20]);
  for (const bad of ["", "#", "#nonsense", `#${lz.compressToEncodedURIComponent("{}")}`, `#${lz.compressToEncodedURIComponent("null")}`]) assert.equal(readOldLink(bad), undefined);
});

test("a plan made without an account moves to the one that signs in", async () => {
  const local = await open(LOCAL);
  const { id } = newPlan(local);
  await local.saved();
  const user = await Storage.open("someone");
  await adoptLocal(user);
  const store = await Store.open("someone", user);
  assert.equal(store.get("plan", id)?.name, "Vår plan");
  assert.equal(store.pending().length, 4);
  assert.deepEqual((await open(LOCAL)).all("plan"), []);
});
