const { test } = require("node:test");
const assert = require("node:assert/strict");
const { installSessionGateway } = require("../gateway.cjs");
const { mkdtemp, writeFile, rm } = require("node:fs/promises");
const path = require("node:path");
const { tmpdir } = require("node:os");

function fixture(options = {}) {
  const handlers = new Map(),
    calls = [];
  let approvals = 0,
    loggedOut = false;
  const session = {
    protocol: {
      handle: (scheme, handler) => handlers.set(scheme, handler),
      unhandle: (scheme) => handlers.delete(scheme),
    },
    fetch: async (request) => {
      calls.push({ request, loggedOut });
      return new Response("{}", {
        headers: { "Content-Type": "application/json" },
      });
    },
  };
  const gateway = installSessionGateway(session, {
    authority: () => "https://canvas.example.test",
    enabled: () => true,
    ensure: async () => {
      approvals++;
      return { endpoint: "http://127.0.0.1:1234", key: "private-main-key" };
    },
    logout: async () => {
      loggedOut = true;
    },
    ...options,
  });
  const request = (route, initiator, init = {}) => {
    const req = new Request("https://canvas.example.test" + route, init);
    if (initiator !== undefined)
      Object.defineProperty(req, "initiatorOrigin", { value: initiator });
    return handlers.get("https")(req);
  };
  return { request, calls, gateway, handlers, approvals: () => approvals };
}

test("opaque, absent and foreign initiating origins cannot obtain a device key", async () => {
  const f = fixture();
  for (const origin of [undefined, "null", "https://foreign.example.test"]) {
    const response = await f.request("/api/runtime", origin, {
      headers: { Authorization: "Bearer otherwise-valid-session" },
    });
    assert.equal(response.status, 403);
  }
  assert.equal(f.approvals(), 0);
  assert.equal(f.calls.length, 0);
  f.gateway.close();
});

test("trusted bundled origin receives a main-process key only at the local destination", async () => {
  const f = fixture();
  assert.equal(
    (await f.request("/api/runtime", "https://canvas.example.test")).status,
    200,
  );
  assert.equal(f.approvals(), 1);
  assert.equal(f.calls[0].request.url, "http://127.0.0.1:1234/api/runtime");
  assert.equal(
    f.calls[0].request.headers.get("x-wa-device-key"),
    "private-main-key",
  );
  await f.request("/api/me", "https://canvas.example.test", {
    headers: { "x-wa-device-key": "never-forward", "x-wa-device-relay": "1" },
  });
  assert.equal(f.calls[1].request.url, "https://canvas.example.test/api/me");
  assert.equal(f.calls[1].request.headers.get("x-wa-device-key"), null);
  assert.equal(f.calls[1].request.headers.get("x-wa-device-relay"), null);
  f.gateway.close();
});

test("logout closes private execution before forwarding and close removes interception", async () => {
  const f = fixture();
  await f.request("/api/logout", "https://canvas.example.test", {
    method: "POST",
  });
  assert.equal(f.calls[0].loggedOut, true);
  f.gateway.close();
  assert.equal(f.handlers.size, 0);
});

test("changing team endpoint keeps runtime local and logout revokes the device", async () => {
  const authorities = [];
  const f = fixture({
    ensure: async (_authorization, authority) => {
      authorities.push(authority);
      return { endpoint: "http://127.0.0.1:1234", key: "private-main-key" };
    },
  });
  const request = (pathname, method = "GET") => {
    const value = new Request("https://second.example.test" + pathname, {
      method,
      headers: { Authorization: "Bearer selected-team-token" },
    });
    Object.defineProperty(value, "initiatorOrigin", {
      value: "https://canvas.example.test",
    });
    return f.handlers.get("https")(value);
  };
  await request("/api/runtime");
  assert.deepEqual(authorities, ["https://second.example.test"]);
  assert.equal(f.calls[0].request.url, "http://127.0.0.1:1234/api/runtime");
  await request("/api/logout", "POST");
  assert.equal(f.calls[1].loggedOut, true);
  assert.equal(
    f.calls[1].request.url,
    "https://second.example.test/api/logout",
  );
  assert.equal(f.calls[1].request.headers.get("x-wa-device-key"), null);
  f.gateway.close();
});

test("bundled PDF module workers retain JavaScript MIME under nosniff", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "wa-gateway-mime-"));
  const f = fixture({ webDir: directory });
  try {
    await writeFile(
      path.join(directory, "pdf.worker.mjs"),
      "export const worker = true;",
    );
    const response = await f.request(
      "/pdf.worker.mjs",
      "https://canvas.example.test",
    );
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /^text\/javascript/);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(await response.text(), "export const worker = true;");
  } finally {
    f.gateway.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("development forwards only UI module paths to Vite without API credentials", async () => {
  const f = fixture({ developmentOrigin: "http://127.0.0.1:5173" });
  try {
    await f.request("/src/main.tsx?t=123", "https://canvas.example.test", {
      headers: {
        Authorization: "Bearer private-session",
        Cookie: "private=cookie",
        "x-wa-device-key": "private-key",
      },
    });
    const request = f.calls[0].request;
    assert.equal(request.url, "http://127.0.0.1:5173/src/main.tsx?t=123");
    assert.equal(request.credentials, "omit");
    for (const name of [
      "authorization",
      "cookie",
      "x-wa-device-key",
      "origin",
      "referer",
    ])
      assert.equal(request.headers.get(name), null);
    await f.request("/api/me", "https://canvas.example.test");
    assert.equal(f.calls[1].request.url, "https://canvas.example.test/api/me");
    await f.request("/api/runtime", "https://canvas.example.test");
    assert.equal(f.calls[2].request.url, "http://127.0.0.1:1234/api/runtime");
    assert.equal(
      f.calls[2].request.headers.get("x-wa-device-key"),
      "private-main-key",
    );
    assert.equal(
      (
        await f.request("/src/main.tsx", "https://canvas.example.test", {
          method: "POST",
        })
      ).status,
      405,
    );
  } finally {
    f.gateway.close();
  }
});
