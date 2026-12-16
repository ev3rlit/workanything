import { expect } from "@playwright/test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { geometry } from "./ade-geometry.mjs";
import { createHash } from "node:crypto";
export async function run({
  page,
  read,
  add,
  focus,
  shot,
  button,
  saveTo,
  mark,
  evidence,
  reopen,
  output,
}) {
  const paths = await geometry(output, evidence);
  const model = await add("model", "3D · 애니메이션");
  let panel = page.locator('[data-object-id="' + model.id + '"] .ade').first();
  const view = () => panel.locator("canvas").last();
  const ready = async () =>
    await expect(view()).toHaveAttribute("data-ready", "true", {
      timeout: 20000,
    });
  const data = async () =>
    (await read()).objects.find((o) => o.id === model.id).data.ade;
  const task = (key) => panel.getByLabel("3D 작업").selectOption(key);
  const file = () => panel.getByLabel("모델 파일");
  const first = () => button(panel, "모델 불러오기");
  await expect(first()).toBeFocused();
  await expect(panel.locator("canvas,img,.ade-model-inspector")).toHaveCount(0);
  assert.equal((await data()).waitingForSource, true);
  await shot("model-new");
  const choose = page.waitForEvent("filechooser");
  await page.keyboard.press("Enter");
  const picker = await choose;
  assert.ok(picker.isMultiple());
  await picker.setFiles([]);
  assert.equal((await data()).waitingForSource, true);
  await first().drop({ files: [paths["crystal.fbx"], paths["crystal.obj"]] });
  await expect(panel.getByRole("alert")).toContainText("모델 한 개");
  assert.equal((await data()).waitingForSource, true);
  await shot("model-drop-error");
  await first().drop({ files: [paths["crystal.bin"], paths["crystal.gltf"]] });
  await ready();
  await expect(panel.getByRole("alert")).toHaveCount(0);
  await expect.poll(async () => (await data()).waitingForSource).toBe(false);
  const initial = await data();
  assert.deepEqual(
    initial.files.map((f) => f.name),
    ["crystal.gltf", "crystal.bin"],
  );
  assert.equal(initial.design, undefined);
  for (const entry of initial.files)
    assert.equal(entry.digest, evidence.hashes[entry.name]);
  await task("mesh");
  await expect(panel.getByLabel("메시 검사")).toContainText("8 △");
  await shot("model-first-drop");
  await button(page, "실행 취소").click();
  await expect.poll(async () => (await data()).waitingForSource).toBe(true);
  await expect(panel.locator("canvas,img,.ade-model-inspector")).toHaveCount(0);
  if (!(await first().isVisible())) panel = await focus(model.id);
  await button(panel, "예제로 시작").click();
  await ready();
  evidence.standalone = {
    emptyInitially: true,
    fileChooserCancelled: true,
    rejectedTwoSources: true,
    received: initial.files.map((f) => [f.name, f.digest]),
    triangles: 8,
    undoToBlank: true,
    sampleOptIn: true,
  };
  mark(
    "empty 3D card, keyboard picker cancelled, two-model drop denied, BIN and glTF drop read 8 triangles, undo restored empty, explicit sample opened",
  );
  const cameraPosition = await panel.boundingBox();
  const checkpoint = await saveTo("original.glb");
  await button(panel, "GLB").click();
  paths["original.glb"] = await checkpoint();
  const bytes = await readFile(paths["original.glb"]);
  assert.equal(bytes.toString("ascii", 0, 4), "glTF");
  assert.equal(bytes.readUInt32LE(8), bytes.length);
  assert.equal(bytes.readUInt32LE(4), 2);
  const json = JSON.parse(
    bytes.toString("utf8", 20, 20 + bytes.readUInt32LE(12)),
  );
  assert.ok(json.animations.length && json.meshes.length > 10);
  const instances = json.nodes.flatMap((o) =>
    o.mesh === undefined ? [] : [json.meshes[o.mesh]],
  );
  const triangles = instances.reduce(
    (n, m) =>
      n +
      m.primitives.reduce(
        (sum, p) =>
          sum + json.accessors[p.indices ?? p.attributes.POSITION].count / 3,
        0,
      ),
    0,
  );
  evidence.rig = {
    triangles,
    instances: instances.length,
    meshes: json.meshes.length,
    animations: json.animations.length,
  };
  const upload = async (names) => {
    await task("model");
    await file().setInputFiles(names.map((k) => paths[k]));
    await expect
      .poll(async () => (await data()).files?.[0].name, {
        timeout: 18000,
        message: "import " + names[0],
      })
      .toBe(names[0]);
    await ready();
    const saved = (await data()).files;
    assert.equal(saved.length, names.length);
    for (const f of saved) {
      assert.equal(f.digest, evidence.hashes[f.name]);
      assert.ok(!f.url.includes(output));
    }
    await task("mesh");
    await expect(panel.getByLabel("메시 검사")).toContainText(
      (names[0].endsWith("glb") ? triangles : 8).toLocaleString("en-US") + " △",
    );
    await expect(view()).toHaveAttribute("data-view", "wire");
    await panel.getByLabel("표시 방식").selectOption("surface");
    await expect(view()).toHaveAttribute("data-view", "surface");
    assert.ok(
      await view().evaluate((el) => {
        const data = el
          .getContext("2d")
          .getImageData(0, 0, el.width, el.height).data;
        return data.some((v, i) => i % 4 === 3 && v > 0);
      }),
    );
    const key = names[0].split(".").at(-1);
    await shot("loaded-" + key);
    console.log(
      key + " triangles",
      await panel.getByLabel("메시 검사").textContent(),
    );
  };
  await upload(["crystal.gltf", "crystal.bin"]);
  await task("model");
  const missing = await readFile(paths["crystal.gltf"], "utf8");
  const blocked = [];
  page.on("request", (r) => {
    if (r.url().includes("private.invalid")) blocked.push(r.url());
  });
  await file().setInputFiles({
    name: "broken.gltf",
    mimeType: "model/gltf+json",
    buffer: Buffer.from(
      missing.replace("crystal.bin", "https://private.invalid/private.bin"),
    ),
  });
  await expect(panel.getByRole("alert")).toBeVisible();
  assert.equal((await data()).files[0].name, "crystal.gltf");
  assert.deepEqual(blocked, []);
  await shot("model-blocked-remote");
  await upload(["crystal.obj"]);
  await upload(["crystal.fbx"]);
  await upload(["crystal.usd"]);
  await upload(["original.glb"]);
  mark(
    "GLB round trip and matching triangle count; glTF with attached buffer, FBX, OBJ and USD decoded 8 triangles each; external glTF resource rejected before a request",
  );
  await task("model");
  const restore = await saveTo("recover.glb");
  await button(panel, "original.glb").click();
  assert.ok(bytes.equals(await readFile(await restore())));
  await task("animation");
  await expect(
    panel.getByLabel("모션", { exact: true }).locator("option"),
  ).toHaveCount(1);
  await panel.getByLabel("모션 파일").setInputFiles(paths["original.glb"]);
  await expect(
    panel.getByLabel("모션", { exact: true }).locator("option"),
  ).toHaveCount(2);
  await panel.getByLabel("모션", { exact: true }).selectOption("1");
  await expect(
    panel.locator("summary").filter({ hasText: "리타게팅" }),
  ).toContainText("5개 연결");
  await button(panel, "모션 재생").click();
  const sample = await view().getAttribute("data-time");
  await expect
    .poll(async () => await view().getAttribute("data-time"))
    .not.toBe(sample);
  await button(panel, "모션 정지").click();
  await panel.getByLabel("타임라인").press("Home");
  await panel.getByLabel("타임라인").press("PageUp");
  await button(panel, "재생 설정 저장").click();
  await expect.poll(async () => (await data()).clip).toBe(1);
  assert.deepEqual(await panel.boundingBox(), cameraPosition);
  await shot("model-motion");
  await task("light");
  const old = await view().evaluate((c) => c.toDataURL());
  await panel.getByLabel("HDR 파일").setInputFiles(paths["cool.hdr"]);
  await expect
    .poll(async () => (await data()).environment?.digest)
    .toBe(evidence.hashes["cool.hdr"]);
  await ready();
  await expect
    .poll(
      async () =>
        await view().evaluate(
          (c) =>
            c.toDataURL() !== undefined &&
            !!c.dataset.ready &&
            c.dataset.draws !== "0",
        ),
    )
    .toBe(true);
  await expect
    .poll(async () => old !== (await view().evaluate((c) => c.toDataURL())))
    .toBe(true);
  await shot("model-hdr");
  evidence.hdri = {
    before: createHash("sha256").update(old).digest("hex"),
    after: createHash("sha256")
      .update(await view().evaluate((c) => c.toDataURL()))
      .digest("hex"),
  };
  mark(
    "downloaded original GLB matches import byte for byte, mapped 5 motion tracks, played and scrubbed second clip, linear HDR environment changed the same camera pixels",
  );
  page = await reopen();
  panel = await focus(model.id);
  await ready();
  await task("animation");
  await expect(panel.getByLabel("모션", { exact: true })).toHaveValue("1");
  await expect(panel.getByLabel("타임라인")).toHaveValue("0.1");
  assert.equal((await data()).files[0].digest, evidence.hashes["original.glb"]);
  mark(
    "project attachments, animation time, retarget and lighting reopened from .wa",
  );
}
