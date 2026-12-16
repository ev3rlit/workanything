import { expect, test, type Page } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import { openPersonalProject } from "./personal-project";
import { artifactPath } from "./artifacts";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

async function permitDisplay(page: Page) {
  await button(page, "권한 검토").click();
  const panel = page.getByRole("region", { name: "권한 검토" });
  await panel.getByRole("button", { name: /value → radius/ }).click();
  await panel.getByRole("button", { name: /area → value/ }).click();
  await page.keyboard.press("Escape");
}

for (const react of [false, true]) {
  const title = react ? "React · 반지름과 넓이" : "오브젝트 연결";
  test(
    title + " · 개인 저장 후 오프라인 재열기와 변경, 연결 권한 분리",
    async ({ page, context }) => {
      test.setTimeout(90000);
      const apiWrites: string[] = [];
      const errors: string[] = [];
      page.on("request", (request) => {
        if (
          request.method() !== "GET" &&
          new URL(request.url()).pathname.startsWith("/api/")
        )
          apiWrites.push(request.method());
      });
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto("/");
      await openPersonalProject(page);
      // Test the real production service worker. A warm tab alone cannot prove offline startup.
      await expect
        .poll(
          () =>
            page.evaluate(() => Boolean(navigator.serviceWorker?.controller)),
          { timeout: 30000 },
        )
        .toBe(true);
      await button(page, "템플릿…").click();
      await button(page, title + "로 시작").click();
      const slider = page.getByRole("slider", {
        name: react ? "반지름" : "주파수",
        exact: true,
      });
      const metric = page.locator(".signal-metric");
      const graph = metric.locator(".signal-plot path").last();
      const live = page.locator(
        ".html-object-surface iframe:not(.html-object-auto-preview)",
      );
      const disc = live
        .contentFrame()
        .getByRole("slider", { name: "원의 반지름" });
      const wired = page.locator("[data-channel] > path:first-child");
      const saved = page.locator(".editor-header .save-status");
      const assertValue = async (value: string) => {
        await expect(slider).toHaveValue(value);
        await expect(metric).toHaveAttribute("data-status", "connected");
        if (react) {
          await expect(disc).toHaveAttribute("aria-valuenow", value);
          const a = Math.round(Math.PI * Number(value) ** 2);
          await expect(metric.getByLabel("현재 값")).toHaveText(
            a.toLocaleString("en-US"),
          );
          return String(a);
        }
        await expect(graph).toHaveAttribute("d", /^M/);
        return (await graph.getAttribute("d"))!;
      };
      await expect(slider).toBeEnabled();
      await expect(wired).toHaveCount(react ? 3 : 2);
      if (react) await permitDisplay(page);
      const initial = await slider.inputValue();
      const original = await assertValue(initial);
      const observations = [];
      for (const key of ["ArrowRight", "ArrowLeft"] as const) {
        const from = await slider.inputValue();
        await slider.press(key);
        await expect(slider).not.toHaveValue(from);
        const value = await slider.inputValue();
        const output = await assertValue(value);
        if (key === "ArrowRight") expect(output).not.toBe(original);
        else {
          expect(value).toBe(initial);
          expect(output).toBe(original);
        }
        await expect(saved).toHaveClass(/status-personal/);
        await context.setOffline(true);
        const response = await page.reload({ waitUntil: "domcontentloaded" });
        expect(response?.fromServiceWorker()).toBe(true);
        expect(await page.evaluate(() => navigator.onLine)).toBe(false);
        await openPersonalProject(page);
        await page
          .locator(".personal-recent-grid")
          .getByRole("button", { name: new RegExp(title) })
          .click();
        await expect(slider).toHaveValue(value);
        await expect(wired).toHaveCount(react ? 3 : 2);
        if (react) {
          await expect(live).toHaveCount(0);
          await expect(metric.getByLabel("현재 값")).toHaveCount(0);
          await page.locator(".html-object-surface").click();
          await button(page, "HTML 실행").click();
          await expect(disc).toHaveAttribute("aria-valuenow", "52");
          await expect(metric).toHaveAttribute("data-status", "denied");
          await permitDisplay(page);
        }
        expect(await assertValue(value)).toBe(output);
        observations.push({
          from,
          value,
          offline: true,
          serviceWorker: true,
          wires: await wired.count(),
          output: react ? output : output.length,
          reapproved: react,
        });
      }
      await context.setOffline(false);
      expect(errors).toEqual([]);
      expect(apiWrites).toEqual([]);
      await writeFile(
        artifactPath((react ? "react" : "signals") + "-offline.json"),
        JSON.stringify({ observations, errors, apiWrites }),
      );
    },
  );
}

test("예제에서 채택한 이미지 원본을 네트워크 없이 프로젝트에서 다시 연다", async ({
  page,
  context,
}) => {
  test.setTimeout(80000);
  await page.goto("/");
  await openPersonalProject(page);
  await expect
    .poll(
      () => page.evaluate(() => Boolean(navigator.serviceWorker?.controller)),
      { timeout: 30000 },
    )
    .toBe(true);
  const title = "달빛 정원 · 게임 개발";
  await button(page, "템플릿…").click();
  await button(page, title + "로 시작").click();
  page.setDefaultTimeout(7000);
  const game = page
    .getByRole("group", { name: "달빛 정원", exact: true })
    .filter({ has: page.locator('.ade[data-tool="game"]') });
  await game.click({ position: { x: 68, y: 80 } });
  await page
    .getByRole("toolbar", { name: "오브젝트 도구" })
    .getByRole("button", { name: "더 보기", exact: true })
    .click();
  await button(page, "편집기 연결").click();
  const editor = page.locator('.ade[data-tool="gameEditor"]');
  await expect(editor).toBeVisible();
  if ((await editor.getAttribute("data-zoom")) === "preview")
    await editor.dblclick();
  await editor.getByLabel("편집 작업", { exact: true }).selectOption("assets");
  await editor.getByRole("button", { name: /등불/ }).click();
  await button(page, "시안 → 3D · 게임 연결").click();
  await expect(page.locator('.ade[data-tool="model"]')).toBeVisible();
  const findOriginal = async () => {
    const input = page.getByLabel("캔버스 검색", { exact: true });
    if (!(await input.isVisible()))
      await page
        .getByRole("navigation", { name: "작업 탐색" })
        .getByRole("button", { name: "검색", exact: true })
        .click();
    await input.fill("루미 · 등불");
    await input.press("Enter");
    const art = page.locator('.ade[data-tool="art"]');
    await expect(art).toBeInViewport();
    await expect(art.locator("canvas").first()).toBeVisible();
    return art
      .locator("canvas")
      .first()
      .evaluate(async (el: HTMLCanvasElement) => {
        const colors = el
          .getContext("2d")!
          .getImageData(0, 0, el.width, el.height).data;
        const hash = await crypto.subtle.digest("SHA-256", colors);
        return {
          width: el.width,
          height: el.height,
          hash: Array.from(new Uint8Array(hash))
            .map((v) => v.toString(16).padStart(2, "0"))
            .join(""),
        };
      });
  };
  const online = await findOriginal();
  expect(online.width).toBeGreaterThan(200);
  await expect(page.locator(".editor-header .save-status")).toHaveClass(
    /status-personal/,
  );
  // The HTTP cache can mask a missing project asset on a warm profile.
  // Remove access to the example files, preserving the actual app shell and store.
  await context.route("**/ade/lumi-*.png", (route) => route.abort());
  await context.setOffline(true);
  const response = await page.reload({ waitUntil: "domcontentloaded" });
  expect(response?.fromServiceWorker()).toBe(true);
  await openPersonalProject(page);
  await page
    .locator(".personal-recent-grid")
    .getByRole("button", { name: new RegExp(title) })
    .click();
  const offline = await findOriginal();
  expect(offline).toEqual(online);
  await writeFile(
    artifactPath("art-offline.json"),
    JSON.stringify({ online, offline, serviceWorker: true }),
  );
});
