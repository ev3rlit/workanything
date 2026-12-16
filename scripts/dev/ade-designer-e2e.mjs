import { expect } from "@playwright/test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

export async function run({
  page,
  read,
  shot,
  button,
  mark,
  evidence,
  call,
  reopen,
}) {
  const child = async (tool) =>
    (await read()).objects.find((o) => o.data.ade?.tool === tool);
  const game = await child("game");
  const design = async () => (await child("game")).data.ade.design;
  const card = (id) =>
    page
      .locator('[data-object-id="' + id + '"]')
      .first()
      .locator(".ade");
  const reveal = async (id, open = false, include) =>
    page.evaluate(
      (detail) =>
        window.dispatchEvent(
          new CustomEvent("workanything:reveal-object", { detail }),
        ),
      { id, open, include },
    );
  const toolbar = () => page.getByRole("toolbar", { name: "오브젝트 도구" });
  const more = async (label) => {
    await reveal(game.id);
    await button(toolbar(), "더 보기").click();
    await button(page.locator(".ade-wire-menu:popover-open"), label).click();
  };
  await more("편집기 연결");
  await expect.poll(async () => (await child("gameEditor"))?.id).toBeTruthy();
  const editor = await child("gameEditor");
  const edit = () => card(editor.id);
  const field = (name) => edit().getByLabel(name, { exact: true });
  const action = (name) => button(edit(), name);
  const open = async () => {
    await reveal(editor.id, true, [editor.id, game.id]);
    await expect(edit()).toHaveAttribute("data-zoom", "edit");
    await expect(field("편집 작업")).toBeVisible();
  };
  const choose = (mode) => field("편집 작업").selectOption(mode);
  const width = async (mode) => {
    const dimensions = await edit().evaluate((el) =>
      [
        el,
        ...el.querySelectorAll(
          ".ade-work-menu,.ade-body,.ade-story,.ade-rule-actions,.ade-transition,.garden-level",
        ),
      ].map((e) => [e.className, e.clientWidth, e.scrollWidth]),
    );
    evidence.geometry ??= {};
    evidence.geometry[mode] = dimensions;
    assert.ok(
      dimensions.every(([, w, v]) => v - w <= 1),
      JSON.stringify(dimensions),
    );
  };
  await expect(edit()).toHaveAttribute("data-zoom", "edit");
  await expect
    .poll(async () => {
      const rects = await Promise.all([
        edit().boundingBox(),
        card(game.id).boundingBox(),
      ]);
      const { width } =
        page.viewportSize() ??
        (await page.evaluate(() => ({ width: innerWidth })));
      return rects.every((r) => r && r.x >= 52 && r.x + r.width <= width - 12);
    })
    .toBe(true);
  await choose("level");
  await expect(action("지점 추가")).toBeEnabled();
  const map = field("레벨 배치"),
    start = map.locator('[data-slot="0"]');
  await map.press("Shift+ArrowLeft");
  await expect.poll(async () => (await design())?.start.x).toBe(-0.5);
  const center = async (el) =>
    el.evaluate((o) => {
      const p = o.getScreenCTM();
      return { x: p.e, y: p.f, unit: p.a };
    });
  const drag = async () => {
    const a = await center(start);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(a.x - a.unit, a.y + a.unit, { steps: 8 });
    await expect(start).toHaveAttribute("data-x", "-1.5");
    assert.equal((await design()).start.x, -0.5);
  };
  await drag();
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(start).toHaveAttribute("data-x", "-0.5");
  await drag();
  await page.mouse.up();
  await expect
    .poll(async () => (await design()).start)
    .toEqual({ x: -1.5, z: 1 });
  await action("지점 추가").click();
  await expect.poll(async () => (await design()).fragments.length).toBe(4);
  await action("지점 삭제").click();
  await expect.poll(async () => (await design()).fragments.length).toBe(3);
  const noWrap = async (node) =>
    expect
      .poll(async () =>
        Math.round(
          await node.evaluate(
            (o) =>
              Math.max(
                ...Array.from(o.children, (c) => c.getBoundingClientRect().top),
              ) -
              Math.min(
                ...Array.from(o.children, (c) => c.getBoundingClientRect().top),
              ),
          ),
        ),
      )
      .toBeLessThan(6);
  await noWrap(edit().locator(".garden-level .ade-row").first());
  await width("level");
  await shot("layout-author");
  mark(
    "keyboard and pointer level editing, Escape cancels a drag without committing, point insertion and removal",
  );
  await choose("behavior");
  await field("기본 행동").selectOption("guard");
  await expect.poll(async () => (await design()).behavior).toBe("guard");
  await choose("animation");
  const weak = edit()
    .locator(".ade-rule-line")
    .filter({ hasText: "지침" })
    .first();
  await weak.click();
  await field("기준값 1").fill("100");
  await field("기준값 1").press("Enter");
  await expect
    .poll(
      async () =>
        (await design()).machines?.animation?.rules.find((r) => r.id === "weak")
          .all[0].value,
    )
    .toBe(100);
  await width("transition");
  await choose("quest");
  await field("기본 목표").selectOption("echo");
  await expect.poll(async () => (await design()).objective).toBe("echo");
  await choose("story");
  await field("선택지 1").fill("다음 길");
  await field("선택지 1").press("Enter");
  await expect
    .poll(async () => (await design()).story?.[0].choices[0].caption)
    .toBe("다음 길");
  await field("이동 1").selectOption("+");
  await expect(field("대사")).toHaveValue("다음 길");
  await field("대사").fill("어떤 빛을 남길까요?");
  await field("대사").press("Control+Enter");
  await expect
    .poll(async () => (await design()).story?.[1].body)
    .toBe("어떤 빛을 남길까요?");
  await action("선택지 추가").click();
  await field("선택지 2").fill("반딧불");
  await field("선택지 2").press("Enter");
  await field("이동 2").selectOption("$2");
  await expect
    .poll(async () => (await design()).story?.[1].choices[1])
    .toEqual({ caption: "반딧불", to: "$2" });
  await noWrap(edit().locator(".ade-story-choice .ade-row").first());
  await width("story");
  await shot("branch-lines");
  await action("선택지 재생").click();
  await action("다음 길").click();
  await action("계속").click();
  await expect(field("대화 결과")).toContainText("속도");
  await action("이전 대사").click();
  await action("반딧불").click();
  await expect(field("대화 결과")).toContainText("파동");
  await action("빌드 · 플레이").click();
  const screen = () => card(game.id).locator(".garden-screen");
  await expect(action("실행에 반영")).toBeVisible({ timeout: 35000 });
  await action("실행에 반영").click();
  await expect(edit()).toContainText("실행 중 · 파동");
  await action("일시정지").click();
  await expect(action("재개")).toBeEnabled();
  await expect(screen()).toHaveAttribute("data-x", "-1.5");
  await expect(screen()).toHaveAttribute("data-z", "1");
  await choose("level");
  await expect(map.locator('[data-live="0"]')).toHaveAttribute("cx", "-1.5");
  const result = (evidence.rules = {});
  for (const [mode, key] of [
    ["animation", "weak"],
    ["behavior", "orbit"],
    ["quest", "cleanse"],
  ]) {
    await choose(mode);
    await expect(field("현재 상태")).toHaveAttribute("data-action", key);
    const hit = edit().locator(".ade-rule-line[aria-current=true]");
    await expect(hit).toHaveCount(1);
    result[mode] = await hit.textContent();
    if (mode === "behavior") {
      await hit.click();
      await width(mode);
      await shot("active-rule");
    }
    if (mode === "animation") await shot("current-transition");
  }
  assert.equal(
    await card(game.id).locator("button,select,output,input").count(),
    0,
  );
  await more("기록");
  const tape = async () =>
    (await read()).objects.find((o) => o.data.ade?.kind === "replay")?.data.ade
      .tape;
  await expect.poll(async () => (await tape())?.samples.at(-1)[9]).toBe(2);
  assert.equal((await tape()).settings.design.story.length, 2);
  evidence.recordedChoice = 2;
  mark(
    "runtime positions, active transition, path, objective and branching dialogue both ways, explicit command recorded in the verified replay",
  );
  await open();
  await choose("assets");
  await edit().getByRole("button", { name: /등불/ }).click();
  await expect.poll(async () => (await design()).concept).toBe(1);
  await action("시안 → 3D · 게임 연결").click();
  await expect
    .poll(async () => (await child("game")).data.ade.modelId)
    .toBeTruthy();
  const modelId = (await child("game")).data.ade.modelId;
  const model = (await read()).objects.find((o) => o.id === modelId);
  const art = (await read()).objects.find(
    (o) => o.id === model.data.ade.sourceId,
  );
  assert.equal(art.data.ade.concept, 1);
  assert.ok(art.data.ade.prompt.includes("Amber lantern"));
  const asset = art.data.ade.asset;
  const bytes = await readFile("apps/web/public/ade/lumi-lantern.png");
  const digest = createHash("sha256").update(bytes).digest("hex");
  assert.equal(
    asset?.digest,
    digest,
    "the selected source must travel with the project",
  );
  assert.equal(asset.bytes, bytes.length);
  assert.equal(asset.mime, "image/png");
  const compareOriginal = async () => {
    const saved = (await read()).objects.find((o) => o.id === art.id).data.ade
      .asset;
    assert.deepEqual(saved, asset);
    const projects = await call("listProjectFiles");
    assert.equal(projects.length, 1);
    const stored = await call("readPersonalAsset", {
      projectSession: projects[0].session,
      url: saved.url,
    });
    assert.ok(bytes.equals(Buffer.from(stored.base64, "base64")));
  };
  await compareOriginal();
  await expect(card(model.id)).toHaveAttribute("data-zoom", "edit");
  await open();
  await choose("assets");
  await field("에셋 검색").fill("루미 · 등불");
  await expect(edit().locator("[data-asset]")).toHaveCount(1);
  const match = edit().locator('[data-asset="' + art.id + '"]');
  await match.locator("summary").click();
  await expect(match).toContainText("→ 루미 · 3D");
  await width("assets");
  await shot("asset-search");
  await button(match, "원본").click();
  await expect(card(art.id)).toHaveAttribute("data-zoom", "edit");
  await expect(card(art.id)).toBeInViewport({ ratio: 0.9 });
  const saved = await design();
  page = await reopen();
  await compareOriginal();
  evidence.selectedOriginal = { digest, bytes: bytes.length, mime: asset.mime };
  mark(
    "the original PNG in the project matched the chosen image byte for byte before and after a full restart",
  );
  await open();
  await choose("story");
  await expect(field("대사")).toHaveValue(saved.story[0].body);
  assert.deepEqual(await design(), saved);
  assert.equal((await child("game")).data.ade.modelId, model.id);
  assert.equal((await tape()).samples.at(-1)[9], 2);
  mark(
    "searchable original, visible references, derivation and game binding persisted with authoring inputs and replay after .wa reopen",
  );
}
