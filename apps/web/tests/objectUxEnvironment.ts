import { expect, type APIRequestContext, type Browser } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { CanvasObject } from "../src/document";

export async function objectUxEnvironment(
  browser: Browser,
  request: APIRequestContext,
  title: string,
) {
  const run = process.env.WA_OBJECT_UX_RUN!;
  const fixture = JSON.parse(await readFile(join(run, "fixture.json"), "utf8"));
  const state = JSON.parse(
    await readFile(join(run, "owner-state.json"), "utf8"),
  );
  const auth = JSON.parse(
    state.origins
      .flatMap(
        (origin: { localStorage: { name: string; value: string }[] }) =>
          origin.localStorage,
      )
      .find((item: { name: string }) => item.name === "workanything.auth.v1")
      .value,
  );
  const headers = { Authorization: `Bearer ${auth.token}` };
  const { canvas } = await (
    await request.post(`/api/projects/${fixture.projectId}/canvases`, {
      headers,
      data: { title: `${title} · ${randomUUID().slice(0, 6)}` },
    })
  ).json();
  const command = async (operations: unknown[]) => {
    const response = await request.post(`/api/canvases/${canvas.id}/commands`, {
      headers,
      data: {
        protocolVersion: 1,
        schemaVersion: 1,
        idempotencyKey: randomUUID(),
        operations,
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
  };
  const read = async (): Promise<{ objects: CanvasObject[] }> =>
    (await request.get(`/api/canvases/${canvas.id}`, { headers })).json();
  const source: { objects: CanvasObject[] } = await (
    await request.get(`/api/canvases/${fixture.canvasId}`, { headers })
  ).json();
  for (let i = 0; i < source.objects.length; i += 20)
    await command(
      source.objects
        .slice(i, i + 20)
        .map((object) => ({ type: "create", object })),
    );
  const context = await browser.newContext({
    storageState: state,
    viewport: { width: 1440, height: 1000 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    window.addEventListener("workanything:material-metrics", (event) => {
      (window as unknown as { uxMaterialMetrics: unknown }).uxMaterialMetrics =
        (event as CustomEvent).detail;
    });
  });
  await page.goto(`${new URL(fixture.url).origin}/#canvas=${canvas.id}`);
  await expect(page.locator(".save-status:visible")).toContainText(
    /팀 서버에 동기화됨|서버에 저장됨/,
  );
  const snap = page.locator(
    '.canvas-surface:visible button[title="8px 그리드 스냅"]',
  );
  if ((await snap.getAttribute("aria-pressed")) === "true") await snap.click();
  const select = async (id: string) => {
    const title = (await read()).objects.find((o) => o.id === id)!.title;
    await expect
      .poll(async () => {
        await page.evaluate(
          (id) =>
            window.dispatchEvent(
              new CustomEvent("workanything:reveal-object", { detail: { id } }),
            ),
          id,
        );
        return page
          .getByLabel("오브젝트 이름", { exact: true })
          .inputValue()
          .catch(() => null);
      })
      .toBe(title);
  };
  const section = async (name: string) => {
    const summary = page
      .locator(".design-panel summary")
      .filter({ hasText: new RegExp(`^${name}$`) });
    if ((await summary.locator("..").getAttribute("open")) === null)
      await summary.click();
  };
  const commit = async (label: string, value: string) => {
    const input = page.getByLabel(label, { exact: true });
    await input.fill(value);
    await input.press("Tab");
  };
  const capture = async (name: string) => {
    const file = `design-${name}.png`;
    await page.screenshot({ path: join(run, "screenshots", file) });
    return file;
  };
  return {
    run,
    fixture,
    context,
    page,
    headers,
    canvas,
    command,
    read,
    select,
    section,
    commit,
    capture,
    errors,
  };
}
