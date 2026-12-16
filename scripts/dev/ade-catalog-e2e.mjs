import { expect } from "@playwright/test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { readFile } from "node:fs/promises";
export async function run({
  page,
  read,
  apply,
  add,
  focus,
  button,
  shot,
  saveTo,
  mark,
  evidence,
  privateText,
  cli,
  owner,
  canvas,
  reopen,
}) {
  const objects = async () => (await read()).objects;
  const template = (await objects()).find((o) => o.data.ade?.tool === "agent");
  const shelf = await add("marketplace", "확장 보관함");
  const panel = () =>
    page.locator('[data-object-id="' + shelf.id + '"] .ade').first();
  const action = (s) => button(panel(), s);
  const label = (s) => panel().getByLabel(s, { exact: true });
  const created = {},
    digest = {};
  const placement = async (kind, version = "1.0.0") =>
    (await objects()).filter(
      (o) =>
        (o.data.ade?.edition?.id === "studio." + kind &&
          o.data.ade?.edition.version === version) ||
        (o.kind === "plugin:studio." + kind &&
          o.data.pluginVersion === version),
    );
  const show = async (id) =>
    page.evaluate(
      (id) =>
        window.dispatchEvent(
          new CustomEvent("workanything:reveal-object", { detail: { id } }),
        ),
      id,
    );
  const listing = async () => {
    if (await action("보관함 목록").isVisible())
      await action("보관함 목록").click();
    await expect(action("새 패키지")).toBeVisible();
    await label("확장 검색").clear();
  };
  const version = async (kind, v = "1.0.0") => {
    await listing();
    const latest = panel().locator(
      ".ade-catalog>button[aria-label^='studio." + kind + "@']",
    );
    await latest.click();
    if (await label("배포 버전").isVisible()) {
      const item = label("배포 버전")
        .locator("option")
        .filter({ hasText: v })
        .first();
      await label("배포 버전").selectOption(await item.getAttribute("value"));
    } else await expect(panel().locator("code")).toContainText(v);
  };
  const back = async () => {
    await expect(panel()).not.toHaveAttribute("data-zoom", "edit");
    await page.keyboard.press("Alt+ArrowLeft");
    await expect(panel()).toHaveAttribute("data-zoom", "edit");
    await listing();
  };
  const kinds = {
    object: "드롭 확률",
    agent: "밸런스 검토",
    skill: "검토 기준",
    template: "성장 곡선",
    workflow: "기초 통계",
    renderer: "측정 눈금",
    inspector: "범위 조정",
    integration: "단위 변환",
    domain: "분석 작업대",
  };
  evidence.catalog = [];
  let firstFile;
  for (const [kind, title] of Object.entries(kinds)) {
    await action("새 패키지").click();
    await label("배포 종류").selectOption(kind);
    if (kind === "agent") await label("배포 원본").selectOption(template.id);
    await label("패키지 ID").fill("studio." + kind);
    await label("패키지 이름").fill(title);
    if (kind === "integration") {
      await expect(panel().getByLabel("배율")).toHaveValue("2");
      await panel().getByLabel("배율").fill("3");
      await action("JSON").click();
      assert.equal(
        JSON.parse(await label("패키지 정의").inputValue()).scale,
        3,
      );
      await action("설정").click();
      await panel().getByLabel("배율").fill("2");
    }
    if (kind === "renderer") await shot("package-renderer-form");
    await action("게시").click();
    await expect(action("설치")).toBeEnabled();
    const dest = await saveTo(kind + ".wa-pack.json");
    await action("배포본 저장").click();
    const file = await dest();
    const text = await readFile(file, "utf8");
    assert.ok(!text.includes(privateText));
    assert.ok(!text.includes(template.id));
    const data = JSON.parse(text);
    assert.equal(data.edition.component.kind, kind);
    assert.equal(data.edition.version, "1.0.0");
    digest[kind] = data.digest;
    if (kind === "object") firstFile = file;
    if (kind === "agent")
      assert.equal(data.edition.component.role, template.data.ade.role);
    if (kind === "inspector") await shot("package-inspector");
    await action("설치").click();
    await expect(action("캔버스에 추가")).toBeEnabled();
    await action("캔버스에 추가").click();
    await expect
      .poll(async () => (await placement(kind)).length)
      .toBe(kind === "domain" ? 2 : kind === "template" ? 3 : 1);
    const placed = await placement(kind);
    created[kind] = placed[0].id;
    if (kind === "template")
      created.slider = placed.find((o) => o.data.ade?.tool === "parameter").id;
    for (const o of placed) {
      if (o.kind.startsWith("plugin:"))
        assert.deepEqual(o.data.spec, data.edition.component);
      else assert.equal(o.data.ade.edition.digest, data.digest);
    }
    await back();
    const details = {
      kind,
      first: data.digest,
      placed: placed.map((o) => (o.kind === "ade" ? o.data.ade.tool : o.kind)),
    };
    evidence.catalog.push(details);
    if (kind === "skill") {
      await version(kind);
      await label("스킬 대상").selectOption(created.agent);
      await action("지침 추가").click();
      await expect
        .poll(async () => (await placement("agent"))[0].data.ade.instructions)
        .toContain(data.edition.component.markdown);
      await back();
    }
    await version(kind);
    await action("새 버전").click();
    await expect(label("패키지 버전")).toHaveValue("1.0.1");
    await label("패키지 이름").fill(title + " 2");
    await action("게시").click();
    await action("설치").click();
    await expect(action("캔버스에 추가")).toBeEnabled();
    assert.equal((await placement(kind, "1.0.1")).length, 0);
    const newer = (await objects()).find(
      (o) =>
        o.data.ade?.publication?.edition?.id === "studio." + kind &&
        o.data.ade.publication.edition.version === "1.0.1",
    );
    details.second = newer.data.ade.publication.digest;
    assert.notEqual(details.second, details.first);
    await listing();
    mark(
      kind +
        ": posted, downloaded, installed, created, bumped and kept old version",
    );
  }
  await shot("package-shelf");
  await label("확장 검색").fill("단위 변환");
  await expect(panel().locator(".ade-catalog>button")).toHaveCount(1);
  await label("확장 검색").press("Enter");
  await expect(label("배포 버전").locator("option")).toHaveCount(2);
  await listing();
  await label("확장 검색").clear();
  const modified = JSON.parse(await readFile(firstFile, "utf8"));
  modified.edition.title = "tampered";
  await label("배포본 파일").setInputFiles({
    name: "malformed.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(modified)),
  });
  await expect(panel().getByRole("alert")).toContainText("해시");
  await label("배포본 파일").setInputFiles(firstFile);
  await expect(action("캔버스에 추가")).toBeEnabled();
  await listing();
  await label("배포본 파일").setInputFiles(
    resolve(".analysis/canvas-ade/sample.wa-pack.json"),
  );
  await expect(panel().locator("code")).toHaveText("sample.scale@1.2.0");
  await action("설치").click();
  await expect(action("캔버스에 추가")).toBeEnabled();
  await listing();
  mark(
    "detected altered content, recognized original and installed the package created by an offline SDK consumer",
  );
  const metric = crypto.randomUUID();
  await apply(
    ["slider", "renderer", "inspector", "integration"]
      .map((key, i) => ({
        type: "patch",
        id: created[key],
        changes: { x: 100 + (i % 2) * 380, y: 4500 + Math.floor(i / 2) * 235 },
      }))
      .concat({
        type: "create",
        object: {
          id: metric,
          kind: "ade",
          title: "변환된 값",
          x: 875,
          y: 4735,
          width: 294,
          height: 164,
          contentVersion: 1,
          data: { ade: { namespace: "workanything.ade.v1", tool: "metric" } },
        },
      }),
  );
  const connect = async (
    source,
    output,
    target,
    input,
    mode = "state",
    contract = "wa.number/v1",
  ) => {
    const endpoints = async () =>
      (await objects())
        .filter((o) => o.id === source || o.id === target)
        .map((o) => [o.id, o.kind, o.data]);
    const expected = await endpoints();
    assert.equal(expected.length, 2);
    for (let i = 0; i < 4; i++) {
      assert.deepEqual(await endpoints(), expected);
      const { revision, links } = await cli(
        ...owner,
        "ade",
        "channels",
        "--canvas",
        canvas,
      );
      assert.ok(!links.some((w) => w.target === target && w.input === input));
      try {
        return (
          await cli(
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
            revision,
          )
        ).link;
      } catch (e) {
        if (!/최신 문서 버전|REVISION_CONFLICT/.test(e.stdout ?? "") || i === 3)
          throw e;
        evidence.savedRevisionChanges =
          (evidence.savedRevisionChanges ?? 0) + 1;
      }
    }
  };
  const cables = [];
  for (const kind of ["renderer", "inspector", "integration"])
    cables.push(await connect(created.slider, "value", created[kind], "value"));
  cables.push(await connect(created.integration, "result", metric, "value"));
  const command = await connect(
    created.slider,
    "set",
    created.inspector,
    "apply",
    "command",
    "wa.set-number/v1",
  );
  const grant = async (id, command = false) => {
    const wire = page.locator('[data-connector-id="' + id + '"]');
    await expect(wire).toBeAttached({ timeout: 20000 });
    await show(id);
    await expect(wire).toHaveAttribute("data-channel-selected", "true");
    await button(page, "연결 설정").click();
    await expect(wire).toHaveAttribute("data-channel-selected", "true");
    const menu = page.locator(".ade-wire-menu:popover-open");
    await button(
      menu,
      command ? "이 세션에서 변경 요청 허용" : "이 세션에서 데이터 전달 허용",
    ).click();
    if (await menu.isVisible()) await page.keyboard.press("Escape");
  };
  const card = (kind) =>
    page.locator('[data-object-id="' + created[kind] + '"]').first();
  const frame = (kind) =>
    card(kind).frameLocator("iframe").frameLocator("#renderer");
  const gauge = () => frame("renderer").locator("output");
  const output = () =>
    page.locator('[data-object-id="' + metric + '"] .signal-metric output');
  await show(created.inspector);
  await expect(gauge()).toHaveText("—", { timeout: 15000 });
  for (const id of cables) await grant(id);
  await expect(gauge()).toHaveText("1");
  await expect(output()).toHaveText("2");
  const edit = async () => {
    await show(created.inspector);
    await card("inspector").dblclick({ position: { x: 35, y: 20 } });
    return frame("inspector").getByLabel("연결 값");
  };
  // A CLI receipt may precede the owner's change reaching this renderer.
  const commandWire = page.locator('[data-connector-id="' + command + '"]');
  await expect(commandWire).toBeAttached({ timeout: 20000 });
  await expect(await edit()).toBeDisabled();
  await expect(card("inspector")).toHaveClass(/\bediting\b/);
  // Switch straight from a sandboxed editor to a command wire. Do this
  // before and after the first paint, without postponing the jump for a
  // diagnostic capture or a timer that could hide a focus race.
  for (let n = 0; n < 6; n++) {
    await show(command);
    await expect(commandWire).toHaveAttribute("data-channel-selected", "true");
    await expect(button(page, "연결 설정")).toBeVisible();
    await expect(card("inspector")).not.toHaveClass(/\bselected\b/);
    const control = await edit();
    await expect(control).toBeDisabled();
    if (n % 2 === 0)
      await expect(card("inspector").locator("iframe")).toBeFocused();
  }
  await grant(command, true);
  await expect(card("inspector")).not.toHaveClass(/\bselected\b/);
  evidence.inspectorToCommand = { repetitions: 6, grantedAfterSwitches: true };
  const range = await edit();
  await expect(range).toBeEnabled();
  await range.press("ArrowRight");
  await expect
    .poll(
      async () =>
        (await placement("template")).find((o) => o.id === created.slider).data
          .ade.value,
    )
    .toBeCloseTo(1.05);
  await expect(gauge()).toHaveText("1.05");
  await expect(output()).toHaveText("2.1");
  await shot("package-controls");
  mark(
    "no data before grant, no writes with only data grants; approved inspector 1 → 1.05, renderer 1.05, adapter 2.1",
  );
  page = await reopen();
  await show(created.inspector);
  await expect(gauge()).toHaveText("—", { timeout: 15000 });
  await focus(shelf.id);
  const ids = new Set(Object.values(created));
  const payload = async () =>
    (await objects())
      .filter((o) => ids.has(o.id))
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((o) => [o.id, o.data]);
  const previous = await payload();
  for (const kind of Object.keys(kinds)) {
    await version(kind);
    await action("제거").click();
    await action("설치 제거").click();
    await expect(action("설치")).toBeEnabled();
    await listing();
    await expect(action("studio." + kind + "@1.0.1")).toContainText("설치됨");
  }
  page = await reopen();
  assert.deepEqual(await payload(), previous);
  await show(created.inspector);
  await expect(card("inspector").locator("iframe")).toHaveCount(0);
  await expect(card("inspector")).toContainText("범위 조정");
  await expect(card("inspector").getByLabel("보존한 확장 데이터")).toBeHidden();
  await shot("package-fallback");
  await card("inspector").dblclick({ position: { x: 30, y: 20 } });
  await card("inspector").locator("summary").click();
  await expect(
    card("inspector").getByLabel("보존한 확장 데이터"),
  ).toContainText("studio.inspector");
  await focus(shelf.id);
  await label("배포본 파일").setInputFiles(firstFile);
  await action("설치").click();
  await expect(action("캔버스에 추가")).toBeEnabled();
  assert.deepEqual(await payload(), previous);
  mark(
    "all nine prior editions uninstalled, new versions available, original objects unchanged after relaunch; file reinstallation retained original data",
  );
}
