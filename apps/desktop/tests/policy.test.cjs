const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  endpoint,
  navigable,
  cliCommand,
  personalCliCommand,
} = require("../policy.cjs");
test("server endpoint accepts HTTPS and loopback but rejects filesystem credentials or hidden URL data", () => {
  assert.equal(
    endpoint("https://canvas.example.test/"),
    "https://canvas.example.test",
  );
  assert.equal(endpoint("http://127.0.0.1:4780"), "http://127.0.0.1:4780");
  for (const url of [
    "file:///private/data",
    "javascript:alert(1)",
    "https://user:pass@example.test",
    "https://example.test/?token=secret",
    "https://example.test/#secret",
    "https://example.test/prefix",
    "http://example.test",
  ])
    assert.throws(() => endpoint(url));
});
test("unprivileged web navigation supports OIDC HTTPS without permitting executable protocols", () => {
  assert(navigable("https://identity.example.test/auth?state=abc"));
  assert(navigable("http://localhost:1234/api/identity/oidc/callback"));
  assert(!navigable("file:///etc/passwd"));
  assert(!navigable("javascript:alert(1)"));
  assert(!navigable("http://untrusted.test"));
});
test("CLI hint contains endpoint only and shell-quotes a device path", () => {
  const value = cliCommand(
    "/tmp/WorkAnything's App/wa",
    "http://127.0.0.1:1234",
  );
  assert(value.includes(" --server "));
  assert(value.endsWith(" project list"));
  assert(!value.includes("token"));
  assert(value.includes("'\\''"));
});
test("personal CLI hint uses the private file without copying a secret value", () => {
  const value = personalCliCommand(
    "/tmp/WorkAnything's App/wa",
    "/tmp/personal workspace/server",
    "/tmp/personal workspace/personal-owner.key",
  );
  assert(value.includes(" --local-owner '/tmp/personal workspace/server'"));
  assert(
    value.includes(
      " --personal-secret-file '/tmp/personal workspace/personal-owner.key'",
    ),
  );
  assert(!value.includes(" --token "));
  assert(!value.includes(" --server "));
  assert(value.endsWith(" project list"));
});
