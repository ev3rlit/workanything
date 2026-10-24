import { expect, test, type Page } from "@playwright/test";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { artifactPath, TEST_RUN_DIR } from "./artifacts";
import { unzipSync, strFromU8 } from "fflate";

test("로컬 HTML 폴더·CSS 상대 자산·폰트·편집 SVG·PNG/JPEG·Figma JSON 실제 가져오기", async ({
  page,
  browser,
  request,
}) => {
  test.setTimeout(120000);
  const password = "Import-fixture-passphrase-2026!",
    stamp = Date.now();
  const register = async (name: string) =>
    (
      await request.post("/api/register", {
        data: { name, email: `${name}-${stamp}@imports.test`, password },
      })
    ).json();
  const alice = await register("import-owner"),
    bob = await register("import-peer"),
    headers = { Authorization: `Bearer ${alice.token}` };
  const { project } = await (
    await request.post("/api/projects", {
      headers,
      data: { title: "실제 가져오기" },
    })
  ).json();
  const { canvas } = await (
    await request.post(`/api/projects/${project.id}/canvases`, {
      headers,
      data: { title: "HTML 자산과 벡터" },
    })
  ).json();
  await request.post(`/api/projects/${project.id}/members`, {
    headers,
    data: { email: bob.user.email, role: "editor" },
  });
  const open = async (target: Page, auth: unknown) => {
    await target.goto(`/#canvas=${canvas.id}`);
    await target.evaluate(
      (value) =>
        localStorage.setItem("workanything.auth.v1", JSON.stringify(value)),
      auth,
    );
    await target.reload();
    await expect(target.getByRole("status")).toContainText("서버에 저장됨");
  };
  await open(page, alice);
  const peerContext = await browser.newContext(),
    peer = await peerContext.newPage();
  await open(peer, bob);
  const read = async () =>
    (await request.get(`/api/canvases/${canvas.id}`, { headers })).json();
  const images = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 30;
    c.height = 20;
    c.getContext("2d")!.fillStyle = "#ec2448";
    c.getContext("2d")!.fillRect(0, 0, 30, 20);
    return {
      png: c.toDataURL("image/png").split(",")[1],
      jpeg: c.toDataURL("image/jpeg").split(",")[1],
    };
  });
  const folder = resolve(TEST_RUN_DIR, "import-folder");
  await Promise.all(
    ["styles", "images", "fonts"].map((name) =>
      mkdir(resolve(folder, name), { recursive: true }),
    ),
  );
  const fontPath = resolve(
    "reference/desigma/crates/desigma-fonts/assets/inter/Inter[opsz,wght].ttf",
  );
  const license = await readFile(
    resolve("reference/desigma/crates/desigma-fonts/assets/inter/OFL.txt"),
    "utf8",
  );
  expect(license).toContain("SIL OPEN FONT LICENSE");
  await writeFile(artifactPath("import-font-OFL.txt"), license);
  await writeFile(resolve(folder, "fonts/Inter.ttf"), await readFile(fontPath));
  await writeFile(
    resolve(folder, "images/red.png"),
    Buffer.from(images.png, "base64"),
  );
  await writeFile(
    resolve(folder, "images/photo.jpg"),
    Buffer.from(images.jpeg, "base64"),
  );
  await writeFile(
    resolve(folder, "styles/palette.css"),
    ".asset-card{background-color:#ddeeff}",
  );
  await writeFile(
    resolve(folder, "styles/main.css"),
    '@import "./palette.css"; @font-face{font-family:"Imported Proof";src:url("../fonts/Inter.ttf")} .asset-card{width:360px;height:180px;background-image:url("../images/red.png");background-size:40px 20px;background-position:10px 5px;background-repeat:no-repeat;font-family:"Imported Proof"}h1{font-size:24px}',
  );
  const html =
    '<link rel="stylesheet" href="styles/main.css"><section class="asset-card" id="local-card"><h1>Local assets proof</h1><img width="30" height="20" src="images/photo.jpg" alt="Local photo"></section><script>window.__htmlImportExecuted=true</script>';
  await page
    .getByRole("button", { name: "가져오기/내보내기", exact: true })
    .click();
  const panel = page.getByRole("region", { name: "가져오기와 내보내기" });
  await panel.getByRole("button", { name: "가져오기", exact: true }).click();
  await panel.getByLabel("문서·이미지·HTML·SVG·Figma JSON").setInputFiles({
    name: "index.html",
    mimeType: "text/html",
    buffer: Buffer.from(html),
  });
  await panel.getByLabel("HTML 자산 폴더").setInputFiles(folder);
  await panel.getByRole("button", { name: "파일 분석", exact: true }).click();
  await expect(
    panel.getByRole("button", { name: "캔버스에 추가", exact: true }),
  ).toBeVisible();
  await expect(panel).toContainText("JavaScript");
  await panel
    .getByRole("button", { name: "캔버스에 추가", exact: true })
    .click();
  await panel.getByRole("button", { name: "입출력 닫기", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("서버에 저장됨");
  let document = await read();
  const card = document.objects.find(
      (o: { title: string }) => o.title === "local-card",
    ),
    font = document.objects.find((o: { kind: string }) => o.kind === "font");
  expect(font.data.font.url).toMatch(/^\/api\/assets\//);
  expect(card.data.importAssets.namespace).toBe(
    "workanything.import-assets.v1",
  );
  expect(card.data.importAssets.refs.length).toBeGreaterThan(0);
  expect(JSON.stringify(document)).not.toContain(folder);
  for (const target of [page, peer]) {
    const rendered = target.locator(`[data-design-source="${card.id}"]`);
    await expect(rendered).toHaveCSS("background-image", /blob:/);
    await expect(rendered).toHaveCSS("background-size", "40px 20px");
    await expect(rendered).toHaveCSS("background-position", "10px 5px");
    await expect(rendered).toHaveCSS("background-repeat", "no-repeat");
    await expect
      .poll(() =>
        target.evaluate(() =>
          [...document.fonts].some(
            (face) =>
              face.family.replaceAll('"', "") === "Imported Proof" &&
              face.status === "loaded",
          ),
        ),
      )
      .toBe(true);
    const pixels = await rendered.evaluate(async (node) => {
      const url = getComputedStyle(node).backgroundImage.match(
        /url\(["']?(.*?)["']?\)/,
      )![1];
      const bitmap = await createImageBitmap(await (await fetch(url)).blob());
      const c = document.createElement("canvas");
      c.width = bitmap.width;
      c.height = bitmap.height;
      c.getContext("2d")!.drawImage(bitmap, 0, 0);
      return [...c.getContext("2d")!.getImageData(0, 0, 1, 1).data];
    });
    expect(pixels).toEqual([236, 36, 72, 255]);
  }
  expect(
    await page.evaluate(() =>
      Boolean(
        (window as unknown as Record<string, unknown>).__htmlImportExecuted,
      ),
    ),
  ).toBe(false);
  await page
    .getByRole("button", { name: "가져오기/내보내기", exact: true })
    .click();
  await panel.getByLabel("대상", { exact: true }).selectOption("all");
  for (const format of ["html", "tailwind"]) {
    await panel.getByLabel("출력 형식", { exact: true }).selectOption(format);
    const pending = page.waitForEvent("download");
    await panel
      .getByRole("button", { name: "파일 내보내기", exact: true })
      .click();
    const exported = await readFile((await (await pending).path())!, "utf8");
    expect(exported).toContain("data:image/png;base64,");
    expect(exported).toContain("@font-face");
    expect(exported).not.toContain("/api/assets/");
    const standalone = await page.context().newPage(),
      network: string[] = [];
    standalone.on("request", (event) => {
      if (/^https?:/.test(event.url())) network.push(event.url());
    });
    await standalone.setContent(exported);
    await standalone.evaluate(() => document.fonts.ready);
    const standaloneCard = standalone.locator('[aria-label="local-card"]');
    await expect(standaloneCard).toHaveCSS("background-size", "40px 20px");
    await expect(standaloneCard).toHaveCSS("background-position", "10px 5px");
    await expect(standaloneCard).toHaveCSS("background-repeat", "no-repeat");
    const decoded = await standaloneCard.evaluate(async (node) => {
      const image = new Image();
      image.src = getComputedStyle(node).backgroundImage.match(
        /url\(["']?(.*?)["']?\)/,
      )![1];
      await image.decode();
      const c = document.createElement("canvas");
      c.width = image.width;
      c.height = image.height;
      c.getContext("2d")!.drawImage(image, 0, 0);
      return {
        pixels: [...c.getContext("2d")!.getImageData(0, 0, 1, 1).data],
        fontLoaded: [...document.fonts].some(
          (face) =>
            face.family.replaceAll('"', "") === "Imported Proof" &&
            face.status === "loaded",
        ),
      };
    });
    expect(decoded).toEqual({ pixels: [236, 36, 72, 255], fontLoaded: true });
    expect(network).toEqual([]);
    await standalone.screenshot({
      path: artifactPath(`import-standalone-${format}.png`),
    });
    await standalone.close();
  }
  await panel.getByLabel("출력 형식", { exact: true }).selectOption("bundle");
  const bundlePending = page.waitForEvent("download");
  await panel
    .getByRole("button", { name: "파일 내보내기", exact: true })
    .click();
  const bundle = await readFile((await (await bundlePending).path())!),
    entries = unzipSync(bundle),
    bundled = JSON.parse(strFromU8(entries["document.json"]));
  expect(
    bundled.objects.find((o: { id: string }) => o.id === card.id).data
      .importStyle["background-image"],
  ).toContain("bundle:assets/");
  const beforeBundle = new Set(
    (await read()).objects.map((o: { id: string }) => o.id),
  );
  await panel.getByRole("button", { name: "가져오기", exact: true }).click();
  await panel.getByLabel("문서·이미지·HTML·SVG·Figma JSON").setInputFiles({
    name: "local-assets.wa.zip",
    mimeType: "application/zip",
    buffer: bundle,
  });
  await panel.getByRole("button", { name: "파일 분석", exact: true }).click();
  await panel
    .getByRole("button", { name: "캔버스에 추가", exact: true })
    .click();
  await panel.getByRole("button", { name: "입출력 닫기", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("서버에 저장됨");
  const restored = (await read()).objects.filter(
      (o: { id: string }) => !beforeBundle.has(o.id),
    ),
    restoredCard = restored.find(
      (o: { title: string }) => o.title === "local-card",
    );
  expect(restoredCard.data.importStyle["background-image"]).toContain(
    "/api/assets/",
  );
  expect(restoredCard.data.importStyle["background-image"]).not.toContain(
    "bundle:",
  );
  expect(restoredCard.data.importStyle["background-image"]).not.toEqual(
    card.data.importStyle["background-image"],
  );
  await expect(
    peer.locator(`[data-design-source="${restoredCard.id}"]`),
  ).toHaveCSS("background-image", /blob:/);
  const upload = async (name: string, mimeType: string, buffer: Buffer) => {
    await page
      .getByRole("button", { name: "가져오기/내보내기", exact: true })
      .click();
    await panel.getByRole("button", { name: "가져오기", exact: true }).click();
    await panel
      .getByLabel("문서·이미지·HTML·SVG·Figma JSON")
      .setInputFiles({ name, mimeType, buffer });
    await panel.getByRole("button", { name: "파일 분석", exact: true }).click();
  };
  await upload(
    "editable.svg",
    "image/svg+xml",
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="220" height="120"><path id="editable" d="M10 50 Q40 0 70 50 A30 20 0 0 1 130 50" stroke="#2255aa" fill="none"/><path id="compound" d="M150 10H180V40Z M185 10H210V40Z" fill="#cc3366"/><path id="horizontal-stroke" d="M10 110H150" fill="none" stroke="#333" stroke-width="4"/></svg>',
    ),
  );
  await expect(panel).toContainText("winding");
  await expect(panel).toContainText("arc");
  await panel
    .getByRole("button", { name: "캔버스에 추가", exact: true })
    .click();
  await panel.getByRole("button", { name: "입출력 닫기", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("서버에 저장됨");
  document = await read();
  const vector = document.objects.find(
    (o: { title: string }) => o.title === "editable",
  );
  expect(vector.kind).toBe("path");
  expect(vector.data.design.path.pathD).toBeUndefined();
  const horizontal = document.objects.find(
    (o: { title: string }) => o.title === "horizontal-stroke",
  );
  expect(horizontal.kind).toBe("path");
  expect(horizontal.height).toBe(4);
  expect(Object.values(horizontal.data.design.path.points)).toHaveLength(2);
  const [pointId, point] = Object.entries(vector.data.design.path.points).find(
    ([, value]) => (value as { order: number }).order === 0,
  ) as [string, { x: number }];
  await page.getByRole("option", { name: "editable", exact: true }).click();
  const section = page
    .locator(".design-panel summary")
    .filter({ hasText: /^다각형 · Bezier 경로$/ });
  await section.click();
  await page
    .locator(".design-subdetails summary")
    .filter({ hasText: /^점 1 ·/ })
    .click();
  await page.getByLabel("점 1 x", { exact: true }).fill(String(point.x + 8));
  await page.getByLabel("점 1 x", { exact: true }).press("Tab");
  await expect
    .poll(
      async () =>
        (await read()).objects.find((o: { id: string }) => o.id === vector.id)
          .data.design.path.points[pointId].x,
    )
    .toBe(point.x + 8);
  await expect(
    peer.locator(`[data-design-source="${vector.id}"] svg`),
  ).toBeVisible();
  for (const [name, type, base64] of [
    ["photo.png", "image/png", images.png],
    ["photo.jpg", "image/jpeg", images.jpeg],
  ]) {
    await upload(name, type, Buffer.from(base64, "base64"));
    await panel
      .getByRole("button", { name: "캔버스에 추가", exact: true })
      .click();
    await panel
      .getByRole("button", { name: "입출력 닫기", exact: true })
      .click();
    await expect
      .poll(async () =>
        (await read()).objects.some(
          (o: { kind: string; title: string; width: number; height: number }) =>
            o.kind === "image" &&
            o.title === name &&
            o.width === 30 &&
            o.height === 20,
        ),
      )
      .toBe(true);
  }
  const figma = {
    nodes: {
      "42:1": {
        document: {
          id: "42:1",
          name: "Figma card",
          type: "COMPONENT",
          absoluteBoundingBox: { x: 500, y: 100, width: 200, height: 100 },
          layoutMode: "VERTICAL",
          effects: [{ type: "DROP_SHADOW" }],
          fills: [{ type: "IMAGE" }],
          children: [
            {
              id: "42:2",
              name: "Figma label",
              type: "TEXT",
              characters: "Figma JSON proof",
              absoluteBoundingBox: { x: 510, y: 110, width: 160, height: 30 },
              style: { fontFamily: "Missing Figma Font", fontSize: 18 },
            },
          ],
        },
      },
    },
  };
  await upload(
    "figma-selected.json",
    "application/json",
    Buffer.from(JSON.stringify(figma)),
  );
  await expect(panel).toContainText("그림자");
  await expect(panel).toContainText("수동");
  await expect(panel).toContainText("폰트 파일");
  await panel
    .getByRole("button", { name: "캔버스에 추가", exact: true })
    .click();
  await panel.getByRole("button", { name: "입출력 닫기", exact: true }).click();
  await expect(
    peer.getByText("Figma JSON proof", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "모두 보기", exact: true }).click();
  await page.screenshot({
    path: artifactPath("import-sources.png"),
    fullPage: true,
  });
  await peerContext.close();
});

test("localhost URL의 전체·선택 요소를 정적 레이어로 변환하고 인증·스크립트·query를 분리한다", async ({
  page,
  request,
}) => {
  test.skip(
    !process.env.WA_RUNTIME_OPERATOR_TOKEN,
    "task verify:runtime-ui -- --imports의 격리 실행 호스트가 필요합니다.",
  );
  const token = process.env.WA_RUNTIME_OPERATOR_TOKEN!,
    headers = { Authorization: `Bearer ${token}` },
    me = await (await request.get("/api/me", { headers })).json();
  expect(me.user.serverAdmin).toBe(true);
  const { project } = await (
      await request.post("/api/projects", {
        headers,
        data: { title: "URL import" },
      })
    ).json(),
    { canvas } = await (
      await request.post(`/api/projects/${project.id}/canvases`, {
        headers,
        data: { title: "정적 URL" },
      })
    ).json();
  const observed: { auth: boolean; cookie: boolean }[] = [];
  const provider = createServer((req, res) => {
    observed.push({
      auth: Boolean(req.headers.authorization),
      cookie: Boolean(req.headers.cookie),
    });
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Content-Type", "text/html;charset=utf-8");
    res.end(
      '<body style="margin:0"><h1>Outside selection</h1><section class="selected" style="width:260px;height:100px;background:#aaddcc"><p>Selected localhost</p></section><script>window.__urlImportRan=true</script></body>',
    );
  });
  provider.listen(0, "127.0.0.1");
  await once(provider, "listening");
  const port = (provider.address() as { port: number }).port;
  try {
    await page.goto(`/#canvas=${canvas.id}`);
    await page.evaluate(
      (auth) =>
        localStorage.setItem("workanything.auth.v1", JSON.stringify(auth)),
      { token, user: me.user },
    );
    await page.reload();
    await expect(page.getByRole("status")).toContainText("서버에 저장됨");
    const panel = page.getByRole("region", { name: "가져오기와 내보내기" });
    const read = async () =>
      (await request.get(`/api/canvases/${canvas.id}`, { headers })).json();
    for (const selector of ["body", ".selected"]) {
      const before = new Set(
        (await read()).objects.map((o: { id: string }) => o.id),
      );
      await page
        .getByRole("button", { name: "가져오기/내보내기", exact: true })
        .click();
      await panel
        .getByRole("button", { name: "가져오기", exact: true })
        .click();
      await panel
        .getByLabel("페이지 URL", { exact: true })
        .fill(
          `http://127.0.0.1:${port}/page?access_token=fixture-private-query`,
        );
      await panel.getByLabel("요소 선택자", { exact: true }).fill(selector);
      await panel
        .getByRole("button", { name: "URL에서 정적 레이어 분석", exact: true })
        .click();
      await expect(panel).toContainText("JavaScript");
      await panel
        .getByRole("button", { name: "캔버스에 추가", exact: true })
        .click();
      await panel
        .getByRole("button", { name: "입출력 닫기", exact: true })
        .click();
      await expect(page.getByRole("status")).toContainText("서버에 저장됨");
      const added = (await read()).objects.filter(
        (o: { id: string }) => !before.has(o.id),
      );
      expect(JSON.stringify(added)).toContain("Selected localhost");
      expect(JSON.stringify(added)).not.toContain("fixture-private-query");
      if (selector === ".selected")
        expect(JSON.stringify(added)).not.toContain("Outside selection");
    }
    expect(
      await page.evaluate(() =>
        Boolean((window as unknown as Record<string, unknown>).__urlImportRan),
      ),
    ).toBe(false);
    expect(observed.length).toBe(2);
    expect(observed.every((value) => !value.auth && !value.cookie)).toBe(true);
    await page.getByRole("button", { name: "모두 보기", exact: true }).click();
    await page.screenshot({
      path: artifactPath("import-localhost-selection.png"),
      fullPage: true,
    });
  } finally {
    await new Promise<void>((resolve) => provider.close(() => resolve()));
  }
});
