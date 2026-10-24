import { expect, test, type Page } from "@playwright/test";
import { artifactPath } from "./artifacts";

test("디자인 실제 두 사용자: 원본·인스턴스·동시 override·개인 undo·슬롯·테마·Bezier", async ({
  browser,
  request,
  baseURL,
}) => {
  const stamp = Date.now(),
    password = "Test-passphrase-2026!";
  const register = async (name: string, prefix: string) =>
    await (
      await request.post("/api/register", {
        data: { name, email: `${prefix}-${stamp}@example.test`, password },
      })
    ).json();
  const auth = await register("디자인 원본 작성자", "design-owner"),
    member = await register("인스턴스 작성자", "design-member"),
    headers = { Authorization: `Bearer ${auth.token}` };
  const { project } = await (
    await request.post("/api/projects", {
      headers,
      data: { title: "디자인 공동 편집 검증" },
    })
  ).json();
  const { canvas } = await (
    await request.post(`/api/projects/${project.id}/canvases`, {
      headers,
      data: { title: "원본과 인스턴스" },
    })
  ).json();
  await request.post(`/api/projects/${project.id}/members`, {
    headers,
    data: { email: member.user.email, role: "editor" },
  });
  const ownerContext = await browser.newContext({
      viewport: { width: 1600, height: 1100 },
    }),
    memberContext = await browser.newContext({
      viewport: { width: 1600, height: 1100 },
    }),
    owner = await ownerContext.newPage(),
    collaborator = await memberContext.newPage();
  const failures: string[] = [];
  owner.on("pageerror", (error) => failures.push(error.message));
  collaborator.on("pageerror", (error) => failures.push(error.message));
  async function open(page: Page, value: unknown) {
    await page.goto(`${baseURL}/#canvas=${canvas.id}`);
    await page.evaluate(
      (auth) =>
        localStorage.setItem("workanything.auth.v1", JSON.stringify(auth)),
      value,
    );
    await page.reload();
    await expect(page.getByRole("status")).toContainText("서버에 저장됨");
  }
  await open(owner, auth);
  await open(collaborator, member);
  const commit = async (page: Page, label: string, value: string) => {
    await page.getByLabel(label, { exact: true }).fill(value);
    await page.getByLabel(label, { exact: true }).press("Tab");
  };
  const section = async (page: Page, name: string) => {
    const summary = page
      .locator(".design-panel summary")
      .filter({ hasText: new RegExp(`^${name}$`) });
    const parent = summary.locator("..");
    if ((await parent.getAttribute("open")) === null) await summary.click();
  };
  const read = async () =>
    await (await request.get(`/api/canvases/${canvas.id}`, { headers })).json();
  const select = async (page: Page, name: string) =>
    page
      .getByRole("listbox", { name: "캔버스 오브젝트" })
      .getByRole("option", { name, exact: true })
      .click();
  await owner.getByRole("button", { name: "텍스트 추가", exact: true }).click();
  await owner.getByLabel("오브젝트 이름").fill("버튼 라벨");
  await owner
    .locator(".inspector-editor [contenteditable=true]")
    .fill("함께 편집");
  await section(owner, "컴포넌트와 슬롯");
  await owner
    .getByRole("button", { name: "선택을 컴포넌트로 만들기", exact: true })
    .click();
  await owner.getByLabel("오브젝트 이름").fill("버튼 원본");
  await section(owner, "레이아웃 · 크기·정렬");
  await owner.getByLabel("디자인 레이아웃 방향").selectOption("vertical");
  await commit(owner, "안쪽 여백", "16");
  await commit(owner, "Flex 간격", "12");
  await owner.getByLabel("높이 크기 방식").selectOption("hug");
  await section(owner, "채우기 · 그라디언트");
  await owner.getByRole("button", { name: "선형", exact: true }).click();
  await expect(
    owner.locator(".object-component > .object-body > .design-node"),
  ).toHaveCSS("background-image", /linearGradient/);
  await owner
    .getByRole("button", { name: "인스턴스 만들기", exact: true })
    .click();
  await expect(collaborator.getByTestId("object-instance")).toHaveCount(1);
  let document = await read();
  const source = document.objects.find(
      (item: { kind: string }) => item.kind === "component",
    ),
    label = document.objects.find(
      (item: { title: string }) => item.title === "버튼 라벨",
    ),
    instance = document.objects.find(
      (item: { kind: string }) => item.kind === "instance",
    );
  await select(collaborator, "버튼 원본 인스턴스");
  await collaborator.getByLabel("인스턴스 하위 대상").selectOption(label.id);
  await commit(collaborator, "인스턴스 문구 override", "내 인스턴스");
  await select(owner, "버튼 라벨");
  await owner
    .locator(".inspector-editor [contenteditable=true]")
    .fill("원본 업데이트");
  await expect(
    collaborator.locator(".object-component .design-text"),
  ).toContainText("원본 업데이트");
  await expect(owner.locator(".object-instance .design-text")).toContainText(
    "내 인스턴스",
  );
  await section(owner, "텍스트 · 폰트·아이콘");
  await section(collaborator, "텍스트 · 폰트·아이콘");
  await Promise.all([
    commit(owner, "글자 크기", "24"),
    commit(collaborator, "글자 색", "#e02d3c"),
  ]);
  const instanceText = owner.locator(".object-instance .design-text").first();
  await expect(instanceText).toHaveCSS("font-size", "24px");
  await expect(instanceText).toHaveCSS("color", "rgb(224, 45, 60)");
  await select(owner, "버튼 원본 인스턴스");
  await owner.getByLabel("인스턴스 하위 대상").selectOption(label.id);
  await section(owner, "텍스트 · 폰트·아이콘");
  await Promise.all([
    commit(owner, "글자 굵기", "600"),
    commit(collaborator, "글자 색", "#163db8"),
  ]);
  await expect(instanceText).toHaveCSS("font-weight", "600");
  await expect(instanceText).toHaveCSS("color", "rgb(22, 61, 184)");
  await owner.getByRole("button", { name: "실행 취소", exact: true }).click();
  await expect(instanceText).toHaveCSS("font-weight", "400");
  await expect(instanceText).toHaveCSS("color", "rgb(22, 61, 184)");
  await select(owner, "버튼 원본");
  await owner.getByRole("button", { name: "슬롯 추가", exact: true }).click();
  await expect(
    collaborator.getByRole("button", {
      name: "content 슬롯에 텍스트 추가",
      exact: true,
    }),
  ).toBeVisible();
  await collaborator
    .getByRole("button", { name: "content 슬롯에 텍스트 추가", exact: true })
    .click();
  await expect(owner.locator(".object-instance .design-text")).toContainText([
    "내 인스턴스",
    "슬롯 콘텐츠",
  ]);
  await select(owner, "버튼 라벨");
  await select(collaborator, "슬롯 텍스트");
  await Promise.all([
    ownerContext.setOffline(true),
    memberContext.setOffline(true),
  ]);
  await owner
    .locator(".inspector-editor [contenteditable=true]")
    .fill("원본 동시 변경");
  await collaborator
    .locator(".inspector-editor [contenteditable=true]")
    .fill("동시 슬롯 콘텐츠");
  await Promise.all([
    ownerContext.setOffline(false),
    memberContext.setOffline(false),
  ]);
  await expect(owner.locator(".save-status")).toContainText("서버에 저장됨");
  await expect(collaborator.locator(".save-status")).toContainText(
    "서버에 저장됨",
  );
  await expect(
    collaborator.locator(".object-component .design-text").first(),
  ).toContainText("원본 동시 변경");
  await expect(owner.locator(".object-instance .design-text")).toContainText([
    "내 인스턴스",
    "동시 슬롯 콘텐츠",
  ]);
  await owner.getByRole("button", { name: "실행 취소", exact: true }).click();
  await expect(
    collaborator.locator(".object-component .design-text").first(),
  ).toContainText("원본 업데이트");
  await expect(owner.locator(".object-instance .design-text")).toContainText([
    "내 인스턴스",
    "동시 슬롯 콘텐츠",
  ]);
  await owner
    .getByRole("button", { name: "변수와 테마 관리", exact: true })
    .click();
  await owner.getByLabel("새 변수 이름").fill("brand");
  await owner.getByRole("button", { name: "변수 추가", exact: true }).click();
  await owner
    .locator(".variable-entry summary")
    .filter({ hasText: "brand" })
    .click();
  await commit(owner, "변수 brand 기본 값", "#2255aa");
  await owner
    .getByRole("button", { name: "dark 값 추가", exact: true })
    .click();
  const darkValue = owner.locator(".variable-entry .variable-variant input");
  await darkValue.fill("#101824");
  await darkValue.press("Tab");
  await owner.getByLabel("새 변수 이름").fill("alias");
  await owner.getByRole("button", { name: "변수 추가", exact: true }).click();
  document = await read();
  const brand = document.objects.find(
    (item: { kind: string; title: string }) =>
      item.kind === "variable" && item.title === "brand",
  );
  await owner
    .locator(".variable-entry summary")
    .filter({ hasText: "alias" })
    .click();
  await owner.getByLabel("변수 alias 별칭").selectOption(brand.id);
  await owner.getByLabel("문서 테마 mode").selectOption("dark");
  await owner.getByRole("button", { name: "닫기", exact: true }).click();
  document = await read();
  const alias = document.objects.find(
    (item: { kind: string; title: string }) =>
      item.kind === "variable" && item.title === "alias",
  );
  await select(owner, "버튼 라벨");
  await section(owner, "변수 바인딩 · 테마 상속");
  await owner.getByLabel("변수 바인딩 속성").selectOption("design.foreground");
  await owner.getByLabel("바인딩 변수").selectOption(alias.id);
  await owner.getByRole("button", { name: "바인딩 적용", exact: true }).click();
  await expect(
    collaborator.locator(".object-component .design-text").first(),
  ).toHaveCSS("color", "rgb(16, 24, 36)");
  await expect(
    owner.locator(".object-instance .design-text").first(),
  ).toHaveCSS("color", "rgb(22, 61, 184)");
  await select(owner, "버튼 원본");
  await section(owner, "변수 바인딩 · 테마 상속");
  await owner.getByLabel("오브젝트 테마 mode").selectOption("light");
  await expect(
    collaborator.locator(".object-component .design-text").first(),
  ).toHaveCSS("color", "rgb(34, 85, 170)");
  await owner.getByRole("button", { name: "텍스트 추가", exact: true }).click();
  await owner.getByLabel("오브젝트 이름").fill("배지 라벨");
  await owner.locator(".inspector-editor [contenteditable=true]").fill("배지");
  await commit(owner, "너비", "80");
  await commit(owner, "높이", "40");
  await commit(owner, "X", String(source.x - 180));
  await commit(owner, "Y", String(source.y));
  await section(owner, "컴포넌트와 슬롯");
  await owner
    .getByRole("button", { name: "선택을 컴포넌트로 만들기", exact: true })
    .click();
  await owner.getByLabel("오브젝트 이름").fill("배지 원본");
  await expect(owner.locator(".save-status")).toContainText("서버에 저장됨");
  document = await read();
  const badge = document.objects.find(
    (item: { title: string }) => item.title === "배지 원본",
  );
  await select(owner, "버튼 원본");
  await owner.getByLabel("중첩 컴포넌트 선택").selectOption(badge.id);
  await expect(
    collaborator.locator(".object-instance .design-text"),
  ).toContainText(["내 인스턴스", "동시 슬롯 콘텐츠", "배지"]);
  await owner
    .getByRole("button", { name: "오브젝트 더 보기", exact: true })
    .click();
  await owner.getByRole("button", { name: "Bezier 경로", exact: true }).click();
  await expect(collaborator.getByTestId("object-path")).toHaveCount(1);
  await owner.getByTestId("object-path").dblclick();
  const anchor = owner.getByLabel("경로 점 1", { exact: true });
  await expect(anchor).toBeVisible();
  const box = await anchor.boundingBox();
  const previous = await anchor.getAttribute("cx");
  await owner.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await owner.mouse.down();
  await owner.mouse.move(
    box!.x + box!.width / 2 + 35,
    box!.y + box!.height / 2 - 20,
    { steps: 5 },
  );
  await owner.mouse.up();
  await expect(anchor).not.toHaveAttribute("cx", previous!);
  await section(owner, "선 · 효과 · 혼합");
  await commit(owner, "블러", "1");
  await owner.getByRole("button", { name: "그림자 추가", exact: true }).click();
  await select(owner, "버튼 원본 인스턴스");
  await owner
    .getByRole("button", { name: "원본 연결 해제", exact: true })
    .click();
  await expect(collaborator.getByTestId("object-instance")).toHaveCount(0);
  await expect(collaborator.getByTestId("object-frame")).toHaveCount(1);
  await expect(
    collaborator.locator(".object-frame .design-text"),
  ).toContainText(["내 인스턴스", "동시 슬롯 콘텐츠"]);
  await owner.getByRole("button", { name: "모두 보기", exact: true }).click();
  await owner.screenshot({
    path: artifactPath("design-owner.png"),
    fullPage: true,
  });
  await collaborator
    .getByRole("button", { name: "모두 보기", exact: true })
    .click();
  await collaborator.screenshot({
    path: artifactPath("design-member.png"),
    fullPage: true,
  });
  await expect(owner.getByRole("status")).toContainText("서버에 저장됨");
  const final = await read();
  expect(
    final.objects.some((item: { id: string }) => item.id === source.id),
  ).toBe(true);
  expect(
    final.objects.find((item: { id: string }) => item.id === instance.id).kind,
  ).toBe("frame");
  expect(failures).toEqual([]);
  await ownerContext.close();
  await memberContext.close();
});
