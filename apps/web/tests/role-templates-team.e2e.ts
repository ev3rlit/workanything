import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { attemptArtifact } from "./artifacts";
import { roleTemplates } from "../src/templates/catalog";
import type { CanvasObject } from "../src/document";

test("팀 초안에서 직군별 캔버스를 만들고 두 사용자가 다른 입력을 함께 바꾼다", async ({
  page,
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(210000);
  const errors: string[] = [];
  async function register(name: string) {
    const r = await request.post("/api/register", {
      data: {
        name,
        email: randomUUID() + "@templates.test",
        password: "canvas-role-test-2026",
      },
    });
    expect(r.ok()).toBe(true);
    return r.json();
  }
  const owner = await register("작성자"),
    editor = await register("편집자");
  const headers = { Authorization: "Bearer " + owner.token };
  const { project } = await (
    await request.post("/api/projects", { headers, data: { title: "제작실" } })
  ).json();
  expect(
    (
      await request.post(`/api/projects/${project.id}/members`, {
        headers,
        data: { email: editor.user.email, role: "editor" },
      })
    ).ok(),
  ).toBe(true);
  const path = `/api/projects/${project.id}/canvases`;
  const { canvas } = await (
    await request.post(path, { headers, data: { title: "프로젝트" } })
  ).json();
  async function open(p: Page, auth: typeof owner, id: string) {
    p.on("pageerror", (e) => errors.push(e.message));
    await p.addInitScript(
      (value) => {
        if (window === top)
          localStorage.setItem("workanything.auth.v1", JSON.stringify(value));
      },
      { ...auth, scope: "team", serverUrl: baseURL },
    );
    await p.goto(`${baseURL}/#canvas=${id}`);
    await expect(p.locator(".save-status:visible")).toContainText(
      "팀 서버에 동기화됨",
    );
  }
  await open(page, owner, canvas.id);
  const b = (name: string) =>
    page.getByRole("button", { name, exact: true }).first();
  const dialog = page.getByRole("dialog");
  const radio = (name: string) =>
    dialog.getByRole("radio", { name, exact: true });
  const name = dialog.getByRole("textbox", { name: "이름" });
  const seen = new Set<string>();
  for (const { id, title } of roleTemplates) {
    await b("문서함으로").click();
    await b("새 초안").click();
    await expect(radio("빈 캔버스")).toBeChecked();
    if (id === "game-playtest") {
      await page.setViewportSize({ width: 375, height: 812 });
      await radio("예약 흐름").check();
      await expect(name).toHaveValue("예약 흐름");
      await expect(
        dialog.getByRole("button", { name: "저장" }),
      ).toBeInViewport();
      await expect
        .poll(() => dialog.evaluate((e) => e.scrollWidth - e.clientWidth))
        .toBeLessThanOrEqual(1);
      await expect(dialog.locator(".canvas-template-picker")).toBeInViewport({
        ratio: 0.99,
      });
      const layout = await dialog.evaluate((e) =>
        [
          ".dialog-heading",
          "input[aria-label=이름]",
          ".canvas-template-picker",
          ".dialog-actions",
        ].map((s) => e.querySelector(s)!.getBoundingClientRect().toJSON()),
      );
      for (let i = 1; i < layout.length; i++)
        expect(layout[i - 1].bottom).toBeLessThanOrEqual(layout[i].top);
      await expect
        .poll(() =>
          dialog
            .locator(".canvas-template-picker")
            .evaluate((e) => e.scrollHeight > e.clientHeight),
        )
        .toBe(true);
      await expect(name).toBeInViewport();
      await page.screenshot({ path: attemptArtifact("role-team-375.png") });
      await page.setViewportSize({ width: 1440, height: 900 });
    }
    const custom = "팀 · " + title;
    if (id === "plan-release") await name.fill(custom);
    await radio(title).check();
    const expectedTitle = id === "plan-release" ? custom : title;
    await expect(name).toHaveValue(expectedTitle);
    if (id === "game-playtest") {
      await page.mouse.move(1, 1);
      await page.screenshot({ path: attemptArtifact("role-team-1440.png") });
    }
    const posted = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" && new URL(r.url()).pathname === path,
    );
    await dialog.getByRole("button", { name: "저장" }).click();
    const response = await posted;
    expect(response.ok(), await response.text()).toBe(true);
    const { canvas: created } = await response.json();
    await expect(page.locator(".canvas-title:visible")).toHaveText(
      expectedTitle,
    );
    await expect(page.locator(".save-status:visible")).toContainText(
      "팀 서버에 동기화됨",
    );
    const { objects }: { objects: CanvasObject[] } = await (
      await request.get("/api/canvases/" + created.id, { headers })
    ).json();
    expect(objects.filter((o) => o.kind === "canvas-info")).toHaveLength(1);
    const body = objects.filter((o) => o.kind !== "canvas-info");
    expect(body.length).toBeGreaterThanOrEqual(2);
    for (const item of body) {
      expect(seen.has(item.id)).toBe(false);
      seen.add(item.id);
    }
    await expect(page.locator(".canvas-object:visible")).toHaveCount(
      body.filter((o) => o.kind !== "connector").length,
    );
    if (id === "game-lighting") {
      const peer = await browser.newPage({
        viewport: { width: 1440, height: 900 },
        reducedMotion: "reduce",
      });
      const checkLight = async (client: Page, dusk: string, fog: string) => {
        await expect(client.getByRole("slider", { name: "안개" })).toHaveValue(
          fog,
        );
        await expect(
          client.locator(`canvas[data-harbor][data-live][data-dusk="${dusk}"]`),
        ).toHaveCount(2, { timeout: 30000 });
      };
      try {
        await page.emulateMedia({ reducedMotion: "reduce" });
        await open(peer, editor, created.id);
        await Promise.all([
          checkLight(peer, "0.35", "0.26"),
          checkLight(page, "0.35", "0.26"),
        ]);
        await Promise.all([
          page.getByRole("slider", { name: "황혼" }).press("End"),
          peer.getByRole("slider", { name: "안개" }).press("Home"),
        ]);
        await Promise.all([
          checkLight(peer, "1", "0"),
          checkLight(page, "1", "0"),
        ]);
        await page
          .getByTestId("canvas-surface")
          .filter({ visible: true })
          .press("ControlOrMeta+z");
        await Promise.all([
          checkLight(page, "0.35", "0"),
          checkLight(peer, "0.35", "0"),
        ]);
        await peer.reload();
        await checkLight(peer, "0.35", "0");
      } finally {
        await peer.close();
        await page.emulateMedia({ reducedMotion: null });
      }
    }
    if (id === "plan-release") {
      const peer = await browser.newPage({
        viewport: { width: 1440, height: 900 },
      });
      try {
        await open(peer, editor, created.id);
        const people = (p: Page) =>
          p.getByRole("slider", { name: "투입 인원" });
        const buffer = (p: Page) =>
          p.getByRole("slider", { name: "예비 일수" });
        const metric = (p: Page, name: string) =>
          p.getByRole("group", { name, exact: true }).getByLabel("현재 값");
        await expect(metric(peer, "작업일")).toHaveText("16 일");
        await expect(metric(peer, "예상 비용")).toHaveText("8,600,000 원");
        await peer.screenshot({ path: attemptArtifact("role-team-peer.png") });
        for (const item of await peer.locator(".canvas-object:visible").all())
          await expect(item).toBeInViewport({ ratio: 0.99, timeout: 3000 });
        await Promise.all([
          people(page).press("Home"),
          buffer(peer).press("Home"),
        ]);
        const checkPlan = async (client: Page) => {
          await expect(people(client)).toHaveValue("1");
          await expect(buffer(client)).toHaveValue("0");
          await expect(metric(client, "작업일")).toHaveText("19 일");
          await expect(metric(client, "예상 비용")).toHaveText("6,680,000 원");
        };
        await Promise.all([checkPlan(page), checkPlan(peer)]);
        await peer.reload();
        await checkPlan(peer);
        await peer.screenshot({
          path: attemptArtifact("role-team-reopened.png"),
        });
      } finally {
        await peer.close();
      }
    }
  }
  expect(errors).toEqual([]);
});
