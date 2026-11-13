import { _electron as electron, expect } from "@playwright/test";
import { preview } from "vite";
import {
  mkdir,
  writeFile,
  readFile,
  copyFile,
  stat,
  chmod,
} from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import assert from "node:assert/strict";
const run = promisify(execFile),
  root = process.cwd();
const output = path.join(
  root,
  ".analysis/local-project-files",
  `${Date.now()}`,
);
await mkdir(output, { recursive: true });
const source = path.join(output, "source");
await mkdir(source);
await writeFile(path.join(source, "기획.md"), "# 연결 원본\n");
const file = path.join(output, "서비스 기획.wa"),
  copy = path.join(output, "사본.wa"),
  moved = path.join(output, "이동한 프로젝트.wa");
const web = await preview({
  root: path.join(root, "apps/web"),
  configFile: path.join(root, "apps/web/vite.config.ts"),
  preview: { host: "127.0.0.1", port: 0, strictPort: false },
});
const checks = [],
  errors = [];
let app,
  page,
  failed = false;
const launch = async (profile) => {
  app = await electron.launch({
    args: [path.join(root, "apps/desktop/main.cjs")],
    env: {
      ...process.env,
      WA_DESKTOP_DEV_URL: web.resolvedUrls.local[0],
      WA_DESKTOP_DEV_PROFILE: profile,
      WA_DESKTOP_TEST_MODE: "1",
    },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(30000);
  page.on("pageerror", (e) => errors.push(e.message));
  await expect(
    page.getByRole("heading", { name: "프로젝트", exact: true }),
  ).toBeVisible({ timeout: 60000 });
};
const choose = async (file, folder = false) =>
  app.evaluate(
    ({ dialog }, value) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [value.file],
      });
      dialog.showSaveDialog = async () => ({
        canceled: false,
        filePath: value.file,
      });
    },
    { file, folder },
  );
const add = async (name) => {
  await page.locator('summary[aria-label="프로젝트 추가"]').first().click();
  await page.getByRole("button", { name, exact: true }).click();
};
const call = (action, payload = {}) =>
  page.evaluate(
    ({ action, payload }) => window.workanythingPersonal.call(action, payload),
    { action, payload },
  );
const project = async (file) =>
  (await call("listProjectFiles")).find((r) => r.path === file);
const workspace = async (record) =>
  call("readPersonalWorkspace", { projectSession: record.session });
const back = async () => {
  await page
    .getByRole("button", { name: "문서함으로", exact: true })
    .first()
    .click();
  await page.getByRole("button", { name: "프로젝트", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "프로젝트", exact: true }),
  ).toBeVisible();
};
try {
  const profile = path.join(output, "profile");
  await launch(profile);
  await app.evaluate(({ dialog }) => {
    dialog.showSaveDialog = async () => ({ canceled: true });
  });
  await add("새 프로젝트 파일…");
  assert.equal((await call("listProjectFiles")).length, 0);
  checks.push("native cancel: no file/recent created");
  await choose(file);
  await add("새 프로젝트 파일…");
  await expect(page.locator(".canvas-surface")).toBeVisible();
  const record = await project(file),
    ws = await workspace(record),
    canvas = ws.canvases[0].id;
  await page
    .getByRole("button", { name: "첫 포스트잇 추가", exact: true })
    .click();
  const sticky = page.getByTestId("object-sticky").first();
  await sticky.dblclick();
  const editor = sticky.getByRole("textbox").first();
  await editor.click();
  await page.keyboard.insertText("프로젝트 파일 한글 편집");
  await page.keyboard.press("ControlOrMeta+s");
  await expect
    .poll(async () =>
      JSON.stringify(
        (
          await call("readDocument", {
            id: canvas,
            projectSession: record.session,
          })
        ).objects,
      ),
    )
    .toContain("프로젝트 파일 한글 편집");
  const asset = await call("putPersonalAsset", {
    canvasId: canvas,
    name: "attachment.txt",
    mime: "text/plain",
    base64: Buffer.from("첨부 원문").toString("base64"),
    projectSession: record.session,
  });
  await call("createPersonalCanvas", {
    projectId: record.projectId,
    title: "화면 설계",
    projectSession: record.session,
  });
  await call("createPersonalCanvas", {
    projectId: record.projectId,
    title: "회의 메모",
    projectSession: record.session,
  });
  await choose(source, true);
  const folder = await page.evaluate(
    async ({ project, session }) =>
      window.workanythingPersonal.projectFiles("attach", {
        project,
        projectSession: session,
      }),
    { project: record.projectId, session: record.session },
  );
  await page.evaluate(
    async (p) => window.workanythingPersonal.projectFiles("bind", p),
    {
      project: record.projectId,
      projectSession: record.session,
      folderId: folder.id,
      relative: "기획.md",
    },
  );
  await back();
  const rootMenu = page.locator(
    'summary[aria-label="서비스 기획 프로젝트 메뉴"]',
  );
  await rootMenu.click();
  await rootMenu.press("Escape");
  await expect(rootMenu).toBeFocused();
  assert.equal(await rootMenu.evaluate((el) => el.parentElement.open), false);
  await page.screenshot({ path: path.join(output, "projects-desktop.png") });
  await page.locator('summary[aria-label="프로젝트 추가"]').click();
  await page.screenshot({ path: path.join(output, "project-add.png") });
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.join(output, "projects-narrow.png") });
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
    false,
  );
  await page.setViewportSize({ width: 1280, height: 800 });
  checks.push(
    "native new file → real sticky input → save; 3 canvases and attachment",
  );
  await page
    .getByRole("button", { name: new RegExp("서비스 기획") })
    .first()
    .click();
  await expect(
    page.getByRole("heading", { name: "서비스 기획", exact: true }),
  ).toBeVisible();
  await choose(copy);
  await page.locator('summary[aria-label="프로젝트 메뉴"]').click();
  await page.locator('summary[aria-label="프로젝트 메뉴"]').press("Escape");
  await expect(
    page.locator('summary[aria-label="프로젝트 메뉴"]'),
  ).toBeFocused();
  await page.locator('summary[aria-label="프로젝트 메뉴"]').click();
  await page
    .getByRole("button", { name: "다른 이름으로 저장…", exact: true })
    .click();
  const copied = await project(copy);
  assert.notEqual(copied.session, record.session);
  await call("renamePersonalCanvas", {
    id: canvas,
    title: "사본만 변경",
    projectSession: copied.session,
  });
  await call("openRecentProject", { session: record.session });
  assert.notEqual(
    (await workspace(record)).canvases.find((c) => c.id === canvas).title,
    "사본만 변경",
  );
  checks.push("save as: independent copy with preserved internal IDs");
  const result = await run(
    path.join(root, "target/debug/wa"),
    [
      "--project-file",
      file,
      "personal",
      "--data-dir",
      path.join(profile, "server"),
      "--secret-file",
      path.join(profile, "personal-owner.key"),
      "--action",
      "readPersonalWorkspace",
    ],
    { maxBuffer: 2 ** 20 },
  );
  assert.match(result.stdout, /화면 설계/);
  const originalContext = await call("readDocument", {
    id: canvas,
    projectSession: record.session,
  });
  const commandFile = path.join(output, "cli-command.json");
  const originalNote = originalContext.objects.find(
    (value) => value.kind === "sticky",
  );
  await writeFile(
    commandFile,
    JSON.stringify({
      protocolVersion: 1,
      schemaVersion: 1,
      idempotencyKey: "file-cli-edit",
      expectedRevision: originalContext.revision,
      operations: [
        {
          type: "patch",
          id: originalNote.id,
          changes: { title: "CLI 원본 수정" },
        },
      ],
    }),
  );
  await run(
    path.join(root, "target/debug/wa"),
    [
      "--local-owner",
      path.join(profile, "server"),
      "--personal-secret-file",
      path.join(profile, "personal-owner.key"),
      "--project-file",
      file,
      "apply",
      "--canvas",
      canvas,
      "--input",
      commandFile,
    ],
    { maxBuffer: 2 ** 20 },
  );
  assert.equal(
    (
      await call("readDocument", { id: canvas, projectSession: record.session })
    ).objects.find((value) => value.id === originalNote.id).title,
    "CLI 원본 수정",
  );
  assert.notEqual(
    (
      await call("readDocument", { id: canvas, projectSession: copied.session })
    ).objects.find((value) => value.id === originalNote.id).title,
    "CLI 원본 수정",
  );
  checks.push(
    "real CLI reads and edits the selected project file; same-ID copy stays unchanged",
  );
  await page.getByRole("button", { name: "프로젝트", exact: true }).click();
  await choose(source, true);
  await add("기존 폴더에서 시작…");
  await expect(page.locator(".canvas-surface")).toBeVisible();
  assert.ok((await stat(path.join(source, "workanything.wa"))).size > 0);
  await back();
  await choose(source, true);
  await add("기존 폴더에서 시작…");
  await expect(
    page.getByRole("button", { name: "새 캔버스", exact: true }).first(),
  ).toBeVisible();
  checks.push(
    "folder start: create once, next selection opens existing project",
  );
  await page.screenshot({ path: path.join(output, "canvases-desktop.png") });
  await app.close();
  app = null;
  const headless = await run(
    path.join(root, "target/debug/wa"),
    [
      "--project-file",
      file,
      "personal",
      "--data-dir",
      path.join(profile, "server"),
      "--secret-file",
      path.join(profile, "personal-owner.key"),
      "--action",
      "readPersonalWorkspace",
    ],
    { maxBuffer: 2 ** 20 },
  );
  assert.match(headless.stdout, /화면 설계/);
  checks.push(
    "app closed: real CLI starts sibling owner, reads project, closes owned process",
  );
  await copyFile(file, moved);
  await launch(path.join(output, "fresh-profile"));
  await choose(moved);
  await add("프로젝트 파일 열기…");
  const reopened = await project(moved),
    again = await workspace(reopened);
  assert.equal(again.canvases.length, 3);
  const content = await call("readDocument", {
    id: canvas,
    projectSession: reopened.session,
  });
  assert.match(JSON.stringify(content.objects), /프로젝트 파일 한글 편집/);
  assert.equal(
    (
      await call("readPersonalAsset", {
        url: asset.url,
        projectSession: reopened.session,
      })
    ).base64,
    Buffer.from("첨부 원문").toString("base64"),
  );
  const folders = await page.evaluate(
    (p) => window.workanythingPersonal.projectFiles("folders", p),
    { project: reopened.projectId, projectSession: reopened.session },
  );
  assert.equal(folders.length, 1);
  assert.equal(folders[0].disconnected, true);
  assert.equal(folders[0].location, undefined);
  checks.push(
    "closed single file → new directory/fresh profile: 3 canvases, CRDT, attachment, disconnected logical links survive",
  );
  await page.getByRole("button", { name: "템플릿…", exact: true }).click();
  await expect(page.locator(".personal-create-grid")).toBeVisible();
  for (const item of again.canvases)
    await call("deletePersonalCanvas", {
      id: item.id,
      projectSession: reopened.session,
    });
  await page.locator('summary[aria-label="프로젝트 메뉴"]').click();
  await page
    .getByRole("button", { name: "프로젝트 닫기", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "프로젝트", exact: true }),
  ).toBeVisible();
  await choose(moved);
  await add("프로젝트 파일 열기…");
  await expect(
    page
      .locator(".personal-home-section-heading")
      .getByRole("button", { name: "새 캔버스", exact: true }),
  ).toBeEnabled();
  assert.equal(await page.locator(".personal-home-empty").count(), 0);
  checks.push(
    "root/overview menu Escape restores focus; an empty project keeps direct canvas creation without obsolete instructions",
  );
  const readonly = path.join(output, "읽기 전용.wa");
  await copyFile(file, readonly);
  await chmod(readonly, 0o444);
  await page.getByRole("button", { name: "템플릿…", exact: true }).click();
  await page.locator('summary[aria-label="프로젝트 메뉴"]').click();
  await page
    .getByRole("button", { name: "프로젝트 닫기", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "프로젝트", exact: true }),
  ).toBeVisible();
  await choose(readonly);
  await add("프로젝트 파일 열기…");
  await expect(
    page
      .locator(".personal-home-section-heading")
      .getByRole("button", { name: "새 캔버스", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "템플릿…", exact: true }),
  ).toBeDisabled();
  await expect(page.locator(".personal-create-grid")).toBeHidden();
  await page.screenshot({ path: path.join(output, "readonly-project.png") });
  checks.push(
    "switching from expanded templates to a read-only file resets the expansion and disables creation",
  );
  const legacy = await call("createPersonalProject", {
    title: "기존 내부 자료",
    projectSession: null,
  });
  const legacyCanvas = await call("createPersonalCanvas", {
    projectId: legacy.id,
    title: "기존 문서",
    projectSession: null,
  });
  await call("createPersonalCanvas", {
    projectId: legacy.id,
    title: "기존 보드",
    projectSession: null,
  });
  const other = await call("createPersonalProject", {
    title: "별도 원본",
    projectSession: null,
  });
  await call("createPersonalCanvas", {
    projectId: other.id,
    title: "복사하지 않을 문서",
    projectSession: null,
  });
  await call("command", {
    id: legacyCanvas.id,
    command: {
      protocolVersion: 1,
      schemaVersion: 1,
      idempotencyKey: "legacy-fixture",
      operations: [
        {
          type: "create",
          object: {
            id: "legacy-note",
            kind: "sticky",
            x: 0,
            y: 0,
            width: 200,
            height: 120,
            text: "기존 저장 원문",
          },
        },
      ],
    },
    projectSession: null,
  });
  const legacyAsset = await call("putPersonalAsset", {
    canvasId: legacyCanvas.id,
    name: "old.txt",
    mime: "text/plain",
    base64: Buffer.from("기존 첨부").toString("base64"),
    projectSession: null,
  });
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "프로젝트", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: /기존 내부 자료/ }).click();
  await expect(
    page.getByRole("heading", { name: "기존 내부 자료", exact: true }),
  ).toBeVisible();
  const migratedPath = path.join(output, "기존 자료.wa");
  await choose(migratedPath);
  await page.locator('summary[aria-label="프로젝트 메뉴"]').click();
  await page
    .getByRole("button", { name: "프로젝트 파일로 저장…", exact: true })
    .click();
  const migrated = await project(migratedPath);
  assert.equal((await workspace(migrated)).canvases.length, 2);
  assert.match(
    JSON.stringify(
      (
        await call("readDocument", {
          id: legacyCanvas.id,
          projectSession: migrated.session,
        })
      ).objects,
    ),
    /기존 저장 원문/,
  );
  assert.equal(
    (
      await call("readPersonalAsset", {
        url: legacyAsset.url,
        projectSession: migrated.session,
      })
    ).base64,
    Buffer.from("기존 첨부").toString("base64"),
  );
  const legacySource = await call("readPersonalWorkspace", {
    projectSession: null,
  });
  assert.equal(legacySource.projects.length, 2);
  assert.equal(legacySource.canvases.length, 3);
  checks.push(
    "legacy project → file: both canvases, CRDT and attachment migrate; original and unrelated project remain intact",
  );
  assert.deepEqual(errors, []);
  await writeFile(
    path.join(output, "result.json"),
    JSON.stringify(
      {
        checks,
        errors,
        output,
        mode: "production web in development Electron host",
        platform: process.platform,
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ checks, output }, null, 2));
} catch (error) {
  failed = true;
  console.error(error);
  if (page)
    await page
      .screenshot({ path: path.join(output, "failure.png") })
      .catch(() => {});
  throw error;
} finally {
  if (app) {
    if (failed) await app.evaluate(({ app }) => app.exit(1)).catch(() => {});
    else await app.close().catch(() => {});
  }
  await new Promise((resolve) => web.httpServer.close(resolve));
}
