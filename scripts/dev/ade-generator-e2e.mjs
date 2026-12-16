import { expect } from "@playwright/test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { tool, create } from "./ade-inputs.mjs";
export async function run({
  page,
  read,
  apply,
  add,
  focus,
  button,
  shot,
  saveTo,
  mark,
  evidence,
  privateText,
  cli,
  owner,
  canvas,
  reopen,
}) {
  const objects = async () => (await read()).objects;
  const item = async (id) => (await objects()).find((o) => o.id === id);
  const show = async (id) =>
    page.evaluate(
      (id) =>
        window.dispatchEvent(
          new CustomEvent("workanything:reveal-object", { detail: { id } }),
        ),
      id,
    );
  const box = (id) =>
    page.locator('[data-object-id="' + id + '"] .ade').first();
  const panel = () =>
    page.locator('.ade[data-zoom="edit"][data-tool="generator"]');
  const base = (await objects()).find((o) => o.kind === "table");
  const image = tool("art", "시트 입력", 4200, 1250, { concept: 0 });
  const slider = {
    ...tool("parameter", "외부 성장률", 3000, 1300, {
      value: 1.2,
      min: 1,
      max: 1.4,
      step: 0.01,
    }),
    width: 244,
    height: 132,
  };
  await apply(create([image, slider]));
  const generate = async (kind) => {
    const g = await add("generator", "도구 만들기");
    const frame = box(g.id);
    await expect(frame).toHaveAttribute("data-zoom", "edit");
    if (kind === "experience") {
      const prompt = frame.getByLabel("만들 도구");
      await prompt.fill("아무 스크립트를 실행해줘");
      await prompt.press("Enter");
      await expect(frame.getByRole("alert")).toBeVisible();
      assert.equal((await item(g.id)).data.ade.recipe, undefined);
      await prompt.fill("RPG 경험치 곡선을 조절할 수 있는 도구를 만들어줘");
      await prompt.press("Enter");
    } else if (kind)
      await frame.getByLabel("도구 유형", { exact: true }).selectOption(kind);
    if (kind)
      await expect
        .poll(async () => (await item(g.id))?.data.ade.recipe?.kind)
        .toBe(kind);
    return g;
  };
  const save = async (file, label) => {
    const details = panel().locator("details").filter({ hasText: "도구 정의" });
    if (!(await details.evaluate((el) => el.open)))
      await details.locator("summary").click();
    const done = await saveTo(file);
    await button(details, label).click();
    return done();
  };
  const curve = await generate("experience"),
    chart = box(curve.id);
  const settings = async () => (await item(curve.id)).data.ade.recipe.values;
  assert.deepEqual(await settings(), { base: 100, growth: 1.25, levels: 100 });
  const points = chart.locator("svg.ade-line path").last();
  await expect(points).toBeVisible();
  assert.equal((await points.getAttribute("d")).match(/L/g).length, 99);
  await shot("tools-experience");
  const json = JSON.parse(
    await readFile(await save("experience.json", "JSON"), "utf8"),
  );
  const csv = await readFile(await save("experience.csv", "CSV"), "utf8");
  const recipeFile = await save("experience.wa-tool.json", "도구 정의");
  const raw = await readFile(recipeFile, "utf8");
  assert.ok(
    !raw.includes(privateText) &&
      !raw.includes(curve.id) &&
      !raw.includes(base.id),
  );
  let total = 0;
  for (let i = 0; i < 100; i++) {
    const exp = Math.round((100 * 5 ** i) / 4 ** i);
    total += exp;
    assert.deepEqual(json.rows[i], [i + 1, exp, total]);
    assert.equal(csv.split(/\r?\n/)[i + 1], [i + 1, exp, total].join(","));
  }
  evidence.curve = {
    defaults: await settings(),
    last: json.rows.at(-1),
    count: json.rows.length,
  };
  await button(panel(), "표로 적용").click();
  const applied = async () =>
    (await objects()).find((o) => o.kind === "table" && o.id !== base.id);
  await expect.poll(applied).toBeTruthy();
  const table = (await applied()).data.table;
  const cols = Object.values(table.columns).sort((a, b) => a.order - b.order),
    rows = Object.values(table.rows).sort((a, b) => a.order - b.order);
  assert.deepEqual(
    rows.map((row) => cols.map((c) => Number(row.cells[c.id]))),
    json.rows,
  );
  const growth = chart.getByRole("slider", { name: "성장률", exact: true });
  await growth.press("ArrowRight");
  await expect.poll(async () => (await settings()).growth).toBe(1.26);
  await button(page, "실행 취소").click();
  await expect.poll(async () => (await settings()).growth).toBe(1.25);
  mark(
    "bounded prompt; independently matched 100 curve points, CSV, JSON and all 300 applied table cells; one-step undo",
  );
  await cli(
    ...owner,
    "ade",
    "connect",
    "--canvas",
    canvas,
    "--source",
    slider.id,
    "--output",
    "value",
    "--target",
    curve.id,
    "--input",
    "growth",
    "--mode",
    "state",
    "--contract",
    "wa.number/v1",
    "--revision",
    (await read()).revision,
  );
  await expect(growth).toBeDisabled();
  const last = () => chart.getByLabel("마지막 값");
  await expect
    .poll(async () => Number((await last().textContent()).replaceAll(",", "")))
    .toBe(Math.round(100 * 1.2 ** 99));
  assert.equal((await settings()).growth, 1.25);
  await show(curve.id);
  const actions = page.getByRole("toolbar", { name: "오브젝트 도구" });
  await button(actions, "데이터 연결").click();
  const addPlot = page.locator(".ade-wire-menu:popover-open details").first();
  if (!(await addPlot.evaluate((d) => d.open)))
    await addPlot.locator("summary").click();
  await button(addPlot, "결과 수열").click();
  const meter = async () =>
    (await objects()).find(
      (o) => o.data.ade?.tool === "metric" && o.title === "결과 수열",
    );
  await expect.poll(meter).toBeTruthy();
  const meterId = (await meter()).id;
  const graph = () => box(meterId).locator(".signal-plot path").last();
  await expect(graph()).toBeVisible();
  await expect(box(meterId).locator(".signal-x span")).toHaveText([
    "1",
    "50.5",
    "100",
  ]);
  const first = await graph().getAttribute("d");
  await apply([
    {
      type: "patch",
      id: slider.id,
      changes: { data: { ade: { ...slider.data.ade, value: 1.15 } } },
    },
  ]);
  await expect.poll(() => graph().getAttribute("d")).not.toBe(first);
  await shot("tools-metric-levels");
  mark(
    "SDK state input overrides only the live parameter; downstream metric recomputes on remote CLI update",
  );
  const fresh = await generate("");
  const upload = panel().getByLabel("도구 파일");
  await upload.setInputFiles({
    name: "denied.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({ ...JSON.parse(raw), script: "return 1" }),
    ),
  });
  await expect(panel().getByRole("alert")).toBeVisible();
  assert.equal((await item(fresh.id)).data.ade.recipe, undefined);
  await upload.setInputFiles(recipeFile);
  await expect
    .poll(async () => (await item(fresh.id)).data.ade.recipe)
    .toEqual(JSON.parse(raw));
  await expect(
    panel().getByRole("slider", { name: "성장률", exact: true }),
  ).toBeEnabled();
  mark(
    "rejected undeclared script and reused an exported tool without copying its source connection",
  );
  const controls = (evidence.controls = {});
  for (const name of [
    "probability",
    "easing",
    "items",
    "formula",
    "palette",
    "conversion",
    "sprites",
    "manager",
  ]) {
    const next = await generate(name);
    const editor = box(next.id);
    if (name === "palette") {
      await expect(editor.locator(".ade-tool-swatches i")).toHaveCount(6);
      const swatches = editor.locator(".color-palette-option");
      await swatches.nth(2).click();
      await expect
        .poll(async () => (await item(next.id)).data.ade.recipe.color)
        .toBeTruthy();
      await shot("tools-palette");
    } else if (
      name === "conversion" ||
      name === "manager" ||
      name === "sprites"
    ) {
      await editor
        .getByLabel("입력 오브젝트")
        .selectOption(name === "sprites" ? image.id : base.id);
      if (name === "conversion") {
        await editor.getByLabel("입력 열").selectOption("hp");
        await editor.getByLabel("배율 입력").fill("2");
        await editor.getByLabel("배율 입력").press("Enter");
        await expect(editor.getByLabel("마지막 값")).toHaveText("1,960");
      } else if (name === "sprites") {
        const img = editor.locator("canvas");
        await expect(img).toHaveAttribute("width", "313");
        await button(editor, "재생").click();
        await expect.poll(() => img.getAttribute("data-frame")).not.toBe("0");
        await button(editor, "정지").click();
        await editor.getByLabel("프레임 이동").press("End");
        await expect(img).toHaveAttribute("data-frame", "15");
        const stored = await saveTo("frame.png");
        await button(editor, "PNG").click();
        const png = await readFile(await stored());
        assert.equal(png.readUInt32BE(16), 314);
        assert.equal(png.readUInt32BE(20), 314);
      } else {
        const hp = Object.values(base.data.table.columns).find(
          (c) => c.label === "hp",
        ).id;
        const field = async () =>
          Object.values((await item(base.id)).data.table.rows).find(
            (r) => r.order === 0,
          ).cells[hp];
        await button(editor, "hp 1").click();
        await editor.getByLabel("셀 값").fill("1430");
        await button(editor, "원본에 적용").click();
        await expect.poll(field).toBe("1430");
        await button(page, "실행 취소").click();
        await expect.poll(field).toBe("1200");
      }
    } else {
      await expect(editor.locator(".ade-tool-plot svg")).toBeVisible();
      if (name === "formula") {
        await editor.getByLabel("수식", { exact: true }).fill("x^2");
        await button(editor, "수식 적용").click();
        await expect(editor.getByLabel("마지막 값")).toHaveText("25");
      }
      if (name === "probability") {
        await expect(editor.getByLabel("목표 달성 확률")).toHaveText(
          "99.4079%",
        );
        await shot("tools-probability");
      }
    }
    controls[name] = (await item(next.id)).data.ade.recipe.values;
    await page.keyboard.press("Escape");
    await show(next.id);
    await expect(editor.locator("button:visible")).toHaveCount(0);
    mark(name + " real input and control-free preview");
  }
  page = await reopen();
  await focus(curve.id);
  await expect(
    box(curve.id).getByRole("slider", { name: "성장률", exact: true }),
  ).toBeDisabled();
  await expect
    .poll(async () =>
      Number(
        (await box(curve.id).getByLabel("마지막 값").textContent()).replaceAll(
          ",",
          "",
        ),
      ),
    )
    .toBe(Math.round(100 * 1.15 ** 99));
  await show(meterId);
  await expect(graph()).toBeVisible();
  assert.equal(
    (await objects()).filter((o) => o.data.ade?.tool === "generator").length,
    10,
  );
  mark(
    "ten tool instances, 100 points and channel bindings restored after Electron restart",
  );
}
