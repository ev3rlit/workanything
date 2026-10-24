import { test, expect } from "@playwright/test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import { artifactPath } from "./artifacts";
const execute = promisify(execFile),
  repository = fileURLToPath(new URL("../../../", import.meta.url));
test("실제 로컬 VLM에 명시한 이미지 원본 전달 → 색상 관찰 제안 → 두 앱 공동 문서 적용", async ({
  browser,
  request,
  baseURL,
}) => {
  test.skip(
    process.env.WA_AGENT_VISION !== "1",
    "선택적 실제 256M VLM·projector를 명시 실행한 경우만 검증",
  );
  test.setTimeout(90000);
  const root = await mkdtemp(join(tmpdir(), "wa-agent-vision-")),
    contexts = await Promise.all([browser.newContext(), browser.newContext()]),
    pages = await Promise.all(contexts.map((c) => c.newPage()));
  try {
    const register = async (name: string) =>
        (
          await request.post("/api/register", {
            data: {
              name,
              email: `vision-${randomUUID()}@example.test`,
              password: "Test-passphrase-2026!",
            },
          })
        ).json(),
      alice = await register("Vision Alice"),
      bob = await register("Vision Bob"),
      headers = { Authorization: `Bearer ${alice.token}` };
    const { project } = await (
      await request.post("/api/projects", {
        headers,
        data: { title: "이미지 문맥과 로컬 모델" },
      })
    ).json();
    await request.post(`/api/projects/${project.id}/members`, {
      headers,
      data: { email: bob.user.email, role: "editor" },
    });
    const { canvas } = await (
      await request.post(`/api/projects/${project.id}/canvases`, {
        headers,
        data: { title: "실제 이미지 원본 전달" },
      })
    ).json();
    await pages[0].goto(baseURL!);
    const data = await pages[0].evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 64;
      canvas.height = 64;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#ff0000";
      ctx.fillRect(0, 0, 64, 64);
      return canvas.toDataURL("image/png").split(",")[1];
    });
    const pixels = Buffer.from(data, "base64"),
      hash = createHash("sha256").update(pixels).digest("hex");
    const asset = await (
      await request.post(`/api/projects/${project.id}/assets`, {
        headers,
        multipart: {
          file: {
            name: "attachment.png",
            mimeType: "image/png",
            buffer: pixels,
          },
        },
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
              id: "note",
              kind: "markdown",
              x: 80,
              y: 80,
              width: 350,
              height: 240,
              title: "Vision note",
              color: "#ffffff",
              text: "Unchanged caption.",
              data: { referenceImage: asset.asset.url },
            },
          },
        ],
      },
    });
    const cli = async (args: string[]) => {
      const r = await execute(join(repository, "target/debug/wa"), args, {
        cwd: repository,
        env: {
          ...process.env,
          WA_SERVER: baseURL!,
          WA_TOKEN: alice.token,
          WA_CONFIG_HOME: root,
        },
        timeout: 120000,
        maxBuffer: 2 * 1024 * 1024,
      });
      const result = JSON.parse(r.stdout);
      expect(result.ok).toBe(true);
      return result.result;
    };
    const packagePath = join(root, "vision-package.json");
    const manifest = JSON.parse(
      await (
        await import("node:fs/promises")
      ).readFile(
        join(repository, "examples/agents/bridge.plugin.json"),
        "utf8",
      ),
    );
    manifest.id = `org.workanything.vision-${randomUUID()}`;
    await writeFile(packagePath, JSON.stringify(manifest));
    await cli(["plugin", "install", "--input", packagePath]);
    const profile = join(root, "vision.json");
    await writeFile(
      profile,
      JSON.stringify({
        id: "local-vision",
        label: "개인 이미지 설명 어댑터 · 256M",
        model: "SmolVLM-256M-Instruct-Q8_0.gguf",
        transport: "stdio",
        command: process.execPath,
        args: ["{extensionEntry}"],
        vision: true,
        timeoutSeconds: 60,
        maxTokens: 512,
      }),
    );
    await cli([
      "agent",
      "adapter-from-plugin",
      "--package",
      manifest.id,
      "--version",
      "1.0.0",
      "--template",
      "vision-caption",
      "--input",
      profile,
      "--allow-process",
    ]);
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
    await pages[0]
      .getByRole("button", { name: "내 에이전트 작업", exact: true })
      .click();
    const panel = pages[0].getByRole("dialog", {
      name: "내 에이전트 작업",
      exact: true,
    });
    await panel
      .getByRole("group", { name: "모델에 보낼 문맥" })
      .getByLabel("Vision note")
      .check();
    await panel
      .getByLabel("선택한 오브젝트의 첨부 이미지 원본도 전달", { exact: false })
      .check();
    await panel
      .getByLabel("요청 내용")
      .fill(
        "What is the dominant color of the attached image? Answer with a short English description.",
      );
    await panel.getByRole("button", { name: "이 모델로 변경안 요청" }).click();
    const first = (await cli(["agent", "list", "--canvas", canvas.id])).runs[0];
    await cli([
      "agent",
      "worker",
      "--adapter",
      "local-vision",
      "--run",
      first.id,
      "--once",
    ]);
    const job = await cli(["agent", "show", first.id]);
    expect(job.context.images).toHaveLength(1);
    expect(job.context.images[0].sha256).toBe(hash);
    expect(
      Buffer.from(job.context.images[0].base64, "base64").equals(pixels),
    ).toBe(true);
    expect(job.status, JSON.stringify(job.proposal?.events)).toBe("review");
    const text = job.proposal.operations
      .filter((op: { type: string }) => op.type === "textInsert")
      .map((op: { text: string }) => op.text)
      .join("");
    expect(text.toLowerCase()).toContain("red");
    await panel.locator(".agent-job").click();
    await panel
      .getByRole("group", { name: "적용할 오브젝트 그룹" })
      .getByLabel("Vision note")
      .check();
    await panel.getByRole("button", { name: "선택한 변경 diff 검토" }).click();
    await panel
      .getByLabel("선택한 1개 오브젝트의 diff를 확인했습니다.")
      .check();
    await panel.getByRole("button", { name: "검토한 부분 적용" }).click();
    await panel.getByRole("button", { name: "닫기", exact: true }).click();
    for (const page of pages)
      await expect(
        page.locator('[data-object-id="note"] .object-body'),
      ).toContainText(text);
    await pages[0].screenshot({
      path: artifactPath("agent-vision-applied.png"),
    });
    await writeFile(
      artifactPath("agent-vision-summary.json"),
      JSON.stringify(
        {
          model: "SmolVLM-256M-Instruct-Q8_0.gguf",
          projector: "mmproj-SmolVLM-256M-Instruct-Q8_0.gguf",
          actualInference: true,
          installedVisionAdapter: manifest.id,
          preservesModelCaptionVerbatim: true,
          explicitImageOptIn: true,
          imageHash: hash,
          bytes: pixels.length,
          fixture:
            "64x64 solid RGB(255,0,0), generated with native browser Canvas; filename and task contain no color answer",
          originalBytesDelivered: true,
          modelObservedCaption: text,
          usage: job.proposal.usage,
          twoAppsConverged: true,
          appDiffApproval: true,
          noRemoteAiService: true,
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
