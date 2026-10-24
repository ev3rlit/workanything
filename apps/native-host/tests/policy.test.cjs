const { test } = require("node:test");
const assert = require("node:assert/strict");
const { NativeHost } = require("../policy.cjs");
const owner = { id: "operator", name: "운영자", editor: true, operator: true },
  peer = { id: "peer", name: "팀원", editor: true },
  viewer = { id: "viewer", editor: false };
const fixture = () => {
  let alive = true,
    inputs = 0;
  const host = new NativeHost({
    validate: async () => ({ window: "123", pid: 456, started: "789" }),
    alive: async () => {
      if (!alive) throw Error("ended");
    },
    open: async () => ({ width: 720, height: 480 }),
    frame: async (_capture, mime) => ({
      image: mime === "image/png" ? "png" : "jpeg",
      width: 720,
      height: 480,
    }),
    input: async () => inputs++,
    close: async () => {},
  });
  return { host, end: () => (alive = false), inputs: () => inputs };
};
test("registration is opaque, create is private, only shared controller can input and revoke resets controller", async () => {
  const { host, inputs } = fixture(),
    registration = await host.register({ label: "선택 창" });
  const rpc = (action, actor = owner, extra = {}) =>
    host.rpc({ action, actor, canvasId: "canvas", ...extra });
  assert.deepEqual(Object.keys(registration).sort(), ["id", "label"]);
  const { session } = await rpc("create", owner, {
    objectId: "object",
    registrationId: registration.id,
    shared: true,
  });
  assert.equal(session.shared, false);
  for (const field of [
    "pid",
    "window",
    "windowId",
    "target",
    "started",
    "capture",
  ])
    assert.equal(Object.hasOwn(session, field), false);
  assert.equal((await rpc("list", peer)).sessions.length, 0);
  await assert.rejects(rpc("frame", peer, { sessionId: session.id }), {
    code: "NATIVE_PRIVATE",
  });
  const action = (operation, actor = owner) =>
    rpc("action", actor, { sessionId: session.id, operation });
  await action({ type: "share", shared: true });
  await assert.rejects(action({ type: "text", text: "denied" }, peer), {
    code: "NATIVE_CONTROL",
  });
  await action({ type: "control", userId: peer.id });
  await action({ type: "text", text: "allowed" }, peer);
  assert.equal(inputs(), 1);
  await assert.rejects(action({ type: "text", text: "denied" }, owner), {
    code: "NATIVE_CONTROL",
  });
  await assert.rejects(
    action({ type: "text", text: "denied" }, { ...peer, editor: false }),
    { code: "NATIVE_CONTROL" },
  );
  await assert.rejects(action({ type: "share", shared: false }, peer), {
    code: "NATIVE_OWNER",
  });
  await action({ type: "share", shared: false });
  await assert.rejects(rpc("frame", peer, { sessionId: session.id }), {
    code: "NATIVE_PRIVATE",
  });
  assert.equal(
    (await rpc("state", owner, { sessionId: session.id })).session.controller,
    owner.id,
  );
  await assert.rejects(rpc("registrations", viewer), { code: "NATIVE_OWNER" });
  await host.close();
  assert.equal((await rpc("registrations")).registrations.length, 0);
});
test("ended target cannot receive input, session IDs and registrations never survive host restart", async () => {
  const { host, end, inputs } = fixture(),
    registration = await host.register({ label: "선택 창" });
  const input = {
    actor: owner,
    canvasId: "canvas",
    objectId: "object",
    registrationId: registration.id,
  };
  const { session } = await host.rpc({ ...input, action: "create" });
  end();
  assert.equal(
    (await host.rpc({ ...input, action: "state", sessionId: session.id }))
      .session.status,
    "ended",
  );
  await assert.rejects(
    host.rpc({
      ...input,
      action: "action",
      sessionId: session.id,
      operation: { type: "text", text: "bad" },
    }),
    { code: "NATIVE_ENDED" },
  );
  assert.equal(inputs(), 0);
  const next = fixture().host;
  await assert.rejects(
    next.rpc({ ...input, action: "state", sessionId: session.id }),
    { code: "NATIVE_GONE" },
  );
  await assert.rejects(next.rpc({ ...input, action: "create" }), {
    code: "NATIVE_REGISTRATION",
  });
});
test("revocation is checked after queued input and duplicate target has exactly one session", async () => {
  let unblock, entered;
  const started = new Promise((resolve) => (entered = resolve)),
    barrier = new Promise((resolve) => (unblock = resolve));
  const { host } = fixture();
  host.adapter.input = async () => {
    entered();
    await barrier;
  };
  const registration = await host.register({ label: "하나의 창" });
  await assert.rejects(host.register({ label: "중복 창" }), {
    code: "NATIVE_REGISTERED",
  });
  const body = {
    actor: owner,
    canvasId: "canvas",
    objectId: "object",
    registrationId: registration.id,
  };
  const { session } = await host.rpc({ ...body, action: "create" });
  await assert.rejects(host.rpc({ ...body, action: "create" }), {
    code: "NATIVE_REGISTRATION",
    status: 404,
  });
  const fresh = await host.register({ label: "같은 창 명시 재등록" });
  await assert.rejects(
    host.rpc({ ...body, registrationId: fresh.id, action: "create" }),
    {
      code: "NATIVE_IN_USE",
    },
  );
  const action = (operation) =>
    host.rpc({ ...body, action: "action", sessionId: session.id, operation });
  await action({ type: "share", shared: true });
  const delayed = action({ type: "text", text: "delay" });
  await started;
  const revoked = action({ type: "share", shared: false });
  const frame = host.rpc({
    ...body,
    actor: peer,
    action: "frame",
    sessionId: session.id,
  });
  unblock();
  await delayed;
  await revoked;
  await assert.rejects(frame, { code: "NATIVE_PRIVATE" });
});
test("concurrent create reserves the target before opening a capture and invalid object opens nothing", async () => {
  let unblock,
    opened = 0;
  const barrier = new Promise((resolve) => (unblock = resolve));
  const { host } = fixture();
  host.adapter.open = async () => {
    opened++;
    await barrier;
    return { width: 720, height: 480 };
  };
  const registration = await host.register({ label: "창" }),
    body = {
      actor: owner,
      canvasId: "canvas",
      registrationId: registration.id,
      action: "create",
    };
  await assert.rejects(host.rpc({ ...body, objectId: "bad/object" }), {
    code: "NATIVE_INPUT",
  });
  assert.equal(opened, 0);
  const first = host.rpc({ ...body, objectId: "object" });
  await assert.rejects(host.rpc({ ...body, objectId: "second" }), {
    code: "NATIVE_REGISTRATION",
    status: 404,
  });
  const fresh = await host.register({ label: "열기 대기 중 명시 재등록" });
  await assert.rejects(
    host.rpc({ ...body, registrationId: fresh.id, objectId: "second" }),
    {
      code: "NATIVE_IN_USE",
    },
  );
  unblock();
  await first;
  assert.equal(opened, 1);
});
test("32 explicit register/create/close cycles do not consume the outstanding-registration budget", async () => {
  const { host } = fixture(),
    ids = new Set();
  let opens = 0,
    closes = 0;
  host.adapter.open = async () => ({
    width: 720,
    height: 480,
    ordinal: ++opens,
  });
  host.adapter.close = async () => {
    closes++;
  };
  for (let index = 0; index < 32; index++) {
    const registration = await host.register({ label: `반복 ${index}` });
    assert(!ids.has(registration.id));
    ids.add(registration.id);
    const body = {
      actor: owner,
      canvasId: "canvas",
      objectId: "object",
      registrationId: registration.id,
    };
    const { session } = await host.rpc({ ...body, action: "create" });
    assert.deepEqual(
      (await host.rpc({ ...body, action: "registrations" })).registrations,
      [],
    );
    await host.rpc({ ...body, action: "delete", sessionId: session.id });
    assert.deepEqual(
      (await host.rpc({ ...body, action: "list" })).sessions,
      [],
    );
    await assert.rejects(host.rpc({ ...body, action: "create" }), {
      code: "NATIVE_REGISTRATION",
      status: 404,
    });
  }
  assert.equal(opens, 32);
  assert.equal(closes, 32);
});
test("16 currently unused registrations remain bounded and consuming one frees its slot", async () => {
  const { host } = fixture();
  host.adapter.validate = async (input) => ({
    window: input.window,
    pid: 456,
    started: "789",
  });
  const registrations = [];
  for (let index = 0; index < 16; index++)
    registrations.push(
      await host.register({ window: String(index), label: `등록 ${index}` }),
    );
  await assert.rejects(host.register({ window: "16", label: "초과" }), {
    code: "NATIVE_LIMIT",
  });
  const rpc = (action, extra = {}) =>
    host.rpc({ action, actor: owner, canvasId: "canvas", ...extra });
  assert.equal((await rpc("registrations")).registrations.length, 16);
  const { session } = await rpc("create", {
    objectId: "object",
    registrationId: registrations[0].id,
  });
  assert.equal((await rpc("registrations")).registrations.length, 15);
  const fresh = await host.register({
    window: "16",
    label: "비워진 등록 슬롯",
  });
  assert(!registrations.some((item) => item.id === fresh.id));
  assert.equal((await rpc("registrations")).registrations.length, 16);
  await assert.rejects(host.register({ window: "17", label: "다시 초과" }), {
    code: "NATIVE_LIMIT",
  });
  await rpc("delete", { sessionId: session.id });
});
test("four current sessions or pending opens remain bounded; replay is404 even at capacity", async () => {
  const { host } = fixture();
  host.adapter.validate = async (input) => ({
    window: input.window,
    pid: 456,
    started: "789",
  });
  let release,
    opens = 0;
  const barrier = new Promise((resolve) => (release = resolve));
  host.adapter.open = async () => {
    opens++;
    await barrier;
    return { width: 720, height: 480 };
  };
  const registrations = [];
  for (let index = 0; index < 5; index++)
    registrations.push(
      await host.register({ window: String(index), label: `창 ${index}` }),
    );
  const create = (index) =>
    host.rpc({
      action: "create",
      actor: owner,
      canvasId: "canvas",
      objectId: `object-${index}`,
      registrationId: registrations[index].id,
    });
  const pending = [0, 1, 2, 3].map(create);
  await assert.rejects(create(4), { code: "NATIVE_LIMIT" });
  assert.equal(opens, 4);
  release();
  const sessions = await Promise.all(pending);
  await assert.rejects(create(0), { code: "NATIVE_REGISTRATION", status: 404 });
  await assert.rejects(create(4), { code: "NATIVE_LIMIT" });
  await host.rpc({
    action: "delete",
    actor: owner,
    canvasId: "canvas",
    sessionId: sessions[0].session.id,
  });
  await create(4);
  assert.equal(opens, 5);
  await host.close();
});
test("failed opens consume their one-shot IDs, release pending targets and permit32 explicit retries", async () => {
  const { host } = fixture();
  let opens = 0;
  host.adapter.open = async () => {
    opens++;
    throw Error("deliberate open failure");
  };
  const old = new Set();
  for (let index = 0; index < 32; index++) {
    const registration = await host.register({
      label: "실패 뒤 명시적 재등록",
    });
    assert(!old.has(registration.id));
    old.add(registration.id);
    const body = {
      action: "create",
      actor: owner,
      canvasId: "canvas",
      objectId: "object",
      registrationId: registration.id,
    };
    await assert.rejects(host.rpc(body), /deliberate open failure/);
    await assert.rejects(host.rpc(body), {
      code: "NATIVE_REGISTRATION",
      status: 404,
    });
    assert.equal(
      (await host.rpc({ action: "list", actor: owner, canvasId: "canvas" }))
        .sessions.length,
      0,
    );
  }
  assert.equal(opens, 32);
  host.adapter.open = async () => ({ width: 720, height: 480 });
  const registration = await host.register({ label: "실제 재시도" });
  await host.rpc({
    action: "create",
    actor: owner,
    canvasId: "canvas",
    objectId: "object",
    registrationId: registration.id,
  });
  await host.close();
});
test("a failure after a capture handle is allocated closes it and never revives its consumed ID", async () => {
  const { host } = fixture();
  let closed;
  const capture = {
    get width() {
      throw Error("capture metadata failed");
    },
    height: 480,
  };
  host.adapter.open = async () => capture;
  host.adapter.close = async (value) => {
    closed = value;
  };
  const registration = await host.register({ label: "열린 capture 정리" });
  const body = {
    action: "create",
    actor: owner,
    canvasId: "canvas",
    objectId: "object",
    registrationId: registration.id,
  };
  await assert.rejects(host.rpc(body), /capture metadata failed/);
  assert.equal(closed, capture);
  await assert.rejects(host.rpc(body), {
    code: "NATIVE_REGISTRATION",
    status: 404,
  });
  const fresh = await host.register({ label: "명시 재등록" });
  assert.notEqual(fresh.id, registration.id);
});
test("bounded queue cannot postpone immediate sharing revocation and queued peer frames are denied", async () => {
  let unblock, entered;
  const started = new Promise((resolve) => (entered = resolve)),
    barrier = new Promise((resolve) => (unblock = resolve));
  const { host } = fixture();
  host.adapter.input = async () => {
    entered();
    await barrier;
  };
  const registration = await host.register({ label: "창" }),
    body = {
      actor: owner,
      canvasId: "canvas",
      objectId: "object",
      registrationId: registration.id,
    };
  const { session } = await host.rpc({ ...body, action: "create" });
  const sessionBody = { ...body, sessionId: session.id };
  await host.rpc({
    ...sessionBody,
    action: "action",
    operation: { type: "share", shared: true },
  });
  const delayed = host.rpc({
    ...sessionBody,
    action: "action",
    operation: { type: "text", text: "start" },
  });
  await started;
  const frames = Array.from({ length: 7 }, () =>
    assert.rejects(host.rpc({ ...sessionBody, actor: peer, action: "frame" }), {
      code: "NATIVE_PRIVATE",
    }),
  );
  await assert.rejects(
    host.rpc({ ...sessionBody, actor: peer, action: "frame" }),
    { code: "NATIVE_BUSY" },
  );
  const revoked = await host.rpc({
    ...sessionBody,
    action: "action",
    operation: { type: "share", shared: false },
  });
  assert.equal(revoked.state.shared, false);
  unblock();
  await delayed;
  await Promise.all(frames);
});
test("control revocation during OS focus preparation is checked immediately before XTest dispatch", async () => {
  let unblock,
    entered,
    dispatched = false;
  const started = new Promise((resolve) => (entered = resolve)),
    barrier = new Promise((resolve) => (unblock = resolve));
  const { host } = fixture();
  host.adapter.input = async (_target, _op, _state, authorize) => {
    entered();
    await barrier;
    authorize();
    dispatched = true;
  };
  const registration = await host.register({ label: "창" }),
    body = {
      actor: owner,
      canvasId: "canvas",
      objectId: "object",
      registrationId: registration.id,
    };
  const { session } = await host.rpc({ ...body, action: "create" }),
    sessionBody = { ...body, sessionId: session.id };
  await host.rpc({
    ...sessionBody,
    action: "action",
    operation: { type: "share", shared: true },
  });
  await host.rpc({
    ...sessionBody,
    action: "action",
    operation: { type: "control", userId: peer.id },
  });
  const pending = assert.rejects(
    host.rpc({
      ...sessionBody,
      actor: peer,
      action: "action",
      operation: { type: "text", text: "old controller" },
    }),
    { code: "NATIVE_PRIVATE" },
  );
  await started;
  await host.rpc({
    ...sessionBody,
    action: "action",
    operation: { type: "share", shared: false },
  });
  unblock();
  await pending;
  assert.equal(dispatched, false);
});
test("ended capture blocks input even while process/window identity still matches and registration cannot be reused", async () => {
  let captureLive = true;
  const { host, inputs } = fixture();
  host.adapter.captureAlive = async () => {
    if (!captureLive) throw Error("capture track ended");
  };
  const registration = await host.register({ label: "창" }),
    body = {
      actor: owner,
      canvasId: "canvas",
      objectId: "object",
      registrationId: registration.id,
    };
  const { session } = await host.rpc({ ...body, action: "create" });
  assert.deepEqual(
    (await host.rpc({ ...body, action: "registrations" })).registrations,
    [],
  );
  captureLive = false;
  await assert.rejects(
    host.rpc({
      ...body,
      action: "action",
      sessionId: session.id,
      operation: { type: "text", text: "bad" },
    }),
    { code: "NATIVE_ENDED" },
  );
  assert.equal(inputs(), 0);
  await assert.rejects(host.rpc({ ...body, action: "create" }), {
    code: "NATIVE_REGISTRATION",
  });
});
test("display permission is limited to pending own local main frame and rejects camera/audio/other origins", () => {
  const { captureRequestAllowed } = require("../policy.cjs"),
    expectedURL = "file:///app/native-host/capture.html",
    context = {
      pending: true,
      ownContents: true,
      currentURL: expectedURL,
      expectedURL,
    },
    details = { isMainFrame: true, requestingUrl: expectedURL, mediaTypes: [] };
  assert(captureRequestAllowed(context, "media", details));
  for (const mediaTypes of [
    ["video"],
    ["audio"],
    ["video", "audio"],
    undefined,
  ])
    assert(
      !captureRequestAllowed(context, "media", { ...details, mediaTypes }),
    );
  assert(
    !captureRequestAllowed({ ...context, pending: false }, "media", details),
  );
  assert(
    !captureRequestAllowed(
      { ...context, ownContents: false },
      "media",
      details,
    ),
  );
  assert(
    !captureRequestAllowed(
      { ...context, currentURL: "https://untrusted.example/" },
      "media",
      details,
    ),
  );
  assert(
    !captureRequestAllowed(context, "media", {
      ...details,
      isMainFrame: false,
    }),
  );
  assert(
    !captureRequestAllowed(context, "media", {
      ...details,
      requestingUrl: "file:///other.html",
    }),
  );
  assert(!captureRequestAllowed(context, "notifications", details));
});
