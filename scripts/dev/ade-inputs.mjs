import { expect } from "@playwright/test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
export function tool(tool, title, x, y, settings = {}) {
  return {
    id: randomUUID(),
    kind: "ade",
    x,
    y,
    title,
    text: "",
    height: 510,
    width: 640,
    z: 30,
    color: "#ffffff",
    contentVersion: 1,
    data: { ade: { namespace: "workanything.ade.v1", tool, ...settings } },
  };
}
export function wire(
  a,
  output,
  b,
  input,
  mode = "state",
  contract = "wa.number/v1",
) {
  return {
    ...tool("parameter", "", a.x, a.y),
    kind: "connector",
    width: Math.max(10, b.x - a.x),
    height: Math.max(10, b.y - a.y),
    color: "#8ca3c4",
    z: 0,
    data: {
      fromId: a.id,
      toId: b.id,
      relation: "input",
      adeGenerated: true,
      arrow: "none",
      channel: {
        namespace: "workanything.channel.v1",
        mode,
        contract,
        output,
        input,
      },
    },
  };
}

export function agent(name, goal, x, y) {
  return tool("agent", name, x, y, {
    role: name,
    criteria: "자료 버전과 검사 근거 포함",
    goal,
    model: "Codex · 검토 후 CLI",
  });
}
export async function request(
  ctx,
  actor,
  sources,
  write = [],
  name = randomUUID(),
  visual = [],
) {
  const { focus, saveTo, read, button, privateText } = ctx;
  const panel = await focus(actor.id);
  await button(panel, "입력 0").click();
  await panel.getByLabel("문맥 범위").selectOption("canvas");
  for (const o of sources) {
    for (const grant of [
      "읽기",
      "외부 전달",
      ...(write.includes(o.id) ? ["수정 제안"] : []),
    ])
      await panel.getByLabel(o.title + " " + grant, { exact: true }).check();
  }
  for (const o of visual)
    await panel.getByLabel(o.title + " 화면 포함", { exact: true }).check();
  await button(panel, "전달 내용 검토").click();
  await expect(panel.locator(".agent-summary")).toBeVisible();
  const saved = await saveTo(name + "-request.json");
  await button(panel, "요청 파일").click();
  const file = await saved(),
    raw = await readFile(file, "utf8");
  assert.ok(!raw.includes(privateText));
  const data = JSON.parse(raw);
  assert.deepEqual(
    data.inputs.map((i) => i.id).sort(),
    sources.map((o) => o.id).sort(),
  );
  await expect
    .poll(
      async () =>
        (await read()).objects.find((o) => o.id === actor.id).data.ade.runs?.[
          data.id
        ]?.state,
    )
    .toBe("waiting");
  return { file, data, name };
}
export async function answer(ctx, packet, result) {
  const { cli, owner, canvas, output, read } = ctx;
  const input = path.join(output, packet.name + "-body.json"),
    file = path.join(output, packet.name + "-response.json");
  await writeFile(input, JSON.stringify(result));
  const response = await cli(
    "ade",
    "answer",
    "--request",
    packet.file,
    "--input",
    input,
  );
  await writeFile(file, JSON.stringify(response));
  const args = ["ade", "attach", "--input", file, "--canvas", canvas];
  const review = await cli(...owner, ...args);
  assert.equal(review.review.text, result.text);
  const id = (await cli(...owner, ...args, "--accept")).objectId;
  return (await read()).objects.find((o) => o.id === id);
}
export const create = (objects) =>
  objects.map((object) => ({ type: "create", object }));

export const coder = "qwen2.5-coder-0.5b-instruct-q4_k_m.gguf";
export function closed(properties) {
  return {
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}
export async function infer(
  ctx,
  packet,
  {
    schema,
    replace,
    tokens = 380,
    port = process.env.WA_ADE_CODER_PORT,
    images = false,
    accept = true,
  } = {},
) {
  assert.ok(
    port,
    "Set WA_ADE_CODER_PORT to the explicitly started local model.",
  );
  const args = [
    "--timeout",
    "75",
    "ade",
    "local",
    "--request",
    packet.file,
    "--port",
    port,
    "--max-tokens",
    String(tokens),
  ];
  if (schema) {
    const config = path.join(ctx.output, packet.name + "-schema.json");
    await writeFile(config, JSON.stringify(schema));
    args.push("--schema", config);
  }
  if (images) args.push("--images");
  if (replace)
    args.push(
      "--propose",
      String(packet.data.inputs.findIndex((i) => i.id === replace.id) + 1),
      "--find",
      replace.find,
    );
  const response = await ctx.cli(...args);
  const file = path.join(ctx.output, packet.name + "-local.json");
  await writeFile(file, JSON.stringify(response));
  if (!accept) return response;
  assert.equal(response.status, "complete", response.text.slice(0, 320));
  const attach = [
    ...ctx.owner,
    "ade",
    "attach",
    "--input",
    file,
    "--canvas",
    ctx.canvas,
  ];
  const preview = await ctx.cli(...attach);
  assert.equal(preview.applied, false);
  assert.equal(preview.review.text, response.text);
  const id = (await ctx.cli(...attach, "--accept")).objectId;
  return (await ctx.read()).objects.find((o) => o.id === id);
}

export async function setLocalMotion(page, reduce) {
  await page.getByRole("button", { name: "보기", exact: true }).click();
  const settings = page.locator(".view-preferences:visible");
  await expect(settings).toHaveCount(1);
  if (!(await settings.evaluate((el) => el.open)))
    await settings.locator("summary").click();
  const toggle = settings.getByRole("button", {
    name: "동작 줄이기",
    exact: true,
  });
  if ((await toggle.getAttribute("aria-pressed")) !== String(reduce))
    await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", String(reduce));
  await expect(page.locator("html")).toHaveAttribute(
    "data-wa-motion",
    reduce ? "reduce" : "system",
  );
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);
}
