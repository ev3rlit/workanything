import {
  _electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import { writeFile } from "node:fs/promises";

const executable = process.env.WA_MARKDOWN_MINIMAL_EXECUTABLE;

test("설치된 Electron: Markdown 슬래시·선택 서식·undo·실제 종료/재실행·좁은 창", async ({}, info) => {
  test.skip(!executable, "설치된 앱 실행파일을 명시한 native 인수 전용");
  test.setTimeout(180000);
  const profile = info.outputPath("native-profile");
  const projectFile = info.outputPath("Electron 문서.wa");
  let projectSession = "",
    canvasId = "";
  const checks: string[] = [],
    errors: string[] = [];
  let app: ElectronApplication | undefined;
  let page: Page;
  let objectId = "",
    stage = "launch";
  const launch = async () => {
    const env = { ...process.env };
    for (const key of Object.keys(env))
      if (key.startsWith("WA_")) delete env[key];
    delete env.ELECTRON_RUN_AS_NODE;
    app = await _electron.launch({
      executablePath: executable!,
      args: [],
      env: {
        ...env,
        WA_DESKTOP_TEST_MODE: "1",
        WA_DESKTOP_TEST_PROFILE: profile,
      },
      timeout: 30000,
    });
    page = await app.firstWindow();
    page.setDefaultTimeout(20000);
    page.on("pageerror", (error) => errors.push(error.message));
    await page.waitForURL(/^http:\/\/127\.0\.0\.1:\d+\//);
    await expect(
      page.getByRole("heading", { name: "프로젝트", exact: true }),
    ).toBeVisible();
  };
  const input = () =>
    page.locator('.object-markdown .cm-content[aria-label="문서 본문"]');
  const tools = () =>
    page.getByRole("toolbar", { name: "문서 서식", exact: true });
  const menu = () => page.locator(".wa-markdown-slash [role=listbox]");
  const projectContext = () =>
    page.evaluate(async (file) => {
      const bridge = (
        window as unknown as {
          workanythingPersonal: {
            call: (action: string, payload?: unknown) => Promise<unknown>;
          };
        }
      ).workanythingPersonal;
      const projects = (await bridge.call("listProjectFiles")) as {
        path: string;
        session: string;
      }[];
      const record = projects.find((project) => project.path === file)!;
      const workspace = (await bridge.call("readPersonalWorkspace", {
        projectSession: record.session,
      })) as { canvases: { id: string }[] };
      return { session: record.session, canvas: workspace.canvases[0].id };
    }, projectFile);
  const source = () =>
    page.evaluate(
      async ({ id, session, canvas }) => {
        const bridge = (
          window as unknown as {
            workanythingPersonal: {
              call: (
                action: string,
                payload?: unknown,
              ) => Promise<{
                lastCanvasId: string;
                objects: { id: string; text: string }[];
              }>;
            };
          }
        ).workanythingPersonal;
        return (
          await bridge.call("readDocument", {
            id: canvas,
            projectSession: session,
          })
        ).objects.find((object) => object.id === id)?.text;
      },
      { id: objectId, session: projectSession, canvas: canvasId },
    );
  const shot = (name: string) =>
    page.screenshot({ path: info.outputPath(name + ".png") });
  try {
    await launch();
    const runtime = await app!.evaluate(({ app }) => ({
      packaged: app.isPackaged,
      executable: process.execPath,
      profile: app.getPath("userData"),
      versions: process.versions,
    }));
    expect(runtime.packaged).toBe(true);
    expect(runtime.executable).toBe(executable);
    expect(runtime.profile).toBe(profile);
    await app!.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
    }, projectFile);
    await page!.locator('summary[aria-label="프로젝트 추가"]').click();
    await page!
      .getByRole("button", { name: "새 프로젝트 파일…", exact: true })
      .click();
    await expect(
      page!.getByRole("region", { name: "편집 캔버스", exact: true }),
    ).toBeVisible();
    const project = await projectContext();
    projectSession = project.session;
    canvasId = project.canvas;
    const collapse = page!.getByRole("button", {
      name: "사이드바 접기",
      exact: true,
    });
    if (await collapse.isVisible()) await collapse.click();
    await page!
      .getByRole("button", { name: "오브젝트 더 보기", exact: true })
      .click();
    await page!.getByRole("button", { name: "문서", exact: true }).click();
    objectId = (await page!
      .locator(".object-markdown")
      .getAttribute("data-object-id"))!;
    await page!
      .locator(".object-markdown")
      .dblclick({ position: { x: 70, y: 60 } });
    await input().focus();
    await input().press("ControlOrMeta+a");
    await input().press("Backspace");
    await expect(tools()).toHaveCount(0);
    stage = "slash heading";
    await page!.keyboard.insertText("/heading");
    await expect(menu().getByRole("option")).toHaveCount(3);
    await shot("native-slash-menu");
    await input().press("ArrowDown");
    await input().press("Enter");
    await page!.keyboard.insertText(
      "Electron 미니멀 문서\n필요한 순간에만 도구를 표시합니다.",
    );
    const prose = "## Electron 미니멀 문서\n필요한 순간에만 도구를 표시합니다.";
    await expect.poll(source).toBe(prose);
    await expect(tools()).toHaveCount(0);
    checks.push(
      "packaged installed app; no idle toolbar; slash search and keyboard insertion; canonical native storage",
    );
    stage = "selection and undo";
    await input().press("Home");
    await input().press("Shift+End");
    await expect(tools()).toBeVisible();
    await shot("native-selection-tools");
    await tools().getByRole("button", { name: "굵게", exact: true }).click();
    await expect
      .poll(source)
      .toBe("## Electron 미니멀 문서\n**필요한 순간에만 도구를 표시합니다.**");
    await input().press("ControlOrMeta+z");
    await expect.poll(source).toBe(prose);
    checks.push(
      "selection-only floating formatting; real pointer bold; one undo preserves prose",
    );
    stage = "slash task and atomic undo";
    await input().press("ControlOrMeta+End");
    await page!.keyboard.insertText("\n\n/task");
    await menu()
      .getByRole("option", { name: "체크 목록", exact: true })
      .click();
    await expect.poll(source).toBe(prose + "\n\n- [ ] ");
    await input().press("ControlOrMeta+z");
    await expect.poll(source).toBe(prose + "\n\n/task");
    await input().press("ControlOrMeta+Shift+z");
    await expect.poll(source).toBe(prose + "\n\n- [ ] ");
    await page!.keyboard.insertText("Electron 확인");
    const content = prose + "\n\n- [ ] Electron 확인";
    await expect.poll(source).toBe(content);
    checks.push(
      "pointer slash task insertion; one undo restores trigger; redo restores block",
    );
    stage = "Escape and raw";
    await page!.keyboard.insertText("\n\n/코드");
    await expect(menu()).toBeVisible();
    await input().press("Escape");
    await expect(menu()).toHaveCount(0);
    await expect(input()).toBeFocused();
    await input().press("Home");
    await input().press("Shift+End");
    await input().press("Backspace");
    const preserved = content + "\n\n";
    await expect.poll(source).toBe(preserved);
    await input().press("ControlOrMeta+a");
    await tools().getByRole("button", { name: "Markdown Raw 모드" }).click();
    await expect(page!.locator('[data-markdown-mode="raw"]')).toBeVisible();
    await expect.poll(source).toBe(preserved);
    await tools().getByRole("button", { name: "Markdown Raw 모드" }).click();
    await input().press("ControlOrMeta+End");
    await input().press("Escape");
    await expect(tools()).toHaveCount(0);
    await shot("native-idle-document");
    checks.push(
      "Escape closes only slash menu first; raw roundtrip preserves Markdown; idle hides tools",
    );
    stage = "save and real restart";
    await expect(page!.locator(".save-status:visible")).toContainText(
      "이 기기에 저장됨",
    );
    await app!.close();
    app = undefined;
    await launch();
    await page!
      .locator(".project-file-open")
      .filter({ hasText: "Electron 문서" })
      .click();
    await page!
      .locator(".personal-recent-grid")
      .getByRole("button")
      .first()
      .click();
    const reopened = await projectContext();
    projectSession = reopened.session;
    canvasId = reopened.canvas;
    await expect(page!.locator(".object-markdown")).toContainText(
      "Electron 미니멀 문서",
    );
    await expect.poll(source).toBe(preserved);
    await expect(tools()).toHaveCount(0);
    await shot("native-reopened-document");
    checks.push(
      "native save acknowledgement; complete Electron process close/relaunch; exact Markdown readback",
    );
    stage = "native narrow window";
    await app!.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0];
      window.setContentSize(900, 760);
      window.show();
    });
    await expect.poll(() => page!.evaluate(() => window.innerWidth)).toBe(900);
    await page!.getByRole("button", { name: "모두 보기", exact: true }).click();
    await page!
      .locator(".object-markdown")
      .dblclick({ position: { x: 70, y: 60 } });
    await input().focus();
    await expect(input()).toHaveAttribute("contenteditable", "true");
    await expect(input()).toBeFocused();
    await input().press("ControlOrMeta+End");
    await page!.keyboard.insertText("/code");
    await expect(
      menu().getByRole("option", { name: "코드 블록", exact: true }),
    ).toBeVisible();
    const bounds = (await menu().boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(900);
    await shot("native-narrow-menu");
    await menu()
      .getByRole("option", { name: "코드 블록", exact: true })
      .click();
    await page!.keyboard.insertText("const value = 1;");
    await expect.poll(source).toBe(preserved + "```\nconst value = 1;\n```");
    checks.push(
      "actual BrowserWindow minimum 900px resize; unclipped menu; pointer code block insertion and caret",
    );
    expect(errors).toEqual([]);
    await writeFile(
      info.outputPath("native-results.json"),
      JSON.stringify(
        {
          status: "passed",
          runtime,
          profile,
          projectFile,
          projectSession,
          canvasId,
          objectId,
          checks,
          pageErrors: errors,
          finalSource: await source(),
        },
        null,
        2,
      ) + "\n",
    );
  } catch (error) {
    if (page!) await shot("native-failed").catch(() => {});
    await writeFile(
      info.outputPath("native-failure.json"),
      JSON.stringify(
        {
          status: "failed",
          stage,
          error: String(error),
          checks,
          pageErrors: errors,
        },
        null,
        2,
      ) + "\n",
    );
    throw error;
  } finally {
    await app?.close();
  }
});
