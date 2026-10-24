const { test } = require("node:test");
const assert = require("node:assert/strict");
const { NativeHost } = require("../policy.cjs");
const owner = { id: "owner", name: "Owner", editor: true, operator: true };
function fixture() {
  const closed = [];
  const host = new NativeHost({
    validate: async ({ target }) => ({ window: target }),
    alive: async () => {},
    open: async (target) => ({ target, width: 720, height: 480 }),
    close: async (capture) => closed.push(capture.target.window),
  });
  const create = async (namespace, canvasId, target) => {
    const registration = await host.register({ target, label: target });
    return host.rpc({
      namespace,
      canvasId,
      projectId: "project",
      action: "create",
      actor: owner,
      objectId: "object",
      registrationId: registration.id,
    });
  };
  return { host, closed, create };
}
test("scope cleanup frees the four-slot budget while isolating another installation and private session data", async () => {
  const { host, closed, create } = fixture();
  const first = await create("installation-a", "deleted", "a1");
  await create("installation-a", "deleted", "a2");
  await create("installation-b", "deleted", "b1");
  await create("installation-b", "kept", "b2");
  const waiting = await host.register({ target: "a3", label: "a3" });
  const fifth = {
    namespace: "installation-a",
    canvasId: "fifth",
    projectId: "project",
    action: "create",
    actor: owner,
    objectId: "object",
    registrationId: waiting.id,
  };
  await assert.rejects(host.rpc(fifth), {
    code: "NATIVE_LIMIT",
  });
  const inventory = await host.rpc({
    namespace: "installation-a",
    action: "scope-inventory",
  });
  assert.deepEqual(inventory, {
    scopes: [
      { canvasId: "deleted", projectId: "project", sessions: 2, pending: 0 },
    ],
  });
  await assert.rejects(
    host.rpc({
      namespace: "installation-b",
      action: "state",
      canvasId: "deleted",
      actor: owner,
      sessionId: first.session.id,
    }),
    { code: "NATIVE_GONE" },
  );
  assert.deepEqual(
    await host.rpc({
      namespace: "installation-a",
      action: "scope-close",
      canvasIds: ["deleted"],
    }),
    { closed: 2, cancelledPending: 0 },
  );
  assert.deepEqual(closed.sort(), ["a1", "a2"]);
  assert.equal(host.sessions.size, 2);
  await host.rpc(fifth);
  assert.equal(
    (
      await host.rpc({
        namespace: "installation-b",
        action: "list",
        canvasId: "deleted",
        actor: owner,
      })
    ).sessions.length,
    1,
  );
  await host.close();
});
test("a scope deleted during actual open allocation cannot publish a late session and releases its capture", async () => {
  const { host, closed, create } = fixture();
  let finish, entered;
  const started = new Promise((resolve) => (entered = resolve));
  host.adapter.open = async (target) => {
    entered();
    await new Promise((resolve) => (finish = resolve));
    return { target, width: 720, height: 480 };
  };
  const opening = create("installation-a", "deleted", "pending");
  await started;
  assert.equal(
    (await host.rpc({ namespace: "installation-a", action: "scope-inventory" }))
      .scopes[0].pending,
    1,
  );
  assert.deepEqual(
    await host.rpc({
      namespace: "installation-a",
      action: "scope-close",
      canvasIds: ["deleted"],
    }),
    { closed: 0, cancelledPending: 1 },
  );
  finish();
  await assert.rejects(opening, { code: "NATIVE_SCOPE_GONE" });
  assert.deepEqual(closed, ["pending"]);
  assert.equal(host.sessions.size, 0);
  assert.equal(host.pendingScopes.size, 0);
  assert.equal(host.pendingTargets.size, 0);
});
test("failed receiver cleanup remains reconcilable but cannot receive input or frames", async () => {
  const { host, create } = fixture();
  const { session } = await create("installation-a", "deleted", "retry");
  host.adapter.close = async () => {
    throw Error("close failed");
  };
  await assert.rejects(
    host.rpc({
      namespace: "installation-a",
      action: "scope-close",
      canvasIds: ["deleted"],
    }),
    { code: "NATIVE_SCOPE_CLEANUP" },
  );
  assert.equal(
    (await host.rpc({ namespace: "installation-a", action: "scope-inventory" }))
      .scopes[0].sessions,
    1,
  );
  await assert.rejects(
    host.rpc({
      namespace: "installation-a",
      action: "frame",
      canvasId: "deleted",
      actor: owner,
      sessionId: session.id,
    }),
    { code: "NATIVE_GONE" },
  );
  host.adapter.close = async () => {};
  await host.rpc({
    namespace: "installation-a",
    action: "scope-close",
    canvasIds: ["deleted"],
  });
  assert.equal(host.sessions.size, 0);
});
test("ordinary owner close remains available without an object-existence dependency", async () => {
  const { host, create, closed } = fixture();
  const { session } = await create("installation-a", "kept", "object-removed");
  assert.equal(
    (
      await host.rpc({
        namespace: "installation-a",
        action: "list",
        canvasId: "kept",
        actor: owner,
      })
    ).sessions.length,
    1,
  );
  await host.rpc({
    namespace: "installation-a",
    action: "delete",
    canvasId: "kept",
    actor: owner,
    sessionId: session.id,
  });
  assert.equal(host.sessions.size, 0);
  assert.deepEqual(closed, ["object-removed"]);
  await assert.rejects(host.rpc({ action: "scope-inventory" }), {
    code: "NATIVE_SCOPE",
  });
});
