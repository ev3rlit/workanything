import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { createHtmlObject } from "../src/htmlPreview";

test("20개 지도는 실행 없이 보이고 읽기 전용 사용자의 선택은 문서·다른 화면과 독립이다", async ({
  browser,
  request,
  baseURL,
}) => {
  async function register(name: string) {
    const response = await request.post("/api/register", {
      data: {
        name,
        email: randomUUID() + "@map.test",
        password: "map-test-password-2026",
      },
    });
    expect(response.ok()).toBeTruthy();
    return response.json();
  }
  const owner = await register("작성자"),
    viewer = await register("열람자");
  const headers = { Authorization: "Bearer " + owner.token };
  const { project } = await (
    await request.post("/api/projects", {
      headers,
      data: { title: "지도 검사" },
    })
  ).json();
  expect(
    (
      await request.post(`/api/projects/${project.id}/members`, {
        headers,
        data: { email: viewer.user.email, role: "viewer" },
      })
    ).ok(),
  ).toBeTruthy();
  const maps = Array.from({ length: 20 }, (_, i) => ({
    ...createHtmlObject(
      '<h1>길드 조직</h1><button data-wa-toggle="guild" data-wa-box="4 50 50 24">guild_lock</button><script>document.title="started"</script>',
      "지도 " + i,
    ),
    data: { htmlExperience: "intelligence" },
    x: 80 + (i % 5) * 330,
    y: 90 + Math.floor(i / 5) * 200,
    width: 300,
    height: 160,
  }));
  const response = await request.post(`/api/projects/${project.id}/canvases`, {
    headers,
    data: { title: "지도", initialObjects: maps },
  });
  expect(response.ok()).toBeTruthy();
  const { canvas } = await response.json();
  const revision = async () =>
    (
      await (
        await request.get(`/api/canvases/${canvas.id}`, { headers })
      ).json()
    ).revision;
  async function open(auth: typeof owner) {
    const page = await browser.newPage();
    await page.addInitScript(
      (value) => {
        if (window === top)
          localStorage.setItem("workanything.auth.v1", JSON.stringify(value));
      },
      { ...auth, scope: "team", serverUrl: baseURL },
    );
    await page.goto(`${baseURL}/#canvas=${canvas.id}`);
    await expect(page.locator(".intelligence-surface")).toHaveCount(20);
    return page;
  }
  const a = await open(owner),
    b = await open(viewer);
  try {
    const before = await revision();
    const surface = b.getByTestId("canvas-surface");
    const map = b.locator(`[data-object-id="${maps[0].id}"]`);
    const frame = map.frameLocator("iframe").frameLocator("iframe");
    const button = map.getByRole("button", { name: "guild_lock" });
    await expect(
      frame.getByRole("heading", { name: "길드 조직" }),
    ).toBeVisible();
    await expect(
      b.locator(".intelligence-surface > iframe[sandbox='']"),
    ).toHaveCount(20);
    await expect(frame.locator("script")).toHaveCount(0);
    await button.click();
    await expect(button).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(frame.locator("html")).toHaveAttribute(
      "data-wa-selected",
      "guild",
    );
    await expect(button).toBeFocused();
    await expect(
      a.getByRole("button", { name: "guild_lock" }).first(),
    ).toHaveAttribute("aria-pressed", "false");
    await button.press("Space");
    await expect(frame.locator("html")).toHaveAttribute("data-wa-selected", "");
    await button.press("Escape");
    await expect(surface).toBeFocused();
    const initialView = (await map.boundingBox())!;
    await button.hover();
    await b.mouse.wheel(0, 64);
    await expect
      .poll(async () => (await map.boundingBox())!.y)
      .toBeLessThan(initialView.y);
    expect(await revision()).toBe(before);
    const authorMap = a.locator(`[data-object-id="${maps[0].id}"]`);
    const box = (await authorMap.boundingBox())!;
    const left = () =>
      authorMap.evaluate((node) => (node as HTMLElement).style.left);
    const initialLeft = await left();
    await a.mouse.move(box.x + 28, box.y + 24);
    await a.mouse.down();
    await a.mouse.move(box.x + 78, box.y + 50, { steps: 4 });
    await a.mouse.up();
    await expect.poll(left).not.toBe(initialLeft);
    const authorButton = authorMap.getByRole("button", { name: "guild_lock" });
    await a.keyboard.press("Enter");
    await expect(authorButton).toBeFocused();
    await authorButton.press("Enter");
    await expect(authorButton).toHaveAttribute("aria-pressed", "true");
    await authorButton.press("Escape");
    await a.keyboard.press("ControlOrMeta+z");
    await expect.poll(left).toBe(initialLeft);
    await expect(authorButton).toHaveAttribute("aria-pressed", "true");
  } finally {
    await a.close();
    await b.close();
  }
});
