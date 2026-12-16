import { expect } from "@playwright/test";
import assert from "node:assert/strict";
export async function run({
  page,
  read,
  apply,
  add,
  button,
  cli,
  owner,
  canvas,
  evidence,
  mark,
  shot,
}) {
  const slider = (await read()).objects.find(
    (o) => o.data.ade?.tool === "parameter",
  );
  const shelf = await add("marketplace", "확장 보관함");
  const panel = page
    .locator('[data-object-id="' + shelf.id + '"] .ade')
    .first();
  const field = (s) => panel.getByLabel(s, { exact: true });
  await button(panel, "새 패키지").click();
  await field("배포 종류").selectOption("inspector");
  await field("패키지 ID").fill("studio.inspector");
  await field("패키지 이름").fill("범위 조정");
  await button(panel, "게시").click();
  await button(panel, "설치").click();
  await button(panel, "캔버스에 추가").click();
  const card = page.getByTestId("object-plugin:studio.inspector");
  await expect(card).toHaveCount(1);
  const id = await card.getAttribute("data-object-id");
  await apply([
    { type: "patch", id, changes: { x: slider.x, y: slider.y + 235 } },
  ]);
  const connect = async (output, input, mode, contract) =>
    (
      await cli(
        ...owner,
        "ade",
        "connect",
        "--canvas",
        canvas,
        "--source",
        slider.id,
        "--output",
        output,
        "--target",
        id,
        "--input",
        input,
        "--mode",
        mode,
        "--contract",
        contract,
        "--revision",
        (await read()).revision,
      )
    ).link;
  const source = await connect("value", "value", "state", "wa.number/v1");
  const command = await connect("set", "apply", "command", "wa.set-number/v1");
  const reveal = (id) =>
    page.evaluate(
      (id) =>
        window.dispatchEvent(
          new CustomEvent("workanything:reveal-object", { detail: { id } }),
        ),
      id,
    );
  const wire = page.locator('[data-connector-id="' + command + '"]');
  const settings = button(page, "연결 설정");
  await expect(
    page.locator('[data-connector-id="' + source + '"]'),
  ).toBeAttached();
  await expect(wire).toBeAttached({ timeout: 20000 });
  await reveal(source);
  await settings.click();
  await button(page, "이 세션에서 데이터 전달 허용").click();
  if (await page.locator(".ade-wire-menu:popover-open").isVisible())
    await page.keyboard.press("Escape");
  const control = card
    .frameLocator("iframe")
    .frameLocator("#renderer")
    .getByLabel("연결 값");
  const edit = async () => {
    await reveal(id);
    await card.dblclick({ position: { x: 35, y: 20 } });
    await expect(control).toBeDisabled();
  };
  evidence.transitions = 0;
  for (let i = 0; i < 8; i++) {
    await edit();
    if (i % 2) await expect(card.locator("iframe")).toBeFocused();
    await reveal(command);
    await expect(wire).toHaveAttribute("data-channel-selected", "true");
    await expect(settings).toBeVisible();
    await expect(card).not.toHaveClass(/\bselected\b/);
    evidence.transitions++;
  }

  await settings.click();
  await button(page, "이 세션에서 변경 요청 허용").click();
  if (await page.locator(".ade-wire-menu:popover-open").isVisible())
    await page.keyboard.press("Escape");
  await reveal(id);
  await card.dblclick({ position: { x: 35, y: 20 } });
  await expect(control).toBeEnabled();
  const before = slider.data.ade.value;
  await control.press("ArrowRight");
  await expect
    .poll(
      async () =>
        (await read()).objects.find((o) => o.id === slider.id).data.ade.value,
    )
    .toBeCloseTo(before + 0.05);
  await shot("inspector-command");
  assert.equal(evidence.transitions, 8);
  mark(
    "eight sandbox-to-wire transitions, inspector stayed read-only until explicit command permission, one key changed the slider by 0.05",
  );
}
