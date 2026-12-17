import { expect, test, type Page } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import { artifactPath } from "./artifacts";
import { openPersonalProject } from "./personal-project";

test.use({ hasTouch: true });
const surface = (page: Page) => page.getByTestId("canvas-surface");
const btn = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
async function template(page: Page, name: string) {
  await page.goto("/");
  await openPersonalProject(page);
  await btn(page, "템플릿…").click();
  await btn(page, name + "로 시작").click();
  await expect(surface(page)).toBeVisible();
  await expect(page.locator(".signal-control input")).toBeVisible();
}
async function snapshot(page: Page) {
  return surface(page).evaluate((el) => {
    const objects = Array.from(
      el.querySelectorAll<HTMLElement>(".canvas-object[data-object-id]"),
    );
    const report = objects.map((o) => {
      const { x, y, width, height, right, bottom } = o.getBoundingClientRect();
      const content = o.querySelector<HTMLElement>(
        ".signal-parameter,.signal-function,.signal-metric",
      );
      const samples = [
        [x + 10, y + 10],
        [x + 10, bottom - 10],
        [right - 10, y + 10],
        [right - 10, bottom - 10],
        [x + width / 2, y + height / 2],
      ];
      return {
        title: o.ariaLabel,
        x,
        y,
        width,
        height,
        overflow: content
          ? Math.max(
              content.scrollHeight - content.clientHeight,
              content.scrollWidth - content.clientWidth,
            )
          : 0,
        onScreen: samples.every(([px, py]) =>
          o.contains(document.elementFromPoint(px, py)),
        ),
      };
    });
    const wires = [
      ...el.querySelectorAll<SVGPathElement>(
        "[data-channel] > path:first-child",
      ),
    ].map((p) => {
      const length = p.getTotalLength(),
        m = p.getScreenCTM()!;
      const points = [0, 0.25, 0.5, 0.75, 1].map((t) => {
        const { x, y } = p.getPointAtLength(length * t).matrixTransform(m);
        return { x, y };
      });
      const inside = points
        .slice(1, -1)
        .some(({ x, y }) =>
          report.some(
            (o) =>
              x > o.x + 1 &&
              x < o.x + o.width - 1 &&
              y > o.y + 1 &&
              y < o.y + o.height - 1,
          ),
        );
      return { points, inside };
    });
    return { cards: report, wires };
  });
}

for (const [width, height] of [
  [360, 740],
  [390, 844],
  [768, 1024],
  [1024, 768],
  [1440, 900],
]) {
  for (const kind of ["signals", "react"]) {
    test(`처음 여는 ${kind} ${width}×${height} · 세 오브젝트와 실제 배선, 화면 복귀`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      const react = kind === "react";
      await template(page, react ? "React · 반지름과 넓이" : "오브젝트 연결");
      const slug = kind + "-" + width;
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      if (react) {
        const disc = page
          .frameLocator("iframe:not(.html-object-auto-preview)")
          .frameLocator("#renderer")
          .getByRole("slider", { name: "원의 반지름" });
        await expect(disc).toHaveAttribute("aria-valuenow", "52");
      } else
        await expect(page.locator(".signal-function .katex")).toBeVisible();
      const header = page.locator(".editor-header");
      const title = header.locator(".canvas-title > span");
      await expect(title).toContainText(react ? "React" : "오브젝트");
      await expect(header.locator(".presentation-trigger")).toBeHidden();
      expect(
        await title.evaluate((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return (
            range.getBoundingClientRect().left >=
              el.getBoundingClientRect().left - 1 && el.clientWidth >= 62
          );
        }),
      ).toBe(true);
      const start = await snapshot(page);
      await page.screenshot({ path: artifactPath(slug + ".png") });
      await writeFile(
        artifactPath(slug + ".json"),
        JSON.stringify(start, null, 2),
      );
      await expect(page.locator(".signal-metric")).toHaveAttribute(
        "data-status",
        react ? "denied" : "connected",
      );
      expect(start.cards).toHaveLength(3);
      expect(start.cards.filter((o) => !o.onScreen || o.overflow > 1)).toEqual(
        [],
      );
      expect(start.wires).toHaveLength(react ? 3 : 2);
      expect(start.wires.filter((o) => o.inside)).toEqual([]);
      if (width < 700) {
        await expect(btn(page, "팀에 공유")).toHaveCount(0);
        await btn(page, "문서 메뉴").tap();
        await expect(btn(page, "팀에 공유")).toBeInViewport();
        await page.keyboard.press("Escape");
      } else await expect(btn(page, "팀에 공유")).toBeVisible();
      const slider = page.getByRole("slider", {
        name: react ? "반지름" : "주파수",
        exact: true,
      });
      const before = await slider.inputValue();
      const b = (await slider.boundingBox())!;
      await page.touchscreen.tap(b.x + b.width * 0.85, b.y + b.height / 2);
      await expect(slider).not.toHaveValue(before);
      await btn(page, "실행 취소").click();
      await expect(slider).toHaveValue(before);
      await btn(page, "보기").click();
      await btn(page, "도구 숨기기").click();
      const restore = btn(page, "도구 표시");
      await expect(restore).toBeVisible();
      await expect(surface(page)).toBeFocused();
      await expect(
        page.getByRole("toolbar", { name: "캔버스 도구" }),
      ).toBeHidden();
      await expect(slider).toBeEnabled();
      expect(await surface(page).boundingBox()).toEqual({
        x: 0,
        y: 0,
        width,
        height,
      });
      if (width === 390)
        await page.screenshot({ path: artifactPath(slug + "-only.png") });
      await restore.tap();
      await expect(surface(page)).toBeFocused();
      await expect.poll(() => snapshot(page)).toEqual(start);
      if (react && (width === 390 || width === 1440)) {
        const trigger = btn(page, "권한 검토");
        const panel = page.getByRole("region", { name: "권한 검토" });
        const metric = page.locator(".signal-metric");
        const disc = page
          .frameLocator("iframe:not(.html-object-auto-preview)")
          .frameLocator("#renderer")
          .getByRole("slider", { name: "원의 반지름" });
        const upstream = panel.getByRole("button", { name: /value → radius/ });
        const downstream = panel.getByRole("button", { name: /area → value/ });
        if (width === 390) await trigger.tap();
        else {
          await trigger.focus();
          await page.keyboard.press("Enter");
        }
        await expect(panel).toBeVisible();
        await expect(panel.locator("[data-menu-autofocus]")).toBeFocused();
        await expect(panel.getByRole("button", { name: /허용/ })).toHaveCount(
          2,
        );
        await expect(panel.getByText(/resize|변경/)).toHaveCount(0);
        await page.keyboard.press("Escape");
        await expect(trigger).toBeFocused();
        await expect(disc).toHaveAttribute("aria-valuenow", "52");
        await trigger.tap();
        await expect(upstream).toHaveAttribute("aria-pressed", "false");
        await page.screenshot({ path: artifactPath(slug + "-review.png") });
        await upstream.tap();
        await expect(disc).toHaveAttribute("aria-valuenow", "68");
        await expect(metric).toHaveAttribute("data-status", "denied");
        await expect(downstream).toHaveAttribute("aria-pressed", "false");
        await downstream.tap();
        await expect(metric).toHaveAttribute("data-status", "connected");
        await expect(downstream).toHaveAttribute("aria-pressed", "true");
        await downstream.tap();
        await expect(metric).toHaveAttribute("data-status", "denied");
        await expect(metric.getByLabel("현재 값")).toHaveCount(0);
        await downstream.tap();
        await expect(metric).toHaveAttribute("data-status", "connected");
        if (width === 390) await btn(page, "검토 닫기").tap();
        else await page.keyboard.press("Escape");
        await expect(panel).toHaveCount(0);
        await expect(trigger).toHaveCount(0);
        await expect(surface(page)).toBeFocused();
        await expect
          .poll(async () =>
            Number(
              (await metric.getByLabel("현재 값").textContent())?.replaceAll(
                ",",
                "",
              ),
            ),
          )
          .toBe(Math.round(Math.PI * 68 * 68));
        await page.screenshot({ path: artifactPath(slug + "-granted.png") });
      }
      if (width === 390 && !react) {
        const p = start.wires[0].points;
        await page.touchscreen.tap(p[2].x, p[2].y);
        for (const [index, label] of [
          [0, "출력 옮기기"],
          [4, "입력 옮기기"],
        ] as const) {
          await expect(btn(page, label)).toBeVisible();
          await btn(page, label).tap({ trial: true, timeout: 2500 });
          const handle = (await btn(page, label).boundingBox())!;
          expect(handle.x + handle.width / 2).toBeCloseTo(p[index].x, 0);
          expect(handle.y + handle.height / 2).toBeCloseTo(p[index].y, 0);
        }
        await page.mouse.move(2, 2);
        await page.screenshot({ path: artifactPath(slug + "-wire.png") });
        await surface(page).press("Escape");
        await page.setViewportSize({ width: 1250, height: 900 });
        await page.setViewportSize({ width, height });
        await expect.poll(() => snapshot(page)).toEqual(start);
      }
    });
  }
}

test("저장한 사이드바 너비와 검색 중 입력, 좁은 화면에서 가린 대상 찾기", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await template(page, "오브젝트 연결");
  const search = page.getByLabel("캔버스 검색", { exact: true });
  const panel = page.locator(".canvas-navigator-panel");
  const split = page.getByRole("separator", { name: "사이드바 너비" });
  const nav = page.getByRole("navigation", { name: "작업 탐색" });
  const find = nav.getByRole("button", { name: "검색", exact: true });
  const layers = nav.getByRole("button", { name: "하이어라키", exact: true });
  await find.click();
  await search.fill("주파수");
  await search.press("ControlOrMeta+Backslash");
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("주파수");
  await expect(btn(page, "도구 표시")).toHaveCount(0);
  await layers.click();
  await split.press("ArrowRight");
  for (let i = 0; i < 7; i++) await split.press("ArrowRight");
  await expect(split).toHaveAttribute("aria-valuenow", "420");
  await expect(panel).toHaveCSS("width", "420px");
  await page.screenshot({ path: artifactPath("sidebar-wide.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(panel).toBeHidden();
  await btn(page, "문서함으로").click();
  await btn(page, "템플릿…").click();
  await btn(page, "React · 반지름과 넓이로 시작").click();
  await expect(page.locator(".signal-metric")).toBeVisible();
  await expect(panel).toBeHidden();
  await expect
    .poll(async () => (await snapshot(page)).cards.filter((o) => !o.onScreen))
    .toHaveLength(0);
  await find.tap();
  await search.fill("반지름");
  const target = panel.locator(".navigator-object").first();
  await expect(target).toHaveText("반지름");
  await target.tap();
  await expect(panel).toBeHidden();
  await expect(
    page.locator(".canvas-object.selected[data-ade=parameter]"),
  ).toBeVisible();
  await expect(surface(page)).toBeFocused();
  await layers.tap();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(layers).toBeFocused();
  await find.tap();
  await search.fill("넓이");
  await search.press("ArrowDown");
  await expect(target).toBeFocused();
  await expect(target).toHaveText("넓이");
  await target.press("Enter");
  await expect(
    page.locator(".canvas-object.selected[data-ade=metric]"),
  ).toBeInViewport({ ratio: 0.99 });
  await expect(surface(page)).toBeFocused();
  await find.tap();
  await search.fill("→");
  await search.press("Enter");
  await expect(panel).toBeHidden();
  const a = btn(page, "출력 옮기기"),
    b = btn(page, "입력 옮기기");
  await expect(a).toBeInViewport({ ratio: 0.95, timeout: 3000 });
  await expect(b).toBeInViewport({ ratio: 0.95, timeout: 3000 });
  const [start, end, canvas] = await Promise.all([
    a.boundingBox(),
    b.boundingBox(),
    surface(page).boundingBox(),
  ]);
  const centre = (start!.x + end!.x + (start!.width + end!.width) / 2) / 2;
  await page.screenshot({
    path: artifactPath("sidebar-link.png"),
    animations: "disabled",
  });
  expect(Math.abs(centre - canvas!.x - canvas!.width / 2)).toBeLessThan(25);
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(
    page.locator(".canvas-object.selected[data-ade=metric]"),
  ).toBeInViewport({ ratio: 0.99, timeout: 3000 });
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(layers).toHaveAttribute("aria-expanded", "true");
  await expect(panel).toHaveCSS("width", "420px");
  await split.press("Home");
  await expect(panel).toHaveCSS("width", "200px");
  await split.press("End");
  await expect(panel).toHaveCSS("width", "420px");
  await page.setViewportSize({ width: 720, height: 900 });
  await expect(split).toHaveAttribute("aria-valuemax", "360");
  await expect(panel).toHaveCSS("width", "360px");
  await btn(page, "문서함으로").click();
  await btn(page, "템플릿…").click();
  await btn(page, "오브젝트 연결로 시작").click();
  await expect(page.locator(".signal-function .katex")).toBeVisible();
  await expect(panel).toHaveCSS("width", "360px");
  const narrow = await snapshot(page);
  await page.screenshot({ path: artifactPath("sidebar-limited.png") });
  expect(narrow.cards.filter((o) => !o.onScreen || o.overflow > 1)).toEqual([]);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(panel).toHaveCSS("width", "420px");
  const restored = await snapshot(page);
  await surface(page).press("ControlOrMeta+Backslash");
  await expect(panel).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCSS("width", "420px");
  await expect.poll(() => snapshot(page)).toEqual(restored);
});

for (const width of [390, 1280]) {
  test(`개인 작업의 템플릿을 키보드로 열고 다시 접기 · ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "프로젝트", exact: true }),
    ).toBeVisible();
    await page.screenshot({ path: artifactPath("projects-" + width + ".png") });
    await openPersonalProject(page);
    await expect(btn(page, "프로젝트 폴더")).toHaveCount(0);
    const trigger = btn(page, "템플릿…");
    const options = page.locator(".personal-create-grid");
    await expect(options).toBeHidden();
    await expect(trigger).toBeInViewport();
    await trigger.press("Enter");
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    await expect(options).toBeVisible();
    await page.keyboard.press("Tab");
    const workspaces = page.locator("#personal-templates .role-choice");
    await expect(workspaces).toHaveCount(6);
    for (const option of await workspaces.all()) {
      await expect(option).toBeFocused();
      await expect(option).toBeInViewport({ ratio: 0.97 });
      await page.keyboard.press("Tab");
    }
    const first = btn(page, "오브젝트 연결로 시작");
    await expect(first).toBeFocused();
    await expect(first).toBeInViewport({ ratio: 0.98 });
    await expect(
      options.locator(
        ".template-illustration :is(iframe,canvas,button,input,strong)",
      ),
    ).toHaveCount(0);
    await expect(options.locator(".template-illustration")).toHaveCount(4);
    const knob = first.locator(".template-handle");
    const horizontalShift = () =>
      knob.evaluate(
        (el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).m41,
      );
    await expect.poll(horizontalShift, { timeout: 2400 }).toBe(19);
    await page.screenshot({
      path: artifactPath("templates-" + width + ".png"),
    });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect.poll(horizontalShift).toBe(0);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await expect.poll(horizontalShift).toBe(19);
    await page.keyboard.press("Tab");
    const circle = options.locator(".template-radius");
    await expect
      .poll(
        () =>
          circle.evaluate(
            (el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).a,
          ),
        { timeout: 2400 },
      )
      .toBeCloseTo(1.38, 2);
    await page.keyboard.press("Tab");
    const game = btn(page, "달빛 정원 · 게임 개발로 시작");
    await expect(game).toBeFocused();
    await expect
      .poll(
        () =>
          game
            .locator(".template-sprout")
            .evaluate(
              (el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).m42,
            ),
        { timeout: 2400 },
      )
      .toBe(-5);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(game.locator(".template-sprout")).toHaveCSS(
      "transform",
      "none",
    );
    const cards = options.locator(".personal-template-tile");
    for (const it of await cards.all()) {
      await it.scrollIntoViewIfNeeded();
      await it.tap({ trial: true, timeout: 2300 });
    }
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await trigger.tap();
    await expect(options).toBeHidden();
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
  });
}
