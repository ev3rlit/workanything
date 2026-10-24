import {
  expect,
  test,
  _electron,
  type Page,
  type Locator,
} from "@playwright/test";
import { artifactPath } from "./artifacts";
import { createMesh } from "../src/paint";
import type { CanvasObject } from "../src/document";
import { DEFAULT_SHADER, CONTENT_SHADER } from "../src/shaderPolicy";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { unzipSync, strFromU8 } from "fflate";
import { PDFDocument, PDFDict, PDFName } from "pdf-lib";
import valueParser from "postcss-value-parser";
import { quitNative } from "./nativeQuit";
const commit = async (page: Page, label: string, value: string) => {
  const input = page.getByLabel(label, { exact: true });
  await input.fill(value);
  await input.press("Tab");
};
async function pixels(locator: Locator) {
  const raw = await locator.evaluate(
    (node) => getComputedStyle(node).backgroundImage,
  );
  const value = valueParser(raw).nodes.find(
    (node) => node.type === "function" && node.value.toLowerCase() === "url",
  );
  const source =
    value?.type === "function"
      ? valueParser.stringify(value.nodes).replace(/^(["'])([\s\S]*)\1$/, "$2")
      : "";
  if (!source.startsWith("data:image/svg+xml")) return [] as number[][];
  return locator.evaluate(async (_node, source) => {
    const image = new Image();
    image.src = source;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = 200;
    canvas.height = 120;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(image, 0, 0, 200, 120);
    return [
      [10, 10],
      [50, 30],
      [100, 60],
      [150, 90],
      [190, 110],
    ].map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data]);
  }, source);
}
test("효과 실제 공동 편집·GPU·유한 캡처·native/web 모델 비교", async ({
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(180000);
  const started = performance.now(),
    timings: { stage: string; elapsedMs: number }[] = [];
  const mark = (stage: string) =>
    timings.push({ stage, elapsedMs: performance.now() - started });
  mark("start");
  const password = "Effects-test-passphrase-2026!",
    stamp = Date.now();
  const register = async (name: string) =>
    await (
      await request.post("/api/register", {
        data: {
          name,
          email: `effects-${name}-${stamp}@example.test`,
          password,
        },
      })
    ).json();
  const owner = await register("owner"),
    member = await register("member"),
    headers = { Authorization: `Bearer ${owner.token}` };
  const { project } = await (
    await request.post("/api/projects", {
      headers,
      data: { title: "유한 효과 실측" },
    })
  ).json();
  const { canvas } = await (
    await request.post(`/api/projects/${project.id}/canvases`, {
      headers,
      data: { title: "동일 모델·다른 참여자" },
    })
  ).json();
  expect(
    (
      await request.post(`/api/projects/${project.id}/members`, {
        headers,
        data: { email: member.user.email, role: "editor" },
      })
    ).ok(),
  ).toBeTruthy();
  const mesh = createMesh(3, 3),
    points = Object.values(mesh.points).sort(
      (a, b) => a.row - b.row || a.column - b.column,
    );
  const node = (
    id: string,
    x: number,
    y: number,
    data: Record<string, unknown>,
    text = "",
  ): CanvasObject => ({
    id,
    kind: "shape",
    title: id,
    x,
    y,
    width: 200,
    height: 120,
    z: 0,
    color: "#ffffff",
    text,
    data,
    contentVersion: 1,
  });
  const linear = {
    id: "linear",
    order: 0,
    type: "linear",
    angle: 90,
    length: 60,
    cx: 40,
    cy: 50,
    opacity: 0.8,
    stops: {
      a: { id: "a", order: 0, offset: 0, color: "#ff0000", opacity: 0.3 },
      b: { id: "b", order: 1, offset: 1, color: "#0000ff", opacity: 1 },
    },
  };
  const objects: CanvasObject[] = [
    node("mesh", 0, 0, {
      design: { fills: { mesh: { id: "mesh", order: 0, type: "mesh", mesh } } },
    }),
    node("linear", 240, 0, { design: { fills: { linear } } }),
    node("radial", 480, 0, {
      design: {
        fills: {
          radial: {
            ...linear,
            id: "radial",
            type: "radial",
            rx: 30,
            ry: 55,
            rotation: 35,
          },
        },
      },
    }),
    node("angular", 0, 170, {
      design: {
        fills: {
          angular: {
            ...linear,
            id: "angular",
            type: "angular",
            rx: 50,
            ry: 35,
            angle: 25,
          },
        },
      },
    }),
    node("shader-fill", 240, 170, {
      design: {
        fills: {
          shader: {
            id: "shader",
            order: 0,
            type: "shader",
            shaderId: "source",
          },
        },
      },
    }),
    node(
      "effect",
      480,
      170,
      {
        design: {
          fills: {
            solid: { id: "solid", order: 0, type: "solid", color: "#ec796a" },
          },
          shaderEffects: {
            e: { id: "e", order: 0, shaderId: "effect-source" },
          },
          typography: { size: 24 },
          foreground: "#fff",
        },
      },
      "실제 콘텐츠",
    ),
    {
      ...node("source", 0, 340, {
        shader: {
          namespace: "workanything.shader.v1",
          uniforms: {
            enabled: {
              id: "enabled",
              name: "enabled",
              type: "boolean",
              value: false,
            },
            tint: { id: "tint", name: "tint", type: "color", value: "#40c4a3" },
            gain: {
              id: "gain",
              name: "gain",
              type: "number",
              value: 0.35,
              variableId: "variable",
            },
          },
        },
      }),
      kind: "shader",
      text: "void mainImage(out vec4 color, in vec2 coord){ color=vec4(gain,coord.y/u_resolution.y,0.5,1.0); }",
    },
    {
      ...node("effect-source", 240, 340, {
        shader: { namespace: "workanything.shader.v1", uniforms: {} },
      }),
      kind: "shader",
      text: CONTENT_SHADER,
    },
    {
      ...node("variable", 0, 0, {
        variable: { id: "variable", name: "gain", type: "number", value: 0.35 },
      }),
      kind: "variable",
    },
  ];
  for (const [index, align] of ["inside", "center", "outside"].entries())
    objects.push(
      node(
        `style-${align}`,
        index * 240,
        510,
        {
          design: {
            fills: {
              a: {
                id: "a",
                order: 0,
                type: "solid",
                color: "#ff9a65",
                opacity: 0.7,
              },
              b: {
                id: "b",
                order: 1,
                type: "solid",
                color: "#719eea",
                opacity: 0.4,
                blend: "multiply",
              },
            },
            stroke: { width: 8, color: "#21447a", align },
            opacity: 0.8,
            blend: "multiply",
            radius: 12,
            blur: 0.7,
            shadows: {
              outer: {
                id: "outer",
                order: 0,
                x: 6,
                y: 8,
                blur: 12,
                spread: 2,
                color: "#23345866",
              },
              inner: {
                id: "inner",
                order: 1,
                x: 2,
                y: 3,
                blur: 4,
                spread: 0,
                color: "#25466955",
                inset: true,
              },
            },
          },
        },
        "",
      ),
    );
  const seeded = await request.post(`/api/canvases/${canvas.id}/commands`, {
    headers,
    data: {
      protocolVersion: 1,
      schemaVersion: 1,
      idempotencyKey: crypto.randomUUID(),
      operations: objects.map((object) => ({ type: "create", object })),
    },
  });
  expect(seeded.ok(), await seeded.text()).toBeTruthy();
  const contexts = await Promise.all([
      browser.newContext({ viewport: { width: 1700, height: 1100 } }),
      browser.newContext({ viewport: { width: 1700, height: 1100 } }),
    ]),
    [a, b] = await Promise.all(contexts.map((context) => context.newPage()));
  const errors: string[] = [];
  a.on("pageerror", (e) => errors.push(e.message));
  b.on("pageerror", (e) => errors.push(e.message));
  const open = async (page: Page, auth: unknown) => {
    await page.goto(baseURL!);
    await page.evaluate(
      (auth) =>
        localStorage.setItem("workanything.auth.v1", JSON.stringify(auth)),
      auth,
    );
    await page.goto(`${baseURL}/#canvas=${canvas.id}`);
    await page.reload();
    await expect(page.locator(".save-status")).toContainText("서버에 저장됨");
    await page.getByRole("button", { name: "모두 보기", exact: true }).click();
  };
  await a.addInitScript(() => {
    (globalThis as unknown as { materialCosts: unknown[] }).materialCosts = [];
    window.addEventListener("workanything:material-metrics", (event) =>
      (
        globalThis as unknown as { materialCosts: unknown[] }
      ).materialCosts.push((event as CustomEvent).detail),
    );
  });
  await open(a, owner);
  await open(b, member);
  mark("two-client-open");
  const select = async (page: Page, id: string) => {
    await page
      .getByRole("listbox", { name: "캔버스 오브젝트" })
      .getByRole("option", { name: id, exact: true })
      .click();
  };
  const details = async (page: Page, title: string) => {
    const summary = page
      .locator(".design-panel summary")
      .filter({ hasText: new RegExp(`^${title}$`) });
    if ((await summary.locator("..").getAttribute("open")) === null)
      await summary.click();
  };
  const visual = (page: Page, id: string) =>
    page.locator(`[data-object-id="${id}"] .design-node`).first();
  await expect
    .poll(
      async () =>
        await visual(a, "mesh").evaluate(
          (el) => getComputedStyle(el).backgroundImage,
        ),
      { timeout: 30000 },
    )
    .toContain("data%3Aimage%2Fpng");
  await expect
    .poll(
      async () =>
        await visual(a, "shader-fill").evaluate(
          (el) => getComputedStyle(el).backgroundImage,
        ),
      { timeout: 30000 },
    )
    .toContain("data%3Aimage%2Fpng");
  await expect(visual(a, "effect")).toHaveClass(/shader-effect-rendered/, {
    timeout: 30000,
  });
  const initial = await pixels(visual(a, "mesh"));
  expect(
    new Set(initial.map((p) => p.slice(0, 3).join())).size,
  ).toBeGreaterThan(3);
  await select(a, "mesh");
  await select(b, "mesh");
  await details(a, "채우기 · 그라디언트");
  await details(b, "채우기 · 그라디언트");
  await b.getByRole("button", { name: "메시 점 2-2", exact: true }).click();
  await Promise.all([
    commit(a, "메시 점 X %", "5"),
    commit(b, "메시 점 색", "#21b76e"),
  ]);
  const read = async () =>
    await (await request.get(`/api/canvases/${canvas.id}`, { headers })).json();
  await expect
    .poll(async () => {
      const saved = (await read()).objects.find(
        (o: CanvasObject) => o.id === "mesh",
      ).data.design.fills.mesh.mesh.points;
      return [saved[points[0].id].x, saved[points[4].id].color];
    })
    .toEqual([5, "#21b76e"]);
  await a.getByRole("button", { name: "실행 취소", exact: true }).click();
  await expect
    .poll(async () => {
      const saved = (await read()).objects.find(
        (o: CanvasObject) => o.id === "mesh",
      ).data.design.fills.mesh.mesh.points;
      return [saved[points[0].id].x, saved[points[4].id].color];
    })
    .toEqual([0, "#21b76e"]);
  await select(a, "linear");
  await details(a, "채우기 · 그라디언트");
  await commit(a, "선형 길이 %", "45");
  await commit(a, "그라디언트 a 불투명도", "0.6");
  await expect
    .poll(() =>
      visual(b, "linear").evaluate((el) =>
        decodeURIComponent(getComputedStyle(el).backgroundImage),
      ),
    )
    .toContain('stop-opacity="0.6"');
  await select(a, "radial");
  await details(a, "채우기 · 그라디언트");
  await commit(a, "반경 X %", "42");
  await commit(a, "타원 회전", "50");
  await expect
    .poll(() =>
      visual(b, "radial").evaluate((el) =>
        decodeURIComponent(getComputedStyle(el).backgroundImage),
      ),
    )
    .toContain("rotate(50) scale(84 66)");
  await select(a, "source");
  await expect(a.locator(".shader-panel")).toBeVisible();
  const sourceEditor = a.locator(".shader-panel .cm-content");
  await sourceEditor.fill(DEFAULT_SHADER);
  await expect
    .poll(
      async () =>
        (await read()).objects.find((o: CanvasObject) => o.id === "source")
          .text,
    )
    .toBe(DEFAULT_SHADER);
  const oldFrame = [
    [89, 22, 128, 255],
    [89, 65, 128, 255],
    [89, 129, 128, 255],
    [89, 192, 128, 255],
    [89, 235, 128, 255],
  ];
  await expect
    .poll(async () => {
      const frame = await pixels(visual(a, "shader-fill"));
      return (
        frame.length === 5 && JSON.stringify(frame) !== JSON.stringify(oldFrame)
      );
    })
    .toBeTruthy();
  const before = await pixels(visual(a, "shader-fill"));
  await expect
    .poll(
      async () => {
        const frame = await pixels(visual(a, "shader-fill"));
        return (
          frame.length === 5 && JSON.stringify(frame) !== JSON.stringify(before)
        );
      },
      { timeout: 15000 },
    )
    .toBeTruthy();
  await sourceEditor.fill(
    "void mainImage(out vec4 color,in vec2 coord){ color=vec4(u_pointer/u_resolution,0.5,1.0); }",
  );
  const area = await visual(a, "shader-fill").boundingBox();
  await a.mouse.move(area!.x + area!.width * 0.1, area!.y + area!.height * 0.1);
  await expect
    .poll(async () => {
      const p = (await pixels(visual(a, "shader-fill")))[0];
      return p && Math.abs(p[0] - 26) < 4 && Math.abs(p[1] - 26) < 4;
    })
    .toBeTruthy();
  await a.mouse.move(area!.x + area!.width * 0.8, area!.y + area!.height * 0.7);
  await expect
    .poll(async () => {
      const p = (await pixels(visual(a, "shader-fill")))[0];
      return p && Math.abs(p[0] - 204) < 4 && Math.abs(p[1] - 179) < 4;
    })
    .toBeTruthy();
  await sourceEditor.fill(
    "void mainImage(out vec4 color,in vec2 coord){ for(;;){} color=vec4(1.0); }",
  );
  await expect(visual(a, "shader-fill").locator(".design-issue")).toContainText(
    "반복문",
  );
  await sourceEditor.fill(
    "void mainImage(out vec4 color,in vec2 coord){ color=unknown_symbol; }",
  );
  await expect(visual(a, "shader-fill").locator(".design-issue")).toContainText(
    "GLSL:",
  );
  await sourceEditor.fill(
    "void mainImage(out vec4 color,in vec2 coord){color=vec4(gain,coord.y/u_resolution.y,0.5,1.0);}",
  );
  await expect
    .poll(async () => await pixels(visual(a, "shader-fill")))
    .toEqual([
      [89, 22, 128, 255],
      [89, 65, 128, 255],
      [89, 129, 128, 255],
      [89, 192, 128, 255],
      [89, 235, 128, 255],
    ]);
  await a
    .getByRole("button", { name: "변수와 테마 관리", exact: true })
    .click();
  const variables = a.getByRole("dialog", { name: "디자인 변수와 테마" });
  await variables
    .locator(".variable-entry summary")
    .filter({ hasText: "gain" })
    .click();
  await commit(a, "변수 gain 기본 값", "0.65");
  await variables.getByRole("button", { name: "닫기", exact: true }).click();
  await expect
    .poll(async () => (await pixels(visual(b, "shader-fill")))[0]?.[0])
    .toBe(166);
  await a
    .getByRole("button", { name: "변수와 테마 관리", exact: true })
    .click();
  const reopened = a
    .getByRole("dialog", { name: "디자인 변수와 테마" })
    .locator(".variable-entry summary")
    .filter({ hasText: "gain" });
  if ((await reopened.locator("..").getAttribute("open")) === null)
    await reopened.click();
  await commit(a, "변수 gain 기본 값", "0.35");
  await a
    .getByRole("dialog", { name: "디자인 변수와 테마" })
    .getByRole("button", { name: "닫기", exact: true })
    .click();
  await select(a, "source");
  await sourceEditor.fill(
    "void mainImage(out vec4 color,in vec2 coord){color=enabled?tint:vec4(gain,0.0,0.0,1.0);}",
  );
  await a.getByLabel("입력 활성", { exact: true }).check();
  await expect
    .poll(async () => (await pixels(visual(b, "shader-fill")))[0])
    .toEqual([64, 196, 163, 255]);
  await commit(a, "입력 tint 값", "#a52255");
  await expect
    .poll(async () => (await pixels(visual(b, "shader-fill")))[0])
    .toEqual([165, 34, 85, 255]);
  await a.getByLabel("입력 활성", { exact: true }).uncheck();
  await sourceEditor.fill(
    "void mainImage(out vec4 color,in vec2 coord){color=vec4(gain,coord.y/u_resolution.y,0.5,1.0);}",
  );
  await select(a, "effect");
  await details(a, "Shader 콘텐츠 효과");
  await a
    .getByRole("button", { name: "효과 현재 프레임 저장", exact: true })
    .click();
  await expect(a.locator("[data-effect-snapshot-state]")).toHaveAttribute(
    "data-effect-snapshot-state",
    "fresh",
  );
  const saved = (await read()).objects.find(
    (o: CanvasObject) => o.id === "effect",
  ).data.effectSnapshot;
  expect(saved.fingerprint).toMatch(/^[a-f0-9]{64}$/);
  const asset = await request.get(saved.url, { headers });
  expect(asset.ok()).toBeTruthy();
  expect((await asset.body()).subarray(1, 4).toString()).toBe("PNG");
  await select(b, "effect-source");
  await b
    .locator(".shader-panel .cm-content")
    .fill(CONTENT_SHADER.replace("0.9", "0.7"));
  await expect(a.locator("[data-effect-snapshot-state]")).toHaveAttribute(
    "data-effect-snapshot-state",
    "stale",
  );
  await a
    .getByRole("button", { name: "가져오기/내보내기", exact: true })
    .click();
  const transfer = a.getByRole("region", { name: "가져오기와 내보내기" });
  await transfer.getByLabel("대상", { exact: true }).selectOption("all");
  const outputs: Record<string, Buffer> = {};
  for (const format of ["html", "pdf", "bundle"]) {
    await transfer
      .getByLabel("출력 형식", { exact: true })
      .selectOption(format);
    const pending = a.waitForEvent("download");
    await transfer
      .getByRole("button", { name: "파일 내보내기", exact: true })
      .click();
    const download = await pending;
    outputs[format] = await readFile((await download.path())!);
    await writeFile(
      artifactPath(`effects-static.${format === "bundle" ? "zip" : format}`),
      outputs[format],
    );
  }
  const html = outputs.html.toString("utf8");
  expect(html).toContain("이전 캡처");
  expect(html).toContain("data:image/png;base64,");
  expect(html).not.toContain("<script");
  const standalone = await contexts[0].newPage();
  let external = 0;
  standalone.on("request", (req) => {
    if (/^https?:/.test(req.url())) external++;
  });
  await standalone.setContent(html);
  await expect
    .poll(() =>
      standalone
        .locator("img")
        .first()
        .evaluate((img) => (img as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(0);
  expect(external).toBe(0);
  await standalone.screenshot({
    path: artifactPath("effects-static-html.png"),
  });
  await standalone.close();
  const pdf = await PDFDocument.load(outputs.pdf);
  expect(pdf.getPageCount()).toBe(1);
  expect(
    pdf
      .getPages()[0]
      .node.Resources()!
      .lookup(PDFName.of("XObject"), PDFDict)
      .keys().length,
  ).toBeGreaterThan(0);
  const files = unzipSync(outputs.bundle),
    portable = JSON.parse(strFromU8(files["document.json"])),
    frozen = portable.objects.find((item: CanvasObject) => item.id === "effect")
      .data.effectSnapshot;
  expect(String(frozen.url).startsWith("bundle:assets/")).toBeTruthy();
  expect(
    Buffer.from(files[frozen.url.slice(7)]).equals(await asset.body()),
  ).toBeTruthy();
  await a
    .getByRole("dialog")
    .getByRole("button", { name: "닫기", exact: true })
    .click();
  await a.screenshot({ path: artifactPath("effects-two-users.png") });
  await b.screenshot({ path: artifactPath("effects-source-edit.png") });
  await writeFile(
    artifactPath("effects-css-sources.json"),
    JSON.stringify(
      await Promise.all(
        ["mesh", "linear", "radial", "angular", "shader-fill"].map(
          async (id) => ({
            id,
            source: await visual(a, id).evaluate(
              (el) => getComputedStyle(el).backgroundImage,
            ),
          }),
        ),
      ),
      null,
      2,
    ),
  );
  mark("ui-and-static-exports-complete");
  const modelPixels: Record<string, number[][]> = {};
  for (const id of ["mesh", "linear", "radial", "angular", "shader-fill"])
    modelPixels[id] = await pixels(visual(a, id));
  if (process.platform === "darwin" && process.env.WA_TEST_NATIVE_PROFILE) {
    const root = resolve("apps/desktop/dist"),
      entries = (await readdir(root)).sort().reverse();
    let packaged: { executable: string; builtAt: string } | undefined;
    for (const entry of entries) {
      try {
        packaged = JSON.parse(
          await readFile(join(root, entry, "desktop-build.json"), "utf8"),
        );
        break;
      } catch {}
    }
    expect(packaged).toBeTruthy();
    const profile = process.env.WA_TEST_NATIVE_PROFILE;
    await mkdir(profile, { recursive: true });
    await writeFile(
      join(profile, "desktop.json"),
      JSON.stringify({ mode: "remote", endpoint: baseURL, localPort: 0 }),
      { mode: 0o600 },
    );
    mark("native-launch-start");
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
      const native = await app.firstWindow();
      await native.waitForURL(baseURL + "/**");
      await native.waitForLoadState("load");
      await expect
        .poll(() => native.evaluate(() => document.visibilityState))
        .toBe("visible");
      await open(native, owner);
      mark("native-app-open");
      await expect
        .poll(
          async () =>
            await visual(native, "mesh").evaluate(
              (el) => getComputedStyle(el).backgroundImage,
            ),
          { timeout: 30000 },
        )
        .toContain("data%3Aimage%2Fpng");
      await expect
        .poll(
          () =>
            visual(native, "shader-fill").evaluate(
              (el) => getComputedStyle(el).backgroundImage,
            ),
          { timeout: 30000 },
        )
        .toContain("data%3Aimage%2Fpng");
      mark("native-paints-ready");
      const nativeViewport = await native.evaluate(() => ({
        width: innerWidth,
        height: innerHeight,
      }));
      await a.setViewportSize(nativeViewport);
      await a.getByRole("button", { name: "모두 보기", exact: true }).click();
      await native
        .getByRole("button", { name: "모두 보기", exact: true })
        .click();
      for (const client of [a, native]) {
        await client
          .getByRole("region", { name: "편집 캔버스", exact: true })
          .focus();
        await client.keyboard.press("Escape");
        await expect(client.locator(".selection-actions")).toHaveCount(0);
      }
      const styles: Record<string, unknown> = {};
      for (const align of ["inside", "center", "outside"]) {
        const id = `style-${align}`,
          measure = (element: Element) => {
            const style = getComputedStyle(element),
              rect = element.getBoundingClientRect();
            return {
              width: rect.width,
              height: rect.height,
              opacity: style.opacity,
              outline: style.outlineWidth,
              offset: style.outlineOffset,
              shadow: style.boxShadow,
              blur: style.filter,
              blend: style.mixBlendMode,
              background: style.backgroundImage,
            };
          },
          webStyle = await visual(a, id).evaluate(measure),
          nativeStyle = await visual(native, id).evaluate(measure);
        expect(nativeStyle.width).toBeCloseTo(webStyle.width, 0);
        expect(nativeStyle.height).toBeCloseTo(webStyle.height, 0);
        for (const property of [
          "opacity",
          "outline",
          "offset",
          "shadow",
          "blur",
          "blend",
          "background",
        ] as const)
          expect(nativeStyle[property]).toBe(webStyle[property]);
        const take = async (page: Page) => {
          const r = (await visual(page, id).boundingBox())!;
          return page.screenshot({
            scale: "css",
            clip: {
              x: Math.max(0, Math.floor(r.x - 16)),
              y: Math.max(0, Math.floor(r.y - 16)),
              width: Math.ceil(r.width) + 32,
              height: Math.ceil(r.height) + 32,
            },
          });
        };
        const webPng = await take(a),
          nativePng = await take(native);
        await writeFile(artifactPath(`style-${align}-web.png`), webPng);
        await writeFile(artifactPath(`style-${align}-native.png`), nativePng);
        const raster = async (bytes: Buffer) =>
          a.evaluate(async (base64) => {
            const image = new Image();
            image.src = "data:image/png;base64," + base64;
            await image.decode();
            const canvas = document.createElement("canvas");
            canvas.width = 80;
            canvas.height = 60;
            const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
            ctx.drawImage(image, 0, 0, 80, 60);
            return [...ctx.getImageData(0, 0, 80, 60).data];
          }, bytes.toString("base64"));
        const x = await raster(webPng),
          y = await raster(nativePng),
          error =
            x.reduce(
              (total, value, index) => total + Math.abs(value - y[index]),
              0,
            ) / x.length;
        expect(error).toBeLessThan(8);
        styles[align] = {
          web: webStyle,
          native: nativeStyle,
          meanAbsoluteChannelError: error,
          scope:
            "actual 80×60 resampled PNG edge+fill+shadow/blur composite, tolerance8/255; outside bbox cropped with16px margin",
        };
      }
      await writeFile(
        artifactPath("effects-native-styles.json"),
        JSON.stringify(styles, null, 2),
      );
      mark("native-style-comparison-complete");
      const effectCanvas = visual(native, "effect").locator(
        ".shader-effect-surface canvas",
      );
      const beforeMinimize = Number(
        await effectCanvas.getAttribute("data-time"),
      );
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .find((window) => window.webContents.getURL().startsWith("http"))!
          .minimize(),
      );
      await a.waitForTimeout(3500);
      await app.evaluate(({ BrowserWindow }) => {
        const window = BrowserWindow.getAllWindows().find((window) =>
          window.webContents.getURL().startsWith("http"),
        )!;
        window.restore();
        window.show();
        window.focus();
      });
      await expect
        .poll(() => native.evaluate(() => document.visibilityState))
        .toBe("visible");
      await expect(visual(native, "mesh")).not.toContainText("3초 제한");
      await expect
        .poll(
          async () => Number(await effectCanvas.getAttribute("data-time")),
          { timeout: 10000 },
        )
        .toBeGreaterThan(beforeMinimize);
      mark("native-restored-new-gpu-frame");
      const nativePixels: Record<string, number[][]> = {};
      for (const id of Object.keys(modelPixels))
        nativePixels[id] = await pixels(visual(native, id));
      for (const id of Object.keys(modelPixels))
        for (let i = 0; i < 5; i++)
          for (let c = 0; c < 4; c++)
            expect(
              Math.abs(nativePixels[id][i][c] - modelPixels[id][i][c]),
            ).toBeLessThanOrEqual(3);
      await native.screenshot({ path: artifactPath("effects-native.png") });
      await writeFile(
        artifactPath("effects-native-pixels.json"),
        JSON.stringify(
          {
            packageBuiltAt: packaged!.builtAt,
            browser: modelPixels,
            native: nativePixels,
            comparison:
              "actual same frozen web model in macOS packaged Chromium vs web Chromium; 5 points/paint tolerance 3/255; not physical OS IME",
          },
          null,
          2,
        ),
      );
      mark("native-pixels-written");
    } finally {
      mark("native-quit-start");
      try {
        await quitNative(app);
        mark("native-quit-complete");
      } finally {
        await writeFile(
          artifactPath("effects-timings.json"),
          JSON.stringify(timings, null, 2),
        );
      }
    }
  }
  const cost = await a.evaluate(
    () => (globalThis as unknown as { materialCosts: unknown[] }).materialCosts,
  );
  expect(cost.length).toBeGreaterThan(10);
  await writeFile(
    artifactPath("effects-cost.json"),
    JSON.stringify(
      {
        samples: cost,
        scope:
          "One worker, wall time per finite GPU job including native compile/draw/transfer; not GPU memory or OS CPU utilization",
      },
      null,
      2,
    ),
  );
  mark("owner-metrics-read");
  await writeFile(
    artifactPath("effects-timings-final.json"),
    JSON.stringify(timings, null, 2),
  );
  expect(errors).toEqual([]);
  await Promise.all(contexts.map((context) => context.close()));
});
