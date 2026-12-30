import { randomUUID } from "node:crypto";
import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test";

/** A name nobody else in the shared database has. */
export function unique(name: string): string {
  return `${name}-${randomUUID().slice(0, 6)}`;
}

/** Signs in on a device of its own, or the given one. */
export async function signIn(on: Browser | BrowserContext, name: string, path = "/account"): Promise<Page> {
  const context = "newContext" in on ? await on.newContext() : on;
  const page = await context.newPage();
  await page.goto(path);
  // Invitations lead here by themselves.
  if (!path.startsWith("/invite")) await page.getByRole("link", { name: "Logga in" }).first().click();
  await page.getByLabel("Name").fill(name);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("banner")).toBeVisible();
  // The first time, the app opens again once it knows who has signed in.
  await page.waitForFunction(() => localStorage.getItem("parplan.user") !== null);
  await page.waitForFunction(() => performance.getEntriesByType("navigation").some((n) => (n as PerformanceNavigationTiming).type === "reload"));
  await page.waitForFunction(async () => !!(await navigator.serviceWorker.ready));
  return page;
}

/** Fills in the form for a new plan. The child is Ada, the parents Kim and Robin. */
export async function newPlan(page: Page, options: { name?: string; birthDate?: string } = {}): Promise<string> {
  await page.goto("/new");
  await page.getByLabel("Namn").first().fill(options.name ?? "Ada");
  await page.getByLabel("Född, eller beräknad födsel").fill(options.birthDate ?? "2027-01-04");
  const [kim, robin] = [page.getByRole("group", { name: "Ena föräldern" }), page.getByRole("group", { name: "Andra föräldern" })];
  await kim.getByLabel("Namn").fill("Kim");
  await kim.getByLabel("Månadslön").fill("40 000");
  await robin.getByLabel("Namn").fill("Robin");
  await robin.getByLabel("Månadslön").fill("35000 kr");
  await page.getByRole("button", { name: "Skapa planen" }).click();
  await expect(page).toHaveURL(/\/plans\/[^/]+$/);
  return new URL(page.url()).pathname;
}

export async function addPeriod(page: Page, who: string, start: string, end: string, days = 7): Promise<void> {
  await page.getByRole("button", { name: /^Lägg till/ }).first().click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("radio", { name: who }).check();
  await sheet.getByLabel("Första dagen").fill(start);
  await sheet.getByLabel("Sista dagen").fill(end);
  await sheet.getByRole("radio", { name: `${days}`, exact: true }).check();
  await sheet.getByRole("button", { name: /^Lägg till/ }).click();
  await expect(sheet).toBeHidden();
}

/**
 * Waits until the server has all edits, or until this many are stored on the
 * device. Reloading sooner, as no person could, loses the last edit.
 */
export async function synced(page: Page, waiting = 0): Promise<void> {
  await expect.poll(() => page.evaluate(countUnsynced)).toBe(waiting);
}

/** Reads the app's own database, as nothing on screen shows this online. */
async function countUnsynced(): Promise<number> {
  const { id } = JSON.parse(localStorage.getItem("parplan.user") ?? '{"id":"local"}');
  const wait = <T>(r: IDBRequest<T>) => new Promise<T>((ok, fail) => ((r.onsuccess = () => ok(r.result)), (r.onerror = fail)));
  const db = await wait(indexedDB.open(`parplan-${id}`));
  const n = await wait(db.transaction("outbox").objectStore("outbox").count());
  db.close();
  return n;
}
