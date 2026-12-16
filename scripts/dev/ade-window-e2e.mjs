import { expect } from "@playwright/test";
import { create } from "./ade-inputs.mjs";
import { native, controls, enableRuntime } from "./ade-live-input.mjs";
export async function run(ctx) {
  const { page, mark, shot } = ctx;
  const { edit, live, full, esc, far, show } = controls(ctx, () => page);
  await enableRuntime(ctx, page);
  const window = native("native-window", "등록한 앱", 4400, 280);
  const id = window.id;
  await ctx.apply(create([window]));
  await show(id);
  await expect(live(id)).toContainText(window.title);
  await edit(id);
  await expect(live(id)).toContainText("Linux X11");
  await expect(
    live(id).getByRole("button", { name: "개인 창 연결" }),
  ).toHaveCount(0);
  await shot("window-unsupported");
  await full(id);
  await esc(id);
  await esc(id, "preview");
  await far(id);
  await expect(live(id).locator("canvas")).toHaveCount(0);
  mark(
    "unsupported platform reported before choosing any target, no input or capture, all four zoom levels and stream release",
  );
}
