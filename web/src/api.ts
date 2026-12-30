// The parts of the server's API that need a connection.
import type { Role, SyncRequest, SyncResponse } from "./sync/protocol.ts";
import { HttpError } from "./sync/syncer.ts";

export interface User {
  id: string;
  name: string;
  email: string;
}

/** How people can sign in on this server. */
export interface SignInOptions {
  provider: boolean;
  passkeys: boolean;
  /** Nobody has an account yet. */
  setup: boolean;
}

export interface Passkey {
  id: string;
  name: string;
  createdAt: number;
  usedAt: number;
}

/** Something for a passkey to sign. */
export interface Challenge {
  challenge: string;
  site: string;
  /** For a new passkey. */
  user?: User;
  known?: string[];
}

/** What entitles someone to a new passkey, unless they're signed in. */
export type Entitlement = { setup: string; name: string } | { invite: string; name: string } | { link: string } | Record<string, never>;

export interface Sharing {
  members: { id: string; name: string; role: Role }[];
  invites: { id: string; role: Role; expiresAt: number }[];
}

export interface InvitePreview {
  scope: string;
  type: string;
  name: string;
  role: Role;
  invitedBy: string;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method, signal: AbortSignal.timeout(30_000) };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { "Content-Type": "application/json" };
  }
  const res = await fetch(path, init);
  const text = await res.text();
  // A proxy in front of the server may answer with something else than JSON.
  const isJson = res.headers.get("Content-Type")?.startsWith("application/json") ?? false;
  const data = isJson ? JSON.parse(text) : undefined;
  if (!res.ok) throw new HttpError(res.status, data?.error ?? `${method} ${path}: ${res.status}`);
  if (res.status !== 204 && !isJson) throw new HttpError(502, `${method} ${path}: the answer isn't JSON`);
  return data as T;
}

const id = encodeURIComponent;

export const api = {
  me: () => call<User>("GET", "/api/me"),
  sync: (req: SyncRequest) => call<SyncResponse>("POST", "/api/sync", req),
  logout: () => call<void>("POST", "/auth/logout"),

  signInOptions: () => call<SignInOptions>("GET", "/auth/options"),
  signInChallenge: () => call<Challenge>("POST", "/auth/passkeys/signin/challenge"),
  signIn: (answer: unknown) => call<User>("POST", "/auth/passkeys/signin", answer),
  passkeyChallenge: (by: Entitlement) => call<Challenge>("POST", "/auth/passkeys/challenge", by),
  addPasskey: (answer: unknown) => call<{ user: User; scope?: string; type?: string }>("POST", "/auth/passkeys", answer),
  passkeys: () => call<Passkey[]>("GET", "/auth/passkeys"),
  removePasskey: (passkey: string) => call<void>("DELETE", `/auth/passkeys/${id(passkey)}`),
  createPasskeyLink: () => call<{ token: string }>("POST", "/auth/links"),
  previewPasskeyLink: (token: string) => call<{ name: string }>("GET", `/auth/links/${id(token)}`),
  /** Like previewInvite, for someone who isn't signed in. Only on servers with passkeys. */
  previewInviteToNewcomer: (token: string) => call<InvitePreview>("GET", `/auth/invites/${id(token)}`),

  sharing: (scope: string) => call<Sharing>("GET", `/api/scopes/${id(scope)}/sharing`),
  createInvite: (scope: string, role: Role) => call<{ token: string }>("POST", `/api/scopes/${id(scope)}/invites`, { role }),
  deleteInvite: (scope: string, invite: string) => call<void>("DELETE", `/api/scopes/${id(scope)}/invites/${id(invite)}`),
  setMemberRole: (scope: string, member: string, role: Role) =>
    call<void>("PUT", `/api/scopes/${id(scope)}/members/${id(member)}`, { role }),
  removeMember: (scope: string, member: string) => call<void>("DELETE", `/api/scopes/${id(scope)}/members/${id(member)}`),
  previewInvite: (token: string) => call<InvitePreview>("GET", `/api/invites/${id(token)}`),
  acceptInvite: (token: string) => call<InvitePreview>("POST", `/api/invites/${id(token)}/accept`),
};

/** Explains a failed call to the user. */
export function errorMessage(err: unknown): string {
  if (err instanceof HttpError) {
    if (err.status === 401) return "Logga in igen för att göra det här.";
    if (err.status === 403) return "Bara ägare kan göra det här.";
    if (err.status === 404) return "Det här finns inte längre, eller så har du inte tillgång till det.";
    if (err.status === 409) return "Det måste finnas minst en ägare.";
    if (err.status === 422) return err.message; // written for the user
    return "Något gick fel på servern. Försök igen om en stund.";
  }
  return "Det här kräver kontakt med servern. Försök igen när du är uppkopplad.";
}

/** The screen where people sign in, in whichever way the server offers. */
export function loginUrl(returnTo = location.pathname + location.search): string {
  return `/signin?return=${encodeURIComponent(returnTo)}`;
}

/** Signs in through the login provider. */
export function providerUrl(returnTo: string): string {
  return `/auth/login?return=${encodeURIComponent(returnTo)}`;
}
