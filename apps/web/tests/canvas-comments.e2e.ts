import { expect, test, type Page } from "@playwright/test";
import { openPersonalProject, startPersonalCanvas } from "./personal-project";

const panel = (page: Page) =>
  page.locator(".canvas-comments-menu:popover-open");
const surface = (page: Page) =>
  page.getByRole("region", { name: "편집 캔버스", exact: true });
async function start(page: Page) {
  await startPersonalCanvas(page);
  await expect(surface(page)).toBeVisible();
}
async function note(page: Page, title = "포스트잇") {
  await page
    .getByRole("button", { name: "포스트잇 추가", exact: true })
    .click();
  const text = page.locator(".canvas-object.selected [contenteditable=true]");
  await text.fill("검토할 메모");
  await text.press("Escape");
  if (title !== "포스트잇") {
    await page
      .getByRole("button", { name: "상세 속성 열기", exact: true })
      .click();
    await page.getByLabel("오브젝트 이름", { exact: true }).fill(title);
    await page.getByRole("button", { name: "보기", exact: true }).click();
    await page
      .getByRole("button", { name: "캔버스에 집중", exact: true })
      .click();
  }
}
async function compose(page: Page) {
  await page.getByRole("button", { name: "댓글 달기", exact: true }).click();
  await expect(panel(page)).toBeVisible();
  const input = panel(page).getByRole("textbox", {
    name: "댓글 내용",
    exact: true,
  });
  await expect(input).toBeFocused();
  return input;
}
async function close(page: Page) {
  await panel(page)
    .getByRole("button", { name: "댓글 닫기", exact: true })
    .click();
  await expect(panel(page)).toHaveCount(0);
}

test("정상 저장은 조용하고 헤더 아이콘의 이름·문서 관찰 계약은 유지된다", async ({
  page,
}) => {
  await start(page);
  const header = page.locator(".editor-header");
  await expect(header.locator(".brand-mark,.header-project")).toHaveCount(0);
  await expect(
    header.getByRole("button", { name: "팀에 공유", exact: true }),
  ).toHaveText("");
  await expect(
    header.getByRole("button", { name: "팀에 공유", exact: true }),
  ).toHaveAttribute("title", "팀에 공유");
  await expect(
    header.getByRole("button", { name: "보기", exact: true }),
  ).toHaveText("");
  const saved = header.locator(".save-status");
  await expect(saved).toHaveAttribute("data-quiet", "true");
  await expect(saved).toHaveCSS("clip-path", "inset(50%)");
  expect(
    JSON.parse((await saved.getAttribute("data-wa-save-state"))!),
  ).toMatchObject({ kind: "document", localStored: true });
});

test("속성 없이 댓글 게시·작업물 배지·저장 후 재열기", async ({ page }) => {
  await start(page);
  await note(page);
  const input = await compose(page);
  await input.fill("첫 번째 검토 댓글");
  await input.press("ControlOrMeta+Enter");
  await expect(
    panel(page).getByText("첫 번째 검토 댓글", { exact: true }),
  ).toBeVisible();
  await expect(input).toHaveValue("");
  await close(page);
  await expect(
    page.getByRole("button", { name: "포스트잇 댓글 1", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "상세 속성 열기", exact: true })
    .click();
  await expect(
    page.locator(".inspector .data-comments,.inspector .inspector-comments"),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "문서함으로", exact: true }).click();
  await page.reload();
  await openPersonalProject(page);
  await page
    .locator(".personal-recent-grid")
    .getByRole("button", { name: "새 캔버스 2", exact: true })
    .click();
  await page
    .getByRole("button", { name: "포스트잇 댓글 1", exact: true })
    .click();
  await expect(
    panel(page).getByText("첫 번째 검토 댓글", { exact: true }),
  ).toBeVisible();
});

test("댓글 초안은 닫기·다른 대상 이동 후에도 섞이지 않는다", async ({
  page,
}) => {
  await start(page);
  await note(page, "메모 A");
  await (await compose(page)).fill("A의 작성 중인 초안");
  await close(page);
  await note(page, "메모 B");
  await (await compose(page)).fill("B의 작성 중인 초안");
  await close(page);
  await page.getByRole("button", { name: "댓글", exact: true }).click();
  await panel(page)
    .locator(".comment-thread-list")
    .getByRole("button", { name: /메모 A/ })
    .click();
  await expect(
    panel(page).getByRole("textbox", { name: "댓글 내용", exact: true }),
  ).toHaveValue("A의 작성 중인 초안");
  await panel(page)
    .getByRole("button", { name: "모든 댓글 보기", exact: true })
    .click();
  await panel(page)
    .locator(".comment-thread-list")
    .getByRole("button", { name: /메모 B/ })
    .click();
  await expect(
    panel(page).getByRole("textbox", { name: "댓글 내용", exact: true }),
  ).toHaveValue("B의 작성 중인 초안");
});

test("해결 상태 변경과 개인 undo는 게시된 댓글을 보존한다", async ({
  page,
}) => {
  await start(page);
  await note(page);
  await (await compose(page)).fill("검토 후 해결할 댓글");
  await panel(page)
    .getByRole("button", { name: "댓글 게시", exact: true })
    .click();
  await expect(
    panel(page).getByRole("textbox", { name: "댓글 내용", exact: true }),
  ).toBeFocused();
  const comment = panel(page)
    .locator("article")
    .filter({ hasText: "검토 후 해결할 댓글" });
  await comment.getByRole("button", { name: "댓글 작업", exact: true }).click();
  await page.getByRole("button", { name: "재검토 필요", exact: true }).click();
  await expect(comment.getByText("재검토 필요", { exact: true })).toBeVisible();
  await comment.getByRole("button", { name: "댓글 작업", exact: true }).click();
  await page.getByRole("button", { name: "다시 열기", exact: true }).click();
  await comment.getByRole("button", { name: "댓글 작업", exact: true }).click();
  await page.getByRole("button", { name: "해결로 표시", exact: true }).click();
  await expect(comment.getByText("해결됨", { exact: true })).toBeVisible();
  await close(page);
  await surface(page).press("ControlOrMeta+z");
  await page
    .getByRole("button", { name: "포스트잇 댓글 1", exact: true })
    .click();
  await expect(panel(page).getByText("해결됨", { exact: true })).toHaveCount(0);
  await expect(
    panel(page).getByText("검토 후 해결할 댓글", { exact: true }),
  ).toBeVisible();
});

test("삭제된 대상의 초안을 보존하고 모바일 댓글 창은 화면 안에 둔다", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await start(page);
  await note(page);
  await (await compose(page)).fill("보존할 개인 초안");
  await close(page);
  await page.getByRole("button", { name: "선택 삭제", exact: true }).click();
  await page.getByRole("button", { name: "댓글", exact: true }).click();
  await panel(page)
    .locator(".comment-thread-list")
    .getByRole("button", { name: /초안/ })
    .click();
  await expect(
    panel(page).getByRole("textbox", { name: "보존된 댓글 초안", exact: true }),
  ).toHaveValue("보존할 개인 초안");
  await expect(
    panel(page).getByRole("button", { name: "댓글 게시", exact: true }),
  ).toHaveCount(0);
  const box = (await panel(page).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
  ).toBe(false);
});

test("이미지 위치 댓글도 별도 창에서 작성하고 원본 좌표를 유지한다", async ({
  page,
}) => {
  await start(page);
  await page
    .getByRole("button", { name: "오브젝트 더 보기", exact: true })
    .click();
  await page
    .getByRole("textbox", { name: "추가할 오브젝트 검색", exact: true })
    .fill("이미지");
  await page
    .getByRole("region", { name: "오브젝트 더 보기", exact: true })
    .getByRole("button", { name: "이미지", exact: true })
    .click();
  await page
    .getByRole("button", { name: "상세 속성 열기", exact: true })
    .click();
  await page.getByLabel("미디어 파일 첨부", { exact: true }).setInputFiles({
    name: "review.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
      "base64",
    ),
  });
  const pick = page.getByRole("button", {
    name: "이미지에서 의견 위치 선택",
    exact: true,
  });
  await expect(pick).toBeEnabled();
  await pick.click();
  await page
    .getByRole("button", { name: "입력한 원본 좌표 선택", exact: true })
    .click();
  await page
    .getByRole("button", { name: "선택한 원본 좌표에 댓글", exact: true })
    .click();
  await expect(panel(page)).toBeVisible();
  await panel(page)
    .getByRole("textbox", { name: "댓글 내용", exact: true })
    .fill("가운데 위치 검토");
  await panel(page)
    .getByRole("button", { name: "댓글 게시", exact: true })
    .click();
  await expect(panel(page)).toHaveCount(0);
  await page
    .getByRole("button", { name: "이미지 댓글 1", exact: true })
    .click();
  await expect(
    panel(page).getByText("가운데 위치 검토", { exact: true }),
  ).toBeVisible();
  await expect(
    panel(page).getByRole("button", {
      name: "원본 좌표 50% · 50%",
      exact: true,
    }),
  ).toBeVisible();
});
