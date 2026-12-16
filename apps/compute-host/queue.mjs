import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { execute } from "./execute.mjs";
import { allowed, sha } from "./policy.mjs";
import { output, job } from "./protocol.ts";

export class Denied extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
  }
}
const failure = (error, kind) =>
  ["SOURCE_CHANGED", "RENDER", "IMAGE", "OUTPUT", "WORKER"].includes(
    error?.message,
  )
    ? error.message
    : kind === "render"
      ? "RENDER"
      : kind === "image"
        ? "IMAGE"
        : "WORKER";

export class Queue {
  #db;
  #items = [];
  #running = new Map();
  #cfg;
  #execute;
  #current;
  #stopping = false;
  #clock;
  constructor(cfg, current, run = execute) {
    this.#cfg = cfg;
    this.#current = current;
    this.#execute = run;
    const db = (this.#db = new DatabaseSync(join(cfg.root, "tasks.sqlite")));
    // One owner per private root. Keep a receipt even for jobs interrupted by a crash.
    db.exec(
      "PRAGMA locking_mode=EXCLUSIVE;BEGIN EXCLUSIVE; CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY,owner TEXT NOT NULL,state TEXT NOT NULL,receipt TEXT NOT NULL,result BLOB); COMMIT",
    );
    db.exec(
      "CREATE TABLE IF NOT EXISTS batches (id TEXT PRIMARY KEY REFERENCES tasks(id),scope TEXT NOT NULL, details TEXT NOT NULL, input TEXT NOT NULL);CREATE INDEX IF NOT EXISTS byScope ON batches(scope)",
    );
    const stale = db
      .prepare(
        "SELECT owner,receipt FROM tasks WHERE state IN ('running','queued')",
      )
      .all();
    for (const { owner, receipt } of stale)
      this.#save(owner, {
        ...JSON.parse(receipt),
        status: "interrupted",
        ended: Date.now(),
        code: "INTERRUPTED",
      });
    this.#clock = setInterval(() => this.#revoke(), 500);
    this.#clock.unref();
  }
  get running() {
    return this.#running.size;
  }
  get waiting() {
    return this.#items.length;
  }
  #save(owner, row, result = null) {
    const receipt = job.parse(row);
    this.#db
      .prepare(
        "INSERT INTO tasks(id,owner,state,receipt,result) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state,receipt=excluded.receipt,result=excluded.result",
      )
      .run(row.id, owner, row.status, JSON.stringify(receipt), result);
    return receipt;
  }
  find(owner, id) {
    const record = this.#db
      .prepare("SELECT receipt FROM tasks WHERE id=? AND owner=?")
      .get(id, owner);
    return record ? job.parse(JSON.parse(record.receipt)) : undefined;
  }
  result(owner, id) {
    const r = this.#db
      .prepare(
        "SELECT result FROM tasks WHERE id=? AND owner=? AND state='done'",
      )
      .get(id, owner);
    if (!r) throw new Denied(404, "MISSING");
    return Buffer.from(r.result);
  }
  history(owner, scope) {
    const rows = this.#db
      .prepare(
        "SELECT t.receipt,b.details,b.input FROM batches b JOIN tasks t ON b.id=t.id WHERE t.owner=? AND b.scope=? ORDER BY t.rowid DESC LIMIT 128",
      )
      .all(owner, scope);
    return rows.map((r) => ({
      job: JSON.parse(r.receipt),
      batch: JSON.parse(r.details),
      input: JSON.parse(r.input),
    }));
  }
  submit(owner, id, input, batch) {
    const cfg = this.#cfg;
    if (batch && input.kind === "image") throw new Denied(400, "FORMAT");
    if (this.#stopping || this.#current() !== owner || !allowed(cfg, input))
      throw new Denied(403, "SCOPE");
    const payload = JSON.stringify(input),
      digest = sha(payload);
    const existing = this.find(owner, id);
    if (existing) {
      if (
        existing.digest !== digest ||
        this.#db.prepare("SELECT details FROM batches WHERE id=?").get(id)
          ?.details !== JSON.stringify(batch)
      )
        throw new Denied(409, "CONFLICT");
      return existing;
    }
    if (this.#db.prepare("SELECT 1 FROM tasks WHERE id=?").get(id))
      throw new Denied(409, "CONFLICT");
    const weight = Buffer.byteLength(payload);
    if (
      this.waiting >= cfg.queue ||
      this.#items.reduce((n, i) => n + i.weight, weight) > 64 * 1024 * 1024
    )
      throw new Denied(429, "BUSY");
    const { bytes, n } = this.#db
      .prepare(
        "SELECT coalesce(sum(length(result)),0) AS bytes, count(*) AS n FROM tasks",
      )
      .get();
    if (bytes >= 1024 * 1024 * 1024 || n >= 100000)
      throw new Denied(507, "CAPACITY");
    let row;
    this.#db.exec("BEGIN");
    try {
      row = this.#save(owner, {
        id,
        digest,
        kind: input.kind,
        created: Date.now(),
        status: "queued",
      });
      if (batch)
        this.#db
          .prepare(
            "INSERT INTO batches(id,scope,details,input) VALUES(?,?,?,?)",
          )
          .run(id, batch.scope, JSON.stringify(batch), payload);
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
    this.#items.push({ owner, row, input, weight });
    this.#drain();
    return this.find(owner, id);
  }
  cancel(owner, id) {
    const current = this.find(owner, id);
    if (!current) throw new Denied(404, "MISSING");
    const active = this.#running.get(id);
    if (active) active.controller.abort("cancelled");
    else if (current.status === "queued") {
      this.#items = this.#items.filter((i) => i.row.id !== id);
      return this.#save(owner, {
        ...current,
        status: "cancelled",
        ended: Date.now(),
      });
    }
    return current;
  }
  #revoke() {
    const owner = this.#current();
    for (const task of this.#running.values())
      if (owner !== task.owner) task.controller.abort("revoked");
    this.#items = this.#items.filter((item) => {
      if (item.owner === owner) return true;
      this.#save(item.owner, {
        ...item.row,
        status: "cancelled",
        code: "REVOKED",
        ended: Date.now(),
      });
      return false;
    });
  }
  #drain() {
    if (this.#stopping) return;
    this.#revoke();
    while (this.#items.length && this.running < this.#cfg.slots) {
      const { owner, input, row } = this.#items.shift();
      const active = this.#save(owner, {
        ...row,
        status: "running",
        started: Date.now(),
      });
      const controller = new AbortController();
      const task = { controller, owner };
      this.#running.set(row.id, task);
      task.settled = this.#run(active, input, task).finally(() => {
        this.#running.delete(row.id);
        this.#drain();
      });
    }
  }
  async #run(row, input, { owner, controller }) {
    const timer = setTimeout(
      () => controller.abort("timeout"),
      this.#cfg.limitMs,
    );
    const { signal } = controller;
    try {
      const value = output.parse(
        await this.#execute(this.#cfg, row.id, input, signal),
      );
      if (value.kind !== input.kind) throw Error("OUTPUT");
      if (owner !== this.#current()) controller.abort("revoked");
      signal.throwIfAborted();
      this.#save(
        owner,
        { ...row, status: "done", ended: Date.now() },
        Buffer.from(JSON.stringify(value)),
      );
    } catch (error) {
      const interrupted = signal.reason === "shutdown";
      const timeout = signal.reason === "timeout";
      const status = interrupted
        ? "interrupted"
        : timeout || !signal.aborted
          ? "failed"
          : "cancelled";
      const code = interrupted
        ? "INTERRUPTED"
        : timeout
          ? "TIMEOUT"
          : signal.reason === "revoked"
            ? "REVOKED"
            : status === "failed"
              ? failure(error, input.kind)
              : undefined;
      this.#save(owner, { ...row, status, ended: Date.now(), code });
    } finally {
      clearTimeout(timer);
    }
  }
  async close() {
    this.#stopping = true;
    clearInterval(this.#clock);
    for (const { owner, row } of this.#items)
      this.#save(owner, {
        ...row,
        status: "interrupted",
        ended: Date.now(),
        code: "INTERRUPTED",
      });
    this.#items = [];
    const active = [...this.#running.values()];
    for (const task of active) task.controller.abort("shutdown");
    await Promise.all(active.map((t) => t.settled));
    this.#db.close();
  }
}
