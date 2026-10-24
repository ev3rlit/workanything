const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  missingActiveProperty,
  requireActiveWindow,
} = require("../x11-focus.cjs");
function fixture(sequence, check = async () => {}) {
  let time = 0,
    reads = 0,
    inputs = 0;
  const run = async () => {
    await requireActiveWindow({
      expected: "own",
      read: async () => {
        reads++;
        return sequence.shift() ?? null;
      },
      check,
      now: () => time,
      pause: async (ms) => (time += ms),
    });
    inputs++;
  };
  return { run, values: () => ({ time, reads, inputs }) };
}
test("missing EWMH property can settle with one eventual input dispatch", async () => {
  const f = fixture([null, null, "own"]);
  await f.run();
  assert.deepEqual(f.values(), { time: 50, reads: 3, inputs: 1 });
});
test("different active window rejects immediately without retransmitting input", async () => {
  const f = fixture(["other", "own"]);
  await assert.rejects(f.run(), { code: "NATIVE_FOCUS" });
  assert.deepEqual(f.values(), { time: 0, reads: 1, inputs: 0 });
});
test("permission revocation or target death during readiness wait rejects before next property read", async () => {
  for (const code of ["NATIVE_CONTROL", "NATIVE_ENDED"]) {
    let checks = 0;
    const f = fixture([null, "own"], async () => {
      if (++checks === 2) throw Object.assign(Error(code), { code });
    });
    await assert.rejects(f.run(), { code });
    assert.deepEqual(f.values(), { time: 25, reads: 1, inputs: 0 });
  }
});
test("missing property has a400ms deadline and no OS dispatch", async () => {
  const f = fixture([]);
  await assert.rejects(f.run(), { code: "NATIVE_FOCUS" });
  assert.deepEqual(f.values(), { time: 400, reads: 16, inputs: 0 });
});
test("only the observed numeric-code EWMH property failure is considered retryable", () => {
  assert(
    missingActiveProperty({
      code: 1,
      stderr:
        "XGetWindowProperty[_NET_ACTIVE_WINDOW] failed (code=1)\nxdo_get_active_window reported an error\n",
    }),
  );
  for (const value of [
    { code: "ENOENT", stderr: "xdo_get_active_window reported an error" },
    { code: 1, stderr: "other failure" },
    { code: 2, stderr: "XGetWindowProperty[_NET_ACTIVE_WINDOW] failed" },
  ])
    assert(!missingActiveProperty(value));
});
test("activation and pre-dispatch checks share one missing-property budget", async () => {
  let time = 0;
  const budget = {},
    common = {
      expected: "own",
      check: async () => {},
      now: () => time,
      pause: async (ms) => (time += ms),
      budget,
    };
  let first = true;
  await requireActiveWindow({
    ...common,
    read: async () => (first ? ((first = false), null) : "own"),
  });
  assert.equal(time, 25);
  await assert.rejects(
    requireActiveWindow({ ...common, read: async () => null }),
    { code: "NATIVE_FOCUS" },
  );
  assert.equal(time, 400);
});
test("unrelated command failure is propagated with no second read or input", async () => {
  let reads = 0,
    inputs = 0;
  const error = Object.assign(Error("xdotool absent"), { code: "ENOENT" });
  await assert.rejects(
    (async () => {
      await requireActiveWindow({
        expected: "own",
        check: async () => {},
        read: async () => {
          reads++;
          throw error;
        },
      });
      inputs++;
    })(),
    (value) => value === error,
  );
  assert.equal(reads, 1);
  assert.equal(inputs, 0);
});
