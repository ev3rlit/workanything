import { expect as base } from "@playwright/test";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { tool, coder, closed, create, request, infer } from "./ade-inputs.mjs";
const expect = base.configure({ timeout: 18000 });
const digest = (text) => createHash("sha256").update(text).digest("hex");

export async function run(ctx) {
  const { read, focus, mark, shot, apply, evidence, button, reopen } = ctx;
  let { page } = ctx;
  const all = async () => (await read()).objects;
  const find = async (o) => (await all()).find((row) => row.id === o.id);
  const view = (o) =>
    page.locator('[data-object-id="' + o.id + '"] .ade').first();
  const table = (await all()).find((o) => o.kind === "table");
  const code = (await all()).find((o) => o.kind === "code");
  const writer = tool("agent", "타입스크립트 검토", 2250, 240, {
    role: "TypeScript maintainer",
    model: coder,
    goal: "Set critical from 0.18 to 0.21 in the rules object. Do not change anything else.",
    criteria:
      "replacement must be the number 0.21 and reason must concisely explain the change.",
  });
  const analyst = tool("agent", "수치 추출", 2250, 1020, {
    role: "CSV reader",
    model: coder,
    goal: "Extract the keeper row from CSV. Use the two numbers in the hp and atk columns.",
    criteria:
      "hp and atk must be integers from the CSV, include no other columns.",
  });
  await apply(create([writer, analyst]));
  const packet = await request(ctx, writer, [code, table], [code.id], "edit");
  await assert.rejects(
    infer(ctx, packet, { replace: { id: table.id, find: "1200" } }),
  );
  await assert.rejects(
    infer(ctx, packet, { replace: { id: code.id, find: "number" } }),
  );
  const result = await infer(ctx, packet, {
    replace: { id: code.id, find: "0.18" },
  });
  const after = code.text.replace("0.18", "0.21");
  const proposed = result.data.ade.changes;
  assert.deepEqual(proposed, [{ id: code.id, text: after }]);
  assert.equal((await find(code)).text, code.text);
  const run = (await find(writer)).data.ade.runs[packet.data.id];
  assert.equal(run.changesHash, digest(JSON.stringify(proposed)));
  let panel = await focus(result.id);
  const adoption = () => button(panel, "이 변경 채택");
  await expect(adoption()).toBeEnabled();
  await expect(panel.locator(".ade-edit-lines code")).toHaveCount(2);
  await expect(panel.locator(".ade-edit-lines code").first()).toContainText(
    "0.18",
  );
  await expect(panel.locator(".ade-edit-lines code").last()).toContainText(
    "0.21",
  );
  await shot("answer-change");
  await page.keyboard.press("Escape");
  const patch = async (o, changes) =>
    apply(
      "text" in changes
        ? [
            {
              type: "textDelete",
              id: o.id,
              index: 0,
              length: (await find(o)).text.length,
            },
            { type: "textInsert", id: o.id, index: 0, text: changes.text },
          ]
        : [{ type: "patch", id: o.id, changes }],
    );
  await patch(code, { text: code.text + "\n// concurrent" });
  panel = await focus(result.id);
  await expect(panel.getByRole("alert")).toContainText("원본이 변경");
  await expect(adoption()).toHaveCount(0);
  await shot("answer-stale");
  await patch(code, { text: code.text });
  await expect(adoption()).toBeEnabled();
  await patch(result, {
    data: {
      ade: { ...result.data.ade, changes: [{ id: code.id, text: "void 0" }] },
    },
  });
  await expect(panel.getByRole("alert")).toContainText("변경안이 달라졌습니다");
  await expect(adoption()).toHaveCount(0);
  await patch(result, { data: { ade: result.data.ade } });
  await expect(adoption()).toBeEnabled();
  await adoption().click();
  await expect(
    panel.locator(".ade-edit-review").getByRole("status"),
  ).toContainText("반영됨");
  await expect(panel.locator(".ade-outdated")).toHaveCount(0);
  await expect.poll(async () => (await find(code)).text).toBe(after);
  await page.keyboard.press("Escape");
  await button(page, "실행 취소").click();
  await expect.poll(async () => (await find(code)).text).toBe(code.text);
  await expect
    .poll(
      async () =>
        (await all()).filter((o) => o.data.ade?.kind === "accepted-edit")
          .length,
    )
    .toBe(0);
  await button(page, "다시 실행").click();
  await expect.poll(async () => (await find(code)).text).toBe(after);
  mark(
    "actual local coder, write grant required, repeated literal refused, only two changed lines shown; stale source and modified proposal blocked before adoption; undo/redo restored text and history",
  );
  const numbers = await request(ctx, analyst, [table], [], "extract");
  const output = await infer(ctx, numbers, {
    schema: closed({ hp: { type: "integer" }, atk: { type: "integer" } }),
  });
  const values = JSON.parse(output.text);
  assert.deepEqual(values, { hp: 1200, atk: 150 });
  assert.equal(output.data.ade.measurements, undefined);
  panel = await focus(output.id);
  await expect(panel.locator("dd")).toHaveCount(2);
  const hp = button(panel, "hp 메트릭 보기");
  await hp.focus();
  await shot("answer-fields");
  await page.keyboard.press("Enter");
  const meter = async () =>
    (await all()).find(
      (o) => o.data.ade?.tool === "metric" && o.title === "hp",
    );
  await expect.poll(meter).toBeTruthy();
  const metric = await meter();
  const value = () => view(metric).getByLabel("현재 값");
  await expect(value()).toContainText(/1,?200/);
  const wires = async () =>
    (await all()).filter((o) => o.data.fromId === output.id && o.data.channel);
  assert.equal((await wires()).length, 1);
  assert.deepEqual((await find(output)).data.ade.measurements, { hp: 1200 });
  await shot("answer-meter");
  await page.keyboard.press("Escape");
  await button(page, "실행 취소").click();
  await expect.poll(meter).toBeFalsy();
  assert.equal((await wires()).length, 0);
  assert.ok(
    !Object.hasOwn((await find(output)).data.ade.measurements ?? {}, "hp"),
  );
  await button(page, "다시 실행").click();
  await expect.poll(meter).toBeTruthy();
  await patch(output, { text: '{"hp":2400,"atk":150}' });
  await expect(value()).toHaveCount(0);
  await patch(output, { text: output.text });
  await expect(value()).toContainText(/1,?200/);
  page = await reopen();
  panel = await focus(output.id);
  await button(panel, "hp 메트릭 보기").click();
  await expect(value()).toContainText(/1,?200/);
  assert.equal((await wires()).length, 1);
  assert.equal((await find(code)).text, after);
  assert.equal(
    (await all()).filter((o) => o.data.ade?.kind === "accepted-edit").length,
    1,
  );
  evidence.structured = {
    model: coder,
    answer: result.text,
    before: digest(code.text),
    after: digest(after),
    changesHash: run.changesHash,
    extracted: values,
    published: (await find(output)).data.ade.measurements,
  };
  mark(
    "extract JSON from table with the same loopback server; one explicit key bound to a meter by keyboard; undo/redo includes binding, changed output clears data, restart restores value without new AI calls or duplicate meters",
  );
}
