import { test, expect } from "@playwright/test";
import { mkdtemp, writeFile, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { artifactPath } from "./artifacts";
const execute = promisify(execFile),
  repository = fileURLToPath(new URL("../../../", import.meta.url));
test("확장 어댑터·skill 실제 설치와 로컬 추론 · 실행 opt-in · 해시/비활성화 · 프로세스 중지/시간 제한", async ({
  request,
  baseURL,
  browser,
}) => {
  test.skip(
    process.env.WA_AGENT_MODELS !== "1",
    "실제 로컬 모델을 명시적으로 실행하는 검증입니다.",
  );
  test.setTimeout(120000);
  const root = await mkdtemp(join(tmpdir(), "wa-agent-plugin-"));
  let page: Awaited<ReturnType<typeof browser.newPage>> | undefined;
  try {
    const auth = await (
        await request.post("/api/register", {
          data: {
            name: "Adapter Owner",
            email: `adapter-${randomUUID()}@example.test`,
            password: "Test-passphrase-2026!",
          },
        })
      ).json(),
      headers = { Authorization: `Bearer ${auth.token}` };
    const { project } = await (
        await request.post("/api/projects", {
          headers,
          data: { title: "어댑터 확장" },
        })
      ).json(),
      { canvas } = await (
        await request.post(`/api/projects/${project.id}/canvases`, {
          headers,
          data: { title: "사용자 모델 bridge" },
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
              id: "target",
              kind: "sticky",
              x: 80,
              y: 80,
              width: 240,
              height: 160,
              title: "Before",
              text: "Do not alter",
            },
          },
        ],
      },
    });
    const env = {
      ...process.env,
      WA_SERVER: baseURL!,
      WA_TOKEN: auth.token,
      WA_CONFIG_HOME: root,
      WORKANYTHING_AGENT_ENDPOINT: "http://127.0.0.1:8089/v1/chat/completions",
      WORKANYTHING_AGENT_MODEL: "qwen2.5-coder-0.5b-instruct-q4_k_m.gguf",
    };
    const cli = async (args: string[], expectedError?: string) => {
      let stdout: string;
      try {
        stdout = (
          await execute(join(repository, "target/debug/wa"), args, {
            cwd: repository,
            env,
            timeout: 60000,
            maxBuffer: 2 * 1024 * 1024,
          })
        ).stdout;
      } catch (error) {
        stdout = String((error as { stdout?: string }).stdout ?? "");
        if (!expectedError) {
          let code = "UNKNOWN";
          try {
            code = JSON.parse(stdout).error?.code ?? code;
          } catch {}
          throw Error(`CLI 실패 코드: ${code}`);
        }
      }
      const data = JSON.parse(stdout);
      expect(stdout.includes(auth.token)).toBe(false);
      if (expectedError) {
        expect(data.ok).toBe(false);
        expect(data.error.code).toBe(expectedError);
        return data.error;
      }
      expect(data.ok).toBe(true);
      return data.result;
    };
    const manifest = JSON.parse(
      await readFile(
        join(repository, "examples/agents/bridge.plugin.json"),
        "utf8",
      ),
    );
    manifest.id = `org.workanything.agent-${randomUUID()}`;
    const packagePath = join(root, "package.json");
    await writeFile(packagePath, JSON.stringify(manifest));
    expect(
      manifest.assets.find(
        (a: { path: string }) => a.path === "stdio-bridge.mjs",
      ).text,
    ).toBe(
      await readFile(
        join(repository, "examples/agents/stdio-bridge.mjs"),
        "utf8",
      ),
    );
    await cli(["plugin", "install", "--input", packagePath]);
    const profilePath = join(root, "profile.json");
    await writeFile(
      profilePath,
      JSON.stringify({
        id: "package-agent",
        label: "설치한 개인 어댑터",
        model: "Qwen2.5-Coder local via stdio",
        transport: "stdio",
        command: process.execPath,
        args: ["{extensionEntry}"],
        timeoutSeconds: 30,
        maxTokens: 2048,
      }),
    );
    const install = [
      "agent",
      "adapter-from-plugin",
      "--package",
      manifest.id,
      "--version",
      "1.0.0",
      "--template",
      "node-bridge",
      "--input",
      profilePath,
    ];
    await cli(install, "INVALID_INPUT");
    const registered = await cli([...install, "--allow-process"]);
    expect(registered.adapter.source.packageVersion).toBe("1.0.0");
    expect(JSON.stringify(registered).includes(process.execPath)).toBe(false);
    expect(JSON.stringify(registered).includes("127.0.0.1:8089")).toBe(false);
    const skill = await cli([
      "agent",
      "skill-from-plugin",
      "--package",
      manifest.id,
      "--version",
      "1.0.0",
      "--template",
      "review",
      "--project",
      project.id,
    ]);
    expect(skill.skill.digest).toMatch(/^[a-f0-9]{64}$/);
    const create = async (adapterId: string, prompt: string) => {
      const id = randomUUID(),
        input = join(root, id + ".json");
      await writeFile(
        input,
        JSON.stringify({
          id,
          canvasId: canvas.id,
          adapterId,
          prompt,
          ids: ["target"],
          skillId: skill.skill.id,
        }),
      );
      await cli(["agent", "create", "--input", input]);
      return id;
    };
    const job = await create(
      "package-agent",
      "Set the title of target to Installed adapter works. Return one edit with field title.",
    );
    await cli([
      "agent",
      "worker",
      "--adapter",
      "package-agent",
      "--run",
      job,
      "--once",
    ]);
    const result = await cli(["agent", "show", job]);
    expect(result.status).toBe("review");
    expect(result.proposal.operations[0].changes.title).toBe(
      "Installed adapter works",
    );
    expect(result.context.skill.digest).toBe(skill.skill.digest);
    const config = JSON.parse(
        await readFile(join(root, "config.json"), "utf8"),
      ),
      entry = Object.values(config.adapters)[0] as {
        extensionEntry: string;
        extensionHash: string;
      };
    expect((await stat(entry.extensionEntry)).mode & 0o777).toBe(0o600);
    await writeFile(
      entry.extensionEntry,
      'process.stdout.write("should never execute")',
    );
    const tampered = await create("package-agent", "Update target title");
    await cli([
      "agent",
      "worker",
      "--adapter",
      "package-agent",
      "--run",
      tampered,
      "--once",
    ]);
    expect((await cli(["agent", "show", tampered])).proposal.errorCode).toBe(
      "LOCAL_PERMISSION",
    );
    await cli(["plugin", "disable", manifest.id, "--version", "1.0.0"]);
    const disabledId = randomUUID(),
      disabledInput = join(root, "disabled.json");
    await writeFile(
      disabledInput,
      JSON.stringify({
        id: disabledId,
        canvasId: canvas.id,
        adapterId: "package-agent",
        prompt: "Must not call model",
        ids: ["target"],
      }),
    );
    await cli(
      ["agent", "create", "--input", disabledInput],
      "ADAPTER_DISABLED",
    );
    // A local execution profile is a trusted-host opt-in, never a browser sandbox claim.
    const pids = join(root, "pids.json"),
      script = `const {spawn}=require('node:child_process');const fs=require('node:fs');const child=spawn(process.execPath,['-e','setTimeout(()=>{},60000)'],{stdio:'ignore'});fs.writeFileSync(${JSON.stringify(pids)},JSON.stringify([process.pid,child.pid]));setTimeout(()=>{},60000)`;
    const processProfile = join(root, "process.json");
    await writeFile(
      processProfile,
      JSON.stringify({
        id: "process-boundary",
        label: "전용 취소 fixture",
        model: "no model - process boundary only",
        transport: "stdio",
        command: process.execPath,
        args: ["-e", script],
        timeoutSeconds: 15,
        maxTokens: 100,
      }),
    );
    await cli([
      "agent",
      "adapter-register",
      "--input",
      processProfile,
      "--allow-process",
    ]);
    const stop = await create("process-boundary", "Cancellation fixture");
    const worker = cli([
      "agent",
      "worker",
      "--adapter",
      "process-boundary",
      "--run",
      stop,
      "--once",
    ]);
    await expect
      .poll(async () =>
        readFile(pids, "utf8")
          .then(Boolean)
          .catch(() => false),
      )
      .toBe(true);
    const ids = JSON.parse(await readFile(pids, "utf8")) as number[];
    await cli(["agent", "stop", stop]);
    await worker;
    const alive = (pid: number) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    await expect.poll(() => ids.some(alive)).toBe(false);
    // A pinned timeout must not reset every heartbeat tick.
    const timeoutProfile = join(root, "timeout.json");
    await writeFile(
      timeoutProfile,
      JSON.stringify({
        id: "timeout-boundary",
        label: "전용 시간 fixture",
        model: "no model - timeout boundary only",
        transport: "stdio",
        command: process.execPath,
        args: ["-e", "setTimeout(()=>{},60000)"],
        timeoutSeconds: 1,
        maxTokens: 100,
      }),
    );
    await cli([
      "agent",
      "adapter-register",
      "--input",
      timeoutProfile,
      "--allow-process",
    ]);
    const timeout = await create("timeout-boundary", "Timeout fixture"),
      start = Date.now();
    await cli([
      "agent",
      "worker",
      "--adapter",
      "timeout-boundary",
      "--run",
      timeout,
      "--once",
    ]);
    expect(Date.now() - start).toBeLessThan(6000);
    expect((await cli(["agent", "show", timeout])).proposal.errorCode).toBe(
      "MODEL_TIMEOUT",
    );
    page = await browser.newPage();
    await page.goto(`${baseURL}/#canvas=${canvas.id}`);
    await page.evaluate(
      (a) => localStorage.setItem("workanything.auth.v1", JSON.stringify(a)),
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
    await expect(panel.locator(".agent-job")).toHaveCount(4);
    await panel
      .getByRole("heading", { name: "내 작업", exact: true })
      .scrollIntoViewIfNeeded();
    await panel.screenshot({ path: artifactPath("agent-job-layout.png") });
    expect(
      await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 2),
    ).toBe(true);
    for (const card of await panel.locator(".agent-job").all())
      expect(
        await card.evaluate((el) => el.scrollWidth <= el.clientWidth + 2),
      ).toBe(true);
    await writeFile(
      artifactPath("agent-extension-summary.json"),
      JSON.stringify(
        {
          actualInstalledPackage: manifest.id,
          packageVersion: "1.0.0",
          explicitProcessPermission: true,
          actualModelViaInstalledAsset: true,
          skillDigest: skill.skill.digest,
          sourceAssetHashVerified: true,
          tamperedAssetBlocked: true,
          disabledAdapterBlocked: true,
          parentAndChildKilled: true,
          timeoutDoesNotReset: true,
          modelCredentialsAbsentFromMetadata: true,
        },
        null,
        2,
      ),
    );
  } finally {
    await page?.close();
    await rm(root, { recursive: true, force: true });
  }
});
