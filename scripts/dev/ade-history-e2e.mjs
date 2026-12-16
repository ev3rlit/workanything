import { expect } from "@playwright/test";
import assert from "node:assert/strict";

export async function run({
  page,
  read,
  apply,
  add,
  focus,
  shot,
  button,
  mark,
  evidence,
  reopen,
}) {
  const initial = (await read()).objects;
  const game = initial.find((o) => o.data.ade?.tool === "game"),
    source = initial.find((o) => o.id === game.data.ade.entryId);
  const history = await add("history", "버전 · 분기");
  const panel = await focus(history.id);
  const entries = async (kind) =>
    (await read()).objects.filter((o) => o.data.ade?.kind === kind);
  const fetchObject = async (id) =>
    (await read()).objects.find((o) => o.id === id);
  const list = panel.getByRole("listbox", { name: "기록할 오브젝트" });
  const options = list.getByRole("option");
  const row = list.getByRole("option", { name: "달빛 정원", exact: true });
  const search = panel.getByRole("searchbox");
  await expect(list.locator('[tabindex="0"]')).toHaveCount(1);
  await search.press("ArrowDown");
  await expect(options.first()).toBeFocused();
  await page.keyboard.press("End");
  await expect(options.last()).toBeFocused();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  await expect(options.nth(1)).toBeFocused();
  await search.fill("달빛 정원");
  await row.press("Space");
  await expect(row).toHaveAttribute("aria-selected", "true");
  await search.fill("src/main.ts");
  await expect(row).toHaveCount(0);
  await expect(panel.getByText("1개 선택", { exact: true })).toBeVisible();
  await search.fill("");
  await expect(row).toHaveAttribute("aria-selected", "true");
  await row.focus();
  await shot("history-scope");
  mark(
    "single keyboard stop for the object list, search, arrows, Home, End, Space; selected input remains selected across filtering",
  );
  await panel.getByLabel("시점 이름").fill("규칙 1");
  await button(panel, "시점 저장").last().click();
  await expect(panel.locator(".ade-past")).toBeVisible();
  await expect.poll(async () => (await entries("checkpoint")).length).toBe(1);
  const point = (await entries("checkpoint"))[0];
  const archive = point.data.ade.payload;
  const archived = JSON.parse(archive.content);
  assert.ok(archived.some((o) => o.id === source.id));
  assert.ok(archived.some((o) => o.id === game.data.ade.sourceId));
  assert.ok(!archive.content.includes("PRIVATE-CANARY-"));
  evidence.hash = archive.digest;
  await shot("history-snapshot");
  await panel.getByLabel("분기 이름").fill("거리 실험");
  await button(panel, "여기서 분기").click();
  await expect.poll(async () => (await entries("branch")).length).toBe(1);
  const branch = (await entries("branch"))[0];
  const ids = new Map(branch.data.ade.pairs);
  const fork = await fetchObject(ids.get(game.id));
  assert.equal(fork.data.ade.entryId, ids.get(source.id));
  assert.equal(fork.data.ade.sourceId, ids.get(game.data.ade.sourceId));
  await expect(panel.getByLabel("비교 대상")).toBeVisible();
  await panel.getByLabel("비교 대상").selectOption(source.id);
  mark(
    "created History from palette, inspected original snapshot and independent branch bindings",
  );
  const next = source.text.replace('"radius": 2.25', '"radius": 2.6');
  assert.notEqual(next, source.text);
  const peer = "// subsequent edit by CLI\n";
  await apply([
    {
      type: "textDelete",
      id: ids.get(source.id),
      index: 0,
      length: source.text.length,
    },
    { type: "textInsert", id: ids.get(source.id), index: 0, text: next },
    { type: "textInsert", id: source.id, index: 0, text: peer },
  ]);
  await expect(panel.locator(".ade-diff")).toHaveCount(1, { timeout: 20000 });
  await expect(panel.locator(".ade-after")).toContainText("2.6");
  await button(panel, "분기 취소").click();
  await expect(button(panel, "분기 재개")).toBeVisible();
  await button(panel, "분기 재개").click();
  await button(panel, "충돌 제외 전체").click();
  await panel.getByLabel("변경 이유").fill("파동 거리 조정");
  await shot("history-merge");
  await button(panel, "선택 채택").click();
  const text = async () => (await fetchObject(source.id)).text;
  await expect.poll(text).toBe(peer + next);
  await button(page, "실행 취소").click();
  await expect.poll(text).toBe(peer + source.text);
  await button(page, "다시 실행").click();
  await expect.poll(text).toBe(peer + next);
  assert.equal((await fetchObject(ids.get(source.id))).text, next);
  mark(
    "CLI edit outside reviewed hunk survived local partial merge, undo and redo; branch retained",
  );
  page = await reopen();
  const reopened = await focus(history.id);
  await button(reopened, "시간축").click();
  const preMerge = (await entries("merge"))[0];
  await reopened
    .locator(".ade-timeline button")
    .filter({ hasText: "분기 채택" })
    .first()
    .click();
  await expect(reopened.locator(".ade-diff")).toHaveCount(1);
  await button(reopened, "충돌 제외 전체").click();
  await reopened.getByLabel("변경 이유").fill("채택 직전으로");
  await button(reopened, "선택 복원").click();
  await expect.poll(text).toBe(peer + source.text);
  assert.equal((await fetchObject(ids.get(source.id))).text, next);
  assert.equal(
    (await fetchObject(point.id)).data.ade.payload.digest,
    archive.digest,
  );
  assert.equal((await fetchObject(preMerge.id)).text, "파동 거리 조정");
  mark(
    "reopen, select pre-merge time, restore only code and preserve original and branch history",
  );
  await button(reopened, "기록").click();
  await reopened.getByRole("checkbox", { name: "캔버스 전체" }).check();
  await reopened.getByLabel("시점 이름").fill("전체 설계");
  await button(reopened, "시점 저장").last().click();
  await expect.poll(async () => (await entries("checkpoint")).length).toBe(2);
  const full = (await entries("checkpoint")).find(
    (o) => o.title === "전체 설계",
  );
  const all = JSON.parse(full.data.ade.payload.content);
  assert.ok(
    all.some((o) => o.id === source.id) &&
      all.some((o) => o.id === ids.get(source.id)),
  );
  assert.ok(!all.some((o) => o.id === history.id));
  evidence.all = { count: all.length, sha256: full.data.ade.payload.digest };
  mark(
    "whole editable canvas snapshot includes both versions without recursive history objects",
  );
}
