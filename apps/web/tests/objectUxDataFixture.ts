import {
  expect,
  type Browser,
  type APIRequestContext,
  type Page,
  type BrowserContext,
} from "@playwright/test";
import { randomUUID, createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CanvasObject } from "../src/document";

export async function dataFixture(
  todo: string,
  browser: Browser,
  request: APIRequestContext,
  prepare?: (object: CanvasObject) => CanvasObject[],
) {
  const run = process.env.WA_OBJECT_UX_RUN!;
  const fixture = JSON.parse(await readFile(join(run, "fixture.json"), "utf8"));
  const state = JSON.parse(
    await readFile(join(run, "owner-state.json"), "utf8"),
  );
  const authOf = (state: any) =>
    JSON.parse(
      state.origins
        .flatMap((entry: any) => entry.localStorage)
        .find((entry: any) => entry.name === "workanything.auth.v1").value,
    );
  const owner = authOf(state),
    headers = { Authorization: `Bearer ${owner.token}` },
    origin = new URL(fixture.url).origin;
  const source = await (
    await request.get(`/api/canvases/${fixture.canvasId}`, { headers })
  ).json();
  const id = fixture.cases.find((item: any) => item.todo === todo).id;
  const original = structuredClone(
    source.objects.find((item: CanvasObject) => item.id === id),
  );
  const objects = prepare ? prepare(original) : [original];
  const related: CanvasObject = {
    id: "data-related",
    kind: "sticky",
    title: "데이터 평가 관련 메모",
    text: "참조 원문은 그대로 보존",
    x: original.x + 1400,
    y: original.y,
    width: 220,
    height: 200,
    z: 99,
    color: "#fff1a8",
    data: {},
    contentVersion: 1,
  };
  objects.push(related);
  const response = await request.post(
    `/api/projects/${fixture.projectId}/canvases`,
    { headers, data: { title: `${todo} · 데이터 상세 UX` } },
  );
  expect(response.ok()).toBe(true);
  const { canvas } = await response.json();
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
  await command(objects.map((object) => ({ type: "create", object })));
  const contexts: BrowserContext[] = [];
  const open = async (state: any) => {
    const auth = authOf(state),
      context = await browser.newContext({
        storageState: state,
        viewport: { width: 1440, height: 1000 },
      });
    contexts.push(context);
    await context.addInitScript(
      ({ auth, origin }) =>
        localStorage.setItem(
          "workanything.auth.v1",
          JSON.stringify({ ...auth, scope: "team", serverUrl: origin }),
        ),
      { auth, origin },
    );
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    await page.goto(
      `${origin}/#${new URLSearchParams({ canvas: canvas.id, server: origin })}`,
    );
    await expect(page.locator(".save-status:visible")).toContainText(
      "팀 서버에 동기화됨",
    );
    return page;
  };
  const page = await open(state),
    target = (targetPage = page) =>
      targetPage.locator(`[data-object-id="${original.id}"]:visible`);
  const reveal = async (targetPage = page, id = original.id) => {
    await targetPage.evaluate(
      (id) =>
        window.dispatchEvent(
          new CustomEvent("workanything:reveal-object", { detail: { id } }),
        ),
      id,
    );
    const object = objects.find((item) => item.id === id);
    if (object) {
      const option = targetPage.getByRole("option", {
        name: object.title,
        exact: true,
      });
      if (await option.isVisible()) await option.click();
    }
    await expect(
      targetPage.locator(`[data-object-id="${id}"]:visible`),
    ).toBeVisible();
  };
  await reveal();
  const report = {
    todo,
    stage: "initial",
    status: "running",
    checks: [] as string[],
    screenshots: [] as string[],
    views: [] as {
      file: string;
      width: number;
      height: number;
      deviceScaleFactor: number;
      canvasZoom: string;
    }[],
    source: {
      helperSha256: createHash("sha256")
        .update(
          await readFile(new URL("./objectUxDataFixture.ts", import.meta.url)),
        )
        .digest("hex"),
      testSha256: createHash("sha256")
        .update(
          await readFile(new URL("./object-data-ux.e2e.ts", import.meta.url)),
        )
        .digest("hex"),
    },
    canvasId: canvas.id,
    sourceCanvasId: fixture.canvasId,
    environment: {
      browser: browser.version(),
      viewport: page.viewportSize(),
      deviceScaleFactor: await page.evaluate(() => devicePixelRatio),
    },
    error: "",
  };
  const shots = join(run, "data-screenshots");
  await mkdir(shots, { recursive: true });
  const capture = async (name: string, targetPage = page) => {
    const file = `${todo.toLowerCase()}-${name}.png`;
    await targetPage.screenshot({ path: join(shots, file) });
    report.screenshots.push(file);
    report.views.push({
      file,
      ...targetPage.viewportSize()!,
      deviceScaleFactor: await targetPage.evaluate(() => devicePixelRatio),
      canvasZoom: await targetPage.locator(".zoom-value:visible").innerText(),
    });
  };
  const read = async () => {
    const result = await request.get(`/api/canvases/${canvas.id}`, { headers });
    expect(result.ok()).toBe(true);
    return result.json();
  };
  const current = async () =>
    ((await read()).objects as CanvasObject[]).find(
      (item) => item.id === original.id,
    )!;
  const saved = async (targetPage = page) =>
    expect(targetPage.locator(".save-status:visible")).toContainText(
      "팀 서버에 동기화됨",
    );
  const memberState = JSON.parse(
      await readFile(join(run, "member-state.json"), "utf8"),
    ),
    member = authOf(memberState);
  const role = async (value: string) =>
    expect(
      (
        await request.post(`/api/projects/${fixture.projectId}/members`, {
          headers,
          data: { email: member.user.email, role: value },
        })
      ).ok(),
    ).toBe(true);
  const peer = async () => {
    await role("editor");
    const other = await open(memberState);
    await reveal(other);
    return other;
  };
  const editText = async (text: string, targetPage = page) => {
    const editor = target(targetPage).locator(
      '.cm-content[contenteditable="true"]',
    );
    await editor.click();
    await editor.press("ControlOrMeta+A");
    await targetPage.keyboard.insertText(text);
    await saved(targetPage);
  };
  const finish = async (error?: unknown) => {
    if (error) {
      report.status = "failed";
      report.error = error instanceof Error ? error.message : String(error);
      await capture("failure").catch(() => {});
    } else {
      report.status = "passed";
      report.stage = "completed";
    }
    await writeFile(
      join(run, `data-${todo.toLowerCase()}.json`),
      JSON.stringify(report, null, 2) + "\n",
      { flag: "wx" },
    );
    for (const context of contexts) await context.close();
  };
  return {
    run,
    page,
    owner,
    member,
    related,
    original,
    objects,
    target,
    reveal,
    read,
    current,
    saved,
    peer,
    role,
    capture,
    editText,
    command,
    report,
    finish,
  };
}
