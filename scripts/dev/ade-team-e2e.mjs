// Production browser clients against a new server store. Assign WA_ADE_IMAGE
// to boot an independent Linux image instead of the local server executable.
import { chromium, expect as base } from "@playwright/test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { createWriteStream } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { tmpdir } from "node:os";
import { validateWebBuild } from "../../apps/web/build-ready.mjs";
import { join, resolve } from "node:path";
import { tool, wire } from "./ade-inputs.mjs";
import { teamReview } from "./ade-team-review.mjs";
import { teamTool } from "./ade-team-tools.mjs";
import { jump, teamHistory } from "./ade-team-history.mjs";

const expect = base.configure({ timeout: 18000 });
const exec = promisify(execFile);
const time = Date.now(),
  output = resolve(".analysis/canvas-ade/team-" + time),
  image = process.env.WA_ADE_IMAGE;
const name = "wa-ade-" + time + "-" + randomUUID().slice(0, 8);
const cli = resolve("target/debug/wa"),
  server = resolve("target/debug/wa-server");
const sourceWeb = resolve(process.env.WA_ADE_TEAM_WEB ?? "apps/web/dist");
let web;
const root = image ? "/data" : output,
  primary = join(root, "storage"),
  recovery = join(root, "restored"),
  backup = join(root, "backup");
const hash = (data) => createHash("sha256").update(data).digest("hex");
const meterBytes = await readFile(".analysis/canvas-ade/meter.json"),
  manifest = JSON.parse(meterBytes);
const port = await new Promise((ok, fail) => {
  const net = createServer().on("error", fail);
  net.listen(0, "127.0.0.1", () => {
    const port = net.address().port;
    net.close(() => ok(port));
  });
});
const origin = "http://127.0.0.1:" + port;
const checks = [],
  errors = [],
  outside = new Set();
const evidence = {
  at: new Date().toISOString(),
  client: process.platform + " " + process.arch,
  node: process.version,
  hosting: image ? "Docker" : "local",
  cli: hash(await readFile(cli)),
  meter: hash(meterBytes),
  web: "production",
  checks,
  errors,
  hashes: {},
  condition:
    "loopback, no artificial delay, two new isolated Chromium profiles, HTTP and WebSocket, CDP offline plus service restart, fresh data, no external AI",
};
const mark = (s) => {
  checks.push(s);
  console.log(s);
};
await mkdir(output, { recursive: true, mode: 0o700 });
console.log(output);
let child,
  browser,
  p,
  q,
  exited,
  runs = 0,
  container;
const docker = async (...args) =>
  (
    await exec("docker", args, { timeout: 120000, maxBuffer: 4000000 })
  ).stdout.trim();
const mount = ["--volume", name + ":/data"];
const start = async (data) => {
  runs++;
  const args = [
    "--bind",
    image ? "0.0.0.0:4780" : "127.0.0.1:" + port,
    "--data-dir",
    data,
    "--web-dir",
    image ? "/app/web" : web,
  ];
  if (image) {
    container = await docker(
      "run",
      "--rm",
      "--detach",
      "--name",
      name,
      ...mount,
      "--publish",
      "127.0.0.1:" + port + ":4780",
      image,
      ...args,
    );
    assert.match(container, /^[a-f0-9]{64}$/);
  } else {
    child = spawn(server, args, { stdio: ["ignore", "pipe", "pipe"] });
    const log = createWriteStream(join(output, "server-" + runs + ".log"), {
      flags: "wx",
      mode: 0o600,
    });
    child.stdout.pipe(log, { end: false });
    child.stderr.pipe(log, { end: false });
    exited = new Promise((ok, fail) => {
      child.once("exit", () => {
        log.end();
        ok();
      });
      child.once("error", fail);
    });
  }
  await expect
    .poll(
      () =>
        fetch(origin + "/api/health")
          .then((o) => o.status)
          .catch(() => 0),
      { timeout: 45000 },
    )
    .toBe(200);
  const index = await fetch(origin + "/");
  assert.ok(index.ok);
  const bytes = new Uint8Array(await index.arrayBuffer());
  if (evidence.index) assert.equal(hash(bytes), evidence.index);
  else evidence.index = hash(bytes);
};
const stop = async () => {
  if (container) {
    await docker("stop", "--time", "12", container);
    container = undefined;
  }
  if (!child) return;
  const current = child;
  child = undefined;
  if (current.exitCode === null) {
    current.kill("SIGTERM");
    const timeout = setTimeout(() => current.kill("SIGKILL"), 12000);
    try {
      await exited;
    } finally {
      clearTimeout(timeout);
    }
  }
};
const storage = async (...args) => {
  if (image)
    await docker("run", "--rm", "--network", "none", ...mount, image, ...args);
  else await exec(server, args, { timeout: 60000 });
};
async function api(route, user, data, allowed = true) {
  const response = await fetch(origin + "/api/" + route, {
    headers: {
      ...(user ? { Authorization: "Bearer " + user.token } : {}),
      ...(data ? { "Content-Type": "application/json" } : {}),
    },
    method: data ? "POST" : "GET",
    body: data ? JSON.stringify(data) : undefined,
  });
  if (!allowed) {
    assert.ok(
      [401, 403, 404].includes(response.status),
      "unexpected " + response.status + " " + route,
    );
    return;
  }
  if (!response.ok)
    throw Error(
      route +
        " " +
        response.status +
        " " +
        (await response.text()).slice(0, 300),
    );
  return response.json();
}
const wa = async (user, ...args) => {
  const { stdout } = await exec(cli, args, {
    maxBuffer: 8000000,
    timeout: 30000,
    env: {
      ...process.env,
      WA_SERVER: origin,
      WA_TOKEN: user.token,
      WA_CONFIG_HOME: join(output, "cli"),
    },
  });
  const result = JSON.parse(stdout);
  assert.equal(result.ok, true);
  return result.result;
};
const shot = async (page, file) => {
  const bytes = await page.screenshot({
    path: join(output, file + ".png"),
    scale: "css",
  });
  evidence.hashes[file + ".png"] = hash(bytes);
};
const obj = (page, item) =>
  page.locator('[data-object-id="' + item.id + '"]').first();
const btn = (scope, s) =>
  scope.getByRole("button", { name: s, exact: true }).first();
const enter = async (page, o) => {
  const target = obj(page, o);
  if (
    (await target.locator(".object-body[inert]").count()) ||
    !(await target.locator('.ade[data-zoom="edit"]').count())
  ) {
    await target.dblclick({ position: { x: 28, y: 25 } });
  }
};
const grant = async (page, line, mode = false) => {
  await page.evaluate(
    (id) =>
      window.dispatchEvent(
        new CustomEvent("workanything:reveal-object", { detail: { id } }),
      ),
    line.id,
  );
  await btn(page, "연결 설정").click();
  const menu = page.locator(".ade-wire-menu:popover-open");
  await btn(
    menu,
    mode ? "이 세션에서 변경 요청 허용" : "이 세션에서 데이터 전달 허용",
  ).click();
  if (await menu.isVisible()) await page.keyboard.press("Escape");
};
const ready = async (page) =>
  expect(page.locator(".save-status:visible").first()).toContainText(
    "팀 서버에 동기화됨",
  );
const offline = async (page) =>
  expect(page.locator(".save-status:visible").first()).toContainText(
    "오프라인",
  );
async function checkModel({
  page,
  canvas,
  owner,
  peer,
  project,
  request,
  fn,
  read,
}) {
  const model = "qwen2.5-0.5b-instruct-q4_k_m.gguf";
  const actor = tool("agent", "함수 검토", 1700, 100, {
    model,
    role: "수학 검토자",
    goal: "Describe the shape of the curve in one sentence.",
    criteria: "Use the input function.",
  });
  const canary = "NO-SHARE-" + randomUUID();
  const privateNote = {
    ...tool("agent", "비공개 메모", 1700, 800),
    kind: "markdown",
    data: { private: true },
    text: canary,
  };
  const hiddenProject = (await api("projects", owner, { title: canary }))
    .project;
  const other = (
    await api("projects/" + hiddenProject.id + "/canvases", owner, {
      title: canary,
    })
  ).canvas;
  await api("canvases/" + other.id, peer, undefined, false);
  await api(
    "canvases/" + canvas.id + "/commands",
    owner,
    request([actor, privateNote].map((object) => ({ type: "create", object }))),
  );
  // The command response can reach this client before its WebSocket change.
  await expect(obj(page, actor)).toBeAttached();
  await page.evaluate(
    (id) =>
      window.dispatchEvent(
        new CustomEvent("workanything:reveal-object", {
          detail: { id, open: true },
        }),
      ),
    actor.id,
  );
  await expect(obj(page, actor).locator(".ade").first()).toHaveAttribute(
    "data-zoom",
    "edit",
  );
  const panel = obj(page, actor).locator(".ade").first();
  await btn(panel, "역할 · 한도").click();
  const session = panel.getByLabel("이 기기의 외부 세션 주소");
  const link = panel.getByRole("link", { name: "외부 세션 열기" });
  await session.fill("https://user:pass@example.test/");
  await expect(link).toHaveCount(0);
  await expect(session).toHaveAttribute("aria-invalid", "true");
  const marker = randomUUID(),
    address = origin + "/api/health#session-" + marker;
  await session.fill(address);
  const opening = page.context().waitForEvent("page");
  await link.click();
  const chat = await opening;
  await chat.waitForURL(address);
  assert.equal(
    await chat.evaluate(() => window.opener === null && !document.referrer),
    true,
  );
  await chat.close();
  await page.bringToFront();
  const otherPanel = await jump(p, obj, actor);
  await btn(otherPanel, "역할 · 한도").click();
  await expect(otherPanel.getByLabel("이 기기의 외부 세션 주소")).toHaveValue(
    "",
  );
  await btn(panel, "입력 0").click();
  await panel.getByLabel("문맥 범위").selectOption("project");
  await expect(panel.getByLabel("비공개 메모 읽기")).toHaveCount(0);
  await expect(panel).not.toContainText(canary);
  await expect(
    panel.getByLabel("계산 · 반례 재현 읽기", { exact: true }),
  ).not.toBeChecked();
  for (const right of ["읽기", "외부 전달"])
    await panel
      .getByLabel(fn.title + " · 원본 " + right, { exact: true })
      .check();
  const hierarchy = page.getByRole("list", { name: "캔버스 하이어라키" });
  const cables = hierarchy.locator(".navigator-cables>button");
  await expect(cables).toHaveAttribute("aria-expanded", "false");
  await expect(
    hierarchy.getByRole("button", { name: "계산 · 반례 재현", exact: true }),
  ).toBeVisible();
  await expect(
    hierarchy.getByRole("button", { name: "계산 · 원본", exact: true }),
  ).toBeVisible();
  await shot(page, "team-compact-links");
  await cables.press("Enter");
  await expect(cables).toHaveAttribute("aria-expanded", "true");
  await expect(
    hierarchy.getByRole("button", {
      name: "입력 · 원본 → 계산 · 원본",
      exact: true,
    }),
  ).toBeVisible();
  await shot(page, "team-expanded-links");
  await cables.press("Enter");
  await shot(page, "team-same-title");
  await btn(panel, "전달 내용 검토").click();
  await expect(panel.locator(".agent-summary")).toBeVisible();
  await expect(panel.locator(".ade-packet")).not.toContainText(canary);
  const file = join(output, "reviewed.json");
  const downloaded = page.waitForEvent("download");
  await btn(panel, "요청 파일").click();
  await (await downloaded).saveAs(file);
  const raw = await readFile(file, "utf8");
  const input = JSON.parse(raw);
  assert.ok(
    !raw.includes(canary) &&
      !raw.includes(owner.token) &&
      !raw.includes(peer.token),
  );
  assert.ok(!raw.includes(marker));
  assert.deepEqual(
    input.inputs.map((i) => i.id),
    [fn.id],
  );
  assert.equal(input.scope, "project");
  assert.ok(input.inputs[0].text.includes("a*x^2"));
  const receipt = async () =>
    (await read()).objects.find((o) => o.id === actor.id).data.ade.runs?.[
      input.id
    ];
  await expect.poll(async () => (await receipt())?.actor).toBe(peer.user.id);
  const result = JSON.parse(
    (
      await exec(
        cli,
        [
          "--timeout",
          "60",
          "ade",
          "local",
          "--request",
          file,
          "--port",
          process.env.WA_ADE_MODEL_PORT,
          "--max-tokens",
          "130",
        ],
        {
          timeout: 75000,
          env: {
            ...process.env,
            WA_CONFIG_HOME: join(output, "model"),
            WA_SERVER: undefined,
            WA_TOKEN: undefined,
          },
        },
      )
    ).stdout,
  ).result;
  assert.equal(result.requestHash, (await receipt()).hash);
  assert.ok(result.text.trim());
  const path = join(output, "reviewed-response.json");
  await writeFile(path, JSON.stringify(result));
  const args = ["ade", "attach", "--canvas", canvas.id, "--input", path];
  await assert.rejects(wa(owner, ...args, "--accept"));
  assert.equal((await receipt()).state, "waiting");
  const review = await wa(peer, ...args);
  assert.equal(review.applied, false);
  assert.equal(review.review.text, result.text);
  const id = (await wa(peer, ...args, "--accept")).objectId;
  await expect(btn(panel, "결과 열기")).toBeVisible();
  assert.equal((await receipt()).outputHash, hash(result.text));
  const data = (await read()).objects;
  assert.equal(data.find((o) => o.id === id).text, result.text);
  assert.equal(data.find((o) => o.id === privateNote.id).text, canary);
  assert.ok(
    !JSON.stringify(data).includes(
      "127.0.0.1:" + process.env.WA_ADE_MODEL_PORT,
    ),
  );
  assert.ok(!JSON.stringify(data).includes(marker));
  mark(
    "session link stays in member profile, credential URL rejected, local test target has no opener/referrer and is absent from request and document",
  );
  evidence.optionalModel = {
    model,
    objectId: id,
    inputDigest: input.inputs[0].digest,
    requestHash: result.requestHash,
    resultHash: hash(result.text),
    wrongActorRejected: true,
  };
  await shot(page, "host-model");
  mark(
    "optional local model, collaborator project ACL and private object filtering, wrong actor denied, reviewed result synchronized without device endpoint",
  );
}
async function open(user, canvas, who, display = {}) {
  const context = await browser.newContext({
    viewport: { width: 1450, height: 930 },
    ...display,
    serviceWorkers: "block",
    storageState: {
      cookies: [],
      origins: [
        {
          origin,
          localStorage: [
            {
              name: "workanything.auth.v1",
              value: JSON.stringify({
                ...user,
                scope: "team",
                serverUrl: origin,
              }),
            },
          ],
        },
      ],
    },
  });
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.protocol === "http:" || url.protocol === "https:") {
      if (url.origin !== origin) {
        outside.add(url.hostname);
        return route.abort();
      }
    }
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(16000);
  page.on("pageerror", (e) => errors.push(who + " " + e.message));
  page.on("websocket", (ws) => {
    if (new URL(ws.url()).host !== new URL(origin).host)
      outside.add(new URL(ws.url()).hostname);
  });
  await page.goto(
    origin + "/#canvas=" + canvas.id + "&server=" + encodeURIComponent(origin),
  );
  await ready(page);
  return page;
}

try {
  if (image) {
    const meta = await docker(
      "image",
      "inspect",
      "--format",
      "{{.Id}} {{.Os}}/{{.Architecture}}",
      image,
    );
    evidence.image = meta;
    evidence.server = await docker(
      "run",
      "--rm",
      "--network",
      "none",
      "--entrypoint",
      "sha256sum",
      image,
      "/usr/local/bin/wa-server",
    );
    await docker(
      "volume",
      "create",
      "--label",
      "workanything.test=canvas-ade",
      name,
    );
  } else {
    evidence.server = hash(await readFile(server));
    // A restore launches a second server and a new browser. Pin both to the
    // same bundle even if a development build replaces dist in the meantime.
    web = await mkdtemp(join(tmpdir(), "wa-ade-browser-"));
    await cp(sourceWeb, web, {
      recursive: true,
      mode: constants.COPYFILE_FICLONE,
    });
    if (!process.env.WA_ADE_TEAM_WEB)
      evidence.bundle = (await validateWebBuild(web)).sha256;
    evidence.webIndex = hash(await readFile(join(web, "index.html")));
  }
  await start(primary);
  browser = await chromium.launch({ headless: true });
  evidence.browser = browser.version();
  const account = (name) =>
    api("register", null, {
      email: name + "-" + randomUUID() + "@ade.test",
      name,
      password: randomUUID() + "!3bA",
    });
  const [owner, peer] = await Promise.all([
    account("editor"),
    account("reviewer"),
  ]);
  const { project } = await api("projects", owner, { title: "오브젝트 협업" });
  const role = (role) =>
    api("projects/" + project.id + "/members", owner, {
      email: peer.user.email,
      role,
    });
  await role("editor");
  const { canvas } = await api("projects/" + project.id + "/canvases", owner, {
    title: "주파수와 측정값",
  });
  const path = "canvases/" + canvas.id;
  const read = () => api(path, owner);
  const doc = async (object) =>
    (await read()).objects.find((o) => o.id === object.id);
  await api("plugins", owner, manifest);
  const parameter = {
    ...tool("parameter", "입력", 120, 180, {
      value: 1.25,
      min: 0.25,
      max: 20,
      step: 0.05,
    }),
    width: 244,
    height: 132,
  };
  const fn = {
    ...tool("formula", "계산", 465, 180, {
      formula: "a * x",
      from: 0,
      to: 5,
      count: 101,
    }),
    width: 280,
    height: 148,
  };
  const plot = { ...tool("metric", "궤적", 840, 130), width: 320, height: 235 };
  const ext = {
    ...tool("metric", "환산", 465, 455),
    kind: "plugin:" + manifest.id,
    width: 280,
    height: 206,
    data: {
      pluginId: manifest.id,
      pluginVersion: manifest.packageVersion,
      factor: 2,
    },
  };
  const metric = {
    ...tool("metric", "측정값", 840, 461),
    width: 300,
    height: 190,
  };
  const input = wire(parameter, "value", ext, "reading"),
    out = wire(ext, "scaled", metric, "value"),
    command = wire(
      parameter,
      "set",
      ext,
      "apply",
      "command",
      "wa.set-number/v1",
    );
  const initial = [
    parameter,
    fn,
    plot,
    ext,
    metric,
    wire(parameter, "value", fn, "a"),
    wire(fn, "samples", plot, "series", "state", "wa.series/v1"),
    input,
    out,
    command,
  ];
  const request = (operations) => ({
    protocolVersion: 1,
    schemaVersion: 1,
    idempotencyKey: randomUUID(),
    operations,
  });
  await api(
    path + "/commands",
    owner,
    request(initial.map((object) => ({ type: "create", object }))),
  );
  const scope = await wa(owner, "ade", "channels", "--canvas", canvas.id);
  assert.equal(scope.links.length, 5);
  assert.ok(!JSON.stringify(scope).includes("a * x"));
  if (
    process.env.WA_ADE_RESPONSIVE === "1" ||
    process.env.WA_ADE_DENSITY === "1"
  ) {
    const prepare = async (objects) => {
      const { canvas } = await api(
        "projects/" + project.id + "/canvases",
        owner,
        { title: "도구 보기" },
      );
      await api(
        "canvases/" + canvas.id + "/commands",
        owner,
        request(objects.map((object) => ({ type: "create", object }))),
      );
      return canvas;
    };
    const lookup = async (c, item) =>
      (await api("canvases/" + c.id, owner)).objects.find(
        (o) => o.id === item.id,
      );
    if (process.env.WA_ADE_RESPONSIVE === "1") {
      const { responsive } = await import("./ade-responsive.mjs");
      await responsive({
        open,
        owner,
        canvas,
        parameter,
        fn,
        plot,
        obj,
        btn,
        doc,
        read,
        shot,
        evidence,
        mark,
        prepare,
        lookup,
      });
    }
    if (process.env.WA_ADE_DENSITY === "1") {
      const { density } = await import("./ade-density.mjs");
      await density({
        wire,
        open,
        owner,
        prepare,
        obj,
        doc: lookup,
        mark,
        shot,
        evidence,
      });
    }
  }
  [p, q] = await Promise.all([
    open(owner, canvas, "owner"),
    open(peer, canvas, "member"),
  ]);
  const clients = [p, q];
  const view = (page) =>
    obj(page, ext).frameLocator("iframe").frameLocator("#renderer");
  const reading = (page) => view(page).locator("output");
  const display = (page) => obj(page, metric).locator(".signal-metric");
  const result = (page) => display(page).locator("output");
  const pathOf = (page) => obj(page, plot).locator(".signal-plot path").last();
  const knob = (page) => obj(page, parameter).locator('input[type="range"]');
  const formula = (page) => obj(page, fn).getByLabel("함수 식");
  const writeFormula = async (page, expression) => {
    if (!(await formula(page).isVisible())) await enter(page, fn);
    await formula(page).fill(expression);
    await btn(obj(page, fn), "함수 적용").click();
    await expect(obj(page, fn).locator(".ade-error")).toHaveCount(0);
    if (
      await page
        .locator(".save-status:visible")
        .first()
        .innerText()
        .then((t) => t.includes("오프라인"))
    ) {
      await expect(obj(page, fn)).toContainText("재연결 대기");
    } else await expect(obj(page, fn).getByRole("alert")).toHaveCount(0);
  };
  for (const page of clients) {
    await expect(pathOf(page)).toBeVisible();
    await expect(reading(page)).toHaveText("—");
    await expect(display(page)).toHaveAttribute("data-status", "denied");
  }
  const baseline = await pathOf(p).getAttribute("d");
  await Promise.all([enter(p, parameter), enter(q, fn)]);
  await Promise.all([knob(p).press("ArrowRight"), writeFormula(q, "sin(a*x)")]);
  await expect
    .poll(async () => [
      (await doc(parameter)).data.ade.value,
      (await doc(fn)).data.ade.formula,
    ])
    .toEqual([1.3, "sin(a*x)"]);
  await expect
    .poll(async () => await pathOf(q).getAttribute("d"))
    .not.toBe(baseline);
  await expect
    .poll(async () => await pathOf(p).getAttribute("d"))
    .toEqual(await pathOf(q).getAttribute("d"));
  await btn(p, "실행 취소").click();
  await expect
    .poll(async () => [
      (await doc(parameter)).data.ade.value,
      (await doc(fn)).data.ade.formula,
    ])
    .toEqual([1.25, "sin(a*x)"]);
  await btn(p, "다시 실행").click();
  await expect
    .poll(async () => (await doc(parameter)).data.ade.value)
    .toBe(1.3);
  mark(
    "two authenticated browser contexts edited the input and function concurrently, converged on the plot; one author's undo preserved the other edit",
  );
  await grant(p, input);
  await grant(p, out);
  await expect(result(p)).toHaveText("2.6");
  await expect(reading(q)).toHaveText("—");
  await expect(display(q)).toHaveAttribute("data-status", "denied");
  // The same channel ID is edited in place. Earlier session approvals must not
  // follow a new endpoint, even when an undo later restores the old endpoint.
  const focusWire = async (page, line) => {
    await page.evaluate(
      (id) =>
        window.dispatchEvent(
          new CustomEvent("workanything:reveal-object", { detail: { id } }),
        ),
      line.id,
    );
    await expect(btn(page, "출력 옮기기")).toBeVisible();
  };
  await focusWire(p, input);
  await btn(p, "출력 옮기기").press("Enter");
  const menu = p.locator(".ade-wire-menu:popover-open");
  await menu.getByRole("button", { name: /계산.*마지막 값/ }).click();
  await expect.poll(async () => (await doc(input)).data.fromId).toBe(fn.id);
  await expect(reading(p)).toHaveText("—");
  await expect(reading(q)).toHaveText("—");
  await focusWire(q, input);
  await btn(q, "연결 설정").click();
  const peerMenu = q.locator(".ade-wire-menu:popover-open");
  await expect(peerMenu.locator("strong")).toContainText("계산");
  await expect(btn(peerMenu, "이 세션에서 데이터 전달 허용")).toBeVisible();
  await shot(q, "team-rewired");
  await q.keyboard.press("Escape");
  await btn(p, "실행 취소").click();
  await expect
    .poll(async () => (await doc(input)).data.fromId)
    .toBe(parameter.id);
  await btn(q, "연결 설정").click();
  await expect(peerMenu.locator("strong")).toContainText("입력");
  await q.keyboard.press("Escape");
  await expect(reading(p)).toHaveText("—");
  await expect(reading(q)).toHaveText("—");
  await grant(p, input);
  await expect(result(p)).toHaveText("2.6");
  await expect(reading(q)).toHaveText("—");
  mark(
    "same-ID rewire propagated to the second editor, both sessions denied delivery after swap and undo until the owner explicitly granted the original endpoint again",
  );
  await enter(p, ext);
  await expect(view(p).getByRole("button")).toBeHidden();
  const factor = view(p).getByLabel("배율", { exact: true });
  await factor.fill("2.5");
  await factor.press("Enter");
  await factor.blur();
  await expect.poll(async () => (await doc(ext)).data.factor).toBe(2.5);
  await expect(result(p)).toHaveText("3.25");
  await expect(view(q).getByLabel("배율 미리보기")).toHaveText("× 2.5");
  await writeFormula(q, "cos(a*x)");
  await expect
    .poll(async () => (await doc(fn)).data.ade.formula)
    .toBe("cos(a*x)");
  await btn(p, "실행 취소").click();
  await expect
    .poll(async () => [
      (await doc(ext)).data.factor,
      (await doc(fn)).data.ade.formula,
    ])
    .toEqual([2, "cos(a*x)"]);
  await expect(result(p)).toHaveText("2.6");
  await btn(p, "다시 실행").click();
  await expect(result(p)).toHaveText("3.25");
  await grant(p, command, true);
  await enter(p, ext);
  await view(p).getByRole("button").click();
  await expect
    .poll(async () => (await doc(parameter)).data.ade.value)
    .toBe(3.25);
  await expect(knob(q)).toHaveValue("3.25");
  await expect(result(p)).toHaveText("8.125");
  await expect(reading(q)).toHaveText("—");
  await shot(p, "team-sender");
  await shot(q, "team-receiver");
  mark(
    "package fields and edits synchronized, grants and sampled output stayed local, independent undo, redo and explicit command verified",
  );
  const openReview = async () => {
    await q.evaluate(
      (id) =>
        window.dispatchEvent(
          new CustomEvent("workanything:reveal-object", { detail: { id } }),
        ),
      metric.id,
    );
    await btn(display(q), "권한 검토").click();
    const region = q.getByRole("region", { name: "권한 검토" });
    await expect(region.getByRole("button", { name: /허용/ })).toHaveCount(2);
    await expect(
      region.getByRole("button", { name: /apply|변경/ }),
    ).toHaveCount(0);
    return region;
  };
  const review = await openReview();
  await review.getByRole("button", { name: /value → reading/ }).click();
  await expect(reading(q)).not.toHaveText("—");
  await expect(result(q)).toHaveCount(0);
  await shot(q, "team-review-data");
  await review.getByRole("button", { name: /scaled → value/ }).click();
  await expect(result(q)).toHaveText("8.125");
  await expect(review).toBeVisible();
  await q.context().setOffline(true);
  await offline(q);
  await expect(result(q)).toHaveCount(0);
  await expect(review).toHaveCount(0);
  await expect(btn(display(q), "권한 검토")).toHaveCount(0);
  await writeFormula(q, "cos(a*x)+x");
  await shot(q, "team-offline");
  await enter(p, parameter);
  await knob(p).press("ArrowRight");
  await expect
    .poll(async () => (await doc(parameter)).data.ade.value)
    .toBe(3.3);
  assert.equal((await doc(fn)).data.ade.formula, "cos(a*x)");
  await q.context().setOffline(false);
  await ready(q);
  await expect
    .poll(async () => (await doc(fn)).data.ade.formula)
    .toBe("cos(a*x)+x");
  await expect(knob(q)).toHaveValue("3.3");
  await expect(display(q)).toHaveAttribute("data-status", "denied");
  await expect(result(p)).toHaveText("8.25");
  await expect
    .poll(async () => await pathOf(p).getAttribute("d"))
    .toEqual(await pathOf(q).getAttribute("d"));
  mark(
    "offline formula merged with online slider, stale value cleared, old access not reused",
  );
  const fresh = await openReview();
  await expect(fresh.locator('[aria-pressed="true"]')).toHaveCount(0);
  await fresh.getByRole("button", { name: /value → reading/ }).click();
  await fresh.getByRole("button", { name: /scaled → value/ }).click();
  await expect(result(q)).toHaveText("8.25");
  await expect(fresh).toBeVisible();
  await role("viewer");
  await expect(q.locator(".role-pill:visible").first()).toContainText(
    "보기 전용",
  );
  await expect(knob(q)).toBeDisabled();
  await expect(result(q)).toHaveCount(0);
  await expect(fresh).toHaveCount(0);
  await expect(btn(display(q), "권한 검토")).toHaveCount(0);
  await expect(result(p)).toHaveText("8.25");
  mark(
    "metric review displayed two data directions and no command, discarded grants and the open menu on loss of connectivity or edit rights; independent owner retained the current value",
  );
  const lockedTools = await read();
  await q.locator(".canvas-surface").focus();
  await q.keyboard.press("ControlOrMeta+k");
  const search = q.getByRole("dialog", { name: "명령 검색", exact: true });
  await search.getByLabel("명령 검색어").fill("함수");
  const option = search.getByRole("option", { selected: true });
  await expect(option).toBeDisabled();
  await expect(option).toContainText("함수 추가");
  await expect(
    search.getByText("읽기 전용에서는 수정할 수 없습니다", { exact: true }),
  ).toHaveCount(1);
  await expect(option).toHaveAccessibleDescription(
    "읽기 전용에서는 수정할 수 없습니다",
  );
  await expect(search.getByRole("option").last()).toHaveAccessibleDescription(
    "읽기 전용에서는 수정할 수 없습니다",
  );
  await q.keyboard.press("Enter");
  await expect(search).toBeVisible();
  await shot(q, "viewer-commands");
  await q.keyboard.press("Escape");
  await expect(search).toBeHidden();
  assert.deepEqual((await read()).objects, lockedTools.objects);
  mark(
    "command search disabled matching ADE creation on live viewer downgrade; Enter did not alter the document",
  );
  await expect(reading(q)).toHaveText("—");
  await api(
    path + "/commands",
    peer,
    request([
      { type: "patch", id: parameter.id, changes: { title: "거부되어야 함" } },
    ]),
    false,
  );
  await assert.rejects(
    wa(
      peer,
      "ade",
      "connect",
      "--canvas",
      canvas.id,
      "--source",
      fn.id,
      "--output",
      "last",
      "--target",
      metric.id,
      "--input",
      "value",
      "--mode",
      "state",
      "--contract",
      "wa.number/v1",
      "--revision",
      (await read()).revision,
    ),
  );
  await role("none");
  await expect(q.locator(".workspace-access-restricted")).toBeVisible();
  await expect(obj(q, ext)).toHaveCount(0);
  await api(path, peer, undefined, false);
  await assert.rejects(wa(peer, "ade", "channels", "--canvas", canvas.id));
  assert.equal((await doc(parameter)).title, "입력");
  await shot(q, "team-revocation");
  mark(
    "live downgrade cleared access and blocked changes; revocation hid the document and rejected peer REST and CLI requests",
  );
  await stop();
  await offline(p);
  await writeFormula(p, "a*x^2");
  await start(primary);
  await ready(p);
  await expect.poll(async () => (await doc(fn)).data.ade.formula).toBe("a*x^2");
  await expect(display(p)).toHaveAttribute("data-status", "denied");
  await api(path, peer, undefined, false);
  await role("editor");
  await q.reload();
  await ready(q);
  await expect(knob(q)).toHaveValue("3.3");
  await expect(display(q)).toHaveAttribute("data-status", "denied");
  mark(
    "stopped and restarted owner, merged in-flight edits, retained denial until explicit re-grant",
  );
  await teamHistory({
    expect,
    api,
    btn,
    obj,
    shot,
    ready,
    mark,
    owner,
    p,
    q,
    fn,
    parameter,
    knob,
    writeFormula,
    doc,
    path,
    read,
    request,
    evidence,
    hash,
    enter,
  });
  await teamReview({
    expect,
    p,
    q,
    api,
    path,
    request,
    owner,
    peer,
    read,
    obj,
    btn,
    shot,
    mark,
    evidence,
  });
  await teamTool({
    p,
    q,
    expect,
    api,
    path,
    owner,
    request,
    doc,
    read,
    shot,
    obj,
    btn,
    role,
    mark,
    evidence,
    hash,
  });
  if (process.env.WA_ADE_MODEL_PORT)
    await checkModel({
      page: q,
      canvas,
      owner,
      peer,
      project,
      request,
      fn,
      read,
    });
  const authored = (await read()).objects;
  const normalize = (o) =>
    JSON.stringify(
      [...o].sort((a, b) => a.id.localeCompare(b.id)),
      (_, v) =>
        v && typeof v === "object" && !Array.isArray(v)
          ? Object.fromEntries(
              Object.keys(v)
                .sort()
                .map((k) => [k, v[k]]),
            )
          : v,
    );
  evidence.documentSha256 = hash(normalize(authored));
  assert.ok(!normalize(authored).includes("8.125"));
  await Promise.all(clients.map((page) => page.context().close()));
  p = q = undefined;
  await stop();
  await storage("--data-dir", primary, "backup", "--output", backup);
  await storage("--data-dir", recovery, "restore", "--input", backup);
  await start(recovery);
  assert.equal(
    hash(normalize((await read()).objects)),
    evidence.documentSha256,
  );
  if (evidence.optionalModel) {
    const { objectId, resultHash } = evidence.optionalModel;
    assert.equal(hash((await doc({ id: objectId })).text), resultHash);
    mark(
      "the same local-model result survived backup into a fresh store without any subsequent AI call",
    );
  }
  assert.equal(
    hash(
      (await doc({ id: evidence.timeline.failure })).data.ade.payload.content,
    ),
    evidence.timeline.digest,
  );
  p = await open(peer, canvas, "restored");
  await expect(knob(p)).toHaveValue("3.3");
  await expect(view(p).getByLabel("배율 미리보기")).toHaveText("× 2.5");
  await expect(result(p)).toHaveCount(0);
  await grant(p, input);
  await grant(p, out);
  await expect(result(p)).toHaveText("8.25");
  await shot(p, "team-restored");
  const generated = await jump(p, obj, { id: evidence.generator.id });
  await expect(
    generated.getByRole("slider", { name: "성장률", exact: true }),
  ).toHaveValue("1.25");
  await expect(generated.locator("output[data-value]").first()).toHaveText(
    Math.round(100 * (5 / 4) ** 99).toLocaleString("ko-KR"),
  );
  mark(
    "stopped backup restored to a fresh store, same object SHA-256, new browser reactivated installed renderer only on grant",
  );
  assert.deepEqual(errors, []);
  assert.deepEqual([...outside], []);
  evidence.passed = true;
} finally {
  if (!evidence.passed) {
    if (p && !p.isClosed()) await shot(p, "failed-owner").catch(() => {});
    if (q && !q.isClosed()) await shot(q, "failed-peer").catch(() => {});
  }
  await browser?.close();
  await stop();
  if (web) await rm(web, { recursive: true, force: true });
  if (image && evidence.passed) await docker("volume", "rm", name);
  evidence.externalRequests = [...outside];
  evidence.launches = runs;
  await writeFile(
    join(output, "result.json"),
    JSON.stringify(evidence, null, 2) + "\n",
  );
}
