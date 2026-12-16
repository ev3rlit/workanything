import { _electron as electron, expect } from "@playwright/test";
import { createServer } from "vite";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
const root = process.cwd();
const output = path.join(root, ".analysis/project-files", `${Date.now()}`);
const files = path.join(output, "files"),
  profile = path.join(output, "profile");
await mkdir(files, { recursive: true });
await writeFile(path.join(files, "기획.md"), "# 원본 문서\n\n외부 파일입니다.");
await writeFile(
  path.join(files, "page.html"),
  '<link rel="stylesheet" href="style.css"><h1>로컬 HTML</h1><script src="app.js"></script>',
);
await writeFile(path.join(files, "style.css"), "h1 {color: rgb(20, 60, 100)}");
await writeFile(
  path.join(files, "app.js"),
  'document.querySelector("h1").textContent += " 실행됨";',
);
await writeFile(
  path.join(files, "flow.mmd"),
  "graph LR\n  A[시작] --> B[완료]",
);
await writeFile(
  path.join(files, "code.ts"),
  "const one = 1;\r\nconst two = 2;\r\n",
);
await writeFile(path.join(files, "main.rs"), "fn main() { let value = 42; }");
await writeFile(
  path.join(files, "image.svg"),
  '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80" fill="#2559d6"/></svg>',
);
const vite = await createServer({
  root: path.join(root, "apps/web"),
  configFile: path.join(root, "apps/web/vite.config.ts"),
  server: { port: 0, strictPort: false, host: "127.0.0.1" },
});
await vite.listen();
const launch = () =>
  electron.launch({
    args: [path.join(root, "apps/desktop/main.cjs")],
    env: {
      ...process.env,
      WA_DESKTOP_DEV_URL: vite.resolvedUrls.local[0],
      WA_DESKTOP_DEV_PROFILE: profile,
      WA_DESKTOP_TEST_MODE: "1",
    },
  });
let app;
try {
  app = await launch();
  await app.evaluate(
    ({ dialog }, { files, project }) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [files],
      });
      dialog.showSaveDialog = async () => ({
        canceled: false,
        filePath: project,
      });
    },
    { files, project: path.join(output, "folder-project.wa") },
  );
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.show();
      window.focus();
    }
  });
  page.setDefaultTimeout(20000);
  const openExplorer = async () => {
    const button = page.getByRole("button", {
      name: "프로젝트 폴더",
      exact: true,
    });
    if ((await button.getAttribute("aria-expanded")) !== "true")
      await button.click();
  };
  page.on("pageerror", (e) => console.error("PAGE", e.message));
  await page.waitForLoadState("domcontentloaded");
  console.log("URL", page.url());
  await page.screenshot({ path: path.join(output, "startup.png") });
  await page
    .locator('summary[aria-label="프로젝트 추가"]')
    .click({ timeout: 60000 });
  await page
    .getByRole("button", { name: "새 프로젝트 파일…", exact: true })
    .click();
  const canvasTitle = await page.locator(".canvas-title:visible").innerText();
  await page
    .getByRole("button", { name: "오브젝트 더 보기", exact: true })
    .click();
  await page.getByRole("button", { name: "문서", exact: true }).click();
  const internal = page.getByTestId("object-markdown");
  const internalEditor = internal.getByRole("textbox", { name: "문서 본문" });
  await internalEditor.click();
  await internalEditor.press("ControlOrMeta+a");
  await page.keyboard.insertText(
    "# 내부 문서\n\n**굵게**\n\n```python\ndef greet():\n    return 'hello'\n```",
  );
  const keyword = internalEditor
    .locator("span")
    .filter({ hasText: /^def$/ })
    .last();
  await expect(keyword).toBeVisible();
  const keywordColor = await keyword.evaluate(
    (el) => getComputedStyle(el).color,
  );
  const bodyColor = await internalEditor.evaluate(
    (el) => getComputedStyle(el).color,
  );
  expect(keywordColor).not.toBe(bodyColor);
  // The formatting toolbar is portaled beside the active selection.
  const toolbar = page.getByRole("toolbar", { name: "문서 서식" });
  await internalEditor.press("ControlOrMeta+a");
  const internalMode = toolbar.getByRole("button", {
    name: "Markdown Raw 모드",
  });
  const internalHandle = await internalEditor.elementHandle();
  await internalMode.click();
  await expect(internalMode).toHaveAttribute("aria-pressed", "true");
  await expect(internalEditor).toContainText("**굵게**");
  await expect(keyword).toBeVisible();
  await expect(keyword).toHaveCSS("color", keywordColor);
  await internalEditor.press("ControlOrMeta+z");
  await expect(internalEditor).not.toContainText("내부 문서");
  await internalEditor.press("ControlOrMeta+Shift+z");
  await expect(internalEditor).toContainText("**굵게**");
  await internalMode.click();
  await expect(internalMode).toHaveAttribute("aria-pressed", "false");
  if (!(await internalHandle.evaluate((el) => el.isConnected)))
    throw Error("Mode switch recreated the internal editor");
  await page.screenshot({ path: path.join(output, "markdown-internal.png") });
  await internalEditor.press("Escape");
  await page.getByTestId("canvas-surface").press("Delete");
  await expect(internal).toHaveCount(0);
  await openExplorer();
  await page.getByRole("button", { name: "폴더 추가", exact: true }).click();
  const count = await page.locator(".canvas-object").count();
  await page.getByRole("button", { name: "새 파일", exact: true }).click();
  await page.getByRole("textbox", { name: "새 파일 이름" }).fill("새문서.txt");
  await page.getByRole("button", { name: "파일 생성", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "새문서.txt", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".canvas-object")).toHaveCount(count);
  await page
    .getByRole("button", { name: "기획.md 캔버스에 배치", exact: true })
    .click();
  const object = page.locator(".canvas-object").last();
  await expect(object).toContainText("원본 문서");
  await object.dblclick();
  const editor = object.getByRole("textbox", { name: "문서 본문" });
  await editor.press("ControlOrMeta+a");
  const mode = toolbar.getByRole("button", { name: "Markdown Raw 모드" });
  await expect(
    toolbar.getByRole("button", { name: "굵게", exact: true }),
  ).toBeVisible();
  const handle = await editor.elementHandle();
  await mode.click();
  await expect(mode).toHaveAttribute("aria-pressed", "true");
  await expect(editor).toContainText("# 원본 문서");
  await mode.click();
  if (!(await handle.evaluate((el) => el.isConnected)))
    throw Error("Mode switch recreated the file editor");
  await editor.click();
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText("# 캔버스 편집\n\n한글 저장");
  await mode.click();
  await editor.press("ControlOrMeta+z");
  await expect(editor).not.toContainText("한글 저장");
  await editor.press("ControlOrMeta+Shift+z");
  await expect(editor).toContainText("한글 저장");
  await page.screenshot({ path: path.join(output, "markdown-raw.png") });
  await expect
    .poll(() => readFile(path.join(files, "기획.md"), "utf8"))
    .toBe("# 캔버스 편집\n\n한글 저장");
  await expect(mode).toHaveAttribute("aria-pressed", "true");
  await mode.click();
  await writeFile(path.join(files, "기획.md"), "# 외부 수정\n\n갱신 확인");
  await expect(editor).toContainText("외부 수정");
  await editor.click();
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText("# 보존할 초안");
  await writeFile(path.join(files, "기획.md"), "# 충돌 원본");
  await expect(
    object.getByRole("alert").filter({ hasText: "외부에서 원본이 변경" }),
  ).toBeVisible();
  await expect(
    toolbar.getByRole("button", { name: "원본 파일 저장", exact: true }),
  ).toBeDisabled();
  await page.screenshot({ path: path.join(output, "conflict.png") });
  await page.reload();
  await page.locator(".local-project-home .project-file-open").first().click();
  await page
    .locator(".personal-recent-grid")
    .getByRole("button", { name: canvasTitle, exact: true })
    .click();
  await expect(page.locator(".linked-file")).toContainText(
    "외부에서 원본이 변경",
  );
  await page.screenshot({ path: path.join(output, "restored.png") });
  await openExplorer();
  await page
    .getByRole("button", { name: "page.html", exact: true })
    .dragTo(page.getByTestId("canvas-surface"), {
      targetPosition: { x: 140, y: 150 },
    });
  const html = page.getByTestId("object-html");
  await expect(html).toBeVisible();
  await html.getByRole("button", { name: "실행", exact: true }).click();
  const heading = html.frameLocator("iframe").locator("h1");
  await expect(heading).toHaveText("로컬 HTML 실행됨");
  await expect(heading).toHaveCSS("color", "rgb(20, 60, 100)");
  await expect(heading).toBeVisible();
  await writeFile(
    path.join(files, "style.css"),
    "h1 {color: rgb(120, 30, 40)}",
  );
  await expect(heading).toHaveCSS("color", "rgb(120, 30, 40)");
  await expect(heading).toBeVisible();
  await heading.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
  await html.locator(".linked-file-cover").dblclick();
  await expect(html.locator(".linked-file-cover")).toHaveCount(0);
  await heading.click();
  await page.keyboard.press("Escape");
  await expect(html.locator(".linked-file-cover")).toBeVisible();
  await page.screenshot({ path: path.join(output, "html.png") });
  await page.setViewportSize({ width: 430, height: 900 });
  await page.screenshot({ path: path.join(output, "narrow.png") });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByTestId("canvas-surface").press("Delete");
  await expect(page.getByTestId("object-html")).toHaveCount(0);
  await expect
    .poll(() => readFile(path.join(files, "page.html"), "utf8"))
    .toContain("로컬 HTML");
  await page.getByTestId("canvas-surface").press("ControlOrMeta+z");
  await expect(page.getByTestId("object-html")).toHaveCount(1);
  await page
    .getByRole("button", { name: "flow.mmd 캔버스에 배치", exact: true })
    .click();
  await expect(
    page.getByTestId("object-mermaid").locator("svg").last(),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "image.svg 캔버스에 배치", exact: true })
    .click();
  await expect
    .poll(() =>
      page
        .getByTestId("object-image")
        .locator("img")
        .evaluate((img) => img.naturalWidth),
    )
    .toBe(120);
  await page
    .getByRole("button", { name: "기획.md 캔버스에 배치", exact: true })
    .click();
  await expect(page.getByTestId("object-markdown")).toHaveCount(2);
  await expect(page.getByTestId("object-markdown").last()).toContainText(
    "보존할 초안",
  );
  const exited = new Promise((resolve) => app.process().once("exit", resolve));
  await page
    .getByRole("button", { name: "code.ts 캔버스에 배치", exact: true })
    .click();
  const code = page.getByTestId("object-code");
  await expect(
    code
      .locator(".cm-content span")
      .filter({ hasText: /^const$/ })
      .first(),
  ).toBeVisible();
  await code.dblclick();
  const codeEditor = code.getByRole("textbox", { name: "연결 파일 본문" });
  await codeEditor.click();
  await codeEditor.press("ControlOrMeta+End");
  await page.keyboard.insertText("// 끝");
  await expect
    .poll(() => readFile(path.join(files, "code.ts"), "utf8"))
    .toContain("// 끝");
  const codeBytes = await readFile(path.join(files, "code.ts"), "utf8");
  if (!codeBytes.includes("\r\n") || /(?<!\r)\n/.test(codeBytes))
    throw Error("CRLF preservation failed");
  await page
    .getByRole("button", { name: "main.rs 캔버스에 배치", exact: true })
    .click();
  const rust = page.getByTestId("object-code").last();
  const fn = rust
    .locator(".cm-content span")
    .filter({ hasText: /^fn$/ })
    .last();
  await expect(fn).toBeVisible();
  expect(await fn.evaluate((el) => getComputedStyle(el).color)).not.toBe(
    await rust
      .locator(".cm-content")
      .evaluate((el) => getComputedStyle(el).color),
  );
  await page.screenshot({ path: path.join(output, "code-highlight.png") });
  await expect
    .poll(() =>
      page.evaluate(() =>
        [...document.querySelectorAll("[data-wa-save-state]")].some((el) => {
          const value = JSON.parse(el.getAttribute("data-wa-save-state"));
          return (
            value.kind === "document" &&
            value.localStored &&
            value.pending === 0 &&
            !value.localError
          );
        }),
      ),
    )
    .toBe(true);
  await app.evaluate(({ app }) => app.exit(0));
  await exited;
  app = await launch();
  const reopened = await app.firstWindow();
  reopened.setDefaultTimeout(20000);
  await reopened
    .locator(".local-project-home .project-file-open")
    .first()
    .click();
  await reopened
    .locator(".personal-recent-grid")
    .getByRole("button", { name: canvasTitle, exact: true })
    .click();
  await expect(reopened.getByTestId("object-markdown")).toHaveCount(2);
  await expect(reopened.getByTestId("object-markdown").last()).toContainText(
    "보존할 초안",
  );
  console.log(
    `PASS: Electron folder/create/place/edit/external/conflict/reload ${output}`,
  );
} catch (error) {
  console.error(error);
  if (app)
    await (
      await app.firstWindow()
    )
      .screenshot({ path: path.join(output, "failure.png") })
      .catch(() => {});
  throw error;
} finally {
  if (app) await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  await vite.close();
}
