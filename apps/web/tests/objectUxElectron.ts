import {
  _electron,
  expect,
  type APIRequestContext,
  type Browser,
  type ElectronApplication,
} from "@playwright/test";
import { cp, mkdir, readFile, writeFile, chmod } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { evaluatePersonalObjects } from "./objectUxPersonal";

export async function evaluateElectronObjects(
  run: string,
  browser: Browser,
  request: APIRequestContext,
) {
  const root = resolve(new URL("../../../", import.meta.url).pathname),
    stage = join(run, "electron-app"),
    profile = join(run, "electron-profile"),
    runtimeRoot = join(run, "electron-runtime");
  await mkdir(join(stage, "resources/bin"), { recursive: true });
  await mkdir(profile);
  await mkdir(runtimeRoot);
  await chmod(profile, 0o700);
  const sources: Record<string, string> = {},
    sha = (bytes: Uint8Array) =>
      createHash("sha256").update(bytes).digest("hex");
  for (const name of [
    "package.json",
    "main.cjs",
    "policy.cjs",
    "gateway.cjs",
    "device-relay.cjs",
    "personal-preload.cjs",
    "settings-preload.cjs",
    "settings.html",
    "settings.js",
    "settings.css",
    "icon.svg",
  ]) {
    const bytes = await readFile(join(root, "apps/desktop", name));
    await writeFile(join(stage, name), bytes);
    sources[`apps/desktop/${name}`] = sha(bytes);
  }
  const buildReadyUrl = new URL("../build-ready.mjs", import.meta.url).href,
    { validateWebBuild } = await import(buildReadyUrl),
    web = await validateWebBuild(join(run, "web/dist"));
  await cp(join(run, "web/dist"), join(stage, "resources/web"), {
    recursive: true,
  });
  expect((await validateWebBuild(join(stage, "resources/web"))).sha256).toBe(
    web.sha256,
  );
  for (const name of ["wa-server", "wa"]) {
    const file = join(stage, "resources/bin", name);
    await cp(join(root, "target/debug", name), file);
    await chmod(file, 0o700);
    sources[`target/debug/${name}`] = sha(await readFile(file));
  }
  await cp(join(root, "skills"), join(stage, "resources/skills"), {
    recursive: true,
  });
  await writeFile(
    join(profile, "desktop.json"),
    JSON.stringify({ mode: "local", endpoint: "", localPort: 0, runtimeRoot }),
    { mode: 0o600 },
  );
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    WA_DESKTOP_TEST_MODE: "1",
    WA_DESKTOP_TEST_PROFILE: profile,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  for (const key of Object.keys(env))
    if (
      key.startsWith("WA_") &&
      !["WA_DESKTOP_TEST_MODE", "WA_DESKTOP_TEST_PROFILE"].includes(key)
    )
      delete env[key];
  let application: ElectronApplication | undefined,
    normalExit = false;
  const result: {
    status: string;
    webBuild: string;
    sources: Record<string, string>;
    checks: string[];
    limits: string[];
    error?: string;
    environment?: unknown;
  } = {
    status: "running",
    webBuild: web.sha256,
    sources,
    checks: [],
    limits: [
      "현재 macOS/architecture의 격리 Electron 소스 셸·production React·debug Rust owner; 설치 패키지/서명 배포 검증 아님",
      "물리 한글 IME·스크린리더는 별도 검증",
      "PTY/DB/브라우저/OS host 실제 실행은 별도 fixture 검증",
    ],
  };
  const open = async () => {
    application = await _electron.launch({
      executablePath: createRequire(import.meta.url)("electron"),
      args: [stage],
      env: Object.fromEntries(
        Object.entries(env).filter(
          (entry): entry is [string, string] => typeof entry[1] === "string",
        ),
      ),
      timeout: 30000,
    });
    const page = await application.firstWindow();
    await page.waitForURL(/^http:\/\/127\.0\.0\.1:\d+\//);
    page.setDefaultTimeout(15000);
    await expect(page.locator(".save-status:visible")).toContainText(
      "이 기기에 저장됨",
    );
    return page;
  };
  const close = async () => {
    if (!application) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        application.close(),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(Error("Electron 정상 종료 30초 제한")),
            30000,
          );
        }),
      ]);
      normalExit = true;
      application = undefined;
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    const page = await open();
    result.environment = {
      platform: process.platform,
      architecture: process.arch,
      versions: await application!.evaluate(() => process.versions),
      viewport: await page.evaluate(() => ({
        width: innerWidth,
        height: innerHeight,
        dpi: devicePixelRatio,
        screenWidth: screen.width,
        screenHeight: screen.height,
      })),
    };
    expect(
      await page.evaluate(() => localStorage.getItem("workanything.auth.v1")),
    ).toBeNull();
    result.checks.push("새 private profile·계정 생성 없이 개인 진입");
    await evaluatePersonalObjects(run, browser, request, {
      page,
      reportPrefix: "electron",
    });
    const before = await page.evaluate(async () => {
      const bridge = (
        window as unknown as {
          workanythingPersonal: {
            call: (action: string, payload?: unknown) => Promise<any>;
          };
        }
      ).workanythingPersonal;
      const workspace = await bridge.call("ensurePersonalWorkspace"),
        document = await bridge.call("readDocument", {
          id: workspace.lastCanvasId,
        }),
        assets = await bridge.call("listPersonalAssets", {
          canvasId: workspace.lastCanvasId,
        });
      return {
        canvasId: workspace.lastCanvasId,
        objectCount: document.objects.length,
        assetCount: assets.length,
      };
    });
    expect(before.objectCount).toBeGreaterThanOrEqual(98);
    expect(before.assetCount).toBeGreaterThanOrEqual(5);
    result.checks.push("실제 Rust 개인 owner에 전종·첨부 저장");
    await page.screenshot({
      path: join(run, "screenshots/electron-before-quit.png"),
    });
    await close();
    const restored = await open();
    const after = await restored.evaluate(async () => {
      const bridge = (
        window as unknown as {
          workanythingPersonal: {
            call: (action: string, payload?: unknown) => Promise<any>;
          };
        }
      ).workanythingPersonal;
      const workspace = await bridge.call("ensurePersonalWorkspace"),
        document = await bridge.call("readDocument", {
          id: workspace.lastCanvasId,
        }),
        assets = await bridge.call("listPersonalAssets", {
          canvasId: workspace.lastCanvasId,
        });
      return {
        canvasId: workspace.lastCanvasId,
        objectCount: document.objects.length,
        assetCount: assets.length,
        retained: document.objects.some(
          (o: { text: string }) =>
            o.text === "개인 전종 재열기 후 오프라인 편집",
        ),
      };
    });
    expect(after.canvasId).toBe(before.canvasId);
    expect(after.objectCount).toBe(before.objectCount);
    expect(after.assetCount).toBe(before.assetCount);
    expect(after.retained).toBe(true);
    result.checks.push(
      "실제 앱 정상 종료·동일 프로필 재실행·문서/첨부/오프라인 입력 복원",
    );
    await restored.screenshot({
      path: join(run, "screenshots/electron-reopened.png"),
    });
    result.status = "passed";
  } catch (error) {
    result.status = "failed";
    result.error = error instanceof Error ? error.message : String(error);
    if (application) {
      const page = application.windows()[0];
      if (page)
        await page
          .screenshot({ path: join(run, "screenshots/electron-failure.png") })
          .catch(() => undefined);
    }
    throw error;
  } finally {
    try {
      await close();
    } catch (error) {
      result.status = "failed";
      result.error = String(error);
      application?.process().kill("SIGKILL");
    }
    await writeFile(
      join(run, "electron-result.json"),
      JSON.stringify({ ...result, normalExit }, null, 2) + "\n",
      { flag: "wx" },
    );
  }
}
