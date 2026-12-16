import { expect as base } from "@playwright/test";
import { create } from "./ade-inputs.mjs";
import { native, controls, enableRuntime } from "./ade-live-input.mjs";
import { createServer } from "node:http";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
export async function run(ctx) {
  let page = ctx.page;
  const expect = base.configure({ timeout: 18000 });
  const { button, mark, read, apply, shot, evidence, reopen } = ctx;
  const { show, edit, live, full, esc, far, metric, item } = controls(
    ctx,
    () => page,
  );
  const req = native("request", "정류장", 4100, 340, {
      request: { method: "GET", urlTemplate: "/stops", snapshots: {} },
    }),
    id = req.id;
  const secret = "ticket-" + randomUUID();
  let calls = 0;
  const server = createServer((r, s) => {
    calls++;
    assert.equal(r.url, "/stops?ticket=" + secret);
    if (calls === 1) return;
    s.writeHead(202, { "content-type": "application/json" });
    s.end(JSON.stringify({ people: 23, area: "Seoul" }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  let meter;
  const panel = () => live(id);
  await enableRuntime(ctx, page);
  try {
    await apply(create([req]));
    await show(id);
    await expect(panel().locator("button")).toHaveCount(0);
    await far(id);
    await edit(id);
    await full(id);
    const url =
      "http://127.0.0.1:" + server.address().port + "/stops?ticket=" + secret;
    const field = () => panel().getByLabel("실제 요청 URL");
    const action = (s) => button(panel(), s);
    await field().fill(url);
    await action("요청 실행").click();
    await expect.poll(() => calls).toBe(1);
    await action("요청 취소").click();
    await expect(action("요청 실행")).toBeEnabled();
    await esc(id);
    await esc(id, "preview");
    await expect(panel().locator("button:visible")).toHaveCount(0);
    await edit(id);
    await expect(field()).toHaveValue(url);
    await action("요청 실행").click();
    await expect(panel().getByLabel("로컬 HTTP 응답")).toContainText("Seoul");
    assert.ok(!JSON.stringify(await read()).includes("Seoul"));
    await panel()
      .getByText("검토한 결과만 개인 문서에 저장", { exact: true })
      .click();
    await panel().getByLabel("공유 스냅샷 URL").fill("/stops");
    await action("검토한 스냅샷 개인 저장").click();
    await expect
      .poll(
        async () =>
          Object.keys(
            (await read()).objects.find((o) => o.id === id).data.request
              .snapshots,
          ).length,
      )
      .toBe(1);
    await esc(id, "preview");
    await expect(panel().locator(".wa-runtime-preview")).toContainText("Seoul");
    meter = await metric(id, "상태 코드");
    await expect(item(meter.id).locator("output")).toHaveText("202");
    await shot("request-metric");
    assert.equal(calls, 2);
    assert.ok(!JSON.stringify(await read()).includes(secret));
  } finally {
    server.closeAllConnections();
    server.close();
  }
  page = await reopen();
  await show(id);
  await expect(item(meter.id).locator("output")).toHaveText("202");
  await edit(id);
  await expect(panel().getByLabel("실제 요청 URL")).toHaveValue("");
  assert.equal(calls, 2);
  assert.ok(!JSON.stringify(await read()).includes(secret));
  evidence.api = { calls, cancelled: 1, status: 202, secretPersisted: false };
  mark(
    "HTTP in four zoom levels, waited for the real server before cancellation, preserved the unsaved private form in memory, explicitly published one reply and linked only the status, reopened without private state",
  );
}
