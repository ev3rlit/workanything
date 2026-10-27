const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { mkdtemp, writeFile, readFile, rm } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createProgressiveStreams } = require("../progressive-stream.cjs");

async function fixture(t, overrides = {}) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "wa-progressive-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const config = path.join(directory, "agents.json");
  const profile = {
    id: "model",
    label: "내 모델",
    model: "local",
    transport: "local-http",
    endpoint: "http://127.0.0.1:8089/v1/chat/completions",
    keyEnv: "PRIVATE_KEY",
    ...overrides,
  };
  await writeFile(
    config,
    JSON.stringify({
      adapters: {
        [JSON.stringify(["http://127.0.0.1:4780", "agent", "model"])]: profile,
      },
    }),
    { mode: 0o600 },
  );
  const children = [],
    sent = [];
  let enabled = true;
  const streams = createProgressiveStreams({
    config,
    directory,
    cli: "/approved/wa",
    authority: () => "http://127.0.0.1:4780",
    enabled: () => enabled,
    send: (value) => sent.push(value),
    spawn: (program, args, options) => {
      const child = new EventEmitter();
      child.stdin = new PassThrough();
      child.stdout = new PassThrough();
      child.kill = () => {
        child.killed = true;
      };
      children.push({ program, args, options, child });
      queueMicrotask(() => child.emit("spawn"));
      return child;
    },
  });
  t.after(() => streams.stopAll());
  const start = () =>
    streams.start({ runId: "run-1", profileId: "model", prompt: "한글 화면" });
  const emit = (data) =>
    children[0].child.stdout.write(JSON.stringify(data) + "\n");
  return {
    config,
    streams,
    children,
    sent,
    start,
    emit,
    disable: () => {
      enabled = false;
    },
  };
}

test("profile list exposes only safe model metadata and declares complete-file capability", async (t) => {
  const f = await fixture(t, {
    transport: "stdio",
    command: "/private/agent",
    args: ["--output", "{output}"],
  });
  const metadata = await f.streams.list();
  assert.match(metadata[0].profileVersion, /^[a-f0-9]{64}$/);
  assert.deepEqual(
    metadata.map(({ profileVersion, ...value }) => value),
    [
      {
        id: "model",
        label: "내 모델",
        model: "local",
        transport: "stdio",
        capability: "final-only",
      },
    ],
  );
  assert(!JSON.stringify(await f.streams.list()).includes("PRIVATE_KEY"));
});

test("reviewed private profile cannot change before start and CLI receives a frozen private config", async (t) => {
  const f = await fixture(t);
  const version = (await f.streams.list())[0].profileVersion;
  const config = JSON.parse(await readFile(f.config, "utf8"));
  Object.values(config.adapters)[0].endpoint =
    "http://127.0.0.1:8098/v1/chat/completions";
  await writeFile(f.config, JSON.stringify(config));
  await assert.rejects(
    f.streams.start({
      runId: "review-stale",
      profileId: "model",
      profileVersion: version,
      prompt: "검토한 요청",
    }),
    /검토 후 모델 연결 설정/,
  );
  assert.equal(f.children.length, 0);
  const latest = (await f.streams.list())[0];
  await f.streams.start({
    runId: "review-current",
    profileId: "model",
    profileVersion: latest.profileVersion,
    prompt: "검토한 요청",
  });
  const args = f.children[0].args,
    frozen = args[args.indexOf("--config") + 1];
  assert.notEqual(frozen, f.config);
  Object.values(config.adapters)[0].endpoint =
    "http://127.0.0.1:8099/v1/chat/completions";
  await writeFile(f.config, JSON.stringify(config));
  const frozenData = JSON.parse(await readFile(frozen, "utf8"));
  assert.equal(
    Object.values(frozenData.adapters)[0].endpoint,
    "http://127.0.0.1:8098/v1/chat/completions",
  );
  assert(!JSON.stringify(latest).includes("endpoint"));
  assert(!JSON.stringify(latest).includes("PRIVATE_KEY"));
  f.children[0].child.emit("close", 0);
});

test("real-time IPC chunks are bounded, sequenced and omit profile/process secrets", async (t) => {
  const f = await fixture(t);
  assert.deepEqual(await f.start(), {
    runId: "run-1",
    capability: "patch-stream",
  });
  f.emit({
    runId: "run-1",
    seq: 1,
    capability: "patch-stream",
    text: "한글",
    endpoint: "private",
    key: "private",
  });
  f.emit({
    runId: "run-1",
    seq: 2,
    capability: "patch-stream",
    text: "",
    done: true,
  });
  assert.equal(f.sent.length, 2);
  assert.equal(f.sent[0].text, "한글");
  assert.equal(f.sent[1].done, true);
  assert.equal(typeof f.sent[0].receivedAt, "number");
  assert.deepEqual(Object.keys(f.sent[0]).sort(), [
    "capability",
    "receivedAt",
    "runId",
    "seq",
    "text",
  ]);
  const { args, options } = f.children[0];
  assert(args.includes("ui-stream"));
  assert.equal(options.env.WA_WORKER_PARENT_PIPE, "1");
  assert.equal(options.env.WA_TOKEN, undefined);
  assert.equal(options.env.WA_SERVER, undefined);
  f.children[0].child.emit("close", 0);
});

test("cancel rejects delayed chunks and an old run id cannot be restarted", async (t) => {
  const f = await fixture(t);
  await f.start();
  f.streams.stop("run-1");
  f.emit({ runId: "run-1", seq: 1, capability: "patch-stream", text: "late" });
  assert.equal(f.sent.length, 0);
  assert.equal(f.children[0].child.stdin.writableEnded, true);
  await assert.rejects(f.start(), /새 실행 ID/);
  f.children[0].child.emit("exit", 0);
  f.children[0].child.emit("close", 0);
});

test("out of order or untrusted stdout ends the stream without echoing its contents", async (t) => {
  const f = await fixture(t);
  await f.start();
  f.emit({
    runId: "other",
    seq: 8,
    capability: "patch-stream",
    text: "secret-value",
  });
  assert.equal(f.sent.length, 1);
  assert.equal(f.sent[0].done, true);
  assert(!JSON.stringify(f.sent).includes("secret-value"));
  f.children[0].child.emit("exit", 0);
  f.children[0].child.emit("close", 1);
});

test("runtime permission and unknown profiles cannot launch a process", async (t) => {
  const f = await fixture(t);
  f.disable();
  await assert.rejects(f.start(), /승인/);
  assert.equal(f.children.length, 0);
  await assert.rejects(
    f.streams.start({ runId: "../path", profileId: "model", prompt: "x" }),
    /승인/,
  );
});
