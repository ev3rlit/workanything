import { expect } from "@playwright/test";
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { randomUUID, createHash } from "node:crypto";
import { join } from "node:path";
import { tool, agent, create, answer } from "./ade-inputs.mjs";

export async function run(ctx) {
  const {
    call,
    read,
    cli,
    owner,
    canvas,
    project,
    focus,
    output,
    shot,
    saveTo,
    mark,
    apply,
    reopen,
    privateText,
    button,
    evidence,
  } = ctx;
  let page = ctx.page;
  const doc = await read(),
    original = doc.objects.find((o) => o.data.ade?.tool === "agent");
  const plan = doc.objects.find((o) => o.kind === "markdown"),
    table = doc.objects.find((o) => o.kind === "table");
  const normal = (kind, title, x, y, text = "", data = {}) => ({
    ...tool("parameter", title, x, y),
    kind,
    text,
    data,
    width: 200,
    height: 140,
  });
  const group = {
    ...normal("frame", "실험 구역", 2600, 100),
    width: 580,
    height: 420,
  };
  const inside = {
    ...normal("text", "실험 조건", 2650, 180, "주기 2.8초"),
    parentId: group.id,
  };
  const secret = {
    ...normal("sticky", "개인 노트", 2880, 180, privateText, { private: true }),
    parentId: group.id,
  };
  const near = normal("text", "공간만 겹침", 2650, 320, privateText);
  const control = normal("text", "장치 자료", 3200, 320, privateText, {
    localFileId: "should-never-export",
  });
  const ide = normal("ide-project", "도구 코드", 3500, 100, "", {
    ide: {
      namespace: "workanything.ide-project.v1",
      version: 1,
      source: "managed",
      entries: {},
      profiles: { static: { id: "static", kind: "web-static", version: 1 } },
    },
  });
  const source = (path, text, props = {}) =>
    normal("ide-file", path, 4000, 100, text, {
      ideFile: {
        namespace: "workanything.ide-file.v1",
        path,
        projectId: ide.id,
        encoding: "utf-8",
        mediaType: "text/javascript",
        ...props,
      },
    });
  const file = source("math/period.ts", "export const period = 2.8;");
  const deleted = source("math/old.ts", privateText, { deleted: true });
  const prior = tool("record", "기존 결정", 3300, 1030, {
    kind: "decision",
    at: Date.now(),
    status: "complete",
  });
  prior.text = "단위는 초로 고정한다.";
  const model = {
    ...tool("model", "모형", 1600, 2200),
    width: 435,
    height: 340,
  };
  const drawing = tool("art", "제안 이미지", 2040, 2840, { concept: 1 });
  const artist = {
    ...agent("재질 검토", "두 원본의 색과 반사를 비교하세요.", 2100, 2200),
    width: 460,
    height: 510,
  };
  Object.assign(artist.data.ade, {
    ...(process.env.WA_ADE_VISION_PORT
      ? { model: "SmolVLM-256M-Instruct-Q8_0.gguf" }
      : {}),
    memory: "반사광 중심",
    minutes: 15,
    budget: 1.5,
    skills: "palette",
    instructions: "세 문장 안에서 설명합니다.",
  });
  const chart = {
    ...tool("parameter", "실험 계수", 1720, 2700, {
      value: 1,
      min: 0,
      max: 5,
      step: 0.05,
    }),
    width: 244,
    height: 132,
  };
  const wire = {
    ...normal("connector", "", 2700, 250),
    data: { fromId: inside.id, toId: file.id, relation: "depends" },
  };
  const hidden = {
    ...normal("connector", "", 2700, 260),
    data: {
      fromId: inside.id,
      toId: near.id,
      relation: "input",
      private: true,
    },
  };
  await apply(
    create([
      group,
      inside,
      secret,
      near,
      control,
      ide,
      file,
      deleted,
      prior,
      model,
      drawing,
      artist,
      chart,
      wire,
      hidden,
    ]),
  );
  const otherCanvas = (
    await call("readPersonalWorkspace", { projectSession: project.session })
  ).canvases.find((c) => c.id !== canvas);
  const other = normal("text", "공용 단위", 200, 130, "길이는 cm, 시간은 s");
  const privateOther = normal(
    "text",
    "다른 사용자의 비공개",
    480,
    140,
    privateText,
    { noExport: true },
  );
  const otherOps = join(output, "other.json");
  const revision = (await cli(...owner, "canvas", "show", otherCanvas.id))
    .revision;
  await writeFile(
    otherOps,
    JSON.stringify({
      protocolVersion: 1,
      schemaVersion: 1,
      expectedRevision: revision,
      idempotencyKey: randomUUID(),
      operations: create([other, privateOther]),
    }),
  );
  await cli(...owner, "apply", "--canvas", otherCanvas.id, "--input", otherOps);
  const item = async (o) => (await read()).objects.find((v) => v.id === o.id);
  const panel = (o) =>
    page.locator('[data-object-id="' + o.id + '"] .ade').first();
  const select = (who, scope) =>
    panel(who).getByLabel("문맥 범위").selectOption(scope);
  const name = (who, label) => panel(who).getByLabel(label, { exact: true });
  const action = (who, label) => button(panel(who), label);
  const allow = async (who, items) => {
    for (const o of items) {
      const read = name(who, o.title + " 읽기");
      await expect(read).toBeVisible();
      await read.check();
      await name(who, o.title + " 외부 전달").check();
    }
  };
  const review = async (who, items) => {
    await allow(who, items);
    await action(who, "전달 내용 검토").click();
    await expect(panel(who).locator(".agent-summary")).toBeVisible();
    const request = JSON.parse(
      await panel(who).locator(".ade-packet").textContent(),
    );
    assert.deepEqual(
      request.inputs.map((o) => o.id).sort(),
      items.map((o) => o.id).sort(),
    );
    for (const forbidden of [
      privateText,
      deleted.id,
      secret.id,
      privateOther.id,
      control.id,
      project.session,
    ])
      assert.ok(!JSON.stringify(request).includes(forbidden));
    return request;
  };
  const back = (who) => action(who, "돌아가기").click();
  const save = async (who, request, tag) => {
    const finish = await saveTo(tag + ".json");
    await action(who, "요청 파일").click();
    const saved = await finish(),
      data = JSON.parse(await readFile(saved, "utf8"));
    assert.deepEqual(data, request);
    const inspected = await cli("ade", "inspect", "--request", saved);
    await expect
      .poll(async () => (await item(who)).data.ade.runs?.[request.id]?.hash)
      .toBe(inspected.requestHash);
    return { file: saved, data, name: tag };
  };
  const scopes = {};
  await focus(original.id);
  await expect(panel(original).locator(".ade-rights")).toBeVisible();
  await shot("agent-linked-inputs");
  await expect(panel(original).locator(".agent-pick")).toHaveCount(0);
  const first = await review(original, [plan, table]);
  scopes[first.scope] = first.inputs.length;
  await expect(panel(original).locator(".ade-packet")).toBeHidden();
  await expect(panel(original).locator(".agent-summary")).not.toContainText(
    "반사광 중심",
  );
  await back(original);
  await select(original, "frame");
  await name(original, "선택 · 실험 구역").check();
  await expect(name(original, near.title + " 읽기")).toHaveCount(0);
  await expect(name(original, secret.title + " 읽기")).toHaveCount(0);
  const frame = await review(original, [inside]);
  scopes[frame.scope] = frame.inputs.length;
  await back(original);
  await select(original, "connected");
  if (!(await name(original, "선택 · 실험 조건").isVisible()))
    await action(original, "자료 선택").click();
  await name(original, "선택 · 실험 조건").check();
  await name(original, "추적 방향").selectOption("up");
  await expect(name(original, file.title + " 읽기")).toHaveCount(0);
  await name(original, "추적 방향").selectOption("down");
  await expect(name(original, near.title + " 읽기")).toHaveCount(0);
  const connected = await review(original, [inside, file]);
  scopes[connected.scope] = connected.inputs.length;
  assert.equal(connected.edges.length, 1);
  assert.equal(connected.edges[0].relation, "depends");
  assert.equal(
    JSON.parse(connected.inputs.find((o) => o.id === file.id).text).path,
    file.title,
  );
  await back(original);
  await select(original, "canvas");
  for (const o of [deleted, secret, control])
    await expect(name(original, o.title + " 읽기")).toHaveCount(0);
  const full = await review(original, [file, chart]);
  scopes[full.scope] = full.inputs.length;
  assert.equal(
    JSON.parse(full.inputs.find((o) => o.id === chart.id).text).value,
    1,
  );
  await back(original);
  await select(original, "project");
  await action(original, otherCanvas.title).click();
  await expect(name(original, privateOther.title + " 읽기")).toHaveCount(0);
  await expect(name(original, other.title + " 읽기")).toBeVisible({
    timeout: 12000,
  });
  await expect(name(original, other.title + " 수정 제안")).toHaveCount(0);
  const cross = await review(original, [other, inside]);
  scopes[cross.scope] = cross.inputs.length;
  assert.equal(
    cross.inputs.find((i) => i.id === other.id).canvas,
    otherCanvas.id,
  );
  await shot("agent-project-review");
  await back(original);
  await select(original, "history");
  const history = await review(original, [prior]);
  scopes[history.scope] = history.inputs.length;
  assert.equal(history.inputs[0].text, prior.text);
  const packet = await save(original, history, "history");
  evidence.scopes = scopes;
  assert.equal(Object.keys(scopes).length, 6);
  mark(
    "selection, actual frame membership, directed graph with protected edge, canvas IDE file, multi-canvas project and historical decision; device, private and deleted content excluded",
  );
  await focus(artist.id);
  await select(artist, "canvas");
  const modelReady = page.locator(
    '[data-object-id="' +
      model.id +
      '"] .ade-model-viewport canvas[data-ready]',
  );
  await expect(modelReady).toBeVisible({ timeout: 18000 });
  await allow(artist, [drawing, model]);
  for (const o of [drawing, model])
    await name(artist, o.title + " 화면 포함").check();
  await action(artist, "전달 내용 검토").click();
  await expect(panel(artist).locator(".agent-summary img")).toHaveCount(2, {
    timeout: 20000,
  });
  await apply([
    { type: "patch", id: drawing.id, changes: { title: "제안 이미지 수정" } },
  ]);
  await expect
    .poll(async () => (await item(drawing)).title)
    .toBe("제안 이미지 수정");
  await action(artist, "요청 파일").click();
  await expect(panel(artist).getByRole("alert")).toContainText("원본이 변경");
  assert.equal(Object.keys((await item(artist)).data.ade.runs ?? {}).length, 0);
  await back(artist);
  await action(artist, "전달 내용 검토").click();
  const preview = panel(artist).locator(".agent-summary");
  await expect(preview.locator("img")).toHaveCount(2, { timeout: 18000 });
  const vision = JSON.parse(
    await panel(artist).locator(".ade-packet").textContent(),
  );
  assert.equal(vision.illustrations.length, 2);
  assert.equal(vision.memory, "반사광 중심");
  assert.equal(vision.budget, 1.5);
  assert.equal(vision.expiresAt - vision.createdAt, 900000);
  assert.equal(vision.skills, "palette");
  assert.ok(!JSON.stringify(vision).includes(privateText));
  await shot("agent-visual-review");
  const actual = await save(artist, vision, "visual");
  const raw = JSON.stringify((await item(artist)).data.ade.runs[vision.id]);
  evidence.visual = vision.illustrations.map(({ base64, ...i }) => {
    assert.ok(!raw.includes(base64));
    assert.equal(
      i.digest,
      createHash("sha256").update(Buffer.from(base64, "base64")).digest("hex"),
    );
    assert.ok(i.width <= 640 && i.height <= 640);
    return i;
  });
  const tampered = structuredClone(vision);
  tampered.illustrations[0].id = secret.id;
  const bad = join(output, "invalid-media.json");
  await writeFile(bad, JSON.stringify(tampered));
  await assert.rejects(cli("ade", "inspect", "--request", bad));
  await assert.rejects(
    cli("ade", "local", "--request", actual.file, "--port", "19050"),
    (error) => error.stdout.includes("--images"),
  );
  mark(
    "explicit model render and art source reviewed as WebP, changed source forced review, CLI decoded both images, rejected wrong object binding and implicit vision",
  );
  if (process.env.WA_ADE_VISION_PORT) {
    const reply = await cli(
      "--timeout",
      "60",
      "ade",
      "local",
      "--request",
      actual.file,
      "--port",
      process.env.WA_ADE_VISION_PORT,
      "--max-tokens",
      "100",
      "--images",
    );
    assert.equal(reply.status, "complete");
    assert.equal(reply.id, vision.id);
    assert.equal(
      reply.requestHash,
      (await item(artist)).data.ade.runs[vision.id].hash,
    );
    assert.ok(reply.text.trim());
    evidence.visionModel = { model: vision.model, text: reply.text };
    mark(
      "actual local vision model received both images with explicit --images, answer not graded",
    );
  }
  const state = async (who, id) => (await item(who)).data.ade.runs[id].state;
  await action(artist, "수신 일시정지").click();
  await expect.poll(() => state(artist, vision.id)).toBe("paused");
  assert.equal(await state(original, history.id), "waiting");
  const result = await answer(ctx, packet, {
    text: "시간은 초 단위입니다.",
    cost: 0,
  });
  assert.equal(result.text, "시간은 초 단위입니다.");
  await expect.poll(() => state(original, history.id)).toBe("complete");
  await action(artist, "수신 재개").click();
  await expect.poll(() => state(artist, vision.id)).toBe("waiting");
  const body = join(output, "cost.json");
  await writeFile(body, JSON.stringify({ text: "too much", cost: 1.51 }));
  await assert.rejects(
    cli("ade", "answer", "--request", actual.file, "--input", body),
  );
  await action(artist, "수신 중단").click();
  await expect.poll(() => state(artist, vision.id)).toBe("stopped");
  const late = join(output, "late.json");
  await writeFile(body, JSON.stringify({ text: "late", cost: 1 }));
  await writeFile(
    late,
    JSON.stringify(
      await cli("ade", "answer", "--request", actual.file, "--input", body),
    ),
  );
  await assert.rejects(
    cli(
      ...owner,
      "ade",
      "attach",
      "--canvas",
      canvas,
      "--input",
      late,
      "--accept",
    ),
  );
  page = await reopen();
  assert.equal(await state(artist, vision.id), "stopped");
  assert.equal(await state(original, history.id), "complete");
  assert.equal((await item(result)).text, result.text);
  assert.equal((await item(deleted)).text, privateText);
  mark(
    "independent receipts, model settings, budgets, pause/resume and stop. Over-budget and late responses rejected, accepted result and separate stopped task survived relaunch",
  );
}
