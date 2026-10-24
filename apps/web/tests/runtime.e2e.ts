import { expect, test } from "@playwright/test";
import { artifactPath } from "./artifacts";

test("실행 호스트 UI: 실제 PTY·DB 질의/취소·Git 조회와 명시적 스냅샷", async ({
  page,
  request,
  baseURL,
  browser,
}) => {
  test.skip(
    !process.env.WA_RUNTIME_TEST || !process.env.WA_RUNTIME_OPERATOR_TOKEN,
    "WA_RUNTIME_TEST=1과 격리된 --workspace-root 서버가 필요합니다",
  );
  const stamp = Date.now();
  const token = process.env.WA_RUNTIME_OPERATOR_TOKEN!;
  const auth = {
    token,
    user: (
      await (
        await request.get("/api/me", {
          headers: { Authorization: `Bearer ${token}` },
        })
      ).json()
    ).user,
  };
  expect(auth.user.serverAdmin).toBe(true);
  const headers = { Authorization: `Bearer ${auth.token}` };
  const { project } = await (
    await request.post("/api/projects", {
      headers,
      data: { title: "실행 UI 검증" },
    })
  ).json();
  const { canvas } = await (
    await request.post(`/api/projects/${project.id}/canvases`, {
      headers,
      data: { title: "실행 결과와 문서" },
    })
  ).json();
  await page.goto(`/#canvas=${canvas.id}`);
  await page.evaluate(
    (value) =>
      localStorage.setItem("workanything.auth.v1", JSON.stringify(value)),
    auth,
  );
  await page.reload();
  await expect(page.locator(".save-status")).toContainText("서버에 저장됨");
  const add = async (name: string) => {
    await page
      .getByRole("button", { name: "오브젝트 더 보기", exact: true })
      .click();
    await page.getByRole("button", { name, exact: true }).click();
  };
  const position = async (x: number, y: number) => {
    await page.getByLabel("X", { exact: true }).fill(String(x));
    await page.getByLabel("X", { exact: true }).press("Tab");
    await page.getByLabel("Y", { exact: true }).fill(String(y));
    await page.getByLabel("Y", { exact: true }).press("Tab");
  };
  await add("터미널");
  await position(0, 0);
  await page.getByText("작업 디렉터리 연결", { exact: true }).click();
  await page
    .getByLabel("호스트 작업 디렉터리")
    .fill(process.env.WA_RUNTIME_WORKSPACE ?? ".");
  await page
    .getByRole("button", { name: "호스트에 연결", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "새 터미널 실행", exact: true }),
  ).toBeEnabled();
  await page
    .getByRole("button", { name: "새 터미널 실행", exact: true })
    .click();
  await expect(page.locator(".terminal-status")).toContainText(
    "내 입력 제어권",
  );
  await page.locator(".xterm-screen").click();
  await page.keyboard.type("printf 'WA_' ; printf 'UI_PTY_42\\n'");
  await page.keyboard.press("Enter");
  const terminalId = await page.getByLabel("터미널 세션").inputValue();
  await expect
    .poll(async () => {
      const value = await (
        await request.get(
          `/api/canvases/${canvas.id}/runtime/terminals/${terminalId}?after=0`,
          { headers },
        )
      ).json();
      return Buffer.from(value.session.output, "base64").toString("utf8");
    })
    .toContain("WA_UI_PTY_42");
  const viewer = await (
    await request.post("/api/register", {
      data: {
        name: "실행 관찰자",
        email: `runtime-viewer-${stamp}@example.test`,
        password: process.env.WA_RUNTIME_VIEWER_PASSWORD!,
      },
    })
  ).json();
  expect(viewer.user.serverAdmin).toBe(false);
  await request.post(`/api/projects/${project.id}/members`, {
    headers,
    data: { email: viewer.user.email, role: "viewer" },
  });
  const viewerContext = await browser.newContext(),
    viewerPage = await viewerContext.newPage();
  await viewerPage.addInitScript(() =>
    window.addEventListener("workanything-terminal-transcript", (event) => {
      (window as unknown as { runtimeProof: string }).runtimeProof = (
        event as CustomEvent<{ text: string }>
      ).detail.text;
    }),
  );
  await viewerPage.goto(`${baseURL}/#canvas=${canvas.id}`);
  await viewerPage.evaluate(
    (value) =>
      localStorage.setItem("workanything.auth.v1", JSON.stringify(value)),
    viewer,
  );
  await viewerPage.reload();
  await expect(viewerPage.locator(".save-status")).toContainText(
    "서버에 저장됨",
  );
  await viewerPage
    .getByRole("listbox", { name: "캔버스 오브젝트" })
    .getByRole("option", { name: "터미널", exact: true })
    .click();
  await viewerPage.getByLabel("터미널 세션").selectOption(terminalId);
  await expect(viewerPage.locator(".terminal-status")).toContainText(
    "관찰 전용",
  );
  await expect
    .poll(() =>
      viewerPage.evaluate(
        () =>
          (window as unknown as { runtimeProof: string }).runtimeProof ?? "",
      ),
    )
    .toContain("WA_UI_PTY_42");
  await expect(
    viewerPage.getByRole("button", { name: "새 터미널 실행", exact: true }),
  ).toHaveCount(0);
  expect(
    (
      await request.post(
        `/api/canvases/${canvas.id}/runtime/terminals/${terminalId}/input`,
        {
          headers: { Authorization: `Bearer ${viewer.token}` },
          data: { text: "WA_VIEWER_DENIED" },
        },
      )
    ).status(),
  ).toBe(403);
  await viewerPage.screenshot({ path: artifactPath("runtime-observer.png") });
  await viewerContext.close();
  await page.waitForTimeout(900);
  await page.getByRole("button", { name: "출력 고정", exact: true }).click();
  await expect
    .poll(async () => {
      const value = await (
        await request.get(`/api/canvases/${canvas.id}`, { headers })
      ).json();
      return (
        value.objects.find(
          (object: { kind: string }) => object.kind === "terminal",
        )?.data?.snapshot?.text ?? ""
      );
    })
    .toContain("WA_UI_PTY_42");
  await page.getByRole("button", { name: "실행 종료", exact: true }).click();
  await expect(page.locator(".terminal-status")).toContainText("stopped");
  await page.getByRole("button", { name: "실행 취소", exact: true }).click();
  await expect(page.locator(".terminal-status")).toContainText("stopped");
  await page.getByRole("button", { name: "다시 실행", exact: true }).click();
  await add("DB 테이블");
  await position(580, 0);
  await page.getByText("읽기 전용 SQLite 연결", { exact: true }).click();
  await page
    .getByLabel("DB 파일 상대 경로")
    .fill(process.env.WA_RUNTIME_DATABASE ?? "fixture.sqlite");
  await page.getByRole("button", { name: "DB 연결", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "테이블·스키마 탐색", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "테이블·스키마 탐색", exact: true })
    .click();
  await expect(page.getByLabel("DB 테이블", { exact: true })).toContainText(
    process.env.WA_RUNTIME_TABLE ?? "tasks",
  );
  await page.getByRole("button", { name: "행 조회", exact: true }).click();
  await expect(page.locator(".runtime-panel .runtime-table")).toContainText(
    "캔버스 공동 편집",
  );
  await page
    .getByRole("button", { name: "이 결과를 문서에 고정", exact: true })
    .click();
  await expect(page.locator(".object-database .runtime-table")).toContainText(
    "캔버스 공동 편집",
  );
  await page.getByLabel("읽기 전용 SQL").fill("SELECT 42 AS proof");
  await page.getByRole("button", { name: "질의 실행", exact: true }).click();
  await expect(page.locator(".runtime-panel .runtime-table")).toContainText(
    "proof",
  );
  await expect(page.locator(".runtime-panel .runtime-table")).toContainText(
    "42",
  );
  await page
    .getByLabel("읽기 전용 SQL")
    .fill(
      "WITH RECURSIVE cnt(x) AS (VALUES(0) UNION ALL SELECT x+1 FROM cnt WHERE x<100000000) SELECT sum(x) AS total FROM cnt",
    );
  const queryResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/query") &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "질의 실행", exact: true }).click();
  const job = await (await queryResponse).json();
  await page.getByRole("button", { name: "질의 취소", exact: true }).click();
  await expect
    .poll(
      async () =>
        (
          await (
            await request.get(
              `/api/canvases/${canvas.id}/runtime/jobs/${job.jobId}`,
              { headers },
            )
          ).json()
        ).status,
    )
    .toBe("cancelled");
  await add("Git 히스토리");
  await position(0, 400);
  await page.getByRole("button", { name: "Git 조회", exact: true }).click();
  await expect(page.locator(".inspector-runtime-output")).toContainText(
    "second fixture",
  );
  // Changing the selector does not relabel a previously queried snapshot.
  await page.getByLabel("Git 보기").selectOption("status");
  await page
    .getByRole("button", { name: "이 결과를 문서에 고정", exact: true })
    .click();
  await expect(page.locator(".object-git .runtime-output")).toContainText(
    "initial fixture",
  );
  const logDocument = await (
    await request.get(`/api/canvases/${canvas.id}`, { headers })
  ).json();
  const logSnapshot = logDocument.objects.find(
    (object: { kind: string }) => object.kind === "git",
  ).data.snapshot;
  expect(logSnapshot.view).toBe("log");
  expect(logSnapshot.head).toMatch(/^[0-9a-f]{40,64}$/);
  const baseCommit = logSnapshot.text
    .split("\n")
    .find((line: string) => line.includes("initial fixture"))
    .split("\t")[0];
  await page.getByLabel("Git 보기").selectOption("branches");
  await page.getByRole("button", { name: "Git 조회", exact: true }).click();
  await expect(page.locator(".inspector-runtime-output")).not.toContainText(
    "second fixture",
  );
  await page.getByLabel("Git 보기").selectOption("diff");
  await page.getByLabel("diff 기준 커밋", { exact: true }).fill(baseCommit);
  await page.getByRole("button", { name: "Git 조회", exact: true }).click();
  await expect(page.locator(".inspector-runtime-output")).toContainText(
    "+Verified collaboration.",
  );
  await page
    .getByRole("button", { name: "이 결과를 문서에 고정", exact: true })
    .click();
  const patchView = page.getByRole("region", {
    name: "고정 Git 변경 검토",
    exact: true,
  });
  await patchView
    .getByRole("button", { name: /^추가 .*README\.md 2행 의견 위치$/ })
    .click();
  await patchView
    .getByLabel("의견 내용", { exact: true })
    .fill("이 commit의 추가 행을 검토했습니다.");
  await patchView
    .getByRole("button", { name: "의견 남기기", exact: true })
    .click();
  await expect
    .poll(async () => {
      const doc = await (
        await request.get(`/api/canvases/${canvas.id}`, { headers })
      ).json();
      return Object.values(
        doc.objects.find((object: { kind: string }) => object.kind === "git")
          .data.review.comments,
      ).length;
    })
    .toBe(1);
  await patchView.locator("article details summary").click();
  await page.screenshot({
    path: artifactPath("git-line-review.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "모두 보기", exact: true }).click();
  await page.screenshot({
    path: artifactPath("runtime-ui.png"),
    fullPage: true,
  });
  const shared = await (
    await request.get(`/api/canvases/${canvas.id}`, { headers })
  ).json();
  const gitSnapshot = shared.objects.find(
    (object: { kind: string }) => object.kind === "git",
  ).data.snapshot;
  expect(gitSnapshot.view).toBe("diff");
  expect(gitSnapshot.head).toMatch(/^[0-9a-f]{40,64}$/);
  expect(gitSnapshot.observedHead).toBe(gitSnapshot.head);
  expect(gitSnapshot.base).toBe(baseCommit);
  expect(gitSnapshot.capturedAtUnixSeconds).toBeGreaterThan(0);
  const comment = Object.values(
    shared.objects.find((object: { kind: string }) => object.kind === "git")
      .data.review.comments,
  )[0] as any;
  expect(comment.anchor.kind).toBe("git-line");
  expect(comment.anchor.git).toMatchObject({
    base: baseCommit,
    head: gitSnapshot.head,
    line: 2,
    side: "after",
    excerpt: "+Verified collaboration.",
  });
  const peerRead = await (
    await request.get(`/api/canvases/${canvas.id}`, {
      headers: { Authorization: `Bearer ${viewer.token}` },
    })
  ).json();
  expect(
    peerRead.objects.find((object: { kind: string }) => object.kind === "git")
      .data.review.comments[comment.id],
  ).toEqual(comment);
  expect(JSON.stringify(shared.objects)).not.toContain("fixture.sqlite");
  expect(JSON.stringify(shared.objects)).not.toContain(process.cwd());
  expect(
    shared.objects.filter(
      (object: { data: { snapshot?: unknown } }) => object.data.snapshot,
    ).length,
  ).toBe(3);
});
