import { test, expect, type Page } from "@playwright/test";
import { mkdtemp, writeFile, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { artifactPath } from "./artifacts";
const execute = promisify(execFile),
  repository = fileURLToPath(new URL("../../../", import.meta.url));
type Auth = {
  token: string;
  user: { id: string; name: string; email: string };
};
test("개인 로컬 모델 두 개 · 실제 문맥 생성 · GUI diff 부분 적용 · 두 앱 수렴 · 코드 생성과 장애/중지", async ({
  browser,
  request,
  baseURL,
}) => {
  test.skip(
    process.env.WA_AGENT_MODELS !== "1",
    "명시적인 실제 로컬 모델 검증 task에서만 실행합니다.",
  );
  test.setTimeout(180000);
  const root = await mkdtemp(join(tmpdir(), "wa-agent-e2e-")),
    stamp = randomUUID().slice(0, 8),
    contexts = await Promise.all([browser.newContext(), browser.newContext()]),
    pages = await Promise.all(contexts.map((c) => c.newPage())),
    failures: string[] = [],
    requests: string[] = [];
  for (const page of pages) {
    page.on("pageerror", (e) => failures.push(e.message));
    page.on("request", (r) => {
      if (
        new URL(r.url()).origin !== new URL(baseURL!).origin &&
        !r.url().startsWith("blob:") &&
        !r.url().startsWith("data:")
      )
        requests.push(new URL(r.url()).origin);
    });
  }
  let slowServer: ReturnType<typeof createServer> | undefined;
  try {
    const register = async (name: string): Promise<Auth> =>
      (
        await request.post("/api/register", {
          data: {
            name,
            email: `agent-${name}-${stamp}@example.test`,
            password: "Test-passphrase-2026!",
          },
        })
      ).json();
    const alice = await register("Alice"),
      bob = await register("Bob"),
      viewer = await register("Viewer"),
      headers = { Authorization: `Bearer ${alice.token}` };
    const { project } = await (
      await request.post("/api/projects", {
        headers,
        data: { title: "개인 모델과 팀 캔버스" },
      })
    ).json();
    for (const [auth, role] of [
      [bob, "editor"],
      [viewer, "viewer"],
    ] as const)
      expect(
        (
          await request.post(`/api/projects/${project.id}/members`, {
            headers,
            data: { email: auth.user.email, role },
          })
        ).ok(),
      ).toBe(true);
    const { canvas } = await (
      await request.post(`/api/projects/${project.id}/canvases`, {
        headers,
        data: { title: "검토 후 함께 적용" },
      })
    ).json();
    const objects = [
      {
        id: "one",
        kind: "sticky",
        x: 80,
        y: 80,
        width: 240,
        height: 170,
        title: "One",
        text: "원래 본문 유지",
      },
      {
        id: "two",
        kind: "sticky",
        x: 370,
        y: 80,
        width: 240,
        height: 170,
        title: "Two",
        text: "두 번째 본문 유지",
      },
      {
        id: "peer",
        kind: "sticky",
        x: 660,
        y: 80,
        width: 240,
        height: 170,
        title: "Peer",
        text: "팀원 본문 유지",
      },
      {
        id: "code",
        kind: "code",
        x: 80,
        y: 330,
        width: 550,
        height: 260,
        title: "Generated code",
        text: "// Generate here",
        data: { language: "javascript" },
      },
    ];
    expect(
      (
        await request.post(`/api/canvases/${canvas.id}/commands`, {
          headers,
          data: {
            protocolVersion: 1,
            schemaVersion: 1,
            idempotencyKey: randomUUID(),
            expectedRevision: null,
            operations: objects.map((object) => ({ type: "create", object })),
          },
        })
      ).ok(),
    ).toBe(true);
    const state = async () =>
      (await request.get(`/api/canvases/${canvas.id}`, { headers })).json();
    const cli = async (
      auth: Auth,
      args: string[],
      extra: NodeJS.ProcessEnv = {},
    ) => {
      const result = await execute(join(repository, "target/debug/wa"), args, {
        cwd: repository,
        env: {
          ...process.env,
          WA_SERVER: baseURL!,
          WA_TOKEN: auth.token,
          WA_CONFIG_HOME: join(root, auth.user.id),
          ...extra,
        },
        timeout: 140000,
        maxBuffer: 2 * 1024 * 1024,
      });
      const data = JSON.parse(result.stdout);
      expect(data.ok).toBe(true);
      expect(result.stdout.includes(auth.token)).toBe(false);
      return data.result;
    };
    const profile = async (
      auth: Auth,
      id: string,
      endpoint: string,
      other: Record<string, unknown> = {},
    ) => {
      const path = join(root, id + ".json");
      await writeFile(
        path,
        JSON.stringify({
          id,
          label: id,
          model:
            id === "general"
              ? "qwen2.5-0.5b-instruct-q4_k_m.gguf"
              : "qwen2.5-coder-0.5b-instruct-q4_k_m.gguf",
          transport: "local-http",
          endpoint,
          structuredJson: true,
          timeoutSeconds: 120,
          maxTokens: 2048,
          inputRate: 0,
          outputRate: 0,
          ...other,
        }),
      );
      return cli(auth, ["agent", "adapter-register", "--input", path]);
    };
    await profile(alice, "coder", "http://127.0.0.1:8089/v1/chat/completions");
    await profile(bob, "general", "http://127.0.0.1:8090/v1/chat/completions");
    const login = async (page: Page, auth: Auth) => {
      await page.goto(`${baseURL}/#canvas=${canvas.id}`);
      await page.evaluate(
        (a) => localStorage.setItem("workanything.auth.v1", JSON.stringify(a)),
        auth,
      );
      await page.reload();
      await expect(page.getByRole("status")).toContainText("서버에 저장됨");
    };
    await Promise.all([login(pages[0], alice), login(pages[1], bob)]);
    const title = (page: Page, id: string) =>
      page.locator(`[data-object-id="${id}"]`);
    const open = async (page: Page) => {
      await page
        .getByRole("button", { name: "내 에이전트 작업", exact: true })
        .click();
      return page.getByRole("dialog", {
        name: "내 에이전트 작업",
        exact: true,
      });
    };
    const dialog = await open(pages[0]);
    await expect(dialog.getByLabel("연결된 모델")).toContainText("coder");
    const context = dialog.getByRole("group", { name: "모델에 보낼 문맥" });
    await context.getByLabel("One", { exact: false }).check();
    await context.getByLabel("Two", { exact: false }).check();
    const prompt =
      "Set the title of object one to Ready for review. Set the title of object two to Team approved. Return exactly two edits with field title. Do not change text or other fields.";
    await dialog.getByLabel("요청 내용").fill(prompt);
    await dialog.getByRole("button", { name: "이 모델로 변경안 요청" }).click();
    await expect(dialog.getByRole("status")).toContainText("개인 작업을 저장");
    const first = (await cli(alice, ["agent", "list", "--canvas", canvas.id]))
      .runs[0];
    const create = async (
      auth: Auth,
      adapterId: string,
      prompt: string,
      ids: string[],
      extra: Record<string, unknown> = {},
    ) => {
      const id = randomUUID(),
        path = join(root, id + ".json");
      await writeFile(
        path,
        JSON.stringify({
          id,
          canvasId: canvas.id,
          adapterId,
          prompt,
          ids,
          ...extra,
        }),
      );
      await cli(auth, ["agent", "create", "--input", path]);
      return id;
    };
    const bobJob = await create(
      bob,
      "general",
      "Set the title of object peer to From second local model. Return one edit, field title only.",
      ["peer"],
    );
    const generated = await Promise.all([
      cli(alice, [
        "agent",
        "worker",
        "--adapter",
        "coder",
        "--run",
        first.id,
        "--once",
      ]),
      cli(bob, [
        "agent",
        "worker",
        "--adapter",
        "general",
        "--run",
        bobJob,
        "--once",
      ]),
    ]);
    for (const g of generated) expect(g.runs[0].status).toBe("review");
    await expect
      .poll(async () => (await cli(alice, ["agent", "show", first.id])).status)
      .toBe("review");
    await dialog
      .locator(".agent-job")
      .filter({ hasText: prompt.slice(0, 50) })
      .click();
    const group = dialog.getByRole("group", { name: "적용할 오브젝트 그룹" });
    await group.getByLabel("One", { exact: false }).check();
    await dialog.getByRole("button", { name: "선택한 변경 diff 검토" }).click();
    await expect(
      dialog.getByRole("heading", { name: "적용 전 변경 확인" }),
    ).toBeVisible();
    await expect(dialog.locator(".agent-change")).toHaveCount(1);
    await expect(dialog.locator(".agent-change")).toContainText(
      "Ready for review",
    );
    await dialog.screenshot({ path: artifactPath("agent-diff-desktop.png") });
    await dialog
      .getByLabel("선택한 1개 오브젝트의 diff를 확인했습니다.")
      .check();
    await dialog.getByRole("button", { name: "검토한 부분 적용" }).click();
    await expect
      .poll(
        async () =>
          (await state()).objects.find((o: { id: string }) => o.id === "one")
            .title,
      )
      .toBe("Ready for review");
    expect(
      (await state()).objects.find((o: { id: string }) => o.id === "two").title,
    ).toBe("Two");
    await group.getByLabel("Two", { exact: false }).check();
    await dialog.getByRole("button", { name: "선택한 변경 diff 검토" }).click();
    await dialog
      .getByLabel("선택한 1개 오브젝트의 diff를 확인했습니다.")
      .check();
    await dialog.getByRole("button", { name: "검토한 부분 적용" }).click();
    await expect
      .poll(async () => (await cli(alice, ["agent", "show", first.id])).status)
      .toBe("applied");
    await dialog.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(title(pages[0], "one")).toHaveAttribute(
      "aria-label",
      "Ready for review",
    );
    await expect(title(pages[1], "two")).toHaveAttribute(
      "aria-label",
      "Team approved",
    );
    await pages[0]
      .getByRole("button", { name: "실행 취소", exact: true })
      .click();
    await expect(title(pages[0], "two")).toHaveAttribute("aria-label", "Two");
    await expect(title(pages[1], "two")).toHaveAttribute("aria-label", "Two");
    await expect(title(pages[1], "one")).toHaveAttribute(
      "aria-label",
      "Ready for review",
    );
    // Bob's independently generated older result remains private and is not implicitly rebased.
    const old = await request.post(`/api/agents/runs/${bobJob}/preview`, {
      headers: { Authorization: `Bearer ${bob.token}` },
      data: { groups: ["peer"] },
    });
    expect(old.status()).toBe(409);
    expect((await old.json()).code).toBe("REVISION_CONFLICT");
    const fresh = await create(
      bob,
      "general",
      "Set the title of object peer to From second local model. Return one edit, field title only.",
      ["peer"],
    );
    await cli(bob, [
      "agent",
      "worker",
      "--adapter",
      "general",
      "--run",
      fresh,
      "--once",
    ]);
    const plan = await cli(bob, [
        "agent",
        "preview",
        fresh,
        "--groups",
        "peer",
      ]),
      applyFile = join(root, "apply.json");
    await writeFile(
      applyFile,
      JSON.stringify({
        groups: plan.groups,
        expectedRevision: plan.revision,
        previewHash: plan.previewHash,
        idempotencyKey: randomUUID(),
        confirm: true,
      }),
    );
    await cli(bob, ["agent", "apply", fresh, "--input", applyFile]);
    await expect(title(pages[0], "peer")).toHaveAttribute(
      "aria-label",
      "From second local model",
    );
    await expect(title(pages[1], "peer")).toHaveAttribute(
      "aria-label",
      "From second local model",
    );
    // Real local code generation, actual Node syntax validation, and code→design proposal.
    const code = await create(
      alice,
      "coder",
      "Write a complete JavaScript function sum(a,b) that returns a+b. Put source code only in the text of object code. Use one edit with field text, no markdown fences.",
      ["one", "code"],
      {
        mode: "designToCode",
        files: [
          {
            name: "requirements.txt",
            text: "The sum function must accept two numbers and return their sum.",
          },
        ],
      },
    );
    const codeResult = await cli(alice, [
      "agent",
      "worker",
      "--adapter",
      "coder",
      "--run",
      code,
      "--once",
    ]);
    expect(codeResult.runs[0].status).toBe("review");
    const codeJob = await cli(alice, ["agent", "show", code]);
    expect(
      codeJob.proposal.events.some(
        (e: { stage: string; passed?: boolean }) =>
          e.stage === "javascriptSyntax" && e.passed,
      ),
    ).toBe(true);
    const codePlan = await cli(alice, [
      "agent",
      "preview",
      code,
      "--groups",
      "code",
    ]);
    await writeFile(
      applyFile,
      JSON.stringify({
        groups: codePlan.groups,
        expectedRevision: codePlan.revision,
        previewHash: codePlan.previewHash,
        idempotencyKey: randomUUID(),
        confirm: true,
      }),
    );
    await cli(alice, ["agent", "apply", code, "--input", applyFile]);
    const source = (await state()).objects.find(
      (o: { id: string }) => o.id === "code",
    ).text;
    expect(source).toMatch(/function\s+sum/);
    expect(source).toContain("return");
    const design = await create(
      alice,
      "coder",
      "Read the selected JavaScript function. Change the title of object one to Sum function design. Use one title edit and preserve code.",
      ["one", "code"],
      { mode: "codeToDesign" },
    );
    await cli(alice, [
      "agent",
      "worker",
      "--adapter",
      "coder",
      "--run",
      design,
      "--once",
    ]);
    expect(
      (await cli(alice, ["agent", "show", design])).proposal.operations[0]
        .changes.title,
    ).toBe("Sum function design");
    // Own profile failure never retries a different model. Manual editing remains available.
    await profile(
      alice,
      "unavailable",
      "http://127.0.0.1:9/v1/chat/completions",
      { timeoutSeconds: 3 },
    );
    const failed = await create(alice, "unavailable", "Update title", ["one"]);
    await cli(alice, [
      "agent",
      "worker",
      "--adapter",
      "unavailable",
      "--run",
      failed,
      "--once",
    ]);
    const failedJob = await cli(alice, ["agent", "show", failed]);
    expect(failedJob.status).toBe("failed");
    expect(failedJob.proposal.errorCode).toBe("MODEL_UNAVAILABLE");
    expect(failedJob.proposal.automaticFallback).toBe(false);
    let canceled = false,
      received = false;
    slowServer = createServer((req, res) => {
      received = true;
      req.resume();
      res.on("close", () => {
        canceled = true;
      });
    });
    await new Promise<void>((resolve) =>
      slowServer!.listen(0, "127.0.0.1", resolve),
    );
    const address = slowServer.address();
    if (!address || typeof address === "string") throw Error("fixture port");
    await profile(
      alice,
      "slow",
      `http://127.0.0.1:${address.port}/v1/chat/completions`,
      { timeoutSeconds: 20 },
    );
    const stopping = await create(alice, "slow", "Update title", ["one"]);
    const worker = cli(alice, [
      "agent",
      "worker",
      "--adapter",
      "slow",
      "--run",
      stopping,
      "--once",
    ]);
    await expect.poll(() => received).toBe(true);
    await cli(alice, ["agent", "stop", stopping]);
    await worker;
    await expect.poll(() => canceled).toBe(true);
    expect((await cli(alice, ["agent", "show", stopping])).status).toBe(
      "stopped",
    );
    const beforeManual = (await state()).objects.find(
      (o: { id: string }) => o.id === "two",
    ).title;
    await title(pages[0], "two").click({ position: { x: 1, y: 1 } });
    const titleInput = pages[0].getByLabel("오브젝트 이름", { exact: true });
    await titleInput.fill("Manual still works");
    await titleInput.blur();
    await expect(title(pages[1], "two")).toHaveAttribute(
      "aria-label",
      "Manual still works",
    );
    expect(beforeManual).toBe("Two");
    // A peer cannot read another user's job and a viewer cannot submit mutation jobs.
    expect(
      (
        await request.get(`/api/agents/runs/${first.id}`, {
          headers: { Authorization: `Bearer ${bob.token}` },
        })
      ).status(),
    ).toBe(404);
    expect(
      (
        await request.post("/api/agents/runs", {
          headers: { Authorization: `Bearer ${viewer.token}` },
          data: {
            id: randomUUID(),
            canvasId: canvas.id,
            adapterId: "coder",
            prompt: "edit",
          },
        })
      ).status(),
    ).toBe(403);
    expect(
      (await stat(join(root, alice.user.id, "config.json"))).mode & 0o777,
    ).toBe(0o600);
    const mobile = await open(pages[0]);
    await pages[0].setViewportSize({ width: 390, height: 844 });
    await mobile.screenshot({ path: artifactPath("agent-panel-mobile.png") });
    expect(
      await mobile.evaluate((el) => el.scrollWidth <= el.clientWidth + 2),
    ).toBe(true);
    expect(failures).toEqual([]);
    expect(requests).toEqual([]);
    await writeFile(
      artifactPath("agents-local-summary.json"),
      JSON.stringify(
        {
          realModels: [
            "Qwen2.5-Coder-0.5B-Instruct-Q4_K_M",
            "Qwen2.5-0.5B-Instruct-Q4_K_M",
          ],
          concurrentGeneration: true,
          guiPartialApply: true,
          ownUndo: true,
          twoAppsConverged: true,
          staleProposalRejected: true,
          codeGenerated: source,
          syntaxCheck: codeJob.proposal.events.find(
            (e: { stage: string }) => e.stage === "javascriptSyntax",
          ),
          modelUsage: [
            (await cli(alice, ["agent", "show", first.id])).proposal.usage,
            (await cli(bob, ["agent", "show", fresh])).proposal.usage,
          ],
          failureFallback: false,
          cancellationConnectionClosed: canceled,
          manualEditAfterFailure: true,
          credentialsScope0600: true,
          noExternalBrowserRequests: requests.length === 0,
        },
        null,
        2,
      ),
    );
  } finally {
    if (slowServer) {
      slowServer.closeAllConnections();
      slowServer.close();
    }
    await Promise.all(contexts.map((c) => c.close()));
    await rm(root, { recursive: true, force: true });
  }
});
