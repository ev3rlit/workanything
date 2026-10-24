import { test, expect } from "@playwright/test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { artifactPath } from "./artifacts";
const execute = promisify(execFile),
  repository = fileURLToPath(new URL("../../../", import.meta.url));
test("별도 외부 도구가 자기 모델·skill로 CLI 조회 → proposal 제출 → 앱 diff 승인 → 다른 참여자 반영", async ({
  browser,
  request,
  baseURL,
}) => {
  test.skip(
    process.env.WA_AGENT_MODELS !== "1",
    "명시한 로컬 모델을 사용하는 외부 도구의 실제 검증",
  );
  test.setTimeout(90000);
  const root = await mkdtemp(join(tmpdir(), "wa-external-agent-")),
    contexts = await Promise.all([browser.newContext(), browser.newContext()]);
  try {
    const register = async (name: string) =>
      (
        await request.post("/api/register", {
          data: {
            name,
            email: `external-${randomUUID()}@example.test`,
            password: "Test-passphrase-2026!",
          },
        })
      ).json();
    const alice = await register("External Alice"),
      bob = await register("External Bob"),
      headers = { Authorization: `Bearer ${alice.token}` };
    const { project } = await (
      await request.post("/api/projects", {
        headers,
        data: { title: "외부 도구·자체 모델" },
      })
    ).json();
    await request.post(`/api/projects/${project.id}/members`, {
      headers,
      data: { email: bob.user.email, role: "editor" },
    });
    const { canvas } = await (
      await request.post(`/api/projects/${project.id}/canvases`, {
        headers,
        data: { title: "같은 CLI·문서 계약" },
      })
    ).json();
    await request.post(`/api/canvases/${canvas.id}/commands`, {
      headers,
      data: {
        protocolVersion: 1,
        schemaVersion: 1,
        idempotencyKey: randomUUID(),
        expectedRevision: null,
        operations: [
          {
            type: "create",
            object: {
              id: "external-note",
              kind: "sticky",
              x: 80,
              y: 80,
              width: 250,
              height: 180,
              title: "External before",
              text: "Keep body unchanged",
            },
          },
        ],
      },
    });
    const pages = await Promise.all(contexts.map((c) => c.newPage()));
    for (const [index, auth] of [alice, bob].entries()) {
      await pages[index].goto(`${baseURL}/#canvas=${canvas.id}`);
      await pages[index].evaluate(
        (a) => localStorage.setItem("workanything.auth.v1", JSON.stringify(a)),
        auth,
      );
      await pages[index].reload();
      await expect(pages[index].getByRole("status")).toContainText(
        "서버에 저장됨",
      );
    }
    const result = await execute(
      "python3",
      [
        join(repository, "examples/agents/external_agent.py"),
        "--wa",
        join(repository, "target/debug/wa"),
        "--canvas",
        canvas.id,
        "--ids",
        "external-note",
        "--prompt",
        "Set the title of external-note to Own external model proposal. Use one title edit and keep the body unchanged.",
        "--endpoint",
        "http://127.0.0.1:8089/v1/chat/completions",
        "--model",
        "qwen2.5-coder-0.5b-instruct-q4_k_m.gguf",
        "--skill",
        join(repository, "skills/propose-changes/SKILL.md"),
      ],
      {
        cwd: repository,
        env: {
          ...process.env,
          WA_SERVER: baseURL!,
          WA_TOKEN: alice.token,
          WA_CONFIG_HOME: root,
        },
        timeout: 60000,
        maxBuffer: 1024 * 1024,
      },
    );
    expect(result.stdout.includes(alice.token)).toBe(false);
    const submission = JSON.parse(result.stdout);
    expect(submission.status).toBe("review");
    expect(submission.automaticApply).toBe(false);
    expect(submission.skillSha256).toMatch(/^[a-f0-9]{64}$/);
    const job = await (
      await request.get(`/api/agents/runs/${submission.runId}`, { headers })
    ).json();
    expect(job.adapter.transport).toBe("external");
    expect(job.context.files[0].name).toBe("workflow-skill.md");
    expect(job.proposal.external).toBe(true);
    expect(job.proposal.events[0].verifiedModel).toBe(false);
    expect(job.proposal.usage.prompt_tokens).toBeGreaterThan(0);
    expect(job.proposal.operations[0].changes.title).toBe(
      "Own external model proposal",
    );
    const title = (page: (typeof pages)[number]) =>
      page.locator('[data-object-id="external-note"]');
    await expect(title(pages[1])).toHaveAttribute(
      "aria-label",
      "External before",
    );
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
      .getByLabel("External before")
      .check();
    await dialog.getByRole("button", { name: "선택한 변경 diff 검토" }).click();
    await expect(dialog.locator(".agent-change")).toContainText(
      "Own external model proposal",
    );
    await dialog
      .getByLabel("선택한 1개 오브젝트의 diff를 확인했습니다.")
      .check();
    await dialog.getByRole("button", { name: "검토한 부분 적용" }).click();
    await dialog.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(title(pages[0])).toHaveAttribute(
      "aria-label",
      "Own external model proposal",
    );
    await expect(title(pages[1])).toHaveAttribute(
      "aria-label",
      "Own external model proposal",
    );
    expect(
      (
        await request.get(`/api/agents/runs/${submission.runId}`, {
          headers: { Authorization: `Bearer ${bob.token}` },
        })
      ).status(),
    ).toBe(404);
    await writeFile(
      artifactPath("external-agent-summary.json"),
      JSON.stringify(
        {
          tool: "examples/agents/external_agent.py",
          usesAgentWorker: false,
          model: submission.model,
          usesOwnEndpoint: true,
          skillSha256: submission.skillSha256,
          contextViaRealCli: true,
          proposalViaRealCli: true,
          appApproval: true,
          twoAppsConverged: true,
          autoApply: false,
          noFallback: true,
          peerCannotReadPrivateJob: true,
          usage: job.proposal.usage,
        },
        null,
        2,
      ),
    );
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
    await rm(root, { recursive: true, force: true });
  }
});
