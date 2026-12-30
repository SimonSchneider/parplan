import { useEffect, useMemo, useState } from "preact/hooks";
import { calculate, Schedule, type PlanData, type Result } from "../plan/calc.ts";
import { parentOf, planData, type ParentRow } from "../plan/model.ts";
import { taxData } from "../plan/tax.ts";
import type { Row, Store } from "../sync/store.ts";
import { useStore } from "../ui/context.tsx";

/** A plan and everything that follows from it. */
export interface PlanView {
  store: Store;
  row: Row<"plan">;
  data: PlanData;
  schedule: Schedule;
  result: Result;
  canEdit: boolean;
}

export function usePlan(id: string): PlanView | undefined {
  const store = useStore();
  useTax([parentOf(store, id, 0), parentOf(store, id, 1)]);
  return useMemo(() => {
    const row = store.get("plan", id);
    if (!row) return undefined;
    const data = planData(store, id, (p) => taxData.tableFor(p).table);
    const schedule = new Schedule(data);
    return { store, row, data, schedule, result: calculate(data, schedule), canEdit: store.can("editor", id) };
  }, [store, store.version, taxData.version, id]);
}

/** Reads the tax tables that these parents need. Without a municipality, that's none at all. */
function useTax(parents: ParentRow[]): void {
  const [, render] = useState(0);
  useEffect(() => taxData.subscribe(() => render((n) => n + 1)), []);
  const homes = parents.filter((p) => p.kommun);
  const key = homes.map((p) => `${p.kommun}|${p.forsamling}|${p.churchTax}`).join();
  useEffect(() => {
    if (homes.length > 0) void taxData.load(homes);
  }, [key, taxData.rates]);
}
