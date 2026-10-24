import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { artifactPath } from "./artifacts";

test("복원 요약은 제목과 타인 의견의 현재값·복원값을 보여주고 명시적 확인 후 적용한다", async ({
  page,
  request,
}) => {
  const stamp = randomUUID().slice(0, 8),
    register = async (name: string) =>
      (
        await request.post("/api/register", {
          data: {
            name,
            email: `restore-summary-${name}-${stamp}@example.test`,
            password: "Test-passphrase-2026!",
          },
        })
      ).json();
  const owner = await register("Alice"),
    member = await register("Bob"),
    headers = { Authorization: `Bearer ${owner.token}` };
  const { project } = await (
    await request.post("/api/projects", {
      headers,
      data: { title: "복원 내용 검토" },
    })
  ).json();
  await request.post(`/api/projects/${project.id}/members`, {
    headers,
    data: { email: member.user.email, role: "editor" },
  });
  const { canvas } = await (
    await request.post(`/api/projects/${project.id}/canvases`, {
      headers,
      data: { title: "검토할 문서" },
    })
  ).json();
  const apply = async (token: string, operations: unknown[]) => {
    const response = await request.post(`/api/canvases/${canvas.id}/commands`, {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        protocolVersion: 1,
        schemaVersion: 1,
        idempotencyKey: randomUUID(),
        expectedRevision: null,
        operations,
      },
    });
    expect(response.ok()).toBe(true);
    return response.json();
  };
  const initial = await apply(owner.token, [
    {
      type: "create",
      object: {
        id: "note",
        kind: "sticky",
        title: "초기 제목",
        text: "문서 본문",
        x: 100,
        y: 100,
        width: 360,
        height: 240,
      },
    },
  ]);
  const data = initial.objects[0].data;
  data.review.comments.review = {
    id: "review",
    authorId: member.user.id,
    authorName: "Bob",
    text: "팀원이 남긴 검토 의견",
    createdAt: "2026-10-21T00:00:00Z",
    anchor: { kind: "object" },
  };
  await apply(member.token, [{ type: "patch", id: "note", changes: { data } }]);
  await apply(owner.token, [
    { type: "patch", id: "note", changes: { title: "수정한 제목" } },
  ]);
  await page.goto(`/#canvas=${canvas.id}`);
  await page.evaluate(
    (value) =>
      localStorage.setItem("workanything.auth.v1", JSON.stringify(value)),
    owner,
  );
  await page.reload();
  await expect(page.getByRole("status")).toContainText("서버에 저장됨");
  await page
    .getByRole("button", { name: "이력·고정 공유", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "버전 이력과 고정 공유" });
  await dialog
    .locator(`[data-revision="${initial.revision}"]`)
    .getByRole("button", { name: "이 버전 비교", exact: true })
    .click();
  const summary = dialog.getByRole("list", { name: "복원 변경 요약" });
  await expect(summary).toContainText("수정한 제목 · 제목 변경");
  await expect(summary).toContainText("현재: 수정한 제목");
  await expect(summary).toContainText("복원 후: 초기 제목");
  await expect(summary).toContainText("검토 의견 삭제");
  await expect(summary).toContainText("현재: Bob: 팀원이 남긴 검토 의견");
  await expect(summary).toContainText("복원 후: 없음");
  await expect(dialog.getByLabel("복원 변경 diff")).toBeHidden();
  await expect(
    dialog.getByRole("button", { name: "검토한 버전으로 복원", exact: true }),
  ).toBeDisabled();
  await page.screenshot({ path: artifactPath("restore-summary-desktop.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  await summary.scrollIntoViewIfNeeded();
  expect(
    await dialog
      .locator(".history-panel")
      .evaluate((element) => element.scrollWidth <= element.clientWidth),
  ).toBe(true);
  await page.screenshot({ path: artifactPath("restore-summary-mobile.png") });
  await dialog
    .getByRole("checkbox", {
      name: "현재 공동 편집 문서에 이 변경을 적용합니다",
    })
    .check();
  await dialog
    .getByRole("button", { name: "검토한 버전으로 복원", exact: true })
    .click();
  await expect
    .poll(async () => {
      const state = await (
        await request.get(`/api/canvases/${canvas.id}`, { headers })
      ).json();
      return {
        title: state.objects[0].title,
        comments: state.objects[0].data.review.comments,
      };
    })
    .toEqual({ title: "초기 제목", comments: {} });
  await writeFile(
    artifactPath("restore-summary-result.json"),
    JSON.stringify(
      {
        humanReadableCurrentAndTarget: true,
        foreignCommentAuthorAndTextVisible: true,
        rawJSONCollapsed: true,
        explicitConfirmationRequired: true,
        actualRestoreApplied: true,
        desktopAndMobile: true,
      },
      null,
      2,
    ) + "\n",
  );
});
