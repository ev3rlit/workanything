import { expect as base } from "@playwright/test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { Box3, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { tool, create } from "./ade-inputs.mjs";
import { connect } from "./ade-computing-e2e.mjs";

const expect = base.configure({ timeout: 16000 });
const hash = (data) => createHash("sha256").update(data).digest("hex");
async function inspect(bytes, plan) {
  assert.equal(bytes.toString("ascii", 0, 4), "glTF");
  const { scene } = await new GLTFLoader().parseAsync(
    Uint8Array.from(bytes).buffer,
    "",
  );
  const root = scene.getObjectByName("Floor");
  const bounds = new Box3().setFromObject(root);
  assert.ok(Math.abs(bounds.max.y - plan.heightM) < 0.00001);
  const rooms = root.children.filter((c) => c.name.startsWith("Room_"));
  assert.deepEqual(
    rooms.map((x) => x.userData.name),
    plan.rooms.map((r) => r.name),
  );
  const sizes = [];
  for (const [i, room] of rooms.entries()) {
    const r = plan.rooms[i];
    const slab = new Box3().setFromObject(
      room.children.find((c) => c.name.startsWith("Slab")),
    );
    const size = slab.getSize(new Vector3());
    assert.ok(
      Math.abs(size.x - (r.x1 - r.x0) * 0.1) < 1e-5 &&
        Math.abs(size.z - (r.z1 - r.z0) * 0.1) < 1e-5,
    );
    assert.ok(
      Math.abs(slab.min.x - r.x0 * 0.1) < 1e-5 &&
        Math.abs(slab.min.z - r.z0 * 0.1) < 1e-5,
    );
    sizes.push({ name: r.name, width: size.x, depth: size.z });
  }
  const parts = root.children.filter((o) => o.name.startsWith("Wall_"));
  assert.equal(
    parts.filter((o) => o.userData.opening === "door").length,
    plan.rooms.length,
  );
  assert.equal(
    root.children.some((o) => o.name.startsWith("Cutaway")),
    false,
  );
  return {
    rooms: sizes,
    wallCount: parts.length,
    top: bounds.max.y,
    volume: sizes.reduce((sum, r) => sum + r.width * r.depth, 0) * bounds.max.y,
  };
}
export async function run(ctx) {
  let { page } = ctx;
  const { add, mark, read, apply, button, shot, reopen, evidence, saveTo } =
    ctx;
  const source = await add("architecture", "평면도 · 공간");
  const view = (o) =>
    page.locator('[data-object-id="' + o.id + '"] .ade').first();
  const card = () => view(source);
  const label = (s) => card().getByLabel(s, { exact: true });
  const btn = (s) => button(card(), s);
  const mode = (s) => label("공간 보기").selectOption(s);
  const go = async (o, open = true, group = []) => {
    await expect(view(o)).toBeAttached();
    await page.evaluate(
      (detail) =>
        window.dispatchEvent(
          new CustomEvent("workanything:reveal-object", { detail }),
        ),
      { id: o.id, open, include: group.map((o) => o.id) },
    );
    await expect(view(o)).toHaveAttribute(
      "data-zoom",
      open ? "edit" : "preview",
    );
  };
  const edit = async (name, value) => {
    const input = label(name);
    await input.fill(String(value));
    await input.press("Enter");
    await expect(input).not.toHaveAttribute("data-editor-escape", "draft");
  };
  const stored = async () =>
    (await read()).objects.find((o) => o.id === source.id).data.ade.plan;
  const model = async () =>
    (await read()).objects.find(
      (o) => o.data.ade?.tool === "architecture" && o.data.ade?.viewer,
    );
  const route = async () =>
    (await read()).objects.find(
      (o) =>
        o.data.fromId === source.id &&
        o.data.channel?.contract === "wa.floor/v1",
    );
  const undo = async () => button(page, "실행 취소").click();
  const redo = async () => button(page, "다시 실행").click();
  await go(source, false);
  await expect(card().locator("button,input,select")).toHaveCount(0);
  const drawing = card().getByRole("group", { name: "평면도", exact: true });
  await expect(drawing).toBeVisible();
  const handle = drawing.getByRole("slider", { name: "세로 벽 1" });
  await expect(handle).toBeVisible();
  const firstWall = await handle.getAttribute("aria-valuenow");
  await handle.focus();
  await handle.press("ArrowLeft");
  await expect(handle).not.toHaveAttribute("aria-valuenow", firstWall);
  await undo();
  await expect(handle).toHaveAttribute("aria-valuenow", firstWall);
  mark(
    "a floor partition was adjustable before editing, one undo restored its position, no editing toolbar was rendered",
  );
  await page.locator(".canvas-surface").focus();
  await page.keyboard.press("Enter");
  await expect(label("가로 (m)")).toHaveValue("9");
  await expect(label("바닥 면적")).toHaveText("57.6 m²");
  await btn("공간 모델 연결").click();
  await expect.poll(route).toBeTruthy();
  const room = await model();
  const mesh = () => view(room).locator(".ade-space canvas");
  await expect(mesh()).toHaveAttribute("data-rendering", "live");
  await expect(view(room).locator("button,select,input")).toHaveCount(0);
  await expect(view(room)).toBeInViewport({ ratio: 0.9 });
  await shot("floor-connected");
  await undo();
  await expect.poll(route).toBeFalsy();
  assert.equal(await model(), undefined);
  await redo();
  await expect.poll(route).toBeTruthy();
  await go(source, true, [room]);
  await expect(mesh()).toHaveAttribute("data-rooms", "3");
  const pictures = async () =>
    hash(await mesh().evaluate((c) => c.toDataURL()));
  const wall = () => card().getByRole("slider", { name: "세로 벽 1" });
  const begin = async (dx) => {
    await expect(wall()).toBeVisible();
    await page.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect?.target?.classList?.contains("canvas-world"))
          .map((a) => a.finished.catch(() => {})),
      ),
    );
    const { x, y, scale } = await wall().evaluate((el) => {
      const matrix = el.getScreenCTM();
      const p = new DOMPoint(
        el.x.baseVal.value + el.width.baseVal.value / 2,
        el.y.baseVal.value + 14,
      ).matrixTransform(matrix);
      return { x: p.x, y: p.y, scale: matrix.a };
    });
    await page.mouse.move(x, y);
    await page.mouse.down();
    await expect(card().locator('svg[data-editor-escape="draft"]')).toHaveCount(
      1,
    );
    await page.mouse.move(x + dx * scale, y, { steps: 11 });
  };
  const at = async (n) =>
    expect(wall()).toHaveAttribute("aria-valuenow", String(n));
  await at(5.5);
  const initial = await pictures();
  await begin(4);
  await at(5.9);
  await expect.poll(pictures).not.toBe(initial);
  assert.equal(await stored(), undefined);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await at(5.5);
  await expect.poll(pictures).toBe(initial);
  await expect(card()).toHaveAttribute("data-zoom", "edit");
  assert.equal(await stored(), undefined);
  mark(
    "added by palette search, Enter, one-unit attachment undo/redo, 3D frame changed under a pointer, Escape restored exact pixels without persisting the preview",
  );
  await btn("기준안 저장").click();
  await expect(label("공간 보기")).toHaveValue("compare");
  await mode("plan");
  await begin(5);
  await at(6);
  await page.mouse.up();
  await expect.poll(async () => (await stored())?.rooms[0].x1).toBe(60);
  await undo();
  await at(5.5);
  await redo();
  await at(6);
  await go(source, true, [room]);
  await wall().press("ArrowLeft");
  await at(5.9);
  await label("가로 (m)").fill("3");
  await label("가로 (m)").press("Enter");
  await expect(card().getByRole("alert")).toContainText("1.5 m");
  await label("가로 (m)").press("Escape");
  await expect(label("가로 (m)")).toHaveValue("9");
  await edit("가로 (m)", 9.5);
  await expect(mesh()).toHaveAttribute("data-extent", "9.5×6.4");
  await card()
    .getByRole("button", { name: /^라운지 / })
    .press("Enter");
  await btn("세로로 나누기").click();
  await expect(mesh()).toHaveAttribute("data-rooms", "4");
  await edit("방 이름", "서재");
  await shot("floor-split");
  await label("합칠 방").selectOption({ label: "라운지" });
  await expect(mesh()).toHaveAttribute("data-rooms", "3");
  await expect(label("방 이름")).toHaveValue("서재");
  await btn("방 선택 해제").click();
  await expect(label("바닥 면적")).toHaveText("60.8 m²");
  await mode("compare");
  const a = () => label("기준안"),
    b = () => label("현재안");
  await expect(label("면적 변화")).toHaveText("+3.2 m²");
  await expect(label("부피 변화")).toHaveText("+8.64 m³");
  await expect(b()).toHaveAttribute("data-angle", "-32.0");
  await a().press("ArrowRight");
  await expect(a()).toHaveAttribute("data-angle", "-22.0");
  await expect(b()).toHaveAttribute("data-angle", "-22.0");
  await btn("전체 화면").click();
  await expect(card()).toHaveAttribute("data-zoom", "full");
  await shot("floor-comparison");
  await page.keyboard.press("Escape");
  await btn("복원").click();
  await expect(label("가로 (m)")).toHaveValue("9");
  await at(5.5);
  await undo();
  await expect.poll(async () => (await stored()).widthDm).toBe(95);
  mark(
    "one undo per drag, keyboard step 0.1 m, invalid dimension rejected, split and join, independent area / volume differences, matched cameras, restore and undo",
  );
  await go(source, true, [room]);
  await mode("plan");
  const svg = await saveTo("floor.svg");
  await btn("SVG 내보내기").click();
  const raw = await readFile(await svg(), "utf8");
  const extracted = await page.evaluate((text) => {
    const xml = new DOMParser().parseFromString(text, "image/svg+xml");
    return {
      meta: JSON.parse(xml.querySelector("desc").textContent),
      active: xml.querySelectorAll("[tabindex],[data-floor-handle],script")
        .length,
    };
  }, raw);
  assert.equal(extracted.active, 0);
  assert.deepEqual(extracted.meta.plan, await stored());
  await go(room);
  const save = await saveTo("space.glb");
  await button(view(room), "GLB 내보내기").click();
  evidence.model = await inspect(await readFile(await save()), await stored());
  assert.ok(Math.abs(evidence.model.volume - 164.16) < 0.001);
  mark(
    "static SVG parsed back to the exact plan and GLTFLoader reloaded each slab at its real position, all door openings, full wall height and volume",
  );
  await channels({
    room,
    source,
    go,
    view,
    card,
    mesh,
    stored,
    route,
    ctx,
    page,
  });
  page = await reopen();
  await go(source, true, [room]);
  await expect(mesh()).toHaveAttribute("data-rooms", "3");
  await expect(mesh()).toHaveAttribute("data-height", "3.1");
  await mode("compare");
  await expect(label("비교할 설계")).not.toHaveValue("");
  await expect(label("부피 변화")).toHaveText("+32.96 m³");
  mark(
    "after owner restart the layout, typed override and historical baseline reloaded with synchronized measurements",
  );
}

async function channels({
  room,
  source,
  go,
  view,
  card,
  mesh,
  stored,
  route,
  ctx,
  page,
}) {
  const { apply, mark, button, shot } = ctx;
  const slider = {
    ...tool("parameter", "층고", source.x - 318, source.y + 34, {
      min: 2,
      max: 4,
      value: 3,
      step: 0.1,
    }),
    width: 248,
    height: 152,
  };
  const meter = {
    ...tool("metric", "부피", source.x - 318, source.y + 240),
    width: 248,
    height: 168,
  };
  await apply(create([slider, meter]));
  await connect(ctx, slider, "value", source, "height");
  await connect(ctx, source, "volume", meter, "value");
  await go(source, true, [room, slider, meter]);
  const input = () => view(slider).getByRole("slider");
  const measurement = () => view(meter).getByLabel("현재 값");
  await expect(mesh()).toHaveAttribute("data-height", "3");
  await expect(measurement()).toContainText("182.4");
  await input().press("ArrowRight");
  await expect(mesh()).toHaveAttribute("data-height", "3.1");
  await expect(measurement()).toContainText("188.48");
  await shot("floor-ports");
  assert.equal((await stored()).heightM, 2.7);
  await input().press("Home");
  await expect(card()).toContainText("잘못된 값");
  await expect(measurement()).toHaveCount(0);
  await expect(mesh()).toHaveCount(0);
  await button(page, "실행 취소").click();
  await expect(mesh()).toHaveAttribute("data-height", "3.1");
  const wire = await route();
  await page.evaluate(
    (id) =>
      window.dispatchEvent(
        new CustomEvent("workanything:reveal-object", { detail: { id } }),
      ),
    wire.id,
  );
  await button(page, "연결 해제").first().click();
  await expect.poll(route).toBeFalsy();
  await go(room);
  await expect(view(room)).toContainText("연결된 평면도가 없습니다.");
  await button(page, "실행 취소").click();
  await expect.poll(route).toBeTruthy();
  await go(room, false);
  await expect(mesh()).toHaveAttribute("data-height", "3.1");
  await page.mouse.move(700, 462);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, 134);
  await page.keyboard.up("Control");
  await expect(view(room)).toHaveAttribute("data-zoom", "overview");
  await expect(mesh()).toHaveAttribute("data-rendering", "poster");
  assert.ok(await mesh().evaluate((c) => Math.max(c.width, c.height) <= 360));
  await shot("floor-overview");
  mark(
    "slider input and separate volume output, invalid height removed derived frame and stale number, disconnect and undo, bounded poster",
  );
}
