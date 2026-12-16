// Real browser focus, pointer, zoom and display settings, before any team mutations.
import assert from "node:assert/strict";
import { tool } from "./ade-inputs.mjs";
import { expect as base } from "@playwright/test";
const expect = base.configure({ timeout: 10500 });

async function stable(card) {
  await card.evaluate(async (e) => {
    await document.fonts.ready;
    const frame = () => new Promise((ok) => requestAnimationFrame(ok));
    await frame();
    await frame();
    for (let elem = e; elem; elem = elem.parentElement)
      await Promise.allSettled(
        elem
          .getAnimations()
          .filter((a) => a.effect.getComputedTiming().endTime < 1000)
          .map((a) => a.finished),
      );
    await frame();
  });
}
// Read the rendered control, not its declared gradient. Forced Colors can
// override the track while the thumb remains completely operable.
async function railCoverage(knob) {
  return knob.evaluate(
    async (_el, bytes) => {
      const image = await createImageBitmap(
        new Blob([Uint8Array.from(bytes)], { type: "image/png" }),
      );
      const { width, height } = image;
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext("2d");
      ctx.drawImage(image, 0, 0);
      image.close();
      const data = ctx.getImageData(0, 0, width, height).data;
      let visible = 0;
      // Compare each center column to the empty space directly above.
      for (let x = 0; x < width; x++) {
        const top = (width * 2 + x) * 4;
        const mid = (width * Math.floor(height / 2) + x) * 4;
        if ([0, 1, 2].some((i) => Math.abs(data[mid + i] - data[top + i]) > 90))
          visible++;
      }
      return { visible, width, height };
    },
    Array.from(await knob.screenshot({ scale: "css" })),
  );
}

async function bounds(card) {
  return card.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return {
      x: Math.round(r.x),
      y: Math.round(r.y),
      width: Math.round(r.width),
      height: Math.round(r.height),
      zoom: Math.round((100 * r.width) / el.offsetWidth),
      fits:
        r.x >= -1 &&
        r.y >= -1 &&
        r.right <= innerWidth + 1 &&
        r.bottom <= innerHeight + 1,
      overflow: Math.max(0, el.scrollWidth - el.clientWidth),
      active: el.contains(document.activeElement),
    };
  });
}

export async function responsive({
  open,
  owner,
  canvas,
  parameter,
  fn,
  plot,
  obj,
  btn,
  doc,
  read,
  shot,
  evidence,
  mark,
  prepare,
  lookup,
}) {
  const tests = (evidence.displays = []);
  for (const [width, height, dpr, reducedMotion, forcedColors] of [
    [1440, 900, 1, "no-preference", "none"],
    [1024, 768, 1, "reduce", "active"],
    [390, 844, 2, "reduce", "none"],
  ]) {
    const page = await open(owner, canvas, "display-" + width, {
      viewport: { width, height },
      deviceScaleFactor: dpr,
      reducedMotion,
      forcedColors,
      hasTouch: width === 390,
    });
    try {
      const test = {
        width,
        height,
        dpr,
        reducedMotion,
        forcedColors,
        checks: [],
      };
      tests.push(test);
      const panel = (item) => obj(page, item).locator(".ade").first();
      const tools = () => page.getByRole("toolbar", { name: "오브젝트 도구" });
      const reveal = async (item, open = false) => {
        const view = panel(item);
        await page.evaluate(
          (detail) =>
            window.dispatchEvent(
              new CustomEvent("workanything:reveal-object", { detail }),
            ),
          { id: item.id, open },
        );
        await expect(view).toHaveAttribute(
          "data-zoom",
          open ? "edit" : "preview",
        );
        await stable(view);
        return view;
      };
      const press = (key) => page.keyboard.press(key);
      const center = async (item) => {
        const r = await panel(item).boundingBox();
        await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
      };
      const knob = panel(parameter).getByRole("slider", {
        name: "입력",
        exact: true,
      });
      await expect(knob).toBeVisible();
      const initial = await doc(parameter);
      const formula = (await doc(fn)).data.ade.formula;
      await reveal(parameter);
      const check = async (name, el, fit = true) => {
        const rect = await bounds(el);
        test.checks.push({ name, ...rect });
        if (fit)
          assert.ok(
            rect.fits && rect.overflow <= 1,
            width + " " + name + " " + JSON.stringify(rect),
          );
      };
      await check("preview", panel(parameter));
      const rail = await page.locator(".canvas-toolbar").first().boundingBox();
      if (rail && rail.width < 100)
        assert.ok((await bounds(panel(parameter))).x > rail.x + rail.width);
      await check("toolbar", tools());
      await shot(page, "viewport-" + width);
      if (forcedColors === "active") {
        test.forcedRail = await railCoverage(knob);
        assert.ok(
          test.forcedRail.visible / test.forcedRail.width > 0.74,
          JSON.stringify(test.forcedRail),
        );
        await shot(page, "contrast-rail");
        mark(
          "forced colors kept both the slider rail and thumb, checked in PNG pixels",
        );
      }
      const zooms = [];
      for (const target of [50, 100, 200, 100]) {
        await center(parameter);
        const pct = (await bounds(panel(parameter))).zoom;
        // Playwright dispatches the Chromium wheel in device pixels for this viewport.
        await page.keyboard.down("Control");
        await page.mouse.wheel(0, (dpr * Math.log(pct / target)) / 0.008);
        await page.keyboard.up("Control");
        await expect
          .poll(async () =>
            Math.abs((await bounds(panel(parameter))).zoom - target),
          )
          .toBeLessThanOrEqual(2);
        const current = await bounds(panel(parameter));
        zooms.push(current.zoom);
        await expect(knob).toBeEnabled();
      }
      test.zooms = zooms;
      await page.locator(".canvas-surface").focus();
      await press("Enter");
      await expect(knob).toBeFocused();
      await check("edit", panel(parameter));
      const range = await knob.boundingBox();
      await page.mouse.move(range.x + 6, range.y + range.height / 2);
      await page.mouse.down();
      await page.mouse.move(
        range.x + range.width * 0.85,
        range.y + range.height / 2,
        { steps: 12 },
      );
      await expect(knob).not.toHaveValue(String(initial.data.ade.value));
      await press("Escape");
      await page.mouse.up();
      await expect(knob).toHaveValue(String(initial.data.ade.value));
      await expect(panel(parameter)).toHaveAttribute("data-zoom", "edit");
      await press("Escape");
      await expect(panel(parameter)).toHaveAttribute("data-zoom", "preview");
      assert.equal(
        (await doc(parameter)).data.ade.value,
        initial.data.ade.value,
      );
      const editor = await reveal(fn, true);
      await expect(editor.getByLabel("함수 식")).toBeFocused();
      await check("formula", editor);
      await shot(page, "field-" + width);
      assert.equal((await doc(fn)).data.ade.formula, formula);
      await press("Escape");
      const result = await reveal(plot);
      await expect(result.locator(".signal-plot path").last()).toBeVisible();
      await check("meter", result);
      const expand = btn(tools(), "전체 화면");
      if (width === 390) await expand.tap();
      else await expand.click();
      await expect(result).toHaveAttribute("data-zoom", "full");
      const cursor = result.getByLabel("그래프 탐색");
      await expect(cursor).toBeFocused();
      await press("End");
      await expect(cursor).toHaveValue("100");
      await press("Home");
      await expect(cursor).toHaveValue("0");
      await stable(result);
      await check("full", result);
      await shot(page, "graph-" + width);
      await press("Escape");
      await expect(result).toHaveAttribute("data-zoom", "edit");
      await press("Escape");
      await expect(result).toHaveAttribute("data-zoom", "preview");
      await expect(page.locator(".canvas-surface")).toBeFocused();
      const plus = page.getByRole("button", {
        name: "오브젝트 더 보기",
        exact: true,
      });
      const menu = page.locator(".editor-menu-panel:popover-open");
      const query = menu.getByLabel("추가할 오브젝트 검색");
      const openMenu = async () => {
        if (width === 390) await plus.tap();
        else await plus.click();
        await expect(query).toBeFocused();
        await stable(menu);
      };
      await openMenu();
      const trigger = await bounds(plus);
      const field = await bounds(query);
      const openBounds = await bounds(menu);
      await check("add menu", menu);
      await check("search input", query);
      if (width - trigger.x - trigger.width >= 268)
        assert.ok(openBounds.x >= trigger.x + trigger.width + 8);
      await press("ArrowDown");
      await press("End");
      await expect
        .poll(() => menu.evaluate((el) => el.scrollTop))
        .toBeGreaterThan(0);
      await press("Escape");
      await expect(menu).toHaveCount(0);
      await openMenu();
      await expect.poll(() => menu.evaluate((el) => el.scrollTop)).toBe(0);
      const heading = menu.locator(".ade-palette > summary");
      if (width === 390) await heading.tap();
      else await heading.click();
      await expect(
        menu.getByRole("button", { name: "함수", exact: true }),
      ).toBeInViewport();
      await check("add tools", menu);
      const outline = (item) =>
        item.evaluate((el) => {
          const { outlineStyle, outlineWidth } = getComputedStyle(el);
          return [outlineStyle, outlineWidth];
        });
      await shot(page, "tools-" + width);
      if (forcedColors === "active") {
        // Menu boundaries should survive the loss of shadows and background colors.
        test.panelOutline = await outline(menu);
        assert.deepEqual(test.panelOutline, ["solid", "1px"]);
      }
      await query.fill("함수");
      await expect(menu.locator("button:visible")).toHaveCount(2);
      const filtered = await bounds(query);
      assert.equal(filtered.x, field.x);
      assert.equal(filtered.y, field.y);
      test.addMenu = { trigger, openBounds, field, filtered };
      await press("Escape");
      await expect(menu).toHaveCount(0);
      await expect(plus).toBeFocused();
      if (forcedColors === "active") {
        await page.locator(".canvas-surface").focus();
        await press("ControlOrMeta+k");
        const dialog = page.getByRole("dialog", {
          name: "명령 검색",
          exact: true,
        });
        await dialog.getByLabel("명령 검색어").fill("함수");
        const row = dialog.getByRole("option", { selected: true });
        await expect(row).toHaveText("함수 추가");
        await press("ArrowDown");
        await expect(row).toHaveText("수학 · 연구 추가");
        test.currentOutline = await outline(row);
        assert.deepEqual(test.currentOutline, ["solid", "2px"]);
        await shot(page, "contrast-commands");
        await press("Escape");
        await expect(dialog).toBeHidden();
      }
      if (width === 390) {
        await reveal(parameter);
        const before = (await read()).objects;
        const outlet = btn(page, "출력 연결");
        const area = await bounds(outlet);
        assert.ok(
          area.width >= 44 && area.height >= 44 && area.fits,
          JSON.stringify(area),
        );
        const port = await outlet.boundingBox();
        const canvasArea = await page
          .locator(".canvas-surface")
          .first()
          .boundingBox();
        const camera = () =>
          page
            .locator(".canvas-world")
            .first()
            .evaluate((el) => {
              const m = new DOMMatrix(el.style.transform);
              return { x: m.e, y: m.f, zoom: m.a };
            });
        const home = await camera();
        const session = await page.context().newCDPSession(page);
        const touch = (type, point) =>
          session.send("Input.dispatchTouchEvent", {
            type,
            touchPoints: point
              ? [{ ...point, id: 1, radiusX: 7, radiusY: 7 }]
              : [],
          });
        try {
          await touch("touchStart", {
            x: port.x + port.width / 2,
            y: port.y + port.height / 2,
          });
          await touch("touchMove", {
            x: canvasArea.x + canvasArea.width - 2,
            y: port.y + 102,
          });
          await expect(page.locator(".ade-wire-draft")).toHaveCount(1);
          await expect
            .poll(async () => home.x - (await camera()).x, {
              intervals: [45, 70, 90],
            })
            .toBeGreaterThan(85);
          const panned = await camera();
          assert.equal(panned.y, home.y);
          assert.equal(panned.zoom, home.zoom);
          await shot(page, "touch-edge");
          await touch("touchCancel");
          await expect.poll(camera).toEqual(home);
          await expect(page.locator(".ade-wire-draft")).toHaveCount(0);
          await expect(tools()).toBeVisible();
          assert.deepEqual((await read()).objects, before);
          test.touchEdge = {
            area,
            home,
            panned,
            restored: await camera(),
            objectCount: before.length,
          };
          mark(
            "390×844 reduced motion · native touch pointer moved the canvas at the edge, touchCancel restored selection, center and all 5 routes",
          );
        } finally {
          await session.detach();
        }
      }
      test.document = await page.evaluate(() => ({
        width: innerWidth,
        height: innerHeight,
        dpr: devicePixelRatio,
        overflow: document.documentElement.scrollWidth - innerWidth,
        reduced: matchMedia("(prefers-reduced-motion: reduce)").matches,
        contrast: matchMedia("(forced-colors: active)").matches,
      }));
      assert.deepEqual(test.document, {
        width,
        height,
        dpr,
        overflow: 0,
        reduced: reducedMotion === "reduce",
        contrast: forcedColors === "active",
      });
      mark(
        width +
          "×" +
          height +
          " @" +
          dpr +
          " · wheel zoom 50/100/200, slider drag rollback, formula focus, " +
          (width === 390 ? "touch" : "pointer") +
          " expand, graph keyboard and focus recovery",
      );
    } finally {
      await page.context().close();
    }
  }
  await narrowEditors({
    open,
    owner,
    prepare,
    obj,
    btn,
    shot,
    evidence,
    mark,
    lookup,
  });
}

async function narrowEditors({
  open,
  owner,
  prepare,
  obj,
  btn,
  shot,
  evidence,
  mark,
  lookup,
}) {
  const types = {
    decision: [360, 298],
    profiler: [490, 330],
    gameEditor: [368, 516],
    agent: [450, 500],
    simulation: [640, 510],
    workflow: [640, 510],
    history: [640, 510],
    verification: [490, 422],
    intelligence: [520, 412],
    document: [602, 594],
    application: [540, 480],
    generator: [484, 408],
    model: [670, 494],
    art: [620, 512],
    timeline: [716, 552],
    planning: [670, 526],
    math: [608, 530],
    laboratory: [656, 516],
    scenario: [654, 442],
    architecture: [594, 484],
    devices: [586, 436],
    marketplace: [498, 452],
    record: [410, 290],
  };
  const sources = Object.entries(types).map(([key, [width, height]], i) => ({
    ...tool(
      key,
      "검사 · " + key,
      (i % 5) * 950 + 200,
      Math.floor(i / 5) * 820 + 220,
    ),
    width,
    height,
  }));
  const canvas = await prepare(sources);
  const page = await open(owner, canvas, "narrow", {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    hasTouch: true,
    reducedMotion: "reduce",
  });
  try {
    const cards = (evidence.narrow = []);
    for (const source of sources) {
      const key = source.data.ade.tool;
      const root = obj(page, source),
        card = root.locator(".ade").first();
      await page.evaluate(
        (id) =>
          window.dispatchEvent(
            new CustomEvent("workanything:reveal-object", { detail: { id } }),
          ),
        source.id,
      );
      await expect(card).toHaveAttribute("data-zoom", /^(?:preview|overview)$/);
      await stable(card);
      const before = await bounds(card);
      await page.locator(".canvas-surface").focus();
      await page.keyboard.press("Enter");
      await expect(card, key).toHaveAttribute("data-zoom", "full");
      await expect(card).toHaveAttribute("popover", "manual");
      assert.equal(
        await page.evaluate(() => !!document.fullscreenElement),
        false,
      );
      const collapse = btn(card, "전체 화면 나가기");
      await expect(collapse, key).toBeVisible();
      await expect(
        card.locator(".ade-panel > :not([data-ade-loading])").first(),
        key + " ready",
      ).toBeAttached();
      await expect(card.locator("[data-ade-loading]")).toHaveCount(0);
      await stable(card);
      const rect = await bounds(card);
      const status = await card.evaluate((el) => {
        const active = (e) =>
          e.getClientRects().length &&
          e.checkVisibility({
            visibilityProperty: true,
            opacityProperty: true,
          });
        const label = (e) =>
          e.getAttribute("aria-label") ||
          e.title ||
          e.classList[0] ||
          e.localName;
        const controls = [
          ...el.querySelectorAll(
            "button,input:not([type=hidden]),textarea,select,summary,[role=option]",
          ),
        ].filter(active);
        const outside = [];
        for (const c of controls) {
          const r = c.getBoundingClientRect();
          if (r.width <= 1 || r.height <= 1) continue;
          if (
            r.left >= -1 &&
            r.right <= innerWidth + 1 &&
            r.top >= -1 &&
            r.bottom <= innerHeight + 1
          )
            continue;
          let canScroll = false;
          for (
            let p = c.parentElement;
            p && el.contains(p);
            p = p.parentElement
          ) {
            const s = getComputedStyle(p);
            if (
              ((r.left < 0 || r.right > innerWidth) &&
                p.scrollWidth > p.clientWidth &&
                /(auto|scroll)/.test(s.overflowX)) ||
              ((r.top < 0 || r.bottom > innerHeight) &&
                p.scrollHeight > p.clientHeight &&
                /(auto|scroll)/.test(s.overflowY))
            )
              canScroll = true;
          }
          if (!canScroll) outside.push(label(c));
        }
        const overflow = [
          ...el.querySelectorAll(
            ".ade-body,.ade-panel,.ade-row,.ade-head,.ade-work-menu,.ade-tabs",
          ),
        ]
          .filter(active)
          .filter((e) => e.scrollWidth > e.clientWidth + 1)
          .map((e) => [label(e), e.scrollWidth - e.clientWidth]);
        return {
          controls: controls.length,
          focus: el.contains(document.activeElement),
          outside,
          overflow,
        };
      });
      cards.push({ key, before, rect, ...status });
      if (
        [
          "history",
          "agent",
          "architecture",
          "timeline",
          "planning",
          "math",
          "model",
          "document",
        ].includes(key) ||
        status.overflow.length ||
        status.outside.length
      )
        await shot(page, "narrow-" + key);
      if (key === "agent") {
        const goal = card.getByLabel("목표", { exact: true });
        await expect(goal).toBeFocused();
        await page.keyboard.insertText("소스 검토");
        await expect(goal).toHaveValue("소스 검토");
        const region = card.locator(".agent-pick");
        await expect
          .poll(async () => region.evaluate((el) => el.clientHeight))
          .toBeGreaterThan(200);
        await region.getByRole("checkbox").first().check();
        const grants = card.locator(".ade-rights");
        await expect(grants).toBeVisible();
        await expect(grants.getByRole("checkbox").nth(1)).toBeDisabled();
        await grants
          .locator(".agent-grant")
          .first()
          .tap({ position: { x: 3, y: 4 } });
        await expect(grants.getByRole("checkbox").first()).toBeChecked();
        await expect(grants.getByRole("checkbox").nth(1)).not.toBeChecked();
        await shot(page, "narrow-permissions");
      }
      if (key === "document") {
        const doc = card.getByRole("textbox", {
          name: "문서 내용",
          exact: true,
        });
        await expect(doc).toBeFocused();
        const work = await doc.boundingBox();
        evidence.writingArea = await doc.evaluate((el) => {
          const heights = {};
          for (
            let n = el;
            n && !n.classList.contains("ade");
            n = n.parentElement
          ) {
            heights[n.classList[0]] = n.clientHeight;
          }
          return heights;
        });
        assert.ok(work.height > 250, JSON.stringify(evidence.writingArea));
        await card.getByLabel("문서 본문").focus();
        await doc.tap({
          position: { x: 80, y: Math.round(work.height * 0.78) },
        });
        await expect(doc).toBeFocused();
        await page.keyboard.press("/");
        const suggestions = card.locator(".wa-markdown-slash");
        await expect(suggestions).toBeVisible();
        await expect
          .poll(() =>
            suggestions.evaluate((el) => {
              const rect = el.getBoundingClientRect();
              return el.contains(
                document.elementFromPoint(rect.left + 12, rect.top + 12),
              );
            }),
          )
          .toBe(true);
        await shot(page, "narrow-commands");
        await page.keyboard.press("Escape");
        await expect(suggestions).toHaveCount(0);
        await expect(card).toHaveAttribute("data-zoom", "full");
        await page.keyboard.press("Backspace");
        await page.keyboard.insertText("실험 계획");
        await expect(doc).toHaveText("실험 계획");
        await shot(page, "narrow-writing");
        await page.keyboard.press("ControlOrMeta+a");
        const format = card.getByRole("toolbar", { name: "문서 서식" });
        await expect(format).toBeVisible();
        await shot(page, "narrow-format");
        await format.getByRole("button", { name: "굵게" }).tap();
        await expect
          .poll(async () => (await lookup(canvas, source)).text)
          .toBe("**실험 계획**");
        await expect(doc.locator(".wa-md-strong").first()).toContainText(
          "실험 계획",
        );
        await shot(page, "narrow-bold");
        await page.keyboard.press("ArrowRight");
        await page.keyboard.press("ControlOrMeta+z");
        await expect(doc).toHaveText("실험 계획");
        await expect
          .poll(async () => (await lookup(canvas, source)).text)
          .toBe("실험 계획");
        evidence.markdown = {
          slash: true,
          focusPreserved: true,
          strong: true,
          undo: true,
        };
      }
      if (cards.length % 2 === 1) await collapse.tap();
      else await page.keyboard.press("Escape");
      await expect(card, key + " exit").toHaveAttribute(
        "data-zoom",
        /^(?:preview|overview)$/,
      );
      await expect(page.locator(".canvas-surface")).toBeFocused();
      await stable(card);
      const after = await bounds(card);
      assert.ok(
        Math.abs(before.zoom - after.zoom) <= 1 &&
          Math.abs(before.x - after.x) <= 1 &&
          Math.abs(before.y - after.y) <= 1,
        JSON.stringify({ key, before, after }),
      );
    }
    assert.deepEqual(
      cards
        .filter(
          (c) =>
            c.overflow.length || c.outside.length || !c.rect.fits || !c.focus,
        )
        .map((c) => c.key),
      [],
    );
    for (const key of ["agent", "document"]) {
      await page.setViewportSize({ width: 900, height: 760 });
      // Wait for the workspace layout (including responsive rails) to catch
      // up with the browser before centering at the starting scale.
      await expect(
        page.locator(".canvas-navigator-panel"),
        "an unpinned mobile navigator stays closed on rotation",
      ).toBeHidden();
      await expect
        .poll(() =>
          page.locator(".canvas-surface").evaluate((el) => el.clientWidth),
        )
        .toBeGreaterThan(735);
      await stable(page.locator(".canvas-surface"));
      const source = sources.find((v) => v.data.ade.tool === key);
      const card = obj(page, source).locator(".ade").first();
      await page.evaluate(
        (id) =>
          window.dispatchEvent(
            new CustomEvent("workanything:reveal-object", { detail: { id } }),
          ),
        source.id,
      );
      await expect(card).toHaveAttribute("data-zoom", "preview");
      await expect
        .poll(async () => (await bounds(card)).zoom)
        .toBeGreaterThan(80);
      await stable(card);
      const before = await bounds(card);
      await page.locator(".canvas-surface").focus();
      await page.keyboard.press("Enter");
      await expect(card).toHaveAttribute("data-zoom", "edit");
      const field =
        key === "agent"
          ? card.getByLabel("목표", { exact: true })
          : card.getByRole("textbox", { name: "문서 내용", exact: true });
      await expect(field).toBeFocused();
      if (key === "agent") {
        await field.fill("자료 확인");
      }
      await page.keyboard.press("End");
      await page.keyboard.press("ArrowLeft");
      const value = key === "agent" ? "자료 확|인" : "실험 계|획";
      const record = { key, before, sizes: [] };
      (evidence.rotate ??= []).push(record);
      for (const [width, height] of [
        [844, 390],
        [390, 844],
        [900, 760],
      ]) {
        await page.setViewportSize({ width, height });
        await expect(card, key + " rotation").toHaveAttribute(
          "data-zoom",
          "full",
        );
        await stable(card);
        const body = await bounds(card),
          input = await bounds(field);
        record.sizes.push({ width, height, body, input });
        await shot(page, "rotate-" + key + "-" + width);
        assert.ok(
          body.fits && body.overflow <= 1 && input.fits && input.height > 22,
          JSON.stringify(record),
        );
        await expect(field).toBeFocused();
      }
      await page.keyboard.insertText("|");
      if (key === "agent") await expect(field).toHaveValue(value);
      else
        await expect
          .poll(async () => (await lookup(canvas, source)).text)
          .toBe(value);
      record.preservedCaret = true;
      await page.keyboard.press("Escape");
      await expect(page.locator(".canvas-surface")).toBeFocused();
      await expect(card).toHaveAttribute("data-zoom", "preview");
      await stable(card);
      const after = (record.after = await bounds(card));
      assert.ok(
        Math.abs(before.zoom - after.zoom) <= 1 &&
          Math.abs(before.x - after.x) <= 1 &&
          Math.abs(before.y - after.y) <= 1,
        JSON.stringify(record),
      );
    }
    mark(
      "two live editors kept caret, draft, focus, and camera across 900×760 → 844×390 → 390×844 → 900×760",
    );
    mark(
      cards.length +
        " expanded panels at 390×844 on deliberate edit only; input reachable, no modal OS fullscreen, touch and Escape restore camera and focus",
    );
  } finally {
    await page.context().close();
  }
}
