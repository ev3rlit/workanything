import { test, expect } from "@playwright/test";
import { htmlPreviewDocument } from "../src/htmlFrameDocument";

test("HTML 오브젝트 프레임은 스스로 외부로 이동하거나 요청을 보내지 못한다", async ({
  page,
}) => {
  const outbound: string[] = [];
  await page.route("https://html-denied.invalid/**", async (route) => {
    outbound.push(route.request().url());
    await route.fulfill({
      body: "unexpected network",
      contentType: "text/plain",
    });
  });
  await page.goto("/");
  const source = `<button id="navigate">탐색 시도</button><div id="result">waiting</div><script>
  (async()=>{
    let dom=false,network=false;
    try{top.document.body.dataset.htmlLeak='bad'}catch{dom=true}
    try{await fetch('https://html-denied.invalid/fetch')}catch{network=true}
    const image=new Image();image.src='https://html-denied.invalid/image';document.body.append(image);
    document.getElementById('result').textContent=JSON.stringify({dom,network,origin:self.origin});
    document.getElementById('navigate').onclick=()=>location.href='https://html-denied.invalid/navigation';
  })();</script>`;
  const nonce = "fixture-nonce";
  const html = htmlPreviewDocument(source, nonce);
  await page.evaluate(
    ({ html, nonce }) => {
      const state = window as unknown as { htmlMessages: string[] };
      state.htmlMessages = [];
      const iframe = document.createElement("iframe");
      iframe.id = "html-harness";
      iframe.setAttribute("sandbox", "allow-scripts allow-pointer-lock");
      iframe.style.width = "600px";
      iframe.style.height = "300px";
      window.addEventListener("message", (event) => {
        if (
          event.source === iframe.contentWindow &&
          event.origin === "null" &&
          event.data?.channel === "workanything.html.v1" &&
          event.data?.nonce === nonce
        )
          state.htmlMessages.push(event.data.type);
      });
      iframe.srcdoc = html;
      document.body.append(iframe);
    },
    { html, nonce },
  );
  const renderer = page.frameLocator("#html-harness").frameLocator("#renderer");
  await expect(renderer.locator("#result")).toHaveText(
    '{"dom":true,"network":true,"origin":"null"}',
  );
  // The bridge still reaches the host through the wrapper relay.
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { htmlMessages: string[] }).htmlMessages,
      ),
    )
    .toContain("ready");
  // Chromium can replace a blocked frame with an error document. Exercise
  // each navigation in a fresh renderer and observe both CSP decisions.
  const blocked = () =>
    page.waitForEvent("console", (message) =>
      /html-denied\.invalid.*frame-src/.test(message.text()),
    );
  await Promise.all([blocked(), renderer.locator("#navigate").click()]);
  const automatic = htmlPreviewDocument(
    `<script>location.href='https://html-denied.invalid/auto';</script>`,
    nonce,
  );
  await Promise.all([
    blocked(),
    page.locator("#html-harness").evaluate((frame, doc) => {
      (frame as HTMLIFrameElement).srcdoc = doc;
    }, automatic),
  ]);
  expect(outbound).toEqual([]);
  expect(await page.locator("body").getAttribute("data-html-leak")).toBeNull();
  expect(
    page
      .frames()
      .some((frame) => frame.url().startsWith("https://html-denied.invalid")),
  ).toBe(false);
});
