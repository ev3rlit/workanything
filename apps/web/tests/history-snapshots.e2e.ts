import { test, expect, type Page } from "@playwright/test";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { artifactPath } from "./artifacts";

const execute = promisify(execFile),
  repository = fileURLToPath(new URL("../../../", import.meta.url));
type Auth = {
  token: string;
  user: { id: string; name: string; email: string };
};
test("실제 CLI 이력 복원·두 앱 수렴·개인 undo·고정 공유 갱신과 회수", async ({
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(120000);
  const stamp = randomUUID().slice(0, 8),
    root = await mkdtemp(join(tmpdir(), "wa-history-cli-"));
  const ca = await browser.newContext(),
    cb = await browser.newContext(),
    alicePage = await ca.newPage(),
    bobPage = await cb.newPage();
  const failures: string[] = [];
  for (const page of [alicePage, bobPage])
    page.on("pageerror", (error) => failures.push(error.message));
  try {
    const register = async (name: string): Promise<Auth> =>
      (
        await request.post("/api/register", {
          data: {
            name,
            email: `history-${name}-${stamp}@example.test`,
            password: "Test-passphrase-2026!",
          },
        })
      ).json();
    const alice = await register("Alice"),
      bob = await register("Bob"),
      viewer = await register("Viewer");
    const headers = { Authorization: `Bearer ${alice.token}` };
    const { project } = await (
      await request.post("/api/projects", {
        headers,
        data: { title: "이력과 고정 공유" },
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
        data: { title: "검토 버전" },
      })
    ).json();
    const cli = async (
      auth: Auth | undefined,
      args: string[],
      failureCode?: string,
    ) => {
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        WA_SERVER: baseURL!,
        WA_TOKEN: auth?.token ?? "",
      };
      delete (env as NodeJS.ProcessEnv).WA_SNAPSHOT_TICKET;
      const publicArgs = [...args],
        ticketIndex = publicArgs.indexOf("--ticket");
      if (ticketIndex >= 0) {
        env.WA_SNAPSHOT_TICKET = publicArgs[ticketIndex + 1];
        publicArgs.splice(ticketIndex, 2);
      }
      try {
        const { stdout } = await execute(
          join(
            repository,
            "target/debug",
            process.platform === "win32" ? "wa.exe" : "wa",
          ),
          ["--config", join(root, "config.json"), ...publicArgs],
          { cwd: repository, env, encoding: "utf8" },
        );
        const envelope = JSON.parse(stdout);
        expect(failureCode).toBeUndefined();
        expect(envelope.ok).toBe(true);
        return envelope.result;
      } catch (error) {
        if (!failureCode) throw error;
        const envelope = JSON.parse((error as { stdout: string }).stdout);
        expect(envelope.ok).toBe(false);
        expect(envelope.error.code).toBe(failureCode);
        return envelope;
      }
    };
    const input = join(root, "command.json"),
      patch = join(root, "patch.json");
    await writeFile(
      input,
      JSON.stringify({
        protocolVersion: 1,
        schemaVersion: 1,
        idempotencyKey: randomUUID(),
        expectedRevision: null,
        operations: [
          {
            type: "create",
            object: {
              id: "review-note",
              kind: "sticky",
              title: "보존할 제목",
              text: "이력의 원문",
              x: 100,
              y: 100,
              width: 360,
              height: 260,
            },
          },
        ],
      }),
    );
    await cli(alice, ["apply", "--canvas", canvas.id, "--input", input]);
    const state = async () =>
      await (
        await request.get(`/api/canvases/${canvas.id}`, { headers })
      ).json();
    const initial = (await state()).revision;
    const patchObject = async (auth: Auth, changes: unknown) => {
      await writeFile(patch, JSON.stringify(changes));
      return cli(auth, [
        "object",
        "patch",
        "review-note",
        "--canvas",
        canvas.id,
        "--input",
        patch,
      ]);
    };
    const makeComment = (id: string) => ({
      id,
      authorId: bob.user.id,
      authorName: "Bob",
      text: `참여자 의견 ${id}`,
      anchor: { kind: "object" },
      createdAt: new Date().toISOString(),
    });
    let data = (await state()).objects[0].data;
    data.review.comments.before = makeComment("before");
    await patchObject(bob, { data });
    await patchObject(alice, { title: "수정된 제목" });
    const login = async (page: Page, auth: Auth) => {
      await page.goto(`${baseURL}/#canvas=${canvas.id}`);
      await page.evaluate(
        (value) =>
          localStorage.setItem("workanything.auth.v1", JSON.stringify(value)),
        auth,
      );
      await page.reload();
      await expect(page.getByRole("status")).toContainText("서버에 저장됨");
    };
    await login(alicePage, alice);
    await login(bobPage, bob);
    const title = (page: Page) => page.getByTestId("object-sticky");
    await expect(title(alicePage)).toHaveAttribute("aria-label", "수정된 제목");
    await expect(title(bobPage)).toHaveAttribute("aria-label", "수정된 제목");
    expect(
      (await cli(alice, ["history", "list", "--canvas", canvas.id])).history
        .length,
    ).toBeGreaterThan(1);
    expect(
      (await cli(alice, ["history", "show", "--canvas", canvas.id, initial]))
        .objects[0].title,
    ).toBe("보존할 제목");
    const plan = join(root, "stale-plan.json");
    await cli(alice, [
      "history",
      "preview",
      "--canvas",
      canvas.id,
      initial,
      "--reason",
      "두 사용자가 검토한 버전",
      "--output",
      plan,
    ]);
    await cli(
      viewer,
      [
        "history",
        "restore",
        "--canvas",
        canvas.id,
        "--input",
        plan,
        "--confirm",
      ],
      "NOT_AUTHORIZED",
    );
    await patchObject(bob, { title: "동시 수정한 제목" });
    await cli(
      alice,
      [
        "history",
        "restore",
        "--canvas",
        canvas.id,
        "--input",
        plan,
        "--confirm",
      ],
      "REVISION_CONFLICT",
    );
    const fresh = join(root, "reviewed-plan.json");
    await cli(alice, [
      "history",
      "preview",
      "--canvas",
      canvas.id,
      initial,
      "--reason",
      "두 사용자가 검토한 버전",
      "--output",
      fresh,
    ]);
    const restored = await cli(alice, [
      "history",
      "restore",
      "--canvas",
      canvas.id,
      "--input",
      fresh,
      "--confirm",
    ]);
    expect(restored.objects[0].title).toBe("보존할 제목");
    await expect(title(alicePage)).toHaveAttribute("aria-label", "보존할 제목");
    await expect(title(bobPage)).toHaveAttribute("aria-label", "보존할 제목");
    expect(
      (
        await cli(alice, [
          "history",
          "restore",
          "--canvas",
          canvas.id,
          "--input",
          fresh,
          "--confirm",
        ])
      ).replayed,
    ).toBe(true);
    data = (await state()).objects[0].data;
    data.review.comments.later = makeComment("later");
    await patchObject(bob, { data });
    await expect(
      alicePage.getByRole("button", { name: "실행 취소", exact: true }),
    ).toBeEnabled();
    await alicePage
      .getByRole("button", { name: "실행 취소", exact: true })
      .click();
    await expect(title(alicePage)).toHaveAttribute(
      "aria-label",
      "동시 수정한 제목",
    );
    await expect(title(bobPage)).toHaveAttribute(
      "aria-label",
      "동시 수정한 제목",
    );
    await expect
      .poll(async () =>
        Object.keys((await state()).objects[0].data.review.comments).sort(),
      )
      .toEqual(["before", "later"]);
    const upload = await request.post(`/api/projects/${project.id}/assets`, {
      headers,
      multipart: {
        file: {
          name: "snapshot-source.txt",
          mimeType: "text/plain",
          buffer: Buffer.from("고정 첨부 원문"),
        },
      },
    });
    expect(upload.ok()).toBe(true);
    const { asset } = await upload.json();
    data = (await state()).objects[0].data;
    data.source = asset.url;
    await patchObject(alice, { data });
    const published = await cli(alice, [
      "snapshot",
      "publish",
      "--canvas",
      canvas.id,
      "--visibility",
      "ticket",
      "--title",
      "확정 검토본",
    ]);
    const id = published.snapshot.id,
      ticket = published.ticket,
      shareHeaders = { "X-Snapshot-Ticket": ticket };
    const old = await (
      await request.get(`/api/snapshots/${id}/versions/1`, {
        headers: shareHeaders,
      })
    ).json();
    expect(old.readOnly).toBe(true);
    expect(old.objects[0].data.source).toContain(
      `/api/snapshots/${id}/versions/1/assets/`,
    );
    expect(
      (
        await request.get(old.objects[0].data.source, { headers: shareHeaders })
      ).ok(),
    ).toBe(true);
    expect(
      (
        await request.get(`/api/canvases/${canvas.id}`, {
          headers: shareHeaders,
        })
      ).status(),
    ).toBe(401);
    await patchObject(alice, { title: "게시 이후 문서 변경" });
    expect(
      await (
        await request.get(`/api/snapshots/${id}/versions/1`, {
          headers: shareHeaders,
        })
      ).json(),
    ).toEqual(old);
    await cli(alice, ["snapshot", "update", id, "--expected-generation", "1"]);
    await cli(
      alice,
      ["snapshot", "update", id, "--expected-generation", "1"],
      "REVISION_CONFLICT",
    );
    expect(
      (
        await cli(undefined, [
          "snapshot",
          "view",
          id,
          "--generation",
          "2",
          "--ticket",
          ticket,
        ])
      ).objects[0].title,
    ).toBe("게시 이후 문서 변경");
    const output = join(root, "snapshot.json");
    await cli(undefined, [
      "snapshot",
      "download",
      id,
      "--generation",
      "1",
      "--ticket",
      ticket,
      "--output",
      output,
    ]);
    const downloaded = JSON.parse(await readFile(output, "utf8"));
    expect(Buffer.from(downloaded.assets[0].base64, "base64").toString()).toBe(
      "고정 첨부 원문",
    );
    const rotated = await cli(alice, ["snapshot", "rotate-ticket", id]);
    expect(
      (
        await request.get(`/api/snapshots/${id}/versions/1`, {
          headers: shareHeaders,
        })
      ).status(),
    ).toBe(401);
    expect(
      (
        await request.get(`/api/snapshots/${id}/versions/1`, {
          headers: { "X-Snapshot-Ticket": rotated.ticket },
        })
      ).ok(),
    ).toBe(true);
    await cli(alice, ["snapshot", "revoke", id]);
    expect(
      (
        await request.get(`/api/snapshots/${id}/versions/1`, {
          headers: { "X-Snapshot-Ticket": rotated.ticket },
        })
      ).status(),
    ).toBe(404);
    expect(failures).toEqual([]);
    await alicePage.screenshot({
      path: artifactPath("history-restored-owner.png"),
      fullPage: true,
    });
    await bobPage.screenshot({
      path: artifactPath("history-restored-peer.png"),
      fullPage: true,
    });
    await writeFile(
      artifactPath("history-snapshot-summary.json"),
      JSON.stringify(
        {
          canvasId: canvas.id,
          sourceRevision: initial,
          restoreRevision: restored.revision,
          twoOpenApps: true,
          ownUndoPreservesPeerComments: true,
          viewerDenied: true,
          staleCAS: true,
          idempotentRestore: true,
          pinnedGenerationImmutable: true,
          assetBytesPreserved: true,
          ticketHeaderOnly: true,
          rotatedAndRevoked: true,
          cliActualExecutable: true,
        },
        null,
        2,
      ) + "\n",
    );
  } finally {
    await ca.close();
    await cb.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("고정 공유·검토 작성자·세션을 SIGKILL 뒤 백업하고 새 서버에서 복구해 재편집", async () => {
  test.setTimeout(90000);
  const root = await mkdtemp(join(tmpdir(), "wa-snapshot-recovery-"));
  const binary = join(
    repository,
    "target/debug",
    process.platform === "win32" ? "wa-server.exe" : "wa-server",
  );
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env))
    if (key.startsWith("WA_")) delete env[key];
  env.WA_PUBLIC_SIGNUP = "true";
  let child: ChildProcess | undefined,
    origin = "";
  const stop = async (signal: NodeJS.Signals = "SIGTERM") => {
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill(signal);
      await exited;
    }
    child = undefined;
  };
  const start = async (data: string) => {
    const probe = createServer();
    await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
    const port = (probe.address() as { port: number }).port;
    await new Promise<void>((resolve, reject) =>
      probe.close((error) => (error ? reject(error) : resolve())),
    );
    origin = `http://127.0.0.1:${port}`;
    child = spawn(
      binary,
      [
        "--bind",
        `127.0.0.1:${port}`,
        "--data-dir",
        data,
        "--web-dir",
        join(repository, "apps/web/dist"),
      ],
      {
        cwd: repository,
        env: { ...env, WA_PUBLIC_URL: origin },
        stdio: "ignore",
      },
    );
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null)
        throw new Error("isolated snapshot server exited");
      try {
        if ((await fetch(`${origin}/api/ready`)).ok) return;
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error("isolated snapshot server readiness timeout");
  };
  const api = async (
    path: string,
    method = "GET",
    body?: unknown,
    token?: string,
    ticket?: string,
  ) => {
    const response = await fetch(`${origin}/api${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(ticket ? { "X-Snapshot-Ticket": ticket } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const value = await response.json();
    if (!response.ok)
      throw new Error(`isolated API ${response.status} ${value.code}`);
    return value;
  };
  try {
    const source = join(root, "source");
    await start(source);
    const alice: Auth = await api("/register", "POST", {
      name: "Alice",
      email: "recovery-alice@example.test",
      password: "Test-passphrase-2026!",
    });
    const bob: Auth = await api("/register", "POST", {
      name: "Bob",
      email: "recovery-bob@example.test",
      password: "Test-passphrase-2026!",
    });
    const { project } = await api(
      "/projects",
      "POST",
      { title: "자체 서버 복구" },
      alice.token,
    );
    await api(
      `/projects/${project.id}/members`,
      "POST",
      { email: bob.user.email, role: "editor" },
      alice.token,
    );
    const { canvas } = await api(
      `/projects/${project.id}/canvases`,
      "POST",
      { title: "고정 검토본" },
      alice.token,
    );
    const comment = {
      id: "retained",
      authorId: bob.user.id,
      authorName: "Bob",
      text: "백업할 검토 의견",
      createdAt: "2026-10-21T01:00:00.000Z",
      anchor: { kind: "object" },
    };
    const mutate = async (
      token: string,
      operations: unknown[],
      expectedRevision?: string,
    ) =>
      api(
        `/canvases/${canvas.id}/commands`,
        "POST",
        {
          protocolVersion: 1,
          schemaVersion: 1,
          idempotencyKey: randomUUID(),
          expectedRevision: expectedRevision ?? null,
          operations,
        },
        token,
      );
    const created = await mutate(bob.token, [
      {
        type: "create",
        object: {
          id: "note",
          kind: "sticky",
          x: 0,
          y: 0,
          width: 300,
          height: 200,
          text: "durable after ACK",
          data: {
            review: {
              namespace: "workanything.review.v1",
              votes: { [bob.user.id]: "yes" },
              comments: { retained: comment },
            },
          },
        },
      },
    ]);
    const assetForm = new FormData();
    assetForm.append(
      "file",
      new Blob(["snapshot backup asset"], { type: "text/plain" }),
      "backup.txt",
    );
    const upload = await fetch(`${origin}/api/projects/${project.id}/assets`, {
      method: "POST",
      headers: { Authorization: `Bearer ${alice.token}` },
      body: assetForm,
    });
    expect(upload.ok).toBe(true);
    const { asset } = await upload.json();
    const data = { ...created.objects[0].data, source: asset.url };
    await mutate(alice.token, [
      { type: "patch", id: "note", changes: { data } },
    ]);
    const publication = await api(
      `/canvases/${canvas.id}/snapshots`,
      "POST",
      { visibility: "ticket" },
      alice.token,
    );
    const { id } = publication.snapshot,
      ticket = publication.ticket;
    const fixed = await api(
      `/snapshots/${id}/versions/1/download`,
      "GET",
      undefined,
      undefined,
      ticket,
    );
    expect(Buffer.from(fixed.assets[0].base64, "base64").toString()).toBe(
      "snapshot backup asset",
    );
    await stop("SIGKILL");
    await start(source);
    expect(
      (await api(`/canvases/${canvas.id}`, "GET", undefined, alice.token))
        .objects[0].data.review.comments.retained.authorId,
    ).toBe(bob.user.id);
    expect(
      await api(
        `/snapshots/${id}/versions/1/download`,
        "GET",
        undefined,
        undefined,
        ticket,
      ),
    ).toEqual(fixed);
    await stop();
    const backup = join(root, "backup.sqlite");
    await execute(
      binary,
      ["--data-dir", source, "backup", "--output", backup],
      { cwd: repository, env, encoding: "utf8" },
    );
    const restored = join(root, "restored");
    await execute(
      binary,
      ["--data-dir", restored, "restore", "--input", backup],
      { cwd: repository, env, encoding: "utf8" },
    );
    await start(restored);
    expect(
      await api(
        `/snapshots/${id}/versions/1/download`,
        "GET",
        undefined,
        undefined,
        ticket,
      ),
    ).toEqual(fixed);
    const live = await api(
      `/canvases/${canvas.id}`,
      "GET",
      undefined,
      bob.token,
    );
    expect(live.objects[0].data.review.votes[bob.user.id]).toBe("yes");
    const next = await mutate(
      bob.token,
      [
        {
          type: "patch",
          id: "note",
          changes: {
            title: "복구한 서버에서 공동 편집 재개",
            data: {
              ...live.objects[0].data,
              review: {
                ...live.objects[0].data.review,
                comments: {
                  retained: { ...comment, text: "복구 후 본인 의견 수정" },
                },
              },
            },
          },
        },
      ],
      live.revision,
    );
    expect(next.objects[0].title).toBe("복구한 서버에서 공동 편집 재개");
    expect(
      await api(
        `/snapshots/${id}/versions/1/download`,
        "GET",
        undefined,
        undefined,
        ticket,
      ),
    ).toEqual(fixed);
    await api(`/snapshots/${id}`, "DELETE", undefined, alice.token);
    expect(
      (
        await fetch(`${origin}/api/snapshots/${id}/versions/1`, {
          headers: { "X-Snapshot-Ticket": ticket },
        })
      ).status,
    ).toBe(404);
    await writeFile(
      artifactPath("snapshot-recovery-summary.json"),
      JSON.stringify(
        {
          ackThenSIGKILL: true,
          sameServerRestart: true,
          operatorBackupCLI: true,
          restoreIntoNewDataDirectory: true,
          accountsSessionsAndACLRecovered: true,
          reviewAuthorAndVoteRecovered: true,
          immutableSnapshotAndAssetRecovered: true,
          postRestoreEdit: true,
          revokeAfterRestore: true,
        },
        null,
        2,
      ) + "\n",
    );
  } finally {
    await stop();
    await rm(root, { recursive: true, force: true });
  }
});

test("개인 CLI token 발급·stdin 저장·회수와 logout의 로컬/원격 결과를 실제 서버에서 구분한다", async ({
  request,
  baseURL,
}) => {
  const root = await mkdtemp(join(tmpdir(), "wa-logout-cli-")),
    config = join(root, "config.json");
  const binary = join(
      repository,
      "target/debug",
      process.platform === "win32" ? "wa.exe" : "wa",
    ),
    email = `logout-${randomUUID()}@example.test`,
    password = "Test-passphrase-2026!";
  const registered: Auth = await (
    await request.post("/api/register", {
      data: { email, name: "CLI logout", password },
    })
  ).json();
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    WA_SERVER: baseURL,
    WA_PASSWORD: password,
  };
  delete env.WA_TOKEN;
  delete env.WA_CONFIG_HOME;
  const invoke = async (args: string[]) =>
    JSON.parse(
      (
        await execute(binary, ["--config", config, ...args], {
          cwd: repository,
          env,
          encoding: "utf8",
        })
      ).stdout,
    );
  let passwordSession = "";
  try {
    await invoke(["login", "--email", email, "--save"]);
    passwordSession = JSON.parse(await readFile(config, "utf8")).credentials[
      baseURL!
    ];
    expect(Boolean(passwordSession)).toBe(true);
    const issued = (
      await invoke([
        "identity",
        "token",
        "create",
        "--label",
        "existing-agent",
        "--ttl-hours",
        "12",
      ])
    ).result;
    const listing = (await invoke(["identity", "token", "list"])).result;
    expect(
      listing.tokens.some(
        (token: { id: string }) => token.id === issued.entry.id,
      ),
    ).toBe(true);
    expect(JSON.stringify(listing).includes(issued.token)).toBe(false);
    const child = spawn(
      binary,
      ["--config", config, "login-token", "--token-stdin"],
      { cwd: repository, env, stdio: "pipe" },
    );
    let stdout = "";
    child.stdout.on("data", (bytes) => (stdout += bytes.toString()));
    const closed = once(child, "close");
    child.stdin.end(`${issued.token}\n`);
    expect((await closed)[0]).toBe(0);
    expect(JSON.parse(stdout).result.credentialsSaved).toBe(true);
    expect(stdout.includes(issued.token)).toBe(false);
    const stored = JSON.parse(await readFile(config, "utf8")).credentials[
      baseURL!
    ];
    expect(stored === issued.token).toBe(true);
    const result = await invoke(["logout"]);
    expect(result.result.remoteSession).toBe("revoked");
    expect(result.result.credentialsRemoved).toBe(true);
    expect(
      (
        await request.get("/api/me", {
          headers: { Authorization: `Bearer ${stored}` },
        })
      ).status(),
    ).toBe(401);
    expect(
      (
        await request.get("/api/me", {
          headers: { Authorization: `Bearer ${registered.token}` },
        })
      ).ok(),
    ).toBe(true);
    expect(
      (
        await request.get("/api/me", {
          headers: { Authorization: `Bearer ${passwordSession}` },
        })
      ).ok(),
    ).toBe(true);
    expect((await invoke(["logout"])).result.remoteSession).toBe("notPresent");
    env.WA_TOKEN = registered.token;
    expect(
      (await invoke(["identity", "token", "list"])).result.tokens.some(
        (token: { id: string }) => token.id === issued.entry.id,
      ),
    ).toBe(false);
    const revoked = (
      await invoke([
        "identity",
        "token",
        "create",
        "--label",
        "explicit-revoke",
        "--ttl-hours",
        "1",
      ])
    ).result;
    await invoke(["identity", "token", "revoke", revoked.entry.id]);
    expect(
      (
        await request.get("/api/me", {
          headers: { Authorization: `Bearer ${revoked.token}` },
        })
      ).status(),
    ).toBe(401);
    delete env.WA_TOKEN;
    const probe = createServer();
    await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
    const port = (probe.address() as { port: number }).port;
    await new Promise<void>((resolve, reject) =>
      probe.close((error) => (error ? reject(error) : resolve())),
    );
    const unreachable = `http://127.0.0.1:${port}`,
      value = JSON.parse(await readFile(config, "utf8"));
    value.credentials[unreachable] = "unreachable-test-token";
    await writeFile(config, JSON.stringify(value), { mode: 0o600 });
    let failure: unknown;
    try {
      await invoke(["--server", unreachable, "--timeout", "1", "logout"]);
    } catch (error) {
      failure = error;
    }
    expect(Boolean(failure)).toBe(true);
    const envelope = JSON.parse((failure as { stdout: string }).stdout);
    expect(envelope.error.code).toBe("LOGOUT_REMOTE_UNCONFIRMED");
    expect(envelope.error.details.credentialsRemoved).toBe(true);
    expect(envelope.error.details.remoteSession).toBe("unconfirmed");
    expect(envelope.error.details.remoteCode).toBe("NETWORK_FAILED");
    expect(
      JSON.parse(await readFile(config, "utf8")).credentials[unreachable],
    ).toBeUndefined();
    await writeFile(
      artifactPath("cli-logout-summary.json"),
      JSON.stringify(
        {
          actualSessionRevoked: true,
          otherSessionPreserved: true,
          localCredentialsRemoved: true,
          repeatWithoutToken: true,
          connectionFailureDistinguished: true,
          personalTokenIssuedListedAndRevoked: true,
          tokenStdinVerifiedAndStoredWithoutEcho: true,
          logoutRemovesPersonalTokenMetadata: true,
        },
        null,
        2,
      ) + "\n",
    );
  } finally {
    if (passwordSession)
      await request.post("/api/logout", {
        headers: { Authorization: `Bearer ${passwordSession}` },
        data: {},
      });
    await request.post("/api/logout", {
      headers: { Authorization: `Bearer ${registered.token}` },
      data: {},
    });
    await rm(root, { recursive: true, force: true });
  }
});
