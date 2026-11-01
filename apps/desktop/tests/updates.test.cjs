const { test } = require("node:test");
const assert = require("node:assert/strict");
const { newerStable, checkForUpdate, RELEASES_URL } = require("../updates.cjs");

test("stable version comparison handles numeric ordering and prerelease promotion", () => {
  for (const [current, next, expected] of [
    ["1.9.0", "v1.10.0", true],
    ["1.10.0", "v1.9.0", false],
    ["1.0.0", "v1.0.0", false],
    ["1.0.0-rc.4", "v1.0.0", true],
    ["2.0.0-rc.1", "v1.9.0", false],
    ["1.0.0", "v2.0.0-rc.1", false],
    ["broken", "v2.0.0", false],
    ["1.0.0", "v02.0.0", false],
    ["1.0.0+build", "v1.0.0", false],
  ])
    assert.equal(newerStable(current, next), expected, `${current} -> ${next}`);
});

test("uses fixed public API and constructs trusted download URL, ignoring remote links", async () => {
  const result = await checkForUpdate("1.0.0", async (url, options) => {
    assert.equal(
      url,
      "https://api.github.com/repos/ev3rlit/workanything-releases/releases/latest",
    );
    assert.equal(options.redirect, "error");
    assert(options.signal instanceof AbortSignal);
    assert.equal(options.headers.Authorization, undefined);
    return {
      ok: true,
      json: async () => ({
        tag_name: "v1.1.0",
        html_url: "https://evil.invalid",
      }),
    };
  });
  assert.deepEqual(result, {
    version: "1.1.0",
    url: `${RELEASES_URL}/tag/v1.1.0`,
  });
});

test("empty repository, old, draft and prerelease releases do not notify", async () => {
  assert.equal(
    await checkForUpdate("1.0.0", async () => ({ status: 404 })),
    null,
  );
  for (const release of [
    { tag_name: "v0.9.0" },
    { tag_name: "v2.0.0", draft: true },
    { tag_name: "v2.0.0", prerelease: true },
    { tag_name: "../../bad" },
    {},
  ]) {
    assert.equal(
      await checkForUpdate("1.0.0", async () => ({
        ok: true,
        json: async () => release,
      })),
      null,
    );
  }
});

test("rate limits, network failure and invalid JSON are not reported as up to date", async () => {
  for (const request of [
    async () => ({ status: 403, ok: false }),
    async () => {
      throw Error("offline");
    },
    async () => ({
      ok: true,
      json: async () => {
        throw Error("invalid JSON");
      },
    }),
  ]) {
    await assert.rejects(checkForUpdate("1.0.0", request));
  }
});
