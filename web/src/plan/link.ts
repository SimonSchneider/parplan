import type { Store } from "../sync/store.ts";
import { importOldPlan, readOldLink } from "./oldlink.ts";

// Which plan an old link became on this device. People may have bookmarked it.
const IMPORTED = "parplan.imported.";

/** Opens the plan in an old link, if there's one in the address. Reports whether it's new here. */
export async function importFromLink(store: Store): Promise<boolean> {
  const old = location.hash.length > 1 ? readOldLink(location.hash) : undefined;
  if (!old) return false;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(location.hash)));
  const key = IMPORTED + Array.from(digest.slice(0, 12), (b) => b.toString(16).padStart(2, "0")).join("");
  const before = localStorage.getItem(key);
  const known = before !== null && store.get("plan", before) !== undefined;
  const plan = known ? before : importOldPlan(store, old, "Importerad plan");
  await store.saved();
  localStorage.setItem(key, plan);
  history.replaceState(null, "", `/plans/${plan}`);
  return !known;
}
