import { expect as base } from "@playwright/test";
import { tool } from "./ade-inputs.mjs";
const expect = base.configure({ timeout: 18000 });
export const native = (kind, name, x, y, settings = {}, text = "") => ({
  ...tool("document", name, x, y),
  kind,
  width: 624,
  height: 500,
  data: settings,
  text,
});
export function controls(ctx, getPage) {
  const item = (id) =>
    getPage()
      .locator('[data-object-id="' + id + '"]')
      .first();
  const live = (id) =>
    item(id).locator(".wa-runtime, .html-object-surface").first();
  async function show(id) {
    const page = getPage();
    await expect
      .poll(async () => {
        await page.evaluate(
          (id) =>
            window.dispatchEvent(
              new CustomEvent("workanything:reveal-object", { detail: { id } }),
            ),
          id,
        );
        return page
          .locator('.canvas-object.selected[data-object-id="' + id + '"]')
          .count();
      })
      .toBe(1);
    await expect(item(id)).toBeVisible();
    await expect(live(id)).toHaveAttribute("data-zoom", "preview");
  }
  async function edit(id) {
    const page = getPage();
    await show(id);
    await page.locator(".canvas-surface").focus();
    await page.keyboard.press("Enter");
    await expect(live(id)).toHaveAttribute("data-zoom", "edit");
    return live(id);
  }
  async function full(id) {
    await ctx.button(live(id), "전체 화면").click();
    await expect(live(id)).toHaveAttribute("data-zoom", "full");
  }
  async function esc(id, next = "edit") {
    await getPage().keyboard.press("Escape");
    await expect(live(id)).toHaveAttribute("data-zoom", next);
  }
  async function far(id) {
    const page = getPage();
    await show(id);
    await page.mouse.move(717, 537);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, 134);
    await page.keyboard.up("Control");
    await expect(live(id)).toHaveAttribute("data-zoom", "overview");
    await expect(live(id).locator("button:visible")).toHaveCount(0);
  }
  async function metric(id, name) {
    const page = getPage();
    await show(id);
    const handle = ctx.button(page, "출력 연결");
    await handle.focus();
    await page.keyboard.press("Enter");
    const details = page.locator(".ade-wire-menu:popover-open details").first();
    if (!(await details.evaluate((d) => d.open)))
      await details.locator("summary").click();
    await ctx.button(details, name).click();
    const object = async () =>
      (await ctx.read()).objects.find(
        (o) => o.data.ade?.tool === "metric" && o.title === name,
      );
    await expect.poll(object).toBeTruthy();
    const node = await object();
    await expect(item(node.id).locator(".signal-metric")).toHaveAttribute(
      "data-status",
      "connected",
    );
    return node;
  }
  return { item, live, edit, show, full, esc, far, metric };
}
export async function enableRuntime(ctx, page) {
  const opening = ctx.app.waitForEvent("window", {
    predicate: (w) => w !== page,
  });
  await ctx.call("openRuntimeSettings");
  const settings = await opening;
  await settings.locator("#disable-runtime").click();
  await expect(settings.locator("#runtime-state")).toContainText("꺼짐");
  await settings.locator("#enable-runtime").click();
  await expect(settings.locator("#runtime-state")).toContainText(/켜짐|연결됨/);
  await settings.close();
  await page.bringToFront();
}
