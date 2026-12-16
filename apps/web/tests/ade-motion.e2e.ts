import { expect, test, type Page } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import { artifactPath } from "./artifacts";
import { openPersonalProject } from "./personal-project";

const size = { width: 1280, height: 720 };
// A tracing screencast otherwise starts first at 800 px and pads the result.
const capture = process.env.WA_ADE_CAPTURE === "1";
test.use({
  viewport: size,
  reducedMotion: "no-preference",
  ...(capture
    ? { trace: { mode: "retain-on-failure" as const, screenshots: false } }
    : {}),
});
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
async function openSample(page: Page, react: boolean) {
  await page.goto("/");
  await openPersonalProject(page);
  await button(page, "템플릿…").click();
  await button(
    page,
    (react ? "React · 반지름과 넓이" : "오브젝트 연결") + "로 시작",
  ).click();
  const slider = page.getByRole("slider", {
    name: react ? "반지름" : "주파수",
    exact: true,
  });
  await expect(slider).toBeEnabled();
  const disc = page
    .frameLocator("iframe:not(.html-object-auto-preview)")
    .frameLocator("#renderer")
    .getByRole("slider", { name: "원의 반지름" });
  const metric = page.locator(".signal-metric");
  if (react) {
    await expect(disc).toHaveAttribute("aria-valuenow", "52");
    await button(page, "권한 검토").click();
    const panel = page.getByRole("region", { name: "권한 검토" });
    await panel.getByRole("button", { name: /value → radius/ }).click();
    await panel.getByRole("button", { name: /area → value/ }).click();
    await page.keyboard.press("Escape");
    await expect(disc).toHaveAttribute("aria-valuenow", "68");
  }
  await expect(metric).toHaveAttribute("data-status", "connected");
  const area = (r: number) =>
    expect(metric.getByLabel("현재 값")).toHaveText(
      Math.round(Math.PI * r * r).toLocaleString("ko-KR"),
    );
  if (react) await area(68);
  await page.evaluate(() => document.fonts.ready.then(() => {}));
  return { slider, metric, disc, area };
}

async function setMotion(page: Page, reduced: boolean) {
  await button(page, "보기").click();
  const settings = page.locator(".view-preferences:visible");
  if (!(await settings.evaluate((el) => (el as HTMLDetailsElement).open)))
    await settings.locator("summary").click();
  const toggle = button(page, "동작 줄이기");
  if ((await toggle.getAttribute("aria-pressed")) !== String(reduced))
    await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", String(reduced));
  await page.keyboard.press("Escape");
  await expect(settings).toBeHidden();
}

test("열린 React의 원과 메트릭은 앱과 OS의 동작 줄이기를 바로 반영한다", async ({
  page,
}) => {
  const { slider, disc, area } = await openSample(page, true);
  const sample = await disc.evaluateHandle((el) => {
    const group = el.querySelector("g")!;
    const observations: number[] = [];
    const observer = new MutationObserver(() => {
      requestAnimationFrame(() =>
        observations.push(group.getAnimations().length),
      );
    });
    observer.observe(group.querySelector("circle")!, {
      attributes: true,
      attributeFilter: ["r"],
    });
    return { observations, observer };
  });
  const rows = [];
  for (const [local, system, x] of [
    [true, false, 0.24],
    [true, true, 0.9],
    [false, true, 0.42],
    [false, false, 0.8],
  ] as const) {
    await page.emulateMedia({
      reducedMotion: system ? "reduce" : "no-preference",
    });
    await setMotion(page, local);
    const box = (await slider.boundingBox())!;
    await sample.evaluate((o) => (o.observations.length = 0));
    await page.mouse.click(box.x + box.width * x, box.y + box.height / 2);
    const value = Number(await slider.inputValue());
    await expect(disc).toHaveAttribute("aria-valuenow", String(value));
    await area(value);
    await expect
      .poll(() => sample.evaluate((o) => o.observations.length))
      .toBeGreaterThan(0);
    const active = await sample.evaluate((o) => Math.max(...o.observations));
    rows.push({ local, system, value, active });
    expect.soft(active).toBe(local || system ? 0 : 1);
  }
  await writeFile(artifactPath("motion-preference.json"), JSON.stringify(rows));
  await sample.evaluate((o) => o.observer.disconnect());
  await sample.dispose();
});

for (const react of [false, true]) {
  const label = react ? "반지름 → 원 → 넓이" : "주파수 → 함수 → 파형";
  test(
    label + " · 도구 숨김 중 연속 입력과 취소·저장·복구",
    async ({ page }) => {
      const { slider, metric, disc, area } = await openSample(page, react);
      const line = metric.locator(".signal-plot path").last();
      if (!react) await expect(line).toBeVisible();
      await button(page, "보기").click();
      await button(page, "도구 숨기기").click();
      await expect(button(page, "도구 표시")).toBeVisible();
      const b = (await slider.boundingBox())!;
      const y = b.y + b.height / 2;
      const state = await slider.evaluate((el: HTMLInputElement) => ({
        value: el.valueAsNumber,
        min: Number(el.min),
        max: Number(el.max),
      }));
      const x = (frac: number) => b.x + 8 + (b.width - 16) * frac;
      const initial = x((state.value - state.min) / (state.max - state.min));
      const start = react ? null : await line.getAttribute("d");
      const seen = await metric.evaluateHandle((el) => {
        const history = new Set<string>();
        const observer = new MutationObserver(() => {
          const output = el.querySelector('[aria-label="현재 값"]');
          const value =
            output?.textContent ??
            el
              .querySelector(".signal-plot path:last-of-type")
              ?.getAttribute("d");
          if (value) history.add(value);
        });
        observer.observe(el, {
          attributes: true,
          childList: true,
          characterData: true,
          subtree: true,
        });
        return { observer, history };
      });

      const file = react ? "radius" : "wave";
      if (capture)
        await page.screencast.start({
          path: artifactPath(file + ".webm"),
          size,
          fps: 60,
          quality: 95,
        });
      const samples: number[] = [];
      try {
        await page.mouse.move(initial, y);
        if (capture) await page.waitForTimeout(550);
        await page.mouse.down();
        const through = async (frac: number, steps: number) => {
          await page.mouse.move(x(frac), y, { steps });
          const value = Number(await slider.inputValue());
          samples.push(value);
          if (react) {
            await expect(disc).toHaveAttribute("aria-valuenow", String(value));
            await area(value);
          } else await expect(line).not.toHaveAttribute("d", start!);
          await expect(metric).toHaveAttribute("data-status", "connected");
        };
        await through(0.92, react ? 50 : 80);
        await through(0.11, 100);
        await through(0.75, 80);
        await page.mouse.up();
        if (capture) await page.waitForTimeout(600);
      } finally {
        if (capture) await page.screencast.stop();
      }
      const changes = await seen.evaluate(({ observer, history }) => {
        observer.disconnect();
        return history.size;
      });
      await seen.dispose();
      await writeFile(
        artifactPath(file + "-changes.json"),
        JSON.stringify({ samples, changes }),
      );
      expect(changes).toBeGreaterThan(12);
      expect(new Set(samples).size).toBe(3);
      await button(page, "도구 표시").click();
      await button(page, "실행 취소").click();
      await expect(slider).toHaveValue(String(state.value));
      if (react) await area(state.value);
      else await expect(line).toHaveAttribute("d", start!);
      const after = (await slider.boundingBox())!;
      await page.mouse.move(
        after.x + after.width * 0.45,
        after.y + after.height / 2,
      );
      await page.mouse.down();
      await page.mouse.move(
        after.x + after.width * 0.8,
        after.y + after.height / 2,
        { steps: 10 },
      );
      await expect(slider).not.toHaveValue(String(state.value));
      await page.keyboard.press("Escape");
      await page.mouse.up();
      await expect(slider).toHaveValue(String(state.value));
      if (react) await area(state.value);
      else await expect(line).toHaveAttribute("d", start!);
    },
  );
}

async function changeRoute(page: Page, name: RegExp) {
  const surface = page.locator(".html-object-surface");
  await surface.click({ position: { x: 42, y: 56 } });
  await button(page, "데이터 연결").click();
  const menu = page.locator(".ade-wire-menu:popover-open");
  await menu.getByRole("button", { name }).click();
  if (await menu.isVisible()) await page.keyboard.press("Escape");
}

async function allowResize(page: Page) {
  await changeRoute(page, /set → resize · 변경 요청 허용/);
  await page
    .locator(".html-object-surface")
    .dblclick({ position: { x: 42, y: 56 } });
}

test("원에서 끌던 중 Escape · 포인터를 놓아도 이전 값과 넓이를 유지한다", async ({
  page,
}) => {
  const { slider, disc, area } = await openSample(page, true);
  await allowResize(page);
  const b = (await disc.boundingBox())!;
  const unit = Math.min(b.width / 320, b.height / 236);
  const point = (radius: number) =>
    page.mouse.move(b.x + b.width / 2 + radius * unit, b.y + b.height / 2);
  await point(68);
  await page.mouse.down();
  await point(30);
  const display = disc.locator("g[data-radius]");
  await expect(display).toHaveAttribute("data-radius", "30");
  await expect(slider).toHaveValue("68");
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(display).toHaveAttribute("data-radius", "68");
  await expect(slider).toHaveValue("68");
  await area(68);
  await point(68);
  await page.mouse.down();
  await point(81);
  await page.mouse.up();
  await expect(slider).toHaveValue("81");
  await area(81);
  await button(page, "실행 취소").click();
  await area(68);
});

test("원의 키보드 슬라이더 · Home과 End로 범위의 양 끝을 선택한다", async ({
  page,
}) => {
  const { slider, disc, area } = await openSample(page, true);
  await allowResize(page);
  for (const [key, value] of [
    ["Home", 10],
    ["End", 100],
    ["Shift+ArrowLeft", 90],
  ] as const) {
    await disc.press(key);
    await expect(slider).toHaveValue(String(value));
    await expect(disc).toHaveAttribute("aria-valuenow", String(value));
    await area(value);
  }
});

test("연결한 입력이 원의 범위를 벗어나면 지난 넓이를 지우고 유효한 값에서 복귀한다", async ({
  page,
}) => {
  const { slider, metric, disc, area } = await openSample(page, true);
  await page.locator(".signal-parameter .signal-title > span").dblclick();
  await button(page, "범위와 단위").click();
  const form = page.locator(".signal-settings");
  await form.getByRole("spinbutton", { name: "최댓값" }).fill("120");
  await button(page, "적용").click();
  await slider.press("End");
  await expect(slider).toHaveValue("120");
  await expect(disc.getByRole("alert")).toContainText("범위");
  await expect(metric).not.toHaveAttribute("data-status", "connected");
  await expect(metric.getByLabel("현재 값")).toHaveCount(0);
  await slider.press("Home");
  await expect(slider).toHaveValue("10");
  await expect(disc.getByRole("alert")).toHaveCount(0);
  await area(10);
});

test("반지름 입력을 철회하면 독립 프리뷰의 값이 실제 넓이로 전송되지 않는다", async ({
  page,
}) => {
  const { slider, metric, disc, area } = await openSample(page, true);
  await changeRoute(page, /value → radius · 허용 취소/);
  await expect(disc).toHaveAttribute("aria-valuenow", "52");
  await expect(metric).not.toHaveAttribute("data-status", "connected");
  await expect(metric.getByLabel("현재 값")).toHaveCount(0);
  await slider.press("ArrowRight");
  await expect(slider).toHaveValue("69");
  await expect(disc).toHaveAttribute("aria-valuenow", "52");
  await expect(metric.getByLabel("현재 값")).toHaveCount(0);
  await changeRoute(page, /value → radius · 데이터 전달 허용/);
  await area(69);
  await expect(disc).toHaveAttribute("aria-valuenow", "69");
});

test("출력부터 허용하고 닫아도 메트릭에서 남은 입력을 검토할 수 있다", async ({
  page,
}) => {
  await page.goto("/");
  await openPersonalProject(page);
  await button(page, "템플릿…").click();
  await button(page, "React · 반지름과 넓이로 시작").click();
  const metric = page.locator(".signal-metric");
  const review = button(page, "권한 검토");
  const panel = page.getByRole("region", { name: "권한 검토" });
  const first = panel.getByRole("button", { name: /value → radius/ });
  const second = panel.getByRole("button", { name: /area → value/ });
  await review.click();
  await second.click();
  await expect(second).toHaveAttribute("aria-pressed", "true");
  await expect(first).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(metric.getByLabel("현재 값")).toHaveCount(0);
  await expect(review).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(first).toHaveAttribute("aria-pressed", "false");
  await expect(second).toHaveAttribute("aria-pressed", "true");
  await first.click();
  await page.keyboard.press("Escape");
  await expect(review).toHaveCount(0);
  await expect(metric.getByLabel("현재 값")).toHaveText("14,527");
});

test.describe("좁은 화면에서 원을 직접 조작", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    deviceScaleFactor: 2,
    reducedMotion: "reduce",
  });
  test("터치 미리보기와 취소, 손을 뗀 뒤 한 번만 반영", async ({
    page,
    context,
  }) => {
    const { slider, disc, area } = await openSample(page, true);
    await allowResize(page);
    const touch = await context.newCDPSession(page);
    const b = (await disc.boundingBox())!;
    const unit = Math.min(b.width / 320, b.height / 236);
    const move = (
      type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel",
      r?: number,
    ) =>
      touch.send("Input.dispatchTouchEvent", {
        type,
        touchPoints:
          r === undefined
            ? []
            : [{ x: b.x + b.width / 2 + unit * r, y: b.y + b.height / 2 }],
      });
    const fill = disc.locator("g[data-radius]");
    const radius = async () => Number(await fill.getAttribute("data-radius"));
    try {
      await move("touchStart", 68);
      await move("touchMove", 31);
      await expect.poll(radius).toBeLessThan(34);
      await expect(slider).toHaveValue("68");
      await area(68);
      await page.screenshot({ path: artifactPath("disc-touch-preview.png") });
      await expect(disc).toHaveAttribute(
        "aria-valuenow",
        String(await radius()),
      );
      await move("touchCancel");
      await expect.poll(radius).toBe(68);
      await expect(slider).toHaveValue("68");
      await area(68);
      await move("touchStart", 68);
      await move("touchMove", 41);
      await move("touchMove", 87);
      await expect.poll(radius).toBeGreaterThan(84);
      const target = await radius();
      await move("touchEnd");
      await expect(slider).toHaveValue(String(target));
      await area(target);
      await page.screenshot({ path: artifactPath("disc-touch-saved.png") });
      await button(page, "실행 취소").tap();
      await expect(slider).toHaveValue("68");
      await area(68);
    } finally {
      await touch.detach();
    }
  });
});
