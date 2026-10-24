import { expect, test, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { artifactPath } from "./artifacts";

test("실제 두 사용자: 프로젝트·캔버스·동시 본문·오프라인 복구·개인 undo·확장·권한 회수", async ({
  browser,
}) => {
  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2, 6)}`;
  const pluginTitle = `팀 카운터 ${stamp}`;
  const ownerContext = await browser.newContext(),
    collaboratorContext = await browser.newContext();
  const owner = await ownerContext.newPage(),
    collaborator = await collaboratorContext.newPage();
  const failures: string[] = [];
  owner.on("pageerror", (error) => failures.push(`owner: ${error.message}`));
  collaborator.on("pageerror", (error) =>
    failures.push(`collaborator: ${error.message}`),
  );
  const baseURL = test.info().project.use.baseURL ?? "http://127.0.0.1:4780";
  // Context pages have no inherited baseURL; use the real deployed app URL.
  await owner.goto(baseURL);
  await collaborator.goto(baseURL);
  const registerAt = async (page: Page, name: string, email: string) => {
    await page
      .getByRole("button", { name: "계정 만들기", exact: true })
      .click();
    await page.getByLabel("이름", { exact: true }).fill(name);
    await page.getByLabel("이메일", { exact: true }).fill(email);
    await page
      .getByLabel("비밀번호", { exact: true })
      .fill("Test-passphrase-2026!");
    await page
      .getByRole("button", { name: "계정 만들기", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "프로젝트 만들기", exact: true }),
    ).toBeVisible();
  };
  await registerAt(owner, "테스트 기획자", `owner-${stamp}@example.test`);
  await registerAt(
    collaborator,
    "테스트 개발자",
    `member-${stamp}@example.test`,
  );
  await owner
    .getByRole("button", { name: "프로젝트 만들기", exact: true })
    .click();
  await owner.getByRole("dialog").getByLabel("이름").fill("협업 검증 프로젝트");
  await owner.getByRole("button", { name: "저장", exact: true }).click();
  await owner
    .getByRole("button", { name: "첫 캔버스 만들기", exact: true })
    .click();
  await owner.getByRole("dialog").getByLabel("이름").fill("제품 구상");
  await owner.getByRole("button", { name: "저장", exact: true }).click();
  await expect(owner.getByRole("status")).toContainText("서버에 저장됨");
  const canvasId = new URL(owner.url()).hash.slice(8);
  const auth = await owner.evaluate(() =>
    JSON.parse(localStorage.getItem("workanything.auth.v1")!),
  );
  const projects = await (
    await owner.request.get(`${baseURL}/api/projects`, {
      headers: { Authorization: `Bearer ${auth.token}` },
    })
  ).json();
  const projectId = projects.projects[0].id;
  await owner.getByRole("button", { name: "공유", exact: true }).click();
  await owner.getByLabel("팀원 이메일").fill(`member-${stamp}@example.test`);
  await owner.getByRole("button", { name: "추가", exact: true }).click();
  await expect(
    owner.getByText(`member-${stamp}@example.test`, { exact: true }),
  ).toBeVisible();
  await owner.getByRole("button", { name: "닫기", exact: true }).click();
  await collaborator.reload();
  await expect(collaborator.getByRole("status")).toContainText("서버에 저장됨");
  await owner
    .getByRole("button", { name: "첫 포스트잇 추가", exact: true })
    .click();
  await expect(collaborator.getByTestId("object-sticky")).toHaveCount(1);
  await owner.getByLabel("오브젝트 이름").fill("우리의 가설");
  await expect(
    collaborator.getByRole("option", { name: "우리의 가설" }),
  ).toBeVisible();
  await collaborator.getByRole("option", { name: "우리의 가설" }).click();
  const ownerEditor = owner.locator(".inspector-editor [contenteditable=true]");
  const memberEditor = collaborator.locator(
    ".inspector-editor [contenteditable=true]",
  );
  await ownerEditor.fill("공동 편집 ");
  await expect(memberEditor).toContainText("공동 편집");
  await ownerEditor.press("End");
  await memberEditor.press("End");
  await Promise.all([
    ownerEditor.pressSequentially("기획"),
    memberEditor.pressSequentially("개발"),
  ]);
  await expect(ownerEditor).toContainText("기획");
  await expect(ownerEditor).toContainText("개발");
  const sameBody = async () =>
    (await owner.locator(".object-sticky .text-preview").innerText()) ===
    (await collaborator.locator(".object-sticky .text-preview").innerText());
  await expect.poll(sameBody).toBe(true);
  // Offline change is retained in the real IndexedDB document and merged on reconnect.
  await collaboratorContext.setOffline(true);
  await expect(collaborator.getByRole("status")).toContainText("오프라인");
  await memberEditor.press("End");
  await memberEditor.pressSequentially(" 오프라인메모");
  await ownerEditor.press("End");
  await ownerEditor.pressSequentially(" 온라인메모");
  await collaboratorContext.setOffline(false);
  await expect(collaborator.getByRole("status")).toContainText("서버에 저장됨");
  await expect(ownerEditor).toContainText("오프라인메모");
  await expect(memberEditor).toContainText("온라인메모");
  await expect.poll(sameBody).toBe(true);
  // Only this user's subsequent insertion is undone; the other participant's remains.
  await owner.waitForTimeout(500);
  await ownerEditor.press("End");
  await ownerEditor.pressSequentially(" OWNER-ONLY");
  await expect(memberEditor).toContainText("OWNER-ONLY");
  await memberEditor.press("End");
  await memberEditor.pressSequentially(" MEMBER-ONLY");
  await expect(ownerEditor).toContainText("MEMBER-ONLY");
  await owner.getByRole("button", { name: "실행 취소", exact: true }).click();
  await expect(ownerEditor).not.toContainText("OWNER-ONLY");
  await expect(ownerEditor).toContainText("MEMBER-ONLY");
  await expect.poll(sameBody).toBe(true);
  await owner.getByRole("button", { name: "새 캔버스", exact: true }).click();
  await owner.getByRole("dialog").getByLabel("이름").fill("개발 검토");
  await owner.getByRole("button", { name: "저장", exact: true }).click();
  await expect(owner.getByRole("status")).toContainText("서버에 저장됨");
  await expect(owner.getByTestId("object-sticky")).toHaveCount(0);
  await owner.getByRole("button", { name: "제품 구상", exact: true }).click();
  await expect(owner.getByTestId("object-sticky")).toHaveCount(1);
  await owner.getByRole("button", { name: "확장", exact: true }).click();
  await owner.getByLabel("확장 manifest JSON").fill(
    JSON.stringify({
      id: `test.counter.${stamp}`,
      version: "1.0.0",
      title: pluginTitle,
      schemaVersion: 1,
      fields: [{ key: "count", label: "횟수", type: "number" }],
      permissions: [],
    }),
  );
  await owner.getByRole("button", { name: "확장 등록", exact: true }).click();
  await expect(
    owner.getByRole("dialog").getByText(pluginTitle, { exact: true }),
  ).toBeVisible();
  await owner.getByRole("button", { name: "닫기", exact: true }).click();
  await owner
    .getByRole("button", { name: "오브젝트 더 보기", exact: true })
    .click();
  await owner.getByRole("button", { name: pluginTitle, exact: true }).click();
  await owner.getByLabel("횟수", { exact: true }).fill("7");
  await expect(collaborator.locator(".object-fallback")).toContainText("7");
  await owner.getByRole("button", { name: "공유", exact: true }).click();
  await owner.getByLabel("테스트 개발자 권한").selectOption("viewer");
  await expect(
    collaborator.getByText("보기 전용", { exact: true }),
  ).toBeVisible();
  await expect(
    collaborator.getByRole("button", { name: "포스트잇 추가", exact: true }),
  ).toBeDisabled();
  await owner.getByLabel("테스트 개발자 권한").selectOption("none");
  await expect(collaborator.getByRole("status")).toContainText(
    "접근 권한 변경됨",
  );
  await owner.getByRole("button", { name: "닫기", exact: true }).click();
  await mkdir(".analysis/product-tests", { recursive: true });
  await owner.screenshot({
    path: artifactPath("editor-desktop.png"),
    fullPage: true,
  });
  await owner.setViewportSize({ width: 390, height: 844 });
  await owner.getByRole("button", { name: "프로젝트 패널 열기/닫기" }).click();
  await owner.getByRole("button", { name: "속성 패널 열기/닫기" }).click();
  await owner.getByRole("button", { name: "모두 보기", exact: true }).click();
  await owner.screenshot({
    path: artifactPath("editor-mobile.png"),
    fullPage: true,
  });
  const stored = await (
    await owner.request.get(`${baseURL}/api/canvases/${canvasId}`, {
      headers: { Authorization: `Bearer ${auth.token}` },
    })
  ).json();
  expect(stored.objects.length).toBe(2);
  expect(
    stored.objects.find((object: { kind: string }) => object.kind === "sticky")
      .text,
  ).toContain("MEMBER-ONLY");
  expect(failures).toEqual([]);
  await ownerContext.close();
  await collaboratorContext.close();
});

test("production 앱: 오프라인 새로고침 후 본문 복구, 첨부 이미지·Mermaid·드래그", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  test.skip(
    (baseURL ?? "").includes(":5173"),
    "서비스 워커는 production build에서만 등록합니다",
  );
  const stamp = Date.now();
  const authResponse = await request.post("/api/register", {
    data: {
      name: "오프라인 검증",
      email: `offline-${stamp}@example.test`,
      password: "Test-passphrase-2026!",
    },
  });
  expect(authResponse.ok()).toBeTruthy();
  const auth = await authResponse.json();
  const headers = { Authorization: `Bearer ${auth.token}` };
  const { project } = await (
    await request.post("/api/projects", {
      headers,
      data: { title: "오프라인 복구 검증" },
    })
  ).json();
  const { canvas } = await (
    await request.post(`/api/projects/${project.id}/canvases`, {
      headers,
      data: { title: "기기 저장 검증" },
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
    .getByRole("button", { name: "첫 포스트잇 추가", exact: true })
    .click();
  await page
    .locator(".inspector-editor [contenteditable=true]")
    .fill("원본 메모");
  await expect(page.getByRole("status")).toContainText("서버에 저장됨");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect
    .poll(() =>
      page.evaluate(() => navigator.serviceWorker.controller !== null),
    )
    .toBe(true);
  await context.setOffline(true);
  await expect(page.getByRole("status")).toContainText("오프라인");
  const editor = page.locator(".inspector-editor [contenteditable=true]");
  await editor.press("End");
  await editor.pressSequentially(" 기기전용변경");
  await expect(page.locator(".object-sticky .text-preview")).toContainText(
    "기기전용변경",
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator(".object-sticky .text-preview")).toContainText(
    "기기전용변경",
  );
  await expect(page.getByRole("status")).toContainText("오프라인");
  await page.getByRole("option", { name: "포스트잇", exact: true }).click();
  await page.locator(".inspector-editor [contenteditable=true]").press("End");
  await page
    .locator(".inspector-editor [contenteditable=true]")
    .pressSequentially(" 새로고침후변경");
  await page.screenshot({
    path: artifactPath("offline-reload.png"),
    fullPage: true,
  });
  await context.setOffline(false);
  await expect(page.getByRole("status")).toContainText("서버에 저장됨");
  const stored = await (
    await request.get(`/api/canvases/${canvas.id}`, { headers })
  ).json();
  expect(stored.objects[0].text).toContain("기기전용변경 새로고침후변경");
  await page
    .getByRole("button", { name: "오브젝트 더 보기", exact: true })
    .click();
  await page.getByRole("button", { name: "이미지", exact: true }).click();
  await page.getByLabel("미디어 파일 첨부").setInputFiles({
    name: "fixture.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j2XkAAAAASUVORK5CYII=",
      "base64",
    ),
  });
  await expect
    .poll(() =>
      page
        .locator(".object-image img")
        .evaluate((image: HTMLImageElement) => image.naturalWidth),
    )
    .toBe(1);
  await page.getByRole("button", { name: "Mermaid 추가", exact: true }).click();
  await expect(page.locator(".mermaid-view svg")).toBeVisible({
    timeout: 30000,
  });
  await page.getByRole("button", { name: "사각형 추가", exact: true }).click();
  const shape = page.locator(".object-shape");
  const before = await shape.boundingBox();
  expect(before).not.toBeNull();
  await page.mouse.move(before!.x + 30, before!.y + 50);
  await page.mouse.down();
  await page.mouse.move(before!.x + 126, before!.y + 130, { steps: 6 });
  await page.mouse.up();
  await expect
    .poll(async () => (await shape.boundingBox())!.x)
    .toBeGreaterThan(before!.x + 80);
  const sizeBefore = await shape.boundingBox();
  await shape.getByRole("button", { name: "사각형 크기 변경" }).hover();
  await page.mouse.down();
  await page.mouse.move(
    sizeBefore!.x + sizeBefore!.width + 68,
    sizeBefore!.y + sizeBefore!.height + 48,
    { steps: 6 },
  );
  await page.mouse.up();
  await expect
    .poll(async () => (await shape.boundingBox())!.width)
    .toBeGreaterThan(sizeBefore!.width + 60);
  await page.getByRole("button", { name: "모두 보기", exact: true }).click();
  await page.screenshot({
    path: artifactPath("media-mermaid-drag.png"),
    fullPage: true,
  });
});
