import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type Page,
} from "@playwright/test";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { artifactPath } from "./artifacts";

async function fixture(request: APIRequestContext, count = 1) {
  const stamp = randomUUID();
  const register = async (name: string) => {
    const r = await request.post("/api/register", {
      data: {
        name,
        email: `${name}-${stamp}@sync.test`,
        password: "sync-test-password-123",
      },
    });
    expect(r.ok()).toBeTruthy();
    return r.json();
  };
  const owner = await register("owner"),
    member = await register("member");
  const headers = { Authorization: `Bearer ${owner.token}` };
  const project = (
    await (
      await request.post("/api/projects", {
        headers,
        data: { title: "동기화 상태 검증" },
      })
    ).json()
  ).project;
  await request.post(`/api/projects/${project.id}/members`, {
    headers,
    data: { email: member.user.email, role: "editor" },
  });
  const canvas = (
    await (
      await request.post(`/api/projects/${project.id}/canvases`, {
        headers,
        data: { title: "저장 상태와 지연" },
      })
    ).json()
  ).canvas;
  for (let start = 0; start < count; start += 100) {
    const operations = Array.from(
      { length: Math.min(100, count - start) },
      (_, index) => {
        const n = start + index;
        return {
          type: "create",
          object: {
            id: `note-${n}`,
            kind: n % 5 === 4 ? "markdown" : "sticky",
            title: `측정 ${n}`,
            text: n ? "공동 편집 문서의 대표 텍스트. ".repeat(20) : "시작",
            x: n ? 3000 + (n % 20) * 300 : 120,
            y: n ? Math.floor(n / 20) * 240 : 100,
            width: 240,
            height: 180,
            z: n,
            color: "#fff1a8",
            data: {},
          },
        };
      },
    );
    const response = await request.post(`/api/canvases/${canvas.id}/commands`, {
      headers,
      data: {
        protocolVersion: 1,
        schemaVersion: 1,
        idempotencyKey: randomUUID(),
        operations,
      },
    });
    expect(response.ok()).toBeTruthy();
  }
  return { owner, member, canvas, headers };
}
async function open(page: Page, base: string, canvas: string, auth: unknown) {
  await page.addInitScript(
    (auth) =>
      localStorage.setItem("workanything.auth.v1", JSON.stringify(auth)),
    auth,
  );
  await page.goto(`${base}/#canvas=${canvas}`);
  await expect(page.locator(".save-status")).toContainText("서버에 저장됨");
  await expect(page.locator(".save-detail")).toContainText("기기에 저장됨");
}
async function pair(browser: Browser) {
  const a = await browser.newContext(),
    b = await browser.newContext();
  return { a, b, owner: await a.newPage(), member: await b.newPage() };
}

test("기기 트랜잭션·서버 ACK·참여자 반영을 구분하고 저장 오류를 숨기지 않는다", async ({
  browser,
  request,
  baseURL,
}) => {
  const f = await fixture(request),
    p = await pair(browser);
  try {
    await open(p.owner, baseURL!, f.canvas.id, f.owner);
    await open(p.member, baseURL!, f.canvas.id, f.member);
    await expect(p.owner.locator(".save-detail")).toContainText(
      "참여자 반영 1/1",
    );
    await p.owner.getByRole("option", { name: "측정 0", exact: true }).click();
    const editor = p.owner.locator(".inspector-editor [contenteditable=true]");
    await p.a.setOffline(true);
    await expect(p.owner.locator(".save-status")).toContainText("오프라인");
    await editor.press("End");
    await editor.pressSequentially("-LOCAL");
    await expect(p.owner.locator(".save-detail")).toHaveText(
      "기기에 저장됨 · 참여자 반영 대기",
    );
    await expect(
      p.member.locator('[data-object-id="note-0"] .text-preview'),
    ).not.toContainText("LOCAL");
    await p.a.setOffline(false);
    await expect(
      p.member.locator('[data-object-id="note-0"] .text-preview'),
    ).toContainText("LOCAL");
    await expect(p.owner.locator(".save-status")).toContainText(
      "서버에 저장됨",
    );
    await expect(p.owner.locator(".save-detail")).toContainText(
      "참여자 반영 1/1",
    );
    // An actual aborted IndexedDB write, not a fabricated UI status.
    await p.owner.evaluate(() => {
      const original = IDBDatabase.prototype.transaction;
      let fail = true;
      IDBDatabase.prototype.transaction = function (
        ...args: Parameters<typeof original>
      ) {
        const tx = original.apply(this, args);
        if (
          fail &&
          args[1] === "readwrite" &&
          Array.from(tx.objectStoreNames).includes("updates")
        ) {
          fail = false;
          queueMicrotask(() => tx.abort());
        }
        return tx;
      };
    });
    await editor.pressSequentially("-SERVER");
    await expect(p.owner.getByRole("alert")).toContainText("기기 저장 오류");
    await expect(p.owner.locator(".save-status")).toContainText(
      "서버에 저장됨",
    );
    await expect(
      p.member.locator('[data-object-id="note-0"] .text-preview'),
    ).toContainText("SERVER");
    await p.owner.screenshot({ path: artifactPath("sync-storage-error.png") });
    await p.b.close();
    await expect(p.owner.locator(".save-detail")).toContainText(
      "다른 참여자 없음",
    );
  } finally {
    await p.a.close();
    await p.b.close();
  }
});

for (const count of [100, 1000])
  for (const delay of [0, 50]) {
    test(`입력에서 참여자 표시 성능 ${count}개 오브젝트 · 편도 ${delay}ms`, async ({
      browser,
      request,
      baseURL,
    }) => {
      test.skip(
        process.env.WA_PERFORMANCE_TEST !== "1",
        "대표 환경 성능 검증은 task verify:performance로 별도 실행합니다.",
      );
      test.setTimeout(180000);
      const f = await fixture(request, count),
        p = await pair(browser);
      const traffic = {
        sentBytes: 0,
        receivedBytes: 0,
        sentMessages: 0,
        receivedMessages: 0,
      };
      const timers = new Set<ReturnType<typeof setTimeout>>();
      const initial = performance.now();
      try {
        for (const context of [p.a, p.b])
          await context.routeWebSocket(
            /\/api\/canvases\/[^/]+\/ws/,
            (route) => {
              const server = route.connectToServer();
              const forward = (action: () => void) => {
                const timer = setTimeout(() => {
                  timers.delete(timer);
                  action();
                }, delay);
                timers.add(timer);
              };
              route.onMessage((message) => {
                traffic.sentMessages++;
                traffic.sentBytes += Buffer.byteLength(message);
                forward(() => server.send(message));
              });
              server.onMessage((message) => {
                traffic.receivedMessages++;
                traffic.receivedBytes += Buffer.byteLength(message);
                forward(() => route.send(message));
              });
            },
          );
        await open(p.owner, baseURL!, f.canvas.id, f.owner);
        await open(p.member, baseURL!, f.canvas.id, f.member);
        const initialConnectMs = performance.now() - initial;
        await p.owner
          .getByRole("option", { name: "측정 0", exact: true })
          .click();
        const editor = p.owner.locator(
          ".inspector-editor [contenteditable=true]",
        );
        await editor.press("End");
        await p.owner.evaluate(() => {
          document.addEventListener(
            "beforeinput",
            () => {
              (window as unknown as { inputTime: number }).inputTime =
                performance.timeOrigin + performance.now();
            },
            true,
          );
        });
        const startTraffic = { ...traffic },
          samples: number[] = [];
        let expected = "시작";
        for (let index = 0; index < 24; index++) {
          const char = String.fromCharCode(65 + index);
          expected += char;
          await p.member.evaluate((expected) => {
            const state = window as unknown as { peerPaint: number };
            state.peerPaint = 0;
            const element = document.querySelector(
              '[data-object-id="note-0"] .text-preview',
            )!;
            const observer = new MutationObserver(() => {
              if (element.textContent === expected) {
                observer.disconnect();
                requestAnimationFrame(() =>
                  requestAnimationFrame(() => {
                    state.peerPaint =
                      performance.timeOrigin + performance.now();
                  }),
                );
              }
            });
            observer.observe(element, {
              childList: true,
              characterData: true,
              subtree: true,
            });
          }, expected);
          await editor.pressSequentially(char);
          await p.member.waitForFunction(
            () => (window as unknown as { peerPaint: number }).peerPaint > 0,
          );
          const input = await p.owner.evaluate(
            () => (window as unknown as { inputTime: number }).inputTime,
          );
          const paint = await p.member.evaluate(
            () => (window as unknown as { peerPaint: number }).peerPaint,
          );
          samples.push(paint - input);
        }
        await expect(p.owner.locator(".save-detail")).toContainText(
          "참여자 반영 1/1",
        );
        const editTraffic = Object.fromEntries(
          Object.entries(traffic).map(([key, value]) => [
            key,
            value - startTraffic[key as keyof typeof traffic],
          ]),
        );
        const sorted = [...samples].sort((a, b) => a - b),
          percentile = (p: number) => sorted[Math.ceil(sorted.length * p) - 1];
        const visibleCount = await p.member.locator(".canvas-object").count();
        expect(visibleCount).toBeLessThan(20);
        const reconnectTraffic = { ...traffic };
        await p.a.setOffline(true);
        await expect(p.owner.locator(".save-status")).toContainText("오프라인");
        await editor.pressSequentially("復旧");
        await expect(p.owner.locator(".save-detail")).toContainText(
          "기기에 저장됨",
        );
        const restart = performance.now();
        await p.a.setOffline(false);
        await expect(
          p.member.locator('[data-object-id="note-0"] .text-preview'),
        ).toContainText("復旧");
        await expect(p.owner.locator(".save-detail")).toContainText(
          "참여자 반영 1/1",
        );
        const reconnectMs = performance.now() - restart;
        const report = {
          schemaVersion: 1,
          document: {
            objects: count,
            bodyCharsPerBackgroundObject:
              "공동 편집 문서의 대표 텍스트. ".repeat(20).length,
            renderedObjects: visibleCount,
          },
          network: {
            oneWayInjectedDelayMs: delay,
            lossPercent: 0,
            bandwidthLimit: null,
          },
          environment: {
            browser: browser.version(),
            platform: process.platform,
            arch: process.arch,
            production: !baseURL?.includes(":5173"),
          },
          measurement:
            "Owner beforeinput event to peer text DOM update plus two animation frames; same host clocks; actual authenticated Rust/Yrs server; WebSocket proxy forwards all actual messages.",
          samplesMs: samples,
          p50Ms: percentile(0.5),
          p95Ms: percentile(0.95),
          initialConnectMs,
          reconnectMs,
          traffic: {
            total: traffic,
            edits: editTraffic,
            reconnect: Object.fromEntries(
              Object.entries(traffic).map(([key, value]) => [
                key,
                value - reconnectTraffic[key as keyof typeof traffic],
              ]),
            ),
          },
          targets: { p95Ms: delay ? 750 : 500, reconnectMs: 5000 },
          limitations: [
            "Single macOS host, two independent browser contexts; no claim for physical WAN, packet loss, mobile CPU or OS IME.",
            "Traffic counts JSON WebSocket application payload bytes, not TLS/TCP overhead; rendering measurement is a paint opportunity, not physical display scanout.",
          ],
        };
        await writeFile(
          artifactPath(`performance-${count}-${delay}.json`),
          JSON.stringify(report, null, 2) + "\n",
          { flag: "wx" },
        );
        expect(report.p95Ms).toBeLessThan(report.targets.p95Ms);
        expect(reconnectMs).toBeLessThan(report.targets.reconnectMs);
      } finally {
        for (const timer of timers) clearTimeout(timer);
        await p.a.close();
        await p.b.close();
      }
    });
  }
