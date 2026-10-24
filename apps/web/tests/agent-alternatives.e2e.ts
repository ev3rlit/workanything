import { test, expect } from "@playwright/test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { artifactPath } from "./artifacts";
const execute = promisify(execFile),
  repository = fileURLToPath(new URL("../../../", import.meta.url));
test("세션·역할별 실제 두 모델 대안 생성 · 나란히 비교 · 한 대안 채택 · 다른 대안 원문 보존", async ({
  browser,
  request,
  baseURL,
}) => {
  test.skip(
    process.env.WA_AGENT_MODELS !== "1",
    "명시한 실제 로컬 모델을 사용합니다",
  );
  test.setTimeout(90000);
  const root = await mkdtemp(join(tmpdir(), "wa-agent-alternative-"));
  const page = await browser.newPage();
  try {
    const auth = await (
        await request.post("/api/register", {
          data: {
            name: "Alternative Owner",
            email: `alternatives-${randomUUID()}@example.test`,
            password: "Test-passphrase-2026!",
          },
        })
      ).json(),
      headers = { Authorization: `Bearer ${auth.token}` };
    const { project } = await (
        await request.post("/api/projects", {
          headers,
          data: { title: "세션과 역할 분담" },
        })
      ).json(),
      { canvas } = await (
        await request.post(`/api/projects/${project.id}/canvases`, {
          headers,
          data: { title: "여러 대안 비교" },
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
              id: "option",
              kind: "sticky",
              x: 60,
              y: 60,
              width: 280,
              height: 160,
              title: "Original option",
              text: "Preserve this text",
            },
          },
        ],
      },
    });
    const cli = async (args: string[]) => {
      const value = await execute(join(repository, "target/debug/wa"), args, {
        cwd: repository,
        env: {
          ...process.env,
          WA_SERVER: baseURL!,
          WA_TOKEN: auth.token,
          WA_CONFIG_HOME: root,
        },
        timeout: 60000,
        maxBuffer: 1024 * 1024,
      });
      const result = JSON.parse(value.stdout);
      expect(result.ok).toBe(true);
      return result.result;
    };
    for (const [id, port, model] of [
      ["coder", 8089, "qwen2.5-coder-0.5b-instruct-q4_k_m.gguf"],
      ["general", 8090, "qwen2.5-0.5b-instruct-q4_k_m.gguf"],
    ] as const) {
      const input = join(root, id + ".json");
      await writeFile(
        input,
        JSON.stringify({
          id,
          label: id,
          model,
          transport: "local-http",
          endpoint: `http://127.0.0.1:${port}/v1/chat/completions`,
          structuredJson: true,
          maxTokens: 1024,
          timeoutSeconds: 60,
        }),
      );
      await cli(["agent", "adapter-register", "--input", input]);
    }
    await page.goto(`${baseURL}/#canvas=${canvas.id}`);
    await page.evaluate(
      (value) =>
        localStorage.setItem("workanything.auth.v1", JSON.stringify(value)),
      auth,
    );
    await page.reload();
    await expect(page.getByRole("status")).toContainText("서버에 저장됨");
    await page
      .getByRole("button", { name: "내 에이전트 작업", exact: true })
      .click();
    const panel = page.getByRole("dialog", {
      name: "내 에이전트 작업",
      exact: true,
    });
    await panel.getByLabel("연결된 모델").selectOption("coder");
    await panel.getByLabel("세션 이름", { exact: true }).fill("기획 대안 세션");
    await panel.getByLabel("작업 역할", { exact: true }).fill("초안 작성자");
    await panel
      .getByLabel("비교 대안의 역할", { exact: true })
      .fill("독립 검토자");
    await panel
      .getByRole("group", { name: "모델에 보낼 문맥" })
      .getByLabel("Original option")
      .check();
    await panel
      .getByLabel("요청 내용")
      .fill(
        "Set the title of option to Reviewed alternative. Make exactly one title edit, leave body unchanged.",
      );
    await panel
      .getByRole("combobox", { name: "대안 비교", exact: true })
      .selectOption("general");
    await panel.getByRole("button", { name: "두 모델에 각각 요청" }).click();
    await expect(panel.getByRole("status")).toContainText("개인 작업을 저장");
    const jobs = (await cli(["agent", "list", "--canvas", canvas.id])).runs;
    expect(jobs).toHaveLength(2);
    expect(jobs[0].alternativeGroup).toBe(jobs[1].alternativeGroup);
    expect(jobs[0].sessionId).toBe(jobs[1].sessionId);
    expect(jobs.map((j: { taskRole: string }) => j.taskRole).sort()).toEqual(
      ["독립 검토자", "초안 작성자"].sort(),
    );
    expect(
      jobs.every(
        (j: { sessionName: string }) => j.sessionName === "기획 대안 세션",
      ),
    ).toBe(true);
    await Promise.all(
      jobs.map((job: { adapter: { id: string }; id: string }) =>
        cli([
          "agent",
          "worker",
          "--adapter",
          job.adapter.id,
          "--run",
          job.id,
          "--once",
        ]),
      ),
    );
    await expect
      .poll(async () =>
        (await cli(["agent", "list", "--canvas", canvas.id])).runs.every(
          (j: { status: string }) => j.status === "review",
        ),
      )
      .toBe(true);
    await panel.getByRole("button", { name: "에이전트 작업 새로고침" }).click();
    await expect(
      panel.getByLabel("에이전트 대안 비교").locator("article"),
    ).toHaveCount(2);
    await expect(panel.getByLabel("에이전트 대안 비교")).toContainText(
      "초안 작성자",
    );
    await expect(panel.getByLabel("에이전트 대안 비교")).toContainText(
      "독립 검토자",
    );
    await panel
      .getByLabel("에이전트 대안 비교")
      .locator("article")
      .first()
      .getByRole("button")
      .click();
    await panel
      .getByRole("group", { name: "적용할 오브젝트 그룹" })
      .getByLabel("Original option")
      .check();
    await panel.getByRole("button", { name: "선택한 변경 diff 검토" }).click();
    await panel
      .getByLabel("선택한 1개 오브젝트의 diff를 확인했습니다.")
      .check();
    await panel.getByRole("button", { name: "검토한 부분 적용" }).click();
    await expect
      .poll(async () =>
        (await cli(["agent", "list", "--canvas", canvas.id])).runs
          .map((j: { status: string }) => j.status)
          .sort(),
      )
      .toEqual(["applied", "review"]);
    await panel.getByRole("button", { name: "에이전트 작업 새로고침" }).click();
    await expect(panel.getByLabel("에이전트 대안 비교")).toContainText(
      "오래된 대안",
    );
    for (const button of await panel
      .getByLabel("에이전트 대안 비교")
      .getByRole("button")
      .all())
      await expect(button).toBeDisabled();
    await panel.getByLabel("에이전트 대안 비교").scrollIntoViewIfNeeded();
    await panel.screenshot({
      path: artifactPath("agent-alternatives-desktop.png"),
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await panel.getByLabel("에이전트 대안 비교").scrollIntoViewIfNeeded();
    await panel.screenshot({
      path: artifactPath("agent-alternatives-mobile.png"),
    });
    expect(
      await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 2),
    ).toBe(true);
    await writeFile(
      artifactPath("agent-alternatives-summary.json"),
      JSON.stringify(
        {
          actualModels: jobs.map(
            (j: { adapter: { model: string } }) => j.adapter.model,
          ),
          sameSession: true,
          distinctRoles: true,
          twoAlternativesGenerated: true,
          sideBySideComparison: true,
          oneApplied: true,
          otherPreservedStale: true,
          noImplicitMerge: true,
        },
        null,
        2,
      ),
    );
  } finally {
    await page.close();
    await rm(root, { recursive: true, force: true });
  }
});
