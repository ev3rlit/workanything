import { expect as base } from "@playwright/test";
import assert from "node:assert/strict";
import { tool, create } from "./ade-inputs.mjs";

const expect = base.configure({ timeout: 16000 });
export async function run({
  page,
  apply,
  read,
  add,
  button,
  shot,
  mark,
  cli,
  owner,
  canvas,
  evidence,
  reopen,
}) {
  const items = async () => (await read()).objects;
  const art = async (kind) =>
    (await items()).find((o) => o.data.ade?.kind === kind);
  const card = (o) =>
    page.locator('[data-object-id="' + o.id + '"] .ade').first();
  const open = async (o, more = []) => {
    await expect(card(o)).toBeAttached();
    await page.evaluate(
      (detail) =>
        window.dispatchEvent(
          new CustomEvent("workanything:reveal-object", { detail }),
        ),
      { id: o.id, open: true, include: more.map((v) => v.id) },
    );
    await expect(card(o)).toHaveAttribute("data-zoom", "edit");
  };
  const a = tool("art", "새싹", 2280, 160, { concept: 0 });
  const b = tool("art", "등불", 2280, 750, { concept: 1 });
  const c = tool("art", "나방", 2280, 1340, { concept: 2 });
  const slider = {
    ...tool("parameter", "색조", 1940, 260, {
      min: -200,
      max: 200,
      value: 60,
      step: 10,
      unit: "°",
    }),
    width: 244,
    height: 132,
  };
  const meter = {
    ...tool("metric", "밝기", 3000, 260),
    width: 300,
    height: 174,
  };
  await apply(create([a, b, c, slider, meter]));
  await expect(card(a)).toBeAttached();
  const view = () => card(a);
  const field = (name) => view().getByLabel(name, { exact: true });
  const select = (mode) => field("이미지 작업").selectOption(mode);
  await open(a);
  await select("sheet");
  await field("프레임 추가").selectOption(b.id);
  await field("프레임 추가").selectOption(c.id);
  const result = () => view().locator("canvas[aria-label='시트 결과']");
  await expect(result()).toHaveAttribute("width", "768");
  await field("한 칸 크기").selectOption("128");
  await field("열 수").selectOption("2");
  await button(view(), "이전 칸").click();
  await button(view(), "좌우 반전").click();
  await expect(result()).toHaveAttribute("width", "256");
  await expect(result()).toHaveAttribute("height", "256");
  const center = async (x) =>
    result().evaluate(
      (node, x) =>
        Array.from(node.getContext("2d").getImageData(x, 64, 1, 1).data),
      x,
    );
  assert.notDeepEqual(await center(64), await center(192));
  await button(view(), "프레임 재생").click();
  await expect(result()).toHaveAttribute("width", "128");
  const frame = await result().getAttribute("data-show");
  await expect
    .poll(async () => await result().getAttribute("data-show"))
    .not.toBe(frame);
  await button(view(), "프레임 정지").click();
  await expect(result()).toHaveAttribute("width", "256");
  await shot("art-strip");
  await button(view(), "시트 만들기").click();
  await expect.poll(() => art("sprite-sheet")).toBeTruthy();
  const sprite = await art("sprite-sheet");
  assert.deepEqual(
    sprite.data.ade.conditions.cells.map((v) => v.source),
    [a.id, c.id, b.id],
  );
  assert.equal(sprite.data.ade.conditions.cells[1].flip, true);
  assert.equal(sprite.data.ade.sourceVersions.length, 3);
  await expect(card(sprite).locator(".ade-art-preview canvas")).toHaveAttribute(
    "width",
    "256",
  );
  await open(a);
  await select("sheet");
  await field("시트 종류").selectOption("character");
  await field("열 수").selectOption("3");
  await field("시트 설명").fill("등불 · 색상안");
  await field("시트 설명").press("Enter");
  await expect(result()).toHaveAttribute("width", "384");
  await shot("art-character");
  await button(view(), "시트 만들기").click();
  await expect.poll(() => art("character-sheet")).toBeTruthy();
  const character = await art("character-sheet");
  assert.deepEqual(
    [character.data.ade.width, character.data.ade.height],
    [384, 151],
  );
  assert.equal(character.data.ade.conditions.cells[0].caption, "등불 · 색상안");
  mark(
    "reordered three sources, mirrored the second cell, observed sprite frame advance, saved transparent 2x2 and captioned 3x1 sheets",
  );
  await open(a);
  await select("style");
  await field("가이드 이름").fill("루미");
  for (const [label, text] of [
    ["얼굴", "짙은 남색 얼굴과 노란색 눈"],
    ["비율", "두 등신"],
    ["의상", "별 잠금장식이 달린 망토"],
    ["표현", "부드러운 입체 조명"],
  ])
    await field(label).fill(text);
  await field("검사 영역").press("ArrowRight");
  await field("검사 부위").selectOption("clothing");
  await field("검사 영역").press("Shift+ArrowUp");
  await expect(
    view().getByRole("group", { name: "팔레트" }).locator("button"),
  ).toHaveCount(8);
  await shot("art-style");
  await button(view(), "기준 등록").click();
  await expect.poll(() => art("style-guide")).toBeTruthy();
  const guide = await art("style-guide");
  assert.equal(guide.data.ade.guide.portrait[0], 0.29);
  assert.equal(guide.data.ade.guide.clothing[3], 0.88);
  assert.equal(guide.data.ade.guide.colors.length, 8);
  const checker = await add("verification", "검증");
  const verify = () => card(checker);
  const check = async (subject, status) => {
    const reports = async () =>
      (await items()).filter((o) => o.data.ade?.method === "style");
    const seen = new Set((await reports()).map((o) => o.id));
    await verify()
      .getByLabel("검증 대상", { exact: true })
      .selectOption(subject.id);
    await verify()
      .getByLabel("검사 방법", { exact: true })
      .selectOption("style");
    await verify()
      .getByLabel("스타일 가이드", { exact: true })
      .selectOption(guide.id);
    await button(verify(), "검사").click();
    const receipt = async () => (await reports()).find((o) => !seen.has(o.id));
    await expect
      .poll(async () => (await receipt())?.data.ade.status)
      .toBe(status);
    const record = (await receipt()).data.ade;
    assert.equal(record.sourceVersions.length, 2);
    return record.measurements;
  };
  evidence.matches = await check(a, "passed");
  assert.equal(evidence.matches.maximum, 0);
  evidence.different = await check(c, "failed");
  assert.ok(evidence.different.maximum > 0);
  await shot("style-delta");
  mark(
    "named project guide with extracted palette, editable face and outfit regions, description and proportions; exact self-match and independent mismatched candidate fail",
  );
  const link = async (source, output, target, input) => {
    const binding = (doc) =>
      doc.objects.filter(
        (o) =>
          [source.id, target.id].includes(o.id) ||
          (o.data.toId === target.id && o.data.channel?.input === input),
      );
    const before = binding(await read());
    for (let attempt = 0; attempt < 4; attempt++) {
      const doc = await read();
      assert.deepEqual(binding(doc), before);
      try {
        return (
          await cli(
            ...owner,
            "ade",
            "connect",
            "--canvas",
            canvas,
            "--source",
            source.id,
            "--output",
            output,
            "--target",
            target.id,
            "--input",
            input,
            "--mode",
            "state",
            "--contract",
            "wa.number/v1",
            "--revision",
            doc.revision,
          )
        ).link;
      } catch (e) {
        if (attempt === 3 || !e.stdout?.includes("REVISION_CONFLICT")) throw e;
      }
    }
  };
  await open(a, [slider, meter]);
  await select("view");
  await link(slider, "value", a, "hue");
  await link(a, "luma", meter, "value");
  await expect(button(view(), "60.0° 적용")).toBeVisible();
  const out = () => card(meter).getByLabel("현재 값", { exact: true });
  await expect(out()).toBeVisible();
  const before = await out().innerText();
  const sliderControl = () => card(slider).getByRole("slider");
  await sliderControl().press("End");
  await expect(view().getByRole("alert")).toContainText("180");
  await expect(out()).toHaveCount(0);
  await sliderControl().press("ArrowLeft");
  await sliderControl().press("ArrowLeft");
  await expect(button(view(), "180.0° 적용")).toBeVisible();
  await expect(out()).toBeVisible();
  await expect(out()).not.toHaveText(before);
  await shot("image-channel");
  await button(view(), "180.0° 적용").click();
  await expect.poll(() => art("tint")).toBeTruthy();
  const changed = await art("tint");
  assert.equal(changed.data.ade.conditions.hue, 180);
  assert.deepEqual(
    changed.data.ade.sourceVersions.map((v) => v.objectId),
    [a.id, slider.id],
  );
  assert.equal(
    (await items()).find((o) => o.id === a.id).data.ade.asset,
    undefined,
  );
  mark(
    "CLI number links drive hue preview and separate luminance readout; out-of-range 200 clears the reading; 180 creates a derivative only on explicit apply",
  );
  page = await reopen();
  await open(guide);
  await expect(card(guide).getByLabel("얼굴", { exact: true })).toHaveValue(
    guide.data.ade.guide.face,
  );
  await open(changed);
  await expect(card(changed).locator(".ade-art-preview canvas")).toBeVisible();
  await open(a, [slider, meter]);
  await expect(button(view(), "180.0° 적용")).toBeVisible();
  await expect(out()).toBeVisible();
  mark(
    "reopened guide, PNG, typed connections and live preview with no repeated application",
  );
}
