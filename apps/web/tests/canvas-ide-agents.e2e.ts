import { test, expect, type Page } from "@playwright/test";
import { spawn, execFile, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import { createServer as tcpServer } from "node:net";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, constants } from "node:fs";
import { copyFile, mkdir, readFile, writeFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createServer, type ViteDevServer } from "vite";
import { artifactPath, TEST_RUN_DIR } from "./artifacts";

const execute = promisify(execFile),
  root = resolve("."),
  run = join(TEST_RUN_DIR, "ide-agents", String(process.pid)),
  binaries = join(run, "bin");
let server: ChildProcess,
  vite: ViteDevServer,
  apiOrigin: string,
  origin: string;
async function port() {
  const s = tcpServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const p = (s.address() as { port: number }).port;
  await new Promise<void>((r) => s.close(() => r()));
  return p;
}
async function digest(path: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}
test.beforeAll(async () => {
  await mkdir(binaries, { recursive: true, mode: 0o700 });
  for (const name of ["wa", "wa-server"])
    await copyFile(
      join(root, "target/debug", name),
      join(binaries, name),
      constants.COPYFILE_EXCL,
    );
  apiOrigin = `http://127.0.0.1:${await port()}`;
  server = spawn(
    join(binaries, "wa-server"),
    ["--bind", new URL(apiOrigin).host, "--data-dir", join(run, "data")],
    { cwd: root, stdio: "ignore" },
  );
  await expect
    .poll(async () =>
      fetch(apiOrigin + "/api/health")
        .then((r) => r.status)
        .catch(() => 0),
    )
    .toBe(200);
  vite = await createServer({
    root: join(root, "apps/web"),
    cacheDir: join(run, "vite"),
    server: {
      host: "127.0.0.1",
      port: await port(),
      hmr: false,
      proxy: { "/api": { target: apiOrigin, ws: true } },
    },
  });
  await vite.listen();
  origin = vite.resolvedUrls!.local[0].replace(/\/$/, "");
});
test.afterAll(async () => {
  await vite?.close();
  if (server?.exitCode === null) {
    server.kill("SIGTERM");
    await new Promise<void>((r) => server.once("exit", () => r()));
  }
});
async function api(
  path: string,
  token?: string,
  body?: unknown,
  method = body ? "POST" : "GET",
) {
  const response = await fetch(apiOrigin + "/api" + path, {
      method,
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    value = await response.json();
  if (!response.ok)
    throw Error(`${response.status}:${value.code}:${value.message}`);
  return value;
}
async function setup(name: string, unicode = true) {
  const owner = await api("/register", undefined, {
      name,
      email: `${name}-${randomUUID()}@example.test`,
      password: "Test-passphrase-2026!",
    }),
    peer = await api("/register", undefined, {
      name: "peer",
      email: `peer-${randomUUID()}@example.test`,
      password: "Test-passphrase-2026!",
    });
  const { project } = await api("/projects", owner.token, { title: name });
  await api(`/projects/${project.id}/members`, owner.token, {
    email: peer.user.email,
    role: "editor",
  });
  const { canvas } = await api(
    `/projects/${project.id}/canvases`,
    owner.token,
    { title: "IDE source scope" },
  );
  const make = (id: string, kind: string, data: unknown, text = "") => ({
    id,
    kind,
    title: kind === "ide-file" ? "src/price.js" : id,
    x: 40,
    y: 40,
    width: 600,
    height: 400,
    z: 0,
    color: "#ffffff",
    contentVersion: 1,
    text,
    data,
  });
  const objects = [
    make("ide-project", "ide-project", {
      ide: {
        namespace: "workanything.ide-project.v1",
        version: 1,
        source: "managed",
        entries: {},
        profiles: { static: { id: "static", kind: "web-static", version: 1 } },
      },
    }),
    make(
      "ide-source",
      "ide-file",
      {
        ideFile: {
          namespace: "workanything.ide-file.v1",
          projectId: "ide-project",
          path: "src/price.js",
          mediaType: "text/javascript",
          encoding: "utf-8",
        },
      },
      "const price = 9;\n" + (unicode ? "// 한글 😀\n" : ""),
    ),
    make("ide-view", "ide-view", {
      ideView: {
        namespace: "workanything.ide-view.v1",
        projectId: "ide-project",
        targetId: "ide-source",
        view: "code",
      },
    }),
  ];
  await api(`/canvases/${canvas.id}/commands`, owner.token, {
    protocolVersion: 1,
    schemaVersion: 1,
    idempotencyKey: randomUUID(),
    operations: objects.map((object) => ({ type: "create", object })),
  });
  const config = join(run, name);
  await mkdir(config, { recursive: true, mode: 0o700 });
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    WA_SERVER: apiOrigin,
    WA_TOKEN: owner.token,
    WA_CONFIG_HOME: config,
  };
  delete env.WA_DEVICE_DESCRIPTOR;
  const cli = async (
    args: string[],
    ok = true,
    extra: Record<string, string> = {},
  ) => {
    let stdout = "";
    try {
      stdout = (
        await execute(join(binaries, "wa"), args, {
          cwd: root,
          env: { ...env, ...extra },
          timeout: 120000,
          maxBuffer: 4 * 1024 * 1024,
        })
      ).stdout;
    } catch (failure) {
      stdout = String((failure as { stdout?: string }).stdout ?? "");
      if (ok) throw Error(`CLI failed ${JSON.parse(stdout).error?.code}`);
    }
    expect(stdout).not.toContain(owner.token);
    const value = JSON.parse(stdout);
    expect(value.ok).toBe(ok);
    return ok ? value.result : value.error;
  };
  const current = () => api(`/canvases/${canvas.id}`, owner.token),
    source = async () =>
      (await current()).objects.find((o: any) => o.id === "ide-source")
        .text as string;
  return { owner, peer, project, canvas, config, env, cli, current, source };
}
async function mount(
  page: Page,
  fixture: Awaited<ReturnType<typeof setup>>,
  owner: boolean,
) {
  page.setDefaultTimeout(20_000);
  await page.route("**/src/main.tsx*", (route) =>
    route.fulfill({ contentType: "text/javascript", body: "" }),
  );
  await page.goto(origin);
  await page.evaluate(
    async ({ auth, canvas, project, owner }) => {
      const load = (path: string) => import(path),
        [libs, docs, panel, agent] = await Promise.all([
          load("/tests/ide-test-libs.ts"),
          load("/src/document.ts"),
          load("/src/CanvasIdePanel.tsx"),
          load("/src/AgentPanel.tsx"),
        ]);
      await load("/src/style.css");
      const session = new docs.DocumentSession(canvas, {
          ...auth,
          scope: "team",
          serverUrl: location.origin,
        }),
        root = libs.ReactDom.createRoot(document.getElementById("root"));
      (window as any).ideAgentTest = { session, root };
      function Harness() {
        const state = libs.React.useSyncExternalStore(
            session.subscribe,
            session.snapshot,
          ),
          [open, setOpen] = libs.React.useState(owner);
        const object = state.objects.find((o: any) => o.id === "ide-view");
        return libs.React.createElement(
          "main",
          { style: { height: "100vh", padding: 20 } },
          object
            ? libs.React.createElement(panel.CanvasIdeContent, {
                object,
                session,
              })
            : null,
          open
            ? libs.React.createElement(agent.default, {
                session,
                selected: ["ide-view"],
                projectId: project,
                onClose: () => setOpen(false),
              })
            : null,
        );
      }
      root.render(libs.React.createElement(Harness));
    },
    {
      auth: owner ? fixture.owner : fixture.peer,
      canvas: fixture.canvas.id,
      project: fixture.project.id,
      owner,
    },
  );
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as any).ideAgentTest.session.snapshot().connection,
      ),
    )
    .toBe("online");
}

test("IDE CLI 원문·UTF16검색·immutable 편집제안·정본적용/재시도·stale와읽기의존성 경계", async ({
  browser,
}) => {
  test.setTimeout(120000);
  const f = await setup("source-contract"),
    contexts = await Promise.all([browser.newContext(), browser.newContext()]);
  try {
    const dummy = join(f.config, "scope-only-profile.json");
    await writeFile(
      dummy,
      JSON.stringify({
        id: "scope-only",
        label: "문맥 UI 검사 · 호출하지 않음",
        model: "uninvoked-fixture",
        transport: "local-http",
        endpoint: "http://127.0.0.1:9/v1/chat/completions",
      }),
    );
    await f.cli(["agent", "adapter-register", "--input", dummy]);
    const pages = await Promise.all(contexts.map((c) => c.newPage()));
    await mount(pages[0], f, true);
    await mount(pages[1], f, false);
    const scope = await f.cli([
      "context",
      "--canvas",
      f.canvas.id,
      "--ids",
      "ide-view",
    ]);
    expect(scope.editableIds).toEqual(["ide-view"]);
    expect(scope.objects.some((o: any) => o.id === "ide-source")).toBe(true);
    const dialog = pages[0].getByRole("dialog", { name: "내 에이전트 작업" });
    await dialog.getByLabel("src/price.js 변경 제안 허용").check();
    const selectedScope = await api("/agents/context", f.owner.token, {
      canvasId: f.canvas.id,
      ids: ["ide-view", "ide-source"],
    });
    expect(selectedScope.editableIds).toContain("ide-source");
    const info = await f.cli([
        "ide",
        "read",
        "--canvas",
        f.canvas.id,
        "--file",
        "ide-source",
      ]),
      hits = await f.cli([
        "ide",
        "search",
        "--canvas",
        f.canvas.id,
        "--project",
        "ide-project",
        "--query",
        "😀",
      ]);
    expect(hits.data.hits[0].offsetUtf16).toBe(info.data.text.indexOf("😀"));
    expect(hits.data.hits[0].column).toBe(7);
    const input = join(f.config, "source.js"),
      output = join(f.config, "command.json"),
      next = info.data.text.replace("9", "11");
    await writeFile(input, next);
    const plan = await f.cli([
      "ide",
      "plan-edit",
      "--canvas",
      f.canvas.id,
      "--file",
      "ide-source",
      "--input",
      input,
      "--expected-revision",
      info.revision,
      "--expected-sha256",
      info.data.sha256,
      "--output",
      output,
    ]);
    expect(plan.data.applied).toBe(false);
    expect(await f.source()).toBe(info.data.text);
    expect((await stat(output)).mode & 0o777).toBe(0o600);
    const applied = await f.cli([
        "apply",
        "--canvas",
        f.canvas.id,
        "--input",
        output,
      ]),
      retry = await f.cli([
        "apply",
        "--canvas",
        f.canvas.id,
        "--input",
        output,
      ]);
    expect(retry.revision).toBe(applied.revision);
    await expect(pages[1].getByLabel("src/price.js 파일 원문")).toContainText(
      "11",
    );
    const read = await f.cli([
        "ide",
        "read",
        "--canvas",
        f.canvas.id,
        "--file",
        "ide-source",
      ]),
      stale = join(f.config, "stale.json");
    await writeFile(input, read.data.text.replace("11", "12"));
    await f.cli([
      "ide",
      "plan-edit",
      "--canvas",
      f.canvas.id,
      "--file",
      "ide-source",
      "--input",
      input,
      "--expected-revision",
      read.revision,
      "--expected-sha256",
      read.data.sha256,
      "--output",
      stale,
    ]);
    await pages[1]
      .getByLabel("src/price.js 파일 원문")
      .fill(read.data.text + "// peer keeps this\n");
    await expect.poll(f.source).toContain("peer keeps");
    const rejected = await f.cli(
      ["apply", "--canvas", f.canvas.id, "--input", stale],
      false,
    );
    expect(rejected.code).toBe("REVISION_CONFLICT");
    expect(await f.source()).toContain("peer keeps");
    const profile = join(f.config, "external.json");
    await writeFile(
      profile,
      JSON.stringify({
        id: "scope-fixture",
        label: "External source scope",
        model: "fixture-no-inference",
        transport: "external",
      }),
    );
    await f.cli(["agent", "adapter-register", "--input", profile]);
    const proposal = join(f.config, "out-of-scope.json"),
      current = await f.current();
    await writeFile(
      proposal,
      JSON.stringify({
        request: {
          id: randomUUID(),
          canvasId: f.canvas.id,
          adapterId: "scope-fixture",
          prompt: "boundary fixture",
          ids: ["ide-view"],
        },
        expectedRevision: current.revision,
        proposal: {
          summary: "readonly must not change",
          operations: [
            { type: "textInsert", id: "ide-source", index: 0, text: "wrong" },
          ],
        },
      }),
    );
    const denied = await f.cli(
      ["agent", "propose", "--input", proposal],
      false,
    );
    expect(denied.message).toContain("읽기 의존성");
    expect(await f.source()).not.toContain("wrong");
    await pages[0].screenshot({
      path: artifactPath("ide-agent-explicit-file-scope.png"),
      fullPage: true,
    });
    await writeFile(
      artifactPath("ide-cli-source-result.json"),
      JSON.stringify(
        {
          scope: scope.editableIds,
          selected: selectedScope.editableIds,
          utf16Search: hits.data.hits[0],
          immutableProposal: true,
          appliedAndIdempotentRetry: true,
          staleRejected: rejected.code,
          readonlyRejected: denied.code,
          serverHash: await digest(join(binaries, "wa-server")),
          cliHash: await digest(join(binaries, "wa")),
          browser: browser.version(),
          apiOrigin,
          origin,
          storage: join(run, "data"),
          network: "same-host loopback; no artificial latency",
        },
        null,
        2,
      ),
    );
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
  }
});

test("기존 실제 로컬 모델·IDE skill→외부CLI 제안·앱승인 및 확장어댑터 같은파일 제안", async ({
  browser,
}) => {
  test.skip(
    process.env.WA_IDE_AGENT_MODELS !== "1",
    "기존 캐시의 명시적 로컬 모델 검증",
  );
  test.setTimeout(240000);
  const modelOrigin =
    process.env.WA_IDE_MODEL_ORIGIN ?? "http://127.0.0.1:38489";
  expect((await fetch(modelOrigin + "/health")).ok).toBe(true);
  const f = await setup("own-model", false),
    contexts = await Promise.all([browser.newContext(), browser.newContext()]);
  try {
    const pages = await Promise.all(contexts.map((c) => c.newPage()));
    await mount(pages[0], f, true);
    await mount(pages[1], f, false);
    const skill = join(root, "skills/edit-ide-files/SKILL.md");
    await f.cli([
      "skill",
      "register",
      "--name",
      "edit-ide-files",
      "--path",
      skill,
    ]);
    const registered = await f.cli(["skill", "show", "edit-ide-files"]);
    expect(JSON.stringify(registered)).toContain("Y.Text");
    const external = await execute(
      "python3",
      [
        join(root, "examples/agents/external_agent.py"),
        "--wa",
        join(binaries, "wa"),
        "--canvas",
        f.canvas.id,
        "--ids",
        "ide-source",
        "--prompt",
        "Set ide-source text exactly to const price = 17; followed by one newline. One text edit only, no title change.",
        "--endpoint",
        modelOrigin + "/v1/chat/completions",
        "--model",
        "qwen2.5-coder-0.5b-instruct-q4_k_m.gguf",
        "--skill",
        skill,
      ],
      { cwd: root, env: f.env, timeout: 150000, maxBuffer: 2 * 1024 * 1024 },
    );
    const submission = JSON.parse(external.stdout);
    expect(submission.status).toBe("review");
    expect(submission.automaticApply).toBe(false);
    expect(await f.source()).toContain("9");
    const dialog = pages[0].getByRole("dialog", { name: "내 에이전트 작업" });
    await expect(dialog.locator(".agent-job")).toHaveCount(1);
    await dialog.locator(".agent-job").click();
    await dialog
      .getByRole("group", { name: "적용할 오브젝트 그룹" })
      .getByLabel("src/price.js")
      .check();
    await dialog.getByRole("button", { name: "선택한 변경 diff 검토" }).click();
    await expect(dialog.locator(".agent-change")).toContainText("17");
    await dialog
      .getByLabel("선택한 1개 오브젝트의 diff를 확인했습니다.")
      .check();
    await dialog.getByRole("button", { name: "검토한 부분 적용" }).click();
    await dialog.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(pages[1].getByLabel("src/price.js 파일 원문")).toContainText(
      "17",
    );
    const plugin = JSON.parse(
      await readFile(join(root, "examples/agents/bridge.plugin.json"), "utf8"),
    );
    plugin.id = `org.workanything.ide-${randomUUID()}`;
    plugin.assets.find((asset: any) => asset.path === "review.md").text =
      await readFile(skill, "utf8");
    const packagePath = join(f.config, "plugin.json"),
      profilePath = join(f.config, "profile.json");
    await writeFile(packagePath, JSON.stringify(plugin));
    await f.cli(["plugin", "install", "--input", packagePath]);
    await writeFile(
      profilePath,
      JSON.stringify({
        id: "ide-plugin",
        label: "기존 모델 IDE 확장",
        model: "Qwen2.5-Coder local",
        transport: "stdio",
        command: process.execPath,
        args: ["{extensionEntry}"],
        timeoutSeconds: 120,
        maxTokens: 2048,
      }),
    );
    await f.cli([
      "agent",
      "adapter-from-plugin",
      "--package",
      plugin.id,
      "--version",
      "1.0.0",
      "--template",
      "node-bridge",
      "--input",
      profilePath,
      "--allow-process",
    ]);
    const extensionSkill = await f.cli([
      "agent",
      "skill-from-plugin",
      "--package",
      plugin.id,
      "--version",
      "1.0.0",
      "--template",
      "review",
    ]);
    const requestPath = join(f.config, "request.json"),
      requestId = randomUUID();
    await writeFile(
      requestPath,
      JSON.stringify({
        id: requestId,
        canvasId: f.canvas.id,
        adapterId: "ide-plugin",
        prompt:
          "Change only the text of ide-source to const price = 23; followed by one newline. Keep all other fields.",
        mode: "edit",
        ids: ["ide-source"],
        skillId: extensionSkill.id,
      }),
    );
    await f.cli(["agent", "create", "--input", requestPath]);
    await f.cli(
      [
        "agent",
        "worker",
        "--adapter",
        "ide-plugin",
        "--run",
        requestId,
        "--once",
      ],
      true,
      {
        WORKANYTHING_AGENT_ENDPOINT: modelOrigin + "/v1/chat/completions",
        WORKANYTHING_AGENT_MODEL: "qwen2.5-coder-0.5b-instruct-q4_k_m.gguf",
      },
    );
    const generated = await f.cli(["agent", "show", requestId]);
    expect(generated.status).toBe("review");
    expect(JSON.stringify(generated.proposal)).toContain("23");
    expect(await f.source()).toContain("17");
    const preview = await f.cli([
        "agent",
        "preview",
        requestId,
        "--groups",
        "ide-source",
      ]),
      approval = join(f.config, "approved.json");
    await writeFile(
      approval,
      JSON.stringify({
        groups: preview.groups,
        expectedRevision: preview.revision,
        previewHash: preview.previewHash,
        idempotencyKey: randomUUID(),
        confirm: true,
      }),
    );
    await f.cli(["agent", "apply", requestId, "--input", approval]);
    await expect(pages[1].getByLabel("src/price.js 파일 원문")).toContainText(
      "23",
    );
    await pages[1].screenshot({
      path: artifactPath("ide-existing-model-file-applied.png"),
      fullPage: true,
    });
    const modelPath = join(
        root,
        ".cache/agent-models/qwen2.5-coder-0.5b-instruct-q4_k_m.gguf",
      ),
      modelHash = await digest(modelPath);
    expect(modelHash).toBe(
      "1d9614638d18024d0fbb36575a15f1302a3adf044df10345688ec4f6e1c4ff32",
    );
    await writeFile(
      artifactPath("ide-existing-model-result.json"),
      JSON.stringify(
        {
          submission,
          pluginId: plugin.id,
          pluginTemplate: "node-bridge",
          pluginWorkerRun: requestId,
          actualFinalSource: await f.source(),
          model: {
            name: "Qwen2.5-Coder-0.5B-Instruct-Q4_K_M",
            sha256: modelHash,
            endpoint: modelOrigin,
            downloaded: false,
            remoteFallback: false,
          },
          skillSha256: await digest(skill),
          serverSha256: await digest(join(binaries, "wa-server")),
          cliSha256: await digest(join(binaries, "wa")),
          browser: browser.version(),
          apiOrigin,
          origin,
          executedProjectCode: false,
          appliedAfterReview: true,
        },
        null,
        2,
      ),
    );
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
  }
});
