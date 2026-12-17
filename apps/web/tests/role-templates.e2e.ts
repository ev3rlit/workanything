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
          await expect(current.locator("img[data-dusk]")).toHaveCount(2);
          await expect
            .poll(() =>
              current
                .locator(".solstice-level img")
                .evaluateAll((images) =>
                  images.every(
                    (el) => (el as HTMLImageElement).naturalWidth > 0,
                  ),
                ),
            )
            .toBe(true);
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

test("레벨의 두 조명 입력은 같은 조절기를 따르고 실행 취소로 복귀한다", async ({
  page,
}) => {
  await start(page, "game-lighting");
  const slider = page.getByRole("slider", { name: "황혼" });
  const plates = surface(page).locator("img[data-dusk]");
  const at = async (value: string) => {
    await expect(slider).toHaveValue(value);
    await expect
      .poll(() =>
        plates.evaluateAll((els) =>
          els.map((e) => getComputedStyle(e).opacity),
        ),
      )
      .toEqual([value, value]);
    await expect(surface(page).locator("canvas[data-live]")).toHaveCount(0);
  };
  await at("0.35");
  await slider.press("End");
  await at("1");
  await shot(page, "game-dusk");
  await surface(page).press("ControlOrMeta+z");
  await at("0.35");
  await slider.press("Home");
  await at("0");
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
    await expect
      .poll(() =>
        surface(page)
          .locator("img[data-dusk]")
          .evaluateAll((els) =>
            els.map(
              (el) =>
                getComputedStyle(el).opacity === "1" &&
                (el as HTMLImageElement).naturalWidth > 0,
            ),
          ),
      )
      .toEqual([true, true]);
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
