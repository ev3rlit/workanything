import { test, expect, type Page } from "@playwright/test";
import { openPersonalProject } from "./personal-project";
import { attemptArtifact } from "./artifacts";
import { roles, type RoleId } from "../src/templates/catalog";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const gallery = (page: Page) => page.locator("#personal-templates");
const title = (id: RoleId) =>
  roles.flatMap(({ items }) => [...items]).find((item) => item.id === id)!
    .title;
const choose = (page: Page, id: RoleId) =>
  button(page, title(id) + " 캔버스 만들기");
const surface = (page: Page) =>
  page.getByTestId("canvas-surface").filter({ visible: true });
const shot = async (page: Page, name: string) => {
  await page.mouse.move(2, 2);
  await page.screenshot({ path: attemptArtifact("role-" + name + ".png") });
};
async function home(page: Page) {
  await page.goto("/");
  await openPersonalProject(page);
  await button(page, "템플릿…").click();
}
async function start(page: Page, id: RoleId) {
  await home(page);
  await choose(page, id).click();
  await expect(surface(page)).toBeVisible();
}
for (const [width, height] of [
  [1440, 900],
  [768, 1024],
  [375, 812],
]) {
  test("직군별 캔버스 시작 화면 · " + width, async ({ page }) => {
    test.setTimeout(150000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setViewportSize({ width, height });
    await home(page);
    await expect(gallery(page).locator(".role-choice")).toHaveCount(6);
    await expect(gallery(page).locator("iframe,canvas")).toHaveCount(0);
    await expect
      .poll(() =>
        gallery(page).evaluate((e) =>
          [...e.querySelectorAll("img")].every(
            (i) => i.complete && i.naturalWidth > 0,
          ),
        ),
      )
      .toBe(true);
    await shot(page, "gallery-" + width);
    for (const role of roles) {
      for (const { id } of role.items) {
        const slot = choose(page, id);
        await expect(slot).toBeEnabled();
        await slot.click();
        await expect(surface(page)).toBeVisible();
        await expect(page.locator(".canvas-title:visible")).toHaveText(
          title(id),
        );
        const current = surface(page);
        if (id === "game-playtest" || id === "plan-balance") {
          await expect(
            current.locator(".garden-still :is(canvas,img)"),
          ).toBeVisible();
        } else if (id === "game-lighting") {
          await expect(
            current.locator("canvas[data-harbor][data-live]"),
          ).toHaveCount(2);
          await expect(current.locator("canvas[data-solstice]")).toHaveCount(0);
          await expect(current.locator("g[data-channel]")).toHaveCount(10);
        } else if (id === "plan-release") {
          await expect(
            current.locator(".signal-metric[data-status=connected]"),
          ).toHaveCount(2);
          await expect(current.locator(".product-gantt button")).toHaveCount(6);
        } else {
          const frame = current.frameLocator("iframe").first();
          await expect(
            frame.getByRole("heading", { name: "잔향", exact: true }),
          ).toBeVisible();
          await expect(current.locator(".ui-design-measuring")).toHaveCount(0);
        }
        await expect(page.locator(".editor-header .save-status")).toHaveClass(
          /status-personal/,
        );
        await expect(
          current.locator(".ade-error,.ui-design-error"),
        ).toHaveCount(0);
        const nodes = current.locator(".canvas-object");
        const visibleCards = await nodes.evaluateAll((elements) =>
          elements.map((e) => e.getBoundingClientRect().toJSON()),
        );
        for (const [i, a] of visibleCards.entries()) {
          for (const b of visibleCards.slice(i + 1)) {
            expect(
              Math.max(
                a.left - b.right,
                b.left - a.right,
                a.top - b.bottom,
                b.top - a.bottom,
              ),
            ).toBeGreaterThan(0);
          }
          if (width >= 768 || !id.startsWith("ui-"))
            await expect(nodes.nth(i)).toBeInViewport({ ratio: 0.99 });
        }
        await shot(page, id + "-" + width);
        await button(page, "문서함으로").first().click();
        await button(page, "템플릿…").click();
      }
    }
    expect(errors).toEqual([]);
  });
}

test("게임 실행과 프레임 측정은 별개 오브젝트에 남는다", async ({ page }) => {
  await start(page, "game-playtest");
  const game = surface(page).locator('[data-ade="game"]');
  await expect(game.locator(".garden-still canvas")).toBeVisible();
  await expect(surface(page).locator("g[data-channel]")).toHaveCount(4);
  const slider = page.getByRole("slider", { name: "이동 속도" });
  await slider.press("End");
  await expect(slider).toHaveValue("6");
  await game.click();
  await button(page, "빌드 · 플레이").click();
  await expect(game.locator(".garden-console")).toHaveAttribute(
    "data-connected",
    "true",
    { timeout: 35000 },
  );
  await expect(game.locator(".garden-console")).toHaveAttribute(
    "data-engine",
    "three",
  );
  const area = game.getByRole("application");
  await area.focus();
  await page.keyboard.down("ArrowRight");
  try {
    await expect
      .poll(async () => Number(await area.getAttribute("data-x")))
      .toBeGreaterThan(0.25);
  } finally {
    await page.keyboard.up("ArrowRight");
  }
  const content = game.locator(".ade[data-tool=game]");
  await expect(
    content.locator(
      "button,input,output,select,meter,[role=toolbar],.ade-profiler",
    ),
  ).toHaveCount(0);
  await expect(content).toHaveText("");
  await expect(
    page.locator(".ade-profiler [data-counter=ms][data-count]"),
  ).toHaveCount(1);
  await expect(page.locator(".garden-editor-summary")).toContainText("실행 중");
  await shot(page, "game-running");
});

// Sample the two composited views, independent of channel attributes or posters.
async function sampleViews(page: Page) {
  return surface(page)
    .locator("canvas[data-harbor][data-live]")
    .evaluateAll((els) =>
      els.map((el) => {
        const canvas = document.createElement("canvas");
        canvas.width = 64;
        canvas.height = 36;
        const ctx = canvas.getContext("2d")!;
        ctx.drawImage(el as HTMLCanvasElement, 0, 0, 64, 36);
        const pixels = ctx.getImageData(0, 0, 64, 36).data;
        let sum = 0,
          signature = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          const l =
            pixels[i] * 0.2126 +
            pixels[i + 1] * 0.7152 +
            pixels[i + 2] * 0.0722;
          sum += l;
          signature = (Math.imul(signature, 31) + Math.round(l)) | 0;
        }
        return { mean: sum / (64 * 36), signature };
      }),
    );
}

test("레벨의 두 조명 입력은 같은 조절기를 따르고 실행 취소로 복귀한다", async ({
  page,
}) => {
  test.setTimeout(95000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await start(page, "game-lighting");
  const slider = page.getByRole("slider", { name: "황혼" });
  const views = surface(page).locator("canvas[data-harbor][data-live]");
  const at = async (value: string) => {
    await expect(slider).toHaveValue(value);
    await expect(views).toHaveCount(2);
    for (const view of await views.all())
      await expect(view).toHaveAttribute("data-dusk", value);
  };
  await at("0.35");
  const first = await sampleViews(page);
  expect(first[0]).not.toEqual(first[1]);
  await slider.press("End");
  await at("1");
  const night = await sampleViews(page);
  await shot(page, "game-dusk");
  await surface(page).press("ControlOrMeta+z");
  await at("0.35");
  await slider.press("Home");
  await at("0");
  const day = await sampleViews(page);
  for (const i of [0, 1])
    expect(day[i].mean).toBeGreaterThan(night[i].mean + 24);
  let before = day;
  for (const name of ["안개", "구름", "바람", "등불"]) {
    const input = page.getByRole("slider", { name });
    await input.press("End");
    await expect(input).toHaveValue("1");
    await expect
      .poll(async () => {
        const after = await sampleViews(page);
        return (
          after.length === 2 &&
          after.every((view, i) => view.signature !== before[i].signature)
        );
      })
      .toBe(true);
    before = await sampleViews(page);
  }
});

test("일정과 비용을 바꾸고 다시 열어도 다른 복사본에 영향을 주지 않는다", async ({
  page,
}) => {
  await start(page, "plan-release");
  const people = page.getByRole("slider", { name: "투입 인원" });
  const buffer = page.getByRole("slider", { name: "예비 일수" });
  const metric = (name: string) =>
    surface(page)
      .getByRole("group", { name, exact: true })
      .getByLabel("현재 값");
  await expect(metric("작업일")).toHaveText("16 일");
  await expect(metric("예상 비용")).toHaveText("8,600,000 원");
  await people.press("Home");
  await expect(metric("작업일")).toHaveText("25 일");
  await buffer.press("Home");
  await expect(metric("작업일")).toHaveText("19 일");
  await expect(metric("예상 비용")).toHaveText("6,680,000 원");
  const ids = () =>
    surface(page)
      .locator(".canvas-object")
      .evaluateAll((items) =>
        items.map((item) => item.getAttribute("data-object-id")).sort(),
      );
  const first = await ids();
  const zoom = page.locator(".zoom-value:visible");
  const opened = await zoom.textContent();
  await button(page, "축소").click();
  await expect(zoom).not.toHaveText(opened!);
  const personal = await zoom.innerText();
  await page.setViewportSize({ width: 1060, height: 820 });
  await expect(zoom).toHaveText(personal);
  await button(page, "문서함으로").first().click();
  await button(page, "템플릿…").click();
  await choose(page, "plan-release").click();
  await expect(page.locator(".canvas-title:visible")).toHaveText(
    "출시 일정과 비용 2",
  );
  await expect(people).toHaveValue("2");
  await expect(metric("작업일")).toHaveText("16 일");
  expect((await ids()).some((id) => first.includes(id))).toBe(false);
  await page.reload();
  await openPersonalProject(page);
  await page
    .locator(".personal-recent-grid .personal-document-name")
    .getByText("출시 일정과 비용", { exact: true })
    .click();
  await expect(people).toHaveValue("1");
  await expect(metric("예상 비용")).toHaveText("6,680,000 원");
  expect(await ids()).toEqual(first);
  await expect(zoom).toHaveText(personal);
});

test("게임과 같은 표로 기준과 세 조건을 실행해 결과를 저장한다", async ({
  page,
}) => {
  await start(page, "plan-balance");
  const simulation = surface(page).locator('[data-ade="simulation"]');
  await expect(simulation.locator(".trial-inputs")).toContainText("1230");
  await simulation.dblclick();
  const panel = simulation.locator(".ade");
  await expect(panel.getByLabel("A hp", { exact: true })).toHaveValue("1230");
  await panel.getByRole("spinbutton", { name: "횟수" }).fill("50");
  await panel.getByRole("button", { name: "기준 + 세 안 병렬 실행" }).click();
  await expect(
    panel.locator(".ade-trial-summary [data-signature]"),
  ).toHaveCount(4, { timeout: 30000 });
  await shot(page, "balance-runs");
  await page.keyboard.press("Escape");
  const chart = simulation.getByRole("img", { name: "실험 승률" });
  const report = surface(page).locator('[data-ade="record"]');
  await expect(chart).toBeVisible();
  await expect(report).toHaveAccessibleName("전투 · 50 × 4");
  const id = await report.getAttribute("data-object-id");
  expect(id).toBeTruthy();
  const results = report.locator(".ade-preview > p");
  const summary = await results.innerText();
  expect(summary.match(/\d+\/50 · \d+\.\d+%/g)).toHaveLength(4);
  await button(page, "모두 보기").click();
  await expect(report).toBeInViewport({ ratio: 0.99 });
  await expect
    .poll(async () => {
      const result = await report.boundingBox();
      const source = await simulation.boundingBox();
      return result && source && result.x > source.x + source.width;
    })
    .toBe(true);
  await shot(page, "balance-record");
  await button(page, "문서함으로").first().click();
  await page.reload();
  await openPersonalProject(page);
  await page
    .locator(".personal-recent-grid .personal-document-name")
    .getByText(title("plan-balance"), { exact: true })
    .click();
  await expect(report).toHaveAttribute("data-object-id", id!);
  await expect(results).toHaveText(summary, { useInnerText: true });
  await expect(chart).toBeVisible();
});

for (const id of ["ui-booking", "ui-responsive"] as const)
  test(
    "실제 시안 테스트에서 회차를 변경하고 확정한다 · " + id,
    async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await start(page, id);
      const artwork = surface(page).locator(".object-ui-design").first();
      const frame = artwork.frameLocator("iframe");
      await frame.getByRole("heading", { name: "잔향", exact: true }).click();
      await button(page, "발표 / 테스트").click();
      const viewer = page.locator(".ui-design-viewer");
      await button(page, "전체 페이지").click();
      await expect(viewer.locator("iframe")).toBeInViewport({ ratio: 0.99 });
      await button(page, "폭 맞춤").click();
      await button(page, "시안 테스트").click();
      const player = viewer.frameLocator("iframe");
      const device = page.getByLabel("시안 테스트 기기", { exact: true });
      const fits = async () => {
        await expect(device.locator("iframe")).toBeInViewport({ ratio: 0.99 });
        await expect(device.locator("iframe")).toHaveJSProperty(
          "clientHeight",
          800,
        );
        await expect
          .poll(() =>
            device.evaluate((el) =>
              Math.max(
                el.scrollWidth - el.clientWidth,
                el.scrollHeight - el.clientHeight,
              ),
            ),
          )
          .toBeLessThanOrEqual(1);
      };
      await fits();
      await expect(
        player.getByRole("button", { name: "20:00 매진" }),
      ).toBeDisabled();
      await player.getByRole("button", { name: "18:00" }).click();
      await expect(
        player.getByRole("heading", { name: /예약 확인/ }),
      ).toContainText("18:00");
      if (id === "ui-booking") {
        await button(page, "뒤로").click();
        await expect(
          player.getByRole("heading", { name: "회차 선택" }),
        ).toBeVisible();
        await player.getByRole("button", { name: "18:00" }).click();
      }
      await player.getByRole("button", { name: "회차 변경" }).click();
      await player.getByRole("button", { name: "15:00" }).click();
      await player.getByRole("button", { name: "예약 확정" }).click();
      await expect(
        player.getByRole("heading", { name: /예약 완료/ }),
      ).toContainText("15:00");
      await expect(
        player.getByRole("button", { name: "다른 회차 보기" }),
      ).toBeInViewport({ ratio: 0.99 });
      await shot(page, id + "-complete");
      await page.setViewportSize({ width: 1024, height: 960 });
      await fits();
      await expect(
        player.getByRole("heading", { name: /예약 완료/ }),
      ).toContainText("15:00");
      await page.setViewportSize({ width: 1024, height: 620 });
      await expect
        .poll(() => device.evaluate((el) => el.scrollHeight - el.clientHeight))
        .toBeGreaterThan(0);
      const again = player.getByRole("button", { name: "다른 회차 보기" });
      await again.scrollIntoViewIfNeeded();
      await expect(again).toBeInViewport({ ratio: 0.99 });
      await again.click();
      await page.setViewportSize({ width: 1440, height: 900 });
      await expect(player.getByRole("button", { name: "15:00" })).toBeVisible();
      if (id === "ui-booking") {
        await button(page, "뒤로").click();
        await expect(
          player.getByRole("heading", { name: /예약 완료/ }),
        ).toContainText("15:00");
        await button(page, "뒤로").click();
        await expect(
          player.getByRole("heading", { name: /예약 확인/ }),
        ).toContainText("15:00");
      }
      await button(page, "테스트 초기화").click();
      await expect(
        player.getByRole("heading", { name: "회차 선택" }),
      ).toBeVisible();
      await expect(
        frame.getByRole("heading", { name: "회차 선택" }),
      ).toBeAttached();
    },
  );

test("처음 연 프로덕션 앱을 오프라인으로 전환한 후에도 새 캔버스와 시안 원본을 편집할 수 있다", async ({
  page,
  context,
}) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors: string[] = [];
  const writes: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => {
    if (r.method() !== "GET" && new URL(r.url()).pathname.startsWith("/api/"))
      writes.push(r.method());
  });
  await page.goto("/");
  await openPersonalProject(page);
  await expect
    .poll(
      () => page.evaluate(() => Boolean(navigator.serviceWorker?.controller)),
      { timeout: 35000 },
    )
    .toBe(true);
  const reopen = async () => {
    const response = await page.reload({ waitUntil: "domcontentloaded" });
    expect(response?.fromServiceWorker()).toBe(true);
    await openPersonalProject(page);
  };
  await context.setOffline(true);
  try {
    await reopen();
    await button(page, "템플릿…").click();
    await choose(page, "game-lighting").click();
    const slider = page.getByRole("slider", { name: "황혼" });
    await slider.press("End");
    await expect(
      surface(page).locator('canvas[data-harbor][data-live][data-dusk="1"]'),
    ).toHaveCount(2);
    for (const view of await sampleViews(page))
      expect(view.mean).toBeGreaterThan(15);
    await button(page, "문서함으로").first().click();
    await button(page, "템플릿…").click();
    await choose(page, "plan-balance").click();
    await expect(surface(page).locator(".trial-inputs")).toContainText("1230");
    await button(page, "문서함으로").first().click();
    await button(page, "템플릿…").click();
    await choose(page, "ui-responsive").click();
    const screens = surface(page).locator(".object-ui-design");
    const heading = (i: number) =>
      screens.nth(i).frameLocator("iframe").locator("h1");
    await expect(heading(1)).toHaveText("잔향");
    await heading(0).click();
    await button(page, "원문 / 연결").click();
    const field = page.getByLabel("UI 시안 원문 JSON");
    const spec = JSON.parse(await field.inputValue());
    spec.elements.title.text = "새벽의 잔향";
    await field.fill(JSON.stringify(spec));
    await button(page, "원문 저장").click();
    for (const i of [0, 1]) await expect(heading(i)).toHaveText("새벽의 잔향");
    await expect(page.locator(".editor-header .save-status")).toHaveClass(
      /status-personal/,
    );
    await reopen();
    await page
      .locator(".personal-recent-grid .personal-document-name")
      .getByText("반응형 화면", { exact: true })
      .click();
    for (const i of [0, 1]) await expect(heading(i)).toHaveText("새벽의 잔향");
    await shot(page, "offline-edit");
    expect(errors).toEqual([]);
    expect(writes).toEqual([]);
  } finally {
    await context.setOffline(false);
  }
});

test("키보드와 동작 줄이기 설정으로도 목록을 둘러보고 취소할 수 있다", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await home(page);
  const trigger = button(page, "템플릿…");
  const tile = choose(page, "game-lighting");
  const dusk = tile.locator(".role-dusk");
  await tile.focus();
  await expect(dusk).toHaveCSS("opacity", "1");
  await tile.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(gallery(page)).toBeHidden();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await trigger.press("Enter");
  await tile.focus();
  await expect(dusk).toHaveCSS("opacity", "0.3");
  await expect(dusk).toHaveCSS("transition-duration", "0s");
  await tile.press("Escape");
  await expect(trigger).toBeFocused();
  for (const [width, height] of [
    [1280, 800],
    [970, 720],
    [820, 700],
    [600, 800],
    [320, 568],
  ]) {
    await page.setViewportSize({ width, height });
    await trigger.press("Enter");
    await expect
      .poll(() => gallery(page).evaluate((e) => e.scrollWidth - e.clientWidth))
      .toBeLessThanOrEqual(1);
    const cut = await gallery(page)
      .locator(".role-choice .personal-template-copy > *")
      .evaluateAll((els) =>
        els
          .filter(
            (e) =>
              e.scrollWidth > e.clientWidth + 1 ||
              e.scrollHeight > e.clientHeight + 1,
          )
          .map((e) => e.textContent),
      );
    expect(cut).toEqual([]);
    await shot(page, "gallery-" + width);
    await tile.press("Escape");
  }
  await expect(page.locator(".personal-recent-grid button")).toHaveCount(1);
});

test("Three.js 조명 · 카메라는 독립적이고 전체 화면 뒤의 보기는 쉬었다가 재개한다", async ({
  page,
}) => {
  test.setTimeout(95000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await start(page, "game-lighting");
  const live = surface(page).locator("canvas[data-harbor][data-live]");
  await expect(live).toHaveCount(2);
  const first = surface(page).locator('[data-ade="solstice"]').first();
  await first.dblclick();
  const canvas = first.locator("canvas");
  await expect(canvas).toBeFocused();
  await expect(canvas).toHaveAttribute("width", "1600");
  const original = await sampleViews(page);
  await page.keyboard.press("4");
  await expect
    .poll(async () => (await sampleViews(page))[0].signature)
    .not.toBe(original[0].signature);
  expect((await sampleViews(page))[1].signature).toEqual(original[1].signature);
  await page.keyboard.press("r");
  await expect
    .poll(async () => (await sampleViews(page))[0].signature)
    .toBe(original[0].signature);
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.42, box.y + box.height * 0.56);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.56, box.y + box.height * 0.59, {
    steps: 3,
  });
  await page.mouse.up();
  await expect
    .poll(async () => (await sampleViews(page))[0].signature)
    .not.toBe(original[0].signature);
  await page.keyboard.press("Escape");
  await first.click();
  await button(page, "전체 화면").first().click();
  await expect(
    page.locator('[data-tool="solstice"][data-zoom="full"]'),
  ).toBeVisible();
  await expect(live).toHaveCount(1);
  await expect(canvas).toBeFocused();
  const before = await sampleViews(page);
  await page.keyboard.press("p");
  await expect
    .poll(async () => (await sampleViews(page))[0].signature)
    .not.toBe(before[0].signature);
  await page.keyboard.press("Escape");
  await expect(live).toHaveCount(2);
});

test("WebGL 2를 쓸 수 없으면 정지 화면을 알리고 장치 복구 후 재진입한다", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const proto = HTMLCanvasElement.prototype;
    const get = proto.getContext;
    Object.defineProperty(proto, "getContext", {
      configurable: true,
      writable: true,
      value: function (this: HTMLCanvasElement, ...args: unknown[]) {
        if (
          args[0] === "webgl2" &&
          !document.documentElement.hasAttribute("data-gpu-restored")
        )
          return null;
        return Reflect.apply(get, this, args);
      },
    });
  });
  await start(page, "game-lighting");
  const levels = surface(page).locator('[data-ade="solstice"]');
  await expect(levels.getByRole("status")).toHaveCount(2);
  await expect(levels.getByRole("status").first()).toContainText("WebGL 2");
  await expect(levels.locator("canvas[data-live]")).toHaveCount(0);
  for (const img of await levels.locator("img").all())
    expect(
      await img.evaluate(async (e: HTMLImageElement) => {
        await e.decode();
        return e.naturalWidth;
      }),
    ).toBeGreaterThan(600);
  // The retried renderer starts in a new opaque frame.
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () =>
      document.documentElement.setAttribute("data-gpu-restored", ""),
    );
  });
  for (const frame of page.frames())
    await frame.evaluate(() =>
      document.documentElement.setAttribute("data-gpu-restored", ""),
    );
  await levels.first().dblclick();
  await expect(levels.first().locator("canvas[data-live]")).toHaveCount(1);
  await expect(levels.first().getByRole("status")).toHaveCount(0);
});

test("부동소수점과 MSAA 없이 두 화면을 그리며 공유 컨텍스트가 끊기면 두 보기 모두 정지한다", async ({
  page,
}) => {
  test.setTimeout(95000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 568 });
  await page.addInitScript(() => {
    const proto = WebGL2RenderingContext.prototype;
    const extension = proto.getExtension,
      format = proto.getInternalformatParameter;
    const contexts = new Set<WebGL2RenderingContext>();
    Object.defineProperty(proto, "getExtension", {
      value: function (this: WebGL2RenderingContext, name: string) {
        if (name === "EXT_color_buffer_float") {
          contexts.add(this);
          return null;
        }
        return Reflect.apply(extension, this, [name]);
      },
    });
    proto.getInternalformatParameter = function (target, formatId, query) {
      return query === this.SAMPLES
        ? new Int32Array()
        : format.call(this, target, formatId, query);
    };
    window.addEventListener(
      "test-context-lost",
      () => {
        for (const gl of contexts)
          gl.getExtension("WEBGL_lose_context")!.loseContext();
      },
      { once: true },
    );
  });
  await start(page, "game-lighting");
  const levels = surface(page).locator('[data-ade="solstice"]');
  await expect(levels.locator("canvas[data-live]")).toHaveCount(2);
  for (const view of await levels.all())
    await expect(view).toBeInViewport({ ratio: 0.99 });
  const day = await sampleViews(page);
  await page.getByRole("slider", { name: "황혼" }).press("End");
  await expect(levels.locator('canvas[data-dusk="1"]')).toHaveCount(2);
  const night = await sampleViews(page);
  for (const i of [0, 1])
    expect(day[i].mean).toBeGreaterThan(night[i].mean + 20);
  await shot(page, "game-night-320");
  for (const frame of page.frames())
    await frame.evaluate(() =>
      window.dispatchEvent(new Event("test-context-lost")),
    );
  await expect(levels.getByRole("status")).toHaveCount(2);
  await expect(levels.locator("canvas[data-live]")).toHaveCount(0);
  await levels.first().dblclick();
  await expect(
    levels.first().locator('canvas[data-live][data-dusk="1"]'),
  ).toHaveCount(1);
});
