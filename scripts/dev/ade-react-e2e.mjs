import { expect as base } from "@playwright/test";
import assert from "node:assert/strict";
import { controls } from "./ade-live-input.mjs";
const expect = base.configure({ timeout: 18000 });
export async function run(ctx) {
  let { page } = ctx;
  const { button, mark, evidence, shot, reopen, read } = ctx;
  const { item, live, show, edit, far } = controls(ctx, () => page);
  const start = (await read()).objects;
  const html = start.find((o) => o.kind === "html").id,
    source = start.find((o) => o.data.ade?.tool === "parameter").id;
  const frame = () =>
    live(html)
      .frameLocator("iframe:not(.html-object-auto-preview)")
      .frameLocator("#renderer");
  const slider = () => frame().getByRole("slider", { name: "원의 반지름" });
  const metric = () => page.locator(".signal-metric");
  const input = () => item(source).locator('input[type="range"]');
  const area = async (r) => {
    await expect(slider()).toHaveAttribute("aria-valuenow", String(r));
    await expect
      .poll(async () =>
        Number(
          (await metric().getByLabel("현재 값").textContent())
            .replaceAll(",", "")
            .trim(),
        ),
      )
      .toEqual(Math.round(Math.PI * r * r));
  };
  const permit = async (name, yes = true) => {
    await show(html);
    await button(page, "데이터 연결").click();
    const menu = page.locator(".ade-wire-menu:popover-open");
    const target = menu.getByRole("button", {
      name: new RegExp(
        name +
          " · " +
          (yes
            ? name.includes("resize")
              ? "변경 요청 허용"
              : "데이터 전달 허용"
            : "허용 취소"),
      ),
    });
    await expect(target).toBeVisible();
    assert.equal(
      await menu.evaluate((n) => n.scrollWidth > n.clientWidth + 1),
      false,
      "all connection controls must fit",
    );
    if (
      !evidence.hashes["react-permissions.png"] &&
      name.startsWith("value") &&
      yes &&
      (await slider().getAttribute("aria-valuenow")) === "52"
    )
      await shot("react-permissions");
    await target.click();
    if (await menu.isVisible()) await page.keyboard.press("Escape");
  };
  const version = async () =>
    slider().evaluate((node) => {
      const w = node.ownerDocument.defaultView;
      return {
        react: w.React.version,
        api: Object.keys(w.workAnything).sort(),
        doc: w.workAnything.read === undefined,
        origin: w.origin,
      };
    });
  await expect(slider()).toBeVisible();
  await expect(slider()).toHaveAttribute("aria-valuenow", "52");
  await expect(metric()).toHaveAttribute("data-status", "denied");
  evidence.react = await version();
  assert.equal(evidence.react.origin, "null");
  assert.deepEqual(evidence.react.api, ["apiVersion", "channels"]);
  await show(html);
  await expect(button(page, "HTML 정지")).toBeVisible();
  await shot("react-selected");
  await permit("value → radius");
  await expect(slider()).toHaveAttribute("aria-valuenow", "68");
  await permit("area → value");
  await area(68);
  await shot("react-linked");
  await edit(html);
  await slider().press("ArrowRight");
  await expect(frame().getByRole("alert")).toContainText("변경 연결");
  await expect(input()).toHaveValue("68");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(live(html)).toHaveAttribute("data-zoom", "preview");
  mark(
    "React from a private opaque frame, area checked against Node; read and publish grants did not allow writes",
  );
  await permit("set → resize");
  await edit(html);
  await slider().press("ArrowRight");
  await expect(input()).toHaveValue("69");
  await area(69);
  await expect
    .poll(
      async () =>
        (await read()).objects.find((o) => o.id === source).data.ade.value,
    )
    .toBe(69);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(live(html)).toHaveAttribute("data-zoom", "preview");
  await button(page, "전체 화면").first().click();
  await expect(live(html)).toHaveAttribute("data-zoom", "full");
  await slider().press("Shift+ArrowLeft");
  await area(59);
  await shot("react-focus");
  await button(live(html), "전체 화면 종료").click();
  await expect(live(html)).toHaveAttribute("data-zoom", "preview");
  await permit("set → resize", false);
  await edit(html);
  await slider().press("ArrowLeft");
  await expect(frame().getByRole("alert")).toBeVisible();
  await expect(input()).toHaveValue("59");
  await area(59);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  mark(
    "explicit command grant wrote a parameter through the shared change path, including in focus mode; revoking it blocked the next request",
  );
  await show(html);
  await button(page, "HTML 코드").click();
  const editor = page.getByRole("dialog", { name: "HTML 편집기" });
  await expect(editor.locator(".cm-content")).toBeVisible();
  await shot("react-editor");
  await editor.locator(".cm-content").focus();
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("Meta+ArrowUp");
  await page.keyboard.insertText("<!-- v2 -->");
  await expect(metric()).not.toHaveAttribute("data-status", "connected");
  await button(editor, "실행하고 닫기").click();
  await expect(slider()).toHaveAttribute("aria-valuenow", "52");
  await expect(metric()).toHaveAttribute("data-status", "denied");
  await permit("value → radius");
  await permit("area → value");
  await area(59);
  await far(html);
  await expect(
    live(html).locator("iframe:not(.html-object-auto-preview)"),
  ).toHaveCount(0);
  await expect(metric()).not.toHaveAttribute("data-status", "connected");
  await show(html);
  await button(page, "HTML 실행").click();
  await expect(slider()).toHaveAttribute("aria-valuenow", "52");
  await button(page, "HTML 정지").click();
  await expect(slider()).toHaveCount(0);
  page = await reopen();
  await expect(
    live(html).locator("iframe:not(.html-object-auto-preview)"),
  ).toHaveCount(0);
  await show(html);
  await button(page, "HTML 실행").click();
  await expect(slider()).toHaveAttribute("aria-valuenow", "52");
  await expect(metric()).toHaveAttribute("data-status", "denied");
  await permit("value → radius");
  await permit("area → value");
  await area(59);
  mark(
    "source change revoked live data immediately, overview disposed the frame; stop and reopen never restored authority, new consent recovered state",
  );
}
