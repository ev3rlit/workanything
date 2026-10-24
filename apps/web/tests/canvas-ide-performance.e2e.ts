import {
  chromium,
  expect,
  test,
  type Page,
  type CDPSession,
} from "@playwright/test";
import { preview, type PreviewServer } from "vite";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { createServer as createTcpServer } from "node:net";
import { join, resolve } from "node:path";
import { TEST_RUN_DIR } from "./artifacts";

const root = resolve(import.meta.dirname, "../../..");
const fixture = {
  schemaVersion: 1,
  objects: Array.from({ length: 100 }, (_, index) => ({
    id: `performance-object-${index}`,
    kind: "sticky",
    title: `성능 대상 ${String(index).padStart(3, "0")}`,
    text: `같은 문서 부하 ${index + 1}\n실제 캔버스 오브젝트`,
    x: (index % 10) * 170,
    y: Math.floor(index / 10) * 110,
    width: 150,
    height: 90,
    z: index,
    color: "#fff1a8",
    data: {},
    contentVersion: 1,
  })),
};
async function freePort() {
  const server = createTcpServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw Error("측정용 포트가 없습니다");
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  return address.port;
}
type Sample = {
  key: string;
  trusted: boolean;
  inputAt: number;
  documentAt: number;
  domAt: number;
  paintOpportunityAt: number;
  beforeX: number;
  expectedX: number;
  transactionOrigin: string;
  documentMs: number;
  domMs: number;
  paintOpportunityMs: number;
};
type Probe = {
  arm(key: string): void;
  result(): Promise<Sample>;
  clear(): void;
  describe(): unknown;
};
async function installProbe(page: Page, canvasId: string, objectId: string) {
  return page.evaluate(
    ({ canvasId, objectId }) => {
      const target = document.querySelector<HTMLElement>(
        `[data-canvas-id="${canvasId}"] [data-object-id="${objectId}"]`,
      )!;
      const surface = target.closest<HTMLElement>(".canvas-surface")!;
      const fiberKey = Object.keys(surface).find((key) =>
        key.startsWith("__reactFiber$"),
      );
      let fiber = fiberKey
        ? (surface as unknown as Record<string, any>)[fiberKey]
        : null;
      let session: any;
      while (fiber) {
        const candidate = fiber.memoizedProps?.session;
        if (
          candidate?.canvasId === canvasId &&
          candidate.doc?.on &&
          candidate.objects?.get
        ) {
          session = candidate;
          break;
        }
        fiber = fiber.return;
      }
      if (!session)
        throw Error(
          "현재 production CanvasView의 실제 정본 세션을 찾지 못했습니다",
        );
      const previous = (window as unknown as { waPerformanceProbe?: Probe })
        .waPerformanceProbe;
      previous?.clear();
      let sample: Partial<Sample> | undefined,
        resolveResult: ((value: Sample) => void) | undefined,
        pending: Promise<Sample>,
        frame = 0;
      const maybePaint = () => {
        if (
          !sample?.inputAt ||
          sample.documentAt === undefined ||
          sample.domAt === undefined ||
          frame
        )
          return;
        frame = requestAnimationFrame(() => {
          frame = requestAnimationFrame(() => {
            const result = {
              ...sample,
              paintOpportunityAt: performance.now(),
            } as Sample;
            result.documentMs = result.documentAt - result.inputAt;
            result.domMs = result.domAt - result.inputAt;
            result.paintOpportunityMs =
              result.paintOpportunityAt - result.inputAt;
            frame = 0;
            sample = undefined;
            resolveResult?.(result);
          });
        });
      };
      const input = (event: KeyboardEvent) => {
        if (!sample || event.key !== sample.key || sample.inputAt !== undefined)
          return;
        sample.inputAt = event.timeStamp;
        sample.trusted = event.isTrusted;
      };
      const transaction = (transaction: {
        local: boolean;
        origin?: { source?: string };
      }) => {
        if (
          !sample ||
          !transaction.local ||
          sample.inputAt === undefined ||
          sample.documentAt !== undefined
        )
          return;
        if (session.objects.get(objectId)?.get("x") !== sample.expectedX)
          return;
        sample.documentAt = performance.now();
        sample.transactionOrigin = transaction.origin?.source ?? "unknown";
        maybePaint();
      };
      const observer = new MutationObserver(() => {
        if (
          !sample ||
          sample.inputAt === undefined ||
          sample.domAt !== undefined ||
          Number.parseFloat(target.style.left) !== sample.expectedX
        )
          return;
        sample.domAt = performance.now();
        maybePaint();
      });
      surface.addEventListener("keydown", input, true);
      session.doc.on("beforeObserverCalls", transaction);
      observer.observe(target, {
        attributes: true,
        attributeFilter: ["style"],
      });
      const probe: Probe = {
        arm(key) {
          if (sample) throw Error("이전 입력의 paint 측정이 끝나지 않았습니다");
          const x = Number(session.objects.get(objectId).get("x"));
          sample = {
            key,
            beforeX: x,
            expectedX: x + (key === "ArrowRight" ? 1 : -1),
          };
          pending = new Promise<Sample>((resolve) => {
            resolveResult = resolve;
          });
        },
        result() {
          return pending;
        },
        clear() {
          surface.removeEventListener("keydown", input, true);
          session.doc.off("beforeObserverCalls", transaction);
          observer.disconnect();
          cancelAnimationFrame(frame);
        },
        describe() {
          return {
            canvasId,
            objectId,
            yjsClientId: session.doc.clientID,
            objects: session.snapshot().objects.length,
            sourceX: session.objects.get(objectId).get("x"),
            localStored: session.snapshot().localStored,
            renderedRoots: surface.dataset.renderedRoots,
            sceneCount: surface.dataset.sceneCount,
          };
        },
      };
      (window as unknown as { waPerformanceProbe: Probe }).waPerformanceProbe =
        probe;
      return probe.describe();
    },
    { canvasId, objectId },
  );
}
async function sampleInput(page: Page, key: string) {
  await page.evaluate(
    (key) =>
      (
        window as unknown as { waPerformanceProbe: Probe }
      ).waPerformanceProbe.arm(key),
    key,
  );
  await page.keyboard.press(key);
  const sample = await page.evaluate(() =>
    (
      window as unknown as { waPerformanceProbe: Probe }
    ).waPerformanceProbe.result(),
  );
  expect(sample.trusted).toBe(true);
  expect(sample.transactionOrigin).toBe("workanything-ui");
  expect(sample.documentMs).toBeGreaterThanOrEqual(0);
  expect(sample.domMs).toBeGreaterThanOrEqual(sample.documentMs);
  expect(sample.paintOpportunityMs).toBeGreaterThanOrEqual(sample.domMs);
  return sample;
}
async function metrics(cdp: CDPSession) {
  const value = await cdp.send("Performance.getMetrics");
  return Object.fromEntries(
    value.metrics.map((metric: { name: string; value: number }) => [
      metric.name,
      metric.value,
    ]),
  ) as Record<string, number>;
}
const percentile = (samples: number[], fraction: number) => {
  const sorted = samples.slice().sort((a, b) => a - b),
    index = (sorted.length - 1) * fraction;
  return (
    sorted[Math.floor(index)] +
    (sorted[Math.ceil(index)] - sorted[Math.floor(index)]) * (index % 1)
  );
};

test("production 성능: 같은 네 개인 문서·각100오브젝트의 단일/2/4분할 실제 입력과 자원 비교", async () => {
  test.skip(
    process.env.WA_PERFORMANCE_E2E !== "1",
    "격리 production 측정을 명시적으로 실행합니다.",
  );
  test.setTimeout(180000);
  const run = join(TEST_RUN_DIR, "canvas-ide-performance");
  await mkdir(run, { recursive: true, mode: 0o700 });
  const profile = join(run, "profile");
  let web: PreviewServer | undefined;
  const context = await chromium.launchPersistentContext(profile, {
    headless: true,
    viewport: { width: 1440, height: 1000 },
  });
  const page = context.pages()[0] ?? (await context.newPage());
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.stack ?? error.message));
  const buildAtStart = await readFile(
    join(root, "apps/web/dist/.workanything-build.json"),
  );
  const measurementScript = await readFile(
    join(root, "apps/web/tests/canvas-ide-performance.e2e.ts"),
  );
  try {
    web = await preview({
      root: join(root, "apps/web"),
      configFile: join(root, "apps/web/vite.config.ts"),
      preview: { host: "127.0.0.1", port: await freePort(), strictPort: true },
    });
    const address = web.httpServer.address();
    if (!address || typeof address === "string")
      throw Error("production preview 주소가 없습니다");
    const origin = `http://127.0.0.1:${address.port}`;
    await page.goto(origin);
    await expect(
      page.getByRole("heading", { name: "개인 작업", exact: true }),
    ).toBeVisible();
    const canvases: { id: string; objectId: string; title: string }[] = [];
    for (const [index, title] of [
      "성능 문서 A",
      "성능 문서 B",
      "성능 문서 C",
      "성능 문서 D",
    ].entries()) {
      if (index === 0)
        await page.locator(".personal-recent-grid button").first().click();
      else
        await page
          .getByRole("button", { name: "빈 캔버스로 시작", exact: true })
          .click();
      await page.locator(".canvas-title").click();
      await page
        .getByRole("dialog")
        .getByLabel("이름", { exact: true })
        .fill(title);
      await page.getByRole("button", { name: "저장", exact: true }).click();
      await page
        .getByRole("button", { name: "가져오기/내보내기", exact: true })
        .click();
      const dialog = page.getByRole("dialog", {
        name: "문서 입출력",
        exact: true,
      });
      await dialog
        .getByRole("button", { name: "가져오기", exact: true })
        .click();
      await dialog
        .locator('input[type="file"]')
        .first()
        .setInputFiles({
          name: "performance-100.wa.json",
          mimeType: "application/json",
          buffer: Buffer.from(JSON.stringify(fixture)),
        });
      await dialog
        .getByRole("button", { name: "파일 분석", exact: true })
        .click();
      await expect(dialog.locator(".transfer-report")).toContainText(
        "100개 편집 가능한 오브젝트",
      );
      await dialog
        .getByRole("button", { name: "캔버스에 추가", exact: true })
        .click();
      await dialog
        .getByRole("button", { name: "입출력 닫기", exact: true })
        .click();
      await expect(page.locator(".save-status:visible")).toContainText(
        "이 기기에 저장됨",
      );
      const pane = page.locator('.dock-canvas-slot[data-active="true"]');
      await pane
        .getByRole("button", { name: "모두 보기", exact: true })
        .click();
      await expect(pane.getByTestId("canvas-surface")).toHaveAttribute(
        "data-scene-count",
        "100",
      );
      const object = pane.locator('.canvas-object[aria-label="성능 대상 000"]');
      canvases.push({
        id: (await pane.getAttribute("data-canvas-id"))!,
        objectId: (await object.getAttribute("data-object-id"))!,
        title,
      });
      if (index < 3)
        await page.getByRole("button", { name: "문서함", exact: true }).click();
    }
    await page.getByRole("button", { name: "4분할", exact: true }).click();
    await expect(page.locator(".dock-canvas-slot:visible")).toHaveCount(4);
    for (const visiblePane of await page
      .locator(".dock-canvas-slot:visible")
      .all()) {
      await visiblePane
        .getByRole("button", { name: "모두 보기", exact: true })
        .click();
      await expect(visiblePane.getByTestId("canvas-surface")).toHaveAttribute(
        "data-rendered-roots",
        "100",
      );
    }
    await page.evaluate(async () => {
      await document.fonts.ready;
      if ("serviceWorker" in navigator) await navigator.serviceWorker.ready;
    });
    const cdp = await context.newCDPSession(page),
      browserCdp = await context.browser()!.newBrowserCDPSession();
    await cdp.send("Performance.enable");
    const version = await browserCdp.send("Browser.getVersion"),
      system = await browserCdp.send("SystemInfo.getInfo");
    const blocks: Record<string, unknown>[] = [];
    for (const [blockIndex, mode] of [1, 2, 4, 4, 2, 1].entries()) {
      await page
        .getByRole("button", {
          name: mode === 1 ? "한 영역" : `${mode}분할`,
          exact: true,
        })
        .click();
      await page
        .getByLabel("캔버스 열기", { exact: true })
        .selectOption(canvases[0].id);
      await expect(page.locator(".dock-canvas-slot:visible")).toHaveCount(mode);
      for (const visiblePane of await page
        .locator(".dock-canvas-slot:visible")
        .all()) {
        await visiblePane
          .getByRole("button", { name: "모두 보기", exact: true })
          .click();
        await expect(visiblePane.getByTestId("canvas-surface")).toHaveAttribute(
          "data-rendered-roots",
          "100",
        );
      }
      await page
        .getByLabel("캔버스 열기", { exact: true })
        .selectOption(canvases[0].id);
      const targetPane = page.locator(`[data-canvas-id="${canvases[0].id}"]`);
      await targetPane
        .getByRole("button", { name: "모두 보기", exact: true })
        .click();
      const target = targetPane.locator(
        `[data-object-id="${canvases[0].objectId}"]`,
      );
      await target.click({ position: { x: 4, y: 4 } });
      await targetPane.getByTestId("canvas-surface").focus();
      const document = await installProbe(
        page,
        canvases[0].id,
        canvases[0].objectId,
      );
      for (let index = 0; index < 6; index++)
        await sampleInput(page, index % 2 ? "ArrowLeft" : "ArrowRight");
      await cdp.send("HeapProfiler.collectGarbage");
      const before = await metrics(cdp),
        processesBefore = await browserCdp.send("SystemInfo.getProcessInfo"),
        samples: Sample[] = [];
      for (let index = 0; index < 40; index++)
        samples.push(
          await sampleInput(page, index % 2 ? "ArrowLeft" : "ArrowRight"),
        );
      const after = await metrics(cdp),
        processesAfter = await browserCdp.send("SystemInfo.getProcessInfo");
      const sourceAfter = await page.evaluate(() =>
        (
          window as unknown as { waPerformanceProbe: Probe }
        ).waPerformanceProbe.describe(),
      );
      expect((sourceAfter as { sourceX: number }).sourceX).toBe(
        (document as { sourceX: number }).sourceX,
      );
      const counts = await page
        .locator(".dock-canvas-slot .canvas-surface")
        .evaluateAll((nodes) =>
          nodes.map((node) => ({
            canvasId:
              node.closest<HTMLElement>("[data-canvas-id]")!.dataset.canvasId,
            scene: Number((node as HTMLElement).dataset.sceneCount),
            rendered: Number((node as HTMLElement).dataset.renderedRoots),
            visible:
              node.getBoundingClientRect().width > 0 &&
              node.getBoundingClientRect().height > 0,
          })),
        );
      expect(counts).toHaveLength(4);
      expect(counts.every((item) => item.scene === 100)).toBe(true);
      blocks.push({
        blockIndex,
        mode,
        document,
        sourceAfter,
        counts,
        before,
        after,
        processesBefore,
        processesAfter,
        samples,
      });
      if (blockIndex < 3)
        await page.screenshot({ path: join(run, `docking-${mode}-pane.png`) });
    }
    const summary = [1, 2, 4].map((mode) => {
      const selected = blocks.filter((block) => block.mode === mode),
        samples = selected.flatMap((block) => block.samples as Sample[]);
      return {
        mode,
        samples: samples.length,
        documentP50Ms: percentile(
          samples.map((sample) => sample.documentMs),
          0.5,
        ),
        documentP95Ms: percentile(
          samples.map((sample) => sample.documentMs),
          0.95,
        ),
        domP50Ms: percentile(
          samples.map((sample) => sample.domMs),
          0.5,
        ),
        domP95Ms: percentile(
          samples.map((sample) => sample.domMs),
          0.95,
        ),
        paintOpportunityP50Ms: percentile(
          samples.map((sample) => sample.paintOpportunityMs),
          0.5,
        ),
        paintOpportunityP95Ms: percentile(
          samples.map((sample) => sample.paintOpportunityMs),
          0.95,
        ),
        blocks: selected.map((block) => ({
          before: block.before,
          after: block.after,
        })),
      };
    });
    const buildAtEnd = await readFile(
      join(root, "apps/web/dist/.workanything-build.json"),
    );
    expect(buildAtEnd.equals(buildAtStart)).toBe(true);
    expect(errors).toEqual([]);
    const evidence = {
      completedAt: new Date().toISOString(),
      productionBuildMarkerSha256: createHash("sha256")
        .update(buildAtStart)
        .digest("hex"),
      measurementScriptSha256: createHash("sha256")
        .update(measurementScript)
        .digest("hex"),
      productionBuild: JSON.parse(buildAtStart.toString()),
      fixtureSha256: createHash("sha256")
        .update(JSON.stringify(fixture))
        .digest("hex"),
      environment: {
        node: process.version,
        platform: process.platform,
        architecture: process.arch,
        origin,
        profile,
        browser: version,
        system,
        viewport: { width: 1440, height: 1000 },
        collaborationServer: null,
        storage:
          "fresh on-disk Chromium profile; personal IndexedDB; same 4 documents and 100 sticky objects each throughout",
        network:
          "same-host loopback production preview, no artificial latency/throttling; no collaboration traffic",
        gpuNote:
          "SystemInfo describes browser GPU; no per-document VRAM/utilization measurement",
      },
      procedure: {
        order: [1, 2, 4, 4, 2, 1],
        warmupPerBlock: 6,
        initiallyRenderedObjectsInEachOfFourDocuments: 100,
        measuredInputsPerBlock: 40,
        input:
          "trusted Playwright keyboard ArrowRight/ArrowLeft, default 1px nudge, alternating directions preserves starting geometry",
        sourceObserver:
          "read-only listener on the shipping CanvasView session's Y.Doc beforeObserverCalls after x has changed; actual session discovered via React host fiber, no substitute writer",
        domObserver:
          "MutationObserver on actual selected canvas object's left style",
        paintObserver:
          "two requestAnimationFrame callbacks after source+DOM change: at least one paint opportunity; not physical display, GPU completion, remote latency, or durable storage acknowledgement",
        metrics:
          "CDP Performance and SystemInfo process CPU snapshots; full GC after warmup, outside measured interval; observer overhead included equally",
      },
      canvases,
      summary,
      blocks,
      errors,
    };
    await writeFile(
      join(run, "result.json"),
      JSON.stringify(evidence, null, 2) + "\n",
      { flag: "wx" },
    );
    await writeFile(
      join(run, "samples.csv"),
      "block,panes,key,input_at_ms,document_at_ms,dom_at_ms,paint_opportunity_at_ms,document_ms,dom_ms,paint_opportunity_ms\n" +
        blocks
          .flatMap((block) =>
            (block.samples as Sample[]).map((sample) =>
              [
                block.blockIndex,
                block.mode,
                sample.key,
                sample.inputAt,
                sample.documentAt,
                sample.domAt,
                sample.paintOpportunityAt,
                sample.documentMs,
                sample.domMs,
                sample.paintOpportunityMs,
              ].join(","),
            ),
          )
          .join("\n") +
        "\n",
      { flag: "wx" },
    );
  } finally {
    await context.close();
    if (web)
      await new Promise<void>((resolve, reject) =>
        web!.httpServer.close((error) => (error ? reject(error) : resolve())),
      );
    await writeFile(
      join(run, "page-errors.json"),
      JSON.stringify(errors, null, 2),
      { flag: "wx" },
    );
  }
});

test("production Three.js 자원: 실제 한/두 실행과 화면 밖 중지·재시작", async () => {
  test.skip(
    process.env.WA_PERFORMANCE_E2E !== "1",
    "격리 production 측정을 명시적으로 실행합니다.",
  );
  test.setTimeout(150000);
  const run = join(TEST_RUN_DIR, "canvas-ide-runtime-performance");
  await mkdir(run, { recursive: true, mode: 0o700 });
  const profile = join(run, "profile");
  const context = await chromium.launchPersistentContext(profile, {
    headless: true,
    viewport: { width: 1440, height: 1000 },
  });
  const page = context.pages()[0] ?? (await context.newPage());
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.stack ?? error.message));
  let web: PreviewServer | undefined, host: Server | undefined;
  const build = await readFile(
    join(root, "apps/web/dist/.workanything-build.json"),
  );
  const hostBytes = await readFile(join(root, "apps/ide-host/main.mjs"));
  try {
    web = await preview({
      root: join(root, "apps/web"),
      configFile: join(root, "apps/web/vite.config.ts"),
      preview: { host: "127.0.0.1", port: await freePort(), strictPort: true },
    });
    const address = web.httpServer.address();
    if (!address || typeof address === "string")
      throw Error("production preview 주소가 없습니다");
    const origin = `http://127.0.0.1:${address.port}`;
    const token = `performance-only-${randomUUID()}-${randomUUID()}`;
    const { createIdeHost } = await import("../../ide-host/main.mjs");
    host = createIdeHost({ token, appOrigin: origin, port: 0 });
    await new Promise<void>((resolve, reject) => {
      host!.once("error", reject);
      host!.listen(0, "127.0.0.1", resolve);
    });
    const hostAddress = host.address();
    if (!hostAddress || typeof hostAddress === "string")
      throw Error("실행 host 포트가 없습니다");
    const hostOrigin = `http://localhost:${hostAddress.port}`;
    const manifestBytes = await readFile(
      join(root, "apps/web/dist/ide-examples/index.json"),
    );
    const manifest = JSON.parse(manifestBytes.toString()) as {
      examples: {
        threejs: {
          files: {
            path: string;
            url: string;
            mediaType: string;
            bytes: number;
            sha256: string;
          }[];
        };
      };
    };
    const projectId = randomUUID();
    const object = (kind: string, title: string, id = randomUUID()) => ({
      id,
      kind,
      title,
      x: 0,
      y: 0,
      width: 1,
      height: 1,
      z: 0,
      color: "#ffffff",
      text: "",
      data: {} as Record<string, unknown>,
      contentVersion: 1,
    });
    const files = await Promise.all(
      manifest.examples.threejs.files.map(async (file) => {
        if (file.url.includes("..") || file.url.startsWith("/"))
          throw Error("예제 자원 경로가 올바르지 않습니다");
        const bytes = await readFile(
          join(root, "apps/web/dist/ide-examples", file.url),
        );
        expect(bytes.length).toBe(file.bytes);
        expect(createHash("sha256").update(bytes).digest("hex")).toBe(
          file.sha256,
        );
        return {
          ...object("ide-file", file.path),
          text: bytes.toString("utf8"),
          data: {
            ideFile: {
              namespace: "workanything.ide-file.v1",
              projectId,
              path: file.path,
              mediaType: file.mediaType,
              encoding: "utf-8",
            },
          },
        };
      }),
    );
    const html = files.find((file) => file.data.ideFile.path === "index.html")!,
      lock = files.find(
        (file) => file.data.ideFile.path === "dependencies.lock.json",
      )!;
    const project = {
      ...object("ide-project", "실제 Three.js 성능 프로젝트", projectId),
      width: 600,
      height: 540,
      data: {
        hidden: true,
        ide: {
          namespace: "workanything.ide-project.v1",
          version: 1,
          source: "managed",
          entries: {
            main: { id: "main", fileId: html.id, profileId: "static" },
          },
          profiles: {
            static: {
              id: "static",
              kind: "web-static",
              version: 1,
              lockFileId: lock.id,
            },
          },
        },
      },
    };
    const views = ["A", "B"].map((name, index) => ({
      ...object("ide-view", `Three.js 성능 실행 ${name}`),
      x: index * 660,
      width: 600,
      height: 570,
      z: index + 1,
      data: {
        ideView: {
          namespace: "workanything.ide-view.v1",
          projectId,
          targetId: "main",
          view: "runtime",
        },
      },
    }));
    await page.goto(origin);
    await expect(
      page.getByRole("heading", { name: "개인 작업", exact: true }),
    ).toBeVisible();
    await page.locator(".personal-recent-grid button").first().click();
    await page.getByText("탭·패널 배치", { exact: true }).click();
    for (const tool of ["탐색", "속성", "레이어"])
      await page
        .getByRole("button", { name: `${tool} 숨기기`, exact: true })
        .click();
    await page.getByText("탭·패널 배치", { exact: true }).click();
    await page
      .getByRole("button", { name: "가져오기/내보내기", exact: true })
      .click();
    const dialog = page.getByRole("dialog", {
      name: "문서 입출력",
      exact: true,
    });
    await dialog.getByRole("button", { name: "가져오기", exact: true }).click();
    await dialog
      .locator('input[type="file"]')
      .first()
      .setInputFiles({
        name: "threejs-performance.wa.json",
        mimeType: "application/json",
        buffer: Buffer.from(
          JSON.stringify({
            schemaVersion: 1,
            objects: [project, ...files, ...views],
          }),
        ),
      });
    await dialog
      .getByRole("button", { name: "파일 분석", exact: true })
      .click();
    await expect(dialog.locator(".transfer-report")).toContainText(
      "편집 가능한 오브젝트",
    );
    await dialog
      .getByRole("button", { name: "캔버스에 추가", exact: true })
      .click();
    await dialog
      .getByRole("button", { name: "입출력 닫기", exact: true })
      .click();
    await expect(page.locator(".save-status:visible")).toContainText(
      "이 기기에 저장됨",
    );
    const runtimes = ["A", "B"].map((name) =>
      page.locator(
        `.canvas-object[aria-label="Three.js 성능 실행 ${name}"] .ide-runtime`,
      ),
    );
    for (const runtime of runtimes) {
      await expect(runtime).toBeVisible();
      await runtime.getByLabel("호스트 주소", { exact: true }).fill(hostOrigin);
      await runtime.getByLabel("연결 키", { exact: true }).fill(token);
      await runtime
        .getByLabel("프로젝트 코드의 외부 이동·네트워크 요청 허용", {
          exact: true,
        })
        .check();
    }
    await page.evaluate(async () => {
      await document.fonts.ready;
      if ("serviceWorker" in navigator) await navigator.serviceWorker.ready;
    });
    const cdp = await context.newCDPSession(page),
      browserCdp = await context.browser()!.newBrowserCDPSession();
    await cdp.send("Performance.enable");
    const system = await browserCdp.send("SystemInfo.getInfo"),
      version = await browserCdp.send("Browser.getVersion");
    const cases: Record<string, unknown>[] = [];
    const measure = async (name: string) => {
      await cdp.send("HeapProfiler.collectGarbage");
      const frameElements = await page.locator(".ide-runtime iframe").all();
      const frames = await Promise.all(
        frameElements.map(async (element) => {
          const handle = await element.elementHandle();
          const frame = await handle!.contentFrame();
          if (!frame) throw Error("실제 실행 frame이 없습니다");
          return frame;
        }),
      );
      const frameResources = await Promise.all(
        frames.map(async (frame) => {
          try {
            const child = await context.newCDPSession(frame);
            await child.send("Performance.enable");
            return {
              session: child,
              target: await child.send("Target.getTargetInfo"),
              before: await metrics(child),
            };
          } catch (error) {
            return {
              error: error instanceof Error ? error.message : String(error),
            };
          }
        }),
      );
      const before = await metrics(cdp),
        processesBefore = await browserCdp.send("SystemInfo.getProcessInfo"),
        startedAt = performance.now();
      const opportunities = await Promise.all(
        frames.length
          ? frames.map((frame) =>
              frame.evaluate(async () => {
                const start = performance.now(),
                  canvas = document.querySelector("canvas")!;
                const gl =
                  canvas.getContext("webgl2") ?? canvas.getContext("webgl");
                const debug = gl?.getExtension("WEBGL_debug_renderer_info");
                const renderer =
                  debug && gl
                    ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)
                    : "unavailable";
                let count = 0,
                  frameId = 0;
                const tick = () => {
                  count++;
                  frameId = requestAnimationFrame(tick);
                };
                frameId = requestAnimationFrame(tick);
                await new Promise<void>((resolve) => setTimeout(resolve, 4000));
                cancelAnimationFrame(frameId);
                return {
                  durationMs: performance.now() - start,
                  requestAnimationFrameOpportunities: count,
                  renderer,
                  canvasWidth: canvas.width,
                  canvasHeight: canvas.height,
                  visibilityState: document.visibilityState,
                };
              }),
            )
          : [
              page.evaluate(async () => {
                const start = performance.now();
                await new Promise<void>((resolve) => setTimeout(resolve, 4000));
                return {
                  durationMs: performance.now() - start,
                  requestAnimationFrameOpportunities: null,
                };
              }),
            ],
      );
      const elapsedMs = performance.now() - startedAt,
        after = await metrics(cdp),
        processesAfter = await browserCdp.send("SystemInfo.getProcessInfo");
      const resourceResults = await Promise.all(
        frameResources.map(async (resource) => {
          if (!resource.session) return resource;
          const after = await metrics(resource.session);
          await resource.session.detach();
          return { target: resource.target, before: resource.before, after };
        }),
      );
      const health = await (
        await fetch(`${hostOrigin}/health`, {
          headers: { Authorization: `Bearer ${token}`, Origin: origin },
        })
      ).json();
      cases.push({
        name,
        frames: frames.length,
        elapsedMs,
        before,
        after,
        processesBefore,
        processesAfter,
        opportunities,
        frameResources: resourceResults,
        hostHealth: health,
      });
      await writeFile(
        join(run, `case-${cases.length}-${name}.json`),
        JSON.stringify(cases.at(-1), null, 2) + "\n",
        { flag: "wx" },
      );
    };
    const startRuntime = async (index: number) => {
      const permission = runtimes[index].getByLabel(
        "프로젝트 코드의 외부 이동·네트워크 요청 허용",
        { exact: true },
      );
      if (await permission.isVisible()) await permission.check();
      await runtimes[index]
        .getByRole("button", { name: "실행", exact: true })
        .click({ timeout: 10000 });
      await expect(
        runtimes[index]
          .frameLocator("iframe")
          .locator('canvas[aria-label="초록 관찰자와 CSV의 추적 대상"]'),
      ).toBeVisible();
    };
    await measure("stopped");
    await startRuntime(0);
    await measure("one-visible");
    await page.screenshot({ path: join(run, "one-visible.png") });
    await startRuntime(1);
    await measure("two-visible");
    await page.screenshot({ path: join(run, "two-visible.png") });
    const surface = page.getByTestId("canvas-surface");
    await surface.focus();
    await page.keyboard.down("Space");
    for (let index = 0; index < 3; index++) {
      await page.mouse.move(1000, 850);
      await page.mouse.down();
      await page.mouse.move(250, 850, { steps: 8 });
      await page.mouse.up();
    }
    await page.keyboard.up("Space");
    await expect(page.locator(".ide-runtime iframe")).toHaveCount(0);
    await expect
      .poll(
        async () =>
          (
            await (
              await fetch(`${hostOrigin}/health`, {
                headers: { Authorization: `Bearer ${token}`, Origin: origin },
              })
            ).json()
          ).runs,
      )
      .toBe(0);
    await measure("offscreen-policy-stopped");
    await surface.focus();
    await page.keyboard.down("Space");
    for (let index = 0; index < 3; index++) {
      await page.mouse.move(250, 850);
      await page.mouse.down();
      await page.mouse.move(1000, 850, { steps: 8 });
      await page.mouse.up();
    }
    await page.keyboard.up("Space");
    await startRuntime(0);
    await startRuntime(1);
    await measure("two-visible-restarted");
    await expect(page.locator(".save-status:visible")).toContainText(
      "이 기기에 저장됨",
    );
    expect(
      (
        await readFile(join(root, "apps/web/dist/.workanything-build.json"))
      ).equals(build),
    ).toBe(true);
    expect(
      (await readFile(join(root, "apps/ide-host/main.mjs"))).equals(hostBytes),
    ).toBe(true);
    expect(errors).toEqual([]);
    await writeFile(
      join(run, "result.json"),
      JSON.stringify(
        {
          completedAt: new Date().toISOString(),
          productionBuildMarkerSha256: createHash("sha256")
            .update(build)
            .digest("hex"),
          nodeHostSha256: createHash("sha256").update(hostBytes).digest("hex"),
          exampleManifestSha256: createHash("sha256")
            .update(manifestBytes)
            .digest("hex"),
          files: manifest.examples.threejs.files,
          environment: {
            node: process.version,
            platform: process.platform,
            architecture: process.arch,
            profile,
            origin,
            runtimeOrigin: hostOrigin,
            version,
            system,
            viewport: { width: 1440, height: 1000 },
            network:
              "same-host loopback production preview and actual Node IDE host; no simulated latency; explicit trusted static network permission; example uses local resources",
            storage: "new on-disk Chromium profile / personal IndexedDB",
            fixture:
              "same shipped Three.js project files and lock, two runtime views of same main entry; actual product renderer and host",
          },
          procedure: {
            durationMsPerState: 4000,
            cpu: "browser SystemInfo process cumulative CPU snapshots, aggregate owned browser processes by type; GPU process CPU is not hardware GPU utilization",
            heap: "main and runtime CDP targets where attachable; target identifiers retained to avoid assuming disjoint heaps; full GC only before measurement",
            frameRate:
              "extra rAF callbacks observe frame opportunities, not Three.js renderer.render calls or physical displayed frames",
            hidden:
              "actual Space+pointer camera panning moves both views out of viewport; product policy destroys iframes and deletes host runs; no fake throttled surface",
          },
          cases,
          errors,
        },
        null,
        2,
      ) + "\n",
      { flag: "wx" },
    );
  } finally {
    await context.close();
    if (host) {
      host.closeAllConnections();
      await new Promise<void>((resolve) => host!.close(() => resolve()));
    }
    if (web)
      await new Promise<void>((resolve, reject) =>
        web!.httpServer.close((error) => (error ? reject(error) : resolve())),
      );
    await writeFile(
      join(run, "page-errors.json"),
      JSON.stringify(errors, null, 2),
      { flag: "wx" },
    );
  }
});
