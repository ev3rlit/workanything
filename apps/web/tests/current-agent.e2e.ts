import { test, expect } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { artifactPath } from "./artifacts";
test.use({ trace: "off" });
test("현재 사용 중인 Codex 세션이 skill·CLI로 작성한 실제 제안의 앱 부분 승인·다른 참여자 반영", async ({
  browser,
  request,
  baseURL,
}) => {
  test.skip(
    !process.env.WA_CURRENT_AGENT_FIXTURE,
    "현재 세션이 실제 작성한 proposal fixture가 있을 때만 승인 검증",
  );
  const root = process.env.WA_CURRENT_AGENT_FIXTURE!,
    fixture = JSON.parse(await readFile(join(root, "private.json"), "utf8")),
    submitted = JSON.parse(
      await readFile(join(root, "submitted.json"), "utf8"),
    ),
    contexts = await Promise.all([browser.newContext(), browser.newContext()]),
    pages = await Promise.all(contexts.map((c) => c.newPage()));
  try {
    for (const [index, auth] of [fixture.alice, fixture.bob].entries()) {
      await pages[index].goto(`${baseURL}/#canvas=${fixture.canvas.id}`);
      await pages[index].evaluate(
        (value) =>
          localStorage.setItem("workanything.auth.v1", JSON.stringify(value)),
        auth,
      );
      await pages[index].reload();
      await expect(pages[index].getByRole("status")).toContainText(
        "서버에 저장됨",
      );
    }
    const headers = { Authorization: `Bearer ${fixture.alice.token}` },
      state = async () =>
        (
          await request.get(`/api/canvases/${fixture.canvas.id}`, { headers })
        ).json(),
      before = await state();
    expect(
      before.objects.find((o: { id: string }) => o.id === fixture.targetIds[0])
        .text,
    ).toContain(fixture.nonce);
    await pages[0]
      .getByRole("button", { name: "내 에이전트 작업", exact: true })
      .click();
    const dialog = pages[0].getByRole("dialog", {
      name: "내 에이전트 작업",
      exact: true,
    });
    await dialog.locator(".agent-job").click();
    await dialog
      .getByRole("group", { name: "적용할 오브젝트 그룹" })
      .getByLabel("현재 협업 기능 요구")
      .check();
    await dialog.getByRole("button", { name: "선택한 변경 diff 검토" }).click();
    await expect(dialog.locator(".agent-diff")).toContainText("권한");
    await expect(dialog.locator(".agent-diff")).toContainText("백업");
    await dialog
      .getByLabel("선택한 1개 오브젝트의 diff를 확인했습니다.")
      .check();
    await dialog.getByRole("button", { name: "검토한 부분 적용" }).click();
    await dialog.getByRole("button", { name: "닫기", exact: true }).click();
    const changed = () =>
      state().then(
        (value) =>
          value.objects.find(
            (o: { id: string }) => o.id === fixture.targetIds[0],
          ).text,
      );
    await expect.poll(changed).toContain("오프라인");
    const after = await state(),
      text = await changed();
    for (const page of pages) {
      const body = page.locator(
        `[data-object-id="${fixture.targetIds[0]}"] .object-body`,
      );
      await expect(body).toContainText("오프라인");
      await expect(body).toContainText("서버 재시작");
    }
    expect(
      after.objects.find((o: { id: string }) => o.id === fixture.targetIds[1])
        .text,
    ).toBe(
      before.objects.find((o: { id: string }) => o.id === fixture.targetIds[1])
        .text,
    );
    const run = await (
      await request.get(`/api/agents/runs/${submitted.runId}`, { headers })
    ).json();
    expect(run.status).toBe("partial");
    expect(run.appliedGroups).toEqual([fixture.targetIds[0]]);
    await pages[0].screenshot({
      path: artifactPath("current-agent-owner.png"),
    });
    await pages[1].screenshot({ path: artifactPath("current-agent-peer.png") });
    await writeFile(
      artifactPath("current-agent-summary.json"),
      JSON.stringify(
        {
          agent:
            "already-running user Codex conversation; exact model identity not verified by WorkAnything",
          modelApiInvokedByHelper: false,
          anotherAgentMessaged: false,
          skillReadViaCli: true,
          contextReadViaCli: true,
          proposalWrittenByCurrentConversation: true,
          submissionTransport: "wa agent propose external",
          approval:
            "explicit button in automated authorized test browser; not claimed human manual review",
          selectedAppliedGroup: fixture.targetIds[0],
          unselectedGroupPreserved: true,
          twoAppsConverged: true,
          resultText: text,
          sourceNonce: fixture.nonce,
          serverVerifiesModel: false,
        },
        null,
        2,
      ),
    );
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
  }
});
