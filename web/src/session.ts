import type { User } from "./api.ts";

// Who last signed in on this device. It says which on-device database to open,
// so the app can start without asking the server.
const KEY = "parplan.user";

export function savedUser(): User | undefined {
  try {
    const user = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return typeof user?.id === "string" ? user : undefined;
  } catch {
    return undefined;
  }
}

export function saveUser(user: User): void {
  localStorage.setItem(KEY, JSON.stringify(user));
}

export function forgetUser(): void {
  localStorage.removeItem(KEY);
  localStorage.removeItem(PLAN);
}

// The plan that was open last on this device.
const PLAN = "parplan.plan";

export const savedPlan = (): string | null => localStorage.getItem(PLAN);

export const savePlan = (id: string): void => localStorage.setItem(PLAN, id);

/** Where to go after signing in. Only paths of this site, as the address may come from anyone. */
export function safeReturn(path: string | null, origin: string): string {
  try {
    const url = new URL(path ?? "/", origin);
    // "/.//evil.example" is a path here, but becomes "//evil.example", which isn't.
    if (url.origin === origin && !url.pathname.startsWith("//") && url.pathname !== "/signin") return url.pathname + url.search;
  } catch {
    // not an address
  }
  return "/";
}
