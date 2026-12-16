import { expect } from "@playwright/test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { tool, create } from "./ade-inputs.mjs";

export async function run({
  read,
  focus,
  add,
  apply,
  button,
  mark,
  shot,
  evidence,
  reopen,
}) {
  const docs = async () => (await read()).objects;
  const object = async (id) => (await docs()).find((o) => o.id === id);
  const initial = await docs();
  const agent = initial.find((o) => o.data.ade?.tool === "agent");
  const plan = initial.find((o) => o.kind === "markdown"),
    table = initial.find((o) => o.kind === "table");
  const code = initial.find((o) => o.kind === "code"),
    game = initial.find((o) => o.data.ade?.tool === "game");
  const art = tool("art", "여름 의상", 3000, 1600, { concept: 0 });
  const model = tool("model", "키 라이트", 3000, 2600, { light: 1.15 });
  const math = tool("math", "비용 가설", 3800, 1600, {
    formula: "x^2",
    hypothesis: "비용은 증가한다",
  });
  const manager = await add("history", "버전 · 분기");
  await apply(create([art, model, math]));
  const panel = await focus(manager.id),
    act = (name) => button(panel, name);
  await expect(
    panel.getByRole("option", { name: art.title, exact: true }),
  ).toBeVisible();
  await panel.getByRole("checkbox", { name: "캔버스 전체" }).check();
  await panel.getByLabel("시점 이름").fill("이전 설계");
  await act("시점 저장").last().click();
  const map = panel.locator(".ade-past");
  await expect(map).toBeVisible();
  await map.focus();
  const before = await map.getAttribute("viewBox");
  await map.press("ArrowRight");
  const selected = await panel.getByLabel("비교 대상").inputValue();
  await map.press("Enter");
  await expect(map).not.toHaveAttribute("viewBox", before);
  await map.press("ArrowRight");
  await expect(panel.getByLabel("비교 대상")).not.toHaveValue(selected);
  await map.press("Home");
  await expect(map).toHaveAttribute("viewBox", before);
  await shot("past-canvas");
  const snapshot = (await docs()).find(
    (o) => o.data.ade?.kind === "checkpoint",
  );
  const frozen = JSON.parse(snapshot.data.ade.payload.content);
  evidence.base = snapshot.data.ade.payload.digest;
  const fork = async (name) => {
    await panel.getByLabel("분기 이름").fill(name);
    await act("여기서 분기").click();
    const branch = async () =>
      (await docs()).find(
        (o) => o.data.ade?.kind === "branch" && o.title === name,
      );
    await expect.poll(async () => (await branch())?.id).toBeTruthy();
    const entry = await branch();
    await expect(panel.getByLabel("검토할 분기")).toHaveValue(entry.id);
    const pairs = new Map(entry.data.ade.pairs);
    assert.equal(
      (await object(pairs.get(game.id))).data.ade.entryId,
      pairs.get(code.id),
    );
    assert.equal(
      (await object(pairs.get(game.id))).data.ade.sourceId,
      pairs.get(table.id),
    );
    return { entry, pairs };
  };
  const point = async () => {
    await act("시간축").click();
    await panel
      .locator(".ade-timeline button")
      .filter({ hasText: "이전 설계" })
      .click();
    await expect(map).toBeVisible();
  };
  const variants = [];
  for (const [i, name] of ["아침", "한낮", "해질녘"].entries()) {
    if (i) await point();
    const { entry, pairs } = await fork(name);
    const patch = (o, changes) => ({
      type: "patch",
      id: pairs.get(o.id),
      changes,
    });
    const updated = (o, changes) =>
      patch(o, { data: { ade: { ...o.data.ade, ...changes } } });
    const changes = [
      updated(art, { concept: (i + 1) % 3 }),
      updated(model, { light: [2.5, 4.2, 0.45][i] }),
      updated(math, { hypothesis: name + "의 증가율" }),
      updated(agent, { goal: name + "의 위험을 점검합니다." }),
    ];
    const data = structuredClone(table.data);
    const col = (name) =>
      Object.values(data.table.columns).find((c) => c.label === name).id;
    const row = Object.values(data.table.rows).find(
      (r) => r.cells[col("id")] === "keeper",
    );
    row.cells[col("hp")] = String(1100 + i * 50);
    changes.push(patch(table, { data }));
    changes.push({
      type: "textInsert",
      id: pairs.get(plan.id),
      index: 0,
      text: name + "의 메모\n",
    });
    changes.push({
      type: "textInsert",
      id: pairs.get(code.id),
      index: 0,
      text: "// " + name + "\n",
    });
    await apply(changes);
    const target = panel.getByLabel("비교 대상");
    await target.selectOption(model.id);
    await expect(panel.locator(".ade-after").first()).toContainText(
      String([2.5, 4.2, 0.45][i]),
      { timeout: 15000 },
    );
    const stages = panel.locator(".ade-model-pair canvas[data-ready]");
    await expect(stages).toHaveCount(2, { timeout: 25000 });
    const dial = panel.getByRole("slider", { name: "공통 회전" });
    await dial.press("ArrowRight");
    await expect(dial).toHaveValue("13");
    const hashes = [];
    for (let j = 0; j < 2; j++)
      hashes.push(
        createHash("sha256")
          .update(await stages.nth(j).screenshot())
          .digest("hex"),
      );
    assert.notEqual(hashes[0], hashes[1]);
    variants.push({
      name,
      entry: entry.id,
      hashes,
      source: pairs.get(model.id),
      math: pairs.get(math.id),
    });
    if (i === 0) {
      await shot("branch-models");
      await target.selectOption(art.id);
      const layers = panel.locator(".ade-overlay-images img");
      await expect(layers).toHaveCount(2);
      for (const picture of await layers.all())
        await picture.evaluate((node) => node.decode());
      const slider = panel.getByRole("slider", { name: "변경안 불투명도" });
      await slider.press("End");
      await expect(slider).toHaveValue("1");
      await slider.press("ArrowLeft");
      await expect(slider).toHaveValue("0.99");
      await slider.press("Home");
      await expect(slider).toHaveValue("0");
      await slider.press("PageUp");
      await expect(slider).not.toHaveValue("0");
      await shot("branch-overlays");
      for (const o of [math, plan, agent, code, table]) {
        await target.selectOption(o.id);
        await expect(panel.locator(".ade-diff").first()).toBeVisible();
      }
    }
    for (const o of [model, agent, math, art, table, plan, code]) {
      const baseline = frozen.find((v) => v.id === o.id);
      const live = await object(o.id);
      assert.equal(live.text, baseline.text);
      assert.deepEqual(live.data, baseline.data);
    }
  }
  assert.equal(new Set(variants.map((v) => v.source)).size, 3);
  evidence.variants = variants;
  mark(
    "past canvas keyboard navigation, three isolated copies of code, art, table, scene, hypothesis, plan and prompt. Distinct WebGL pairs at shared yaw and image opacity slider",
  );
  const target = panel.getByLabel("비교 대상");
  await target.selectOption(math.id);
  await panel.getByLabel("변경 이유").fill("서로 다른 입력 전체 채택");
  await act("분기 전체 채택").click();
  await expect
    .poll(async () => (await object(math.id)).data.ade.hypothesis)
    .toBe("해질녘의 증가율");
  assert.equal((await object(model.id)).data.ade.light, 0.45);
  assert.equal(
    (await object(agent.id)).data.ade.goal,
    "해질녘의 위험을 점검합니다.",
  );
  assert.equal((await object(game.id)).data.ade.entryId, code.id);
  assert.ok((await object(plan.id)).text.startsWith("해질녘의 메모"));
  await panel.getByLabel("검토할 분기").selectOption(variants[0].entry);
  await target.selectOption(math.id);
  await expect(panel.locator(".ade-diff")).toContainText(["충돌"]);
  await panel.locator(".ade-diff input").first().check();
  await panel.getByLabel("변경 이유").fill("가설만 아침으로");
  await expect(act("선택 채택")).toBeDisabled();
  await panel.getByLabel("현재 값 대조 후 충돌 부분 교체").check();
  await shot("branch-conflict");
  await act("선택 채택").click();
  await expect
    .poll(async () => (await object(math.id)).data.ade.hypothesis)
    .toBe("아침의 증가율");
  assert.equal((await object(model.id)).data.ade.light, 0.45);
  await reopen();
  assert.equal(
    (await object(snapshot.id)).data.ade.payload.digest,
    evidence.base,
  );
  for (const v of variants)
    assert.equal(
      (await object(v.math)).data.ade.hypothesis,
      v.name + "의 증가율",
    );
  assert.ok(
    (await docs()).filter((o) => o.data.ade?.kind === "merge").length >= 2,
  );
  mark(
    "whole-branch adoption preserved original game links; one conflicting hypothesis stayed blocked until selected, other fields and all branches preserved after reopen",
  );
}
