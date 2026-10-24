import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import type { CanvasObject } from "../src/document";
import { artifactPath } from "./artifacts";

type Auth = { token: string; user: { id: string; email: string } };
type Point = {
  id: string;
  order: number;
  x: number;
  y: number;
  inX?: number;
  inY?: number;
  outX?: number;
  outY?: number;
};
type Path = { closed: boolean; points: Record<string, Point> };
const pathOf = (object: CanvasObject) =>
  (object.data.design as { path: Path }).path;
async function fixture(request: APIRequestContext) {
  const stamp = randomUUID();
  async function register(name: string): Promise<Auth> {
    const response = await request.post("/api/register", {
      data: {
        name,
        email: `${randomUUID()}-${stamp}@vectors.test`,
        password: "Vector-fixture-passphrase-2026!",
      },
    });
    expect(response.ok()).toBeTruthy();
    return response.json();
  }
  const alice = await register("경로 작성자"),
    bob = await register("제어점 동료"),
    headers = { Authorization: `Bearer ${alice.token}` };
  const projectResponse = await request.post("/api/projects", {
    headers,
    data: { title: "다각형과 실제 곡선" },
  });
  expect(projectResponse.ok()).toBeTruthy();
  const { project } = await projectResponse.json();
  expect(
    (
      await request.post(`/api/projects/${project.id}/members`, {
        headers,
        data: { email: bob.user.email, role: "editor" },
      })
    ).ok(),
  ).toBeTruthy();
  const canvasResponse = await request.post(
    `/api/projects/${project.id}/canvases`,
    { headers, data: { title: "닫힘·점·세그먼트" } },
  );
  expect(canvasResponse.ok()).toBeTruthy();
  const { canvas } = await canvasResponse.json();
  async function read() {
    const response = await request.get(`/api/canvases/${canvas.id}`, {
      headers,
      timeout: 5000,
    });
    expect(response.ok()).toBeTruthy();
    return response.json() as Promise<{ objects: CanvasObject[] }>;
  }
  return { alice, bob, canvas, read };
}
async function open(page: Page, base: string, canvas: string, auth: Auth) {
  await page.goto(`${base}/#canvas=${canvas}`);
  await page.evaluate(
    (value) =>
      localStorage.setItem("workanything.auth.v1", JSON.stringify(value)),
    auth,
  );
  await page.reload();
  await expect(page.locator(".save-status")).toContainText("서버에 저장됨");
}
async function select(page: Page, title: string) {
  await page
    .getByRole("listbox", { name: "캔버스 오브젝트", exact: true })
    .getByRole("option", { name: title, exact: true })
    .click();
}
async function commit(page: Page, label: string, value: number) {
  const input = page.getByLabel(label, { exact: true });
  await input.fill(String(value));
  await input.press("Tab");
}
const pathPanel = (page: Page) =>
  page
    .locator(".design-panel summary")
    .filter({ hasText: /^다각형 · Bezier 경로$/ })
    .locator("..");

test("다각형 생성·닫힘·동시 in/out 세그먼트와 점 추가/삭제를 두 앱의 실제 SVG로 검증한다", async ({
  page,
  browser,
  request,
  baseURL,
}) => {
  page.setDefaultTimeout(15000);
  const context = await browser.newContext({
      viewport: { width: 1800, height: 1200 },
    }),
    peer = await context.newPage(),
    f = await fixture(request);
  context.setDefaultTimeout(15000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  peer.on("pageerror", (error) => errors.push(error.message));
  try {
    await open(page, baseURL!, f.canvas.id, f.alice);
    await open(peer, baseURL!, f.canvas.id, f.bob);
    await page
      .getByRole("button", { name: "오브젝트 더 보기", exact: true })
      .click();
    await page
      .locator(".object-menu")
      .getByRole("button", { name: "Bezier 경로", exact: true })
      .click();
    await page
      .getByLabel("오브젝트 이름", { exact: true })
      .fill("원본 베지어 경로");
    await pathPanel(page).locator("summary").first().click();
    await commit(page, "다각형 꼭짓점", 5);
    await page
      .getByRole("button", { name: "다각형 경로 만들기", exact: true })
      .click();
    await page
      .getByLabel("오브젝트 이름", { exact: true })
      .fill("다섯 점의 다각형");
    await commit(page, "X", 100);
    await commit(page, "Y", 150);
    await expect
      .poll(
        async () =>
          (await f.read()).objects.find(
            (object) => object.title === "다섯 점의 다각형",
          )?.kind,
      )
      .toBe("path");
    const polygon = (await f.read()).objects.find(
      (object) => object.title === "다섯 점의 다각형",
    )!;
    const points = Object.values(pathOf(polygon).points).sort(
      (a, b) => a.order - b.order,
    );
    expect(points).toHaveLength(5);
    expect(pathOf(polygon).closed).toBe(true);
    await select(peer, polygon.title);
    const panelA = pathPanel(page),
      panelB = pathPanel(peer);
    if (
      !(await panelA.evaluate(
        (element) => (element as HTMLDetailsElement).open,
      ))
    )
      await panelA.locator("summary").first().click();
    await panelB.locator("summary").first().click();
    const svgA = page.locator(`[data-object-id="${polygon.id}"] .design-path`),
      svgB = peer.locator(`[data-object-id="${polygon.id}"] .design-path`);
    const geometryA = svgA.locator(":scope > g > g > path").first(),
      geometryB = svgB.locator(":scope > g > g > path").first();
    await expect(geometryB).toHaveAttribute("d", /Z\s*$/);
    const closed = await geometryB.getAttribute("d");
    await panelA.getByLabel("닫힌 경로", { exact: true }).uncheck();
    await expect(geometryB).not.toHaveAttribute("d", /Z\s*$/);
    expect(await geometryB.getAttribute("d")).not.toBe(closed);
    await panelA.getByLabel("닫힌 경로", { exact: true }).check();
    await expect(geometryB).toHaveAttribute("d", /Z\s*$/);
    await panelA
      .locator(".design-subdetails")
      .nth(0)
      .locator("summary")
      .click();
    await panelB
      .locator(".design-subdetails")
      .nth(1)
      .locator("summary")
      .click();
    await Promise.all([
      commit(page, "점 1 outX", 45),
      commit(peer, "점 2 inX", -35),
    ]);
    await Promise.all([
      commit(page, "점 1 outY", -30),
      commit(peer, "점 2 inY", -20),
    ]);
    await expect
      .poll(async () => {
        const path = pathOf(
          (await f.read()).objects.find((object) => object.id === polygon.id)!,
        );
        return {
          outX: path.points[points[0].id].outX,
          outY: path.points[points[0].id].outY,
          inX: path.points[points[1].id].inX,
          inY: path.points[points[1].id].inY,
        };
      })
      .toEqual({ outX: 45, outY: -30, inX: -35, inY: -20 });
    const expectedControls = [
      points[0].x + 45,
      points[0].y - 30,
      points[1].x - 35,
      points[1].y - 20,
      points[1].x,
      points[1].y,
    ];
    for (const geometry of [geometryA, geometryB]) {
      await expect(geometry).toHaveAttribute("d", /\bC\s/);
      const d = await geometry.getAttribute("d"),
        match = d!.match(
          /\bC\s+([\d.e+-]+)\s+([\d.e+-]+)\s+([\d.e+-]+)\s+([\d.e+-]+)\s+([\d.e+-]+)\s+([\d.e+-]+)/i,
        );
      expect(match).not.toBeNull();
      match!
        .slice(1)
        .map(Number)
        .forEach((value, index) =>
          expect(value).toBeCloseTo(expectedControls[index], 6),
        );
      expect(
        await geometry.evaluate((element) =>
          (element as SVGPathElement).getTotalLength(),
        ),
      ).toBeGreaterThan(100);
    }
    const curve = await geometryB.getAttribute("d");
    await panelA.getByRole("button", { name: "점 추가", exact: true }).click();
    await expect(panelB.locator(".design-subdetails")).toHaveCount(6);
    await expect(geometryB).not.toHaveAttribute("d", curve!);
    const six = pathOf(
      (await f.read()).objects.find((object) => object.id === polygon.id)!,
    );
    expect(
      Object.values(six.points)
        .sort((a, b) => a.order - b.order)
        .slice(0, 5)
        .map((point) => point.id),
    ).toEqual(points.map((point) => point.id));
    const appended = Object.values(six.points).find(
      (point) => !points.some((original) => original.id === point.id),
    )!;
    await panelB
      .locator(".design-subdetails")
      .nth(5)
      .locator("summary")
      .click();
    await panelB
      .locator(".design-subdetails")
      .nth(5)
      .getByRole("button", { name: "점 삭제", exact: true })
      .click();
    await expect(panelA.locator(".design-subdetails")).toHaveCount(5);
    await expect(geometryA).toHaveAttribute("d", curve!);
    await expect
      .poll(async () => {
        const saved = pathOf(
          (await f.read()).objects.find((object) => object.id === polygon.id)!,
        );
        return {
          count: Object.keys(saved.points).length,
          removed: saved.points[appended.id] === undefined,
          outX: saved.points[points[0].id].outX,
          inX: saved.points[points[1].id].inX,
        };
      })
      .toEqual({ count: 5, removed: true, outX: 45, inX: -35 });
    await peer.reload();
    await expect(peer.locator(".save-status")).toContainText("서버에 저장됨");
    await expect(
      peer
        .locator(`[data-object-id="${polygon.id}"] .design-path > g > g > path`)
        .first(),
    ).toHaveAttribute("d", curve!);
    await page.screenshot({ path: artifactPath("vector-controls-owner.png") });
    await peer.screenshot({ path: artifactPath("vector-reloaded-peer.png") });
    await writeFile(
      artifactPath("vector-verification.json"),
      JSON.stringify(
        {
          createdThroughUi: true,
          polygonSides: 5,
          closedToggleBothBrowsers: true,
          independentUserHandlesMerged: true,
          expectedFirstCubicControls: expectedControls,
          actualBothSvgGeometry: true,
          nativeSvgLengthPositive: true,
          addedThenPeerDeletedPoint: true,
          originalPointIdsAndControlsPreserved: true,
          reloadPreserved: true,
          limits: [
            "Control fields edit cubic offsets between stable points; this does not provide a Pen-compatible boolean/path topology tool or SVG arc parameter editor.",
          ],
        },
        null,
        2,
      ),
      { flag: "wx" },
    );
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
