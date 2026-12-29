// Runs the application, the same Go code as elsewhere, on Cloudflare: one
// Durable Object holds the database and answers all requests.
import "./build/wasm_exec.js";
import program from "./build/parplan.wasm";
import { DurableObject } from "cloudflare:workers";

// More than the application accepts anywhere. The object's memory is limited.
const maxBody = 9 << 20;

export default {
  /** @param {Request} request */
  fetch(request, env) {
    return env.PARPLAN.get(env.PARPLAN.idFromName("main")).fetch(request);
  },
};

export class Parplan extends DurableObject {
  /** Resolves to the running program's function that answers a request. */
  #program;
  /** @param {Request} request */
  async fetch(request) {
    const body = await read(request);
    if (!body) return new Response("Too large\n", { status: 413 });
    let serve;
    try {
      serve = await this.#running(new URL(request.url));
    } catch (err) {
      console.error(err);
      return new Response("Parplan couldn't start. The Worker's logs say why.\n", { status: 500 });
    }
    return new Promise((answer) => {
      let out;
      let ended = false; // though not everything may have been sent yet
      const stream = new ReadableStream({ start: (c) => void (out = c), cancel: () => ended || cancel() });
      let open = true;
      const cancel = serve(
        { method: request.method, url: request.url, headers: [...request.headers], body },
        {
          begin: (status, headers) => answer(new Response([204, 304].includes(status) ? null : stream, { status, headers })),
          write(chunk) {
            try {
              out.enqueue(chunk);
            } catch {
              open = false;
            }
            return open;
          },
          end() {
            ended = true;
            try {
              out.close();
            } catch {
              // the client left first
            }
          },
        },
      );
    });
  }

  /** @param {URL} [opened] the address that somebody opened */
  #running(opened) {
    this.#program ??= this.#settings(opened).then((settings) => this.#start(settings)).catch((err) => {
      this.#program = undefined; // the next request tries again
      throw err;
    });
    return this.#program;
  }

  /**
   * The settings for the program, with defaults that make sense here. Without
   * PARPLAN_URL, it's the first address that somebody opened. That's kept, as
   * passkeys belong to an address.
   * @param {URL} [opened]
   */
  async #settings(opened) {
    const settings = {};
    for (const [name, value] of Object.entries(this.env)) {
      if (name.startsWith("PARPLAN_") && typeof value === "string") settings[name] = value;
    }
    if (!settings.PARPLAN_OIDC_ISSUER) settings.PARPLAN_PASSKEYS ??= "on"; // or nobody could sign in
    if (!settings.PARPLAN_URL) {
      let address = await this.ctx.storage.get("address");
      if (!address && opened) {
        if (opened.hostname !== "localhost") opened.protocol = "https:";
        address = opened.origin;
        await this.ctx.storage.put("address", address);
      }
      if (address) settings.PARPLAN_URL = address;
    }
    return settings;
  }

  /** Starts the program. This takes a request, as nothing may run before one. */
  #start(settings) {
    const { storage } = this.ctx;
    return new Promise((ready, failed) => {
      const go = new Go();
      let running = false;
      Object.assign(go.env, settings);
      // The program picks this up right away, before anything else can run.
      const host = {
        ready: (serve) => {
          running = true;
          ready(serve);
        },
        failed: (message) => failed(new Error(message)),
        exec(query, ...values) {
          const cursor = storage.sql.exec(query, ...values);
          return { columns: cursor.columnNames, rows: [...cursor.raw()] };
        },
        /** Keeps a transaction open until the function it passes on is called. */
        begin: (started) =>
          storage.transaction(async (tx) => {
            if (!(await new Promise((end) => started(end)))) tx.rollback();
          }),
      };
      WebAssembly.instantiate(program, go.importObject)
        .then((instance) => {
          globalThis.parplan = host;
          return go.run(instance);
        })
        .then(() => {
          // It couldn't start, or it crashed. Then the object starts over.
          failed(new Error("the program ended"));
          if (running) this.ctx.abort("the program crashed");
        }, failed);
    });
  }
}

/** Reads a request's body, or returns nothing if it's too large. */
async function read(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.length;
    if (size > maxBody) return undefined;
    chunks.push(chunk);
  }
  const body = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    body.set(chunk, at);
    at += chunk.length;
  }
  return body;
}
