import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { merge } from "../src/sync/merge.ts";
import type { Entity, Rejection, Scope, SyncRequest, SyncResponse } from "../src/sync/protocol.ts";
import { Storage } from "../src/sync/storage.ts";
import { Store } from "../src/sync/store.ts";
import { HttpError, Syncer, type SyncStatus, type Transport } from "../src/sync/syncer.ts";

/** The server's part of the protocol for one user, much simplified. */
class FakeServer implements Transport {
  entities = new Map<string, Entity & { seq: number }>();
  scopes = new Map<string, Scope>();
  seq = 0;
  requests: SyncRequest[] = [];
  /** Runs before a request is handled; may throw. */
  before = (_req: SyncRequest): void | Promise<void> => {};
  /** Runs after, when the answer could still get lost. */
  after = (): void => {};
  now = () => Date.now();

  async sync(request: SyncRequest): Promise<SyncResponse> {
    const req = structuredClone(request);
    this.requests.push(req);
    await this.before(req);
    const results = req.ops.map((op): Rejection => {
      if (op.create && !this.scopes.has(op.scope)) {
        this.scopes.set(op.scope, { id: op.scope, type: op.type, role: "owner", members: 1, cursor: 0 });
      }
      const role = this.scopes.get(op.scope)?.role;
      if (!role || role === "viewer") return "forbidden";
      const e = this.entities.get(op.id) ?? { id: op.id, type: op.type, scope: op.scope, fields: {}, stamps: {}, seq: 0 };
      merge(e, op);
      e.seq = ++this.seq;
      this.entities.set(op.id, e);
      if (op.id === op.scope && e.fields["deleted"]) this.scopes.delete(op.scope);
      return "";
    });
    const scopes = [...this.scopes.values()].map((s) => ({ ...s, cursor: this.seq, reset: !req.cursors[s.id] }));
    const changes = [...this.entities.values()]
      .filter((e) => this.scopes.has(e.scope) && e.seq > (req.cursors[e.scope] ?? 0))
      .map(({ seq: _, ...e }) => e);
    this.after();
    return structuredClone({ results, scopes, changes, more: false, now: this.now() });
  }
}

let users = 0;

async function device(server: FakeServer, user = `user-${++users}`) {
  const storage = await Storage.open(user);
  const store = await Store.open(user, storage);
  const syncer = new Syncer(store, server);
  const statuses: SyncStatus[] = [];
  const rejections: Rejection[] = [];
  syncer.onStatus = (s) => statuses.push(s);
  syncer.onRejected = (r) => rejections.push(...r);
  return {
    user,
    store,
    syncer,
    statuses,
    rejections,
    /** Waits until edits are stored, then syncs. */
    async sync() {
      await store.reload();
      await syncer.request();
    },
    names: () => store.all("child").map((i) => i.name).sort(),
  };
}

test("edits show at once and survive a restart without a server", async () => {
  const d = await device(new FakeServer());
  const plan = d.store.createRoot("plan", { name: "Vår plan" });
  const child = d.store.create("child", plan, { name: "Ada" });
  assert.equal(d.store.get("child", child)?.name, "Ada");
  assert.equal(d.store.get("child", child)?.births, null);
  assert.ok(d.store.can("owner", plan));
  d.store.update(d.store.get("child", child)!, { births: 2 });
  await d.store.reload();

  const restarted = await device(new FakeServer(), d.user);
  assert.equal(restarted.store.get("child", child)?.births, 2);
  assert.equal(restarted.store.unsyncedCount, 3);
});

test("two devices converge, and edits to different fields both survive", async () => {
  const server = new FakeServer();
  const a = await device(server);
  const b = await device(server);
  const plan = a.store.createRoot("plan", { name: "Vår plan" });
  const id = a.store.create("child", plan, { name: "Ada" });
  await a.sync();
  await b.sync();
  assert.equal(a.store.unsyncedCount, 0);

  a.store.update(a.store.get("child", id)!, { name: "Ada Maria" });
  b.store.update(b.store.get("child", id)!, { births: 2 });
  await b.sync();
  await a.sync();
  await b.sync();
  for (const d of [a, b]) {
    const { name, births } = d.store.get("child", id)!;
    assert.deepEqual({ name, births }, { name: "Ada Maria", births: 2 });
  }
});

test("a rejected edit is undone and reported, a rejected delete isn't reported", async () => {
  const server = new FakeServer();
  const d = await device(server);
  const plan = d.store.createRoot("plan", { name: "Vår plan" });
  const id = d.store.create("child", plan, { name: "Ada" });
  await d.sync();
  server.scopes.get(plan)!.role = "viewer";
  d.store.update(d.store.get("child", id)!, { name: "Bo" });
  assert.equal(d.store.get("child", id)?.name, "Bo");
  await d.sync();
  assert.equal(d.store.get("child", id)?.name, "Ada");
  assert.deepEqual(d.rejections, ["forbidden"]);
  assert.equal(d.store.can("editor", plan), false);
  d.store.remove(d.store.get("child", id)!);
  await d.sync();
  assert.equal(d.store.get("child", id)?.name, "Ada");
  assert.deepEqual(d.rejections, ["forbidden"]);
});

test("losing access removes the data from the device", async () => {
  const server = new FakeServer();
  const d = await device(server);
  const plan = d.store.createRoot("plan", { name: "Vår plan" });
  d.store.create("child", plan, { name: "Ada" });
  const kept = d.store.createRoot("plan", { name: "En annan" });
  await d.sync();
  const scope = server.scopes.get(plan)!;
  server.scopes.delete(plan);
  await d.sync();
  assert.deepEqual(d.store.all("plan").map((l) => l.id), [kept]);
  assert.deepEqual(d.names(), []);
  const restarted = await device(server, d.user);
  assert.deepEqual(restarted.names(), []);

  server.scopes.set(plan, scope);
  await d.sync();
  assert.deepEqual(d.names(), ["Ada"]);
});

test("deleting and undoing", async () => {
  const d = await device(new FakeServer());
  const plan = d.store.createRoot("plan", { name: "Vår plan" });
  const child = d.store.get("child", d.store.create("child", plan, { name: "Ada" }))!;
  await d.sync();
  d.store.remove(child);
  assert.deepEqual(d.names(), []);
  await d.sync();
  d.store.restore(child);
  await d.sync();
  assert.deepEqual(d.names(), ["Ada"]);
  d.store.remove(d.store.get("plan", plan)!);
  assert.deepEqual(d.names(), []); // its children go right away too
  await d.sync();
  assert.equal(d.store.unsyncedCount, 0);
  assert.deepEqual(d.rejections, []);
});

test("trying again while offline doesn't show", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const server = new FakeServer();
  const d = await device(server);
  server.after = () => {
    throw new TypeError("offline");
  };
  await d.syncer.request();
  await d.syncer.request();
  assert.deepEqual(d.statuses, ["offline"]); // or the notice would come and go
});

test("an answer that gets lost does no harm", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const server = new FakeServer();
  const d = await device(server);
  const plan = d.store.createRoot("plan", { name: "Vår plan" });
  d.store.create("child", plan, { name: "Ada" });
  server.after = () => {
    server.after = () => {};
    throw new TypeError("connection lost");
  };
  await d.sync();
  assert.equal(d.syncer.status, "offline");
  assert.equal(d.store.unsyncedCount, 2);
  t.mock.timers.tick(10_000);
  await d.syncer.request();
  assert.equal(d.syncer.status, "synced");
  assert.equal(d.store.unsyncedCount, 0);
  assert.deepEqual(d.names(), ["Ada"]);
});

/** Lets what doesn't wait for a timer finish. */
async function settle() {
  for (let i = 0; i < 50; i++) await new Promise((done) => setImmediate(done));
}

test("many edits made offline don't make it wait longer once the connection is back", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const server = new FakeServer();
  const d = await device(server);
  const plan = d.store.createRoot("plan", { name: "Vår plan" });
  server.before = () => {
    throw new TypeError("offline");
  };
  for (let i = 0; i < 8; i++) {
    d.store.create("child", plan, { name: `Child ${i}` });
    await d.sync();
  }
  await d.syncer.reconnected(); // too soon for the network, as happens
  assert.equal(d.syncer.status, "offline");
  server.before = () => {};
  t.mock.timers.tick(2_500);
  await settle();
  assert.equal(d.store.unsyncedCount, 0);
});

test("without a connection it tries less and less often, until there is one", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const server = new FakeServer();
  const d = await device(server);
  server.before = () => {
    throw new TypeError("offline");
  };
  await d.syncer.request();
  for (let second = 0; second < 600; second++) {
    t.mock.timers.tick(1_000);
    await new Promise((done) => setImmediate(done));
  }
  const tries = server.requests.length;
  assert.ok(tries > 8 && tries < 22, `${tries} requests in ten minutes`);
  await d.syncer.reconnected();
  server.before = () => {};
  t.mock.timers.tick(2_500);
  await settle();
  assert.equal(d.syncer.status, "synced");
});

test("a request made while another one fails isn't forgotten", async () => {
  const server = new FakeServer();
  const d = await device(server);
  d.store.createRoot("plan", { name: "Vår plan" });
  server.before = async () => {
    server.before = () => {};
    await Promise.resolve();
    void d.syncer.request(); // the connection is back
    throw new TypeError("offline");
  };
  await d.sync();
  assert.equal(d.syncer.status, "synced");
  assert.equal(d.store.unsyncedCount, 0);
});

test("edits made during a sync are kept and sent next", async () => {
  const server = new FakeServer();
  const d = await device(server);
  const plan = d.store.createRoot("plan", { name: "Vår plan" });
  const id = d.store.create("child", plan, { name: "Ada" });
  server.before = async () => {
    server.before = () => {};
    d.store.update(d.store.get("child", id)!, { name: "Ada Maria" });
  };
  await d.sync();
  assert.equal(d.store.get("child", id)?.name, "Ada Maria");
  assert.equal(server.entities.get(id)?.fields["name"], "Ada Maria");
  assert.equal(d.store.unsyncedCount, 0);
  assert.equal(server.requests.length, 2);
});

test("a big backlog goes out in order, in parts", async () => {
  const server = new FakeServer();
  const d = await device(server);
  const plan = d.store.createRoot("plan", { name: "Vår plan" });
  for (let i = 0; i < 450; i++) d.store.create("child", plan, { name: `${i}` });
  await d.sync();
  assert.deepEqual(server.requests.map((r) => r.ops.length), [200, 200, 51]);
  assert.equal(server.entities.size, 451);
  assert.deepEqual(d.rejections, []);
});

test("an ended session keeps edits, someone else's session never gets them", async () => {
  const server = new FakeServer();
  const d = await device(server);
  d.store.createRoot("plan", { name: "Vår plan" });
  server.before = () => {
    throw new HttpError(401, "not signed in");
  };
  await d.sync();
  assert.equal(d.syncer.status, "signedOut");
  assert.equal(d.store.unsyncedCount, 1);

  let wrongUser = 0;
  d.syncer.onWrongUser = () => wrongUser++;
  server.before = () => {
    throw new HttpError(409, "signed in as someone else");
  };
  await d.sync();
  assert.equal(wrongUser, 1);
  assert.equal(d.store.unsyncedCount, 1);
});

test("the server's time corrects the device's clock", async () => {
  const server = new FakeServer();
  server.now = () => Date.now() - 3_600_000;
  const d = await device(server);
  await d.sync();
  d.store.createRoot("plan", { name: "Vår plan" });
  await d.store.reload();
  const ms = parseInt(d.store.pending()[0]!.stamp.slice(0, 12), 16);
  assert.ok(Math.abs(ms - server.now()) < 5_000);
});

test("tabs follow each other through the database", async () => {
  const user = `user-${++users}`;
  const storage = await Storage.open(user);
  let changes = 0;
  const one = await Store.open(user, storage, { postMessage: () => changes++ });
  const two = await Store.open(user, await Storage.open(user));
  const plan = one.createRoot("plan", { name: "Vår plan" });
  await one.reload();
  assert.equal(changes, 1);
  two.createRoot("plan", { name: "En annan" }); // not saved yet when the reload starts
  await two.reload();
  assert.equal(two.get("plan", plan)?.name, "Vår plan");
  assert.equal(two.all("plan").length, 2);
});

test("the view after an edit is the same as when it's built anew", async () => {
  const d = await device(new FakeServer());
  const { store } = d;
  let seed = 1;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const view = (of = store) => JSON.stringify([...of.all("plan"), ...of.all("child")].sort((a, b) => (a.id < b.id ? -1 : 1)));
  const anew = async () => {
    const storage = await Storage.open(d.user);
    const built = view(await Store.open(d.user, storage));
    storage.close();
    return built;
  };
  let plans = [store.createRoot("plan", { name: "First" })];
  let children: ReturnType<typeof store.all<"child">> = [];
  for (let i = 0; i < 300; i++) {
    const plan = plans[random(plans.length)]!;
    const child = children[random(children.length || 1)]; // possibly deleted, or in a plan that is
    const what = random(20);
    if (what === 0) plans.push(store.createRoot("plan", { name: `Plan ${i}` }));
    else if (what === 1 && store.get("plan", plan)) store.remove(store.get("plan", plan)!);
    else if (what < 5 && child) store.remove(child);
    else if (what < 7 && child) store.restore(child);
    else if (what < 12 && child) store.batch(() => [1, 2].forEach((n) => store.update(child, { name: `Changed ${i} ${n}` })));
    else children.push({ ...store.all("child")[0]!, id: store.create("child", plan, { name: `Child ${i}` }), scope: plan, type: "child" });
    const quick = view();
    await store.reload();
    assert.equal(quick, await anew(), `after edit ${i}`);
    if (i % 7 > 0) continue;
    await d.syncer.request();
    assert.equal(view(), await anew(), `after the sync of edit ${i}`);
  }
  assert.ok(store.all("child").length > 10);
});

test("a failed device write blocks reload until the edits are saved", async () => {
  const name = crypto.randomUUID();
  const storage = await Storage.open(name);
  const store = await Store.open(name, storage);
  const plan = store.createRoot("plan", { name: "Vår plan" });
  await store.saved();
  const write = storage.addOps.bind(storage);
  const problem = new DOMException("Test quota exceeded", "QuotaExceededError");
  const errors: unknown[] = [];
  store.onSaveError = (e) => errors.push(e);
  storage.addOps = async () => { throw problem; };
  store.create("child", plan, { name: "Ada" });
  await assert.rejects(store.saved(), problem);
  assert.deepEqual(errors, [problem]);
  assert.equal((await Store.open(name, await Storage.open(name))).all("child").length, 0);
  assert.equal(store.all("child").length, 1);
  assert.equal(store.pending().length, 1); // only the saved plan
  await store.reload();
  await assert.rejects(store.saved(), problem);
  storage.addOps = write;
  await store.retrySave();
  await store.saved();
  assert.equal(store.pending().length, 2);
  assert.equal((await Store.open(name, await Storage.open(name))).all("child")[0]!.name, "Ada");
});
