import { expect } from "@playwright/test";
import { setLocalMotion } from "./ade-inputs.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
export async function run({
  page,
  read,
  apply,
  shot,
  button,
  mark,
  evidence,
  reopen,
  cli,
  owner,
  canvas,
  call,
  privateText,
}) {
  const spec = join(process.cwd(), ".analysis/canvas-ade/meter.json");
  const content = await readFile(spec);
  evidence.extensionSha256 = createHash("sha256").update(content).digest("hex");
  const manifest = JSON.parse(content),
    initial = await read();
  const parameter = initial.objects.find(
    (o) => o.data.ade?.tool === "parameter",
  );
  const show = () => cli(...owner, "ade", "channels", "--canvas", canvas);
  const connect = async (
    source,
    output,
    target,
    input,
    mode,
    contract,
    revision,
  ) =>
    cli(
      ...owner,
      "ade",
      "connect",
      "--canvas",
      canvas,
      "--source",
      source,
      "--output",
      output,
      "--target",
      target,
      "--input",
      input,
      "--mode",
      mode,
      "--contract",
      contract,
      "--revision",
      revision ?? (await show()).revision,
    );
  const card = () => page.getByTestId("object-plugin:" + manifest.id);
  const panel = () => card().frameLocator("iframe").frameLocator("#renderer");
  const number = () => panel().locator("output"),
    factor = () => panel().getByLabel("배율", { exact: true });
  const manager = () => page.getByRole("dialog");
  const openManager = async () => {
    if (!(await button(page, "개인 확장").isVisible()))
      await button(page, "프로젝트 패널 열기/닫기").click();
    await button(page, "개인 확장").click();
    await expect(manager()).toBeVisible();
  };
  const closeManager = async () => {
    await button(manager(), "닫기").click();
    if (await button(page, "개인 확장").isVisible())
      await button(page, "프로젝트 패널 열기/닫기").click();
  };
  await openManager();
  await manager()
    .getByLabel("확장 manifest JSON")
    .fill(JSON.stringify({ ...manifest, permissions: ["document.read"] }));
  await button(manager(), "확장 등록").click();
  await expect(manager().getByRole("alert")).toContainText(
    /채널|PLUGIN_CHANNELS/,
  );
  await manager().getByLabel("확장 패키지 파일").setInputFiles(spec);
  await expect(manager().getByLabel("확장 manifest JSON")).toHaveValue(
    content.toString(),
  );
  await button(manager(), "확장 등록").click();
  await expect(manager()).toContainText(manifest.id);
  await closeManager();
  await button(page, "오브젝트 더 보기").click();
  await page.getByLabel("추가할 오브젝트 검색").fill(manifest.title);
  await button(page, manifest.title).click();
  await expect(card()).toHaveCount(1);
  const id = await card().getAttribute("data-object-id");
  const item = async () => (await read()).objects.find((o) => o.id === id);
  await expect.poll(async () => (await item())?.data?.factor).toBe(2);
  await expect(number()).toHaveText("—", { timeout: 18000 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const settings = await number().evaluateHandle((element) => {
    const motion =
      element.ownerDocument.defaultView.workAnything.channels.motion;
    const seen = [];
    const unsubscribe = motion.subscribe(() => seen.push(motion.getSnapshot()));
    return { motion, seen, unsubscribe };
  });
  const applied = () => settings.evaluate((o) => o.motion.getSnapshot());
  await expect.poll(applied).toBe(false);
  await settings.evaluate((o) => (o.seen.length = 0));
  await setLocalMotion(page, true);
  await expect.poll(applied).toBe(true);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await setLocalMotion(page, false);
  await expect.poll(applied).toBe(true);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect.poll(applied).toBe(false);
  await settings.evaluate((o) => o.unsubscribe());
  await setLocalMotion(page, true);
  await expect.poll(applied).toBe(true);
  await setLocalMotion(page, false);
  await expect.poll(applied).toBe(false);
  assert.deepEqual(await settings.evaluate((o) => o.seen), [true, false]);
  await settings.dispose();
  await expect(number()).toHaveText("—");
  mark(
    "SDK meter observed only effective motion changes, then unsubscribed, without enabling a data channel",
  );
  mark(
    "denied a missing permission, installed the SDK-built JSON via file picker, instantiated the real sandbox in .wa",
  );
  const target = crypto.randomUUID();
  await apply([
    { type: "patch", id, changes: { x: 446, y: 455, width: 252, height: 194 } },
    {
      type: "create",
      object: {
        id: target,
        kind: "ade",
        title: "환산값",
        x: 784,
        y: 482,
        width: 400,
        height: 219,
        contentVersion: 1,
        data: { ade: { namespace: "workanything.ade.v1", tool: "metric" } },
      },
    },
  ]);
  const getMetric = () =>
    page.locator('[data-object-id="' + target + '"] .signal-metric');
  const revision = (await show()).revision;
  const first = await connect(
    parameter.id,
    "value",
    id,
    "reading",
    "state",
    "wa.number/v1",
    revision,
  );
  await assert.rejects(
    connect(
      parameter.id,
      "change",
      id,
      "confirmed",
      "event",
      "wa.pulse/v1",
      revision,
    ),
    (err) =>
      JSON.parse(err.stdout).error.code === "REVISION_CONFLICT" &&
      err.code === 4,
  );
  const command = await connect(
    parameter.id,
    "set",
    id,
    "apply",
    "command",
    "wa.set-number/v1",
  );
  const event = await connect(
    parameter.id,
    "change",
    id,
    "confirmed",
    "event",
    "wa.pulse/v1",
  );
  const last = await connect(
    id,
    "scaled",
    target,
    "value",
    "state",
    "wa.number/v1",
  );
  await assert.rejects(
    connect(id, "scaled", id, "reading", "state", "wa.number/v1"),
  );
  const meta = await show();
  assert.equal(meta.links.length, 6);
  assert.ok(!JSON.stringify(meta).includes(privateText));
  evidence.declarations = meta.links;
  await expect(getMetric()).toHaveAttribute("data-status", "denied", {
    timeout: 20000,
  });
  await expect(number()).toHaveText("—");
  await expect(panel().getByRole("button")).toBeHidden();
  mark(
    "CLI metadata only; rejected stale revision and self route; documents and installed packages alone cannot disclose values",
  );
  const focus = async (id) => {
    await page.evaluate(
      (id) =>
        window.dispatchEvent(
          new CustomEvent("workanything:reveal-object", { detail: { id } }),
        ),
      id,
    );
    await expect(button(page, "연결 설정")).toBeVisible();
    await button(page, "연결 설정").click();
  };
  const grant = async (id, mode = "state", allow = true) => {
    await focus(id);
    const menu = page.locator(".ade-wire-menu:popover-open");
    const change = button(
      menu,
      !allow
        ? "허용 취소"
        : mode === "command"
          ? "이 세션에서 변경 요청 허용"
          : "이 세션에서 데이터 전달 허용",
    );
    await expect(change).toBeEnabled();
    await change.click();
    if (await menu.isVisible()) await page.keyboard.press("Escape");
  };
  await grant(first.link);
  await expect(number()).toHaveText("2.5");
  await grant(last.link);
  await expect(getMetric().locator("output")).toHaveText("2.5");
  await grant(event.link);
  await expect(number()).not.toHaveAttribute("data-confirmed", /.+/);
  await grant(command.link, "command");
  await expect(panel().getByRole("button")).toBeHidden();
  await expect(factor()).toBeHidden();
  await expect(panel().getByLabel("배율 미리보기")).toHaveText("× 2");
  await expect(number()).toBeHidden();
  await page.evaluate(
    (id) =>
      window.dispatchEvent(
        new CustomEvent("workanything:reveal-object", { detail: { id } }),
      ),
    initial.objects.find((o) => o.data.ade?.tool === "formula").id,
  );
  await page.keyboard.press("Escape");
  await shot("extension-linked");
  const enter = async () => {
    if (await card().locator(".object-body[inert]").count()) {
      await card().dblclick({ position: { x: 28, y: 26 } });
      await expect(card().locator(".object-body[inert]")).toHaveCount(0);
    }
  };
  await enter();
  await expect(panel().getByRole("button")).toBeVisible();
  await focus(command.link);
  await expect(card()).not.toHaveClass(/\bselected\b/);
  await expect(
    page.locator('[data-connector-id="' + command.link + '"]'),
  ).toHaveAttribute("data-channel-selected", "true");
  await page.keyboard.press("Escape");
  await enter();
  await expect(panel().getByRole("button")).toBeVisible();
  await factor().click();
  await factor().press("Escape");
  await expect(factor()).toBeHidden();
  await expect(card().locator(".object-body[inert]")).toHaveCount(1);
  await expect(number()).toHaveText("2.5");
  mark(
    "preview omits inputs and actions; Escape from the sandbox returns to the canvas without disconnecting",
  );
  await enter();
  await factor().click();
  await factor().fill("2.4");
  await factor().press("Enter");
  await factor().blur();
  await expect.poll(async () => (await item()).data.factor).toBe(2.4);
  await expect(getMetric().locator("output")).toHaveText("3");
  await button(page, "실행 취소").click();
  await expect.poll(async () => (await item()).data.factor).toBe(2);
  await expect(getMetric().locator("output")).toHaveText("2.5");
  await button(page, "다시 실행").click();
  await expect.poll(async () => (await item()).data.factor).toBe(2.4);
  mark(
    "renderer revision edit, live fan-out to metric, persisted undo and redo",
  );
  await expect(number()).toHaveText("3");
  await expect(factor()).toBeEnabled();
  await enter();
  await panel().getByRole("button").click();
  await expect
    .poll(
      async () =>
        (await read()).objects.find((o) => o.id === parameter.id).data.ade
          .value,
    )
    .toBe(3);
  await expect(number()).toHaveAttribute("data-confirmed", "3");
  await expect(getMetric().locator("output")).toHaveText("7.2");
  await grant(command.link, "command", false);
  await expect(panel().getByRole("button")).toBeHidden();
  await grant(first.link, "state", false);
  await expect(number()).toHaveText("—");
  await expect(getMetric().locator("output")).toHaveCount(0);
  await shot("extension-revoked");
  mark(
    "command from sandbox changed the slider; event arrived once; revocation cleared both values and blocked writes",
  );
  await grant(first.link);
  await expect(number()).toHaveText("7.2");
  page = await reopen();
  await expect(number()).toHaveText("—", { timeout: 20000 });
  await expect(factor()).toHaveValue("2.4");
  await expect(getMetric()).toHaveAttribute("data-status", "denied");
  await grant(first.link);
  await expect(number()).toHaveText("7.2");
  const setEnabled = async (enabled) => {
    await call("pluginRequest", {
      path: "/plugins/" + manifest.id + "/versions/" + manifest.packageVersion,
      method: "POST",
      body: { enabled },
    });
    await page.evaluate(() =>
      window.dispatchEvent(new Event("workanything:plugins-changed")),
    );
  };
  await setEnabled(false);
  await expect(card().getByLabel("보존한 확장 데이터")).toContainText("2.4");
  await setEnabled(true);
  await expect(number()).toHaveText("—");
  assert.equal((await item()).data.factor, 2.4);
  mark(
    "reopen and package disable/restore kept data, dropped session grants and required re-approval",
  );
}
