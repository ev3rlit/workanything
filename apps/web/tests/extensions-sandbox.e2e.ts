import { test, expect } from "@playwright/test";
import { buildExtensionDocument } from "../src/ExtensionView";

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
