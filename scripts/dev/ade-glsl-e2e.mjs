import { expect as base } from "@playwright/test";
import { create } from "./ade-inputs.mjs";
import { native, controls } from "./ade-live-input.mjs";
import assert from "node:assert/strict";
export async function run(ctx) {
  let page = ctx.page;
  const { read, apply, reopen, mark, evidence, shot } = ctx;
  const { edit, show, full, esc, live, far } = controls(ctx, () => page);
  const expect = base.configure({ timeout: 18000 });
  const source = (color) =>
    "void mainImage(out vec4 color, in vec2 coord) {\n  color = vec4(" +
    color +
    ",1.0);\n}";
  const shader = native(
    "shader",
    "빛의 변화",
    4100,
    500,
    { shader: { namespace: "workanything.shader.v1", uniforms: {} } },
    source("1.0,0.0,0.0"),
  );
  const id = shader.id;
  await apply(create([shader]));
  const panel = () => live(id),
    frame = () => panel().locator(".shader-preview-canvas"),
    code = () => panel().locator(".cm-content").first();
  const pixel = () =>
    frame().evaluate((c) =>
      Array.from(c.getContext("2d").getImageData(12, 12, 1, 1).data),
    );
  const captured = async (expected) => expect.poll(pixel).toEqual(expected);
  await show(id);
  await captured([255, 0, 0, 255]);
  await edit(id);
  await code().fill(source("0.0,1.0,0.0"));
  await captured([0, 255, 0, 255]);
  await code().fill(source("not_defined,0.0,0.0"));
  await expect(panel().getByRole("alert")).toBeVisible();
  await code().fill(source("0.0,0.0,1.0"));
  await captured([0, 0, 255, 255]);
  await expect(panel().getByRole("alert")).toHaveCount(0);
  await full(id);
  const animated =
    "void mainImage(out vec4 color, in vec2 coord) {\n  vec2 uv = coord / u_resolution;\n  float ring = sin(18.0 * distance(uv,vec2(0.5)) - 2.0*u_time);\n  color = vec4(0.26 + ring*0.2, 0.54 + 0.32*uv.x,0.86,1.0);\n}";
  await code().fill(animated);
  await expect.poll(async () => (await pixel())[2]).toBe(219);
  const initial = (await pixel())[0];
  await expect.poll(async () => (await pixel())[0]).not.toBe(initial);
  await shot("shader-editor");
  await esc(id);
  await esc(id, "preview");
  await far(id);
  await expect(panel()).toHaveAttribute("data-rendering", "false");
  await page.waitForTimeout(500);
  const frozen = await pixel();
  await page.waitForTimeout(410);
  assert.deepEqual(await pixel(), frozen);
  await show(id);
  await expect.poll(async () => (await pixel())[0]).not.toBe(frozen[0]);
  assert.equal((await read()).objects.find((o) => o.id === id).text, animated);
  page = await reopen();
  await edit(id);
  await expect.poll(async () => (await pixel())[2]).toBe(219);
  await expect(code()).toContainText("float ring");
  evidence.shader = {
    exact: ["#ff0000", "#00ff00", "#0000ff"],
    invalid: "not_defined",
    thumbnail: frozen,
    resumed: true,
  };
  mark(
    "GLSL editing in the object, three exact framebuffer values, compilation error and recovery, animated u_time, frozen overview, resumed after zoom and reopen",
  );
}
