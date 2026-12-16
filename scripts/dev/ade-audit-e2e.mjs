// Exercise the actual palette, focus path and four presentation levels in Electron.
import { expect as base } from "@playwright/test";
import axe from "axe-core";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { tool, create } from "./ade-inputs.mjs";
const expect = base.configure({ timeout: 15000 });

const titles = {
  parameter: "매개변수",
  formula: "함수",
  metric: "메트릭",
  decision: "규칙",
  profiler: "프로파일러",
  game: "게임 화면",
  gameEditor: "게임 편집기",
  agent: "에이전트",
  simulation: "실험 · 리플레이",
  workflow: "실행 흐름",
  history: "버전 · 분기",
  verification: "검증",
  intelligence: "프로젝트 탐색",
  document: "실행 문서",
  application: "앱 내보내기",
  generator: "도구 만들기",
  model: "3D · 애니메이션",
  art: "아트 · 미디어",
  timeline: "영상 · 사운드",
  planning: "기획 · 제품",
  math: "수학 · 연구",
  laboratory: "데이터 분석",
  scenario: "시뮬레이션",
  architecture: "평면도 · 공간",
  devices: "실행 기기",
  marketplace: "확장 보관함",
  record: "실행 기록",
};
const levels = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const settle = async (panel) => {
  if (["edit", "full"].includes(await panel.getAttribute("data-zoom"))) {
    // A lazy surface can briefly contain only its header or a loading fallback.
    await expect(
      panel.locator(".ade-panel > :not([data-ade-loading])").first(),
    ).toBeAttached();
    await expect(panel.locator("[data-ade-loading]")).toHaveCount(0);
  }
  await panel.evaluate(async (el) => {
    await document.fonts.ready;
    await Promise.allSettled(
      el
        .getAnimations({ subtree: true })
        .filter((a) => a.effect.getComputedTiming().endTime < 1000)
        .map((a) => a.finished),
    );
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
  });
};
async function inspect(panel, check = true) {
  await settle(panel);
  return panel.evaluate(
    async (el, { check, levels }) => {
      const raw = check
        ? await window.axe.run(el, {
            runOnly: { type: "tag", values: levels },
            resultTypes: ["violations", "incomplete"],
            // The audit is local to this object. Never inspect a document embedded by a user.
            iframes: false,
          })
        : null;
      // Supplement uncertain axe results by sampling the actual opaque CSS
      // foreground and backing element. This cannot resolve image/line overlap.
      const palette = [];
      const colors = window.axe.commons.color;
      for (const n of raw?.incomplete?.find((g) => g.id === "color-contrast")
        ?.nodes ?? []) {
        if (n.target.length !== 1 || typeof n.target[0] !== "string") continue;
        const matches = [...document.querySelectorAll(n.target[0])].filter(
          (e) => el.contains(e),
        );
        if (!matches.length) continue;
        for (const element of matches) {
          const style = getComputedStyle(element);
          const fg = new colors.Color().parseString(
            element instanceof SVGElement ? style.fill : style.color,
          );
          let back;
          for (let e = element; e && el.contains(e); e = e.parentElement) {
            const s = getComputedStyle(e);
            if (s.backgroundImage !== "none" || Number(s.opacity) < 1) break;
            const c = new colors.Color().parseString(s.backgroundColor);
            if (c.alpha === 1) {
              back = c;
              break;
            }
            if (c.alpha > 0) break;
          }
          if (!back || !fg) continue;
          const ratio = colors.getContrast(back, fg);
          if (
            palette.some(
              (p) => p.pair === fg.toHexString() + "/" + back.toHexString(),
            )
          )
            continue;
          palette.push({
            pair: fg.toHexString() + "/" + back.toHexString(),
            ratio: Number(ratio.toFixed(3)),
          });
        }
      }
      function problems(groups) {
        return (
          groups?.map((g) => ({
            rule: g.id,
            impact: g.impact,
            count: g.nodes.length,
            nodes: g.nodes.slice(0, 4).map((n) => ({
              selector: n.target.at(-1),
              reason: n.failureSummary?.slice(0, 250),
            })),
          })) ?? []
        );
      }
      const frame = el.getBoundingClientRect();
      const name = (e) =>
        e.getAttribute("aria-label") ||
        e.title ||
        e.getAttribute("data-tool") ||
        e.classList[0] ||
        e.localName;
      const inside = (e) =>
        e.getClientRects().length &&
        e.checkVisibility({ visibilityProperty: true, opacityProperty: true });
      const stops = [
        ...el.querySelectorAll(
          "button,input:not([type=hidden]),select,textarea,summary,[tabindex='0'],[contenteditable=true]",
        ),
      ].filter(inside);
      const clipped = [];
      for (const control of stops) {
        const b = control.getBoundingClientRect();
        if (b.width <= 1 || b.height <= 1) continue;
        for (
          let p = control.parentElement;
          p && el.contains(p);
          p = p.parentElement
        ) {
          const r = p.getBoundingClientRect(),
            s = getComputedStyle(p);
          if (
            ["scroll", "auto"].includes(s.overflowX) ||
            ["scroll", "auto"].includes(s.overflowY)
          )
            break;
          if (
            (["hidden", "clip"].includes(s.overflowX) &&
              (b.left < r.left - 1 || b.right > r.right + 1)) ||
            (["hidden", "clip"].includes(s.overflowY) &&
              (b.top < r.top - 1 || b.bottom > r.bottom + 1))
          ) {
            clipped.push([name(p), name(control)]);
            break;
          }
        }
      }
      return {
        level: el.dataset.zoom,
        width: Math.round(frame.width),
        height: Math.round(frame.height),
        buttons: stops.filter((e) => e.tagName === "BUTTON").length,
        controls: stops.length,
        clipped,
        focus: el.contains(document.activeElement)
          ? name(document.activeElement)
          : el.parentElement === document.activeElement
            ? "body"
            : null,
        overflow: [
          el,
          ...el.querySelectorAll(
            ".ade-panel,.ade-body,.ade-row,.ade-head,.ade-work-menu",
          ),
        ]
          .filter(inside)
          .filter((e) => e.scrollWidth > e.clientWidth + 1)
          .map((e) => [name(e), e.scrollWidth - e.clientWidth]),
        passedRules: raw?.passes.length,
        palette,
        violations: problems(raw?.violations),
        incomplete: problems(raw?.incomplete),
      };
    },
    { check, levels },
  );
}

export async function run({
  page,
  read,
  app,
  add,
  apply,
  button,
  mark,
  shot,
  evidence,
  output,
}) {
  await page.evaluate(axe.source);
  const resize = async (w, h) =>
    app.evaluate(
      ({ BrowserWindow }, [w, h]) => {
        const win = BrowserWindow.getAllWindows()[0];
        win.setContentSize(w, h);
        return win.getContentSize();
      },
      [w, h],
    );
  const size = await resize(1000, 720);
  const audit = (evidence.audit = {
    version: axe.version,
    levels,
    size,
    states: {},
  });
  const save = async () =>
    writeFile(path.join(output, "audit.json"), JSON.stringify(audit, null, 2));
  const toolbar = page.getByRole("toolbar", { name: "오브젝트 도구" });
  const canvas = page.locator(".canvas-surface");
  const requested =
    process.env.WA_ADE_AUDIT_TOOLS?.split(",") ?? Object.keys(titles);
  for (const key of requested) {
    assert.ok(Object.hasOwn(titles, key));
    const title = titles[key];
    const results = (audit.states[key] = {});
    let item = (await read()).objects.find((o) => o.data.ade?.tool === key);
    if (key === "record") {
      item = {
        ...tool("record", title, 3210, 490, {
          at: Date.now(),
          status: "passed",
        }),
        width: 410,
        height: 290,
        text: "HP = 1,200",
      };
      await apply(create([item]));
    } else if (!item) item = await add(key, title);
    const panel = page
      .locator('[data-object-id="' + item.id + '"] .ade')
      .first();
    if (!["parameter", "formula", "metric"].includes(key))
      await expect(panel).toBeAttached();
    const level = async (zoom) =>
      expect(panel, key + " " + zoom).toHaveAttribute("data-zoom", zoom);
    await page.evaluate(
      (id) =>
        window.dispatchEvent(
          new CustomEvent("workanything:reveal-object", { detail: { id } }),
        ),
      item.id,
    );
    await level("preview");
    results.preview = await inspect(panel);
    await save();
    await page.mouse.move(size[0] / 2, size[1] / 2);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, 134);
    await page.keyboard.up("Control");
    await level("overview");
    results.overview = await inspect(panel, false);
    await canvas.focus();
    await page.keyboard.press("Enter");
    await level("edit");
    results.edit = await inspect(panel);
    await save();
    const standalone = ["parameter", "formula", "metric"].includes(key);
    if (standalone) {
      await page.keyboard.press("Escape");
      await level("preview");
    }
    const expand = button(
      key === "game" || standalone ? toolbar : panel,
      "전체 화면",
    );
    await expect(expand, key + " focus mode").toBeVisible();
    {
      await expand.click();
      await level("full");
      results.full = await inspect(panel);
      await page.keyboard.press("Tab");
      results.full.tab = await panel.evaluate((el) =>
        el.contains(document.activeElement),
      );
      await page.keyboard.press("Escape");
      await level("edit");
    }
    if (
      [
        "agent",
        "formula",
        "history",
        "document",
        "simulation",
        "verification",
        "workflow",
        "laboratory",
        "application",
        "timeline",
        "planning",
        "marketplace",
        "devices",
        "architecture",
      ].includes(key)
    )
      await shot("audit-" + key);
    await page.keyboard.press("Escape");
    await level("preview");
    results.returnFocus = await canvas.evaluate(
      (el) => el === document.activeElement,
    );
    await save();
    const bad = Object.values(results).flatMap(
      (s) => s.violations?.map((i) => i.rule) ?? [],
    );
    console.log(
      key,
      "rules",
      new Set(bad).size,
      "controls",
      results.overview.controls,
      results.preview.controls,
      results.edit.controls,
    );
  }
  const entries = Object.entries(audit.states);
  const complaints = entries.flatMap(([key, states]) =>
    Object.entries(states).flatMap(([zoom, s]) => {
      const problems = s.violations?.map((v) => v.rule) ?? [];
      if (s.clipped?.length) problems.push("clipped");
      if (s.palette?.some((p) => p.ratio < 4.5)) problems.push("contrast");
      if (s.overflow?.length) problems.push("overflow");
      if (zoom === "full" && !s.tab) problems.push("Tab");
      if (
        zoom === "edit" &&
        (!s.focus || (s.focus === "body" && s.controls > 0 && key !== "record"))
      )
        problems.push("focus");
      if (zoom === "preview" && s.buttons > 0) problems.push("preview buttons");
      if (zoom === "overview" && s.controls > 0)
        problems.push("overview controls");
      if (zoom === "returnFocus" && !s) problems.push("Escape");
      return problems.map((p) => key + "/" + zoom + "/" + p);
    }),
  );
  assert.deepEqual(complaints, []);
  mark(
    entries.length +
      " tool types · palette, zoom, Enter and Escape, local WCAG tags, no preview buttons, control overflow and focus",
  );
}
