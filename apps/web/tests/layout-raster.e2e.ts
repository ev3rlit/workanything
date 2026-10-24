import { expect, test, type Page } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { unzipSync } from "fflate";
import { PDFDocument, PDFDict, PDFName, PDFNumber } from "pdf-lib";
import type { CanvasObject } from "../src/document";
import { artifactPath } from "./artifacts";
const create = (
  id: string,
  x: number,
  y: number,
  width: number,
  height: number,
  layout: Record<string, unknown> = {},
  parentId?: string,
  color = "#e0e9ff",
): CanvasObject => ({
  id,
  kind: parentId ? "shape" : "frame",
  title: id,
  x,
  y,
  width,
  height,
  z: 0,
  color,
  text: "",
  data: { design: { layout } },
  contentVersion: 1,
  parentId,
});
async function setup(
  request: import("@playwright/test").APIRequestContext,
  name: string,
) {
  const stamp = Date.now(),
    password = "Layout-raster-test-passphrase!";
  const register = async (label: string) =>
    await (
      await request.post("/api/register", {
        data: {
          name: label,
          email: `${name}-${label}-${stamp}@example.test`,
          password,
        },
      })
    ).json();
  const a = await register("owner"),
    b = await register("member"),
    headers = { Authorization: `Bearer ${a.token}` };
  const { project } = await (
      await request.post("/api/projects", { headers, data: { title: name } })
    ).json(),
    { canvas } = await (
      await request.post(`/api/projects/${project.id}/canvases`, {
        headers,
        data: { title: name },
      })
    ).json();
  await request.post(`/api/projects/${project.id}/members`, {
    headers,
    data: { email: b.user.email, role: "editor" },
  });
  const read = async () =>
    await (await request.get(`/api/canvases/${canvas.id}`, { headers })).json();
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
    expect(response.ok(), await response.text()).toBeTruthy();
  };
  return { a, b, headers, project, canvas, read, command };
}
async function open(
  page: Page,
  baseURL: string,
  canvas: string,
  auth: unknown,
) {
  await page.goto(baseURL);
  await page.evaluate(
    (auth) =>
      localStorage.setItem("workanything.auth.v1", JSON.stringify(auth)),
    auth,
  );
  await page.goto(`${baseURL}/#canvas=${canvas}`);
  await page.reload();
  await expect(page.locator(".save-status")).toContainText("서버에 저장됨");
  await page.getByRole("button", { name: "모두 보기", exact: true }).click();
}
async function section(page: Page, title: string) {
  const summary = page
    .locator(".design-panel summary")
    .filter({ hasText: new RegExp(`^${title}$`) });
  if ((await summary.locator("..").getAttribute("open")) === null)
    await summary.click();
}
async function select(page: Page, id: string) {
  await page
    .getByRole("listbox", { name: "캔버스 오브젝트" })
    .getByRole("option", { name: id, exact: true })
    .click();
}
async function field(page: Page, label: string, value: string) {
  const input = page.getByLabel(label, { exact: true });
  await input.fill(value);
  await input.press("Tab");
}
test("레이아웃 실제 두 사용자: 방향·정렬30조합·Hug/Fill·absolute·clip·동시변경·개인undo", async ({
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(120000);
  const fixture = await setup(request, "layout-matrix"),
    objects: CanvasObject[] = [],
    expected: Record<string, number[][]> = {};
  let index = 0;
  for (const direction of ["horizontal", "vertical"])
    for (const justify of [
      "start",
      "center",
      "end",
      "space-between",
      "space-around",
    ])
      for (const align of ["start", "center", "end"]) {
        const id = `matrix-${direction}-${justify}-${align}`,
          x = (index % 5) * 260,
          y = Math.floor(index / 5) * 180;
        index++;
        const root = create(id, x, y, 200, 120, {
            direction,
            justify,
            align,
            gap: 10,
            padding: [5, 10, 15, 20],
          }),
          a = create(`${id}-a`, x + 800, y + 800, 40, 20, {}, id, "#5989e9"),
          b = create(`${id}-b`, x + 900, y + 900, 60, 30, {}, id, "#77c2a8");
        a.z = 1;
        b.z = 2;
        objects.push(root, a, b);
        const horizontal = direction === "horizontal",
          free = horizontal ? 60 : 40,
          start =
            justify === "center"
              ? free / 2
              : justify === "end"
                ? free
                : justify === "space-around"
                  ? free / 4
                  : 0,
          gap =
            justify === "space-between"
              ? 10 + free
              : justify === "space-around"
                ? 10 + free / 2
                : 10;
        expected[id] = [a, b].map((child, i) => {
          const crossSpace = horizontal
              ? 100 - child.height
              : 170 - child.width,
            cross =
              align === "center"
                ? crossSpace / 2
                : align === "end"
                  ? crossSpace
                  : 0,
            main = start + (i ? (horizontal ? a.width : a.height) + gap : 0);
          return [
            20 + (horizontal ? main : cross),
            5 + (horizontal ? cross : main),
            child.width,
            child.height,
          ];
        });
      }
  const hug = create("hug", 0, 1200, 80, 90, {
      direction: "horizontal",
      gap: 8,
      padding: [10, 20, 30, 40],
      widthMode: "hug",
      heightMode: "hug",
    }),
    ha = create("hug-a", 0, 1200, 60, 20, {}, "hug"),
    hb = create("hug-b", 0, 1200, 40, 30, {}, "hug");
  ha.z = 1;
  hb.z = 2;
  ha.color = "#5989e9";
  hb.color = "#77c2a8";
  objects.push(hug, ha, hb);
  const fill = create("fill", 280, 1200, 400, 180, {
      direction: "horizontal",
      gap: 10,
      padding: [10, 20, 30, 40],
      align: "center",
    }),
    fa = create(
      "fill-fixed",
      0,
      0,
      80,
      20,
      { widthMode: "fixed", heightMode: "fixed" },
      "fill",
    ),
    fb = create(
      "fill-a",
      0,
      0,
      50,
      20,
      { widthMode: "fill", heightMode: "fill" },
      "fill",
    ),
    fc = create(
      "fill-b",
      0,
      0,
      50,
      20,
      { widthMode: "fill", heightMode: "fill" },
      "fill",
    );
  fa.z = 1;
  fb.z = 2;
  fc.z = 3;
  fa.color = "#e9b359";
  fb.color = "#5989e9";
  fc.color = "#77c2a8";
  objects.push(fill, fa, fb, fc);
  const clip = create("clip-only", 760, 1200, 200, 100, { clip: true }),
    absolute = create(
      "absolute",
      920,
      1260,
      100,
      100,
      { absolute: true },
      "clip-only",
      "#f27257",
    );
  objects.push(
    clip,
    absolute,
    create("clip-normal", 780, 1210, 40, 20, {}, "clip-only"),
  );
  const overflow = create("overflow", 1040, 1200, 200, 100, {
      direction: "horizontal",
      gap: 12,
      justify: "space-between",
    }),
    oa = create("overflow-a", 0, 0, 150, 40, {}, "overflow"),
    ob = create("overflow-b", 0, 0, 150, 40, {}, "overflow");
  oa.z = 1;
  ob.z = 2;
  objects.push(overflow, oa, ob);
  objects.push(
    create("hug-cycle", 0, 1440, 100, 80, {
      direction: "horizontal",
      padding: 10,
      widthMode: "hug",
      heightMode: "hug",
    }),
    create(
      "hug-cycle-fill",
      0,
      0,
      20,
      20,
      { widthMode: "fill", heightMode: "fill" },
      "hug-cycle",
      "#e99ca9",
    ),
  );
  await fixture.command(objects.map((object) => ({ type: "create", object })));
  const initial = await fixture.read();
  const contexts = await Promise.all([
      browser.newContext({ viewport: { width: 1700, height: 1100 } }),
      browser.newContext({ viewport: { width: 1700, height: 1100 } }),
    ]),
    [a, b] = await Promise.all(contexts.map((c) => c.newPage()));
  await open(a, baseURL!, fixture.canvas.id, fixture.a);
  await open(b, baseURL!, fixture.canvas.id, fixture.b);
  async function geometry(page: Page, id: string, logicalWidth = 200) {
    return page
      .locator(`[data-design-node="${id}"]`)
      .evaluate((element, logicalWidth) => {
        const root = element.getBoundingClientRect(),
          scale = root.width / logicalWidth;
        return [
          ...element.querySelectorAll<HTMLElement>(
            ":scope > .design-base > .design-node",
          ),
        ].map((child) => {
          const rect = child.getBoundingClientRect();
          return [
            (rect.x - root.x) / scale,
            (rect.y - root.y) / scale,
            rect.width / scale,
            rect.height / scale,
          ];
        });
      }, logicalWidth);
  }
  const measured: Record<string, unknown> = {};
  for (const [id, rows] of Object.entries(expected)) {
    for (const page of [a, b]) {
      const actual = await geometry(page, id);
      expect(actual).toHaveLength(2);
      for (let i = 0; i < 2; i++)
        for (let j = 0; j < 4; j++)
          expect(actual[i][j]).toBeCloseTo(rows[i][j], 1);
      measured[id] = actual;
    }
  }
  const hugRect = await a.locator('[data-design-node="hug"]').boundingBox(),
    reference = await a.locator('[data-design-node="fill"]').boundingBox();
  const scale = reference!.width / 400;
  for (const page of [a, b]) {
    const cycle = (await page
      .locator('[data-design-node="hug-cycle"]')
      .boundingBox())!;
    expect(cycle.width / scale).toBeCloseTo(100, 1);
    expect(cycle.height / scale).toBeCloseTo(80, 1);
    const rows = await geometry(page, "hug-cycle", 100);
    for (let j = 0; j < 4; j++)
      expect(rows[0][j]).toBeCloseTo([10, 10, 80, 60][j], 1);
  }
  expect(hugRect!.width / scale).toBeCloseTo(168, 1);
  expect(hugRect!.height / scale).toBeCloseTo(70, 1);
  const fillRows = await geometry(a, "fill", 400);
  const expectedFill = [
    [40, 70, 80, 20],
    [130, 10, 120, 140],
    [260, 10, 120, 140],
  ];
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 4; j++)
      expect(fillRows[i][j]).toBeCloseTo(expectedFill[i][j], 1);
  const clipNormal = (await a
      .locator('[data-design-node="clip-normal"]')
      .boundingBox())!,
    clipParent = (await a
      .locator('[data-design-node="clip-only"]')
      .boundingBox())!;
  expect((clipNormal.x - clipParent.x) / scale).toBeCloseTo(20, 1);
  expect((clipNormal.y - clipParent.y) / scale).toBeCloseTo(10, 1);
  const absoluteRect = await a
      .locator('[data-design-node="absolute"]')
      .boundingBox(),
    clipRect = await a.locator('[data-design-node="clip-only"]').boundingBox();
  expect((absoluteRect!.x - clipRect!.x) / scale).toBeCloseTo(160, 1);
  expect((absoluteRect!.y - clipRect!.y) / scale).toBeCloseTo(60, 1);
  const outside = { x: clipRect!.x + 230 * scale, y: clipRect!.y + 80 * scale };
  expect(
    await a.evaluate(
      (point) =>
        Boolean(
          document
            .elementFromPoint(point.x, point.y)
            ?.closest('[data-design-node="absolute"]'),
        ),
      outside,
    ),
  ).toBeFalsy();
  const over = await geometry(a, "overflow");
  expect(over[1][0] - over[0][0] - over[0][2]).toBeGreaterThanOrEqual(11.9);
  expect((await fixture.read()).revision).toBe(initial.revision);
  await select(a, "fill");
  await select(b, "fill");
  await section(a, "레이아웃 · 크기·정렬");
  await section(b, "레이아웃 · 크기·정렬");
  await Promise.all([
    field(a, "Flex 간격", "20"),
    b.getByLabel("Flex 교차축 정렬").selectOption("end"),
  ]);
  await expect
    .poll(async () => {
      const data = (await fixture.read()).objects.find(
        (item: CanvasObject) => item.id === "fill",
      ).data.design.layout;
      return [data.gap, data.align];
    })
    .toEqual([20, "end"]);
  await a.getByRole("button", { name: "실행 취소", exact: true }).click();
  await expect
    .poll(async () => {
      const data = (await fixture.read()).objects.find(
        (item: CanvasObject) => item.id === "fill",
      ).data.design.layout;
      return [data.gap, data.align];
    })
    .toEqual([10, "end"]);
  await writeFile(
    artifactPath("layout-matrix.json"),
    JSON.stringify({ expected, measured }, null, 2),
  );
  await a.screenshot({ path: artifactPath("layout-matrix.png") });
  await Promise.all(contexts.map((c) => c.close()));
});

test("래스터 실제 선택·배율·PNG/JPEG/WebP alpha·PDF·최상위 파일 분리", async ({
  page: firstPage,
  request,
  baseURL,
}) => {
  test.setTimeout(90000);
  let page = firstPage;
  const observations: { stage: string; at: number; detail?: unknown }[] = [];
  const observe = (stage: string, detail?: unknown) =>
    observations.push({ stage, at: Date.now(), detail });
  const listen = (client: Page) =>
    client.on("console", (message) => {
      if (["warning", "error"].includes(message.type()))
        observe("browser-console", message.text().slice(0, 2000));
    });
  listen(page);
  const f = await setup(request, "raster-selection");
  const a = create("raster-a", -20, -10, 120, 80, {}, undefined, "transparent");
  a.data.design = {
    fills: {
      red: {
        id: "red",
        order: 0,
        type: "solid",
        color: "#ff0000",
        opacity: 0.5,
      },
    },
  };
  const b = create("raster-b", 180, 30, 60, 40, {}, undefined, "#3366cc"),
    metadata = {
      ...create("variable-helper", -1000, -1000, 1, 1),
      kind: "variable",
      data: {
        variable: { name: "not a rendered frame", type: "number", value: 1 },
      },
    };
  await f.command(
    [a, b, metadata].map((object) => ({ type: "create", object })),
  );
  await open(page, baseURL!, f.canvas.id, f.a);
  await select(page, "raster-a");
  await page
    .getByRole("button", { name: "가져오기/내보내기", exact: true })
    .click();
  let panel = page.getByRole("region", { name: "가져오기와 내보내기" });
  const download = async (
    format: string,
    scale: number,
    separate = false,
    scope = "selected",
  ) => {
    await panel.getByLabel("대상", { exact: true }).selectOption(scope);
    await panel.getByLabel("출력 형식", { exact: true }).selectOption(format);
    await panel.getByLabel("출력 배율", { exact: true }).fill(String(scale));
    await panel
      .getByLabel("최상위 프레임을 개별 파일·페이지로 출력", { exact: true })
      .setChecked(separate);
    observe("download-request", { format, scale, separate, scope });
    const pending = page.waitForEvent("download", { timeout: 10000 });
    await panel
      .getByRole("button", { name: "파일 내보내기", exact: true })
      .click();
    let item;
    try {
      item = await pending;
      observe("download-event", item.suggestedFilename());
    } catch (error) {
      const state = await Promise.race([
        page.evaluate(() => ({
          message: document.querySelector(".transfer-panel [role=status]")
            ?.textContent,
          iframes: document.querySelectorAll("iframe").length,
          button: [...document.querySelectorAll(".transfer-panel button")].map(
            (button) => ({
              text: button.textContent,
              disabled: (button as HTMLButtonElement).disabled,
            }),
          ),
        })),
        new Promise((resolve) =>
          setTimeout(
            () => resolve("renderer did not answer in 3 seconds"),
            3000,
          ),
        ),
      ]);
      observe("missing-download", state);
      await writeFile(
        artifactPath("raster-download-failure.json"),
        JSON.stringify(observations, null, 2),
      );
      throw error;
    }
    return {
      name: item.suggestedFilename(),
      bytes: await readFile((await item.path())!),
    };
  };
  const image = async (bytes: Buffer) =>
    page.evaluate(async (base64) => {
      const img = new Image();
      img.src =
        "data:image/" +
        (base64.startsWith("/9j/")
          ? "jpeg"
          : base64.startsWith("UklGR")
            ? "webp"
            : "png") +
        ";base64," +
        base64;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(img, 0, 0);
      return {
        width: img.width,
        height: img.height,
        pixel: [...ctx.getImageData(2, 2, 1, 1).data],
        gap: [
          ...ctx.getImageData(
            Math.min(img.width - 1, 320),
            Math.min(img.height - 1, 40),
            1,
            1,
          ).data,
        ],
      };
    }, bytes.toString("base64"));
  const evidence: Record<string, unknown> = {};
  for (const format of ["png", "jpeg", "webp"])
    for (const scale of [0.5, 2]) {
      const file = await download(format, scale);
      await writeFile(
        artifactPath(`raster-selected-${format}-${scale}.${format}`),
        file.bytes,
      );
      const data = await image(file.bytes);
      expect.soft([data.width, data.height]).toEqual([120 * scale, 80 * scale]);
      expect(data.pixel).toHaveLength(4);
      if (format === "jpeg") {
        expect(file.bytes.subarray(0, 2).toString("hex")).toBe("ffd8");
        expect(data.pixel[3]).toBe(255);
        expect(data.pixel[0]).toBeGreaterThan(250);
        expect(Math.abs(data.pixel[1] - 127)).toBeLessThan(5);
        expect(Math.abs(data.pixel[2] - 127)).toBeLessThan(5);
      } else {
        expect(Math.abs(data.pixel[3] - 128)).toBeLessThanOrEqual(1);
        expect(data.pixel[0]).toBeGreaterThan(250);
        expect(data.pixel[1]).toBeLessThan(5);
        expect(data.pixel[2]).toBeLessThan(5);
        if (format === "webp")
          expect(file.bytes.subarray(8, 12).toString()).toBe("WEBP");
      }
      evidence[`${format}-${scale}`] = data;
    }
  const pdfFile = await download("pdf", 2),
    pdf = await PDFDocument.load(pdfFile.bytes);
  expect(pdf.getPageCount()).toBe(1);
  expect(pdf.getPages()[0].getSize()).toEqual({ width: 120, height: 80 });
  const resources = pdf
      .getPages()[0]
      .node.Resources()!
      .lookup(PDFName.of("XObject"), PDFDict),
    stream = pdf.context.lookup(
      resources.get(resources.keys()[0])!,
    ) as unknown as { dict: PDFDict };
  expect([
    stream.dict.lookup(PDFName.of("Width"), PDFNumber).asNumber(),
    stream.dict.lookup(PDFName.of("Height"), PDFNumber).asNumber(),
  ]).toEqual([240, 160]);
  await writeFile(artifactPath("raster-selected.pdf"), pdfFile.bytes);
  const whole = await download("png", 2, false, "all"),
    wholeInfo = await image(whole.bytes);
  expect.soft([wholeInfo.width, wholeInfo.height]).toEqual([520, 160]);
  expect(wholeInfo.gap[3]).toBe(0);
  evidence.combined = wholeInfo;
  await writeFile(artifactPath("raster-combined.png"), whole.bytes);
  // Separate user flows use a fresh page, rather than a synthetic burst of 12 downloads.
  // Keep every format/file/pixel assertion; do not disable browser download protections.
  const context = page.context();
  await page.close();
  page = await context.newPage();
  listen(page);
  await open(page, baseURL!, f.canvas.id, f.a);
  await page
    .getByRole("button", { name: "가져오기/내보내기", exact: true })
    .click();
  panel = page.getByRole("region", { name: "가져오기와 내보내기" });
  observe("separate-flow-new-page");
  for (const format of ["png", "jpeg", "webp"]) {
    const zip = await download(format, 1, true, "all");
    expect(zip.name).toMatch(/\.zip$/);
    const files = unzipSync(zip.bytes),
      values = await Promise.all(
        Object.values(files).map((bytes) => image(Buffer.from(bytes))),
      );
    expect.soft(values).toHaveLength(2);
    expect
      .soft(
        values
          .map((value) => [value.width, value.height])
          .sort((x, y) => x[0] - y[0]),
      )
      .toEqual([
        [60, 40],
        [120, 80],
      ]);
    evidence[`separate-${format}`] = values;
    await writeFile(artifactPath(`raster-separate-${format}.zip`), zip.bytes);
  }
  const pages = await download("pdf", 2, true, "all"),
    multi = await PDFDocument.load(pages.bytes);
  expect.soft(multi.getPageCount()).toBe(2);
  expect
    .soft(
      multi
        .getPages()
        .map((p) => [p.getWidth(), p.getHeight()])
        .sort((a, b) => a[0] - b[0]),
    )
    .toEqual([
      [60, 40],
      [120, 80],
    ]);
  await writeFile(artifactPath("raster-separate.pdf"), pages.bytes);
  await writeFile(
    artifactPath("raster-download-events.json"),
    JSON.stringify(observations, null, 2),
  );
  await writeFile(
    artifactPath("raster-contract.json"),
    JSON.stringify(evidence, null, 2),
  );
});

test("래스터는 원본 크기 대신 화면의 Hug·부모 Fill 배분을 선택 출력", async ({
  page,
  request,
  baseURL,
}) => {
  const f = await setup(request, "raster-derived-bounds"),
    hug = create("hug-export", 0, 0, 100, 60, {
      direction: "horizontal",
      padding: 10,
      widthMode: "hug",
      heightMode: "hug",
    }),
    ha = create("hug-a", 0, 0, 80, 40, {}, "hug-export"),
    hb = create("hug-b", 0, 0, 80, 40, {}, "hug-export");
  ha.z = 1;
  hb.z = 2;
  const fill = create("fill-export", 250, 0, 300, 100, {
      direction: "horizontal",
      padding: 10,
      gap: 10,
    }),
    fixed = create("fixed", 0, 0, 50, 20, {}, "fill-export"),
    child = create(
      "fill-leaf",
      0,
      0,
      10,
      20,
      { widthMode: "fill" },
      "fill-export",
    );
  fixed.z = 1;
  child.z = 2;
  await f.command(
    [hug, ha, hb, fill, fixed, child].map((object) => ({
      type: "create",
      object,
    })),
  );
  await open(page, baseURL!, f.canvas.id, f.a);
  for (const [id, width, height] of [
    ["hug-export", 180, 60],
    ["fill-leaf", 220, 20],
  ] as const) {
    await select(page, id);
    await page
      .getByRole("button", { name: "가져오기/내보내기", exact: true })
      .click();
    const panel = page.getByRole("region", { name: "가져오기와 내보내기" });
    await panel.getByLabel("대상").selectOption("selected");
    await panel.getByLabel("출력 형식").selectOption("png");
    await panel.getByLabel("출력 배율").fill("2");
    const pending = page.waitForEvent("download");
    await panel
      .getByRole("button", { name: "파일 내보내기", exact: true })
      .click();
    const file = await pending,
      bytes = await readFile((await file.path())!);
    const dimensions = await page.evaluate(async (value) => {
      const image = new Image();
      image.src = "data:image/png;base64," + value;
      await image.decode();
      return [image.width, image.height];
    }, bytes.toString("base64"));
    expect.soft(dimensions).toEqual([width * 2, height * 2]);
    await writeFile(artifactPath(`raster-derived-${id}.png`), bytes);
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "닫기", exact: true })
      .click();
  }
});

test("래스터 작업은 자산 대기 중 상대 변경에도 같은 문서를 출력하고 크기 초과를 거부", async ({
  page,
  request,
  baseURL,
}) => {
  test.setTimeout(60000);
  const f = await setup(request, "raster-frozen-model");
  await page.goto(baseURL!);
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 8;
    canvas.height = 4;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#00ff00";
    ctx.fillRect(0, 0, 8, 4);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  const response = await request.post(`/api/projects/${f.project.id}/assets`, {
    headers: f.headers,
    multipart: {
      file: {
        name: "snapshot.png",
        mimeType: "image/png",
        buffer: Buffer.from(png, "base64"),
      },
    },
  });
  expect(response.ok()).toBeTruthy();
  const { asset } = await response.json();
  const first = {
      ...create("snapshot-image", 0, 0, 80, 40),
      kind: "image",
      data: { url: asset.url, design: {} },
    },
    second = create("snapshot-b", 120, 0, 70, 30, {}, undefined, "#0000ff");
  second.z = 1;
  await f.command(
    [first, second].map((object) => ({ type: "create", object })),
  );
  await open(page, baseURL!, f.canvas.id, f.a);
  await expect
    .poll(() =>
      page
        .locator('[data-design-node="snapshot-image"] img')
        .evaluate((img) => (img as HTMLImageElement).naturalWidth),
    )
    .toBe(8);
  await page
    .getByRole("button", { name: "가져오기/내보내기", exact: true })
    .click();
  const panel = page.getByRole("region", { name: "가져오기와 내보내기" });
  await panel.getByLabel("대상", { exact: true }).selectOption("all");
  await panel.getByLabel("출력 형식", { exact: true }).selectOption("png");
  await panel.getByLabel("출력 배율", { exact: true }).fill("1");
  await panel
    .getByLabel("최상위 프레임을 개별 파일·페이지로 출력", { exact: true })
    .check();
  let intercepted = false,
    release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route(`**${asset.url}`, async (route) => {
    intercepted = true;
    await gate;
    await route.continue();
  });
  const pending = page.waitForEvent("download");
  await panel
    .getByRole("button", { name: "파일 내보내기", exact: true })
    .click();
  try {
    await expect.poll(() => intercepted, { timeout: 10000 }).toBeTruthy();
    const changed = await request.post(
      `/api/canvases/${f.canvas.id}/commands`,
      {
        headers: { Authorization: `Bearer ${f.b.token}` },
        data: {
          protocolVersion: 1,
          schemaVersion: 1,
          idempotencyKey: crypto.randomUUID(),
          operations: [
            { type: "patch", id: "snapshot-b", changes: { color: "#ff0000" } },
          ],
        },
      },
    );
    expect(changed.ok()).toBeTruthy();
    await expect
      .poll(() =>
        page
          .locator('[data-design-node="snapshot-b"]')
          .evaluate((el) => getComputedStyle(el).backgroundColor),
      )
      .toBe("rgb(255, 0, 0)");
  } finally {
    release();
  }
  const download = await pending,
    bytes = await readFile((await download.path())!);
  await page.unroute(`**${asset.url}`);
  await writeFile(artifactPath("raster-frozen-model.zip"), bytes);
  const images = await Promise.all(
    Object.values(unzipSync(bytes)).map((value) =>
      page.evaluate(async (base64) => {
        const image = new Image();
        image.src = "data:image/png;base64," + base64;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
        ctx.drawImage(image, 0, 0);
        return {
          width: image.width,
          height: image.height,
          pixel: [...ctx.getImageData(5, 5, 1, 1).data],
        };
      }, Buffer.from(value).toString("base64")),
    ),
  );
  expect(images.find((image) => image.width === 70)?.pixel).toEqual([
    0, 0, 255, 255,
  ]);
  await writeFile(
    artifactPath("raster-frozen-model.json"),
    JSON.stringify(
      { exported: images, liveSecond: "red", baselineSecond: "blue" },
      null,
      2,
    ),
  );
  const retry = panel.getByRole("link", {
    name: "생성한 파일 다시 다운로드",
    exact: true,
  });
  await expect(retry).toHaveCount(1);
  const preparedUrl = (await retry.getAttribute("href"))!;
  expect(preparedUrl).toMatch(/^blob:/);
  await expect(panel.getByRole("status")).toContainText("요청했습니다");
  const repeatPending = page.waitForEvent("download", { timeout: 10000 });
  await retry.click();
  const repeat = await repeatPending;
  expect((await readFile((await repeat.path())!)).equals(bytes)).toBeTruthy();
  await f.command([
    { type: "patch", id: "snapshot-b", changes: { width: 20000 } },
  ]);
  await expect
    .poll(() =>
      page
        .locator('[data-object-id="snapshot-b"]')
        .evaluate((el) => el.style.width),
    )
    .toBe("20000px");
  await panel
    .getByRole("button", { name: "파일 내보내기", exact: true })
    .click();
  await expect(panel).toContainText("16384px");
  await expect(
    panel.getByRole("button", { name: "파일 내보내기", exact: true }),
  ).toBeEnabled();
  expect(
    await page.locator('iframe[sandbox="allow-same-origin"]').count(),
  ).toBe(0);
  await expect(retry).toHaveAttribute("href", preparedUrl);
  await page.screenshot({ path: artifactPath("raster-output-limit.png") });
  await panel.getByRole("button", { name: "입출력 닫기", exact: true }).click();
  await expect(panel).toHaveCount(0);
  expect(
    await page.evaluate(async (url) => {
      try {
        await fetch(url);
        return false;
      } catch {
        return true;
      }
    }, preparedUrl),
  ).toBeTruthy();
});

test("래스터 개별 출력 65개는 부분 파일 없이 명시적으로 거부", async ({
  page,
  request,
  baseURL,
}) => {
  const f = await setup(request, "raster-output-budget");
  await f.command(
    Array.from({ length: 65 }, (_, i) => ({
      type: "create",
      object: create(
        `budget-${i}`,
        (i % 13) * 30,
        Math.floor(i / 13) * 30,
        20,
        20,
      ),
    })),
  );
  await open(page, baseURL!, f.canvas.id, f.a);
  await page
    .getByRole("button", { name: "가져오기/내보내기", exact: true })
    .click();
  const panel = page.getByRole("region", { name: "가져오기와 내보내기" });
  await panel.getByLabel("출력 형식", { exact: true }).selectOption("png");
  await panel.getByLabel("대상", { exact: true }).selectOption("all");
  await panel
    .getByLabel("최상위 프레임을 개별 파일·페이지로 출력", { exact: true })
    .check();
  let downloads = 0;
  page.on("download", () => downloads++);
  await panel
    .getByRole("button", { name: "파일 내보내기", exact: true })
    .click();
  await expect(panel).toContainText("64개 파일·페이지");
  await expect(
    panel.getByRole("button", { name: "파일 내보내기", exact: true }),
  ).toBeEnabled();
  expect(downloads).toBe(0);
  expect(
    await page.locator('iframe[sandbox="allow-same-origin"]').count(),
  ).toBe(0);
  expect((await f.read()).objects).toHaveLength(65);
  await page.screenshot({ path: artifactPath("raster-output-budget.png") });
});
