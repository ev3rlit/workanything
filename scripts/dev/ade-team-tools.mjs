import assert from "node:assert/strict";
import { tool } from "./ade-inputs.mjs";
import { jump } from "./ade-team-history.mjs";

export async function teamTool({
  p,
  q,
  expect,
  api,
  path,
  owner,
  request,
  doc,
  read,
  shot,
  obj,
  btn,
  role,
  mark,
  evidence,
  hash,
}) {
  const curve = tool("generator", "성장 실험", 2350, 220);
  await api(
    path + "/commands",
    owner,
    request([{ type: "create", object: curve }]),
  );
  const left = await jump(p, obj, curve),
    right = await jump(q, obj, curve);
  const input = left.getByLabel("만들 도구");
  await input.fill("RPG 경험치 곡선을 조절할 수 있는 도구를 만들어줘");
  await input.press("Enter");
  const slider = (panel) =>
    panel.getByRole("slider", { name: "성장률", exact: true });
  const output = (panel) => panel.locator("output[data-value]").first();
  await expect(slider(right)).toHaveValue("1.25");
  await expect(output(right)).toHaveAttribute(
    "data-value",
    Math.round(100 * (5 / 4) ** 99).toLocaleString("ko-KR"),
  );
  await slider(right).press("ArrowRight");
  await expect(slider(left)).toHaveValue("1.26");
  await expect(output(left)).toHaveText(
    Math.round(100 * 1.26 ** 99).toLocaleString("ko-KR"),
  );
  await btn(right, "표로 적용").click();
  const table = async () =>
    (await read()).objects.find(
      (o) =>
        o.kind === "table" &&
        o.data.adeSourceVersions?.some((ref) => ref.objectId === curve.id),
    );
  await expect.poll(table).toBeTruthy();
  const derived = await table(),
    list = (map) => Object.values(map).sort((a, b) => a.order - b.order);
  const saved = derived.data.table,
    columns = list(saved.columns);
  let total = 0;
  const values = list(saved.rows).map((row, i) => {
    const amount = Math.round(100 * (126 / 100) ** i);
    total += amount;
    const cells = columns.map((c) => Number(row.cells[c.id]));
    assert.deepEqual(cells, [i + 1, amount, total]);
    return cells;
  });
  assert.equal(values.length, 100);
  await shot(q, "team-generator");
  await role("viewer");
  await expect(q.locator(".role-pill:visible").first()).toContainText(
    "보기 전용",
  );
  await expect(slider(right)).toBeDisabled();
  await expect(btn(right, "표로 적용")).toBeDisabled();
  await slider(left).press("ArrowLeft");
  await expect(slider(right)).toHaveValue("1.25");
  assert.deepEqual((await doc(derived)).data.table, saved);
  await role("editor");
  await expect(slider(right)).toBeEnabled();
  const stored = await doc(curve);
  const known = [
    "probability",
    "items",
    "easing",
    "formula",
    "conversion",
    "manager",
    "sprites",
    "palette",
  ];
  const additions = known.map((kind, i) =>
    tool(
      "generator",
      "도구 " + i,
      3300 + (i % 3) * 930,
      100 + Math.floor(i / 3) * 760,
    ),
  );
  const art = tool("art", "시트 원본", 3200, 2900, { concept: 2 });
  await api(
    path + "/commands",
    owner,
    request([...additions, art].map((object) => ({ type: "create", object }))),
  );
  const samples = {};
  for (const [i, item] of additions.entries()) {
    const kind = known[i];
    const author = await jump(p, obj, item);
    await author.getByLabel("도구 유형", { exact: true }).selectOption(kind);
    if (["manager", "conversion", "sprites"].includes(kind)) {
      await author
        .getByLabel("입력 오브젝트")
        .selectOption(kind === "sprites" ? art.id : derived.id);
      if (kind === "conversion")
        await author.getByLabel("입력 열").selectOption("level");
    }
    await expect
      .poll(async () => (await doc(item)).data.ade.recipe?.kind)
      .toBe(kind);
    const viewer = await jump(q, obj, item);
    if (kind === "manager") {
      await expect(btn(viewer, "required 1")).toHaveText("100");
      await btn(viewer, "required 1").click();
      await viewer.getByLabel("셀 값").fill("123");
      await btn(viewer, "원본에 적용").click();
      await expect(btn(author, "required 1")).toHaveText("123");
      await btn(q, "실행 취소").click();
      await expect(btn(author, "required 1")).toHaveText("100");
      samples[kind] = "100 → 123 → 100";
    } else if (kind === "sprites") {
      const sheet = viewer.locator("canvas").first();
      await expect(sheet).toHaveAttribute("width", "313");
      await viewer.getByLabel("프레임 이동").press("End");
      await expect(sheet).toHaveAttribute("data-frame", "15");
      samples[kind] = [
        await sheet.getAttribute("width"),
        await sheet.getAttribute("height"),
      ];
    } else if (kind === "palette") {
      const swatch = (panel) => panel.locator(".ade-tool-swatches i");
      await expect(swatch(viewer)).toHaveCount(6);
      const colors = (scope) =>
        swatch(scope).evaluateAll((nodes) => nodes.map((node) => node.title));
      assert.deepEqual(await colors(viewer), await colors(author));
      samples[kind] = await colors(viewer);
    } else {
      await expect(output(viewer)).toBeVisible();
      const plot = (panel) => panel.locator("svg.ade-line path").last();
      await expect
        .poll(() => plot(viewer).getAttribute("d"))
        .toEqual(await plot(author).getAttribute("d"));
      const result = await output(viewer).textContent();
      assert.equal(result, await output(author).textContent());
      const expected = {
        probability: "99.4079%",
        easing: "1",
        formula: "-0.95892",
        conversion: "100",
      }[kind];
      if (expected) assert.equal(result, expected);
      samples[kind] = result;
    }
  }
  evidence.sharedTools = samples;
  mark(
    "eight further bounded definitions authored in one profile and opened in the other, equal derived samples, frame 15, six colors, cell edit and undo",
  );
  evidence.generator = {
    id: curve.id,
    table: derived.id,
    rows: values.length,
    sha256: hash(JSON.stringify(values)),
    growth: stored.data.ade.recipe.values.growth,
  };
  mark(
    "owner authored tool, second user updated live curve and applied all 300 cells. Viewer cannot change or apply, recalculates read-only, earlier table remains fixed.",
  );
}
