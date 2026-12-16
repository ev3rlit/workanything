import { expect } from "@playwright/test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createHash } from "node:crypto";

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
export async function run({
  page,
  read,
  add,
  shot,
  button,
  mark,
  evidence,
  reopen,
  saveTo,
  project,
  call,
}) {
  const all = async () => (await read()).objects;
  const get = async (id) => (await all()).find((o) => o.id === id);
  const show = async (id, open = true, include) =>
    page.evaluate(
      (detail) =>
        window.dispatchEvent(
          new CustomEvent("workanything:reveal-object", { detail }),
        ),
      { id, open, include },
    );
  const card = (id) =>
    page.locator('[data-object-id="' + id + '"] .ade').first();
  const mode = async (id, value) =>
    card(id).getByLabel("이미지 작업", { exact: true }).selectOption(value);
  const raster = (id) => card(id).locator(".ade-art-preview canvas");
  const importSource = async (name) => {
    const file = resolve("apps/web/public/ade/lumi-" + name + ".png");
    const bytes = await readFile(file);
    const o = await add("art", "아트 · 미디어");
    const c = card(o.id);
    if (name === "sprout") {
      const open = button(c, "이미지 열기");
      await expect(open).toBeFocused();
      await open.drop({
        files: [file, resolve("apps/web/public/ade/lumi-moth.png")],
      });
      await expect(c.getByRole("alert")).toContainText("한 장");
      assert.equal((await get(o.id)).data.ade.asset, undefined);
      await shot("art-first-drop");
      await open.drop({ files: file });
      evidence.standalone = { rejectedTwoImages: true, drop: sha(bytes) };
    } else
      await c.getByLabel("이미지 파일", { exact: true }).setInputFiles(file);
    await expect
      .poll(async () => (await get(o.id)).data.ade.asset?.digest)
      .toBe(sha(bytes));
    await expect(raster(o.id)).toBeVisible();
    return get(o.id);
  };
  const a = await importSource("sprout"),
    b = await importSource("moth");
  const asset = async (o) =>
    Buffer.from(
      (
        await call("readPersonalAsset", {
          url: o.data.ade.asset.url,
          projectSession: project.session,
        })
      ).base64,
      "base64",
    );
  assert.equal(sha(await asset(a)), a.data.ade.asset.digest);
  await mode(b.id, "board");
  await card(b.id).getByLabel("참조 추가").selectOption(a.id);
  await expect(card(b.id).locator(".ade-art-board canvas")).toBeVisible();
  const refs = async () =>
    (await all()).filter((o) => o.data.artBoard === b.id);
  await expect.poll(async () => (await refs()).length).toBe(1);
  await card(b.id).locator(".ade-art-board>div").hover();
  await button(card(b.id), a.title + " 해제").click();
  await expect.poll(async () => (await refs()).length).toBe(0);
  await button(page, "실행 취소").click();
  await expect.poll(async () => (await refs()).length).toBe(1);
  await mode(b.id, "compare");
  await expect(card(b.id).getByLabel("이미지 차이")).toBeVisible();
  const diff = card(b.id).getByLabel("이미지 차이");
  evidence.originalChanges = Number(await diff.getAttribute("data-count"));
  assert.ok(evidence.originalChanges > 50000);
  await card(b.id)
    .getByRole("slider", { name: "비교 위치" })
    .press("ArrowRight");
  await shot("image-compare");
  mark(
    "two imported PNGs match stored SHA-256, reference attach, remove and undo, independent artwork compared per RGBA pixel",
  );
  const work = await add("art", "아트 · 미디어");
  const art = () => card(work.id),
    projected = () => get(work.id).then((o) => o.data.ade);
  await art()
    .getByRole("combobox", { name: "캔버스 크기" })
    .selectOption("256");
  await button(art(), "새 그림").click();
  const area = () => art().getByRole("application", { name: "드로잉 영역" });
  await expect(area()).toBeVisible();
  const target = async (x, y) => {
    const r = await area().boundingBox();
    assert.ok(r.width > 160 && r.height > 160, r.width + "×" + r.height);
    return [r.x + r.width * x, r.y + r.height * y];
  };
  const draw = async (tool, start, end, rollback = false) => {
    await art().getByLabel("그리기 도구").selectOption(tool);
    const old = (await projected()).drawing;
    await page.mouse.move(...(await target(...start)));
    await page.mouse.down();
    await page.mouse.move(...(await target(...end)), { steps: 9 });
    await expect(area()).toHaveAttribute("data-draft", "true");
    assert.deepEqual((await projected()).drawing, old);
    if (rollback) await page.keyboard.press("Escape");
    await page.mouse.up();
    await expect(area()).toHaveAttribute("data-draft", "false");
    if (rollback) assert.deepEqual((await projected()).drawing, old);
    else
      await expect
        .poll(async () => (await projected()).drawing)
        .not.toEqual(old);
  };
  const rgba = (node, x, y) =>
    node.evaluate(
      (c, [x, y]) =>
        Array.from(c.getContext("2d").getImageData(x, y, 1, 1).data),
      [x, y],
    );
  const ink = [37, 89, 214, 255],
    blank = [0, 0, 0, 0];
  await draw("line", [0.1, 0.5], [0.9, 0.5], true);
  await draw("line", [0.1, 0.5], [0.9, 0.5]);
  await expect.poll(() => rgba(area(), 128, 128)).toEqual(ink);
  await expect.poll(() => rgba(area(), 48, 128)).toEqual(ink);
  await draw("mask", [0.25, 0.25], [0.75, 0.75]);
  await expect.poll(() => rgba(area(), 48, 128)).toEqual(blank);
  await expect.poll(() => rgba(area(), 128, 128)).toEqual(ink);
  await button(art(), "반전").click();
  await expect.poll(() => rgba(area(), 48, 128)).toEqual(ink);
  await expect.poll(() => rgba(area(), 128, 128)).toEqual(blank);
  await button(art(), "반전").click();
  await shot("paint-mask");
  await button(art(), "레이어").click();
  await button(art(), "레이어 추가").click();
  await expect.poll(async () => (await projected()).drawing.length).toBe(3);
  await button(art(), "레이어").click();
  await draw("pixel", [0.03, 0.03], [0.19, 0.03]);
  await expect.poll(() => rgba(area(), 12, 4)).toEqual(ink);
  await area().press("ArrowDown");
  await expect.poll(async () => (await projected()).drawing[2].y).toBe(1 / 256);
  await button(art(), "레이어").click();
  await button(art(), "레이어 3 숨기기").click();
  await expect.poll(() => rgba(area(), 12, 4)).toEqual(blank);
  await button(art(), "레이어 3 표시").click();
  await button(art(), "뒤로").click();
  await expect
    .poll(async () => (await projected()).drawing[1].name)
    .toBe("레이어 3");
  await art().getByRole("slider", { name: "불투명도" }).press("ArrowLeft");
  await expect
    .poll(async () => (await rgba(area(), 12, 4))[3])
    .toBeLessThan(255);
  await shot("paint-layers");
  const svg = await saveTo("art.svg");
  await button(art(), "SVG").click();
  const text = await readFile(await svg(), "utf8");
  assert.match(text, /<clipPath/);
  assert.match(text, /stroke="#2559d6"/);
  assert.match(text, /fill="#2559d6"/);
  assert.equal(text.includes("<script"), false);
  evidence.svgPixels = await page.evaluate(async (markup) => {
    const svg = new Blob([markup], { type: "image/svg+xml" });
    const url = URL.createObjectURL(svg);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = c.height = 256;
      const ctx = c.getContext("2d");
      ctx.drawImage(img, 0, 0);
      return [
        [12, 4],
        [48, 128],
        [128, 128],
      ].map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data]);
    } finally {
      URL.revokeObjectURL(url);
    }
  }, text);
  assert.deepEqual(evidence.svgPixels.slice(1), [blank, ink]);
  assert.ok(evidence.svgPixels[0][3] > 243 && evidence.svgPixels[0][3] < 255);
  const workAsset = (await projected()).asset;
  await button(art(), "이미지 만들기").click();
  const latest = async () =>
    (await all()).find(
      (o) => o.data.ade?.kind === "paint" && o.data.ade?.sourceId === work.id,
    );
  await expect.poll(async () => (await latest())?.id).toBeTruthy();
  const next = await latest();
  assert.notEqual(next.data.ade.asset.digest, workAsset.digest);
  assert.equal(sha(await asset(next)), next.data.ade.asset.digest);
  assert.equal(sha(await asset(await get(work.id))), workAsset.digest);
  await expect(raster(next.id)).toBeVisible();
  await expect.poll(() => rgba(raster(next.id), 128, 128)).toEqual(ink);
  assert.deepEqual(await rgba(raster(next.id), 48, 128), blank);
  await mode(next.id, "compare");
  await expect(card(next.id).getByLabel("이미지 차이")).toHaveAttribute(
    "data-count",
    "0",
  );
  mark(
    "one gesture per stroke with Escape cancellation; vector path, pixel grid, keyboard translation, layer ordering, visibility and opacity; independent SVG decode and PNG flatten with inverted mask and transparent region",
  );
  await show(work.id, false);
  await expect(art().locator("button:visible")).toHaveCount(0);
  await show(b.id, false, [a.id, b.id]);
  await expect(raster(a.id)).toBeVisible();
  await expect(raster(b.id)).toBeVisible();
  await shot("art-pair");
  page = await reopen();
  await show(work.id);
  await mode(work.id, "draw");
  await expect.poll(() => rgba(area(), 128, 128)).toEqual(ink);
  await expect.poll(() => rgba(area(), 48, 128)).toEqual(blank);
  assert.deepEqual((await get(b.id)).data.ade.references, [a.id]);
  assert.deepEqual(
    (await get(next.id)).data.ade.sourceVersions,
    next.data.ade.sourceVersions,
  );
  assert.equal(
    (await get(a.id)).data.ade.asset.digest,
    a.data.ade.asset.digest,
  );
  mark(
    "reopened original bindings, source versions and editable masks from the project file",
  );
}
