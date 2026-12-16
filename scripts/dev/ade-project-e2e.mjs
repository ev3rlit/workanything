import { expect as base } from "@playwright/test";
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { randomUUID, createHash } from "node:crypto";
import { join } from "node:path";
import { create, tool, answer } from "./ade-inputs.mjs";

export async function run(ctx) {
  const {
    page,
    add,
    call,
    project,
    read,
    canvas,
    owner,
    cli,
    output,
    button,
    privateText,
    shot,
    focus,
    saveTo,
    mark,
    evidence,
  } = ctx;
  const expect = base.configure({ timeout: 15000 });
  const { canvases } = await call("readPersonalWorkspace", {
    projectSession: project.session,
  });
  const target = canvases.find((o) => o.id !== canvas);
  const actor = (await read()).objects.find(
    (o) => o.data.ade?.tool === "agent",
  );
  const unit = {
    ...tool("formula", "중력 입력", 4420, 1700, {
      formula: "9.81*x",
      from: 0,
      to: 5,
    }),
    width: 256,
    height: 160,
  };
  const protectedNote = {
    ...tool("formula", "숨은 식", 4540, 1950, { formula: privateText }),
  };
  protectedNote.data.private = true;
  async function edit(operations) {
    const file = join(output, randomUUID() + ".json");
    const revision = (await cli(...owner, "canvas", "show", target.id))
      .revision;
    await writeFile(
      file,
      JSON.stringify({
        protocolVersion: 1,
        schemaVersion: 1,
        expectedRevision: revision,
        idempotencyKey: randomUUID(),
        operations,
      }),
    );
    await cli(...owner, "apply", "--canvas", target.id, "--input", file);
  }
  await edit(create([unit, protectedNote]));
  const agent = await focus(actor.id);
  await agent.getByLabel("문맥 범위").selectOption("project");
  await button(agent, target.title).click();
  for (const label of ["읽기", "외부 전달"])
    await agent.getByLabel(unit.title + " " + label, { exact: true }).check();
  await button(agent, "전달 내용 검토").click();
  const capture = await saveTo("gravity-request.json");
  await button(agent, "요청 파일").click();
  const file = await capture(),
    raw = await readFile(file, "utf8"),
    data = JSON.parse(raw);
  assert.ok(!raw.includes(privateText));
  assert.deepEqual(
    data.inputs.map((v) => v.id),
    [unit.id],
  );
  const digest = createHash("sha256").update(data.inputs[0].text).digest("hex");
  assert.equal(data.inputs[0].digest, digest);
  await expect
    .poll(
      async () =>
        (await read()).objects.find((o) => o.id === actor.id).data.ade.runs?.[
          data.id
        ]?.state,
    )
    .toBe("waiting");
  const result = await answer(
    ctx,
    { file, data, name: "gravity" },
    {
      text: "수식은 시간에 따른 속도를 나타냅니다. 중력 계수는 9.81입니다.",
      cost: 0,
    },
  );
  const search = await add("intelligence", "프로젝트 탐색");
  const panel = page
    .locator('[data-object-id="' + search.id + '"] .ade')
    .first();
  const subject = panel.getByLabel("기준 오브젝트", { exact: true });
  const results = panel.locator(".ade-hit");
  await expect(subject).not.toContainText(unit.title);
  await button(panel, "다른 캔버스 포함").click();
  await button(panel, target.title).click();
  await expect(subject).toContainText(unit.title);
  await expect(subject).not.toContainText(protectedNote.title);
  await subject.selectOption({ label: target.title + " / " + unit.title });
  const hit = results.filter({ hasText: result.title }).first();
  await expect(hit).toBeVisible();
  await hit.locator("..").locator("summary").click();
  const input = hit
    .locator("..")
    .locator("details button")
    .filter({ hasText: unit.title });
  await expect(input).toContainText(digest.slice(0, 9));
  await shot("project-two-canvases");
  await panel.getByLabel("탐색 기준").selectOption("stale");
  await expect(results).toHaveCount(0);
  await edit([
    {
      type: "patch",
      id: unit.id,
      changes: { data: { ade: { ...unit.data.ade, formula: "1.62*x" } } },
    },
  ]);
  await button(panel, "저장본 다시 읽기").click();
  await expect(hit).toContainText("원본 변경");
  await expect(hit).toContainText(unit.title);
  if (!(await input.isVisible()))
    await hit.locator("..").locator("summary").click();
  await expect(input).toContainText("변경");
  await expect(input).toContainText(digest.slice(0, 9));
  await shot("project-new-version");
  mark(
    "opt-in second canvas and local CLI agent result, scoped input digest and stale after committed 9.81 → 1.62, private formula excluded",
  );
  await input.click();
  const original = page
    .locator('[data-object-id="' + unit.id + '"]:visible')
    .first();
  await expect(original).toBeVisible();
  await expect
    .poll(async () => {
      const rect = await original.boundingBox();
      return rect && rect.x > 0 && rect.x < 1200 && rect.y > 0 && rect.y < 770;
    })
    .toBeTruthy();
  await original.dblclick({ position: { x: 28, y: 22 } });
  await expect(original.getByLabel("함수 식")).toHaveValue("1.62*x");
  await shot("project-jump");
  evidence.project = {
    digest,
    ownerCanvas: canvas,
    sourceCanvas: target.id,
    input: unit.id,
    result: result.id,
  };
  mark(
    "opened the precise offscreen source in its original canvas and checked its live expression",
  );
}
