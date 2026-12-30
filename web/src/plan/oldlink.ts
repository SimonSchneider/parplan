// Before there were accounts, a plan lived in its address: everything as JSON,
// compressed, after the "#". Those links still open, as a new plan.
import lz from "lz-string";
import type { Types } from "../schema.gen.ts";
import type { Store } from "../sync/store.ts";
import { PARENTS, type Pi } from "./calc.ts";
import { addDays, isPlanYear, parseDate, toYMD } from "./dates.ts";

type Loose = Record<string, unknown>;

/** Reads what's after the "#", if it's a plan. */
export function readOldLink(hash: string): Loose | undefined {
  try {
    const plan = JSON.parse(lz.decompressFromEncodedURIComponent(hash.replace(/^#/, "")) || "null");
    return Array.isArray(plan?.children) && Array.isArray(plan?.parents) ? plan : undefined;
  } catch {
    return undefined;
  }
}

const list = (v: unknown): Loose[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : []);
const text = (v: unknown, max = 100): string => (typeof v === "string" ? v.slice(0, max) : "");
const date = (v: unknown): string => (parseDate(text(v)) ? text(v) : "");
const number = (v: unknown, min: number, max: number): number | null => (v !== "" && v != null && Number.isFinite(Number(v)) ? Math.min(max, Math.max(min, Number(v))) : null);
const whole = (v: unknown, min: number, max: number): number | null => {
  const n = number(v, min, max);
  return n === null ? null : Math.round(n);
};
const pi = (v: unknown): Pi => (Number(v) === 1 ? 1 : 0);

/** Makes a plan of an old link. */
export function importOldPlan(store: Store, old: Loose, name: string, now = Date.now()): string {
  return store.batch(() => {
    let at = now; // keeps the order
    const year = (v: unknown) => (isPlanYear(Number(v)) ? Number(v) : undefined);
    const plan = store.createRoot("plan", { name });

    const ids = new Map<unknown, string>();
    for (const c of list(old["children"])) {
      const used = list(c["usedDays"]);
      const id = store.create("child", plan, {
        name: text(c["name"]),
        birthDate: date(c["birthDate"]),
        preschoolDate: date(c["preschoolDate"]),
        usedSjuk0: whole(used[0]?.["sjuk"], 0, 390),
        usedLagsta0: whole(used[0]?.["lagsta"], 0, 90),
        usedSjuk1: whole(used[1]?.["sjuk"], 0, 390),
        usedLagsta1: whole(used[1]?.["lagsta"], 0, 90),
        createdAt: at++,
      });
      ids.set(c["id"], id);
    }
    for (const p of PARENTS) {
      const parent = list(old["parents"])[p] ?? {};
      store.put("parent", `${plan}-parent-${p}`, plan, {
        parent: p,
        name: text(parent["name"]),
        salary: number(parent["salary"], 0, 10_000_000),
        kommun: text(parent["kommun"]),
        forsamling: text(parent["forsamling"]),
        churchTax: parent["churchTax"] === true,
      });
      for (const t of list(parent["topups"])) {
        store.create("topup", plan, { parent: p, child: ids.get(t["ci"]) ?? null, pct: number(t["pct"], 0, 100), months: whole(t["months"], 0, 120), createdAt: at++ });
      }
    }
    for (const r of list(old["rules"])) {
      store.create("rule", plan, { parent: pi(r["pi"]), child: ids.get(r["ci"]) ?? null, start: date(r["start"]), end: date(r["end"]), daysPerWeek: whole(r["dpw"], 1, 7) ?? 1, createdAt: at++ });
    }
    for (const g of list(old["yearlyPlans"])) {
      store.create("yearGoal", plan, { child: ids.get(g["ci"]) ?? null, year: year(g["year"]) ?? null, days: whole(g["days"], 0, 480), createdAt: at++ });
    }

    const days = new Map<string, Partial<Types["day"]>>();
    const change = (d: string, p: Pi, fields: Partial<Types["day"]>) => days.set(`${d}-${p}`, { ...days.get(`${d}-${p}`), date: d, parent: p, ...fields });
    for (const v of list(old["calendarVacation"])) {
      const end = parseDate(date(v["end"]));
      for (let d = parseDate(date(v["start"])); d && end && d <= end; d = addDays(d, 1)) change(toYMD(d), pi(v["pi"]), { vacation: true });
    }
    for (const [day, own] of Object.entries((old["calendarParentalOverrides"] ?? {}) as Record<string, unknown>)) {
      if (!date(day)) continue;
      if (own === "off") for (const p of PARENTS) change(day, p, { leave: "off" });
      if (!own || typeof own !== "object") continue;
      let byParent = own as Loose;
      // The very first links had one parent a day.
      if ("pi" in byParent) byParent = { [pi(byParent["pi"])]: byParent["ci"], [1 - pi(byParent["pi"])]: null };
      for (const p of PARENTS) if (`${p}` in byParent) change(day, p, { leave: ids.get(byParent[p]) ?? "off" });
    }
    for (const [key, fields] of days) store.put("day", `${plan}-${key}`, plan, fields);
    return plan;
  });
}
