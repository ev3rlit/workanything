import { _electron as electron, expect } from "@playwright/test";
import assert from "node:assert/strict";
import { examples, editTemplate, replayEdits } from "./template-edits.mjs";
import { preview } from "vite";
import { buildSolstice } from "./solstice-build.mjs";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile, copyFile } from "node:fs/promises";
import { promisify } from "node:util";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const root = process.cwd();
const exec = promisify(execFile);
const sha = async (file) =>
  createHash("sha256")
    .update(await readFile(file))
    .digest("hex");
const output = path.join(root, ".analysis/solstice/run-" + Date.now());
const profile = path.join(output, "profile");
const mode = process.env.WA_TASK_ARGS?.trim() || "canvas";
const file = path.join(
  output,
  mode === "templates" ? "Studio.wa" : "천문항.wa",
);
if (mode !== "templates") assert.equal(process.platform, "darwin");
const measuring = ["soak", "performance", "video", "trace"].includes(mode);
assert(["canvas", "packaged", "templates"].includes(mode) || measuring);
await mkdir(output, { recursive: true, mode: 0o700 });
console.log(output);
let app, page, canvas, web, executablePath;
let cliPath = path.join(
  root,
  "target/debug",
  process.platform === "win32" ? "wa.exe" : "wa",
);
const errors = [];
const evidence = {
  at: new Date().toISOString(),
  mode,
  hashes: {},
  checks: [],
  errors,
};
const mark = (msg) => {
  console.log(msg);
  evidence.checks.push(msg);
};
const title = "천문항";
const linked = "황혼과 렌더링 지표";
const gallery = "네 시점";
const node = () => page.locator('[data-ade="solstice"]:visible').first();
const screen = () => node().locator("canvas[data-solstice]");
const surface = () => page.locator(".canvas-surface:visible");
const button = (name) =>
  page.getByRole("button", { name, exact: true }).first();
const call = (key, args = {}) =>
  page.evaluate(
    ([k, p]) => window.workanythingPersonal.call(k, p),
    [key, args],
  );
const cli = async (...args) => {
  const { stdout } = await exec(
    cliPath,
    [
      "--local-owner",
      path.join(profile, "server"),
      "--personal-secret-file",
      path.join(profile, "personal-owner.key"),
      "--project-file",
      file,
      ...args,
    ],
    {
      timeout: 45000,
      maxBuffer: 16 * 1024 * 1024,
      env: {
        ...process.env,
        WA_CONFIG_HOME: path.join(output, "cli"),
        WA_TOKEN: undefined,
        WA_SERVER: undefined,
      },
    },
  );
  const data = JSON.parse(stdout);
  assert(data.ok);
  return data.result;
};
const read = () => cli("canvas", "show", canvas);
const shot = async (name) => {
  const target = path.join(output, name + ".png");
  await page.screenshot({ path: target, scale: "css" });
  evidence.hashes[name + ".png"] = await sha(target);
  return target;
};
const openCanvas = async (name) => {
  await page
    .locator(".personal-recent-grid button")
    .filter({ hasText: name })
    .first()
    .click({ timeout: 35000 });
  await expect(surface()).toBeVisible();
};
const rename = async (name) => {
  await page.locator(".canvas-title:visible").click();
  const titleInput = page.getByRole("textbox", { name: "이름", exact: true });
  await titleInput.fill(name);
  await titleInput.press("Enter");
  await expect(page.locator(".canvas-title:visible")).toHaveText(name);
};
async function brightness(file, target = screen()) {
  const box = await target.boundingBox();
  const region = Object.fromEntries(
    Object.entries(box).map(([k, n]) => [k, Math.round(n)]),
  );
  return app.evaluate(
    ({ nativeImage }, { region, file }) => {
      const image = nativeImage
        .createFromPath(file)
        .crop(region)
        .resize({ width: 80, height: 45 });
      const pixels = image.toBitmap();
      let light = 0;
      for (let k = 0; k < pixels.length; k += 4)
        light +=
          0.0722 * pixels[k] + 0.7152 * pixels[k + 1] + 0.2126 * pixels[k + 2];
      return Math.round((4 * light) / pixels.length);
    },
    { region, file },
  );
}
async function apply(objects) {
  const before = await read();
  const input = path.join(output, randomUUID() + ".json");
  await writeFile(
    input,
    JSON.stringify({
      protocolVersion: 1,
      schemaVersion: 1,
      expectedRevision: before.revision,
      idempotencyKey: randomUUID(),
      operations: objects.map((object) => ({ type: "create", object })),
    }),
  );
  await cli("apply", "--canvas", canvas, "--input", input);
}
async function newCanvas(name) {
  await button("문서함으로").click();
  await button("새 캔버스").click();
  await expect(surface()).toBeVisible();
  await rename(name);
  const project = (await call("listProjectFiles"))[0];
  const ws = await call("readPersonalWorkspace", {
    projectSession: project.session,
  });
  canvas = ws.canvases.find((c) => c.title === name).id;
  await stored();
}
const block = (tool, title, x, y, width, height, z, settings = {}) => ({
  id: randomUUID(),
  kind: "ade",
  title,
  x,
  y,
  width,
  height,
  z,
  color: "#ffffff",
  text: "",
  contentVersion: 1,
  data: { ade: { namespace: "workanything.ade.v1", tool, ...settings } },
});
async function makeLightingStudy() {
  await newCanvas(linked);
  const level = block("solstice", "천문항 · 3D 레벨", 235, 128, 688, 387, 2);
  const dusk = block("parameter", "황혼", -14, 267, 200, 110, 1, {
    min: 0,
    max: 1,
    value: 0.5,
    step: 0.01,
  });
  const gpu = block("metric", "Metal GPU", 978, 117, 288, 197, 3);
  const rate = block("metric", "프레임 제출률", 978, 340, 288, 197, 4);
  await apply([dusk, level, gpu, rate]);
  const routes = [
    [dusk, level, "value", "dusk"],
    [level, gpu, "gpu", "value"],
    [level, rate, "fps", "value"],
  ];
  for (const [source, target, output, input] of routes) {
    const doc = await read();
    const next = await cli(
      "ade",
      "connect",
      "--canvas",
      canvas,
      "--source",
      source.id,
      "--target",
      target.id,
      "--input",
      input,
      "--output",
      output,
      "--mode",
      "state",
      "--contract",
      "wa.number/v1",
      "--revision",
      String(doc.revision),
    );
    assert.notEqual(next.revision, doc.revision);
    assert.equal((await read()).revision, next.revision);
  }
  const { links } = await cli("ade", "channels", "--canvas", canvas);
  assert.equal(links.length, 3);
  for (const [from, to, output, input] of routes) {
    assert(
      links.some(
        (l) =>
          l.source === from.id &&
          l.target === to.id &&
          l.input === input &&
          l.output === output &&
          l.contract === "wa.number/v1" &&
          l.mode === "state",
      ),
    );
  }
  mark(
    "CLI created the scene graph and listed the three saved wa.number/v1 links",
  );
  await expect(screen()).toHaveAttribute("data-live", "true", {
    timeout: 20000,
  });
  await expect(
    page.locator('.signal-metric[data-status="connected"]:visible'),
  ).toHaveCount(2, { timeout: 10500 });
  const slider = page.getByRole("slider", { name: "황혼" });
  await slider.press("Home");
  await expect(slider).toHaveValue("0");
  await delay(1300);
  const day = await brightness(await shot("study-day"));
  await slider.press("End");
  await expect(slider).toHaveValue("1");
  await delay(1400);
  const night = await brightness(await shot("study-night"));
  evidence.study = { day, night };
  assert(day > night + 30, "Dusk input must affect the rendered pixels");
  const fields = page.locator(".signal-metric:visible output");
  const samples = [];
  for (let i = 0; i < 6; i++) {
    await delay(530);
    const values = await fields.allTextContents();
    const field = (unit) =>
      Number.parseFloat(values.find((v) => v.endsWith(unit)));
    assert(field("ms") > 0 && field("fps") > 0);
    samples.push({ gpu: field("ms"), fps: field("fps") });
  }
  evidence.study.samples = samples;
  await page.mouse.move(140, 720);
  await shot("study");
  const storedValue = async () =>
    (await read()).objects.find((o) => o.id === dusk.id).data.ade.value;
  await expect.poll(storedValue).toBe(1);
  console.log(evidence.study);
  mark(
    "Second canvas with live dusk input, separate Metal GPU and submission-rate metrics",
  );
  await stored();
  await button("문서함으로").click();
  await openCanvas(title);
  await expect(screen()).toHaveAttribute("data-live", "true");
}

const shots = [
  ["overlook", "언덕", -20.3, 39, 0],
  ["orrery", "천문대", 2, 14, 1],
  ["bay", "해협", -19.4, 15, 0],
  ["lighthouse", "등대", -10, 34, 1],
];
async function galleryReady(expected = shots.map((item) => item.slice(2))) {
  const live = page.locator("canvas[data-solstice][data-live]:visible");
  await expect(live).toHaveCount(expected.length, { timeout: 18000 });
  // Match screen positions with independent native replies. Four active
  // canvases displaying one duplicated frame should fail this check.
  const ids = await live.evaluateAll((list) =>
    list
      .map((item) => ({
        id: item.dataset.solstice,
        x: item.getBoundingClientRect().left,
        y: item.getBoundingClientRect().top,
      }))
      .sort((a, b) => a.y - b.y || a.x - b.x)
      .map((item) => item.id),
  );
  await expect
    .poll(() =>
      app.evaluate(
        (_, ids) =>
          ids.map((id) => {
            const f = globalThis.solsticeEvents.findLast(
              (f) => f.id === id && f.event === "frame",
            );
            return f
              ? [+f.eye[0].toFixed(1), +f.eye[2].toFixed(1), f.view[8]]
              : null;
          }),
        ids,
      ),
    )
    .toEqual(expected);
}
async function templates() {
  await launch();
  await createProject();
  const list = async () => {
    const [project] = await call("listProjectFiles");
    const { canvases } = await call("readPersonalWorkspace", {
      projectSession: project.session,
    });
    return canvases;
  };
  const initial = await list();
  assert.equal(initial.length, 1);
  assert.equal((await cli("canvas", "show", initial[0].id)).objects.length, 0);
  const created = new Map();
  const lighting = "레벨 조명";
  const release = "출시 일정과 비용";
  const ready = async (light) => {
    for (const name of ["overlook", "bridge"]) {
      await expect(
        surface().locator('canvas[data-harbor="' + name + '"][data-live]'),
      ).toHaveAttribute("data-dusk", String(light), { timeout: 30000 });
    }
    await expect(surface().locator("canvas[data-solstice]")).toHaveCount(0);
    assert.equal(await app.evaluate(() => globalThis.solsticeEvents.length), 0);
  };
  const metric = () =>
    surface()
      .getByRole("group", { name: "작업일", exact: true })
      .getByLabel("현재 값");
  const add = async (name, count) => {
    await button("문서함으로").click();
    await button("템플릿…").click();
    await expect(page.locator(".role-choice")).toHaveCount(6);
    if (!created.size) {
      await page.mouse.move(6, 6);
      await expect
        .poll(() =>
          page
            .locator(".role-choice img")
            .evaluateAll((imgs) =>
              imgs.every((img) => img.complete && img.naturalWidth > 0),
            ),
        )
        .toBe(true);
      await shot("templates");
    }
    await button(name + " 캔버스 만들기").click();
    await expect(page.locator(".canvas-title:visible")).toHaveText(name);
    await expect(surface().locator(".canvas-object")).toHaveCount(count);
    await stored();
    const item = (await list()).find((c) => c.title === name);
    assert(item);
    created.set(name, item.id);
    const { objects } = await cli("canvas", "show", item.id);
    assert.equal(
      objects.filter((o) => o.kind !== "connector" && o.kind !== "canvas-info")
        .length,
      count,
    );
    return item.id;
  };
  await add("플레이 테스트", 5);
  await expect(page.getByRole("slider", { name: "이동 속도" })).toHaveValue(
    "3.2",
  );
  await add("밸런스 실험", 3);
  await expect(surface().locator(".trial-inputs")).toContainText("1230");
  for (const [name, n] of [
    ["반응형 화면", 2],
    ["예약 흐름", 3],
  ]) {
    await add(name, n);
    for (const screen of await surface().locator(".object-ui-design").all()) {
      await expect(
        screen
          .frameLocator("iframe")
          .getByRole("heading", { name: "잔향", exact: true }),
      ).toBeVisible();
    }
  }
  await add(release, 5);
  await expect(metric()).toHaveText("16 일");
  const id = await add(lighting, 7);
  const scenes = (await cli("canvas", "show", id)).objects
    .map((object) => object.data?.ade)
    .filter((data) => data?.renderer === "three");
  assert.equal(scenes.length, 2);
  for (const { levelSource } of scenes) {
    assert.equal(levelSource.version, 1);
    assert.equal(Object.keys(levelSource.files).length, 14);
    assert.equal(JSON.parse(levelSource.files["settings.json"]).exposure, 1);
    assert.match(levelSource.files["renderer.ts"], /createHarbor/);
    assert.match(levelSource.files["grade.ts"], /gl_FragColor/);
    assert.ok(levelSource.files["camera.ts"].length);
  }
  mark("Read both editable level source sets from the project via CLI");
  mark(
    "Created six canvases via the desktop gallery and read each back with the project CLI",
  );
  const { links } = await cli("ade", "channels", "--canvas", id);
  assert.equal(links.length, 10);
  assert.equal(new Set(links.map((l) => l.target)).size, 2);
  assert.equal(new Set(links.map((l) => l.source)).size, 5);
  for (const key of ["dusk", "clouds", "wind", "fog", "lights"]) {
    const connected = links.filter((l) => l.input === key);
    assert.equal(new Set(connected.map((l) => l.target)).size, 2);
    assert.equal(new Set(connected.map((l) => l.source)).size, 1);
  }
  // The only non-template canvas is the empty one created by the new
  // project dialog above. Remove it through this temporary project's owner.
  const [project] = await call("listProjectFiles");
  await call("deletePersonalCanvas", {
    id: initial[0].id,
    projectSession: project.session,
  });
  await app.close();
  app = undefined;
  const sample = path.join(output, "sample", "Studio.wa");
  await mkdir(path.dirname(sample));
  await copyFile(file, sample);
  evidence.hashes["Studio.wa"] = await sha(sample);
  // Keep the distributable sample at the gallery defaults. Exercise edits
  // on the separate working copy, including a restart in a different profile.
  await launch(true, release);
  for (const name of examples) {
    await button("문서함으로").click();
    await button("템플릿…").click();
    await button(name + "로 시작").click();
    await expect(page.locator(".canvas-title:visible")).toHaveText(name);
    await stored();
    const item = (await list()).find((c) => c.title === name);
    assert(item);
    created.set(name, item.id);
  }
  await app.close();
  app = undefined;
  const collection = path.join(output, "sample", "Templates.wa");
  await copyFile(file, collection);
  evidence.hashes["Templates.wa"] = await sha(collection);
  await launch(true, release);
  await expect(metric()).toHaveText("16 일");
  await page.getByRole("slider", { name: "투입 인원" }).press("Home");
  await expect(metric()).toHaveText("25 일");
  await stored();
  await button("문서함으로").click();
  await openCanvas(lighting);
  const slider = page.getByRole("slider", { name: "황혼" });
  await expect(slider).toHaveValue("0.35");
  const sampleLighting = async (key, value, name) => {
    await slider.press(key);
    await expect(slider).toHaveValue(String(value));
    await ready(value);
    await stored();
    const img = await shot(name);
    const live = surface().locator("canvas[data-harbor][data-live]");
    return Promise.all([
      brightness(img, live.nth(0)),
      brightness(img, live.nth(1)),
    ]);
  };
  const day = await sampleLighting("Home", 0, "templates-day");
  const dusk = await sampleLighting("End", 1, "templates-dusk");
  evidence.light = { day, dusk };
  for (const i of [0, 1])
    assert(
      day[i] > dusk[i] + 30,
      "Each Three.js viewport must respond to its input",
    );
  mark(
    "Two Three.js cameras responded to the saved lighting input in captured pixels without native frame events",
  );
  // An agent writes a revision-guarded data patch. The owner keeps control
  // of the run decision and of each signal grant on this device.
  const before = await cli("canvas", "show", id);
  const overlook = before.objects.find((o) => o.data?.ade?.view === "overlook");
  const changes = structuredClone(overlook.data);
  const files = changes.ade.levelSource.files;
  files["settings.json"] = JSON.stringify({
    ...JSON.parse(files["settings.json"]),
    tint: [0.1, 0.5, 1],
  });
  evidence.agentEdits = [await editTemplate(cli, output, id)];
  const after = await cli("canvas", "show", id);
  assert.notEqual(after.revision, before.revision);
  for (const obj of before.objects)
    assert.deepEqual(
      after.objects.find((o) => o.id === obj.id)?.data,
      obj.id === overlook.id ? changes : obj.data,
    );
  const runEdited = async () => {
    const level = surface()
      .locator('[data-ade="solstice"]')
      .filter({ has: page.getByRole("status") });
    await expect(level).toContainText("수정된 소스", { timeout: 25000 });
    await expect(surface().locator("canvas[data-live]")).toHaveCount(1);
    await level.click();
    await expect(button("레벨 소스")).toHaveCount(0);
    await button("레벨 실행").click();
    await expect(
      surface().locator('canvas[data-harbor="overlook"][data-live]'),
    ).toHaveAttribute("data-dusk", "0.35", { timeout: 30000 });
    await expect(
      surface().locator('canvas[data-harbor="bridge"][data-live]'),
    ).toHaveAttribute("data-dusk", "1");
  };
  await runEdited();
  await shot("templates-agent");
  await button("문서함으로").click();
  for (const target of created.values()) {
    if (target !== id)
      evidence.agentEdits.push(await editTemplate(cli, output, target));
  }
  assert.equal(new Set(evidence.agentEdits).size, 11);
  assert.equal(await sha(collection), evidence.hashes["Templates.wa"]);
  mark("Applied isolated CLI edits and read back all eleven gallery templates");
  mark(
    "A CLI agent changed only the overlook. The user started it without an editor or a rebuild",
  );
  await app.close();
  app = undefined;
  await launch(true, lighting, path.join(output, "second-profile"));
  const all = await list();
  assert.equal(all.length, created.size);
  for (const [title, id] of created)
    assert(all.some((c) => c.id === id && c.title === title));
  await runEdited();
  await shot("templates-fresh");
  for (const level of await surface().locator("canvas[data-harbor]").all())
    await expect(level).toBeInViewport({ ratio: 0.99, timeout: 3500 });
  await expect(page.getByRole("slider", { name: "황혼" })).toHaveValue("1");
  await button("문서함으로").click();
  await openCanvas(release);
  await expect(metric()).toHaveText("25 일");
  await shot("templates-reopened");
  for (const [name, n] of [
    ["플레이 테스트", 5],
    ["밸런스 실험", 3],
    ["반응형 화면", 2],
    ["예약 흐름", 3],
  ]) {
    await button("문서함으로").click();
    await openCanvas(name);
    if (name === "플레이 테스트") {
      await expect(page.getByRole("slider", { name: "이동 속도" })).toHaveValue(
        "4.2",
      );
    } else if (name === "밸런스 실험") {
      await expect(surface().locator(".trial-inputs")).toContainText("1255");
    } else {
      for (const screen of await surface().locator(".object-ui-design").all()) {
        await expect(
          screen.frameLocator("iframe").getByRole("heading", {
            name: name === "예약 흐름" ? "오후의 잔향" : "새벽의 잔향",
            exact: true,
          }),
        ).toBeVisible();
      }
    }
    const nodes = surface().locator(".canvas-object");
    await expect(nodes).toHaveCount(n);
    for (const item of await nodes.all())
      await expect(item).toBeInViewport({ ratio: 0.99 });
    await stored();
  }
  await button("문서함으로").click();
  await expect(button("템플릿…")).toBeVisible();
  await stored();
  assert.equal(await sha(sample), evidence.hashes["Studio.wa"]);
  mark(
    "A fresh Electron profile found eleven canvases and recovered the edits in all six role workspaces",
  );
  await replayEdits(page, expect, openCanvas, shot);
  await stored();
  assert.equal(await sha(collection), evidence.hashes["Templates.wa"]);
  mark(
    "Rendered five edited examples, ran both games, and completed four groups of 40 trials",
  );
}
async function makeGallery() {
  await newCanvas(gallery);
  await apply(
    shots.map(([view, label], i) =>
      block(
        "solstice",
        label,
        54 + 586 * (i % 2),
        4 + 332 * Math.floor(i / 2),
        560,
        315,
        i + 1,
        { view },
      ),
    ),
  );
  await galleryReady();
  await page.mouse.move(158, 103);
  await shot("views");
  const original = await read();
  await node().dblclick();
  await expect(screen()).toBeFocused();
  await page.keyboard.press("5");
  await expect
    .poll(() =>
      app.evaluate(
        () =>
          globalThis.solsticeEvents.findLast((f) => f.width === 1920)?.eye[1],
      ),
    )
    .toBe(32);
  await page.keyboard.press("Escape");
  await stored();
  assert.deepEqual((await read()).objects, original.objects);
  mark(
    "Saved four distinct opening views and kept local camera movement out of the project",
  );
  await button("문서함으로").click();
  await openCanvas(title);
  await expect(screen()).toHaveAttribute("data-live", "true");
}

function frameSummary(events) {
  const frames = events.filter((e) => e.event === "frame");
  const stats = {};
  for (const width of new Set(frames.map((e) => e.width))) {
    const items = frames.filter((e) => e.width === width).slice(1);
    if (items.length < 2) continue;
    const p = (name, f) =>
      Number(
        items
          .map((e) => e[name])
          .sort((a, b) => a - b)
          [Math.floor((items.length - 1) * f)].toFixed(3),
      );
    stats[width] = {
      count: items.length,
      gpuMs: p("gpuMs", 0.5),
      elapsedP50: p("elapsed", 0.5),
      elapsedP95: p("elapsed", 0.95),
      metalMax: Math.max(...items.map((e) => e.allocatedBytes)),
    };
  }
  return stats;
}
async function launch(open = false, first = title, userData = profile) {
  app = await electron.launch({
    executablePath,
    args: [
      ...(executablePath ? [] : [path.join(root, "apps/desktop")]),
      ...(open ? [file] : []),
    ],
    env: {
      ...process.env,
      WA_DESKTOP_DEV_URL: web?.resolvedUrls.local[0],
      WA_DESKTOP_DEV_PROFILE: userData,
      WA_DESKTOP_TEST_PROFILE: userData,
      WA_DESKTOP_TEST_MODE: "1",
    },
  });
  app.process().stderr.on("data", (buf) => {
    const msg = buf.toString();
    if (/solstice|error|warning|webgpu/i.test(msg))
      console.warn(msg.slice(0, 550));
  });
  await app.evaluate(() => {
    const events = [];
    globalThis.solsticeEvents = events;
    process
      .getBuiltinModule("node:diagnostics_channel")
      .subscribe("workanything.solstice.frame", (sample) => {
        if (events.length < 12000) events.push(sample);
      });
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(14000);
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  page.on("console", (m) => {
    if (m.type() === "error") console.warn(m.text().slice(0, 550));
  });
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setContentSize(1440, 900),
  );
  if (open) {
    await openCanvas(first);
    await expect(surface()).toBeVisible();
  } else {
    await expect(
      page.getByRole("heading", { name: "프로젝트", exact: true }),
    ).toBeVisible({ timeout: 60000 });
  }
  const info = await app.evaluate(({ app, BrowserWindow }) => {
    const view = BrowserWindow.getAllWindows()[0].webContents;
    const gpu = app.getGPUFeatureStatus();
    return {
      electron: process.versions.electron,
      platform: process.platform,
      webgl: gpu.webgl,
      webgpu: gpu.webgpu,
      compositing: gpu.gpu_compositing,
      sandbox: view.getLastWebPreferences().sandbox,
      packaged: app.isPackaged,
    };
  });
  console.log(info);
  assert.equal(info.packaged, !!executablePath);
  assert.equal(info.sandbox, true);
  evidence.desktop = info;
  if (mode === "templates") return;
  assert.equal(info.webgpu, "enabled");
  assert(
    await page.evaluate(
      () => typeof window.workanythingSolstice?.draw === "function",
    ),
  );
}
async function createProject() {
  await app.evaluate(({ dialog }, file) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
  }, file);
  await page.locator('summary[aria-label="프로젝트 추가"]').first().click();
  await button("새 프로젝트 파일…").click();
  await expect(surface()).toBeVisible();
  const project = (await call("listProjectFiles"))[0];
  const ws = await call("readPersonalWorkspace", {
    projectSession: project.session,
  });
  canvas = ws.canvases[0].id;
}
async function create() {
  await createProject();
  await rename(title);
  await button("오브젝트 더 보기").click();
  const search = page.getByLabel("추가할 오브젝트 검색");
  await search.fill("C++ 3D");
  await button("천문항 · 3D 레벨").click();
  await expect(node()).toBeVisible();
  console.log(await node().boundingBox());
  await expect(screen()).toHaveAttribute("data-live", "true");
  await page.keyboard.press("Escape");
  await page.mouse.click(190, 130);
  await delay(600);
  evidence.day = await brightness(await shot("canvas"));
  mark("Palette created a live native object in a new personal .wa");
}
async function stored() {
  await expect
    .poll(() =>
      page.locator("[data-wa-save-state]").evaluateAll((nodes) => {
        const active = nodes.filter((el) => !el.closest("[hidden]"));
        if (active.length !== 1) return false;
        const s = JSON.parse(active[0].dataset.waSaveState);
        return (
          s.kind === "none" ||
          (s.kind === "document" &&
            s.mode === "personal" &&
            !s.pending &&
            s.localStored &&
            s.localReady &&
            !s.localError)
        );
      }),
    )
    .toBe(true);
}
async function explore() {
  await node().dblclick();
  await expect(screen()).toBeFocused();
  await expect(screen()).toHaveAttribute("width", "1920");
  await page.keyboard.press("n");
  await delay(2400);
  evidence.night = await brightness(await shot("evening"));
  assert(evidence.day > evidence.night + 30);
  await page.keyboard.press("Escape");
  await node().click();
  await button("전체 화면").click();
  await expect(
    page.locator('[data-tool="solstice"][data-zoom="full"]'),
  ).toBeVisible();
  await expect(screen()).toBeFocused();
  await delay(550);
  evidence.focusWidth = await screen().evaluate((el) => el.width);
  await page.keyboard.press("4");
  await delay(650);
  await shot("orrery");
  await page.keyboard.press("n");
  await page.keyboard.press("2");
  await page.keyboard.down("w");
  await delay(2000);
  await page.keyboard.up("w");
  await delay(500);
  await shot("bridge");
  const walk = await app.evaluate(() =>
    globalThis.solsticeEvents.filter((e) => e.view?.[12] === 1).at(-1),
  );
  assert(
    walk?.eye[2] < 30,
    "A held W must actually move the view down the bridge",
  );
  const box = await screen().boundingBox();
  await page.mouse.move(box.x + 380, box.y + 380);
  await page.mouse.down();
  await page.mouse.move(box.x + 482, box.y + 420, { steps: 9 });
  await page.mouse.up();
  await page.mouse.wheel(0, -250);
  await delay(700);
  const rotated = await app.evaluate(() => globalThis.solsticeEvents.at(-1));
  assert(rotated.view[3] - walk.view[3] > 0.06);
  assert(rotated.view[6] < walk.view[6] - 4);
  await page.keyboard.press("r");
  await page.keyboard.press("p");
  await delay(1550);
  const fly = await app.evaluate(() => globalThis.solsticeEvents.at(-1));
  assert(fly.view[12] === -1 && fly.eye[2] < 38.8);
  await page.keyboard.press("r");
  await delay(300);
  await shot("home");
  mark(
    "Pointer, wheel and automatic flight changed actual Metal eye, direction and FOV",
  );
  await page.keyboard.press("Escape");
  await delay(350);
  await page.keyboard.press("Escape");
  await page.mouse.click(90, 140);
  await expect(screen()).toHaveAttribute("width", "1280");
  mark("Edit, night, full screen, orrery, walk and escape");
}
try {
  if (mode === "packaged" || measuring) {
    executablePath = JSON.parse(
      (
        await exec(process.execPath, ["scripts/dev/desktop.mjs", "latest"], {
          maxBuffer: 100 * 1024 * 1024,
        })
      ).stdout,
    ).executable;
    const resources = path.resolve(
      path.dirname(executablePath),
      "../Resources",
    );
    cliPath = path.join(resources, "bin/wa");
    for (const f of [
      "bin/wa",
      "bin/wa-server",
      "bin/solstice.node",
      "web/index.html",
      "web/offline-shell.json",
    ]) {
      evidence.hashes[f] = await sha(path.join(resources, f));
    }
  } else {
    if (mode !== "templates")
      evidence.hashes["solstice.node"] = await sha(buildSolstice());
    web = await preview({
      root: path.join(root, "apps/web"),
      configFile: path.join(root, "apps/web/vite.config.ts"),
      preview: { host: "127.0.0.1", port: 0 },
    });
  }
  if (mode === "templates") {
    evidence.hashes["offline-shell.json"] = await sha(
      path.join(root, "apps/web/dist/offline-shell.json"),
    );
    await templates();
  } else if (measuring) {
    const study = await import("./solstice-measure.mjs");
    if (mode === "performance" || mode === "trace")
      await study.standalone({
        root,
        output,
        evidence,
        mark,
        sha,
        feedback: mode === "trace",
      });
    await copyFile(path.join(root, "examples/solstice/Solstice.wa"), file);
    assert.equal(
      await sha(file),
      await sha(path.join(root, "examples/solstice/Solstice.wa")),
    );
    evidence.hashes["Solstice.wa"] = await sha(file);
    await launch(true);
    await expect(screen()).toHaveAttribute("data-live", "true", {
      timeout: 15000,
    });
    await study[mode]({
      page,
      app,
      node,
      screen,
      shot,
      mark,
      evidence,
      output,
      button,
      openCanvas,
      galleryReady,
      gallery,
    });
  } else {
    await launch();
    await create();
    await explore();
    await stored();
    const initial = await read();
    assert.equal(initial.objects.length, 1);
    assert.equal(initial.objects[0].data.ade.tool, "solstice");
    const home = canvas;
    await makeLightingStudy();
    await makeGallery();
    canvas = home;
    await stored();
    const events = await app.evaluate(() =>
      globalThis.solsticeEvents.splice(0),
    );
    evidence.notes = frameSummary(events);
    await writeFile(path.join(output, "frames.json"), JSON.stringify(events));
    await app.close();
    app = undefined;
    await copyFile(file, path.join(output, "Solstice.wa"));
    evidence.hashes["Solstice.wa"] = await sha(
      path.join(output, "Solstice.wa"),
    );
    await launch(true);
    await expect(screen()).toHaveAttribute("data-live", "true");
    const reopened = await read();
    assert.deepEqual(reopened.objects, initial.objects);
    await delay(650);
    await shot("reopen");
    mark("Saved and independently reopened the same .wa object");
    await button("문서함으로").click();
    await openCanvas(linked);
    await expect(
      page.locator('.signal-metric[data-status="connected"]:visible'),
    ).toHaveCount(2, { timeout: 10000 });
    await expect(page.getByRole("slider", { name: "황혼" })).toHaveValue("1");
    mark(
      "Both signal links and the saved lighting input resumed after restarting Electron",
    );
    await button("문서함으로").click();
    await openCanvas(gallery);
    await galleryReady();
    await page.mouse.move(155, 86);
    await delay(1200);
    await shot("reopened-views");
    mark(
      "Four assigned opening cameras and their light settings survived the restart",
    );
  }
  assert.deepEqual(errors, []);
} catch (e) {
  if (page && !page.isClosed()) {
    console.warn((await page.locator("body").innerText()).slice(0, 550));
    await shot("failure").catch(() => {});
  }
  throw e;
} finally {
  await app?.close();
  await web?.close();
  await writeFile(
    path.join(output, "results.json"),
    JSON.stringify(evidence, null, 2) + "\n",
  );
}
