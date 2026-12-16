// Runs only in the network-isolated Xvfb test container.
import { chromium } from "playwright-core";
import { createGateway } from "./gateway.cjs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";

export async function runWindow({
  account,
  device,
  authority,
  canvas,
  object,
  registration,
  path,
  wait,
  mark,
  hash,
  first,
  documentText,
}) {
  const gateway = await createGateway({
    webDir: "/app/web",
    device: () => device,
    authority: () => authority,
    info: () => ({}),
  });
  const { origin } = gateway;
  const browser = await chromium.launch({
    executablePath: "/usr/bin/chromium",
    headless: true,
  });
  const errors = [],
    requests = [];
  try {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
      serviceWorkers: "block",
      storageState: {
        cookies: [],
        origins: [
          {
            origin,
            localStorage: [
              {
                name: "workanything.auth.v1",
                value: JSON.stringify({
                  ...account,
                  serverUrl: origin,
                  scope: "team",
                }),
              },
            ],
          },
        ],
      },
    });
    page.setDefaultTimeout(16000);
    page.on("pageerror", (error) => errors.push(error.name));
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.protocol !== "http:" && url.protocol !== "https:") return;
      if (url.origin !== origin || request.headers()["x-wa-device-key"])
        errors.push("origin");
      if (url.pathname.endsWith("/frame")) requests.push(Date.now());
    });
    await page.goto(gateway.bootstrap);
    await page.goto(
      origin +
        "/#canvas=" +
        canvas.id +
        "&server=" +
        encodeURIComponent(origin),
    );
    const host = page
      .locator('[data-object-id="' + object.id + '"] .wa-runtime')
      .first();
    const mode = (name) =>
      wait(
        async () =>
          (await host.getAttribute("data-zoom", { timeout: 1000 })) === name,
      );
    const button = (name) => host.getByRole("button", { name, exact: true });
    const surface = page.locator(".canvas-surface");
    const frame = host.getByRole("img", {
      name: "등록한 외부 OS 창의 실시간 화면",
    });
    await host.waitFor();
    await page.evaluate(
      (id) =>
        window.dispatchEvent(
          new CustomEvent("workanything:reveal-object", { detail: { id } }),
        ),
      object.id,
    );
    await mode("preview");
    await surface.focus();
    await page.keyboard.press("Enter");
    await mode("edit");
    const select = host.getByLabel("등록한 창 선택");
    await select.selectOption(registration.id);
    await button("개인 창 연결").click();
    await frame.waitFor();
    const size = await frame.evaluate((canvas) => [
      canvas.width,
      canvas.height,
    ]);
    assert.ok(Math.min(...size) > 40);
    await button("전체 화면").click();
    await mode("full");
    await button("창 입력").click();
    await host.locator(".native-window-stage.interact").click();
    const check = "Editor 2048";
    const box = host.getByLabel("선택한 창에 보낼 문자");
    await box.fill(check);
    await box.press("Enter");
    await button("선택한 창에 Enter 키 보내기").waitFor();
    const written = async () =>
      (await readFile(join(path, "written"), "utf8")).trim();
    assert.equal(await written(), first);
    await button("선택한 창에 Enter 키 보내기").click();
    await wait(async () => (await written()) === first + "\n" + check);
    const count = requests.length;
    await wait(() => requests.length >= count + 2);
    const screenshot = await page.screenshot();
    const stored = await documentText();
    for (const value of [device.key, check, registration.id, account.token])
      assert.ok(!stored.includes(value));
    mark(
      "Linux Chromium with the desktop gateway, real web UI selected the registration, private frames, full view, separate text and Enter verified by xterm and tee",
    );
    await page.keyboard.press("Escape");
    await mode("edit");
    await page.keyboard.press("Escape");
    await mode("preview");
    await page.mouse.move(610, 420);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, 134);
    await page.keyboard.up("Control");
    await mode("overview");
    assert.equal(await host.locator("canvas").count(), 0);
    assert.equal(await host.getByRole("button").count(), 0);
    const atRest = requests.length;
    await page.waitForTimeout(1300);
    assert.equal(requests.length, atRest);
    assert.ok(
      await host.evaluate((el) => !!el.closest(".canvas-object.selected")),
      "one Escape exits editing without losing the selected preview",
    );
    await surface.focus();
    await page.keyboard.press("Enter");
    await mode("edit");
    await frame.waitFor();
    assert.equal(await button("창 입력").getAttribute("aria-pressed"), "false");
    assert.equal(await box.count(), 0);
    await button("창 연결 해제").click();
    await select.waitFor();
    assert.equal(await frame.count(), 0);
    assert.deepEqual(errors, []);
    mark(
      "compact view stopped JPEG polling; re-entry required fresh input consent; explicit disconnect detached the app",
    );
    return {
      browser: browser.version(),
      size,
      frames: requests.length,
      errors,
      uiHash: hash(screenshot),
      ui: screenshot.toString("base64"),
    };
  } finally {
    await browser.close();
    await gateway.close();
  }
}
