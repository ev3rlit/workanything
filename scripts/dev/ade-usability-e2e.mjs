import { expect } from "@playwright/test";
import assert from "node:assert/strict";
export async function run({
  page,
  read,
  focus,
  shot,
  button,
  mark,
  evidence,
  app,
  reopen,
}) {
  const before = await read();
  const obj = (tool) => before.objects.find((o) => o.data.ade?.tool === tool);
  const card = (id) => page.locator('[data-object-id="' + id + '"]').first();
  const panel = (tool) => card(obj(tool).id).locator(".ade");
  const zoom = (tool, level) =>
    expect(panel(tool)).toHaveAttribute("data-zoom", level);
  const show = async (id) =>
    page.evaluate(
      (id) =>
        window.dispatchEvent(
          new CustomEvent("workanything:reveal-object", { detail: { id } }),
        ),
      id,
    );
  const tools = () => page.getByRole("toolbar", { name: "오브젝트 도구" });
  const press = (key) => page.keyboard.press(key);
  const size = (w, h) =>
    app.evaluate(
      ({ BrowserWindow }, [w, h]) => {
        const win = BrowserWindow.getAllWindows()[0];
        win.setContentSize(w, h);
        return win.getContentSize();
      },
      [w, h],
    );
  evidence.views = {};
  const check = async (root, name, expectFit = true) => {
    const data = await root.evaluate((el) => {
      const b = el.getBoundingClientRect(),
        controls = [
          ...el.querySelectorAll("input,button,select,textarea"),
        ].filter((e) => e.getClientRects().length);
      const clipped = controls
        .filter((control) => {
          const c = control.getBoundingClientRect();
          return (
            c.left < b.left - 1 ||
            c.top < b.top - 1 ||
            c.right > b.right + 1 ||
            c.bottom > b.bottom + 1
          );
        })
        .map(
          (e) =>
            e.getAttribute("aria-label") ||
            e.title ||
            e.textContent.slice(0, 25) ||
            e.localName,
        );
      return {
        width: Math.round(b.width),
        height: Math.round(b.height),
        controls: controls.length,
        clipped,
        x: Math.max(0, el.scrollWidth - el.clientWidth),
        y: Math.max(0, el.scrollHeight - el.clientHeight),
      };
    });
    evidence.views[name] = data;
    if (expectFit) {
      assert.deepEqual(data.clipped, [], name + " controls clipped");
      assert.ok(data.x <= 1 && data.y <= 1, JSON.stringify(data));
    }
  };
  await expect(panel("metric").locator(".signal-plot")).toBeVisible();
  await zoom("parameter", "preview");
  const svg = () => panel("metric").locator(".signal-plot path").last();
  const path = await svg().getAttribute("d");
  const direct = panel("parameter").getByRole("slider", { name: "주파수" });
  const saved = async () =>
    (await read()).objects.find((o) => o.id === obj("parameter").id);
  const a = await direct.boundingBox();
  assert.ok(a);
  await expect(direct).toBeEnabled();
  const move = async () => {
    await page.mouse.move(a.x + a.width * 0.27, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + a.width * 0.72, a.y + a.height / 2, {
      steps: 10,
    });
    await expect(direct).toHaveValue("3");
    await expect.poll(() => svg().getAttribute("d")).not.toBe(path);
    await zoom("parameter", "preview");
    assert.equal((await saved()).data.ade.value, 1.25);
    await expect(panel("parameter").locator("button:visible")).toHaveCount(0);
  };
  await move();
  await shot("slider-direct");
  await press("Escape");
  await page.mouse.up();
  await expect(direct).toHaveValue("1.25");
  await expect(svg()).toHaveAttribute("d", path);
  await move();
  await page.mouse.up();
  await expect.poll(async () => (await saved()).data.ade.value).toBe(3);
  assert.equal((await saved()).x, obj("parameter").x);
  assert.equal((await saved()).y, obj("parameter").y);
  await button(page, "실행 취소").click();
  await expect.poll(async () => (await saved()).data.ade.value).toBe(1.25);
  await expect(svg()).toHaveAttribute("d", path);
  mark(
    "one-gesture slider preview without opening an editor or selecting the card; live graph and Escape rollback, release and one-step undo",
  );
  await page.mouse.move(717, 537);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, 134);
  await page.keyboard.up("Control");
  await zoom("parameter", "overview");
  await expect(direct).toHaveCount(0);
  await expect(panel("parameter").locator(".signal-fraction")).toBeVisible();
  await zoom("formula", "overview");
  await zoom("metric", "overview");
  await expect(panel("formula").locator(".katex")).toBeVisible();
  await expect(svg()).toHaveAttribute("d", path);
  await expect(page.locator(".ade button:visible")).toHaveCount(0);
  await check(panel("parameter"), "overview");
  await shot("ux-overview");
  await show(obj("parameter").id);
  await zoom("parameter", "preview");
  await expect(tools()).toBeVisible();
  assert.ok((await tools().getByRole("button").count()) <= 4);
  await page.locator(".canvas-surface").focus();
  await press("Enter");
  await zoom("parameter", "edit");
  await expect(panel("parameter").getByRole("slider")).toBeFocused();
  const input = panel("parameter").getByLabel("직접 입력");
  await input.fill("50");
  await input.press("Enter");
  await expect(panel("parameter").getByRole("alert")).toBeVisible();
  await expect(input).toHaveValue("1.25");
  await button(panel("parameter"), "오류 닫기").click();
  await button(panel("parameter"), "범위와 단위").click();
  const settings = panel("parameter").locator("form");
  await check(settings, "settings");
  await shot("ux-settings");
  await settings.getByLabel("최댓값").fill("5.25");
  await settings.getByLabel("단위").fill("kHz");
  await button(settings, "적용").click();
  await expect(panel("parameter").getByRole("slider")).toHaveAttribute(
    "max",
    "5.25",
  );
  await page.locator(".canvas-surface").focus();
  await press("Escape");
  await zoom("parameter", "preview");
  await expect(panel("parameter").locator("small")).toHaveText("kHz");
  mark(
    "overview retains signal data, Enter focuses slider, invalid entry reverted, range and unit saved, Escape exits",
  );
  const small = (evidence.small = await size(960, 690));
  await expect
    .poll(() => page.evaluate(() => window.innerWidth))
    .toBe(small[0]);
  await show(obj("metric").id);
  await button(tools(), "전체 화면").click();
  await zoom("metric", "full");
  const meter = panel("metric").locator(".signal-metric");
  await check(meter, "full");
  const cursor = panel("metric").getByLabel("그래프 탐색");
  await expect(cursor).toBeFocused();
  await press("End");
  await expect(cursor).toHaveValue("200");
  await press("Tab");
  await expect(cursor).toBeFocused();
  await shot("ux-chart-focus");
  await press("Escape");
  await zoom("metric", "edit");
  await press("Escape");
  await zoom("metric", "preview");
  await expect(svg()).toHaveAttribute("d", path);
  const math = await focus(obj("formula").id);
  const expr = math.getByLabel("함수 식", { exact: true });
  await expect(expr).toHaveValue("sin(2*pi*a*x)");
  await check(math.locator(".signal-function"), "formula");
  await expr.fill("cos(2*pi*a*x)");
  await expr.press("Enter");
  await expect
    .poll(
      async () =>
        (await read()).objects.find((o) => o.id === obj("formula").id).data.ade
          .formula,
    )
    .toBe("cos(2*pi*a*x)");
  await expect.poll(async () => svg().getAttribute("d")).not.toBe(path);
  await press("Escape");
  await zoom("formula", "preview");
  await shot("ux-narrow");
  mark(
    "smaller desktop, full-window graph, Tab containment, keyboard cursor, Escape twice and formula editing without clipped controls",
  );
  await button(page, "오브젝트 더 보기").click();
  const group = page.locator(".editor-menu-panel:popover-open .ade-palette");
  await expect(group.locator("summary")).toHaveText("ADE");
  await expect(group.locator("button:visible")).toHaveCount(0);
  const searchBox = () => page.getByLabel("추가할 오브젝트 검색").boundingBox();
  const anchor = await searchBox();
  const trigger = await button(page, "오브젝트 더 보기").boundingBox();
  const menu = page.locator(".editor-menu-panel:popover-open");
  const paletteBounds = await menu.boundingBox();
  assert.ok(paletteBounds.x >= trigger.x + trigger.width + 8);
  assert.ok(
    trigger.y >= paletteBounds.y &&
      trigger.y < paletteBounds.y + paletteBounds.height,
  );
  assert.ok(paletteBounds.height <= 536);
  evidence.paletteBounds = { trigger, paletteBounds, anchor };
  await group.locator("summary").click();
  await expect.poll(searchBox).toEqual(anchor);
  await expect(
    page.locator(".editor-menu-panel:popover-open>button:visible"),
  ).toHaveCount(0);
  await expect(button(group, "함수")).toBeVisible();
  await expect(group.locator("button:visible")).toHaveCount(8);
  await shot("ux-palette");
  const folder = button(group, "그래픽 · 미디어");
  await folder.focus();
  await press("ArrowRight");
  await expect(button(group, "아트 · 미디어")).toBeFocused();
  await press("ArrowDown");
  await press("ArrowDown");
  await expect(button(group, "영상 · 사운드")).toBeFocused();
  await expect(group.locator("button:visible")).toHaveCount(6);
  await shot("ux-media-folder");
  await press("Escape");
  await expect(folder).toBeFocused();
  await press("ArrowLeft");
  await expect(group.locator("summary")).toBeFocused();
  await expect(group.locator("button:visible")).toHaveCount(0);
  await press("ArrowUp");
  const search = page.getByLabel("추가할 오브젝트 검색");
  await expect(search).toBeFocused();
  await search.fill("슬라이더");
  await expect.poll(searchBox).toEqual(anchor);
  await search.press("Enter");
  const next = async () =>
    (await read()).objects.find(
      (o) =>
        !before.objects.some((item) => o.id === item.id) &&
        o.data.ade?.tool === "parameter",
    );
  await expect.poll(next).toBeTruthy();
  const created = await next();
  const overlap = before.objects.filter(
    (o) =>
      o.kind !== "connector" &&
      o.x < created.x + created.width &&
      o.x + o.width > created.x &&
      o.y < created.y + created.height &&
      o.y + o.height > created.y,
  );
  assert.deepEqual(overlap, []);
  await expect(card(created.id).locator(".ade")).toHaveAttribute(
    "data-zoom",
    "edit",
  );
  await press("Escape");
  await button(page, "실행 취소").click();
  await expect.poll(next).toBeFalsy();
  mark(
    "palette collapsed outside search, four common actions and four groups, keyboard traversal, focus restored and synonym and Enter add an unobscured object with one undo",
  );
  const surface = page.locator(".canvas-surface");
  const untouched = (await read()).objects;
  const openCommands = async () => {
    await surface.focus();
    await press("ControlOrMeta+k");
    const dialog = page.getByRole("dialog", { name: "명령 검색", exact: true });
    await expect(dialog).toBeVisible();
    const query = dialog.getByLabel("명령 검색어");
    await expect(query).toBeFocused();
    return { dialog, query };
  };
  await surface.focus();
  await press("Escape");
  const { dialog, query } = await openCommands();
  const current = () => dialog.getByRole("option", { selected: true });
  await expect(dialog.getByRole("option")).toHaveCount(6);
  await query.fill("ADE");
  await expect(dialog.getByRole("option")).toHaveCount(26);
  await query.fill("  ADE   슬라이더 ");
  await expect(current()).toHaveText("매개변수 추가");
  await query.fill("함수");
  await expect(current()).toHaveText("함수 추가");
  await shot("command-find");
  await press("ArrowDown");
  await expect(current()).toHaveText("수학 · 연구 추가");
  await press("ArrowUp");
  await expect(current()).toHaveText("함수 추가");
  await query.dispatchEvent("compositionstart", { data: "함" });
  await query.dispatchEvent("keydown", {
    key: "Enter",
    bubbles: true,
    isComposing: false,
  });
  await expect(dialog).toBeVisible();
  await query.dispatchEvent("compositionend", { data: "함수" });
  await press("Escape");
  await expect(dialog).toBeHidden();
  await expect(surface).toBeFocused();
  assert.deepEqual((await read()).objects, untouched);
  await button(page, "오브젝트 더 보기").click();
  await search.fill("  함수 ");
  const firstOption = page
    .locator(".editor-menu-panel:popover-open>button:visible")
    .first();
  await expect(firstOption).toHaveText("함수");
  await shot("command-add");
  await press("Enter");
  const addition = async () =>
    (await read()).objects.find((o) => !untouched.some((u) => u.id === o.id));
  await expect
    .poll(async () => (await addition())?.data.ade?.tool)
    .toBe("formula");
  const formulaNew = await addition();
  await expect(card(formulaNew.id).getByLabel("함수 식")).toBeFocused();
  await press("Escape");
  await button(page, "실행 취소").click();
  await expect.poll(addition).toBeFalsy();
  await surface.focus();
  await press("Escape");
  await openCommands();
  const world = page.locator(".canvas-world").first();
  const camera = () => world.evaluate((el) => el.style.transform);
  const settleCamera = () =>
    world.evaluate(async (e) => {
      await new Promise((ok) => requestAnimationFrame(ok));
      await Promise.allSettled(e.getAnimations().map((a) => a.finished));
    });
  const originalPosition = await camera();
  await query.fill("ｇＬＴＦ");
  await expect(current()).toHaveText("3D · 애니메이션 추가");
  await press("Enter");
  await expect
    .poll(async () => (await addition())?.data.ade?.tool)
    .toBe("model");
  const newModel = await addition();
  assert.equal(newModel.data.ade.waitingForSource, true);
  await expect(button(card(newModel.id), "모델 불러오기")).toBeFocused();
  await settleCamera();
  const movedPosition = await camera();
  assert.notEqual(movedPosition, originalPosition);
  await shot("command-result");
  await press("Escape");
  await surface.focus();
  await press("Alt+ArrowLeft");
  await expect.poll(camera).toBe(originalPosition);
  await settleCamera();
  assert.equal((await addition()).id, newModel.id);
  await button(page, "실행 취소").click();
  await expect.poll(async () => (await read()).objects).toEqual(untouched);
  evidence.commandSearch = {
    tools: 26,
    immediate: 6,
    originalPosition,
    movedPosition,
    cameraRestored: true,
    exact: "함수",
    related: "수학 · 연구",
    compound: "ADE 슬라이더",
    nfkc: "ｇＬＴＦ",
    composition: "Enter ignored until end",
    esc: true,
    undo: true,
  };
  mark(
    "Ctrl or Meta+K, focus, normalized multiword aliases, exact ranking, IME guard, both add paths, one undo each",
  );
  page = await reopen();
  await show(obj("parameter").id);
  await expect(panel("parameter").locator("small")).toHaveText("kHz");
  await expect(panel("parameter").locator("input[type=range]")).toHaveAttribute(
    "max",
    "5.25",
  );
  await expect(svg()).not.toHaveAttribute("d", path);
  mark("saved settings and recomputed formula survived reopen");

  // Use the real Electron canvas, then ask the CLI to read the .wa owner.
  const blank = await page.locator(".canvas-surface").evaluate((el) => {
    const box = el.getBoundingClientRect();
    for (let y = 110; y < box.height - 86; y += 46)
      for (let x = 178; x < box.width - 132; x += 52) {
        const node = document.elementFromPoint(box.x + x, box.y + y);
        if (node?.matches(".canvas-surface,.canvas-world")) return { x, y };
      }
  });
  assert.ok(blank);
  await page.locator(".canvas-surface").dblclick({ position: blank });
  const picker = page.getByRole("combobox", { name: "오브젝트 만들기" });
  await expect(picker).toBeFocused();
  await picker.fill("42");
  await shot("quick-number");
  await picker.press("Enter");
  const number = () => page.getByRole("slider", { name: "숫자", exact: true });
  await expect(number()).toHaveAttribute("aria-valuenow", "42");
  await number().press("ArrowRight");
  const storedNumber = async () =>
    (await read()).objects.find((o) => o.data.ade?.display === "number");
  await expect
    .poll(async () => (await storedNumber())?.data.ade.value)
    .toBe(43);
  const createdNumber = await storedNumber();
  await number().hover();
  await button(card(createdNumber.id), "숫자 이동").click();
  await button(page, "값과 범위").click();
  const settingsMenu = page.getByRole("region", { name: "값과 범위" });
  await settingsMenu.getByLabel("단위").fill("Hz");
  await button(settingsMenu, "적용").click();
  await expect
    .poll(async () => (await storedNumber())?.data.ade.unit)
    .toBe("Hz");
  await button(page, "보기").click();
  await button(page, "관련 연결선만 보기").click();
  await expect(page.locator(".canvas-surface")).toHaveAttribute(
    "data-wires",
    "related",
  );
  await shot("quick-direct");
  page = await reopen();
  await expect(page.locator(".canvas-surface")).toHaveAttribute(
    "data-wires",
    "related",
  );
  const savedNumber = await storedNumber();
  assert.equal(savedNumber.id, createdNumber.id);
  assert.equal(savedNumber.data.ade.value, 43);
  assert.equal(savedNumber.data.ade.unit, "Hz");
  assert.deepEqual(
    [savedNumber.x, savedNumber.y],
    [createdNumber.x, createdNumber.y],
  );
  await show(savedNumber.id);
  await expect(number()).toHaveAttribute("aria-valuenow", "43");
  await expect(number().locator("small")).toHaveText("Hz");
  evidence.quickEntry = {
    value: 43,
    unit: "Hz",
    position: [savedNumber.x, savedNumber.y],
    wires: "related",
  };
  mark(
    "double-click at an empty point, keyboard adjustment, local settings and wire preference survived a fresh Electron and .wa lease",
  );
}
