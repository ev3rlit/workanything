import assert from "node:assert/strict";
import { jump } from "./ade-team-history.mjs";
import { tool } from "./ade-inputs.mjs";

// These two accounts and the document are generated for the test. No one is
// deemed to have reviewed any of the creative assets in the actual project.
export async function teamReview({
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
}) {
  const item = tool("parameter", "검토용 입력", 4190, 3860, {
    value: 2,
    min: 0,
    max: 5,
    step: 1,
  });
  const validator = tool("verification", "검토 테스트", 5030, 3860);
  await api(
    path + "/commands",
    owner,
    request([item, validator].map((object) => ({ type: "create", object }))),
  );
  const panel = await jump(p, obj, validator);
  await panel
    .getByRole("combobox", { name: "검증 대상", exact: true })
    .selectOption(item.id);
  await panel
    .getByRole("combobox", { name: "검사 방법", exact: true })
    .selectOption("human");
  await panel
    .getByRole("textbox", { name: "검토 기준", exact: true })
    .fill("테스트 계정 · 초깃값과 간격");
  await btn(panel, "검토 요청").click();
  const result = panel.locator(".ade-check-result").first();
  await expect(result).toHaveAttribute("data-result", "pending");
  const bySource = async (id) =>
    (await read()).objects.filter(
      (o) => o.data.ade?.sourceId === id && o.data.ade?.tool === "record",
    );
  await expect.poll(async () => (await bySource(validator.id)).length).toBe(1);
  const pending = (await bySource(validator.id))[0];
  const initial = pending.data.ade.payload.digest;
  const vote = async (page, choice, reason) => {
    const proof = await jump(page, obj, pending);
    const field = proof.getByRole("textbox", {
      name: "판단 근거",
      exact: true,
    });
    await expect(field).toBeVisible();
    await field.fill("  ");
    await expect(btn(proof, choice)).toBeDisabled();
    await field.fill(reason);
    await btn(proof, choice).click();
    await expect(field).toHaveCount(0);
    await expect(btn(proof, choice)).toHaveCount(0);
  };
  await vote(q, "승인", "테스트 · 간격 1 확인");
  await expect(result).toContainText("승인");
  const rows = () => bySource(pending.id);
  await expect.poll(async () => (await rows()).length).toBe(1);
  assert.equal((await rows())[0].data.ade.actor, peer.user.id);
  await vote(p, "반려", "테스트 · 다른 초깃값 요청");
  await expect.poll(async () => (await rows()).length).toBe(2);
  await jump(q, obj, validator);
  const next = obj(q, validator).locator(".ade-check-result").first();
  await expect(next).toContainText("의견 나뉨");
  await expect(next).toHaveAttribute("data-result", "pending");
  await shot(q, "team-review-conflict");
  const observer = await jump(q, obj, pending);
  await expect(
    observer.getByRole("button", { name: /^반려 · 테스트/ }),
  ).toBeVisible();
  await expect(
    observer.getByRole("button", { name: /^승인 · 테스트/ }),
  ).toBeVisible();
  await shot(q, "team-review-decisions");
  await btn(p, "실행 취소").click();
  await expect.poll(async () => (await rows()).length).toBe(1);
  assert.equal((await rows())[0].data.ade.actor, peer.user.id);
  await expect(
    observer.getByRole("button", { name: /^반려 · 테스트/ }),
  ).toHaveCount(0);
  await btn(p, "다시 실행").click();
  await expect.poll(async () => (await rows()).length).toBe(2);
  const latest = (await bySource(validator.id))[0];
  assert.equal(latest.data.ade.payload.digest, initial);
  assert.equal(latest.data.ade.status, "pending");
  const decisions = (await rows()).map((o) => ({
    actor: o.data.ade.actor,
    status: o.data.ade.status,
    reason: o.text,
  }));
  assert.equal(
    decisions.find((o) => o.actor === owner.user.id).status,
    "failed",
  );
  assert.equal(
    decisions.find((o) => o.actor === peer.user.id).status,
    "passed",
  );
  evidence.reviews = { fixture: true, initial, decisions };
  mark(
    "fixture review retained a separate decision per account, blocked blank reasons and duplicate input, displayed both opinions and restored only the owner's vote",
  );
}
