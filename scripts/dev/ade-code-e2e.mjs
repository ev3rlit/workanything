import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { expect as base } from "@playwright/test";
import assert from "node:assert/strict";
const exec = promisify(execFile);
const expect = base.configure({ timeout: 20000 });
const sha = (text) => createHash("sha256").update(text).digest("hex");

export async function run(ctx) {
  let { page } = ctx;
  const { app, read, shot, button, output, reopen, evidence, mark, file } = ctx;
  const folder = path.join(output, "price-library"),
    name = "quote.ts";
  const source = path.join(folder, name),
    contents = () => readFile(source, "utf8");
  const fixture = (body) =>
    "export function price(cents: number, count: number) {\r\n  return " +
    body +
    ";\r\n}\r\n";
  const first = fixture("cents"),
    second = fixture("cents + count"),
    third = fixture("cents * count");
  const git = async (...args) =>
    (
      await exec(
        "git",
        [
          "-c",
          "user.name=Fixture",
          "-c",
          "user.email=dev@example.invalid",
          "-c",
          "commit.gpgSign=false",
          "-c",
          "core.hooksPath=",
          ...args,
        ],
        {
          cwd: folder,
          env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
        },
      )
    ).stdout.trim();
  await mkdir(folder);
  await git("init", "-q");
  const versions = [];
  for (const [src, message] of [
    [first, "단가 반환"],
    [second, "수량 계산 변경"],
  ]) {
    await writeFile(source, src);
    await git("add", "--", name);
    await git("commit", "-qm", message);
    versions.push(await git("rev-parse", "HEAD"));
  }
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [folder],
    });
  }, folder);
  const files = button(page, "프로젝트 폴더");
  if ((await files.getAttribute("aria-expanded")) !== "true")
    await files.click();
  await button(page, "폴더 추가").click();
  await button(page, name + " 캔버스에 배치").click();
  if ((await files.getAttribute("aria-expanded")) === "true")
    await files.click();
  const linked = () =>
    page
      .locator(".canvas-object")
      .filter({ has: page.locator(".linked-file") });
  const review = () => page.getByRole("dialog", { name: "로컬 코드 검토" });
  const label = (name) => review().getByLabel(name, { exact: true });
  const press = (name) => button(review(), name).click();
  const task = (mode) => label("코드 작업").selectOption(mode);
  const edit = async (text) => {
    await task("source");
    const body = label("변경안 코드");
    await body.click();
    await body.press("ControlOrMeta+a");
    await page.keyboard.insertText(text.replace(/\r\n/g, "\n"));
  };
  const enter = async () => {
    const id = (await read()).objects.find((o) => o.data.localFileId)?.id;
    assert.ok(id);
    await page.evaluate(
      (id) =>
        window.dispatchEvent(
          new CustomEvent("workanything:reveal-object", { detail: { id } }),
        ),
      id,
    );
    const trigger = button(linked(), "변경 검토 및 테스트");
    await expect(linked().locator(".cm-content")).toBeVisible();
    if (!(await trigger.isVisible()))
      await linked().dblclick({ position: { x: 48, y: 19 } });
    await trigger.click();
    await expect(review()).toBeVisible();
    await expect(label("변경안 코드")).toBeVisible();
  };
  await expect
    .poll(async () => (await read()).objects.some((o) => o.data.localFileId))
    .toBe(true);
  await enter();
  await task("history");
  const log = label("비교할 커밋");
  await expect(log).toHaveValue(versions[1]);
  await log.selectOption(versions[0]);
  await expect(review().locator('[data-change="-"]')).toContainText(
    "return cents;",
  );
  await expect(review().locator('[data-change="+"]')).toContainText(
    "return cents + count;",
  );
  await shot("code-commits");
  const samples = [
    { args: [200, 3], want: 600 },
    { args: [99, 0], want: 0 },
    { args: [2, 2], want: 4 },
  ];
  const tests =
    "[\n" + samples.map((v) => "  " + JSON.stringify(v)).join(",\n") + "\n]";
  await task("tests");
  await expect(label("검사 함수")).toHaveValue("price");
  await label("테스트 입력과 기댓값").fill(tests);
  await press("실행");
  await expect(review().locator("output")).toHaveText("1 / 3 통과");
  await expect(button(review(), "원본에 적용")).toHaveCount(0);
  await shot("code-failed");
  await edit(fixture('cents * "unit"'));
  await press("실행");
  await expect(review().getByRole("alert")).toContainText("TS2363");
  await edit(fixture("typeof globalThis.fetch"));
  await press("실행");
  await expect(review().locator("output")).toHaveText("0 / 3 통과");
  await expect(review().locator(".ade-code-result").first()).toContainText(
    '"undefined"',
  );
  await edit(third);
  await press("실행");
  await press("검사 취소");
  await expect(button(review(), "실행")).toBeVisible();
  await expect(review().locator("output")).toHaveCount(0);
  assert.equal(await contents(), second);
  await page.keyboard.press("Escape");
  await expect(review()).toHaveCount(0);
  mark(
    "bound TypeScript and real local Git revisions, failing assertions, compiler rejection, no host fetch, interrupted test, original unchanged",
  );
  page = await reopen();
  await enter();
  await expect(label("변경안 코드")).toContainText("cents * count");
  await task("tests");
  await expect(label("테스트 입력과 기댓값")).toHaveValue(tests);
  await press("실행");
  await expect(review().locator("output")).toHaveText("3 / 3 통과");
  await press("변경 검토");
  await expect(button(review(), "원본에 적용")).toBeVisible();
  await shot("code-before-write");
  const external = second + "// 외부 가격 정책 확인\r\n";
  await writeFile(source, external);
  await expect(review().getByRole("alert")).toContainText(
    "원본이 바뀌었습니다.",
  );
  await expect(button(review(), "원본에 적용")).toHaveCount(0);
  await shot("code-conflict");
  await press("현재 원본 기준으로 다시 검사");
  await edit(third + "// 외부 가격 정책 확인\r\n");
  await press("실행");
  await expect(review().locator("output")).toHaveText("3 / 3 통과");
  await shot("code-tested");
  assert.equal(await contents(), external);
  await press("변경 검토");
  await press("원본에 적용");
  await expect(review()).toHaveCount(0);
  const adopted = await contents();
  assert.equal(adopted, third + "// 외부 가격 정책 확인\r\n");
  assert.equal(await git("rev-parse", "HEAD"), versions[1]);
  assert.equal(await git("diff", "--name-only"), name);
  assert.equal(await git("diff", "--cached", "--name-only"), "");
  // Execute the exact, byte-compared inert fixture only. No application or user source is loaded by Node.
  const independent = await exec(
    process.execPath,
    [
      "--experimental-strip-types",
      "--input-type=module",
      "-e",
      'import {price} from "./quote.ts"; console.log(JSON.stringify([price(200,3),price(99,0),price(2,2)]))',
    ],
    { cwd: folder },
  );
  assert.deepEqual(
    JSON.parse(independent.stdout),
    samples.map((s) => s.want),
  );
  mark(
    "device-only proposal and cases survived restart, external writes invalidated approval, revised source matched Node, CRLF preserved, no Git changes except unstaged working copy",
  );
  page = await reopen();
  await expect(linked().locator(".cm-content")).toContainText(
    "외부 가격 정책 확인",
  );
  const publicState = JSON.stringify(await read());
  const raw = await readFile(file);
  for (const privateValue of [
    folder,
    "cents * count",
    "외부 가격 정책 확인",
    versions[0],
    "검사 함수",
    tests,
  ]) {
    assert.ok(
      !publicState.includes(privateValue) &&
        !raw.includes(Buffer.from(privateValue)),
    );
  }
  evidence.software = {
    git: await git("--version"),
    source: sha(second),
    adopted: sha(adopted),
    cases: samples,
    independent: JSON.parse(independent.stdout),
  };
  mark(
    "live file restored after owner restart, folder path, source, tests and commit metadata absent from canvas snapshot and .wa bytes",
  );
}
