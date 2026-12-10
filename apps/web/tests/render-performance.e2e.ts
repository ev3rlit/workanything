import {
  expect,
  test,
  _electron,
  type Page,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type ElectronApplication,
} from "@playwright/test";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { artifactPath } from "./artifacts";
import { quitNative } from "./nativeQuit";
import type { CanvasObject } from "../src/document";
import { DEFAULT_SCRIPT, DEFAULT_SCRIPT_SPEC } from "../src/scriptEngine";
import { DEFAULT_SHADER_SPEC } from "../src/materials";
import { createMesh } from "../src/paint";
function pngColorChunks(bytes: Buffer) {
  const chunks: Record<string, unknown>[] = [];
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(offset),
      type = bytes.toString("ascii", offset + 4, offset + 8);
    if (offset + 12 + length > bytes.length) throw Error("truncated PNG chunk");
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    if (["iCCP", "sRGB", "gAMA", "cICP"].includes(type))
      chunks.push({
        type,
        length,
        ...(type === "iCCP"
          ? { name: data.toString("latin1", 0, Math.max(0, data.indexOf(0))) }
          : { bytes: [...data] }),
      });
    offset += length + 12;
  }
  return chunks;
}

type Auth = {
  token: string;
  user: { id: string; email: string; name: string };
};
function object(
  id: string,
  x: number,
  y: number,
  data: Record<string, unknown> = {},
  kind = "shape",
  text = "",
): CanvasObject {
  return {
    id,
    kind,
    title: id,
    x,
    y,
    width: 180,
    height: 100,
    z: 0,
    color: "#edf2ff",
    text,
    data,
    contentVersion: 1,
  };
}
async function fixture(request: APIRequestContext, title: string) {
  const stamp = Date.now();
  const register = async (name: string): Promise<Auth> =>
    (
      await request.post("/api/register", {
        data: {
          name,
          email: `render-${name}-${stamp}@example.test`,
          password: "Render-performance-passphrase-2026!",
        },
      })
    ).json();
  const owner = await register("owner"),
    member = await register("member"),
    headers = { Authorization: `Bearer ${owner.token}` };
  const { project } = await (
    await request.post("/api/projects", { headers, data: { title } })
  ).json();
  const { canvas } = await (
    await request.post(`/api/projects/${project.id}/canvases`, {
      headers,
      data: { title },
    })
  ).json();
  expect(
    (
      await request.post(`/api/projects/${project.id}/members`, {
        headers,
        data: { email: member.user.email, role: "editor" },
      })
    ).ok(),
  ).toBe(true);
  const command = async (operations: unknown[]) => {
    const response = await request.post(`/api/canvases/${canvas.id}/commands`, {
      headers,
      data: {
        protocolVersion: 1,
        schemaVersion: 1,
        idempotencyKey: crypto.randomUUID(),
        operations,
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
  };
  const read = async () =>
    (await request.get(`/api/canvases/${canvas.id}`, { headers })).json();
  return { owner, member, canvas, command, read };
}
async function observe(page: Page) {
  await page.addInitScript(() => {
    const stats = {
      scripts: 0,
      materials: [] as { renders: number; totalMs: number }[],
    };
    (window as unknown as { renderStats: typeof stats }).renderStats = stats;
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (
      message: unknown,
      transfer?: Transferable[] | StructuredSerializeOptions,
    ) {
      if (
        message &&
        typeof message === "object" &&
        "source" in message &&
        typeof message.source === "string" &&
        message.source.includes("function generate")
      )
        stats.scripts++;
      return Reflect.apply(
        post,
        this,
        transfer === undefined ? [message] : [message, transfer],
      );
    };
    window.addEventListener("workanything:material-metrics", (event) =>
      stats.materials.push((event as CustomEvent).detail),
    );
  });
}
async function open(page: Page, baseURL: string, canvasId: string, auth: Auth) {
  await page.goto(baseURL);
  await page.evaluate(
    (auth) =>
      localStorage.setItem("workanything.auth.v1", JSON.stringify(auth)),
    auth,
  );
  await page.goto(`${baseURL}/#canvas=${canvasId}`);
  await page.reload();
  await expect
    .poll(
      async () =>
        JSON.parse(
          (await page
            .locator(".save-status")
            .getAttribute("data-wa-save-state")) ?? "{}",
        ),
      { timeout: 30000 },
    )
    .toMatchObject({
      connection: "online",
      pending: 0,
      localStored: true,
    });
}
const root = (page: Page, id: string) =>
  page.locator(`.canvas-object[data-object-id="${id}"]`);
const visual = (page: Page, id: string) =>
  page.locator(`[data-design-node="${id}"]`).first();
async function select(page: Page, id: string) {
  const search = page.getByRole("textbox", { name: "캔버스 검색" });
  if (!(await search.isVisible()))
    await page
      .getByRole("navigation", { name: "작업 탐색" })
      .getByRole("button", { name: "검색", exact: true })
      .click();
  await search.fill(id);
  await page
    .getByRole("list", { name: "캔버스 검색 결과" })
    .getByRole("button", { name: id, exact: true })
    .click();
}
async function sample(page: Page, ms: number, pan = false) {
  return page.evaluate(
    async ({ ms, pan }) => {
      const frames: number[] = [],
        start = performance.now();
      let previous = start;
      await new Promise<void>((resolve) => {
        function frame(now: number) {
          frames.push(now - previous);
          previous = now;
          if (pan)
            document.querySelector(".canvas-surface")!.dispatchEvent(
              new WheelEvent("wheel", {
                deltaX: Math.sin((now - start) / 200) * 10,
                deltaY: 0,
                bubbles: true,
                cancelable: true,
              }),
            );
          if (now - start >= ms) resolve();
          else requestAnimationFrame(frame);
        }
        requestAnimationFrame(frame);
      });
      const elapsed = performance.now() - start,
        sorted = [...frames].sort((a, b) => a - b),
        p = (q: number) => sorted[Math.floor((sorted.length - 1) * q)] ?? 0;
      const stats = (
        window as unknown as {
          renderStats: {
            scripts: number;
            materials: { renders: number; totalMs: number }[];
          };
        }
      ).renderStats;
      return {
        elapsedMs: elapsed,
        frames: frames.length,
        rafHz: (frames.length / elapsed) * 1000,
        p50Ms: p(0.5),
        p95Ms: p(0.95),
        maxMs: Math.max(...frames),
        scripts: stats.scripts,
        materials: stats.materials.at(-1) ?? { renders: 0, totalMs: 0 },
        dom: {
          roots: document.querySelectorAll(".canvas-object").length,
          nodes: document.querySelectorAll(".design-node").length,
          iframes: document.querySelectorAll(".object-body iframe").length,
        },
      };
    },
    { ms, pan },
  );
}
async function memory(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const { metrics } = await cdp.send("Performance.getMetrics");
  await cdp.detach();
  return Object.fromEntries(
    metrics
      .filter((m) =>
        [
          "JSHeapUsedSize",
          "JSHeapTotalSize",
          "Nodes",
          "Documents",
          "TaskDuration",
          "ScriptDuration",
        ].includes(m.name),
      )
      .map((m) => [m.name, m.value]),
  );
}
async function webCpu(browser: Browser) {
  const cdp = await browser.newBrowserCDPSession();
  const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
  await cdp.detach();
  return processInfo.map(({ id, type, cpuTime }) => ({
    id,
    type,
    cpuSeconds: cpuTime,
  }));
}
async function nativeCpu(app: ElectronApplication) {
  return app.evaluate(({ app }) =>
    app.getAppMetrics().map((p) => ({
      id: p.pid,
      type: p.type,
      cpuSeconds: p.cpu.cumulativeCPUUsage ?? null,
      workingSetKiB: p.memory.workingSetSize,
    })),
  );
}

test("5000개 실제 문서·화면 밖 실행 중단·두 사용자·pan/idle CPU heap cadence", async ({
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(150000);
  const f = await fixture(request, "5,000개와 비활성 실행물");
  const source = object(
    "animated-source",
    10000,
    0,
    { hidden: true, shader: DEFAULT_SHADER_SPEC },
    "shader",
    "void mainImage(out vec4 color, in vec2 p) { color = vec4(0.4 + 0.3*sin(u_time), 0.25, 0.8, 1.0); }",
  );
  const shader = object("visible-shader", 300, 0, {
    design: {
      fills: { s: { id: "s", order: 0, type: "shader", shaderId: source.id } },
    },
  });
  const script = object(
    "visible-script",
    0,
    0,
    { script: structuredClone(DEFAULT_SCRIPT_SPEC) },
    "script",
    DEFAULT_SCRIPT,
  );
  script.width = 270;
  script.height = 160;
  const frame = {
    ...object(
      "large-frame",
      0,
      550,
      { design: { layout: { direction: "none", clip: false } } },
      "frame",
    ),
    width: 20000,
    height: 120,
  };
  const children = Array.from({ length: 200 }, (_, i) => ({
    ...object(
      `nested-${i}`,
      i === 0 ? 0 : 4000 + i * 80,
      560,
      { design: { radius: 4 } },
      "shape",
      `자식 ${i}`,
    ),
    parentId: frame.id,
    width: 60,
    height: 60,
  }));
  const visible = object(
    "peer-note",
    0,
    240,
    {},
    "sticky",
    "5,000개에서도 함께 편집",
  );
  const objects = [source, shader, script, frame, visible, ...children];
  while (objects.length < 5000)
    objects.push(
      object(
        `far-${objects.length}`,
        15000 + (objects.length % 100) * 250,
        3000 + Math.floor(objects.length / 100) * 180,
        { design: { radius: 8 } },
      ),
    );
  for (let offset = 0; offset < objects.length; offset += 1000)
    await f.command(
      objects
        .slice(offset, offset + 1000)
        .map((object) => ({ type: "create", object })),
    );
  expect((await f.read()).objects).toHaveLength(5000);
  const contexts = await Promise.all([
      browser.newContext(),
      browser.newContext(),
    ]),
    a = await contexts[0].newPage(),
    b = await contexts[1].newPage(),
    errors: string[] = [];
  for (const page of [a, b]) {
    await observe(page);
    page.on("pageerror", (error) => errors.push(error.message));
  }
  try {
    await open(a, baseURL!, f.canvas.id, f.owner);
    await open(b, baseURL!, f.canvas.id, f.member);
    await expect(
      a.locator('[data-script-result="visible-script"]'),
    ).toContainText("아이디어");
    await expect
      .poll(() =>
        visual(a, "visible-shader").evaluate(
          (el) => getComputedStyle(el).backgroundImage,
        ),
      )
      .toContain("data%3Aimage%2Fpng");
    expect(await a.locator(".canvas-object").count()).toBeLessThan(20);
    expect(await a.locator(".design-node").count()).toBeLessThan(30);
    await expect(visual(a, "nested-0")).toHaveCount(1);
    await expect(visual(a, "nested-199")).toHaveCount(0);
    const zoom = (deltaY: number) =>
      a.getByTestId("canvas-surface").evaluate((surface, deltaY) => {
        const bounds = surface.getBoundingClientRect();
        surface.dispatchEvent(
          new WheelEvent("wheel", {
            bubbles: true,
            cancelable: true,
            ctrlKey: true,
            clientX: bounds.left + bounds.width / 2,
            clientY: bounds.top + bounds.height / 2,
            deltaY,
          }),
        );
      }, deltaY);
    await zoom(25);
    await expect(a.locator(".zoom-value")).toHaveText("82%");
    await expect(visual(a, "nested-0")).toHaveCount(1);
    await zoom(-25);
    await expect(a.locator(".zoom-value")).toHaveText("100%");
    const heapBefore = await memory(a),
      cpuBefore = await webCpu(browser),
      idle = await sample(a, 2200),
      pan = await sample(a, 2200, true),
      cpuAfter = await webCpu(browser);
    // Real selected wrapper is retained, while its VM/GPU body is suspended offscreen.
    await select(a, "visible-script");
    await a.locator(".canvas-surface").evaluate((el) =>
      el.dispatchEvent(
        new WheelEvent("wheel", {
          deltaX: 5000,
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    await expect(
      root(a, "visible-script").getByLabel("화면 밖 오브젝트"),
    ).toHaveCount(1);
    await expect(
      a.locator('[data-script-result="visible-script"]'),
    ).toHaveCount(0);
    await expect(visual(a, "visible-shader")).toHaveCount(0);
    // A visible Script Inspector is an explicit editor and may recompute; close
    // that separate surface before asserting that all inactive VMs are stopped.
    await a.getByRole("region", { name: "편집 캔버스", exact: true }).focus();
    await a.keyboard.press("Escape");
    await expect(a.locator(".selection-actions")).toHaveCount(0);
    await a.waitForTimeout(750);
    const before = await sample(a, 300);
    const currentScript = (await f.read()).objects.find(
      (item: CanvasObject) => item.id === script.id,
    );
    if (!currentScript) throw new Error("저장된 Script를 찾을 수 없습니다.");
    const changed = {
      ...currentScript.data,
      script: {
        ...structuredClone(DEFAULT_SCRIPT_SPEC),
        values: { label: "화면 밖 새 입력" },
      },
    };
    await f.command([
      { type: "patch", id: script.id, changes: { data: changed } },
    ]);
    const after = await sample(a, 2200);
    expect(after.scripts).toBe(before.scripts);
    expect(after.materials.renders).toBe(before.materials.renders);
    // A different real editor changes the document while A's preview is inactive.
    await select(b, "peer-note");
    await b
      .getByRole("button", { name: "상세 속성 열기", exact: true })
      .click();
    await b.locator(".inspector-placement > summary").click();
    await b.getByLabel("X", { exact: true }).fill("80");
    await b.getByLabel("X", { exact: true }).press("Tab");
    await expect
      .poll(
        async () =>
          (await f.read()).objects.find(
            (o: CanvasObject) => o.id === "peer-note",
          ).x,
      )
      .toBe(80);
    await a.locator(".canvas-surface").evaluate((el) =>
      el.dispatchEvent(
        new WheelEvent("wheel", {
          deltaX: -5000,
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    await expect(
      a.locator('[data-script-result="visible-script"]'),
    ).toContainText("화면 밖 새 입력");
    await expect
      .poll(() =>
        a.evaluate(
          () =>
            (window as unknown as { renderStats: { scripts: number } })
              .renderStats.scripts,
        ),
      )
      .toBeGreaterThan(after.scripts);
    await expect(root(a, "peer-note")).toHaveCSS("left", "80px");
    await expect
      .poll(() =>
        visual(a, "visible-shader").evaluate(
          (el) => getComputedStyle(el).backgroundImage,
        ),
      )
      .toContain("data%3Aimage%2Fpng");
    const restored = await sample(a, 2200),
      heapAfter = await memory(a);
    expect(restored.materials.renders).toBeGreaterThan(after.materials.renders);
    expect(pan.p95Ms).toBeLessThan(150);
    expect(after.dom.roots).toBeLessThan(30);
    expect(heapAfter.JSHeapUsedSize - heapBefore.JSHeapUsedSize).toBeLessThan(
      96 * 1024 * 1024,
    );
    await a.screenshot({ path: artifactPath("large-canvas-owner.png") });
    await b.screenshot({ path: artifactPath("large-canvas-member.png") });
    const navigator = a.getByRole("navigation", { name: "작업 탐색" });
    const hierarchy = navigator.getByRole("button", { name: "하이어라키" });
    const hierarchyList = a.locator('[aria-label="캔버스 하이어라키"]');
    const searchList = a.locator('[aria-label="캔버스 검색 결과"]');
    if ((await hierarchy.getAttribute("aria-expanded")) !== "true")
      await hierarchy.click();
    await expect(hierarchyList).toBeVisible();
    await expect(searchList).toHaveCount(0);
    await hierarchy.click();
    await expect(hierarchyList).toHaveCount(0);
    await expect(searchList).toHaveCount(0);
    await navigator.getByRole("button", { name: "검색", exact: true }).click();
    await a.getByRole("textbox", { name: "캔버스 검색" }).fill("peer-note");
    await expect(
      searchList.getByRole("button", { name: "peer-note" }),
    ).toBeVisible();
    await expect(hierarchyList).toHaveCount(0);
    await writeFile(
      artifactPath("large-canvas-metrics.json"),
      JSON.stringify(
        {
          count: 5000,
          idle,
          pan,
          offscreen: { before, after },
          restored,
          heapBefore,
          heapAfter,
          cpuBefore,
          cpuAfter,
          scope:
            "Two real contexts in one isolated web Chromium. CPU cumulative seconds for each process; RAF callback cadence is not compositor FPS. GPU jobs and Script Worker messages observed without replacing their execution. Background runtime host processes intentionally remain owner-controlled.",
          errors,
        },
        null,
        2,
      ),
    );
    expect(errors).toEqual([]);
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
  }
});

test("지원 디자인 대표 모델의 macOS 앱/웹 실제 pixel·geometry·CPU heap cadence", async ({
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(150000);
  expect(process.platform).toBe("darwin");
  expect(process.env.WA_TEST_NATIVE_PROFILE).toBeTruthy();
  const f = await fixture(request, "native/web 디자인 행렬"),
    mesh = createMesh(3, 3);
  const stops = {
    a: { id: "a", order: 0, offset: 0, color: "#f04872" },
    b: { id: "b", order: 1, offset: 1, color: "#2559d6" },
  };
  const nodes: CanvasObject[] = [
    object("shape", 0, 0, {
      shape: "ellipse",
      design: {
        fills: { s: { id: "s", order: 0, type: "solid", color: "#e34b70" } },
        opacity: 0.8,
      },
    }),
    object(
      "path",
      220,
      0,
      {
        design: {
          path: {
            closed: true,
            points: {
              a: { id: "a", order: 0, x: 10, y: 80, outX: 40, outY: -90 },
              b: { id: "b", order: 1, x: 160, y: 20, inX: -40, inY: 70 },
              c: { id: "c", order: 2, x: 170, y: 85 },
            },
          },
          fills: { s: { id: "s", order: 0, type: "solid", color: "#5e6de0" } },
          stroke: { color: "#132451", width: 3, align: "center" },
        },
      },
      "path",
    ),
    object(
      "text",
      440,
      0,
      {
        design: {
          typography: { size: 22, weight: 600, lineHeight: 1.5 },
          foreground: "#293455",
        },
      },
      "text",
      "한글과 English\n함께 편집",
    ),
    object("linear", 0, 140, {
      design: {
        fills: {
          s: {
            id: "s",
            order: 0,
            type: "linear",
            angle: 35,
            length: 70,
            cx: 40,
            cy: 60,
            stops,
          },
        },
      },
    }),
    object("radial", 220, 140, {
      design: {
        fills: {
          s: {
            id: "s",
            order: 0,
            type: "radial",
            rx: 35,
            ry: 70,
            rotation: 28,
            stops,
          },
        },
      },
    }),
    object("mesh", 440, 140, {
      design: { fills: { s: { id: "s", order: 0, type: "mesh", mesh } } },
    }),
    object("angular", 0, 280, {
      design: {
        fills: { s: { id: "s", order: 0, type: "angular", angle: 45, stops } },
      },
    }),
    object("shader-fill", 220, 280, {
      design: {
        fills: {
          s: { id: "s", order: 0, type: "shader", shaderId: "constant-source" },
        },
      },
    }),
    object(
      "flex",
      440,
      280,
      {
        design: {
          layout: {
            direction: "horizontal",
            gap: 8,
            padding: 10,
            align: "center",
            justify: "space-between",
            clip: true,
          },
        },
      },
      "frame",
    ),
    {
      ...object(
        "flex-a",
        450,
        290,
        { design: { layout: { widthMode: "fixed" }, radius: 8 } },
        "shape",
        "A",
      ),
      parentId: "flex",
      width: 40,
      height: 40,
    },
    {
      ...object(
        "flex-b",
        500,
        290,
        { design: { layout: { widthMode: "fill" }, radius: 8 } },
        "shape",
        "B",
      ),
      parentId: "flex",
      width: 20,
      height: 60,
    },
    object("master", 10000, 420, { design: { radius: 8 } }, "component"),
    {
      ...object(
        "master-label",
        10010,
        430,
        { design: { typography: { size: 20 } } },
        "text",
        "원본",
      ),
      parentId: "master",
      width: 160,
      height: 70,
    },
    object(
      "instance",
      0,
      420,
      {
        instance: {
          sourceId: "master",
          overrideFields: { "master-label|text": "재정의" },
        },
      },
      "instance",
    ),
    object("theme", 220, 420, {
      design: {
        bindings: { "design.fills.s.color": "color-var" },
        fills: { s: { id: "s", order: 0, type: "solid", color: "#000" } },
      },
    }),
    object(
      "color-var",
      10000,
      0,
      {
        variable: {
          name: "색",
          type: "color",
          value: "#f00",
          values: {
            dark: {
              id: "dark",
              order: 0,
              when: { mode: "dark" },
              value: "#37a38a",
            },
          },
        },
      },
      "variable",
    ),
    object(
      "doc-theme",
      10000,
      0,
      { theme: { selected: { mode: "dark" } } },
      "theme",
    ),
    object(
      "constant-source",
      10000,
      0,
      { hidden: true, shader: DEFAULT_SHADER_SPEC },
      "shader",
      "void mainImage(out vec4 color, in vec2 p) { color=vec4(p.x/u_resolution.x,0.3,0.7,1.0); }",
    ),
  ];
  for (const [index, align] of ["inside", "center", "outside"].entries())
    nodes.push(
      object(`style-${align}`, index * 220, 560, {
        design: {
          opacity: 0.85,
          blend: "multiply",
          radius: 10,
          fills: {
            a: { id: "a", order: 0, type: "solid", color: "#f5c488" },
            b: {
              id: "b",
              order: 1,
              type: "solid",
              color: "#6c8fea",
              opacity: 0.45,
            },
          },
          stroke: { color: "#24324f", width: 5, align },
          shadows: {
            s: {
              id: "s",
              order: 0,
              x: 4,
              y: 4,
              blur: 4,
              spread: 1,
              color: "#242e4870",
            },
          },
          blur: 0.4,
        },
      }),
    );
  await f.command(nodes.map((object) => ({ type: "create", object })));
  let context: BrowserContext | undefined;
  let packaged: { executable: string; builtAt: string } | undefined;
  for (const entry of (await readdir(resolve("apps/desktop/dist")))
    .sort()
    .reverse())
    try {
      packaged = JSON.parse(
        await readFile(
          join(resolve("apps/desktop/dist"), entry, "desktop-build.json"),
          "utf8",
        ),
      );
      break;
    } catch {}
  expect(packaged).toBeTruthy();
  const profile = process.env.WA_TEST_NATIVE_PROFILE!;
  await mkdir(profile, { recursive: true });
  await writeFile(
    join(profile, "desktop.json"),
    JSON.stringify({ mode: "remote", endpoint: baseURL, localPort: 0 }),
    { mode: 0o600 },
  );
  const app = await _electron.launch({
    executablePath: packaged!.executable,
    env: {
      ...process.env,
      WA_DESKTOP_TEST_MODE: "1",
      WA_DESKTOP_TEST_PROFILE: profile,
    },
    timeout: 20000,
  });
  try {
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setContentSize(1440, 1000);
      win.show();
      win.focus();
    });
    const native = await app.firstWindow();
    await observe(native);
    await native.waitForURL(baseURL + "/**");
    await open(native, baseURL!, f.canvas.id, f.owner);
    const size = await native.evaluate(() => ({
      width: innerWidth,
      height: innerHeight,
      deviceScaleFactor: devicePixelRatio,
    }));
    context = await browser.newContext({
      viewport: { width: size.width, height: size.height },
      deviceScaleFactor: size.deviceScaleFactor,
    });
    const web = await context.newPage();
    await observe(web);
    await open(web, baseURL!, f.canvas.id, f.owner);
    for (const page of [web, native]) {
      await expect
        .poll(() =>
          visual(page, "mesh").evaluate(
            (el) => getComputedStyle(el).backgroundImage,
          ),
        )
        .toContain("data%3Aimage%2Fpng");
      await expect
        .poll(() =>
          visual(page, "shader-fill").evaluate(
            (el) => getComputedStyle(el).backgroundImage,
          ),
        )
        .toContain("data%3Aimage%2Fpng");
      await expect(visual(page, "instance")).toContainText("재정의");
      await expect(visual(page, "theme")).toHaveCSS(
        "background-image",
        "linear-gradient(rgb(55, 163, 138), rgb(55, 163, 138))",
      );
    }
    const compare: Record<string, unknown> = {};
    for (const id of [
      "shape",
      "path",
      "text",
      "linear",
      "radial",
      "mesh",
      "angular",
      "shader-fill",
      "flex",
      "instance",
      "theme",
      "style-inside",
      "style-center",
      "style-outside",
    ]) {
      const measure = (el: Element) => {
        const r = el.getBoundingClientRect(),
          s = getComputedStyle(el);
        return {
          x: r.x,
          y: r.y,
          width: r.width,
          height: r.height,
          color: s.color,
          font: s.font,
          opacity: s.opacity,
          outline: s.outlineWidth,
          offset: s.outlineOffset,
          authoredOffset: (el as HTMLElement).style.outlineOffset,
          dpr: devicePixelRatio,
          blur: s.filter,
          blend: s.mixBlendMode,
          shadow: s.boxShadow,
        };
      };
      const geometry = {
        web: await visual(web, id).evaluate(measure),
        native: await visual(native, id).evaluate(measure),
      };
      // These two Chromium versions report half-pixel outline-offset differently
      // even at the same DPR. Keep authoring exact; record this observed <=0.5px
      // computed-style difference and compare actual edge pixels below.
      expect(
        Math.abs(
          parseFloat(geometry.native.offset) - parseFloat(geometry.web.offset),
        ),
      ).toBeLessThanOrEqual(0.5);
      const comparable = ({ offset: _offset, ...value }: typeof geometry.web) =>
        value;
      expect(comparable(geometry.native)).toEqual(comparable(geometry.web));
      const a = await visual(web, id).screenshot({ scale: "css" }),
        b = await visual(native, id).screenshot({ scale: "css" });
      const delta = await web.evaluate(
        async ({ a, b }) => {
          const decode = async (value: string) => {
            const img = new Image();
            img.src = `data:image/png;base64,${value}`;
            await img.decode();
            const c = document.createElement("canvas");
            c.width = img.width;
            c.height = img.height;
            const ctx = c.getContext("2d", { willReadFrequently: true })!;
            ctx.drawImage(img, 0, 0);
            return {
              width: c.width,
              height: c.height,
              bytes: ctx.getImageData(0, 0, c.width, c.height).data,
            };
          };
          const x = await decode(a),
            y = await decode(b);
          if (x.width !== y.width || x.height !== y.height)
            throw Error("pixel dimensions differ");
          let total = 0,
            max = 0,
            changed = 0;
          for (let i = 0; i < x.bytes.length; i++) {
            const d = Math.abs(x.bytes[i] - y.bytes[i]);
            total += d;
            max = Math.max(max, d);
            if (d > 16) changed++;
          }
          return {
            meanChannelError: total / x.bytes.length,
            maxChannelError: max,
            channelsOver16Fraction: changed / x.bytes.length,
            width: x.width,
            height: x.height,
            webCenter: [
              ...x.bytes.slice(
                (Math.floor(x.height / 2) * x.width + Math.floor(x.width / 2)) *
                  4,
                (Math.floor(x.height / 2) * x.width + Math.floor(x.width / 2)) *
                  4 +
                  4,
              ),
            ],
            nativeCenter: [
              ...y.bytes.slice(
                (Math.floor(y.height / 2) * y.width + Math.floor(y.width / 2)) *
                  4,
                (Math.floor(y.height / 2) * y.width + Math.floor(y.width / 2)) *
                  4 +
                  4,
              ),
            ],
          };
        },
        { a: a.toString("base64"), b: b.toString("base64") },
      );
      expect(delta.meanChannelError).toBeLessThan(8);
      expect(delta.channelsOver16Fraction).toBeLessThan(0.12);
      if (id === "theme") {
        const canvasPixel = (page: Page) =>
          page.evaluate(() => {
            const c = document.createElement("canvas");
            c.width = c.height = 1;
            const ctx = c.getContext("2d", {
              colorSpace: "srgb",
              willReadFrequently: true,
            })!;
            ctx.fillStyle = "#37a38a";
            ctx.fillRect(0, 0, 1, 1);
            return [...ctx.getImageData(0, 0, 1, 1).data];
          });
        const sourcePixels = {
          web: await canvasPixel(web),
          native: await canvasPixel(native),
        };
        expect(sourcePixels.web).toEqual([55, 163, 138, 255]);
        expect(sourcePixels.native).toEqual([55, 163, 138, 255]);
        const nativeDisplay = await app.evaluate(
          ({ app, BrowserWindow, screen }) => {
            const window = BrowserWindow.getAllWindows().find((win) =>
              win.webContents.getURL().startsWith("http"),
            )!;
            return {
              colorSpace: screen.getDisplayMatching(window.getBounds())
                .colorSpace,
              forcedColorProfile: app.commandLine.getSwitchValue(
                "force-color-profile",
              ),
              electron: process.versions.electron,
              chrome: process.versions.chrome,
            };
          },
        );
        await writeFile(artifactPath("matrix-theme-web.png"), a);
        await writeFile(artifactPath("matrix-theme-native.png"), b);
        await writeFile(
          artifactPath("matrix-theme-diagnostic.json"),
          JSON.stringify(
            {
              sourcePixels,
              screenCapture: {
                web: delta.webCenter,
                native: delta.nativeCenter,
              },
              pngChunks: { web: pngColorChunks(a), native: pngColorChunks(b) },
              nativeDisplay,
              policy:
                "Authored CSS and sRGB 2D source exact. Captured native/web RGB compared with existing native paint tolerance 3/255; alpha exact. Display/profile capture boundary is observed, not a claim that its cause was isolated.",
            },
            null,
            2,
          ),
        );
        expect(delta.webCenter).toEqual([55, 163, 138, 255]);
        for (const [channel, expected] of [55, 163, 138].entries())
          expect(
            Math.abs(delta.nativeCenter[channel] - expected),
          ).toBeLessThanOrEqual(3);
        expect(delta.nativeCenter[3]).toBe(255);
      }
      compare[id] = { geometry, delta };
    }
    // Capture the shared camera before the timing loop deliberately sends one
    // input per RAF; different refresh rates produce different final pan sums.
    await web.screenshot({
      path: artifactPath("design-matrix-web-aligned.png"),
    });
    await native.screenshot({
      path: artifactPath("design-matrix-native-aligned.png"),
    });
    const webCpuBefore = await webCpu(browser),
      nativeCpuBefore = await nativeCpu(app),
      heap = {
        webBefore: await memory(web),
        nativeBefore: await memory(native),
      };
    const cadence = {
      web: await sample(web, 2200, true),
      native: await sample(native, 2200, true),
    };
    const usage = {
      webBefore: webCpuBefore,
      webAfter: await webCpu(browser),
      nativeBefore: nativeCpuBefore,
      nativeAfter: await nativeCpu(app),
    };
    const finalHeap = { web: await memory(web), native: await memory(native) };
    expect(cadence.web.p95Ms).toBeLessThan(150);
    expect(cadence.native.p95Ms).toBeLessThan(150);
    await web.screenshot({ path: artifactPath("design-matrix-web.png") });
    await native.screenshot({ path: artifactPath("design-matrix-native.png") });
    await writeFile(
      artifactPath("design-matrix-metrics.json"),
      JSON.stringify(
        {
          platform: process.platform,
          arch: process.arch,
          packageBuiltAt: packaged!.builtAt,
          viewport: size,
          compare,
          cadence,
          usage,
          heap,
          finalHeap,
          scope:
            "Actual packaged macOS Electron and isolated web Chromium load the same frozen web build, document and ACL. Representative supported model; tolerance mean8/255 and fraction>.16 under12%, geometry/style exact. RAF callback cadence is not compositor presented FPS. CPU cumulative seconds from CDP SystemInfo/Electron getAppMetrics; JS heap separate from OS working set and GPU memory.",
        },
        null,
        2,
      ),
    );
  } finally {
    await quitNative(app, {
      strategy: "sdk",
      samplePath: artifactPath("matrix-native-quit-sample.txt"),
      onDiagnostic: async (value) =>
        writeFile(
          artifactPath("matrix-native-quit.json"),
          JSON.stringify(value, null, 2),
        ),
    });
    await context?.close();
  }
});

test("카메라 이동 중 실제 CodeMirror selection·scroll·한글 조합과 선택된 요청의 로컬 초안 유지", async ({
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(90000);
  const f = await fixture(request, "편집 상태와 화면 밖 표시"),
    text = Array.from(
      { length: 80 },
      (_, i) => `line ${i} - shared content`,
    ).join("\n");
  await f.command(
    [
      {
        ...object("editing-code", 0, 0, {}, "code", text),
        width: 360,
        height: 220,
      },
      {
        ...object(
          "local-request",
          430,
          0,
          {
            request: { method: "GET", urlTemplate: "https://example.test/api" },
          },
          "request",
        ),
        width: 360,
        height: 360,
      },
    ].map((object) => ({ type: "create", object })),
  );
  const contexts = await Promise.all([
      browser.newContext(),
      browser.newContext(),
    ]),
    a = await contexts[0].newPage(),
    b = await contexts[1].newPage(),
    errors: string[] = [];
  for (const page of [a, b])
    page.on("pageerror", (error) => errors.push(error.message));
  const pan = async (deltaX: number) =>
    a.locator(".canvas-surface").evaluate(
      (el, deltaX) =>
        el.dispatchEvent(
          new WheelEvent("wheel", {
            deltaX,
            bubbles: true,
            cancelable: true,
          }),
        ),
      deltaX,
    );
  const wheelZoom = async (deltaY: number, percent: string) => {
    const surface = await a.locator(".canvas-surface").boundingBox();
    await a.mouse.move(
      surface!.x + surface!.width - 32,
      surface!.y + surface!.height - 80,
    );
    await a.keyboard.down("Control");
    try {
      await a.mouse.wheel(0, deltaY);
    } finally {
      await a.keyboard.up("Control");
    }
    await expect(a.locator(".zoom-value")).toHaveText(percent);
  };
  try {
    await open(a, baseURL!, f.canvas.id, f.owner);
    await open(b, baseURL!, f.canvas.id, f.member);
    await root(a, "editing-code").dblclick();
    const editor = root(a, "editing-code").locator(".object-body .cm-content"),
      peerEditor = root(b, "editing-code").locator(".object-body .cm-content");
    await editor.focus();
    await a.keyboard.press("ControlOrMeta+End");
    await a.keyboard.press("Home");
    await a.keyboard.press("Shift+ArrowRight");
    await a.keyboard.press("Shift+ArrowRight");
    const handle = await editor.elementHandle();
    const state = () =>
      editor.evaluate((el) => {
        const s = getSelection();
        return {
          anchor: s?.anchorOffset,
          focus: s?.focusOffset,
          selection: s?.toString(),
          scroll: el.closest(".cm-scroller")!.scrollTop,
          focused: document.activeElement === el,
        };
      });
    const viewportState = () =>
      editor.evaluate((el) => {
        const scroller = el.closest(".cm-scroller") as HTMLElement,
          box = scroller.getBoundingClientRect(),
          scale = box.height / scroller.offsetHeight,
          selection = getSelection(),
          range = selection?.rangeCount
            ? selection.getRangeAt(0).getBoundingClientRect()
            : null,
          style = getComputedStyle(el);
        return {
          scrollTop: scroller.scrollTop,
          scrollHeight: scroller.scrollHeight,
          clientHeight: scroller.clientHeight,
          contentHeight: (el as HTMLElement).offsetHeight,
          paddingTop: style.paddingTop,
          paddingBottom: style.paddingBottom,
          font: style.font,
          lineHeight: style.lineHeight,
          fontStatus: document.fonts.status,
          scale,
          selectionY: range ? (range.y - box.y) / scale : null,
          gaps: [...el.querySelectorAll(".cm-gap")].map(
            (gap) => (gap as HTMLElement).style.height,
          ),
          visible: [...el.querySelectorAll(".cm-line")]
            .map((line) => ({
              text: line.textContent,
              rect: line.getBoundingClientRect(),
            }))
            .filter(
              ({ rect }) => rect.bottom > box.top && rect.top < box.bottom,
            )
            .map(({ text, rect }) => ({
              text,
              top: (rect.top - box.top) / scale,
              height: rect.height / scale,
            })),
        };
      });
    const before = await state();
    const beforeViewport = await viewportState();
    const exactEditing = ({ scroll: _scroll, ...value }: typeof before) =>
      value;
    const preservedViewport = (value: typeof beforeViewport) => {
      for (const key of [
        "clientHeight",
        "paddingTop",
        "paddingBottom",
        "font",
        "lineHeight",
      ] as const)
        expect(value[key]).toEqual(beforeViewport[key]);
      const visible = new Set(value.visible.map((line) => line.text));
      for (const line of beforeViewport.visible)
        expect(visible.has(line.text)).toBe(true);
      expect(value.selectionY).not.toBeNull();
      expect(value.selectionY!).toBeGreaterThanOrEqual(0);
      expect(value.selectionY!).toBeLessThan(value.clientHeight);
      // CM remeasures virtual placeholders at a new CSS scale. Preserve the
      // visible document/selection context within one measured text row, rather
      // than pretending the old placeholder's raw scrollTop is immutable.
      const rowHeight = Math.max(
        ...beforeViewport.visible.map((line) => line.height),
      );
      expect(
        Math.abs(value.selectionY! - beforeViewport.selectionY!),
      ).toBeLessThanOrEqual(rowHeight);
      if (value.scrollTop !== beforeViewport.scrollTop) {
        expect(value.scrollHeight).not.toBe(beforeViewport.scrollHeight);
        expect(value.gaps).not.toEqual(beforeViewport.gaps);
      }
    };
    expect(before.selection).toBe("li");
    expect(before.scroll).toBeGreaterThan(0);
    expect(before.focused).toBe(true);
    const beforeZoomObject = (await f.read()).objects.find(
      (o: CanvasObject) => o.id === "editing-code",
    );
    await wheelZoom(1000, "15%");
    expect(
      await editor.evaluate((el, previous) => el === previous, handle),
    ).toBe(true);
    const atLowZoom = await state();
    const lowZoomViewport = await viewportState();
    expect(exactEditing(atLowZoom)).toEqual(exactEditing(before));
    preservedViewport(lowZoomViewport);
    expect((await root(a, "editing-code").boundingBox())!.width).toBeCloseTo(
      54,
      1,
    );
    await a.screenshot({
      path: artifactPath("retained-editing-state-zoom15.png"),
    });
    await wheelZoom(-Math.log(1 / 0.15) / 0.008, "100%");
    expect(
      await editor.evaluate((el, previous) => el === previous, handle),
    ).toBe(true);
    const immediateRestore = await state(),
      immediateViewport = await viewportState();
    await a.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    const afterZoomRestore = await state(),
      restoredViewport = await viewportState();
    await writeFile(
      artifactPath("retained-lowzoom-diagnostic.json"),
      JSON.stringify(
        {
          before,
          beforeViewport,
          atLowZoom,
          lowZoomViewport,
          immediateRestore,
          immediateViewport,
          afterZoomRestore,
          restoredViewport,
        },
        null,
        2,
      ),
    );
    expect(exactEditing(afterZoomRestore)).toEqual(exactEditing(before));
    preservedViewport(restoredViewport);
    expect(
      (await f.read()).objects.find(
        (o: CanvasObject) => o.id === "editing-code",
      ),
    ).toEqual(beforeZoomObject);
    await pan(3000);
    expect(
      await editor.evaluate((el, previous) => el === previous, handle),
    ).toBe(true);
    expect(await state()).toEqual(afterZoomRestore);
    await pan(-3000);
    const afterPanRestore = await state();
    expect(afterPanRestore).toEqual(afterZoomRestore);
    await a.keyboard.press("ControlOrMeta+End");
    const cdp = await contexts[0].newCDPSession(a);
    await cdp.send("Input.imeSetComposition", {
      text: "ㅎ",
      selectionStart: 1,
      selectionEnd: 1,
    });
    await pan(3000);
    expect(
      await editor.evaluate((el, previous) => el === previous, handle),
    ).toBe(true);
    await root(b, "editing-code").dblclick();
    await peerEditor.focus();
    await b.keyboard.press("ControlOrMeta+Home");
    await b.keyboard.insertText("REMOTE-");
    await expect(b.locator(".save-status")).toContainText("서버에 저장됨");
    await cdp.send("Input.imeSetComposition", {
      text: "한글",
      selectionStart: 2,
      selectionEnd: 2,
    });
    await cdp.send("Input.insertText", { text: "한글" });
    await a.keyboard.insertText("!");
    await pan(-3000);
    await expect
      .poll(
        async () =>
          (await f.read()).objects.find(
            (o: CanvasObject) => o.id === "editing-code",
          ).text,
      )
      .toBe(`REMOTE-${text}한글!`);
    await expect(editor.locator(".cm-line").last()).toContainText("한글!");
    await expect(peerEditor.locator(".cm-line").first()).toContainText(
      "REMOTE-",
    );
    await cdp.detach();
    await handle?.dispose();
    await select(a, "local-request");
    const form = root(a, "local-request"),
      url = form.getByLabel("실제 요청 URL", { exact: true });
    await url.fill("https://example.test/device-only-draft");
    await form.getByText("로컬 헤더·요청 본문", { exact: true }).click();
    await form
      .getByLabel("로컬 요청 헤더", { exact: true })
      .fill('{"X-Test-Draft":"local only"}');
    const formHandle = await url.elementHandle();
    await wheelZoom(1000, "15%");
    await expect(url).toHaveValue("https://example.test/device-only-draft");
    await expect(
      form.getByLabel("로컬 요청 헤더", { exact: true }),
    ).toHaveValue('{"X-Test-Draft":"local only"}');
    expect(
      await url.evaluate((el, previous) => el === previous, formHandle),
    ).toBe(true);
    await a.screenshot({
      path: artifactPath("retained-local-draft-zoom15.png"),
    });
    await wheelZoom(-Math.log(1 / 0.15) / 0.008, "100%");
    await expect(url).toHaveValue("https://example.test/device-only-draft");
    await expect(
      form.getByLabel("로컬 요청 헤더", { exact: true }),
    ).toHaveValue('{"X-Test-Draft":"local only"}');
    await pan(3000);
    await expect(url).toHaveValue("https://example.test/device-only-draft");
    expect(
      await url.evaluate((el, previous) => el === previous, formHandle),
    ).toBe(true);
    await pan(-3000);
    await expect(
      form.getByLabel("로컬 요청 헤더", { exact: true }),
    ).toHaveValue('{"X-Test-Draft":"local only"}');
    const saved = await f.read();
    expect(JSON.stringify(saved.objects)).not.toContain("device-only-draft");
    expect(JSON.stringify(saved.objects)).not.toContain("X-Test-Draft");
    await a.screenshot({ path: artifactPath("retained-editing-state.png") });
    await writeFile(
      artifactPath("retained-editing-state.json"),
      JSON.stringify(
        {
          before,
          lowZoom: {
            percent: 15,
            atLowZoom,
            afterZoomRestore,
            sourceUnchanged: true,
            requestDraftPreserved: true,
          },
          afterSelectionScroll: afterPanRestore,
          composition: {
            expected: `REMOTE-${text}한글!`,
            actual: saved.objects.find(
              (o: CanvasObject) => o.id === "editing-code",
            ).text,
          },
          sameEditorNode: true,
          sameLocalFormNode: true,
          requestDraftWasNotShared: true,
          errors,
          scope:
            "Real CodeMirror and CDP browser composition while camera changes and second user inserts Y.Text. This is not OS-native/physical keyboard IME evidence. Selected request device-only form retained without executing HTTP or sharing credentials.",
        },
        null,
        2,
      ),
    );
    await formHandle?.dispose();
    expect(errors).toEqual([]);
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
  }
});
