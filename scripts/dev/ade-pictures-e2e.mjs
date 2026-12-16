import { expect as base } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { writeFile, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
import { create, tool } from "./ade-inputs.mjs";
import { localHost } from "./ade-computing-e2e.mjs";

const expect = base.configure({ timeout: 24000 });
export async function run(ctx) {
  let { page } = ctx;
  const {
    read,
    apply,
    add,
    mark,
    button,
    shot,
    project,
    call,
    output,
    owner,
    canvas,
    cli,
    evidence,
    reopen,
    privateText,
  } = ctx;
  assert.ok(process.env.WA_ADE_COMFY && process.env.WA_ADE_CHECKPOINT);
  const images = {
    port: Number(process.env.WA_ADE_COMFY),
    maxSide: 1280,
    checkpoint: { name: "SD 1-5", file: process.env.WA_ADE_CHECKPOINT },
  };
  const machine = await localHost(ctx, "연필", { images, limitMs: 600000 });
  try {
    const guides = {
      title: "새싹",
      face: "dark navy oval face with two glowing golden eyes",
      proportions: "two heads tall",
      wardrobe: "teal sprout hood and cape",
      style: "soft clay miniature",
      colors: ["#61be94", "#e6bd58", "#244768"],
      portrait: [0.25, 0.25, 0.74, 0.54],
      clothing: [0.25, 0.55, 0.75, 0.86],
    };
    const first = tool("art", "새싹 기준", 450, 150, {
      kind: "style-guide",
      guide: guides,
      concept: 0,
    });
    const privateGuide = tool("art", "미공개", 450, 840, {
      kind: "style-guide",
      guide: { ...guides, face: privateText },
      concept: 1,
    });
    privateGuide.data.private = true;
    const { canvases } = await call("readPersonalWorkspace", {
      projectSession: project.session,
    });
    const other = canvases.find((o) => o.id !== canvas);
    const file = join(output, "guide-fixture.json");
    const revision = (await cli(...owner, "canvas", "show", other.id)).revision;
    await writeFile(
      file,
      JSON.stringify({
        protocolVersion: 1,
        schemaVersion: 1,
        expectedRevision: revision,
        idempotencyKey: randomUUID(),
        operations: create([first, privateGuide]),
      }),
    );
    await cli(...owner, "apply", "--canvas", other.id, "--input", file);
    const baseImage = tool("art", "원화", 1940, 120, { concept: 1 });
    await apply(create([baseImage]));
    const items = async () => (await read()).objects;
    const art = async (kind) =>
      (await items()).filter((o) => o.data.ade?.kind === kind);
    const card = (o) =>
      page.locator('[data-object-id="' + o.id + '"] .ade').first();
    const view = () => card(baseImage);
    const open = async (o) => {
      await expect(card(o)).toBeAttached();
      await page.evaluate(
        (id) =>
          window.dispatchEvent(
            new CustomEvent("workanything:reveal-object", {
              detail: { id, open: true },
            }),
          ),
        o.id,
      );
      await expect(card(o)).toHaveAttribute("data-zoom", "edit");
    };
    const field = (name) => view().getByLabel(name, { exact: true });
    const choose = (value) => field("이미지 작업").selectOption(value);
    await open(baseImage);
    await choose("library");
    await expect(field("기준 캔버스").locator("option")).toHaveCount(2);
    await field("기준 캔버스").selectOption(other.id);
    await expect(field("등록한 기준").locator("option")).toHaveCount(1);
    await expect(field("등록한 기준").locator("option")).toHaveText(
      first.title,
    );
    await shot("image-library");
    await button(view(), "기준 가져오기").click();
    await expect.poll(async () => (await art("style-guide")).length).toBe(1);
    const guide = (await art("style-guide"))[0];
    assert.equal(guide.data.ade.conditions.source.objectId, first.id);
    assert.equal(guide.data.ade.conditions.fromCanvas, other.id);
    assert.deepEqual(guide.data.ade.guide, guides);
    mark(
      "selected another project canvas, excluded its private guide, copied the versioned reference and criteria into the active canvas",
    );
    await open(baseImage);
    await choose("generate");
    await machine.pair(view());
    await field("워크플로 선택").selectOption("blend");
    await field("혼합 이미지").selectOption(guide.id);
    await field("출력 크기").selectOption("256");
    await button(view(), "변형").click();
    await expect(view().getByRole("img", { name: "생성 결과" })).toBeVisible();
    assert.equal((await art("generated-art")).length, 0);
    await shot("image-comfy");
    await button(view(), "결과 저장").click();
    await expect.poll(async () => (await art("generated-art")).length).toBe(1);
    const transformed = (await art("generated-art"))[0],
      tv = transformed.data.ade;
    assert.equal(tv.width, 256);
    assert.equal(tv.conditions.guide, guide.id);
    assert.ok(tv.conditions.workflow.includes("ImageBlend"));
    assert.ok(tv.conditions.reference && tv.conditions.source);
    assert.equal(tv.asset.digest, tv.conditions.result);
    evidence.blend = tv.conditions;
    mark(
      "ComfyUI on CPU loaded two user-selected PNGs, blended at 50%, preview stayed private until adoption; reference checksums matched",
    );
    await open(baseImage);
    await choose("generate");
    await field("워크플로 선택").selectOption("generate");
    await field("스타일 기준").selectOption(guide.id);
    const prompt =
      "A single cute forest spirit with a mint green hood, full body handcrafted toy sculpture, centered, soft studio lighting, smooth blue background";
    await field("프롬프트").fill(prompt);
    await field("출력 크기").selectOption("384");
    await view().getByText("생성 조건", { exact: true }).click();
    await field("생성 시드").fill("513");
    await field("생성 단계").fill("14");
    await field("제외할 내용").fill("text, logo, watermark, collage, noise");
    await shot("image-criteria");
    await button(view(), "생성").click();
    await expect(button(view(), "생성 중단")).toBeVisible();
    await expect
      .poll(
        async () => {
          const viewPanel = view();
          const issue = viewPanel.getByRole("alert");
          return (await issue.count())
            ? await issue.first().innerText()
            : (await viewPanel.getByRole("img", { name: "생성 결과" }).count())
              ? "ready"
              : "working";
        },
        { timeout: 610000, intervals: [200, 400, 1000, 1800] },
      )
      .not.toBe("working");
    await expect(view().getByRole("alert")).toHaveCount(0);
    await expect(view().getByRole("img", { name: "생성 결과" })).toBeVisible();
    await shot("image-generated");
    await button(view(), "결과 저장").click();
    await expect.poll(async () => (await art("generated-art")).length).toBe(2);
    const generated = (await art("generated-art")).find(
      (o) => o.id !== transformed.id,
    );
    const data = generated.data.ade;
    assert.equal(data.width, 384);
    assert.equal(data.conditions.steps, 14);
    assert.equal(data.conditions.seed, 513);
    assert.equal(data.conditions.model, "SD 1-5");
    assert.equal(data.asset.digest, data.conditions.result);
    assert.equal(data.conditions.source, null);
    assert.deepEqual(data.conditions.workflow, [
      "CheckpointLoaderSimple",
      "CLIPTextEncode",
      "CLIPTextEncode",
      "EmptyLatentImage",
      "KSampler",
      "VAEDecode",
      "SaveImage",
    ]);
    for (const key of [
      prompt,
      guides.face,
      guides.style,
      guides.wardrobe,
      guides.proportions,
      ...guides.colors,
    ])
      assert.ok(data.prompt.includes(key));
    assert.equal(data.sourceVersions.length, 2);
    evidence.render = data.conditions;
    await machine.audit(await read());
    const raw = JSON.stringify(data);
    assert.ok(
      !raw.includes(privateText) &&
        !raw.includes(process.env.WA_ADE_CHECKPOINT),
    );
    mark(
      "seeded text-to-image sampling (SD 1.5, 384 square, 14 Euler steps), guide terms and palette included, no raw image or unselected guide in text workflow",
    );
    const verification = await add("verification", "검증");
    const validator = () => card(verification);
    await validator()
      .getByLabel("검증 대상", { exact: true })
      .selectOption(generated.id);
    await validator()
      .getByLabel("검사 방법", { exact: true })
      .selectOption("style");
    await validator()
      .getByLabel("스타일 가이드", { exact: true })
      .selectOption(guide.id);
    await validator()
      .getByLabel(/영역·팔레트/)
      .fill("36");
    await button(validator(), "검사").click();
    const reports = async () =>
      (await items()).filter((o) => o.data.ade?.method === "style");
    await expect.poll(async () => (await reports()).length).toBe(1);
    const result = (await reports())[0].data.ade;
    assert.ok(["passed", "failed"].includes(result.status));
    assert.ok(result.measurements.maximum > 0);
    evidence.style = {
      status: result.status,
      measurements: result.measurements,
    };
    mark(
      "independent region, palette and aspect comparison returned " +
        result.status +
        "; human approval remains separate",
    );
    await open(baseImage);
    await choose("generate");
    await field("워크플로 선택").selectOption("variation");
    await field("스타일 기준").selectOption(guide.id);
    await field("프롬프트").fill(prompt);
    await field("출력 크기").selectOption("384");
    if (!(await field("생성 단계").isVisible()))
      await view().getByText("생성 조건", { exact: true }).click();
    await field("생성 시드").fill("513");
    await field("생성 단계").fill("14");
    await field("제외할 내용").fill("text, logo, watermark, collage, noise");
    await field("얼굴 외 변형").press("Home");
    for (let i = 0; i < 6; i++) await field("얼굴 외 변형").press("ArrowRight");
    await button(view(), "생성").click();
    await expect(view().getByRole("img", { name: "생성 결과" })).toBeVisible({
      timeout: 150000,
    });
    await shot("image-variation");
    await button(view(), "결과 저장").click();
    await expect.poll(async () => (await art("generated-art")).length).toBe(3);
    const variant = (await art("generated-art")).find(
      (o) => o.data.ade.conditions.recipe === "variation",
    );
    const variantData = variant.data.ade;
    assert.equal(variantData.prompt, data.prompt);
    assert.deepEqual(variantData.conditions.keep, guides.portrait);
    assert.ok(variantData.conditions.workflow.includes("ImageCompositeMasked"));
    assert.ok(variantData.conditions.workflow.includes("VAEEncode"));
    assert.equal(variantData.conditions.amount, 0.35);
    await open(verification);
    await validator()
      .getByLabel("검증 대상", { exact: true })
      .selectOption(variant.id);
    await validator()
      .getByLabel("검사 방법", { exact: true })
      .selectOption("style");
    await validator()
      .getByLabel("스타일 가이드", { exact: true })
      .selectOption(guide.id);
    await validator()
      .getByLabel(/영역·팔레트/)
      .fill("36");
    await button(validator(), "검사").click();
    await expect.poll(async () => (await reports()).length).toBe(2);
    const comparison = (await reports()).find((o) =>
      o.data.ade.sourceVersions.some((v) => v.objectId === variant.id),
    ).data.ade;
    assert.ok(
      comparison.measurements.portrait < result.measurements.portrait * 0.33,
    );
    evidence.variation = variantData.conditions;
    evidence.variantStyle = {
      status: comparison.status,
      measurements: comparison.measurements,
    };
    await shot("image-evaluation");
    mark(
      "same prompt, seed, 14 steps and threshold with VAE-encoded guide at 0.35, feathered face mask reduced portrait error to " +
        comparison.measurements.portrait.toFixed(2) +
        "; total " +
        comparison.status,
    );
    await open(generated);
    await card(generated)
      .getByLabel("이미지 작업", { exact: true })
      .selectOption("history");
    await card(generated)
      .getByText("생성 조건", { exact: true })
      .last()
      .click();
    await button(card(generated), "조건 불러오기").last().click();
    await expect(
      card(generated).getByLabel("프롬프트", { exact: true }),
    ).toHaveValue(prompt);
    await expect(
      card(generated).getByLabel("스타일 기준", { exact: true }),
    ).toHaveValue(guide.id);
    await card(generated).getByText("생성 조건", { exact: true }).click();
    await expect(
      card(generated).getByLabel("생성 시드", { exact: true }),
    ).toHaveValue("513");
    await expect(
      card(generated).getByLabel("생성 단계", { exact: true }),
    ).toHaveValue("14");
    assert.equal((await art("generated-art")).length, 3);
    mark(
      "recalled text generation controls, seed and selected guide without appending the guide twice or automatically starting a request",
    );
    page = await reopen();
    await open(generated);
    await card(generated)
      .getByLabel("이미지 작업", { exact: true })
      .selectOption("history");
    await expect(card(generated).locator(".ade-art-history p")).toContainText(
      guides.wardrobe,
    );
    await shot("image-provenance");
    await open(baseImage);
    await choose("generate");
    await expect(field("연결 코드")).toBeVisible();
    assert.equal((await art("generated-art")).length, 3);
    assert.ok((await readdir(machine.root)).includes("tasks.sqlite"));
    const storedBytes = await readFile(ctx.file),
      token = (await readFile(join(machine.root, "pair.txt"), "utf8"))
        .trim()
        .split("#")[1];
    assert.ok(!storedBytes.includes(Buffer.from(token)));
    mark(
      "independent generated assets and prompt history survived restart; machine credentials did not",
    );
  } finally {
    await machine.stop();
  }
}
