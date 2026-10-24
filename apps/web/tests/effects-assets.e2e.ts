import { expect, test, type Page } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import valueParser from "postcss-value-parser";
import { unzipSync, strFromU8 } from "fflate";
import type { CanvasObject } from "../src/document";
import { artifactPath } from "./artifacts";
const pass =
  "void mainImage(out vec4 color,in vec2 coord){color=texture(u_content,coord/u_resolution);}";
const tint =
  "void mainImage(out vec4 color,in vec2 coord){vec4 c=texture(u_content,coord/u_resolution);color=vec4(c.r*0.2,c.g,c.b,c.a);}";
test("효과 자산·상속 테마·변경 직후 캡처·선택 의존성·작업 상한", async ({
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(180000);
  const stamp = Date.now(),
    password = "Effect-assets-test-password!";
  const register = async (name: string) =>
    await (
      await request.post("/api/register", {
        data: {
          name,
          email: `effect-assets-${name}-${stamp}@example.test`,
          password,
        },
      })
    ).json();
  const owner = await register("owner"),
    member = await register("member"),
    headers = { Authorization: `Bearer ${owner.token}` },
    memberHeaders = { Authorization: `Bearer ${member.token}` };
  const { project } = await (
      await request.post("/api/projects", {
        headers,
        data: { title: "첨부를 포함하는 효과" },
      })
    ).json(),
    { canvas } = await (
      await request.post(`/api/projects/${project.id}/canvases`, {
        headers,
        data: { title: "실제 폰트·이미지·테마" },
      })
    ).json();
  await request.post(`/api/projects/${project.id}/members`, {
    headers,
    data: { email: member.user.email, role: "editor" },
  });
  const contexts = await Promise.all([
      browser.newContext({ viewport: { width: 1700, height: 1100 } }),
      browser.newContext({ viewport: { width: 1700, height: 1100 } }),
    ]),
    [a, b] = await Promise.all(contexts.map((c) => c.newPage()));
  const license = await readFile(
    resolve("reference/desigma/crates/desigma-fonts/assets/inter/OFL.txt"),
    "utf8",
  );
  expect(license).toContain("SIL OPEN FONT LICENSE");
  await writeFile(artifactPath("effect-font-OFL.txt"), license);
  const fontBytes = await readFile(
    resolve(
      "reference/desigma/crates/desigma-fonts/assets/inter/Inter[opsz,wght].ttf",
    ),
  );
  const upload = async (name: string, mimeType: string, buffer: Buffer) =>
    (
      await (
        await request.post(`/api/projects/${project.id}/assets`, {
          headers,
          multipart: { file: { name, mimeType, buffer } },
        })
      ).json()
    ).asset;
  const font = await upload("Inter.ttf", "font/ttf", fontBytes);
  await a.goto(baseURL!);
  const imageData = await a.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 400;
    c.height = 80;
    const g = c.getContext("2d")!;
    g.fillStyle = "#2464cc";
    g.fillRect(0, 0, 400, 80);
    g.fillStyle = "#fbbf49";
    g.fillRect(0, 0, 200, 80);
    return c.toDataURL("image/png").split(",")[1];
  });
  const image = await upload(
    "fixture-image.png",
    "image/png",
    Buffer.from(imageData, "base64"),
  );
  const node = (
    id: string,
    kind: string,
    x: number,
    y: number,
    width: number,
    height: number,
    data: Record<string, unknown>,
    text = "",
  ): CanvasObject => ({
    id,
    kind,
    title: id,
    x,
    y,
    width,
    height,
    z: 0,
    color: "#ffffff",
    text,
    data,
    contentVersion: 1,
  });
  const objects: CanvasObject[] = [
    node("asset-frame", "frame", 0, 0, 500, 240, {
      design: {
        theme: { mode: "dark" },
        shaderEffects: {
          pass: { id: "pass", order: 0, shaderId: "pass-source" },
        },
      },
    }),
    {
      ...node(
        "glyphs",
        "text",
        10,
        10,
        300,
        65,
        {
          design: {
            foreground: "#111111",
            typography: { family: "WAEffectFont", size: 44 },
          },
        },
        "iiii WWWW 1234",
      ),
      parentId: "asset-frame",
    },
    {
      ...node("photo", "image", 10, 100, 400, 80, { url: image.url }),
      parentId: "asset-frame",
    },
    {
      ...node("theme-paint", "shape", 330, 10, 150, 65, {
        design: {
          fills: {
            shader: {
              id: "shader",
              order: 0,
              type: "shader",
              shaderId: "color-source",
            },
          },
        },
      }),
      parentId: "asset-frame",
    },
    node(
      "pass-source",
      "shader",
      550,
      0,
      220,
      120,
      { shader: { namespace: "workanything.shader.v1", uniforms: {} } },
      pass,
    ),
    node(
      "color-source",
      "shader",
      550,
      170,
      220,
      120,
      {
        shader: {
          namespace: "workanything.shader.v1",
          uniforms: {
            gain: {
              id: "gain",
              name: "gain",
              type: "number",
              value: 0.2,
              variableId: "theme-gain",
            },
          },
        },
      },
      "void mainImage(out vec4 color,in vec2 coord){color=vec4(gain,0.0,0.0,1.0);}",
    ),
    node("font", "font", 0, 0, 1, 1, {
      font: { family: "WAEffectFont", url: font.url, license },
    }),
    node("theme-gain", "variable", 0, 0, 1, 1, {
      variable: {
        name: "gain",
        type: "number",
        value: 0.2,
        values: {
          dark: { id: "dark", order: 0, when: { mode: "dark" }, value: 0.7 },
        },
      },
    }),
  ];
  const command = async (
    operations: unknown[],
    actor = headers,
    expectedRevision?: string,
  ) => {
    const response = await request.post(`/api/canvases/${canvas.id}/commands`, {
      headers: actor,
      data: {
        protocolVersion: 1,
        schemaVersion: 1,
        idempotencyKey: crypto.randomUUID(),
        ...(expectedRevision ? { expectedRevision } : {}),
        operations,
      },
    });
    expect(response.ok(), await response.text()).toBeTruthy();
  };
  await command(objects.map((object) => ({ type: "create", object })));
  const read = async () =>
    await (await request.get(`/api/canvases/${canvas.id}`, { headers })).json();
  const initialRevision = (await read()).revision;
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
    (
      globalThis as unknown as { assetMetrics: { embeddedFontBytes: number }[] }
    ).assetMetrics = [];
    window.addEventListener("workanything:material-metrics", (event) =>
      (globalThis as unknown as { assetMetrics: unknown[] }).assetMetrics.push(
        (event as CustomEvent).detail,
      ),
    );
  });
  await open(a, owner);
  await open(b, member);
  const visual = (page: Page, id: string) =>
    page.locator(`[data-design-node="${id}"]`).first();
  await expect(visual(a, "asset-frame")).toHaveClass(/shader-effect-rendered/, {
    timeout: 30000,
  });
  await expect
    .poll(() => a.evaluate(() => document.fonts.check('44px "WAEffectFont"')))
    .toBeTruthy();
  const pngPixel = async (page: Page, bytes: Buffer, x = 1, y = 1) =>
    page.evaluate(
      async ({ base64, x, y }) => {
        const im = new Image();
        im.src = "data:image/png;base64," + base64;
        await im.decode();
        const c = document.createElement("canvas");
        c.width = im.width;
        c.height = im.height;
        const ctx = c.getContext("2d", { willReadFrequently: true })!;
        ctx.drawImage(im, 0, 0);
        return [...ctx.getImageData(x, y, 1, 1).data];
      },
      { base64: bytes.toString("base64"), x, y },
    );
  const paintPixel = async (page: Page) => {
    const raw = await visual(page, "theme-paint").evaluate(
        (node) => getComputedStyle(node).backgroundImage,
      ),
      url = valueParser(raw).nodes.find(
        (n) => n.type === "function" && n.value === "url",
      );
    if (url?.type !== "function") return [];
    const source = valueParser.stringify(url.nodes).slice(1, -1);
    return page.evaluate(async (source) => {
      const im = new Image();
      im.src = source;
      await im.decode();
      const c = document.createElement("canvas");
      c.width = 150;
      c.height = 65;
      const ctx = c.getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(im, 0, 0);
      return [...ctx.getImageData(75, 30, 1, 1).data];
    }, source);
  };
  // 0.7 is a float32 uniform: 178.5 may quantize to 178 or 179 in RGBA8.
  for (const page of [a, b])
    await expect
      .poll(async () => {
        const pixel = await paintPixel(page);
        return (
          pixel.length === 4 &&
          Math.abs(pixel[0] - 179) <= 1 &&
          pixel[1] === 0 &&
          pixel[2] === 0 &&
          pixel[3] === 255
        );
      })
      .toBeTruthy();
  expect((await read()).revision).toBe(initialRevision);
  const beforeTheme = await read(),
    frame = beforeTheme.objects.find(
      (item: CanvasObject) => item.id === "asset-frame",
    ),
    updatedData = structuredClone(frame.data);
  updatedData.design.theme.mode = "light";
  await command(
    [{ type: "patch", id: "asset-frame", changes: { data: updatedData } }],
    memberHeaders,
    beforeTheme.revision,
  );
  expect(
    (await read()).objects.find(
      (item: CanvasObject) => item.id === "asset-frame",
    ).data.design.shaderEffects.pass.shaderId,
  ).toBe("pass-source");
  await expect.poll(() => paintPixel(a)).toEqual([51, 0, 0, 255]);
  await expect.poll(() => paintPixel(b)).toEqual([51, 0, 0, 255]);
  const select = async (page: Page, id: string) =>
    page
      .getByRole("listbox", { name: "캔버스 오브젝트" })
      .getByRole("option", { name: id, exact: true })
      .click();
  await select(a, "asset-frame");
  const details = a
    .locator(".design-panel summary")
    .filter({ hasText: /^Shader 콘텐츠 효과$/ });
  await details.click();
  // Changing source then immediately saving must wait for the matching applied frame.
  await select(b, "pass-source");
  await b.locator(".shader-panel .cm-content").fill(tint);
  await expect
    .poll(
      async () =>
        (await read()).objects.find(
          (item: CanvasObject) => item.id === "pass-source",
        ).text,
    )
    .toBe(tint);
  await expect(visual(a, "asset-frame")).toHaveAttribute(
    "data-effect-ready",
    "false",
  );
  await a
    .getByRole("button", { name: "효과 현재 프레임 저장", exact: true })
    .click();
  await expect(a.locator("[data-effect-snapshot-state]")).toHaveAttribute(
    "data-effect-snapshot-state",
    "fresh",
  );
  const saved = (await read()).objects.find(
    (item: CanvasObject) => item.id === "asset-frame",
  ).data.effectSnapshot;
  expect(
    await visual(a, "asset-frame").getAttribute("data-effect-fingerprint"),
  ).toBe(saved.fingerprint);
  const asset = await request.get(saved.url, { headers });
  expect(asset.ok()).toBeTruthy();
  const bytes = await asset.body();
  expect(await pngPixel(a, bytes)).toEqual([51, 255, 255, 255]);
  expect(await pngPixel(a, bytes, 50, 130)).toEqual([50, 191, 73, 255]);
  expect(await pngPixel(a, bytes, 300, 130)).toEqual([7, 100, 204, 255]);
  await writeFile(artifactPath("effect-authenticated-assets.png"), bytes);
  const glyphPixels = await a.evaluate(async (base64) => {
    const im = new Image();
    im.src = "data:image/png;base64," + base64;
    await im.decode();
    const c = document.createElement("canvas");
    c.width = im.width;
    c.height = im.height;
    const g = c.getContext("2d", { willReadFrequently: true })!;
    g.drawImage(im, 0, 0);
    const p = g.getImageData(10, 10, 300, 65).data;
    let dark = 0;
    for (let i = 0; i < p.length; i += 4)
      if (p[i + 1] < 120 && p[i + 2] < 120 && p[i + 3] > 200) dark++;
    return dark;
  }, bytes.toString("base64"));
  expect(glyphPixels).toBeGreaterThan(300);

  await expect
    .poll(() =>
      a.evaluate(() =>
        (
          globalThis as unknown as {
            assetMetrics: { embeddedFontBytes: number }[];
          }
        ).assetMetrics.reduce(
          (max, item) => Math.max(max, item.embeddedFontBytes ?? 0),
          0,
        ),
      ),
    )
    .toBeGreaterThanOrEqual(fontBytes.length);

  await a
    .getByRole("button", { name: "가져오기/내보내기", exact: true })
    .click();
  const transfer = a.getByRole("region", { name: "가져오기와 내보내기" });
  await transfer.getByLabel("대상").selectOption("selected");
  await transfer.getByLabel("출력 형식").selectOption("bundle");
  const pending = a.waitForEvent("download");
  await transfer
    .getByRole("button", { name: "파일 내보내기", exact: true })
    .click();
  const archive = await readFile((await (await pending).path())!),
    files = unzipSync(archive),
    doc = JSON.parse(strFromU8(files["document.json"]));
  const ids = doc.objects.map((item: CanvasObject) => item.id);
  for (const id of [
    "asset-frame",
    "pass-source",
    "color-source",
    "theme-gain",
    "font",
  ])
    expect(ids).toContain(id);
  await writeFile(artifactPath("effect-selected-dependencies.zip"), archive);
  await a
    .getByRole("dialog")
    .getByRole("button", { name: "닫기", exact: true })
    .click();
  const excess = node("over-budget", "shape", 550, 340, 200, 100, {
    design: {
      fills: Object.fromEntries(
        Array.from({ length: 9 }, (_, order) => [
          `p${order}`,
          {
            id: `p${order}`,
            order,
            type: "angular",
            stops: {
              a: { id: "a", order: 0, offset: 0, color: "#ff0000" },
              b: { id: "b", order: 1, offset: 1, color: "#0000ff" },
            },
          },
        ]),
      ),
    },
  });
  await command([{ type: "create", object: excess }]);
  await a.getByRole("button", { name: "모두 보기", exact: true }).click();
  await expect(visual(a, "over-budget")).toHaveAttribute(
    "data-material-pending",
    "false",
  );
  await expect(visual(a, "over-budget").locator(".design-issue")).toHaveCount(
    0,
  );
  expect(
    Object.keys(
      (await read()).objects.find(
        (item: CanvasObject) => item.id === "over-budget",
      ).data.design.fills,
    ),
  ).toHaveLength(9);
  await a.screenshot({ path: artifactPath("effects-asset-policy.png") });
  await Promise.all(contexts.map((context) => context.close()));
});
