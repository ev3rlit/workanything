import { expect } from "@playwright/test";
import assert from "node:assert/strict";
import { setLocalMotion } from "./ade-inputs.mjs";

function hpOf(doc, id) {
  const table = doc.objects.find((o) => o.id === id).data.table;
  const column = (label) =>
    Object.values(table.columns).find((c) => c.label === label).id;
  return Number(
    Object.values(table.rows).find((r) => r.cells[column("id")] === "keeper")
      .cells[column("hp")],
  );
}
export async function run({
  page,
  read,
  focus,
  shot,
  button,
  mark,
  evidence,
  reopen,
}) {
  const before = await read();
  const game = before.objects.find((o) => o.data.ade?.tool === "game");
  const table = before.objects.find((o) => o.kind === "table");
  const entry = before.objects.find((o) => o.id === game.data.ade.entryId);
  assert.ok(entry?.text.includes("function main"));
  const card = (id) => page.locator('[data-object-id="' + id + '"]').first();
  const reveal = async (id) =>
    page.evaluate(
      (id) =>
        window.dispatchEvent(
          new CustomEvent("workanything:reveal-object", { detail: { id } }),
        ),
      id,
    );
  const surface = () => card(game.id).locator(".ade");
  const menu = () => page.locator(".ade-wire-menu:popover-open");
  const toolbar = () => page.getByRole("toolbar", { name: "오브젝트 도구" });
  const more = async (label) => {
    await button(toolbar(), "더 보기").click();
    await button(menu(), label).click();
  };
  const activate = async () => {
    await reveal(game.id);
    await expect(toolbar()).toBeVisible();
  };
  await activate();
  const preview = surface().locator(".garden-still canvas");
  await expect(preview).toHaveCount(1, { timeout: 22000 });
  const a = await preview.screenshot();
  await expect
    .poll(async () => !(await preview.screenshot()).equals(a), {
      timeout: 12000,
    })
    .toBe(true);
  const clean = async () => {
    const findings = await surface().evaluate((el) => ({
      text: el.innerText.trim(),
      count: el.querySelectorAll(
        "button,input,output,select,meter,[role=toolbar]",
      ).length,
      overflow: Math.max(
        0,
        el.scrollWidth - el.clientWidth,
        el.scrollHeight - el.clientHeight,
      ),
    }));
    assert.deepEqual(findings, { text: "", count: 0, overflow: 0 });
    return findings;
  };
  evidence.initial = await clean();
  await shot("demo-selected");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(surface().locator(".garden-still img")).toBeVisible();
  await expect(preview).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(preview).toHaveCount(1);
  await setLocalMotion(page, true);
  await expect(surface().locator(".garden-still img")).toBeVisible({
    timeout: 15000,
  });
  await expect(preview).toHaveCount(0);
  await clean();
  await shot("idle-reduced");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await setLocalMotion(page, false);
  await expect(surface().locator(".garden-still img")).toBeVisible();
  await expect(preview).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(preview).toHaveCount(1, { timeout: 15000 });
  await activate();
  mark(
    "desktop preference and system setting each release the idle scene, no controls or text added, live preview returns only if both allow it",
  );
  assert.equal((await read()).objects.length, before.objects.length);
  await more("편집기 연결");
  const child = async (tool) =>
    (await read()).objects.find((o) => o.data.ade?.tool === tool);
  await expect.poll(async () => (await child("gameEditor"))?.id).toBeTruthy();
  const editor = await child("gameEditor");
  const control = () => card(editor.id).locator(".ade");
  const connections = async () =>
    (await read()).objects.filter(
      (o) => o.data.channel && o.data.fromId === game.id,
    );
  assert.deepEqual(
    (await connections()).map((c) => c.data.channel.output).sort(),
    ["control", "scene"],
  );
  await button(page, "실행 취소").click();
  await expect.poll(async () => (await connections()).length).toBe(0);
  await button(page, "다시 실행").click();
  await expect.poll(async () => (await connections()).length).toBe(2);
  await activate();
  await button(toolbar(), "데이터 연결").click();
  const details = menu().locator("details").first();
  if (!(await details.evaluate((d) => d.open)))
    await details.locator("summary").click();
  await button(details, "HP").click();
  await expect.poll(async () => (await child("metric"))?.id).toBeTruthy();
  const meter = await child("metric");
  const metric = () => card(meter.id).locator(".signal-metric");
  assert.ok(
    (await connections()).some(
      (c) => c.data.channel.output === "hp" && c.data.toId === meter.id,
    ),
  );
  mark(
    "animated idle render; reduced-motion still; no HUD, text, controls or automatic build; separate editor and HP routes with one-step undo and redo",
  );
  const appView = () => surface().getByRole("application");
  const consoleView = () => surface().locator(".garden-console");
  const integer = async (attr) =>
    Number(await appView().getAttribute("data-" + attr));
  const engines = process.env.WA_ADE_ENGINE?.split(",") ?? [
    "three",
    "excalibur",
    "babylon",
  ];
  const results = (evidence.games = []);
  for (const engine of engines) {
    const edit = await focus(editor.id);
    await edit.getByLabel("편집 작업").selectOption("build");
    const pick = edit.getByLabel("게임 엔진", { exact: true });
    await expect(pick).toBeEnabled();
    if ((await pick.inputValue()) !== engine) await pick.selectOption(engine);
    await expect
      .poll(
        async () =>
          (await read()).objects.find((o) => o.id === game.id).data.ade.engine,
      )
      .toBe(engine);
    await activate();
    await button(toolbar(), "빌드 · 플레이").click();
    await expect(consoleView()).toHaveAttribute("data-connected", "true", {
      timeout: 35000,
    });
    await expect(consoleView()).toHaveAttribute("data-running", "true");
    await expect(consoleView()).toHaveAttribute("data-engine", engine);
    await expect(surface().locator(".garden-render canvas")).toHaveCount(1);
    const findings = await clean();
    await appView().focus();
    await page.keyboard.down("ArrowRight");
    await expect.poll(() => integer("x")).toBeGreaterThan(0.25);
    await page.keyboard.up("ArrowRight");
    await page.keyboard.press("2");
    await page.keyboard.down("Space");
    await expect.poll(() => integer("keys")).toBe(16);
    await page.keyboard.up("Space");
    if (engine === "three") {
      const screen = await appView().boundingBox();
      const x = screen.x + screen.width / 2,
        y = screen.y + screen.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x, y + 48, { steps: 4 });
      await expect.poll(() => integer("z")).toBeGreaterThan(0.18);
      await page.mouse.up();
      await page.mouse.click(x, y);
      await button(toolbar(), "전체 화면").click();
      await expect(surface()).toHaveAttribute("data-zoom", "full");
      const bounds = await page.evaluate(() => ({
        width: window.innerWidth,
        height: window.innerHeight,
      }));
      // The focus transition starts at 98.5%, then covers the entire workspace.
      await expect
        .poll(() => surface().boundingBox())
        .toEqual({ x: 0, y: 0, ...bounds });
      const full = await surface().boundingBox();
      evidence.fullscreen = { ...full, ...(await clean()) };
      await shot("demo-fullscreen");
      await page.keyboard.press("Escape");
      await expect(surface()).not.toHaveAttribute("data-zoom", "full");
      if (!(await toolbar().isVisible())) await activate();
    }
    await appView().focus();
    if ((await consoleView().getAttribute("data-running")) === "true")
      await page.keyboard.press("p");
    await expect(consoleView()).toHaveAttribute("data-running", "false");
    const tick = await integer("tick"),
      x = await integer("x");
    assert.ok(x > 0.2 && tick > 0);
    const oldHp = await integer("hp"),
      base = hpOf(await read(), table.id);
    await focus(editor.id);
    await control().getByLabel("편집 작업").selectOption("balance");
    await control()
      .getByRole("slider", { name: "HP", exact: true })
      .press("ArrowRight");
    await expect.poll(async () => hpOf(await read(), table.id)).toBe(base + 10);
    await expect.poll(() => integer("hp")).toBe(oldHp + 10);
    assert.equal(await integer("tick"), tick);
    await control().getByLabel("편집 작업").selectOption("scene");
    await button(control(), "메아리").click();
    await expect(appView()).toHaveAttribute("data-focus", "echo");
    await expect(control().locator(".garden-scenes")).toContainText(/HP\s+\d+/);
    if (engine === "three") await shot("demo-editor");
    await button(control(), "재개").click();
    await expect.poll(() => integer("tick")).toBeGreaterThan(tick + 8);
    await activate();
    await page.mouse.move(749, 502);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, 16);
    await page.keyboard.up("Control");
    await page.mouse.move(1320, 182);
    await page.mouse.wheel(210, 160);
    await expect
      .poll(async () => Math.round((await surface().boundingBox()).width))
      .toBeLessThan(752);
    await expect(metric()).toHaveAttribute("data-status", "connected");
    await expect(metric().getByLabel("현재 값", { exact: true })).toBeVisible();
    await button(toolbar(), "일시정지").click();
    const value = metric().getByLabel("현재 값", { exact: true });
    await expect
      .poll(async () =>
        Number((await value.textContent()).replace(/[^0-9]/g, "")),
      )
      .toBe(await integer("hp"));
    await shot("demo-" + engine + "-metric");
    await expect(consoleView()).toHaveAttribute("data-running", "false");
    const end = await integer("tick"),
      hp = await integer("hp"),
      z = await integer("z");
    await more("기록");
    const saved = async () =>
      (await read()).objects.find(
        (o) => o.data.ade?.kind === "replay" && o.data.ade.engine === engine,
      );
    await expect.poll(async () => (await saved())?.data.ade.tape.end).toBe(end);
    const data = (await saved()).data.ade;
    const sample = data.tape.samples.at(-1);
    assert.equal(sample[2], hp);
    assert.equal(sample[4], Math.round(x * 1e6));
    assert.equal(sample[5], Math.round(z * 1e6));
    assert.ok(data.tape.events.some((e) => e.balance?.keeper.hp === base + 10));
    assert.ok(data.profile.at(-1)?.cpu >= 0 && data.profile.at(-1).ms > 0);
    results.push({
      engine,
      version: data.renderer,
      artifact: data.artifact,
      tick,
      end,
      base,
      hp,
      edited: base + 10,
      findings,
      keys: data.tape.events.flatMap((e) => e.keys ?? []),
      sample,
      performance: data.profile.at(-1),
    });
    await more("종료");
    await expect(surface().locator("canvas")).toHaveCount(0);
    await expect(surface().locator(".garden-still img")).toBeVisible();
    await expect(metric().locator("output")).toHaveCount(0);
    await button(toolbar(), "빌드 · 플레이").click();
    await expect(consoleView()).toHaveAttribute("data-running", "true", {
      timeout: 25000,
    });
    await more("종료");
    await expect(consoleView()).toHaveCount(0);
    mark(
      engine +
        " isolated display + real input, linked CSV/HP and scene commands, standalone metric, tape, stop and fresh reconnect",
    );
  }
  page = await reopen();
  const after = await read();
  assert.equal(hpOf(after, table.id), 1200 + engines.length * 10);
  for (const r of results) {
    const item = after.objects.find(
      (o) => o.data.ade?.kind === "replay" && o.data.ade.engine === r.engine,
    );
    const replay = await focus(item.id);
    const player = replay.getByRole("application");
    await expect(replay.locator(".garden-console")).toHaveAttribute(
      "data-connected",
      "true",
      { timeout: 25000 },
    );
    await button(replay, "계속").click();
    await expect
      .poll(async () => Number(await player.getAttribute("data-tick")))
      .toBeGreaterThan(0);
    await button(replay, "마지막 상태").click();
    await expect(player).toHaveAttribute("data-tick", String(r.end));
    await expect(player).toHaveAttribute("data-hp", String(r.hp));
    assert.equal(
      Math.round(Number(await player.getAttribute("data-x")) * 1e6),
      r.sample[4],
    );
    assert.equal(
      Math.round(Number(await player.getAttribute("data-z")) * 1e6),
      r.sample[5],
    );
    await shot("demo-" + r.engine + "-replay");
    mark(r.engine + " reopened replay checkpoints, final position and HP");
  }
}
