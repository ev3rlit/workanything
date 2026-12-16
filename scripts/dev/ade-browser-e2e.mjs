import { expect as base } from "@playwright/test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { create } from "./ade-inputs.mjs";
import { native, controls, enableRuntime } from "./ade-live-input.mjs";
export async function run(ctx) {
  let { page } = ctx;
  const expect = base.configure({ timeout: 25000 });
  const { button, read, mark, shot, reopen, evidence } = ctx;
  const { live, show, edit, full, esc, far } = controls(ctx, () => page);
  const browser = native("browser", "로컬 웹 서비스", 4100, 170);
  const id = browser.id;
  const secret = randomUUID(),
    received = [];
  let visits = 0;
  const server = createServer((req, res) => {
    if (req.url === "/favicon.ico") {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.url.startsWith("/input?")) {
      received.push(
        new URL(req.url, "http://localhost").searchParams.get("text"),
      );
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.url !== "/studio?key=" + secret) {
      res.writeHead(404);
      res.end();
      return;
    }
    visits++;
    res.writeHead(200, {
      "content-type": "text/html;charset=utf-8",
      "cache-control": "no-store",
    });
    res.end(
      '<meta charset=utf-8><title>Local Studio</title><body style="display:grid;place-items:center;background:#e7edff;margin:0"><input aria-label="sample" placeholder="Aa" style="font:600 60px system-ui;border:0;background:white;border-radius:22px;text-align:center;padding:40px;color:#2559d6;outline-offset:4px" oninput="fetch(\'/input?text=\'+encodeURIComponent(this.value))">',
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    await enableRuntime(ctx, page);
    await ctx.apply(create([browser]));
    await show(id);
    const panel = () => live(id),
      img = () => panel().locator(".browser-stage img");
    await expect(panel().locator("button:visible")).toHaveCount(0);
    await edit(id);
    const field = () => panel().getByLabel("웹 주소");
    await expect(field()).toBeEnabled();
    const url =
      "http://127.0.0.1:" + server.address().port + "/studio?key=" + secret;
    await field().fill(url);
    await field().press("Enter");
    await expect(img()).toBeVisible();
    await expect(field()).not.toHaveValue(/key=/);
    const session = await img().getAttribute("data-browser-session-id");
    await full(id);
    await button(panel(), "페이지 조작").click();
    await panel().locator(".browser-stage").click();
    await page.keyboard.type("studio", { delay: 70 });
    await expect.poll(() => received.at(-1)).toBe("studio");
    await shot("browser-input");
    await button(panel(), "페이지 조작").click();
    await esc(id);
    await esc(id, "preview");
    await expect(panel().locator("button:visible")).toHaveCount(0);
    await expect(img()).toBeVisible();
    await shot("browser-preview");
    await far(id);
    await expect(img()).toHaveCount(0);
    await edit(id);
    await expect(img()).toBeVisible();
    assert.ok(session);
    await expect(img()).toHaveAttribute("data-browser-session-id", session);
    assert.equal(visits, 1);
    await button(panel(), "페이지 조작").click();
    await panel().locator(".browser-stage").click();
    await page.keyboard.press("End");
    await page.keyboard.type("42", { delay: 60 });
    await expect.poll(() => received.at(-1)).toBe("studio42");
    await button(panel(), "브라우저 종료").click();
    await expect(img()).toHaveCount(0);
    assert.ok(!JSON.stringify(await read()).includes(secret));
    mark(
      "local service rendered through the Rust device Chromium with no shared query, native mouse and typed keys reached its DOM; thumbnail released the stream and resumed the original session",
    );
    page = await reopen();
    await show(id);
    await expect(img()).toHaveCount(0);
    assert.equal(visits, 1);
    evidence.webService = { received, visits, stopped: true };
    mark("private session was never relaunched from the document");
  } finally {
    server.closeAllConnections();
    server.close();
  }
}
