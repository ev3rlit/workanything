import { expect as base } from "@playwright/test";
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { answer, create, request, tool } from "./ade-inputs.mjs";

const expect = base.configure({ timeout: 24000 });
const sha = (data) => createHash("sha256").update(data).digest("hex");
export async function reviewImages(ctx, plan) {
  const {
    output,
    apply,
    page,
    read,
    focus,
    mark,
    evidence,
    shot,
    button,
    call,
    project,
    cli,
  } = ctx;
  const all = async () => (await read()).objects;
  const card = (id) =>
    page.locator('[data-object-id="' + id + '"] .ade').first();
  const model = tool("model", "초기 모델", 2240, 25);
  const image = tool("art", "캐릭터 원본", 2240, 630);
  const actor = tool("agent", "시안 검토", 3050, 65, {
    role: "캐릭터 아티스트",
    goal: "기획서와 원본에 맞는 이전 생성 시안 세 장을 모아 비교할 수 있게 해 주세요.",
    model: "Codex · ImageGen 원본",
    criteria: "새싹, 등불, 나방의 이름과 생성 프롬프트를 각 이미지에 연결",
  });
  await apply(create([model, image, actor]));
  const render = (await focus(model.id))
    .locator(".ade-model-viewport canvas")
    .last();
  await expect(render).toHaveAttribute("data-ready", "true");
  const originalFile = path.join(output, "초기 형태.png");
  const png = await render.screenshot({ path: originalFile, scale: "css" });
  assert.ok(png.length > 2000);
  const originCard = await focus(image.id);
  await originCard
    .getByLabel("이미지 파일", { exact: true })
    .setInputFiles(originalFile);
  const original = async () => (await all()).find((o) => o.id === image.id);
  await expect
    .poll(async () => (await original()).data.ade.asset?.digest)
    .toBe(sha(png));
  await expect(originCard.locator("canvas.ade-raster").first()).toBeVisible();
  const source = await original();
  const packet = await request(ctx, actor, [plan, source], [], "art-review", [
    source,
  ]);
  const approved = await cli("ade", "inspect", "--request", packet.file);
  assert.equal(approved.request.illustrations.length, 1);
  const picture = approved.request.illustrations[0];
  assert.equal(picture.id, source.id);
  assert.equal(sha(Buffer.from(picture.base64, "base64")), picture.digest);
  assert.equal(
    JSON.stringify(approved.request).includes(source.data.ade.asset.url),
    false,
  );
  // Replay three real ImageGen deliverables from the reviewed asset library.
  // The test neither requests new images nor pays a provider.
  const entry = path.join(output, "art-provider.mjs");
  await build({
    stdin: {
      contents:
        'export {concepts,conceptPrompts} from "./apps/web/src/ade/game/concepts.ts"; export {imageReply} from "@workanything/ade-sdk/images"',
      resolveDir: process.cwd(),
    },
    platform: "node",
    format: "esm",
    bundle: true,
    outfile: entry,
  });
  const { concepts, conceptPrompts, imageReply } = await import(
    pathToFileURL(entry).href
  );
  const files = concepts.map((c) =>
    path.join(process.cwd(), "apps/web/public", c.src),
  );
  const raw = await Promise.all(files.map((file) => readFile(file)));
  const body = await imageReply(
    "루미 · 캐릭터 시안",
    concepts.map(({ name }, i) => ({
      title: name,
      prompt: conceptPrompts[i],
      file: new Blob([raw[i]], { type: "image/png" }),
    })),
  );
  const answerCard = await answer(ctx, packet, body);
  const review = await focus(answerCard.id);
  const input = review.getByLabel("응답 이미지 파일", { exact: true });
  const outputs = async () =>
    (await all()).filter(
      (o) =>
        o.data.ade?.sourceId === answerCard.id &&
        o.data.ade.kind === "agent-image",
    );
  await input.setInputFiles([files[0], originalFile, files[2]]);
  await expect(review.getByRole("alert")).toContainText("일치하지");
  assert.equal((await outputs()).length, 0);
  await input.setInputFiles([files[2], files[0], files[1]]);
  await expect.poll(async () => (await outputs()).length).toBe(3);
  const saved = await outputs();
  for (let i = 0; i < 3; i++) {
    const obj = saved.find((o) => o.title === concepts[i].name);
    const spec = obj.data.ade;
    assert.equal(spec.concept, i);
    assert.equal(spec.prompt, conceptPrompts[i]);
    assert.equal(spec.asset.digest, sha(raw[i]));
    const stored = await call("readPersonalAsset", {
      url: spec.asset.url,
      projectSession: project.session,
    });
    assert.equal(sha(Buffer.from(stored.base64, "base64")), sha(raw[i]));
    assert.equal(spec.sourceVersions[0].objectId, answerCard.id);
    assert.ok(!JSON.stringify(obj).includes(path.basename(files[i])));
  }
  await expect(review.locator(".ade-image-options canvas")).toHaveCount(4);
  const sizes = await review
    .locator(".ade-image-options canvas")
    .evaluateAll((nodes) => nodes.map((c) => [c.width, c.height]));
  assert.ok(sizes.every((s) => Math.max(...s) <= 640 && Math.min(...s) > 1));
  evidence.displaySizes = sizes;
  await page.keyboard.press("Escape");
  await button(page, "실행 취소").click();
  await expect.poll(async () => (await outputs()).length).toBe(0);
  await button(page, "다시 실행").click();
  await expect.poll(async () => (await outputs()).length).toBe(3);
  mark(
    "explicit call with one authorized WebP and original brief, previously generated ImageGen files prepared with external SDK, wrong file refused before changes, out-of-order matching by digest, original bytes re-read from project, single undo/redo",
  );
  const panel = await focus(answerCard.id);
  await expect(panel.locator(".ade-image-options canvas")).toHaveCount(4);
  await button(panel, "전체 화면").click();
  await expect(panel).toHaveAttribute("data-zoom", "full");
  const radio = (name) => panel.getByRole("radio", { name, exact: true });
  await radio("새싹").click();
  await page.keyboard.press("ArrowRight");
  await expect(radio("등불")).toBeFocused();
  await expect(radio("등불")).toHaveAttribute("aria-checked", "true");
  const note = "작은 화면에서도 노란 실루엣이 배경과 구분된다.";
  await panel.getByLabel("시안 선택 이유").fill(note);
  await shot("response-compare");
  await button(panel, "이 시안 채택").click();
  const chosen = saved.find((o) => o.title === "등불");
  const choices = async () =>
    (await all()).filter(
      (o) =>
        o.data.ade?.kind === "image-choice" &&
        o.data.ade.sourceId === answerCard.id,
    );
  await expect.poll(async () => (await choices())[0]?.text).toBe(note);
  const decision = (await choices())[0];
  assert.equal(decision.data.ade.selectedId, chosen.id);
  assert.equal(decision.data.ade.digest, sha(raw[1]));
  await button(panel, "전체 화면 나가기").click();
  await expect(panel).toHaveAttribute("data-zoom", "edit");
  await shot("response-chosen");
  await button(panel, "이미지 열기").click();
  await expect(
    card(chosen.id).locator("canvas.ade-raster").first(),
  ).toBeVisible();
  await expect(
    card(answerCard.id).locator(".ade-contact-sheet button"),
  ).toHaveCount(0);
  await shot("response-art");
  evidence.art = {
    source: sha(png),
    authorizedWebP: picture.digest,
    provider: "ImageGen · reused original files; no fresh generation",
    files: raw.map(sha),
    choice: decision.data.ade.digest,
    note,
  };
  mark(
    "reference and three options together in focus mode; selected by arrow key; authored reason, provenance and new asset linked to the response",
  );
  return { chosen, decision, answerCard, source };
}
export async function run(ctx) {
  const plan = (await ctx.read()).objects.find((o) => o.kind === "markdown");
  const { decision, answerCard } = await reviewImages(ctx, plan);
  await ctx.reopen();
  const panel = await ctx.focus(answerCard.id);
  await expect(panel.locator(".ade-image-options canvas")).toHaveCount(4);
  await expect(panel.getByRole("radio", { name: "등불" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  assert.equal(
    (await ctx.read()).objects.find((o) => o.id === decision.id).text,
    decision.text,
  );
  ctx.mark(
    "same selection, receipt, three original responses and authorized reference after reopening",
  );
}
