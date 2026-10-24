import { expect, test, type Page } from "@playwright/test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { artifactPath } from "./artifacts";
import type { CanvasObject } from "../src/document";
const execute = promisify(execFile);
test("잘못된 CLI 디자인 원문의 두 앱 fallback·Inspector 복구·개인 undo·JSON 초안 충돌", async ({
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(90000);
  const stamp = Date.now(),
    password = "Design-recovery-test-passphrase!";
  const register = async (name: string) =>
    (
      await request.post("/api/register", {
        data: {
          name,
          email: `design-recovery-${name}-${stamp}@example.test`,
          password,
        },
      })
    ).json();
  const owner = await register("owner"),
    member = await register("member"),
    headers = { Authorization: `Bearer ${owner.token}` };
  const { project } = await (
    await request.post("/api/projects", {
      headers,
      data: { title: "잘못된 디자인 복구" },
    })
  ).json();
  const { canvas } = await (
    await request.post(`/api/projects/${project.id}/canvases`, {
      headers,
      data: { title: "원문·기본 표시·수정" },
    })
  ).json();
  await request.post(`/api/projects/${project.id}/members`, {
    headers,
    data: { email: member.user.email, role: "editor" },
  });
  const read = async () =>
    (await request.get(`/api/canvases/${canvas.id}`, { headers })).json();
  const get = async (id: string) =>
    (await read()).objects.find((object: CanvasObject) => object.id === id);
  const broken: CanvasObject = {
    id: "broken-design",
    kind: "shape",
    title: "복구할 오브젝트",
    text: "본문은 보존됩니다",
    x: 0,
    y: 0,
    width: 280,
    height: 160,
    z: 0,
    color: "#e5e9f4",
    contentVersion: 1,
    data: {
      design: {
        fills: {
          red: { id: "red", type: "solid", order: 0, color: "#dd3344" },
        },
      },
      future: { keep: ["원형", 7] },
    },
  };
  const healthy: CanvasObject = {
    ...broken,
    id: "healthy",
    kind: "sticky",
    title: "정상 오브젝트",
    text: "다른 사용자의 편집",
    x: 350,
    data: {},
  };
  const created = await request.post(`/api/canvases/${canvas.id}/commands`, {
    headers,
    data: {
      protocolVersion: 1,
      schemaVersion: 1,
      idempotencyKey: crypto.randomUUID(),
      operations: [broken, healthy].map((object) => ({
        type: "create",
        object,
      })),
    },
  });
  expect(created.ok()).toBeTruthy();
  const contexts = await Promise.all([
      browser.newContext({ viewport: { width: 1550, height: 1000 } }),
      browser.newContext({ viewport: { width: 1550, height: 1000 } }),
    ]),
    [a, b] = await Promise.all(contexts.map((context) => context.newPage()));
  const errors: string[] = [];
  for (const page of [a, b])
    page.on("pageerror", (error) => errors.push(error.message));
  const open = async (page: Page, auth: unknown) => {
    await page.goto(baseURL!);
    await page.evaluate(
      (auth) =>
        localStorage.setItem("workanything.auth.v1", JSON.stringify(auth)),
      auth,
    );
    await page.goto(`${baseURL}/#canvas=${canvas.id}`);
    await page.reload();
    await expect(page.locator(".save-status")).toContainText("서버에 저장됨");
  };
  const select = async (page: Page, title: string) =>
    page
      .getByRole("listbox", { name: "캔버스 오브젝트" })
      .getByRole("option", { name: title, exact: true })
      .click();
  const editor = async (page: Page) => {
    const details = page.locator(".data-editor");
    if ((await details.getAttribute("open")) === null)
      await details.locator("summary").click();
    return details;
  };
  await open(a, owner);
  await open(b, member);
  await select(a, broken.title);
  await select(b, broken.title);
  const initial = await read(),
    raw = (await get(broken.id)).data;
  const invalid = { ...structuredClone(raw), design: { fills: { bad: null } } };
  const input = artifactPath("design-recovery-command.json");
  await writeFile(
    input,
    JSON.stringify(
      {
        protocolVersion: 1,
        schemaVersion: 1,
        expectedRevision: initial.revision,
        idempotencyKey: crypto.randomUUID(),
        operations: [
          { type: "patch", id: broken.id, changes: { data: invalid } },
        ],
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );
  expect(process.env.WA_TEST_CLI).toBeTruthy();
  const env: NodeJS.ProcessEnv = { ...process.env, WA_TOKEN: owner.token };
  delete env.WA_PASSWORD;
  const { stdout } = await execute(
    process.env.WA_TEST_CLI!,
    [
      "--server",
      baseURL!,
      "--config",
      join(process.env.WA_TEST_CLI_CONFIG_HOME!, "private.json"),
      "apply",
      "--canvas",
      canvas.id,
      "--input",
      input,
    ],
    { env, timeout: 10000, maxBuffer: 1024 * 1024 },
  );
  const receipt = JSON.parse(stdout);
  expect(receipt.ok).toBe(true);
  await writeFile(
    artifactPath("design-recovery-cli.json"),
    JSON.stringify(receipt, null, 2),
  );
  for (const page of [a, b]) {
    await expect(
      page.getByRole("region", { name: "디자인 데이터 복구" }),
    ).toContainText("data.design.fills.bad");
    const recovery = page.getByRole("region", { name: "디자인 데이터 복구" });
    await recovery.scrollIntoViewIfNeeded();
    const box = await recovery.boundingBox(),
      notice = await recovery.getByRole("alert").boundingBox();
    expect(notice!.y).toBeGreaterThanOrEqual(box!.y);
    expect(notice!.y + notice!.height).toBeLessThanOrEqual(
      box!.y + box!.height + 1,
    );
    await expect(
      page.locator('[data-design-node="broken-design"] .design-issue'),
    ).toContainText("data.design.fills.bad");
    expect(
      await page
        .locator('[data-design-node="broken-design"]')
        .evaluate((el) => getComputedStyle(el).backgroundColor),
    ).toBe("rgb(229, 233, 244)");
  }
  expect((await get(broken.id)).data).toEqual(invalid);
  const invalidRevision = (await read()).revision;
  await a.screenshot({ path: artifactPath("design-invalid-owner.png") });
  await b.screenshot({ path: artifactPath("design-invalid-member.png") });
  expect((await read()).revision).toBe(invalidRevision); // Rendering never repairs the document.
  const details = await editor(a),
    textarea = details.getByLabel("오브젝트 JSON 데이터", { exact: true });
  const corrected = structuredClone(invalid);
  corrected.design = {
    fills: { blue: { id: "blue", order: 0, type: "solid", color: "#3355cc" } },
  };
  const draft = JSON.stringify(corrected, null, 2);
  await textarea.fill(draft);
  await select(b, healthy.title);
  await b.getByLabel("X", { exact: true }).fill("500");
  await b.getByLabel("X", { exact: true }).press("Tab");
  await expect.poll(async () => (await get(healthy.id)).x).toBe(500);
  await expect(textarea).toHaveValue(draft); // Unrelated remote data must not erase a recovery draft.
  await details.getByRole("button", { name: "적용", exact: true }).click();
  for (const page of [a, b]) {
    await expect(
      page.locator('[data-design-node="broken-design"] .design-issue'),
    ).toHaveCount(0);
    await expect
      .poll(() =>
        page
          .locator('[data-design-node="broken-design"]')
          .evaluate((el) => getComputedStyle(el).backgroundImage),
      )
      .toContain("51, 85, 204");
  }
  expect((await get(broken.id)).data.future).toEqual(raw.future);
  expect((await get(broken.id)).text).toBe(broken.text);
  await a.getByRole("button", { name: "실행 취소", exact: true }).click();
  await expect
    .poll(async () => (await get(broken.id)).data.design)
    .toEqual(invalid.design);
  await expect(
    b.locator('[data-design-node="broken-design"] .design-issue'),
  ).toContainText("data.design.fills.bad");
  expect((await get(healthy.id)).x).toBe(500);
  await a.getByRole("button", { name: "다시 실행", exact: true }).click();
  await expect
    .poll(async () => (await get(broken.id)).data.design)
    .toEqual(corrected.design);
  await select(b, broken.title);
  const otherDetails = await editor(b),
    otherText = otherDetails.getByLabel("오브젝트 JSON 데이터", {
      exact: true,
    });
  await expect
    .poll(async () => JSON.parse(await textarea.inputValue()).design)
    .toEqual(corrected.design);
  await expect
    .poll(async () => JSON.parse(await otherText.inputValue()).design)
    .toEqual(corrected.design);
  const local = JSON.parse(await textarea.inputValue());
  local.future.note = "개인 복구 초안";
  const localDraft = JSON.stringify(local, null, 2);
  await textarea.fill(localDraft);
  const remote = JSON.parse(await otherText.inputValue());
  remote.future.peer = "상대가 보존한 값";
  await otherText.fill(JSON.stringify(remote, null, 2));
  await otherDetails.getByRole("button", { name: "적용", exact: true }).click();
  await expect(details).toContainText("작성 중인 JSON은 보존");
  await expect(textarea).toHaveValue(localDraft);
  await expect(
    details.getByRole("button", { name: "적용", exact: true }),
  ).toBeDisabled();
  expect((await get(broken.id)).data.future).toEqual({
    ...raw.future,
    peer: "상대가 보존한 값",
  });
  await details
    .getByRole("button", { name: "최신 JSON 불러오기", exact: true })
    .click();
  const latest = JSON.parse(await textarea.inputValue());
  expect(latest.future.peer).toBe("상대가 보존한 값");
  latest.future.note = "개인 복구 초안";
  await textarea.fill(JSON.stringify(latest, null, 2));
  await details.getByRole("button", { name: "적용", exact: true }).click();
  await expect
    .poll(async () => (await get(broken.id)).data.future)
    .toEqual({
      ...raw.future,
      peer: "상대가 보존한 값",
      note: "개인 복구 초안",
    });
  await expect
    .poll(async () => JSON.parse(await otherText.inputValue()).future)
    .toEqual({
      ...raw.future,
      peer: "상대가 보존한 값",
      note: "개인 복구 초안",
    });
  await writeFile(
    artifactPath("design-recovery-final.json"),
    JSON.stringify({ objects: (await read()).objects, errors }, null, 2),
  );
  expect((await get(broken.id)).data.design).toEqual(corrected.design);
  for (const page of [a, b])
    await expect(
      page.locator('[data-design-node="broken-design"] .design-issue'),
    ).toHaveCount(0);
  await a.screenshot({ path: artifactPath("design-recovered-owner.png") });
  expect(errors).toEqual([]);
  await Promise.all(contexts.map((context) => context.close()));
});
