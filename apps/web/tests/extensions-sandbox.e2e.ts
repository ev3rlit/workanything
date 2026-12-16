import { test, expect } from "@playwright/test";
import { buildExtensionDocument } from "../src/extensionDocument";

test("확장 renderer는 DOM·저장소·네트워크·탐색 권한 없이 동작한다", async ({
  page,
}) => {
  const outbound: string[] = [];
  await page.route("https://extension-denied.invalid/**", async (route) => {
    outbound.push(route.request().url());
    await route.fulfill({
      body: "unexpected network",
      contentType: "text/plain",
    });
  });
  await page.goto("/");
  const source = `<button id="navigate">탐색 시도</button><div id="result">waiting</div><script>
  workAnything.ready.then(async state=>{
    let dom=false,storage=false,network=false;
    try{top.document.body.dataset.extensionLeak='bad'}catch{dom=true}
    try{top.localStorage.getItem('extension-secret')}catch{storage=true}
    try{await fetch('https://extension-denied.invalid/fetch')}catch{network=true}
    const image=new Image();image.src='https://extension-denied.invalid/image';document.body.append(image);
    document.getElementById('result').textContent=JSON.stringify({dom,storage,network,count:state.object.data.count,origin:self.origin});
    document.getElementById('navigate').onclick=()=>location.href='https://extension-denied.invalid/navigation';
  });</script>`;
  const origin = new URL(page.url()).origin;
  const nonce = "fixture-nonce";
  const html = buildExtensionDocument(source, nonce, origin);
  await page.evaluate(
    ({ html, nonce }) => {
      localStorage.setItem("extension-secret", "not-delivered-to-renderer");
      const iframe = document.createElement("iframe");
      iframe.id = "extension-harness";
      iframe.setAttribute("sandbox", "allow-scripts");
      iframe.style.width = "600px";
      iframe.style.height = "300px";
      const state = () =>
        iframe.contentWindow?.postMessage(
          {
            waExtension: 1,
            nonce,
            method: "state",
            state: {
              object: { data: { count: 3 } },
              revision: "r1",
              readOnly: true,
            },
          },
          "*",
        );
      window.addEventListener("message", (event) => {
        if (
          event.source === iframe.contentWindow &&
          event.origin === "null" &&
          event.data?.nonce === nonce &&
          event.data?.method === "ready"
        )
          state();
      });
      iframe.onload = state;
      iframe.srcdoc = html;
      document.body.append(iframe);
    },
    { html, nonce },
  );
  const renderer = page
    .frameLocator("#extension-harness")
    .frameLocator("#renderer");
  await expect(renderer.locator("#result")).toHaveText(
    '{"dom":true,"storage":true,"network":true,"count":3,"origin":"null"}',
  );
  await renderer.locator("#navigate").click();
  await page.waitForTimeout(150);
  expect(outbound).toEqual([]);
  expect(
    await page.locator("body").getAttribute("data-extension-leak"),
  ).toBeNull();
  expect(
    page
      .frames()
      .some((frame) =>
        frame.url().startsWith("https://extension-denied.invalid"),
      ),
  ).toBe(false);
});

test("확장 수신 시점의 만료 검사와 다음 측정·명령 복구", async ({ page }) => {
  await page.goto("/");
  const source = `<output id="readings"></output><output id="writes"></output>
    <script>
    const {channels} = workAnything;
    channels.subscribe("sensor", change => {
      document.querySelector("#readings").textContent += (change.packet?.value ?? change.status) + ";";
    });
    channels.handle("adjust", (value, ctx) => {
      ctx.assertCurrent();
      document.querySelector("#writes").textContent += ctx.id + ":" + value + ";";
      return value;
    });
    </script>`;
  const nonce = "expiry-example";
  const html = buildExtensionDocument(
    source,
    nonce,
    new URL(page.url()).origin,
  );
  await page.evaluate(
    ({ html, nonce }) => {
      const frame = document.createElement("iframe");
      frame.id = "expiry";
      frame.setAttribute("sandbox", "allow-scripts");
      const post = (message: Record<string, unknown>) =>
        frame.contentWindow?.postMessage(
          { waExtension: 1, nonce, ...message },
          "*",
        );
      window.addEventListener("message", (event) => {
        const m = event.data;
        if (
          event.source !== frame.contentWindow ||
          event.origin !== "null" ||
          m?.nonce !== nonce
        )
          return;
        if (m.method === "channel.handle") {
          post({ requestId: m.requestId, ok: true });
          for (const late of [true, false]) {
            const id = late ? "expired" : "fresh";
            const when = Date.now() + (late ? -100 : 60000);
            const value = late ? 12 : 18;
            post({
              method: "channel.delivery",
              mode: "state",
              name: "sensor",
              change: {
                status: "connected",
                packet: { value, expiresAt: when },
              },
            });
            post({
              method: "channel.invoke",
              name: "adjust",
              value,
              id,
              callId: id,
              deadline: when,
            });
          }
        } else if (m.method === "channel.reply") {
          document.body.dataset.receipt = m.callId;
          post({ requestId: m.requestId, ok: true });
        }
      });
      frame.srcdoc = html;
      document.body.append(frame);
    },
    { html, nonce },
  );
  const inside = page.frameLocator("#expiry").frameLocator("#renderer");
  await expect(page.locator("body")).toHaveAttribute("data-receipt", "fresh");
  await expect(inside.locator("#readings")).toHaveText("stale;18;");
  await expect(inside.locator("#writes")).toHaveText("fresh:18;");
});
