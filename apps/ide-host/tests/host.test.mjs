import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createIdeHost } from "../main.mjs";

const token = "test-only-".repeat(8),
  appOrigin = "http://127.0.0.1:5173";
const file = (path, text, mediaType) => ({
  id: path,
  path,
  mediaType,
  encoding: "utf-8",
  text,
  digest: createHash("sha256").update(text).digest("hex"),
});
const snapshotOf = (identity) => ({
  id: createHash("sha256").update(JSON.stringify(identity)).digest("hex"),
  ...identity,
});
test("snapshot 자원 격리·구문 진단·종료", async () => {
  const server = createIdeHost({ token, appOrigin, port: 0 });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://localhost:${server.address().port}`;
  const call = (path, method = "GET", body, auth = token, source = appOrigin) =>
    fetch(origin + path, {
      method,
      headers: {
        origin: source,
        authorization: `Bearer ${auth}`,
        "content-type": "application/json",
      },
      body: body && JSON.stringify(body),
    });
  const identity = {
    projectId: "p1",
    entryId: "main",
    entryPath: "index.html",
    profileId: "static",
    profileVersion: 1,
    files: [
      file(
        "index.html",
        '<script type="module" src="./main.js"></script>',
        "text/html",
      ),
      file("main.js", "console.log('한국어');", "application/javascript"),
    ],
  };
  const snapshot = snapshotOf(identity);
  try {
    assert.equal(
      (await call("/health", "GET", undefined, token, "https://untrusted.test"))
        .status,
      403,
    );
    assert.equal(
      (await call("/health", "GET", undefined, "wrong")).status,
      401,
    );
    const started = await call("/runs", "POST", {
      snapshot,
      nonce: "valid-message-nonce-123456",
    });
    assert.equal(started.status, 201, await started.clone().text());
    const run = await started.json(),
      page = await fetch(run.url);
    assert.match(
      page.headers.get("content-security-policy"),
      /sandbox allow-scripts/,
    );
    assert.match(
      page.headers.get("content-security-policy"),
      /worker-src 'none'/,
    );
    assert.equal(page.headers.get("access-control-allow-origin"), "null");
    assert.match(await page.text(), /workanything.ide.v1/);
    assert.equal((await fetch(new URL("main.js", run.url))).status, 200);
    assert.equal((await fetch(new URL("missing.csv", run.url))).status, 404);
    assert.equal((await fetch(origin + "/api/me")).status, 403);
    assert.equal(
      (
        await call("/runs", "POST", {
          snapshot: snapshotOf({
            ...identity,
            files: [
              snapshot.files[0],
              file("main.js", "const = 1", "application/javascript"),
            ],
          }),
          nonce: "valid-message-nonce-123456",
        })
      ).status,
      422,
    );
    assert.equal(
      (
        await call("/runs", "POST", {
          snapshot: {
            ...snapshot,
            files: [file("../escape", "x", "text/plain")],
          },
          nonce: "valid-message-nonce-123456",
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await call("/runs", "POST", {
          snapshot: {
            ...snapshot,
            files: [{ ...snapshot.files[0], digest: "bad" }],
          },
          nonce: "valid-message-nonce-123456",
        })
      ).status,
      400,
    );
    assert.equal((await call(`/runs/${run.id}`, "DELETE")).status, 200);
    assert.equal((await fetch(run.url)).status, 404);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("준비 중 취소는 실행 예산을 남기지 않는다", async () => {
  const server = createIdeHost({ token, appOrigin, port: 0 });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://localhost:${server.address().port}`;
  const headers = {
    origin: appOrigin,
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
  };
  const controller = new AbortController();
  const identity = {
    projectId: "p1",
    entryId: "main",
    entryPath: "index.html",
    profileId: "static",
    profileVersion: 1,
    files: [
      file("index.html", "<!doctype html><p>cancel</p>", "text/html"),
      ...Array.from({ length: 300 }, (_, index) =>
        file(
          `module${index}.js`,
          `export const value${index} = ${index};`,
          "text/javascript",
        ),
      ),
    ],
  };
  try {
    const timer = setTimeout(() => controller.abort(), 30);
    await assert.rejects(
      fetch(origin + "/runs", {
        method: "POST",
        headers,
        body: JSON.stringify({
          snapshot: snapshotOf(identity),
          nonce: "cancel-message-nonce-123456",
        }),
        signal: controller.signal,
      }),
      { name: "AbortError" },
    );
    clearTimeout(timer);
    let health;
    for (let tries = 0; tries < 500; tries++) {
      health = await (await fetch(origin + "/health", { headers })).json();
      if (health.preparing === 0) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.equal(health.preparing, 0);
    assert.equal(health.runs, 0);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
