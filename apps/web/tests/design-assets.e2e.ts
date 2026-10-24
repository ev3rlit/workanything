import { expect, test } from "@playwright/test";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { artifactPath } from "./artifacts";

test("디자인 자산: OFL 폰트 실제 첨부·타입 변수·아이콘 검색·다중 채우기", async ({
  page,
  request,
}) => {
  const font = resolve(
    "reference/desigma/crates/desigma-fonts/assets/inter/Inter[opsz,wght].ttf",
  );
  test.skip(
    !existsSync(font),
    "OFL Inter reference font checkout이 없는 환경입니다",
  );
  const license = await readFile(
    resolve("reference/desigma/crates/desigma-fonts/assets/inter/OFL.txt"),
    "utf8",
  );
  expect(license).toContain("SIL OPEN FONT LICENSE Version 1.1");
  await writeFile(artifactPath("inter-font-OFL.txt"), license, "utf8");
  const auth = await (
      await request.post("/api/register", {
        data: {
          name: "디자인 자산 검증",
          email: `design-assets-${Date.now()}@example.test`,
          password: "Test-passphrase-2026!",
        },
      })
    ).json(),
    headers = { Authorization: `Bearer ${auth.token}` };
  const { project } = await (
      await request.post("/api/projects", {
        headers,
        data: { title: "디자인 자산" },
      })
    ).json(),
    { canvas } = await (
      await request.post(`/api/projects/${project.id}/canvases`, {
        headers,
        data: { title: "폰트와 변수" },
      })
    ).json();
  await page.goto(`/#canvas=${canvas.id}`);
  await page.evaluate(
    (auth) =>
      localStorage.setItem("workanything.auth.v1", JSON.stringify(auth)),
    auth,
  );
  await page.reload();
  await expect(page.getByRole("status")).toContainText("서버에 저장됨");
  const commit = async (label: string, value: string) => {
    await page.getByLabel(label, { exact: true }).fill(value);
    await page.getByLabel(label, { exact: true }).press("Tab");
  };
  const section = async (name: string) => {
    const summary = page
      .locator(".design-panel summary")
      .filter({ hasText: new RegExp(`^${name}$`) });
    if ((await summary.locator("..").getAttribute("open")) === null)
      await summary.click();
  };
  await page.getByRole("button", { name: "텍스트 추가", exact: true }).click();
  await page.getByLabel("오브젝트 이름").fill("Font proof");
  await page
    .locator(".inspector-editor [contenteditable=true]")
    .fill("Asset typography");
  await page
    .getByRole("button", { name: "변수와 테마 관리", exact: true })
    .click();
  for (const [name, type, value] of [
    ["size", "number", "28"],
    ["copy", "string", "Token typography"],
    ["show", "boolean", "true"],
  ] as const) {
    await page.getByLabel("새 변수 이름").fill(name);
    await page.getByLabel("새 변수 타입").selectOption(type);
    await page.getByRole("button", { name: "변수 추가", exact: true }).click();
    await page
      .locator(".variable-entry summary")
      .filter({ hasText: name })
      .click();
    if (type === "boolean")
      await page.getByLabel(`변수 ${name} 기본 값`, { exact: true }).check();
    else await commit(`변수 ${name} 기본 값`, value);
  }
  await page.getByLabel("첨부 폰트 이름").fill("WA Inter Verification");
  await page.getByLabel("팀 폰트 파일").setInputFiles(font);
  await expect(page.locator(".font-entry")).toContainText(
    "WA Inter Verification",
  );
  await expect
    .poll(() =>
      page.evaluate(() => document.fonts.check('20px "WA Inter Verification"')),
    )
    .toBe(true);
  await page.getByRole("button", { name: "닫기", exact: true }).click();
  await section("텍스트 · 폰트·아이콘");
  await page.getByLabel("폰트 검색").fill("WA Inter");
  await page.getByLabel("디자인 폰트").selectOption("WA Inter Verification");
  const text = page.locator(".object-text .design-text");
  await expect
    .poll(() => text.evaluate((node) => getComputedStyle(node).fontFamily))
    .toContain("WA Inter Verification");
  await expect(page.locator(".save-status")).toContainText("서버에 저장됨");
  const document = await (
    await request.get(`/api/canvases/${canvas.id}`, { headers })
  ).json();
  await section("변수 바인딩 · 테마 상속");
  for (const [name, field] of [
    ["size", "design.typography.size"],
    ["copy", "text"],
    ["show", "visible"],
  ]) {
    const variable = document.objects.find(
      (object: { kind: string; title: string }) =>
        object.kind === "variable" && object.title === name,
    );
    await page.getByLabel("변수 바인딩 속성").selectOption(field);
    await page.getByLabel("바인딩 변수").selectOption(variable.id);
    await page
      .getByRole("button", { name: "바인딩 적용", exact: true })
      .click();
  }
  await expect(text).toHaveCSS("font-size", "28px");
  await expect(text).toHaveText("Token typography");
  await section("텍스트 · 폰트·아이콘");
  await page.getByLabel("아이콘 검색").fill("하트");
  await page
    .getByRole("button", { name: "하트 Heart 아이콘", exact: true })
    .click();
  await expect(page.locator(".object-icon .design-icon svg")).toBeVisible();
  await section("채우기 · 그라디언트");
  await page.getByRole("button", { name: "선형", exact: true }).click();
  await page.getByRole("button", { name: "방사형", exact: true }).click();
  const icon = page.locator(".object-icon > .object-body > .design-node");
  await expect(icon).toHaveCSS(
    "background-image",
    /linear-gradient.*radial-gradient|radial-gradient.*linear-gradient/,
  );
  await section("선 · 효과 · 혼합");
  await commit("선 두께", "3");
  await page.getByLabel("선 위치", { exact: true }).selectOption("outside");
  await page.getByRole("button", { name: "그림자 추가", exact: true }).click();
  await expect(icon).toHaveCSS("outline-width", "3px");
  await expect(icon).not.toHaveCSS("box-shadow", "none");
  await page.getByRole("button", { name: "모두 보기", exact: true }).click();
  await page.screenshot({
    path: artifactPath("design-fonts-icons-paints.png"),
    fullPage: true,
  });
  const saved = await (
    await request.get(`/api/canvases/${canvas.id}`, { headers })
  ).json();
  expect(
    saved.objects.find((object: { kind: string }) => object.kind === "font")
      .data.font.url,
  ).toMatch(/^\/api\/assets\//);
  expect(
    saved.objects.filter(
      (object: { kind: string }) => object.kind === "variable",
    ),
  ).toHaveLength(3);
});
