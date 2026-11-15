/** Accept externally agent-authored HTML, never synthesize the tested UI here. */
import { chromium, _electron as electron, expect } from "@playwright/test";
import { preview } from "vite";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:net";
import path from "node:path";
import assert from "node:assert/strict";
const root = process.cwd(),
  run = promisify(execFile);
const sourceDir = path.resolve(
  process.env.WA_GIU_GENERATED ??
    "docs/features/evidence/gpt-intelligence-ui-2026-11-15",
);
const output = path.join(
  root,
  ".analysis/gpt-intelligence-ui/runs",
  `${Date.now()}`,
);
await mkdir(output, { recursive: true });
const sources = Object.fromEntries(
  await Promise.all(
    ["pricing", "pricing-annual", "tasks"].map(async (name) => [
      name,
      await readFile(path.join(sourceDir, `${name}.html`), "utf8"),
    ]),
  ),
);
const sha = (value) => createHash("sha256").update(value).digest("hex");
const evidence = {
  started: new Date().toISOString(),
  platform: process.platform,
  sourceDir,
  generated: JSON.parse(
    await readFile(path.join(sourceDir, "generation.json"), "utf8"),
  ),
  hashes: Object.fromEntries(
    Object.entries(sources).map(([k, v]) => [k, sha(v)]),
  ),
  checks: [],
  limitations: [
    "Same-host loopback, no WAN latency measurement",
    "OS Korean IME candidate UI requires manual acceptance; composition events are a separate automated check",
    "Windows/Linux Electron and installed DMG not exercised",
  ],
};
for (const file of [
  "apps/web/src/HtmlObject.tsx",
  "apps/web/src/htmlPreview.ts",
  "apps/web/src/document.ts",
  "apps/desktop/main.cjs",
  "skills/workanything/references/wa-gpt-intelligence-ui/SKILL.md",
  "target/debug/wa",
  "target/debug/wa-server",
]) {
  evidence.hashes[file] = sha(await readFile(path.join(root, file)));
}
for (const file of evidence.generated.files)
  assert.equal(
    sha(await readFile(path.join(sourceDir, file.file))),
    file.sha256,
    `Generated source changed: ${file.file}`,
  );
evidence.hashes["scripts/dev/gpt-intelligence-ui-e2e.mjs"] = sha(
  await readFile(import.meta.filename),
);
evidence.webBuild = JSON.parse(
  await readFile(
    path.join(root, "apps/web/dist/.workanything-build.json"),
    "utf8",
  ),
);
const mark = (text) => {
  evidence.checks.push(text);
  console.log(`PASS ${text}`);
};
const freePort = async () => {
  const s = createServer();
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  const p = s.address().port;
  await new Promise((r) => s.close(r));
  return p;
};
const port = await freePort(),
  origin = `http://127.0.0.1:${port}`;
let server, browser, app, web;
const start = async (data) => {
  server = spawn(
    path.join(root, "target/debug/wa-server"),
    [
      "--bind",
      `127.0.0.1:${port}`,
      "--data-dir",
      data,
      "--web-dir",
      path.join(root, "apps/web/dist"),
    ],
    { stdio: "ignore" },
  );
  await expect
    .poll(
      () =>
        fetch(`${origin}/api/health`)
          .then((r) => r.status)
          .catch(() => 0),
      { timeout: 20000 },
    )
    .toBe(200);
};
const stop = async () => {
  if (!server) return;
  const child = server;
  server = null;
  if (child.exitCode !== null) return;
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(Error("server stop timed out")), 15000);
    child.once("exit", () => {
      clearTimeout(t);
      resolve();
    });
    child.kill("SIGTERM");
  });
};
const api = async (endpoint, auth, data, method = data ? "POST" : "GET") => {
  const r = await fetch(`${origin}/api${endpoint}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(auth ? { Authorization: `Bearer ${auth.token}` } : {}),
    },
    ...(data ? { body: JSON.stringify(data) } : {}),
  });
  if (!r.ok) throw Error(`${r.status} ${await r.text()}`);
  return r.json();
};
const cli = async (args, auth, connection = []) => {
  const env = { ...process.env };
  delete env.WA_SERVER;
  delete env.WA_TOKEN;
  env.WA_CONFIG_HOME = path.join(output, "cli-config");
  if (auth) env.WA_TOKEN = auth.token;
  return JSON.parse(
    (
      await run(
        path.join(root, "target/debug/wa"),
        [...connection, ...(auth ? ["--server", origin] : []), ...args],
        { env, maxBuffer: 8 * 1024 * 1024, timeout: 45000 },
      )
    ).stdout,
  ).result;
};
const command = async (args, auth, canvas, revision, operations) => {
  const f = path.join(output, `${randomUUID()}.json`);
  await writeFile(
    f,
    JSON.stringify({
      protocolVersion: 1,
      schemaVersion: 1,
      idempotencyKey: randomUUID(),
      expectedRevision: revision,
      operations,
    }),
  );
  return cli(["apply", "--canvas", canvas, "--input", f], auth, args);
};
const html = (name, text) => ({
  id: randomUUID(),
  kind: "html",
  title: name,
  x: 20,
  y: 100,
  width: 800,
  height: 640,
  z: 1,
  color: "#ffffff",
  contentVersion: 1,
  text,
  data: { giuPreserve: "unrelated" },
});
const replaceText = (id, before, after) => {
  let start = 0,
    end = 0;
  while (
    start < before.length &&
    start < after.length &&
    before[start] === after[start]
  )
    start++;
  // Avoid splitting UTF-16 surrogate pairs at a common-prefix/suffix boundary.
  if (start > 0 && /[\uD800-\uDBFF]/.test(before[start - 1])) start--;
  while (
    end < before.length - start &&
    end < after.length - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  )
    end++;
  if (end > 0 && /[\uDC00-\uDFFF]/.test(before[before.length - end])) end--;
  const operations = [];
  if (before.length - start - end)
    operations.push({
      type: "textDelete",
      id,
      index: start,
      length: before.length - start - end,
    });
  if (after.length - start - end)
    operations.push({
      type: "textInsert",
      id,
      index: start,
      text: after.slice(start, after.length - end),
    });
  return operations;
};
const open = async (auth, canvas) => {
  const context = await browser.newContext({
    viewport: { width: 1600, height: 1100 },
  });
  const page = await context.newPage();
  await page.addInitScript(
    (auth) => {
      if (window === window.top)
        localStorage.setItem("workanything.auth.v1", JSON.stringify(auth));
    },
    { ...auth, scope: "team", serverUrl: origin },
  );
  await page.goto(`${origin}/#canvas=${canvas}`);
  await expect(page.locator(".save-status:visible")).toContainText(
    "팀 서버에 동기화됨",
  );
  return { page, context };
};
const surface = (page, id) => page.locator(`[data-object-id="${id}"]`);
const select = async (page, id) => {
  await surface(page, id).click({ position: { x: 20, y: 20 } });
  const b = page.getByRole("button", { name: "상세 속성 열기", exact: true });
  if (await b.isVisible()) await b.click();
  await expect(page.locator(".html-object-inspector")).toBeVisible();
};
const play = async (page, id) => {
  await select(page, id);
  await page
    .locator(".html-object-inspector")
    .getByRole("button", { name: "실행", exact: true })
    .click();
  await page.getByRole("button", { name: "입력 시작", exact: true }).click();
  return surface(page, id).frameLocator(
    "iframe:not(.html-object-auto-preview)",
  );
};
const edit = async (page, id) => {
  await select(page, id);
  const editor = page.getByRole("textbox", { name: "HTML 코드", exact: true });
  if (!(await editor.isVisible()))
    await page.getByText("HTML 코드 · 공동 편집", { exact: true }).click();
  return editor;
};
const escape = async (page) => {
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "입력 시작", exact: true }),
  ).toBeVisible();
};
try {
  await cli([
    "skill",
    "register",
    "--name",
    "wa-gpt-intelligence-ui",
    "--path",
    path.join(
      root,
      "skills/workanything/references/wa-gpt-intelligence-ui/SKILL.md",
    ),
  ]);
  const registered = await cli(["skill", "show", "wa-gpt-intelligence-ui"]);
  assert.match(JSON.stringify(registered), /단일 HTML/);
  mark(
    "internal skill registered and read through actual CLI in isolated config",
  );
  evidence.nativeOnly = process.env.WA_GIU_NATIVE_ONLY === "1";
  if (!evidence.nativeOnly) {
    await start(path.join(output, "server"));
    browser = await chromium.launch();
    evidence.chromium = browser.version();
    const owner = await api("/register", null, {
        name: "GIU owner",
        email: `owner-${randomUUID()}@giu.test`,
        password: "giu-acceptance-password",
      }),
      peer = await api("/register", null, {
        name: "GIU peer",
        email: `peer-${randomUUID()}@giu.test`,
        password: "giu-acceptance-password",
      });
    const { project } = await api("/projects", owner, {
      title: "Agent generated UI acceptance",
    });
    await api(`/projects/${project.id}/members`, owner, {
      email: peer.user.email,
      role: "editor",
    });
    const { canvas } = await api(`/projects/${project.id}/canvases`, owner, {
      title: "요금 비교",
    });
    const read = () => api(`/canvases/${canvas.id}`, owner);
    const item = html("요금 비교", sources.pricing);
    const a = await open(owner, canvas.id),
      b = await open(peer, canvas.id);
    const capability = await cli(
      ["capabilities", "--canvas", canvas.id, "--environment", "headless"],
      owner,
    );
    await writeFile(
      path.join(output, "team-capabilities.json"),
      JSON.stringify(capability, null, 2),
    );
    await command([], owner, canvas.id, (await read()).revision, [
      { type: "create", object: item },
    ]);
    await expect(surface(a.page, item.id)).toBeVisible();
    await expect(surface(b.page, item.id)).toBeVisible();
    for (const p of [a.page, b.page]) {
      await expect(
        surface(p, item.id).locator(".html-object-preview"),
      ).toBeVisible({ timeout: 30000 });
      await expect(
        surface(p, item.id).locator(".html-object-auto-preview"),
      ).toHaveCount(0, { timeout: 30000 });
      await expect(p.locator(".save-status:visible")).toContainText(
        "팀 서버에 동기화됨",
      );
    }
    assert.equal(
      (await read()).objects.find((o) => o.id === item.id).text,
      sources.pricing,
    );
    mark(
      "agent HTML → actual CLI create → two production web users, exact source persisted",
    );
    const f = await play(a.page, item.id),
      g = await play(b.page, item.id);
    // Selectors and exact calculations are assertions over independently generated output.
    await f.locator("input[type=number]").fill("300");
    await expect(f.locator("body")).toContainText("27,000");
    await expect(f.locator("#result")).toContainText("26,000");
    await expect(g.locator("input[type=number]")).not.toHaveValue("300");
    await a.page.screenshot({ path: path.join(output, "web-pricing.png") });
    await a.context.setOffline(true);
    await f.locator("input[type=number]").fill("1000");
    await expect(f.locator("body")).toContainText("40,000");
    await a.context.setOffline(false);
    await expect(a.page.locator(".save-status:visible")).toContainText(
      "팀 서버에 동기화됨",
    );
    mark(
      "real pricing inputs: 300 standard=27000/pro=26000 minimum, offline 1000→40000 minimum; peer input independent",
    );
    await a.page
      .getByRole("button", { name: "전체 화면으로 플레이", exact: true })
      .click();
    await expect
      .poll(() => a.page.evaluate(() => !!document.fullscreenElement))
      .toBe(true);
    await expect(f.locator("#usage")).toHaveValue("1000");
    await escape(a.page);
    await expect
      .poll(() => a.page.evaluate(() => document.fullscreenElement === null))
      .toBe(true);
    mark(
      "production web fullscreen preserves inputs; double Escape exits fullscreen and returns to canvas",
    );
    const before = await read();
    await command(
      [],
      owner,
      canvas.id,
      before.revision,
      replaceText(item.id, sources.pricing, sources["pricing-annual"]),
    );
    await expect(a.page.locator(".html-object-inspector")).toContainText(
      "코드를 수정했습니다",
    );
    await expect(f.locator("input[type=number]")).toHaveValue("1000");
    await expect(g.locator("input[type=number]")).not.toHaveValue("1000");
    await assert.rejects(
      () =>
        command([], owner, canvas.id, before.revision, [
          { type: "patch", id: item.id, changes: { title: "stale" } },
        ]),
      (error) =>
        error.code === 4 &&
        JSON.parse(error.stdout).error.code === "REVISION_CONFLICT",
    );
    const changed = (await read()).objects.find((o) => o.id === item.id);
    for (const key of ["id", "x", "y", "width", "height", "title"])
      assert.equal(changed[key], item[key]);
    assert.equal(changed.data.giuPreserve, "unrelated");
    await a.page
      .getByRole("button", { name: "실행 취소", exact: true })
      .click();
    await expect
      .poll(
        async () => (await read()).objects.find((o) => o.id === item.id).text,
      )
      .toBe(sources.pricing);
    await a.page
      .getByRole("button", { name: "다시 실행", exact: true })
      .first()
      .click();
    await expect
      .poll(
        async () => (await read()).objects.find((o) => o.id === item.id).text,
      )
      .toBe(sources["pricing-annual"]);
    await a.page
      .locator(".html-object-inspector")
      .getByRole("button", { name: "다시 실행", exact: true })
      .click();
    await expect(f.locator("body")).toContainText("연");
    mark(
      "same ID update preserves geometry/data/live inputs; stale revision rejected; GUI undo/redo and explicit restart",
    );
    // Concurrent offline code edits through real editors, not a session-only harness.
    const ea = await edit(a.page, item.id),
      eb = await edit(b.page, item.id);
    await Promise.all([a.context.setOffline(true), b.context.setOffline(true)]);
    for (const [page, editor, text] of [
      [a.page, ea, "\n<!-- owner edit -->"],
      [b.page, eb, "\n<!-- peer edit -->"],
    ]) {
      await editor.click();
      await page.keyboard.press("ControlOrMeta+End");
      await page.keyboard.insertText(text);
    }
    await Promise.all([
      a.context.setOffline(false),
      b.context.setOffline(false),
    ]);
    await expect
      .poll(
        async () => (await read()).objects.find((o) => o.id === item.id).text,
      )
      .toContain("owner edit");
    await expect
      .poll(
        async () => (await read()).objects.find((o) => o.id === item.id).text,
      )
      .toContain("peer edit");
    // CodeMirror visible text includes remote caret labels; compare authored markers,
    // and separately compare canonical documents served to both authenticated users.
    const markers = (text) => text.match(/<!-- (?:owner|peer) edit -->/g);
    const converged = (await read()).objects.find((o) => o.id === item.id).text;
    for (const editor of [ea, eb])
      await expect
        .poll(async () => markers(await editor.innerText()))
        .toEqual(markers(converged));
    assert.equal(
      (await api(`/canvases/${canvas.id}`, peer)).objects.find(
        (o) => o.id === item.id,
      ).text,
      converged,
    );
    await a.page
      .getByRole("button", { name: "실행 취소", exact: true })
      .click();
    await expect
      .poll(
        async () => (await read()).objects.find((o) => o.id === item.id).text,
      )
      .not.toContain("owner edit");
    assert.match(
      (await read()).objects.find((o) => o.id === item.id).text,
      /peer edit/,
    );
    await b.page
      .getByRole("button", { name: "실행 취소", exact: true })
      .click();
    await expect
      .poll(
        async () => (await read()).objects.find((o) => o.id === item.id).text,
      )
      .not.toContain("peer edit");
    mark(
      "two real users offline code edits converge; each undo preserves the other user",
    );
    await api(`/projects/${project.id}/members`, owner, {
      email: peer.user.email,
      role: "viewer",
    });
    await expect(
      surface(b.page, item.id).locator("iframe:not(.html-object-auto-preview)"),
    ).toHaveCount(0);
    await assert.rejects(
      () =>
        command([], peer, canvas.id, undefined, [
          { type: "patch", id: item.id, changes: { title: "forbidden" } },
        ]),
      (error) => error.code === 3 && JSON.parse(error.stdout).ok === false,
    );
    await api(`/projects/${project.id}/members`, owner, {
      email: peer.user.email,
      role: "none",
    });
    mark(
      "viewer transition stops peer playback and rejects CLI writes; membership revoked",
    );
    const stored = (await read()).objects.find((o) => o.id === item.id).text;
    await stop();
    await start(path.join(output, "server"));
    assert.equal(
      (await read()).objects.find((o) => o.id === item.id).text,
      stored,
    );
    await a.page.reload();
    await expect(surface(a.page, item.id)).toBeVisible();
    await expect(
      surface(a.page, item.id).locator("iframe:not(.html-object-auto-preview)"),
    ).toHaveCount(0);
    await stop();
    await run(
      path.join(root, "target/debug/wa-server"),
      [
        "--data-dir",
        path.join(output, "server"),
        "backup",
        "--output",
        path.join(output, "backup.zip"),
      ],
      { timeout: 30000 },
    );
    await run(
      path.join(root, "target/debug/wa-server"),
      [
        "--data-dir",
        path.join(output, "restored"),
        "restore",
        "--input",
        path.join(output, "backup.zip"),
      ],
      { timeout: 30000 },
    );
    await start(path.join(output, "restored"));
    assert.equal(
      (await read()).objects.find((o) => o.id === item.id).text,
      stored,
    );
    await a.page.reload();
    await expect(surface(a.page, item.id)).toBeVisible();
    await play(a.page, item.id);
    mark(
      "server restart and backup→separate store restore preserve generated code; reopen does not auto-play",
    );
    const clean = await open(owner, canvas.id);
    const unexpected = [];
    await clean.context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.protocol === "http:" && url.hostname === "127.0.0.1")
        return route.continue();
      unexpected.push(url.origin);
      return route.abort();
    });
    const restoredFrame = await play(clean.page, item.id);
    await restoredFrame.locator("#usage").fill("300");
    await expect(
      restoredFrame.locator('[data-plan="pro"] .annual output'),
    ).toHaveText("312,000");
    await clean.context.setOffline(true);
    await restoredFrame.locator("#usage").fill("1000");
    await expect(
      restoredFrame.locator('[data-plan="pro"] .annual output'),
    ).toHaveText("480,000");
    assert.deepEqual(unexpected, []);
    await clean.context.close();
    mark(
      "restored server plus fresh browser profile executes annual results with non-loopback requests blocked, then offline",
    );
    await a.context.close();
    await b.context.close();
  }
  // Native .wa file owner, actual CLI and production web in Electron.
  web = await preview({
    root: path.join(root, "apps/web"),
    configFile: path.join(root, "apps/web/vite.config.ts"),
    preview: { host: "127.0.0.1", port: 0 },
  });
  const profile = path.join(output, "profile"),
    file = path.join(output, "generated.wa");
  const launch = async () => {
    app = await electron.launch({
      args: [path.join(root, "apps/desktop/main.cjs")],
      env: {
        ...process.env,
        WA_DESKTOP_DEV_URL: web.resolvedUrls.local[0],
        WA_DESKTOP_DEV_PROFILE: profile,
        WA_DESKTOP_TEST_MODE: "1",
      },
    });
    const p = await app.firstWindow();
    p.setDefaultTimeout(30000);
    return p;
  };
  let p = await launch();
  await expect(
    p.getByRole("heading", { name: "프로젝트", exact: true }),
  ).toBeVisible({ timeout: 60000 });
  await app.evaluate(({ dialog }, file) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
  }, file);
  await p.locator('summary[aria-label="프로젝트 추가"]').click();
  await p
    .getByRole("button", { name: "새 프로젝트 파일…", exact: true })
    .click();
  await expect(p.locator(".canvas-surface")).toBeVisible();
  const info = await p.evaluate(async () => {
    const r = (
      await window.workanythingPersonal.call("listProjectFiles", {})
    )[0];
    const ws = await window.workanythingPersonal.call("readPersonalWorkspace", {
      projectSession: r.session,
    });
    return { record: r, canvas: ws.canvases[0].id };
  });
  const connection = [
    "--local-owner",
    path.join(profile, "server"),
    "--personal-secret-file",
    path.join(profile, "personal-owner.key"),
    "--project-file",
    file,
  ];
  const personalRead = () =>
    cli(["context", "--canvas", info.canvas], null, connection);
  const taskItem = html("작업 필터", sources.tasks);
  await command(
    connection,
    null,
    info.canvas,
    (await personalRead()).revision,
    [{ type: "create", object: taskItem }],
  );
  await expect(surface(p, taskItem.id)).toBeVisible();
  await expect
    .poll(
      async () =>
        (await personalRead()).objects.find((o) => o.id === taskItem.id)?.data
          ?.htmlPreview?.sourceHash,
      { timeout: 30000 },
    )
    .toBe(sha(sources.tasks));
  await expect(
    surface(p, taskItem.id).locator(".html-object-auto-preview"),
  ).toHaveCount(0, { timeout: 30000 });
  await expect(p.locator(".save-status:visible")).toContainText(
    "이 기기에 저장됨",
  );
  const taskFrame = await play(p, taskItem.id);
  await expect(taskFrame.locator("#count")).toHaveText("6개 / 전체 6개");
  await taskFrame.getByLabel("검색", { exact: true }).fill("한국어");
  await expect(taskFrame.locator("#count")).toHaveText("1개 / 전체 6개");
  await taskFrame
    .getByRole("checkbox", { name: "완료: 한국어 검색 개선", exact: true })
    .press("Space");
  await taskFrame
    .getByRole("combobox", { name: "상태", exact: true })
    .selectOption("done");
  await expect(taskFrame.locator("#count")).toHaveText("1개 / 전체 6개");
  await taskFrame.getByLabel("검색", { exact: true }).fill("");
  await expect(taskFrame.locator("#count")).toHaveText("3개 / 전체 6개");
  await taskFrame.getByLabel("검색", { exact: true }).fill("없는 작업");
  await expect(taskFrame.locator("#empty")).toBeVisible();
  await taskFrame.getByRole("button", { name: "초기화", exact: true }).click();
  await expect(taskFrame.locator("#count")).toHaveText("6개 / 전체 6개");
  const search = taskFrame.getByLabel("검색", { exact: true });
  const cdp = await p.context().newCDPSession(p);
  await search.focus();
  await cdp.send("Input.imeSetComposition", {
    text: "한국",
    selectionStart: 2,
    selectionEnd: 2,
  });
  await cdp.send("Input.insertText", { text: "한국어" });
  await expect(search).toHaveValue("한국어");
  await expect(taskFrame.locator("#count")).toHaveText("1개 / 전체 6개");
  await search.fill("");
  await cdp.detach();
  mark(
    "Electron trusted Chromium IME composition/commit yields Korean search result (OS candidate window excluded)",
  );
  await search.focus();
  await search.dispatchEvent("compositionstart", { data: "" });
  await search.dispatchEvent("keydown", { key: "Escape", isComposing: true });
  await search.dispatchEvent("compositionend", { data: "한국어" });
  await expect(
    surface(p, taskItem.id).locator(".html-object-surface"),
  ).toHaveAttribute("data-html-input", "active");
  const isolation = await search.evaluate(async () => {
    let parentBlocked = false,
      storageBlocked = false,
      networkBlocked = false;
    try {
      void parent.document.body;
    } catch {
      parentBlocked = true;
    }
    try {
      localStorage.getItem("secret");
    } catch {
      storageBlocked = true;
    }
    try {
      await fetch("https://example.invalid/giu");
    } catch {
      networkBlocked = true;
    }
    return {
      parentBlocked,
      storageBlocked,
      networkBlocked,
      nodeAbsent: typeof window.require === "undefined",
      preloadAbsent: typeof window.workanythingPersonal === "undefined",
    };
  });
  assert.ok(Object.values(isolation).every(Boolean));
  evidence.isolation = isolation;
  mark(
    "Electron Korean search, status filter, keyboard toggle, empty/reset; synthetic IME Escape guard; opaque parent/storage/network isolation",
  );
  await escape(p);
  await command(
    connection,
    null,
    info.canvas,
    (await personalRead()).revision,
    [{ type: "patch", id: taskItem.id, changes: { width: 360, height: 300 } }],
  );
  await expect
    .poll(() => search.evaluate(() => innerWidth))
    .toBeLessThanOrEqual(360);
  assert.equal(
    await search.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
    false,
  );
  await p.getByRole("button", { name: "입력 시작", exact: true }).click();
  await search.hover();
  await p.mouse.wheel(0, 180);
  await expect.poll(() => search.evaluate(() => scrollY)).toBeGreaterThan(0);
  await escape(p);
  mark(
    "actual object resize, no horizontal overflow, scroll and double Escape return",
  );
  await p.screenshot({ path: path.join(output, "electron-tasks.png") });
  evidence.native = { file, canvas: info.canvas, object: taskItem.id };
  mark("agent tasks HTML → CLI selected .wa owner → actual Electron render");
  await app.close();
  app = null;
  p = await launch();
  await expect(
    p.getByRole("heading", { name: "프로젝트", exact: true }),
  ).toBeVisible();
  await p.locator(".local-project-home .project-file-open").first().click();
  await p.locator(".personal-recent-grid").getByRole("button").first().click();
  await expect(surface(p, taskItem.id)).toBeVisible();
  await expect(
    surface(p, taskItem.id).locator("iframe:not(.html-object-auto-preview)"),
  ).toHaveCount(0);
  const reopened = await personalRead();
  assert.equal(
    reopened.objects.find((o) => o.id === taskItem.id).text,
    sources.tasks,
  );
  const freshTask = await play(p, taskItem.id);
  await expect(freshTask.locator("#count")).toHaveText("6개 / 전체 6개");
  mark(".wa close/relaunch exact HTML source and explicit initial playback");
  await p.evaluate(() => {
    window.giuLifecycle = [];
    for (const type of ["fullscreenchange", "visibilitychange"])
      document.addEventListener(type, () =>
        window.giuLifecycle.push({
          type,
          fullscreen: !!document.fullscreenElement,
          visibility: document.visibilityState,
          at: performance.now(),
        }),
      );
  });
  await app.evaluate(({ BrowserWindow }) => {
    global.giuWindowEvents = [];
    for (const w of BrowserWindow.getAllWindows())
      for (const type of [
        "enter-html-full-screen",
        "leave-html-full-screen",
        "enter-full-screen",
        "leave-full-screen",
        "blur",
        "focus",
      ])
        w.on(type, () => global.giuWindowEvents.push(type));
  });
  await app.evaluate(({ app, BrowserWindow }) => {
    app.focus({ steal: true });
    BrowserWindow.getAllWindows()[0].focus();
  });
  await expect
    .poll(() =>
      app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].isFocused(),
      ),
    )
    .toBe(true);
  await p
    .getByRole("button", { name: "전체 화면으로 플레이", exact: true })
    .click();
  try {
    await expect
      .poll(() => p.evaluate(() => !!document.fullscreenElement))
      .toBe(true);
  } catch (error) {
    evidence.fullscreenDiagnostic = await p.evaluate(() => ({
      events: window.giuLifecycle,
      enabled: document.fullscreenEnabled,
      status: document.querySelector(".html-object-inspector")?.textContent,
    }));
    evidence.nativeFullscreen = await app.evaluate(({ BrowserWindow }) => ({
      events: global.giuWindowEvents,
      windows: BrowserWindow.getAllWindows().map((w) => ({
        focused: w.isFocused(),
        fullscreen: w.isFullScreen(),
        visible: w.isVisible(),
      })),
    }));
    throw error;
  }
  await expect
    .poll(
      () =>
        app.evaluate(() =>
          global.giuWindowEvents.includes("enter-full-screen"),
        ),
      { timeout: 15000 },
    )
    .toBe(true);
  await freshTask.getByLabel("검색", { exact: true }).click();
  await escape(p);
  await expect
    .poll(() => p.evaluate(() => document.fullscreenElement === null), {
      timeout: 15000,
    })
    .toBe(true);
  await expect
    .poll(
      () =>
        app.evaluate(() =>
          global.giuWindowEvents.includes("leave-full-screen"),
        ),
      { timeout: 15000 },
    )
    .toBe(true);
  mark("Electron fullscreen and double Escape return preserve generated UI");
  await p
    .locator(".html-object-inspector")
    .getByRole("button", { name: "중지", exact: true })
    .click();
  const timeoutSource =
    sources.tasks + "\n<script>window.requestAnimationFrame=()=>0;</script>";
  await command(
    connection,
    null,
    info.canvas,
    (await personalRead()).revision,
    replaceText(taskItem.id, sources.tasks, timeoutSource),
  );
  await expect(p.locator(".html-object-inspector")).toContainText(
    "시간이 초과",
    { timeout: 30000 },
  );
  assert.equal(
    (await personalRead()).objects.find((o) => o.id === taskItem.id).text,
    timeoutSource,
  );
  await expect(
    surface(p, taskItem.id).locator(".html-object-auto-preview"),
  ).toHaveCount(0);
  await p.getByRole("button", { name: "실행 취소", exact: true }).click();
  await expect
    .poll(
      async () =>
        (await personalRead()).objects.find((o) => o.id === taskItem.id).text,
    )
    .toBe(sources.tasks);
  mark(
    "controlled missing RAF preview response times out, releases frame and preserves source; undo restores generated original",
  );
  const errorSource =
    sources.tasks +
    '\n<script>throw new Error("GIU injected runtime failure");</script>';
  await command(
    connection,
    null,
    info.canvas,
    (await personalRead()).revision,
    replaceText(taskItem.id, sources.tasks, errorSource),
  );
  await p
    .locator(".html-object-inspector")
    .getByRole("button", { name: "실행", exact: true })
    .click();
  await expect(p.locator(".html-object-inspector")).toContainText(
    "GIU injected runtime failure",
  );
  await p
    .locator(".html-object-inspector")
    .getByRole("button", { name: "중지", exact: true })
    .click();
  await p.getByRole("button", { name: "실행 취소", exact: true }).click();
  await expect
    .poll(
      async () =>
        (await personalRead()).objects.find((o) => o.id === taskItem.id).text,
    )
    .toBe(sources.tasks);
  await play(p, taskItem.id);
  mark(
    "injected runtime error reported; stop/undo/restart recovers original UI and canvas remains usable",
  );
  const legacyCanvas = await p.evaluate(async () => {
    const project = await window.workanythingPersonal.call(
      "createPersonalProject",
      { title: "GIU 기존 개인 저장", projectSession: null },
    );
    return window.workanythingPersonal.call("createPersonalCanvas", {
      projectId: project.id,
      title: "GIU owner",
      projectSession: null,
    });
  });
  const ownerConnection = connection.slice(0, 4);
  const legacyState = await cli(
    ["context", "--canvas", legacyCanvas.id],
    null,
    ownerConnection,
  );
  const legacyObject = html("개인 owner 생성", sources.pricing);
  await command(ownerConnection, null, legacyCanvas.id, legacyState.revision, [
    { type: "create", object: legacyObject },
  ]);
  assert.equal(
    (
      await cli(["context", "--canvas", legacyCanvas.id], null, ownerConnection)
    ).objects.find((o) => o.id === legacyObject.id).text,
    sources.pricing,
  );
  assert.equal(
    (await personalRead()).objects.some((o) => o.id === legacyObject.id),
    false,
  );
  mark(
    "ordinary personal owner CLI supports HTML without project-file; selected .wa stays separate (storage check, not a second rendering claim)",
  );
  evidence.result = "pass";
} catch (error) {
  evidence.result = "fail";
  evidence.error = String(error.stack ?? error);
  const pages = [
    ...(browser?.contexts().flatMap((c) => c.pages()) ?? []),
    ...(app ? await app.windows() : []),
  ];
  for (const [i, p] of pages.entries())
    await p
      .screenshot({
        path: path.join(output, `failure-${i}.png`),
        timeout: 5000,
      })
      .catch(() => {});
  throw error;
} finally {
  await writeFile(
    path.join(output, "result.json"),
    JSON.stringify(evidence, null, 2),
  );
  console.log(`Evidence: ${output}`);
  if (app) await app.close().catch(() => {});
  await browser?.close();
  await stop();
  if (web) await new Promise((r) => web.httpServer.close(r));
}
