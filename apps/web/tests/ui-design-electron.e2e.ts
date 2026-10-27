import {
  test,
  expect,
  _electron,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import { createServer } from "vite";
import { createServer as tcpServer } from "node:net";
import { cp, mkdir, writeFile, readFile, realpath, rm } from "node:fs/promises";
import { constants } from "node:fs";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { TEST_RUN_DIR } from "./artifacts";
import { indieArcade } from "./fixtures/indieArcade";

test("Electron 개인 owner: 실제 선택 CLI 수정·undo·창 크기·저장 재실행", async () => {
  test.skip(
    process.env.WA_ELECTRON_E2E !== "1",
    "실제 Electron 명시 실행 전용",
  );
  const cuaIme =
    process.platform === "darwin" && process.env.WA_CUA_IME_E2E === "1";
  test.setTimeout(cuaIme ? 600000 : 150000);
  const root = resolve(import.meta.dirname, "../../.."),
    directory = join(TEST_RUN_DIR, "ui-design-electron"),
    profile = join(directory, "profile");
  await mkdir(directory, { recursive: true });
  // Give native computer-use an exact app path distinct from existing user windows.
  // Only the disposable runtime copy is removed; the profile and evidence remain.
  let nativeAppPath: string | undefined;
  let executablePath: string | undefined;
  if (cuaIme) {
    const installed = createRequire(import.meta.url)("electron") as string;
    nativeAppPath = join(directory, "native", "Electron.app");
    await cp(resolve(dirname(installed), "../.."), nativeAppPath, {
      recursive: true,
      mode: constants.COPYFILE_FICLONE,
      verbatimSymlinks: true,
    });
    try {
      // The installed npm Electron has no sealed resources. Sign only this copy,
      // using the same local ad-hoc signing policy as scripts/dev/desktop.mjs.
      execFileSync(
        "codesign",
        ["--force", "--deep", "--sign", "-", nativeAppPath],
        { encoding: "utf8" },
      );
      execFileSync(
        "codesign",
        ["--verify", "--deep", "--strict", nativeAppPath],
        { encoding: "utf8" },
      );
    } catch (error) {
      await rm(nativeAppPath, { recursive: true, force: true });
      throw error;
    }
    executablePath = join(nativeAppPath, "Contents/MacOS/Electron");
  }
  const probe = tcpServer();
  await new Promise<void>((done) => probe.listen(0, "127.0.0.1", done));
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>((done) => probe.close(() => done()));
  const origin = `http://127.0.0.1:${port}`;
  const vite = await createServer({
    root: join(root, "apps/web"),
    configFile: join(root, "apps/web/vite.config.ts"),
    server: {
      host: "127.0.0.1",
      port,
      strictPort: true,
      hmr: false,
      watch: null,
    },
  });
  let app: ElectronApplication | undefined,
    page: Page,
    canvas = "",
    title = "";
  const errors: string[] = [];
  let scaleEvidence: unknown = null;
  let expectedTitle = "오늘의 작은 세계를 만나세요.",
    imeEvidence: unknown = null;
  const sources = [
    "apps/desktop/main.cjs",
    "apps/desktop/personal-preload.cjs",
    "apps/web/src/UiDesignObject.tsx",
    "apps/web/src/UiDesignFrame.tsx",
    "apps/web/src/uiDesignRuntime.ts",
    "apps/web/src/uiDesignSession.ts",
    "target/debug/wa",
    "target/debug/wa-server",
  ];
  const hashes = async () =>
    Object.fromEntries(
      await Promise.all(
        sources.map(async (file) => [
          file,
          createHash("sha256")
            .update(await readFile(join(root, file)))
            .digest("hex"),
        ]),
      ),
    );
  const before = await hashes();
  const call = (action: string, payload: unknown = {}) =>
    page.evaluate(
      ({ action, payload }) =>
        (
          window as unknown as {
            workanythingPersonal: {
              call(action: string, payload: unknown): Promise<unknown>;
            };
          }
        ).workanythingPersonal.call(action, payload),
      { action, payload },
    );
  const cli = (args: string[]) => {
    const env = { ...process.env };
    delete env.WA_SERVER;
    delete env.WA_TOKEN;
    try {
      return JSON.parse(
        execFileSync(
          join(root, "target/debug/wa"),
          [
            "--local-owner",
            join(profile, "server"),
            "--personal-secret-file",
            join(profile, "personal-owner.key"),
            ...args,
          ],
          { cwd: root, env, encoding: "utf8" },
        ),
      );
    } catch (failure) {
      const error = failure as { stdout?: string; stderr?: string };
      throw Error(`${error.stdout ?? ""}\n${error.stderr ?? ""}`);
    }
  };
  const start = async () => {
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
    app = await _electron.launch({
      executablePath,
      args: [join(root, "apps/desktop")],
      cwd: root,
      env,
      timeout: 30000,
    });
    if (cuaIme)
      app.process().stderr?.on("data", (chunk) => {
        void import("node:fs/promises").then(({ appendFile }) =>
          appendFile(join(directory, "native-stderr.log"), chunk),
        );
      });
    page = await app.firstWindow();
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width: 1440, height: 1000 });
    await expect(
      page.getByRole("heading", { name: "개인 작업", exact: true }),
    ).toBeVisible();
    if (title)
      await page
        .locator(".personal-recent-grid")
        .getByRole("button", { name: title, exact: true })
        .click();
    else
      await page
        .getByRole("button", { name: "빈 캔버스로 시작", exact: true })
        .click();
    await expect(page.locator(".save-status:visible")).toContainText(
      "이 기기에 저장됨",
    );
    title = (await page.locator(".canvas-title:visible").innerText()).trim();
    canvas = (await call("getPersonalLastCanvas")) as string;
  };
  try {
    await vite.listen();
    await start();
    const input = join(directory, "generated.json");
    await writeFile(input, JSON.stringify([indieArcade()[0]], null, 2));
    cli(["design", "create", "--canvas", canvas, "--input", input]);
    const object = page!.getByTestId("object-ui-design"),
      frame = object.frameLocator("iframe");
    await expect(frame.getByRole("heading", { level: 1 })).toHaveText(
      "오늘은 어떤 세계에 머물까요?",
    );
    await frame.getByRole("heading", { level: 1 }).click();
    await object
      .page()
      .getByRole("button", { name: "요소 선택", exact: true })
      .click();
    await frame.getByRole("heading", { level: 1 }).click();
    await expect(
      object.page().getByRole("toolbar", { name: "UI 시안 도구" }),
    ).toContainText("CLI에서 선택 요소를 읽을 수 있습니다.");
    const selected = cli(["design", "selection"]),
      selection = selected.result ?? selected.data ?? selected;
    expect(selection.elementId).toBe("hero-title");
    const feedback = join(directory, "feedback.json");
    await writeFile(
      feedback,
      JSON.stringify(
        { selection, changes: { text: "오늘의 작은 세계를 만나세요." } },
        null,
        2,
      ),
    );
    cli(["design", "apply", "--input", feedback]);
    await expect(frame.getByRole("heading", { level: 1 })).toHaveText(
      "오늘의 작은 세계를 만나세요.",
    );
    await page!.getByRole("button", { name: "실행 취소", exact: true }).click();
    await expect(frame.getByRole("heading", { level: 1 })).toHaveText(
      "오늘은 어떤 세계에 머물까요?",
    );
    await page!.getByRole("button", { name: "다시 실행", exact: true }).click();
    await object.page().getByLabel("시안 기기 보기").selectOption("390");
    await page!.setViewportSize({ width: 980, height: 860 });
    await expect(frame.getByRole("heading", { level: 1 })).toHaveText(
      "오늘의 작은 세계를 만나세요.",
    );
    await page!.screenshot({
      path: join(directory, "personal-mobile-selection.png"),
    });
    await page!.setViewportSize({ width: 1600, height: 1100 });
    const beforeScale = await page!.evaluate(() => devicePixelRatio);
    const zoom = await app!.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0];
      window.webContents.setZoomFactor(1.25);
      return window.webContents.getZoomFactor();
    });
    await frame
      .getByRole("heading", { level: 1 })
      .click({ position: { x: 10, y: 10 } });
    const scaledSelection = cli(["design", "selection"]),
      scaled =
        scaledSelection.result ?? scaledSelection.data ?? scaledSelection;
    expect(scaled.elementId).toBe("hero-title");
    expect(scaled.width).toBe(390);
    scaleEvidence = {
      zoom,
      beforeDevicePixelRatio: beforeScale,
      afterDevicePixelRatio: await page!.evaluate(() => devicePixelRatio),
      cssLayoutWidth: 390,
      selectedElement: scaled.elementId,
    };
    await page!.screenshot({
      path: join(directory, "personal-app-zoom-125.png"),
    });
    await app!.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1),
    );
    if (cuaIme) {
      await app!.evaluate(({ app, BrowserWindow }) => {
        app.setAccessibilitySupportEnabled(true);
        BrowserWindow.getAllWindows()[0].setTitle(
          "WorkAnything UI design CUA IME",
        );
      });
      await page!.getByRole("button", { name: "원문 / 연결" }).click();
      const input = page!.getByLabel("UI 시안 원문 JSON");
      await input.evaluate((node, oldText) => {
        const area = node as HTMLTextAreaElement;
        const index = area.value.indexOf(oldText);
        if (index < 0) throw Error("IME replacement range missing");
        area.focus();
        area.setSelectionRange(index, index + oldText.length);
        const events: unknown[] = [];
        (window as unknown as { udsIme: unknown[] }).udsIme = events;
        for (const type of [
          "compositionstart",
          "compositionupdate",
          "compositionend",
          "input",
          "keydown",
        ])
          area.addEventListener(type, (event) =>
            events.push({
              type: event.type,
              isTrusted: event.isTrusted,
              data: (event as CompositionEvent).data,
              key: (event as KeyboardEvent).key,
              isComposing: (event as KeyboardEvent).isComposing,
            }),
          );
      }, expectedTitle);
      await writeFile(
        join(directory, "ime-ready.json"),
        JSON.stringify(
          {
            nativeAppPath,
            pid: app!.process().pid,
            fieldLabel: "UI 시안 원문 JSON",
            replacementText: expectedTitle,
            expectedFirstInput: "한글 ",
            instructions:
              "Use native computer-use on this exact app path. Preserve and restore the input source. Write ime-finished.json after native composition and Escape observation.",
          },
          null,
          2,
        ),
      );
      await expect
        .poll(
          async () => {
            try {
              return (
                JSON.parse(
                  await readFile(join(directory, "ime-finished.json"), "utf8"),
                ).nativeInputObserved === true
              );
            } catch {
              return false;
            }
          },
          { timeout: 480000, intervals: [1000] },
        )
        .toBe(true);
      await expect(
        page!.getByRole("dialog", { name: "시안 원문과 연결" }),
      ).toBeVisible();
      expectedTitle = JSON.parse(await input.inputValue()).elements[
        "hero-title"
      ].text;
      expect(expectedTitle).toContain("한글");
      const events = await page!.evaluate(
        () =>
          (
            window as unknown as {
              udsIme: { type: string; isTrusted: boolean; key?: string }[];
            }
          ).udsIme,
      );
      await writeFile(
        join(directory, "native-ime-events.json"),
        JSON.stringify({ events, expectedTitle }, null, 2),
      );
      expect(
        events.some(
          (event) => event.type === "compositionstart" && event.isTrusted,
        ),
      ).toBe(true);
      expect(
        events.some(
          (event) => event.type === "compositionupdate" && event.isTrusted,
        ),
      ).toBe(true);
      expect(
        events.some((event) => event.type === "input" && event.isTrusted),
      ).toBe(true);
      // Electron can expose a non-trusted compositionend even for native OS IME.
      // Keep the actual flags as evidence, require native start/update/input and
      // verify committed source/save/relaunch instead of inventing a trusted end.
      expect(events.some((event) => event.type === "compositionend")).toBe(
        true,
      );
      expect(
        events.some(
          (event) =>
            event.type === "keydown" &&
            event.key === "Escape" &&
            event.isTrusted,
        ),
      ).toBe(true);
      imeEvidence = {
        events,
        expectedTitle,
        actualOsIme: true,
        physicalKeyboard: false,
        inputDriver: "native cua_repl",
        nativeAppPath,
      };
      await page!
        .getByRole("button", { name: "원문 저장", exact: true })
        .click();
      await expect(frame.getByRole("heading", { level: 1 })).toHaveText(
        expectedTitle,
      );
      await writeFile(
        join(directory, "os-ime.json"),
        JSON.stringify(imeEvidence, null, 2),
      );
    } else if (
      process.platform === "darwin" &&
      process.env.WA_OS_IME_E2E === "1"
    ) {
      const helper = join(directory, "mac-ime"),
        manifest = join(directory, "owned-ime.json");
      execFileSync(
        "xcrun",
        [
          "swiftc",
          "-module-cache-path",
          join(directory, "module-cache"),
          join(root, "apps/web/tests/mac-ime.swift"),
          "-o",
          helper,
        ],
        { cwd: root, encoding: "utf8" },
      );
      const inspection = JSON.parse(
        execFileSync(helper, ["inspect"], { encoding: "utf8" }),
      );
      expect(inspection.accessibilityTrusted).toBe(true);
      expect(inspection.postEventAccess).toBe(true);
      expect(
        inspection.enabledSources.some(
          (source: { id: string }) =>
            source.id === "com.apple.inputmethod.Korean.2SetKorean",
        ),
      ).toBe(true);
      const nativeTitle = `WorkAnything UI design IME ${randomUUID()}`;
      const nativeState = await app!.evaluate(
        async ({ app, BrowserWindow }, title) => {
          app.setActivationPolicy("regular");
          await app.dock?.show();
          app.setAccessibilitySupportEnabled(true);
          const window = BrowserWindow.getAllWindows()[0];
          window.setTitle(title);
          window.show();
          window.focus();
          app.focus({ steal: true });
          return {
            pid: process.pid,
            executable: process.execPath,
            windows: BrowserWindow.getAllWindows().map((win) => ({
              id: win.id,
              title: win.getTitle(),
              visible: win.isVisible(),
              focused: win.isFocused(),
            })),
          };
        },
        nativeTitle,
      );
      await writeFile(
        join(directory, "ime-native-window.json"),
        JSON.stringify(nativeState, null, 2),
      );
      await page!.getByRole("button", { name: "원문 / 연결" }).click();
      const input = page!.getByLabel("UI 시안 원문 JSON");
      await input.click();
      await input.evaluate((node, oldText) => {
        const area = node as HTMLTextAreaElement;
        const index = area.value.indexOf(oldText);
        if (index < 0) throw Error("IME replacement range missing");
        area.setSelectionRange(index, index + oldText.length);
        const events: unknown[] = [];
        (window as unknown as { udsIme: unknown[] }).udsIme = events;
        for (const type of [
          "compositionstart",
          "compositionupdate",
          "compositionend",
          "input",
        ])
          area.addEventListener(type, (event) =>
            events.push({
              type: event.type,
              isTrusted: event.isTrusted,
              data: (event as CompositionEvent).data,
            }),
          );
      }, expectedTitle);
      await writeFile(
        manifest,
        JSON.stringify(
          {
            namespace: "workanything.ime-owned-fixture.v1",
            pid: app!.process().pid,
            executable: await realpath(app!.process().spawnfile),
            profile,
            title: nativeTitle,
            fieldLabel: "UI 시안 원문 JSON",
          },
          null,
          2,
        ),
      );
      const activation = JSON.parse(
          execFileSync(helper, ["focus-owned", manifest], { encoding: "utf8" }),
        ),
        nativeChecks: unknown[] = [];
      try {
        await expect
          .poll(() => {
            const result = JSON.parse(
              execFileSync(helper, ["target", manifest], { encoding: "utf8" }),
            );
            nativeChecks.push(result);
            return (
              result.target.active &&
              Object.values(result.target.focusedAttributes).includes(
                "UI 시안 원문 JSON",
              )
            );
          })
          .toBe(true);
      } finally {
        await writeFile(
          join(directory, "ime-focus.json"),
          JSON.stringify({ activation, nativeChecks }, null, 2),
        );
      }
      const hangul = JSON.parse(
        execFileSync(helper, ["hangul", manifest], { encoding: "utf8" }),
      );
      await expect
        .poll(
          async () =>
            JSON.parse(await input.inputValue()).elements["hero-title"].text,
        )
        .toBe("한글 ");
      const escape = JSON.parse(
        execFileSync(helper, ["hangul-escape", manifest], { encoding: "utf8" }),
      );
      await expect(
        page!.getByRole("dialog", { name: "시안 원문과 연결" }),
      ).toBeVisible();
      expectedTitle = JSON.parse(await input.inputValue()).elements[
        "hero-title"
      ].text;
      const events = await page!.evaluate(
        () =>
          (
            window as unknown as {
              udsIme: { type: string; isTrusted: boolean }[];
            }
          ).udsIme,
      );
      expect(
        events.some(
          (event) => event.type === "compositionstart" && event.isTrusted,
        ),
      ).toBe(true);
      expect(
        events.some(
          (event) => event.type === "compositionend" && event.isTrusted,
        ),
      ).toBe(true);
      imeEvidence = {
        inspection,
        hangul,
        escape,
        events,
        expectedTitle,
        actualOsIme: true,
        physicalKeyboard: false,
      };
      await page!
        .getByRole("button", { name: "원문 저장", exact: true })
        .click();
      await expect(frame.getByRole("heading", { level: 1 })).toHaveText(
        expectedTitle,
      );
      await writeFile(
        join(directory, "os-ime.json"),
        JSON.stringify(imeEvidence, null, 2),
      );
    }
    await expect(page!.locator(".save-status:visible")).toContainText(
      "이 기기에 저장됨",
    );
    const persisted = (await call("readDocument", { id: canvas })) as {
      objects: unknown[];
    };
    expect(JSON.stringify(persisted.objects)).not.toContain("windowId");
    await app!.close();
    app = undefined;
    await start();
    await expect(
      page!
        .getByTestId("object-ui-design")
        .frameLocator("iframe")
        .getByRole("heading", { level: 1 }),
    ).toHaveText(expectedTitle);
    const after = await hashes();
    expect(after).toEqual(before);
    await writeFile(
      join(directory, "evidence.json"),
      JSON.stringify(
        {
          before,
          after,
          profile,
          canvas,
          platform: process.platform,
          webMode: "vite-development",
          realElectron: true,
          personalOwner: true,
          accountCreated: false,
          runtimeApprovalRequired: false,
          cliSelection: true,
          cliEdit: true,
          undoRedo: true,
          relaunch: true,
          osImeTested: imeEvidence !== null,
          scaleEvidence,
          errors,
        },
        null,
        2,
      ),
    );
    expect(errors).toEqual([]);
  } finally {
    await app?.close();
    await vite.close();
    if (nativeAppPath)
      await rm(nativeAppPath, { recursive: true, force: true });
  }
});
