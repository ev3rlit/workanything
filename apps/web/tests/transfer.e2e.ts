import { expect, test } from "@playwright/test";
import { readFile, mkdir } from "node:fs/promises";
import { PDFDocument } from "pdf-lib";
import { unzipSync, strFromU8 } from "fflate";
import { artifactPath } from "./artifacts";

test("실제 입출력: HTML·SVG 레이어와 Bundle·이미지·PDF·HTML", async ({
  page,
  request,
}) => {
  const auth = await (
    await request.post("/api/register", {
      data: {
        name: "입출력 검증",
        email: `transfer-${Date.now()}@example.test`,
        password: "Test-passphrase-2026!",
      },
    })
  ).json();
  const headers = { Authorization: `Bearer ${auth.token}` };
  const { project } = await (
    await request.post("/api/projects", {
      headers,
      data: { title: "파일 왕복" },
    })
  ).json();
  const { canvas } = await (
    await request.post(`/api/projects/${project.id}/canvases`, {
      headers,
      data: { title: "입출력" },
    })
  ).json();
  await page.goto(`/#canvas=${canvas.id}`);
  await page.evaluate(
    (value) =>
      localStorage.setItem("workanything.auth.v1", JSON.stringify(value)),
    auth,
  );
  await page.reload();
  await expect(page.getByRole("status")).toContainText("서버에 저장됨");
  await page
    .getByRole("button", { name: "가져오기/내보내기", exact: true })
    .click();
  const panel = page.getByRole("region", { name: "가져오기와 내보내기" });
  await panel.getByRole("button", { name: "가져오기", exact: true }).click();
  await panel.getByText("HTML 직접 입력", { exact: true }).click();
  await panel
    .getByLabel("가져올 HTML")
    .fill(
      '<html><body style="margin:0"><section style="width:360px;height:180px;background:#ddeeff;padding:20px"><h1 style="font-size:30px;color:#123456">협업 설계</h1><p>원본 JavaScript는 실행하지 않습니다.</p></section><script>window.__importExecuted=true</script></body></html>',
    );
  await panel.getByRole("button", { name: "HTML 분석", exact: true }).click();
  await expect(panel).toContainText("실행·세션 요소");
  await panel
    .getByRole("button", { name: "캔버스에 추가", exact: true })
    .click();
  await expect(panel.getByRole("status")).toContainText(
    "오브젝트를 캔버스에 추가",
  );
  expect(
    await page.evaluate(() =>
      Boolean((window as unknown as Record<string, unknown>).__importExecuted),
    ),
  ).toBe(false);
  await panel.getByRole("button", { name: "입출력 닫기" }).click();
  await expect(page.getByRole("status")).toContainText("서버에 저장됨");
  const read = async () =>
    await (await request.get(`/api/canvases/${canvas.id}`, { headers })).json();
  await expect
    .poll(async () => JSON.stringify((await read()).objects))
    .toContain("협업 설계");
  await page
    .getByRole("button", { name: "가져오기/내보내기", exact: true })
    .click();
  let bundleBytes = Buffer.alloc(0);
  for (const format of [
    "html",
    "tailwind",
    "png",
    "jpeg",
    "webp",
    "pdf",
    "bundle",
  ]) {
    await panel.getByLabel("출력 형식").selectOption(format);
    const pending = page.waitForEvent("download");
    await panel
      .getByRole("button", { name: "파일 내보내기", exact: true })
      .click();
    const download = await pending,
      bytes = await readFile((await download.path())!);
    if (format === "html" || format === "tailwind") {
      expect(bytes.toString()).toContain("협업 설계");
      expect(bytes.toString()).not.toContain("__importExecuted");
      if (format === "tailwind") expect(bytes.toString()).toContain("[width:");
      const rendered = await page.context().newPage();
      await rendered.setContent(bytes.toString());
      await expect(rendered.getByText("협업 설계", { exact: true })).toHaveCSS(
        "font-size",
        "30px",
      );
      await expect(rendered.locator('[aria-label="section"]')).toHaveCSS(
        "background-color",
        "rgb(221, 238, 255)",
      );
      await rendered.screenshot({ path: artifactPath(`export-${format}.png`) });
      await rendered.close();
    } else if (format === "pdf")
      expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
    else if (format === "png") {
      expect([...bytes.subarray(0, 4)]).toEqual([137, 80, 78, 71]);
      const image = await page.evaluate(async (base64) => {
        const blob = await (
          await fetch(`data:image/png;base64,${base64}`)
        ).blob();
        const img = await createImageBitmap(blob),
          canvas = document.createElement("canvas");
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext("2d")!;
        ctx.drawImage(img, 0, 0);
        const data = ctx.getImageData(0, 0, img.width, img.height).data;
        let colored = 0;
        for (let i = 0; i < data.length; i += 4)
          if (
            data[i] === 221 &&
            data[i + 1] === 238 &&
            data[i + 2] === 255 &&
            data[i + 3] > 0
          )
            colored++;
        return { width: img.width, height: img.height, colored };
      }, bytes.toString("base64"));
      expect(image.width).toBeGreaterThan(300);
      expect(image.colored).toBeGreaterThan(1000);
    } else if (format === "jpeg")
      expect([...bytes.subarray(0, 2)]).toEqual([255, 216]);
    else if (format === "webp")
      expect(bytes.subarray(8, 12).toString()).toBe("WEBP");
    else bundleBytes = bytes;
  }
  const bundle = unzipSync(bundleBytes);
  expect(
    JSON.parse(strFromU8(bundle["document.json"])).objects.length,
  ).toBeGreaterThan(2);
  expect(bundle["state.ydoc"].length).toBeGreaterThan(2);
  await panel.getByRole("button", { name: "가져오기", exact: true }).click();
  await panel.getByLabel("문서·이미지·HTML·SVG·Figma JSON").setInputFiles({
    name: "roundtrip.wa.zip",
    mimeType: "application/zip",
    buffer: bundleBytes,
  });
  await panel.getByRole("button", { name: "파일 분석", exact: true }).click();
  await expect(panel).toContainText("독립 사본");
  await panel
    .getByRole("button", { name: "캔버스에 추가", exact: true })
    .click();
  await panel.getByLabel("문서·이미지·HTML·SVG·Figma JSON").setInputFiles({
    name: "vector.svg",
    mimeType: "image/svg+xml",
    buffer: Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="100"><path d="M10 10 C50 90 100 90 150 10" stroke="#006699" fill="none" stroke-width="3"/></svg>',
    ),
  });
  await panel.getByRole("button", { name: "파일 분석", exact: true }).click();
  await panel
    .getByRole("button", { name: "캔버스에 추가", exact: true })
    .click();
  await panel.getByRole("button", { name: "입출력 닫기" }).click();
  await expect
    .poll(async () =>
      (await read()).objects.some((o: { kind: string }) => o.kind === "path"),
    )
    .toBe(true);
  await page.getByRole("button", { name: "모두 보기", exact: true }).click();
  await mkdir(".analysis/product-tests", { recursive: true });
  await page.screenshot({ path: artifactPath("import-export.png") });
});
