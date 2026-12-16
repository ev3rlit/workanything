// Production bundle, real Electron and the private Rust owner. Only native picker paths
// are supplied by this test. No input, output, connection or profile is reused.
import { _electron as electron, expect } from "@playwright/test";
import { preview, createServer } from "vite";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile, stat } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import assert from "node:assert/strict";
const exec = promisify(execFile),
  root = process.cwd();
const output = path.join(
  root,
  ".analysis",
  "canvas-ade",
  "electron-" + Date.now(),
);
const suite = process.env.WA_ADE_SUITE ?? "agent";
const channels = [
  "inspector",
  "reach",
  "cycles",
  "rewire",
  "motion",
  "architecture",
  "scenario",
  "code",
  "science",
  "timeline",
  "cluster",
  "devices",
  "pictures",
  "style",
  "art",
  "rules",
  "react",
  "channels",
  "extension",
  "usability",
  "quiet",
  "compose",
].includes(suite);
const title =
  suite === "react"
    ? "React · 반지름과 넓이"
    : channels
      ? "오브젝트 연결"
      : "달빛 정원 · 게임 개발";
await mkdir(output, { recursive: true, mode: 0o700 });
console.log(output);
const profile = path.join(output, "profile"),
  file = path.join(output, "Garden.wa"),
  wa = path.join(root, "target/debug/wa");
const hash = async (file) =>
  createHash("sha256")
    .update(await readFile(file))
    .digest("hex");
const dev = process.env.WA_ADE_DEV === "1";
const checks = [],
  errors = [],
  evidence = {
    at: new Date().toISOString(),
    platform: process.platform,
    arch: process.arch,
    node: process.version,
    web: dev ? "development" : "production",
    checks,
    errors,
    hashes: {},
  };
for (const f of [
  ...(dev ? [] : ["apps/web/dist/index.html"]),
  "target/debug/wa-server",
  "target/debug/wa",
])
  evidence.hashes[f] = await hash(f);
const config = {
  root: path.join(root, "apps/web"),
  configFile: path.join(root, "apps/web/vite.config.ts"),
};
const local = { host: "127.0.0.1", port: 0 };
// Electron loads pages through a gateway with its own ephemeral port.
// Match desktop-dev's direct loopback Vite channel, even with watching off.
const devPort = 19505;
const web = dev
  ? await createServer({
      ...config,
      server: {
        host: local.host,
        port: devPort,
        strictPort: true,
        watch: null,
        hmr: { host: local.host, port: devPort, protocol: "ws" },
      },
    })
  : await preview({ ...config, preview: local });
if (dev) await web.listen();
const owner = [
  "--local-owner",
  path.join(profile, "server"),
  "--personal-secret-file",
  path.join(profile, "personal-owner.key"),
  "--project-file",
  file,
];
const cli = async (...args) => {
  const { stdout } = await exec(wa, args, {
    maxBuffer: 32 * 1024 * 1024,
    timeout: 90000,
    env: {
      ...process.env,
      WA_CONFIG_HOME: path.join(output, "cli"),
      WA_TOKEN: undefined,
      WA_SERVER: undefined,
    },
  });
  const value = JSON.parse(stdout);
  assert.equal(value.ok, true);
  return value.result;
};
const mark = (text) => {
  checks.push(text);
  console.log(text);
};
const stored = async () => {
  if (!page || page.isClosed()) return;
  await expect
    .poll(
      () =>
        page.locator("[data-wa-save-state]").evaluateAll((nodes) => {
          const open = nodes.filter((n) => !n.closest("[hidden]"));
          if (open.length !== 1) return false;
          const state = JSON.parse(open[0].dataset.waSaveState);
          return (
            state.kind === "none" ||
            (state.kind === "document" &&
              state.mode === "personal" &&
              !state.pending &&
              state.localReady &&
              state.localStored &&
              !state.localError)
          );
        }),
      {
        timeout: 20000,
        intervals: [80, 160, 320, 750],
        message: "wait for the owner's save marker before closing Electron",
      },
    )
    .toBe(true);
};
let app, page, canvas;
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
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error")
      console.warn(
        m
          .text()
          .replace(/([?&]token=)[^&'\s]+/g, "$1[redacted]")
          .slice(0, 400),
      );
  });
  await expect(
    page.getByRole("heading", { name: "프로젝트", exact: true }),
  ).toBeVisible({ timeout: 60000 });
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setContentSize(1450, 950),
  );
};
const call = (action, payload = {}) =>
  page.evaluate(
    ({ action, payload }) => window.workanythingPersonal.call(action, payload),
    { action, payload },
  );
const read = () => cli(...owner, "canvas", "show", canvas);
const shot = async (name) => {
  const file = path.join(output, name + ".png");
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      document
        .getAnimations()
        .filter((animation) => {
          const duration = animation.effect?.getComputedTiming().endTime;
          return (
            Number.isFinite(duration) &&
            duration < 500 &&
            animation.playState === "running" &&
            animation.playbackRate > 0
          );
        })
        .map((animation) => animation.finished.catch(() => {})),
    );
  });
  await page.screenshot({ path: file, scale: "css" });
  evidence.hashes[name + ".png"] = await hash(file);
};
const button = (root, name) => root.getByRole("button", { name, exact: true });
const openProject = async () => {
  await page.locator(".local-project-home .project-file-open").first().click();
};
try {
  await launch();
  evidence.electron = await app.evaluate(() => process.versions.electron);
  await app.evaluate(({ dialog }, file) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
  }, file);
  await page.locator('summary[aria-label="프로젝트 추가"]').first().click();
  await button(page, "새 프로젝트 파일…").click();
  await expect(page.locator(".canvas-surface")).toBeVisible();
  const project = (await call("listProjectFiles"))[0];
  await button(page, "문서함으로").first().click();
  await button(page, "템플릿…").click();
  await button(page, title + "로 시작").click();
  const agent = page
    .locator(channels ? '[data-tool="parameter"]' : '[data-tool="agent"]')
    .first();
  await expect(agent).toBeVisible();
  const ws = await call("readPersonalWorkspace", {
    projectSession: project.session,
  });
  canvas = ws.canvases.find((c) => c.title.includes(title)).id;
  assert.ok(ws.canvases.length >= 2);
  const before = await read();
  const plan = before.objects.find((o) => o.kind === "markdown"),
    table = before.objects.find((o) => o.kind === "table");
  assert.ok(channels || (plan && table));
  const privateText = "PRIVATE-CANARY-" + randomUUID();
  const excluded = {
    kind: "sticky",
    id: randomUUID(),
    x: 100,
    y: channels ? 2900 : 720,
    width: 200,
    height: 120,
    title: "선택하지 않은 메모",
    text: privateText,
    data: {},
  };
  const commandFile = path.join(output, "create.json");
  // An automatic thumbnail may finish between reading the template and adding
  // the independent private canary. Never retry an edit of existing objects.
  let base = before;
  for (let attempt = 0; attempt < 3; attempt++) {
    assert.ok(!base.objects.some((o) => o.id === excluded.id));
    await writeFile(
      commandFile,
      JSON.stringify({
        protocolVersion: 1,
        schemaVersion: 1,
        expectedRevision: base.revision,
        idempotencyKey: randomUUID(),
        operations: [{ type: "create", object: excluded }],
      }),
    );
    try {
      await cli(...owner, "apply", "--canvas", canvas, "--input", commandFile);
      break;
    } catch (e) {
      if (attempt === 2 || !e.stdout?.includes('"REVISION_CONFLICT"')) throw e;
      base = await read();
    }
  }
  if (!channels)
    await expect(
      page.locator('[data-object-id="' + excluded.id + '"]'),
    ).toHaveCount(1, { timeout: 20000 });
  mark(
    "no-login .wa, two canvases, template and CLI edit through the same owner",
  );
  if (suite !== "agent") {
    const suites = {
      rewire: () => import("./ade-rewire-e2e.mjs"),
      motion: () => import("./ade-motion-e2e.mjs"),
      audit: () => import("./ade-audit-e2e.mjs"),
      journey: () => import("./ade-journey-e2e.mjs"),
      images: () => import("./ade-image-set-e2e.mjs"),
      structured: () => import("./ade-structured-e2e.mjs"),
      architecture: () => import("./ade-architecture-e2e.mjs"),
      levels: () => import("./ade-levels-e2e.mjs"),
      scenario: () => import("./ade-scenario-e2e.mjs"),
      code: () => import("./ade-code-e2e.mjs"),
      science: () => import("./ade-science-e2e.mjs"),
      probe: () => import("./ade-probe-e2e.mjs"),
      timeline: () => import("./ade-timeline-e2e.mjs"),
      cluster: () => import("./ade-devices-e2e.mjs"),
      devices: () => import("./ade-devices-e2e.mjs"),
      pictures: () => import("./ade-pictures-e2e.mjs"),
      style: () => import("./ade-style-e2e.mjs"),
      art: () => import("./ade-art-e2e.mjs"),
      designer: () => import("./ade-designer-e2e.mjs"),
      rules: () => import("./ade-rules-e2e.mjs"),
      field: () => import("./ade-field-e2e.mjs"),
      profile: () => import("./ade-profile-e2e.mjs"),
      window: () => import("./ade-window-e2e.mjs"),
      browser: () => import("./ade-browser-e2e.mjs"),
      react: () => import("./ade-react-e2e.mjs"),
      pty: () => import("./ade-pty-e2e.mjs"),
      api: () => import("./ade-live-api-e2e.mjs"),
      glsl: () => import("./ade-glsl-e2e.mjs"),
      sql: () => import("./ade-sql-e2e.mjs"),
      interfaces: () => import("./ade-interfaces-e2e.mjs"),
      prototype: () => import("./ade-prototype-e2e.mjs"),
      plan: () => import("./ade-plan-e2e.mjs"),
      paper: () => import("./ade-paper-e2e.mjs"),
      proof: () => import("./ade-proof-e2e.mjs"),
      math: () => import("./ade-math-e2e.mjs"),
      project: () => import("./ade-project-e2e.mjs"),
      branches: () => import("./ade-branches-e2e.mjs"),
      parallel: () => import("./ade-parallel-e2e.mjs"),
      analysis: () => import("./ade-analysis-e2e.mjs"),
      context: () => import("./ade-context-e2e.mjs"),
      catalog: () => import("./ade-catalog-e2e.mjs"),
      inspector: () => import("./ade-inspector-e2e.mjs"),
      reach: () => import("./ade-reach-e2e.mjs"),
      cycles: () => import("./ade-cycles-e2e.mjs"),
      model: () => import("./ade-model-e2e.mjs"),
      geometry: () => import("./ade-geometry-e2e.mjs"),
      export: () => import("./ade-export-e2e.mjs"),
      compose: () => import("./ade-compose-e2e.mjs"),
      documents: () => import("./ade-documents-e2e.mjs"),
      intelligence: () => import("./ade-intelligence-e2e.mjs"),
      generator: () => import("./ade-generator-e2e.mjs"),
      checks: () => import("./ade-checks-e2e.mjs"),
      usability: () => import("./ade-usability-e2e.mjs"),
      quiet: () => import("./ade-quiet-e2e.mjs"),
      extension: () => import("./ade-extension-e2e.mjs"),
      channels: () => import("./ade-channels-e2e.mjs"),
      game: () => import("./ade-game-e2e.mjs"),
      simulation: () => import("./ade-simulation-e2e.mjs"),
      history: () => import("./ade-history-e2e.mjs"),
      workflow: () => import("./ade-workflow-e2e.mjs"),
    };
    assert.ok(Object.hasOwn(suites, suite));
    const reopen = async () => {
      await stored();
      await app.close();
      app = undefined;
      await launch();
      await openProject();
      await page
        .locator(".personal-recent-grid")
        .getByRole("button", { name: new RegExp(title) })
        .first()
        .click();
      await expect(page.locator(".canvas-surface")).toBeVisible();
      await expect(page.locator(".canvas-surface .ade").first()).toBeAttached();
      await stored();
      return page;
    };
    const focus = async (id) => {
      const item = page.locator('[data-object-id="' + id + '"]').first();
      await expect
        .poll(async () => (await read()).objects.some((o) => o.id === id), {
          timeout: 20000,
        })
        .toBe(true);
      // The owner may acknowledge a command before the React client observes
      // it. Offscreen signal cards mount only after the layer-search jump.
      await expect
        .poll(
          async () => {
            await page.evaluate(
              (id) =>
                window.dispatchEvent(
                  new CustomEvent("workanything:reveal-object", {
                    detail: { id },
                  }),
                ),
              id,
            );
            return item.isVisible();
          },
          { timeout: 20000 },
        )
        .toBe(true);
      await item.dblclick({ position: { x: 43, y: 20 } });
      const panel = item.locator(".ade").first();
      await expect(panel).toHaveAttribute("data-zoom", "edit");
      return panel;
    };
    const apply = async (operations) => {
      const input = path.join(output, "edits-" + randomUUID() + ".json");
      await writeFile(
        input,
        JSON.stringify({
          protocolVersion: 1,
          schemaVersion: 1,
          expectedRevision: (await read()).revision,
          idempotencyKey: randomUUID(),
          operations,
        }),
      );
      return cli(...owner, "apply", "--canvas", canvas, "--input", input);
    };
    const saveTo = async (name) => {
      const target = path.join(output, name);
      await app.evaluate(
        ({ BrowserWindow }, target) =>
          BrowserWindow.getAllWindows()[0].webContents.session.once(
            "will-download",
            (_event, item) => {
              item.setSavePath(target);
            },
          ) && true,
        target,
      );
      return async () => {
        await expect
          .poll(
            async () => {
              try {
                return (await stat(target)).size;
              } catch {
                return 0;
              }
            },
            { timeout: 20000 },
          )
          .toBeGreaterThan(0);
        evidence.hashes[name] = await hash(target);
        return target;
      };
    };
    const add = async (tool, title) => {
      const known = (await read()).objects.map((o) => o.id);
      await button(page, "오브젝트 더 보기").first().click();
      const search = page.getByLabel("추가할 오브젝트 검색");
      await expect(search).toBeFocused();
      await search.fill(title);
      await button(page, title).first().click();
      const latest = async () =>
        (await read()).objects.find(
          (o) => o.data.ade?.tool === tool && !known.includes(o.id),
        );
      await expect.poll(async () => (await latest())?.id).toBeTruthy();
      return latest();
    };
    const test = await suites[suite]();
    await test.run({
      page,
      output,
      read,
      apply,
      add,
      focus,
      shot,
      button,
      mark,
      evidence,
      reopen,
      saveTo,
      cli,
      owner,
      canvas,
      call,
      file,
      project,
      app,
      privateText,
    });
    assert.deepEqual(errors, []);
    evidence.passed = true;
  } else {
    await page
      .getByRole("group", { name: "게임 밸런스 디자이너", exact: true })
      .dblclick({ position: { x: 42, y: 22 } });
    await button(agent, "역할 · 한도").click();
    await agent
      .getByLabel("모델 · 외부 도구")
      .fill("qwen2.5-0.5b-instruct-q4_k_m.gguf");
    await agent
      .getByRole("textbox", { name: "목표", exact: true })
      .fill("Compare HP and speed. Give two short sentences.");
    await button(agent, "입력 0").click();
    for (const item of [plan, table]) {
      await agent.getByLabel(item.title + " 읽기", { exact: true }).check();
      await agent
        .getByLabel(item.title + " 외부 전달", { exact: true })
        .check();
    }
    await agent.getByLabel(plan.title + " 수정 제안", { exact: true }).check();
    await shot("agent-selection");
    await button(agent, "전달 내용 검토").click();
    await agent
      .locator(".agent-summary summary")
      .filter({ hasText: "요청 JSON" })
      .click();
    const preview = agent.locator(".ade-packet");
    await expect(preview).toBeVisible();
    const reviewed = JSON.parse(await preview.textContent());
    const anchor = path.join(output, "request.json");
    await app.evaluate(({ BrowserWindow }, file) => {
      BrowserWindow.getAllWindows()[0].webContents.session.once(
        "will-download",
        (_event, item) => {
          item.setSavePath(file);
        },
      );
    }, anchor);
    await button(agent, "요청 파일").click();
    await expect
      .poll(
        async () => {
          try {
            return (await stat(anchor)).size;
          } catch {
            return 0;
          }
        },
        { timeout: 10000 },
      )
      .toBeGreaterThan(0);
    const raw = await readFile(anchor, "utf8"),
      request = JSON.parse(raw);
    assert.deepEqual(request, reviewed);
    assert.ok(
      !raw.includes(privateText) &&
        !raw.includes(excluded.id) &&
        !raw.includes(profile) &&
        !raw.includes("projectSession"),
    );
    assert.deepEqual(
      request.inputs.map((i) => i.id).sort(),
      [plan.id, table.id].sort(),
    );
    assert.match(request.inputs.find((i) => i.id === table.id).text, /1200/);
    const inspected = await cli("ade", "inspect", "--request", anchor);
    assert.deepEqual(inspected.request, request);
    evidence.request = {
      inputs: request.inputs.map((i) => ({ kind: i.kind, sha256: i.digest })),
      hash: inspected.requestHash,
    };
    mark(
      "reviewed bytes match real download and credential-free CLI input, private canary excluded",
    );
    const candidate = path.join(output, "candidate.json");
    await writeFile(
      candidate,
      JSON.stringify({
        text: "rejected",
        changes: [{ id: excluded.id, text: "out-of-scope" }],
      }),
    );
    await assert.rejects(
      cli("ade", "answer", "--request", anchor, "--input", candidate),
    );
    await button(agent, "수신 일시정지").click();
    await expect(button(agent, "수신 재개")).toBeVisible();
    await writeFile(
      candidate,
      JSON.stringify({
        text: "new plan",
        changes: [{ id: plan.id, text: plan.text + "\n\n새 검토" }],
      }),
    );
    const answer = await cli(
      "ade",
      "answer",
      "--request",
      anchor,
      "--input",
      candidate,
    );
    const responseFile = path.join(output, "response.json");
    await writeFile(responseFile, JSON.stringify(answer));
    const attach = [
      "ade",
      "attach",
      "--input",
      responseFile,
      "--canvas",
      canvas,
    ];
    const state = async () =>
      (await read()).objects.find((o) => o.id === request.agent).data.ade
        .runs?.[request.id];
    await expect.poll(async () => (await state())?.state).toBe("paused");
    await assert.rejects(cli(...owner, ...attach, "--accept"));
    await button(agent, "수신 재개").click();
    await expect.poll(async () => (await state())?.state).toBe("waiting");
    assert.equal((await state()).hash, inspected.requestHash);
    mark(
      "rejected ungranted proposal and paused response; resumed receipt matches SHA-256",
    );
    if (process.env.WA_ADE_MODEL_PORT) {
      const result = await cli(
        "--timeout",
        "60",
        "ade",
        "local",
        "--request",
        anchor,
        "--port",
        process.env.WA_ADE_MODEL_PORT,
        "--max-tokens",
        "256",
      );
      assert.ok(result.text.trim().length > 0);
      assert.equal(result.requestHash, inspected.requestHash);
      assert.equal(result.status, "complete");
      await writeFile(responseFile, JSON.stringify(result));
      evidence.model = {
        model: request.model,
        status: result.status,
        text: result.text,
      };
      mark("actual loopback model response, free-form quality not graded");
    } else evidence.model = "not run";
    const reviewedAnswer = await cli(...owner, ...attach);
    assert.equal(reviewedAnswer.applied, false);
    const result = await cli(...owner, ...attach, "--accept");
    await expect(button(agent, "결과 열기")).toBeVisible({ timeout: 20000 });
    await assert.rejects(cli(...owner, ...attach, "--accept"));
    const after = await read();
    assert.equal(after.objects.find((o) => o.id === plan.id).text, plan.text);
    assert.deepEqual(
      after.objects.find((o) => o.id === table.id).data.table,
      table.data.table,
    );
    assert.equal(
      after.objects.find((o) => o.id === result.objectId).text,
      reviewedAnswer.review.text,
    );
    assert.equal(
      after.objects.filter(
        (o) => o.kind === "connector" && o.data.toId === result.objectId,
      ).length,
      3,
    );
    mark(
      "separate reviewed result, three source edges, originals intact, duplicate refused",
    );
    await button(agent, "결과 열기").click();
    await shot("agent-result");
    await stored();
    await app.close();
    app = undefined;
    assert.ok((await stat(file)).size > 0);
    await launch();
    await openProject();
    await page
      .locator(".personal-recent-grid")
      .getByRole("button", { name: /달빛 정원/ })
      .first()
      .click();
    await expect(page.locator('[data-tool="agent"]').first()).toBeVisible();
    const reopened = await read();
    assert.equal(
      reopened.objects.find((o) => o.id === result.objectId).text,
      reviewedAnswer.review.text,
    );
    assert.equal(
      reopened.objects.find((o) => o.id === excluded.id).text,
      privateText,
    );
    assert.equal((await state()).state, "complete");
    mark(
      "Electron close, reopen .wa, readback result, receipt and excluded note",
    );
    assert.deepEqual(errors, []);
    evidence.passed = true;
  }
} catch (error) {
  evidence.passed = false;
  evidence.failure = String(error);
  await page
    ?.screenshot({ scale: "css", path: path.join(output, "failure.png") })
    .catch(() => {});
  if (page)
    await writeFile(
      path.join(output, "failure.txt"),
      (
        await page.locator("body").innerText({ timeout: 2000 }).catch(String)
      ).slice(0, 4200),
    );
  throw error;
} finally {
  if (app)
    try {
      await stored();
      await app.close();
    } catch (e) {
      evidence.passed = false;
      evidence.closeError = String(e).slice(0, 1000);
      process.exitCode = 1;
      // This isolated profile belongs to this test. An unattended native warning must
      // fail the run and leave the .wa and diagnostic files available for inspection.
      await app.evaluate(({ app }) => app.exit(1)).catch(() => {});
    }
  await web.close();
  await writeFile(
    path.join(output, "result.json"),
    JSON.stringify(evidence, null, 2) + "\n",
  );
}
