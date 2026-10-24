import {
  _electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import {
  createServer,
  preview,
  type ViteDevServer,
  type PreviewServer,
} from "vite";
import { createServer as tcpServer } from "node:net";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolve, join } from "node:path";
import { TEST_RUN_DIR } from "./artifacts";
import type { CheckoutSaved } from "../src/canvasIdeCheckout";

const exec = promisify(execFile);
type OwnerObject = {
  id: string;
  kind: string;
  text: string;
  data: {
    ideFile?: { path: string; assetRef?: string; projectId: string };
    [key: string]: unknown;
  };
};
type OwnerDocument = { objects: OwnerObject[] };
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
            call(action: string, payload: unknown): Promise<unknown>;
          };
        }
      ).workanythingPersonal.call(action, payload),
    { action, payload },
  ) as Promise<T>;
}
async function freePort() {
  const server = tcpServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const port = (server.address() as { port: number }).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}
const digest = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

test("실제 Electron checkout: 승인·Git 원문·UTF8/바이너리 가져오기·선택 CAS·충돌·기존 worktree·재열기", async () => {
  test.skip(
    process.env.WA_ELECTRON_E2E !== "1",
    "실제 Electron 명시 실행용 검사입니다.",
  );
  test.setTimeout(180000);
  const root = resolve(import.meta.dirname, "../../.."),
    directory = join(TEST_RUN_DIR, "ide-checkout-electron"),
    fixture = join(directory, "frozen-runtime"),
    profile = join(directory, "profile"),
    approved = join(directory, "approved"),
    repo = join(approved, "repo"),
    worktree = join(approved, "feature");
  await mkdir(join(fixture, "target/debug"), { recursive: true });
  await mkdir(join(fixture, "apps/web"), { recursive: true });
  await cp(join(root, "apps/desktop"), join(fixture, "apps/desktop"), {
    recursive: true,
    filter: (path) =>
      !/(?:^|\/)(?:node_modules|resources|dist)(?:\/|$)/.test(path),
  });
  await cp(
    join(root, "target/debug/wa-server"),
    join(fixture, "target/debug/wa-server"),
  );
  await cp(join(root, "target/debug/wa"), join(fixture, "target/debug/wa"));
  await cp(join(root, "skills"), join(fixture, "skills"), { recursive: true });
  await mkdir(join(repo, "src"), { recursive: true });
  await mkdir(profile, { recursive: true });
  await writeFile(
    join(profile, "desktop.json"),
    JSON.stringify({
      mode: "local",
      runtimeRoot: approved,
      runtimeEnabled: false,
    }),
    { flag: "wx" },
  );
  const original = Buffer.from("\uFEFFexport const value = 1;\r\n"),
    binary = Buffer.from([0, 1, 127, 128, 255]);
  await writeFile(join(repo, "src/main.js"), original);
  await writeFile(join(repo, "blob.bin"), binary);
  await writeFile(join(repo, "user-dirty.txt"), "tracked baseline\n");
  const git = async (...args: string[]) =>
    (
      await exec("git", args, {
        cwd: repo,
        env: {
          ...process.env,
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_TERMINAL_PROMPT: "0",
        },
      })
    ).stdout.trim();
  await git("init", "-b", "main");
  await git("config", "user.name", "Checkout Fixture");
  await git("config", "user.email", "checkout-fixture@example.test");
  await git("add", ".");
  await git(
    "-c",
    "core.hooksPath=/dev/null",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-m",
    "isolated checkout fixture",
  );
  await git("worktree", "add", "-b", "feature", worktree);
  await writeFile(join(repo, "user-dirty.txt"), "user dirty stays\n");
  await writeFile(join(repo, "untracked.txt"), "untracked stays\n");
  const head = await git("rev-parse", "HEAD"),
    beforeStatus = await git("status", "--short");
  const frozen = Object.fromEntries(
    await Promise.all(
      [
        "apps/desktop/main.cjs",
        "apps/desktop/gateway.cjs",
        "apps/desktop/personal-preload.cjs",
        "target/debug/wa",
        "target/debug/wa-server",
      ].map(async (path) => [
        path,
        digest(await readFile(join(fixture, path))),
      ]),
    ),
  );
  const sources = [
    "crates/wa-server/src/runtime.rs",
    "crates/wa-server/src/runtime_tests.rs",
    "apps/web/src/canvasIdeCheckout.ts",
    "apps/web/src/canvasIdeCheckoutStore.ts",
    "apps/web/src/CanvasIdeCheckoutPanel.tsx",
    "apps/web/src/CanvasIdePanel.tsx",
    "apps/web/tests/canvas-ide-checkout-electron.e2e.ts",
  ];
  const sourceSha256AtStart = Object.fromEntries(
    await Promise.all(
      sources.map(async (path) => [
        path,
        digest(await readFile(join(root, path))),
      ]),
    ),
  );
  await writeFile(
    join(directory, "frozen-source.json"),
    JSON.stringify({ frozen, sourceSha256AtStart }, null, 2) + "\n",
    { flag: "wx" },
  );
  const hook = join(directory, "hide-own-window.cjs");
  await writeFile(
    hook,
    `const { BrowserWindow, app } = require("electron");\nBrowserWindow.prototype.show = function () { this.webContents.setBackgroundThrottling(false); };\napp.on("browser-window-created", (_event, window) => window.webContents.setBackgroundThrottling(false));\n`,
    { flag: "wx" },
  );
  let vite: ViteDevServer | undefined,
    production: PreviewServer | undefined,
    app: ElectronApplication | undefined;
  const logs: string[] = [],
    errors: string[] = [],
    evidence: Record<string, unknown> = {};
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
    const electron = await _electron.launch({
      args: ["-r", hook, join(fixture, "apps/desktop")],
      cwd: fixture,
      env,
      timeout: 30000,
    });
    electron
      .process()
      .stdout?.on("data", (bytes) => logs.push(bytes.toString()));
    electron
      .process()
      .stderr?.on("data", (bytes) => logs.push(bytes.toString()));
    const page = await electron.firstWindow();
    page.on("pageerror", (error) => errors.push(error.message));
    await expect(
      page.getByRole("heading", { name: "개인 작업", exact: true }),
    ).toBeVisible({ timeout: 30000 });
    return { electron, page };
  };
  try {
    if (process.env.WA_CHECKOUT_PRODUCTION === "1") {
      const marker = await readFile(
        join(root, "apps/web/dist/.workanything-build.json"),
      );
      evidence.productionBuildMarker = JSON.parse(marker.toString());
      evidence.productionBuildMarkerSha256 = digest(marker);
      production = await preview({
        root: join(root, "apps/web"),
        configFile: join(root, "apps/web/vite.config.ts"),
        preview: { host: "127.0.0.1", port: 0, strictPort: false },
      });
      const address = production.httpServer.address();
      if (!address || typeof address === "string")
        throw Error("production 웹 포트가 없습니다.");
      origin = `http://127.0.0.1:${address.port}`;
    } else {
      vite = await createServer({
        root: join(root, "apps/web"),
        cacheDir: join(directory, "vite-cache"),
        server: {
          host: "127.0.0.1",
          port: await freePort(),
          strictPort: true,
          hmr: false,
          watch: null,
        },
      });
      await vite.listen();
      origin = vite.resolvedUrls!.local[0].replace(/\/$/, "");
    }
    let launched = await launch();
    app = launched.electron;
    let page = launched.page;
    await page.locator(".personal-recent-grid button").first().click();
    const canvas = page.locator('.dock-canvas-slot[data-active="true"]');
    const canvasId = (await canvas.getAttribute("data-canvas-id"))!;
    await canvas
      .getByRole("button", { name: "프로젝트 파일 추가", exact: true })
      .click();
    await canvas
      .getByRole("button", { name: "모두 보기", exact: true })
      .click();
    let panel = canvas
      .getByTestId("object-ide-project")
      .locator(".canvas-ide-panel");
    await panel
      .getByRole("button", { name: "개인 Git checkout 연결·비교", exact: true })
      .click();
    let checkout = panel.locator(".ide-checkout-panel");
    await checkout
      .getByRole("button", { name: "기기 owner 확인·연결", exact: true })
      .click();
    await expect(checkout.getByRole("alert")).toBeVisible();
    expect(await readFile(join(repo, "src/main.js"))).toEqual(original);
    await checkout
      .getByRole("button", { name: "기기 실행 설정 열기", exact: true })
      .click();
    const settings = await expect
      .poll(async () =>
        (await app!.windows())
          .find((window) => window.url().endsWith("settings.html"))
          ?.url(),
      )
      .toBeTruthy();
    void settings;
    const settingsPage = (await app.windows()).find((window) =>
      window.url().endsWith("settings.html"),
    )!;
    await settingsPage
      .getByRole("button", { name: "내 기기의 개인 실행 승인", exact: true })
      .click();
    await expect(settingsPage.locator("#disable-runtime")).toBeEnabled();
    await settingsPage.close();
    await checkout
      .getByRole("button", { name: "기기 owner 확인·연결", exact: true })
      .click();
    await expect(
      checkout.getByLabel("checkout 작업 공간", { exact: true }),
    ).toBeVisible();
    const attach = async (id: string, path: string) => {
      await checkout
        .getByText("다른 승인된 checkout 또는 기존 worktree 폴더 연결", {
          exact: true,
        })
        .click();
      await checkout
        .getByLabel("새 checkout 작업 공간 ID", { exact: true })
        .fill(id);
      await checkout
        .getByLabel("checkout 기기 폴더 경로", { exact: true })
        .fill(path);
      await checkout
        .getByRole("button", { name: "이 폴더 연결하고 열기", exact: true })
        .click();
      await expect(
        checkout.getByRole("button", {
          name: "현재 폴더 다시 읽기",
          exact: true,
        }),
      ).toBeVisible();
    };
    await attach("checkout-a", repo);
    const read = async (path: string) => {
      await checkout
        .getByLabel("checkout 상대 파일 경로", { exact: true })
        .fill(path);
      await checkout
        .getByRole("button", { name: "이 파일 명시적으로 읽기", exact: true })
        .click();
      await expect(
        checkout.getByText(`선택한 checkout 원문 · ${path}`, { exact: true }),
      ).toBeVisible();
    };
    await read("src/main.js");
    await checkout
      .getByLabel("checkout 가져올 관리형 경로", { exact: true })
      .fill("src/main.js");
    await checkout
      .getByRole("button", {
        name: "선택 파일을 새 관리형 사본으로 가져오기",
        exact: true,
      })
      .click();
    await expect(
      panel.locator('.ide-file-list button[title="src/main.js"]'),
    ).toBeVisible();
    await expect
      .poll(async () =>
        (
          await call<OwnerDocument>(page, "readDocument", { id: canvasId })
        ).objects.some((object) => object.data.ideFile?.path === "src/main.js"),
      )
      .toBe(true);
    const imported = await call<OwnerDocument>(page, "readDocument", {
      id: canvasId,
    });
    const sourceFile = imported.objects.find(
      (object) => object.data.ideFile?.path === "src/main.js",
    )!;
    expect(Buffer.from(sourceFile.text)).toEqual(original);
    expect(await readFile(join(repo, "src/main.js"))).toEqual(original);
    await read("blob.bin");
    await checkout
      .getByLabel("checkout 가져오기 인코딩", { exact: true })
      .selectOption("binary");
    await checkout
      .getByLabel("checkout 가져올 관리형 경로", { exact: true })
      .fill("assets/copy.bin");
    await checkout
      .getByRole("button", {
        name: "선택 파일을 새 관리형 사본으로 가져오기",
        exact: true,
      })
      .click();
    await expect(
      panel.locator('.ide-file-list button[title="assets/copy.bin"]'),
    ).toBeVisible();
    await expect
      .poll(async () =>
        (
          await call<OwnerDocument>(page, "readDocument", { id: canvasId })
        ).objects.some(
          (object) => object.data.ideFile?.path === "assets/copy.bin",
        ),
      )
      .toBe(true);
    const importedBinary = await call<OwnerDocument>(page, "readDocument", {
      id: canvasId,
    });
    const binaryFile = importedBinary.objects.find(
      (object) => object.data.ideFile?.path === "assets/copy.bin",
    )!;
    const asset = await call<{ base64: string }>(page, "readPersonalAsset", {
      url: binaryFile.data.ideFile!.assetRef!,
    });
    expect(Buffer.from(asset.base64, "base64")).toEqual(binary);
    const editDigit = async (from: string, to: string) => {
      await panel.locator('.ide-file-list button[title="src/main.js"]').click();
      const source = panel.getByLabel("src/main.js 파일 원문", { exact: true });
      await source.click();
      await source.press("ControlOrMeta+Home");
      const content = (
        await call<OwnerDocument>(page, "readDocument", { id: canvasId })
      ).objects.find((object) => object.id === sourceFile.id)!.text;
      for (let i = 0; i < content.indexOf(from); i++)
        await source.press("ArrowRight");
      await source.press("Delete");
      await page.keyboard.insertText(to);
      await panel
        .getByRole("button", { name: "지금 저장", exact: true })
        .click();
      await expect
        .poll(
          async () =>
            (
              await call<OwnerDocument>(page, "readDocument", { id: canvasId })
            ).objects.find((object) => object.id === sourceFile.id)!.text,
        )
        .toContain(`= ${to};`);
    };
    const prepare = async () => {
      await checkout
        .getByLabel("checkout 반영할 관리형 파일", { exact: true })
        .selectOption(sourceFile.id);
      await checkout
        .getByRole("button", {
          name: "양쪽 원문·SHA·Git 문맥 고정해서 비교",
          exact: true,
        })
        .click();
    };
    const applyLast = async () => {
      await checkout
        .getByLabel("src/main.js 반영 선택", { exact: true })
        .last()
        .check();
      await checkout
        .getByLabel("선택 checkout 파일 반영 확인", { exact: true })
        .check();
      await checkout
        .getByRole("button", {
          name: "확인한 선택 파일만 checkout에 반영",
          exact: true,
        })
        .click();
    };
    await editDigit("1", "2");
    await prepare();
    await expect(checkout.locator(".checkout-review")).toHaveCount(1);
    await applyLast();
    await expect(checkout.locator(".checkout-receipts")).toContainText(
      "반영 성공",
    );
    const expectedWritten = Buffer.from("\uFEFFexport const value = 2;\r\n");
    expect(await readFile(join(repo, "src/main.js"))).toEqual(expectedWritten);
    await editDigit("2", "3");
    await expect(
      checkout.getByLabel("src/main.js 반영 선택", { exact: true }).first(),
    ).toBeDisabled();
    await prepare();
    await expect(checkout.locator(".checkout-review")).toHaveCount(2);
    const external = Buffer.from("external editor preserved\r\n");
    await writeFile(join(repo, "src/main.js"), external);
    await applyLast();
    await expect(checkout.locator(".checkout-receipts")).toContainText(
      "반영 거부",
    );
    expect(await readFile(join(repo, "src/main.js"))).toEqual(external);
    const auth = await call<{ user: { id: string } }>(page, "personalAuth");
    const privateKey = `ide-checkout.v1.personal.${encodeURIComponent(auth.user.id)}.${canvasId}.${sourceFile.data.ideFile!.projectId}`;
    const privateBefore = await call<CheckoutSaved>(
      page,
      "getPersonalTransfer",
      { key: privateKey },
    );
    expect(privateBefore.receipts.map((receipt) => receipt.state)).toEqual([
      "applied",
      "refused",
    ]);
    expect(
      Buffer.from(privateBefore.reviews[0].disk!.base64, "base64"),
    ).toEqual(original);
    expect(
      Buffer.from(privateBefore.reviews[1].disk!.base64, "base64"),
    ).toEqual(expectedWritten);
    expect(
      Buffer.from(privateBefore.reviews[1].source.base64, "base64"),
    ).toEqual(Buffer.from("\uFEFFexport const value = 3;\r\n"));
    expect(JSON.stringify(privateBefore)).not.toContain(approved);
    evidence.privateReviewBeforeRestart = privateBefore;
    await checkout
      .getByText("Git HEAD·브랜치·작업 상태·diff 조회", { exact: true })
      .click();
    await checkout
      .getByRole("button", { name: "HEAD ↔ 현재 worktree diff", exact: true })
      .click();
    await expect(
      checkout
        .locator(".checkout-patch")
        .filter({ hasText: "external editor preserved" })
        .first(),
    ).toBeVisible();
    await page.screenshot({
      path: join(directory, "checkout-conflict-receipts.png"),
    });
    // Existing worktree was created only by fixture setup. Product selects its directory.
    const attachSummary = checkout.getByText(
      "다른 승인된 checkout 또는 기존 worktree 폴더 연결",
      { exact: true },
    );
    const attachDetails = attachSummary.locator("..");
    if ((await attachDetails.getAttribute("open")) === null)
      await attachSummary.click();
    await checkout
      .getByLabel("새 checkout 작업 공간 ID", { exact: true })
      .fill("checkout-feature");
    await checkout
      .getByLabel("checkout 기기 폴더 경로", { exact: true })
      .fill(worktree);
    await checkout
      .getByRole("button", { name: "이 폴더 연결하고 열기", exact: true })
      .click();
    await checkout
      .getByRole("button", { name: "현재 상태·HEAD", exact: true })
      .click();
    await expect(checkout.locator(".checkout-patch").last()).toContainText(
      "feature",
    );
    expect(await readFile(join(worktree, "src/main.js"))).toEqual(original);
    const finalDocument = await call<OwnerDocument>(page, "readDocument", {
      id: canvasId,
    });
    expect(JSON.stringify(finalDocument)).not.toContain(approved);
    expect(JSON.stringify(finalDocument)).not.toMatch(
      /deviceKey|expectedSha256|checkout-a/,
    );
    expect(await git("rev-parse", "HEAD")).toBe(head);
    expect(await readFile(join(repo, "user-dirty.txt"), "utf8")).toBe(
      "user dirty stays\n",
    );
    expect(await readFile(join(repo, "untracked.txt"), "utf8")).toBe(
      "untracked stays\n",
    );
    const title = (await page.locator(".canvas-title").innerText()).trim();
    await app.close();
    app = undefined;
    launched = await launch();
    app = launched.electron;
    page = launched.page;
    await page
      .locator(".personal-recent-grid")
      .getByRole("button", { name: title, exact: true })
      .click();
    panel = page
      .locator('.dock-canvas-slot[data-active="true"]')
      .getByTestId("object-ide-project")
      .locator(".canvas-ide-panel");
    await panel
      .getByRole("button", { name: "개인 Git checkout 연결·비교", exact: true })
      .click();
    checkout = panel.locator(".ide-checkout-panel");
    await expect(checkout.getByRole("status")).toContainText("다시 승인");
    await expect(checkout.locator(".checkout-review")).toHaveCount(2);
    await expect(
      checkout.getByLabel("checkout 상대 파일 경로", { exact: true }),
    ).toHaveCount(0);
    await expect(
      checkout.getByLabel("src/main.js 반영 선택", { exact: true }).last(),
    ).toBeDisabled();
    const privateAfter = await call<CheckoutSaved>(
      page,
      "getPersonalTransfer",
      { key: privateKey },
    );
    expect(privateAfter.reviews).toEqual(privateBefore.reviews);
    expect(privateAfter.receipts).toEqual(privateBefore.receipts);
    evidence.privateReviewAfterRestart = privateAfter;
    expect(await readFile(join(repo, "src/main.js"))).toEqual(external);
    await checkout
      .getByRole("button", { name: "기기 실행 설정 열기", exact: true })
      .click();
    await expect
      .poll(async () =>
        (await app!.windows())
          .find((window) => window.url().endsWith("settings.html"))
          ?.url(),
      )
      .toBeTruthy();
    const revoke = (await app.windows()).find((window) =>
      window.url().endsWith("settings.html"),
    )!;
    await revoke
      .getByRole("button", { name: "개인 실행 해제·종료", exact: true })
      .click();
    await revoke.close();
    await checkout
      .getByRole("button", { name: "기기 owner 확인·연결", exact: true })
      .click();
    await expect(checkout.getByRole("alert")).toBeVisible();
    expect(await readFile(join(repo, "src/main.js"))).toEqual(external);
    await page.screenshot({
      path: join(directory, "checkout-reopen-paused.png"),
    });
    const after = await call<OwnerDocument>(page, "readDocument", {
      id: canvasId,
    });
    expect(
      after.objects.filter((object) => object.kind === "ide-file"),
    ).toEqual(
      finalDocument.objects.filter((object) => object.kind === "ide-file"),
    );
    evidence.completedAt = new Date().toISOString();
    evidence.canvasId = canvasId;
    evidence.beforeStatus = beforeStatus;
    evidence.afterStatus = await git("status", "--short");
    evidence.head = head;
    evidence.binaryBase64 = asset.base64;
    evidence.documentAfter = after;
    evidence.versions = await app.evaluate(() => process.versions);
    evidence.scope = `actual ${production ? "production bundle" : "Vite source web"} in Electron, frozen native binaries and Desktop sources, isolated approval/profile and actual Git filesystem; no multiuser UI assertion`;
    if (production)
      expect(
        digest(
          await readFile(join(root, "apps/web/dist/.workanything-build.json")),
        ),
      ).toBe(evidence.productionBuildMarkerSha256);
    evidence.frozen = frozen;
    evidence.sourceSha256AtStart = sourceSha256AtStart;
    evidence.sourceSha256AtEnd = Object.fromEntries(
      await Promise.all(
        sources.map(async (path) => [
          path,
          digest(await readFile(join(root, path))),
        ]),
      ),
    );
    expect(errors).toEqual([]);
  } finally {
    await app?.close();
    await vite?.close();
    if (production)
      await new Promise<void>((resolve, reject) =>
        production!.httpServer.close((error) =>
          error ? reject(error) : resolve(),
        ),
      );
    await writeFile(
      join(directory, "result.json"),
      JSON.stringify(evidence, null, 2) + "\n",
      { flag: "wx" },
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
