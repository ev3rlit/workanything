import {
  _electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import { preview, type PreviewServer } from "vite";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve, join } from "node:path";
import { TEST_RUN_DIR } from "./artifacts";

type OwnerObject = {
  id: string;
  kind: string;
  title: string;
  text: string;
  data: { ideFile?: { path: string }; [key: string]: unknown };
};
type OwnerDocument = { revision: string; objects: OwnerObject[] };
async function call<T>(
  page: Page,
  action: string,
  payload: unknown = {},
): Promise<T> {
  return page.evaluate(
    async ({ action, payload }) =>
      (
        window as unknown as {
          workanythingPersonal: {
            call: (action: string, payload: unknown) => Promise<unknown>;
          };
        }
      ).workanythingPersonal.call(action, payload),
    { action, payload },
  ) as Promise<T>;
}

test("실제 Electron: production 도킹 네 캔버스·IDE 파일/CSV 편집·개인 owner 저장과 재시작", async () => {
  test.skip(
    process.env.WA_ELECTRON_E2E !== "1",
    "실제 Electron 명시 실행용 검사입니다.",
  );
  test.setTimeout(120000);
  const root = resolve(import.meta.dirname, "../../..");
  const directory = join(TEST_RUN_DIR, "canvas-ide-electron");
  await mkdir(directory, { recursive: true });
  const profile = join(directory, "profile");
  const hook = join(directory, "hide-own-window.cjs");
  await writeFile(
    hook,
    `const { BrowserWindow, app } = require("electron");
BrowserWindow.prototype.show = function () { this.webContents.setBackgroundThrottling(false); };
app.on("browser-window-created", (_event, window) => window.webContents.setBackgroundThrottling(false));\n`,
    { flag: "wx" },
  );
  let web: PreviewServer | undefined;
  let electron: ElectronApplication | undefined;
  const logs: string[] = [],
    errors: string[] = [];
  let origin = "";
  const launch = async () => {
    const env = Object.fromEntries(
      Object.entries({
        ...process.env,
        WA_DESKTOP_DEV_URL: origin,
        WA_DESKTOP_DEV_PROFILE: profile,
        WA_DESKTOP_TEST_MODE: "1",
      }).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
    delete env.ELECTRON_RUN_AS_NODE;
    const app = await _electron.launch({
      args: ["-r", hook, join(root, "apps/desktop")],
      cwd: root,
      env,
      timeout: 30000,
    });
    app.process().stdout?.on("data", (bytes) => logs.push(bytes.toString()));
    app.process().stderr?.on("data", (bytes) => logs.push(bytes.toString()));
    const page = await app.firstWindow();
    page.on("pageerror", (error) => errors.push(error.message));
    await expect(
      page.getByRole("heading", { name: "개인 작업", exact: true }),
    ).toBeVisible({ timeout: 30000 });
    return { app, page };
  };
  try {
    const buildMarker = await readFile(
      join(root, "apps/web/dist/.workanything-build.json"),
    );
    web = await preview({
      root: join(root, "apps/web"),
      configFile: join(root, "apps/web/vite.config.ts"),
      preview: { host: "127.0.0.1", port: 0, strictPort: false },
    });
    const address = web.httpServer.address();
    if (!address || typeof address === "string")
      throw Error("production 웹 포트가 없습니다");
    origin = `http://127.0.0.1:${address.port}`;
    let launched = await launch();
    electron = launched.app;
    let page = launched.page;
    for (const [index, title] of [
      "Electron 도킹 A",
      "Electron 도킹 B",
      "Electron 도킹 C",
      "Electron 도킹 D",
    ].entries()) {
      if (index === 0)
        await page.locator(".personal-recent-grid button").first().click();
      else
        await page
          .getByRole("button", { name: "빈 캔버스로 시작", exact: true })
          .click();
      await expect(page.locator(".save-status:visible")).toContainText(
        "이 기기에 저장됨",
      );
      await page.locator(".canvas-title").click();
      await page
        .getByRole("dialog")
        .getByLabel("이름", { exact: true })
        .fill(title);
      await page.getByRole("button", { name: "저장", exact: true }).click();
      if (index < 3)
        await page.getByRole("button", { name: "문서함", exact: true }).click();
    }
    await page.getByRole("button", { name: "4분할", exact: true }).click();
    await expect(page.locator(".dock-canvas-slot:visible")).toHaveCount(4);
    await page.screenshot({ path: join(directory, "four-canvases.png") });
    const canvasId = (await page
      .locator('.dock-canvas-slot[data-active="true"]')
      .getAttribute("data-canvas-id"))!;
    const activeCanvas = page.locator(`[data-canvas-id="${canvasId}"]`);
    await activeCanvas
      .locator(".canvas-surface")
      .click({ position: { x: 30, y: 170 } });
    await page.getByText("탭·패널 배치", { exact: true }).click();
    await page
      .getByRole("button", { name: "영역 최대화·복귀", exact: true })
      .click();
    await expect(page.locator(".dock-canvas-slot:visible")).toHaveCount(1);
    await page.getByText("탭·패널 배치", { exact: true }).click();
    await activeCanvas
      .getByRole("button", { name: "프로젝트 파일 추가", exact: true })
      .click();
    const project = activeCanvas.getByTestId("object-ide-project");
    const panel = project.locator(".canvas-ide-panel");
    await expect(panel).toBeVisible();
    await activeCanvas
      .getByRole("button", { name: "모두 보기", exact: true })
      .click();
    await panel
      .getByRole("button", { name: "일반 웹 예제 파일 만들기", exact: true })
      .click();
    await expect(
      panel.locator('.ide-file-list button[title="src/catalog.js"]'),
    ).toBeVisible();
    await panel
      .locator('.ide-file-list button[title="src/catalog.js"]')
      .click();
    const source = panel.locator('.cm-content[contenteditable="true"]');
    await source.click();
    await source.press("ControlOrMeta+End");
    await page.keyboard.insertText(
      "\n// Electron 실제 파일 저장: 한글과 공통 코어\n",
    );
    await panel.getByRole("button", { name: "지금 저장", exact: true }).click();
    await expect
      .poll(
        async () =>
          (
            await call<OwnerDocument>(page, "readDocument", { id: canvasId })
          ).objects.find(
            (object) => object.data.ideFile?.path === "src/catalog.js",
          )?.text,
      )
      .toContain("Electron 실제 파일 저장");
    await panel
      .locator('.ide-file-list button[title="data/products.csv"]')
      .click();
    await panel
      .getByLabel("파일 보기 종류", { exact: true })
      .selectOption("table");
    await panel
      .getByLabel("data/products.csv 행 1 price", { exact: true })
      .fill("24000");
    await panel
      .getByLabel("data/products.csv 행 1 price", { exact: true })
      .press("Enter");
    await panel
      .getByLabel("파일 보기 종류", { exact: true })
      .selectOption("code");
    await expect(panel.locator(".cm-content")).toContainText("24000");
    await panel
      .getByLabel("프로젝트 파일 경로", { exact: true })
      .fill("docs/electron-note.txt");
    await panel.getByRole("button", { name: "새 파일", exact: true }).click();
    await panel
      .locator('.cm-content[contenteditable="true"]')
      .fill("Electron 전용 프로필의 파일 정본\n");
    await panel.getByRole("button", { name: "지금 저장", exact: true }).click();
    const before = await call<OwnerDocument>(page, "readDocument", {
      id: canvasId,
    });
    const sourceFiles = before.objects.filter(
      (object) => object.kind === "ide-file",
    );
    expect(
      sourceFiles.find(
        (object) => object.data.ideFile?.path === "data/products.csv",
      )?.text,
    ).toContain("24000");
    expect(
      sourceFiles.find(
        (object) => object.data.ideFile?.path === "docs/electron-note.txt",
      )?.text,
    ).toContain("파일 정본");
    const title = (await page.locator(".canvas-title").innerText()).trim();
    await page.screenshot({
      path: join(directory, "files-edited-before-restart.png"),
    });
    await electron.close();
    electron = undefined;
    launched = await launch();
    electron = launched.app;
    page = launched.page;
    await page
      .locator(".personal-recent-grid")
      .getByRole("button", { name: title, exact: true })
      .click();
    await expect(page.locator(".save-status:visible")).toContainText(
      "이 기기에 저장됨",
    );
    const after = await call<OwnerDocument>(page, "readDocument", {
      id: canvasId,
    });
    expect(
      after.objects.filter((object) => object.kind === "ide-file"),
    ).toEqual(sourceFiles);
    expect(
      after.objects.filter((object) => object.kind === "ide-project"),
    ).toHaveLength(1);
    expect(
      after.objects.filter((object) => object.kind === "ide-view").length,
    ).toBeGreaterThanOrEqual(5);
    await page.getByText("탭·패널 배치", { exact: true }).click();
    await page
      .getByRole("button", { name: "영역 최대화·복귀", exact: true })
      .click();
    await expect(page.locator(".dock-canvas-slot:visible")).toHaveCount(4);
    await page.screenshot({
      path: join(directory, "four-canvases-after-restart.png"),
    });
    const files = [
      "apps/web/dist/.workanything-build.json",
      "apps/desktop/main.cjs",
      "apps/desktop/personal-preload.cjs",
      "target/debug/wa-server",
      "target/debug/wa",
      "apps/web/tests/canvas-ide-electron.e2e.ts",
    ];
    const hashes = Object.fromEntries(
      await Promise.all(
        files.map(async (file) => [
          file,
          createHash("sha256")
            .update(await readFile(join(root, file)))
            .digest("hex"),
        ]),
      ),
    );
    const versions = await electron.evaluate(() => process.versions);
    expect(hashes["apps/web/dist/.workanything-build.json"]).toBe(
      createHash("sha256").update(buildMarker).digest("hex"),
    );
    await writeFile(
      join(directory, "result.json"),
      JSON.stringify(
        {
          completedAt: new Date().toISOString(),
          origin,
          profile,
          versions,
          sourceHashes: hashes,
          webBuildMarkerSha256AtStart: createHash("sha256")
            .update(buildMarker)
            .digest("hex"),
          canvasId,
          before,
          after,
          scope:
            "production web in actual Electron / isolated personal owner / file and docking only; runtime and native OS IME not exercised",
        },
        null,
        2,
      ) + "\n",
      { flag: "wx" },
    );
    expect(errors).toEqual([]);
  } finally {
    await electron?.close();
    if (web)
      await new Promise<void>((resolve, reject) =>
        web!.httpServer.close((error) => (error ? reject(error) : resolve())),
      );
    await writeFile(join(directory, "electron.log"), logs.join(""), {
      flag: "wx",
    });
    await writeFile(
      join(directory, "page-errors.json"),
      JSON.stringify(errors, null, 2),
      { flag: "wx" },
    );
  }
});
