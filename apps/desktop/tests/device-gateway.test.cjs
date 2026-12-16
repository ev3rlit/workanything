const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  installSessionGateway,
  personalDeviceMethod,
  deviceFailureMessage,
} = require("../gateway.cjs");
const { mkdtemp, writeFile, rm } = require("node:fs/promises");
const path = require("node:path");
const { tmpdir } = require("node:os");

test("기기 HTTP 충돌의 machine code를 IPC 오류 메시지에서 보존한다", () => {
  assert.equal(
    deviceFailureMessage({ code: "FILE_CHANGED", message: "다른 원문" }, 409),
    "FILE_CHANGED · 다른 원문",
  );
  assert.equal(
    deviceFailureMessage({ code: "NOT_AUTHORIZED", message: "권한 없음" }, 403),
    "NOT_AUTHORIZED · 권한 없음",
  );
  assert.equal(
    deviceFailureMessage({ code: "bad\ncode", message: {} }, 500),
    "DEVICE_HTTP_ERROR · 개인 실행 요청 실패 (500)",
  );
});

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
    const req = new Request(
      /^https?:/.test(route) ? route : "https://canvas.example.test" + route,
      init,
    );
    if (initiator !== undefined)
      Object.defineProperty(req, "initiatorOrigin", { value: initiator });
    return handlers.get("https")(req);
  };
  return { request, calls, gateway, handlers, approvals: () => approvals };
}

test("only a paired compute request from the app can recover its missing Origin", async () => {
  const f = fixture();
  const path = "http://127.0.0.1:4786/v1/capabilities";
  const origin = "https://canvas.example.test";
  const headers = {
    Authorization: "Bearer " + "a".repeat(43),
    "X-WA-Compute": "1",
  };
  await f.request(path, origin, { headers });
  assert.equal(f.calls.at(-1).request.headers.get("origin"), origin);
  assert.equal(f.calls.at(-1).request.headers.get("x-wa-device-key"), null);
  for (const [url, from, auth] of [
    [path, "null", headers],
    [path, undefined, headers],
    [path, "https://other.example.test", headers],
    [path, origin, {}],
    [path, origin, { Authorization: headers.Authorization }],
    [path + "?target=x", origin, headers],
    [path + "/extra", origin, headers],
    ["http://example.test/v1/capabilities", origin, headers],
  ]) {
    await f.request(url, from, { headers: auth });
    assert.equal(f.calls.at(-1).request.headers.get("origin"), null);
  }
  await f.request(path, origin, { headers: { ...headers, Origin: "null" } });
  assert.equal(f.calls.at(-1).request.headers.get("origin"), "null");
  assert.equal(f.approvals(), 0);
  f.gateway.close();
});

test("a missing Origin is restored only for exact opt-in IDE management requests", async () => {
  const f = fixture({ ideHostOrigin: "http://localhost:4792" });
  await f.request("http://localhost:4792/runs", "https://canvas.example.test", {
    method: "POST",
    headers: { Authorization: "Bearer explicitly-provided-source-key" },
    body: "{}",
  });
  assert.equal(
    f.calls[0].request.headers.get("origin"),
    "https://canvas.example.test",
  );
  assert.equal(
    f.calls[0].request.headers.get("authorization"),
    "Bearer explicitly-provided-source-key",
  );
  assert.equal(f.calls[0].request.headers.get("x-wa-device-key"), null);
  assert.equal(f.approvals(), 0);
  for (const origin of [undefined, "null", "https://foreign.example.test"]) {
    await f.request("http://localhost:4792/runs", origin, {
      method: "POST",
      body: "{}",
    });
    assert.equal(f.calls.at(-1).request.headers.get("origin"), null);
    assert.equal(f.calls.at(-1).request.headers.get("authorization"), null);
    assert.equal(f.calls.at(-1).request.headers.get("x-wa-device-key"), null);
  }
  for (const url of [
    "http://localhost:4793/runs",
    "http://127.0.0.1:4792/runs",
    "http://localhost:4792/other",
    "http://localhost:4792/runs?query=1",
    "http://localhost:4792/r/" + "c".repeat(64) + "/index.html",
  ]) {
    await f.request(url, "https://canvas.example.test");
    assert.equal(f.calls.at(-1).request.headers.get("origin"), null, url);
  }
  await f.request("http://localhost:4792/runs", "https://canvas.example.test", {
    headers: { Origin: "https://original.example.test" },
  });
  assert.equal(
    f.calls.at(-1).request.headers.get("origin"),
    "https://original.example.test",
  );
  f.gateway.close();
});

test("an invalid optional IDE origin never enables Origin restoration", async () => {
  const f = fixture({ ideHostOrigin: "http://private.example:4792" });
  await f.request(
    "http://private.example:4792/runs",
    "https://canvas.example.test",
  );
  assert.equal(f.calls[0].request.headers.get("origin"), null);
  assert.equal(f.calls[0].request.headers.get("authorization"), null);
  f.gateway.close();
});

test("personal PUT is limited to the exact logical workspace file route", () => {
  assert.equal(
    personalDeviceMethod(
      "PUT",
      "/canvases/canvas-id/runtime/workspaces/main/file",
    ),
    true,
  );
  assert.equal(
    personalDeviceMethod(
      "PUT",
      "/canvases/canvas-id/runtime/workspaces/work.tree-1/file",
    ),
    true,
  );
  for (const path of [
    "/runtime/config",
    "/personal/documents/id",
    "/canvases/canvas-id/objects",
    "/canvases/canvas-id/runtime/terminals",
    "/canvases/canvas-id/runtime/workspaces/main/files",
    "/canvases/canvas-id/runtime/workspaces/main/file/child",
    "/canvases/canvas-id/runtime/workspaces/main%2fother/file",
    "/canvases/canvas-id/runtime/workspaces/main:other/file",
    "/api/canvases/canvas-id/runtime/workspaces/main/file",
  ])
    assert.equal(personalDeviceMethod("PUT", path), false, path);
  assert.equal(
    personalDeviceMethod(
      "OPTIONS",
      "/canvases/canvas-id/runtime/workspaces/main/file",
    ),
    false,
  );
  for (const method of ["GET", "POST", "PATCH", "DELETE"])
    assert.equal(personalDeviceMethod(method, "/runtime/config"), true);
});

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
