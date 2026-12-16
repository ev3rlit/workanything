import { setTimeout as delay } from "node:timers/promises";
import { sha } from "./policy.mjs";
import { ticket } from "./protocol.ts";

const signature = Buffer.from("89504e470d0a1a0a", "hex");
export function raster(buffer, maxSide) {
  if (
    buffer.length > 9 * 1024 * 1024 ||
    buffer.length < 40 ||
    !signature.equals(buffer.subarray(0, 8)) ||
    buffer.readUInt32BE(8) !== 13 ||
    buffer.toString("ascii", 12, 16) !== "IHDR" ||
    buffer.toString("ascii", buffer.length - 8, buffer.length - 4) !== "IEND"
  )
    throw Error("OUTPUT");
  const width = buffer.readUInt32BE(16),
    height = buffer.readUInt32BE(20);
  if (
    !width ||
    !height ||
    width > maxSide ||
    height > maxSide ||
    width * height > 16777216
  )
    throw Error("OUTPUT");
  return {
    bytes: buffer.toString("base64"),
    sha256: sha(buffer),
    width,
    height,
  };
}

// Only this list of node classes can be sent to the owner's loopback ComfyUI.
export function graph(id, input, source, reference, checkpoint) {
  const prompt = {};
  function node(class_type, inputs) {
    const key = String(Object.keys(prompt).length + 1);
    prompt[key] = { class_type, inputs };
    return [key, 0];
  }
  const { side, amount, recipe } = input;
  const dimensions = { width: side, height: side };
  function load(file) {
    const image = node("LoadImage", { image: file });
    return node("ImageScale", {
      image,
      ...dimensions,
      upscale_method: "lanczos",
      crop: "center",
    });
  }
  let image;
  if (recipe === "generate" || recipe === "variation") {
    const model = node("CheckpointLoaderSimple", { ckpt_name: checkpoint });
    const encode = (text) =>
      node("CLIPTextEncode", { text, clip: [model[0], 1] });
    const positive = encode(input.prompt),
      negative = encode(input.negative);
    const base = recipe === "variation" ? load(reference) : undefined;
    const vae = [model[0], 2];
    const latent_image = base
      ? node("VAEEncode", { pixels: base, vae })
      : node("EmptyLatentImage", { ...dimensions, batch_size: 1 });
    const samples = node("KSampler", {
      model,
      positive,
      negative,
      latent_image,
      seed: input.seed,
      steps: input.steps,
      cfg: 7,
      sampler_name: "euler",
      scheduler: "normal",
      denoise: base ? input.amount : 1,
    });
    image = node("VAEDecode", { samples, vae });
    if (base) {
      const [x, y, u, v] = input.keep.map((n) => Math.round(n * side));
      const width = Math.max(1, u - x),
        height = Math.max(1, v - y);
      const edge = Math.max(1, Math.round(Math.min(width, height) * 0.12));
      const area = node("SolidMask", { value: 1, width, height });
      const source = node("FeatherMask", {
        mask: area,
        left: edge,
        right: edge,
        top: edge,
        bottom: edge,
      });
      const destination = node("SolidMask", { value: 0, ...dimensions });
      const mask = node("MaskComposite", {
        destination,
        source,
        x,
        y,
        operation: "add",
      });
      image = node("ImageCompositeMasked", {
        destination: image,
        source: base,
        x: 0,
        y: 0,
        mask,
        resize_source: false,
      });
    }
  } else {
    image = load(source);
    switch (recipe) {
      case "blend":
      case "tint": {
        const image2 =
          recipe === "blend"
            ? load(reference)
            : node("EmptyImage", {
                ...dimensions,
                batch_size: 1,
                color: parseInt(input.color.slice(1), 16),
              });
        image = node("ImageBlend", {
          image1: image,
          image2,
          blend_factor: amount,
          blend_mode: recipe === "blend" ? "normal" : "soft_light",
        });
        break;
      }
      case "blur":
        image = node("ImageBlur", {
          image,
          blur_radius: Math.round(amount * 15) + 1,
          sigma: 0.1 + amount * 8,
        });
        break;
      case "quantize":
        image = node("ImageQuantize", {
          image,
          colors: Math.round(62 * amount) + 2,
          dither: "none",
        });
        break;
      case "invert":
        image = node("ImageInvert", { image });
        break;
      default:
        throw Error("IMAGE");
    }
  }
  const [end] = node("SaveImage", {
    images: image,
    filename_prefix: "wa_" + id,
  });
  return { prompt, end };
}
async function limited(response, limit) {
  if (!response.ok || Number(response.headers.get("content-length")) > limit)
    throw Error("IMAGE");
  const chunks = [];
  let size = 0;
  for await (const part of response.body) {
    size += part.length;
    if (size > limit) throw Error("OUTPUT");
    chunks.push(part);
  }
  return Buffer.concat(chunks);
}
export async function comfy(cfg, id, input, signal) {
  const local = "http://127.0.0.1:" + cfg.port;
  const send = (path, options) =>
    fetch(local + path, { redirect: "error", signal, ...options });
  const json = async (path, options) =>
    JSON.parse(
      (await limited(await send(path, options), 2 * 1024 * 1024)).toString(
        "utf8",
      ),
    );
  const post = (body) => ({
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const version = (await json("/system_stats")).system.comfyui_version;
  async function upload(encoded, slot) {
    if (!encoded) return;
    const bytes = Buffer.from(encoded, "base64");
    const item = raster(bytes, cfg.maxSide);
    if (item.bytes !== encoded) throw Error("OUTPUT");
    const filename = "wa_" + id + "_" + slot + ".png";
    const body = new FormData();
    body.append("image", new Blob([bytes], { type: "image/png" }), filename);
    const result = await json("/upload/image", { method: "POST", body });
    if (result.name !== filename || result.type !== "input" || result.subfolder)
      throw Error("IMAGE");
    return { filename, digest: item.sha256 };
  }
  const source = await upload(input.source, 0);
  const reference = await upload(input.reference, 1);
  const { prompt, end } = graph(
    id,
    input,
    source?.filename,
    reference?.filename,
    cfg.checkpoint?.file,
  );
  const promptId = ticket.parse(
    (await json("/prompt", post({ prompt, client_id: id }))).prompt_id,
  );
  try {
    for (;;) {
      await delay(180, null, { signal });
      const run = (await json("/history/" + promptId))[promptId];
      if (!run) continue;
      if (!run.status?.completed || run.status?.status_str !== "success")
        throw Error("IMAGE");
      const file = run.outputs[end]?.images?.[0];
      if (
        !file ||
        file.type !== "output" ||
        file.subfolder ||
        !file.filename.startsWith("wa_" + id + "_") ||
        !/^wa_[\w-]+\.png$/.test(file.filename)
      )
        throw Error("IMAGE");
      const image = raster(
        await limited(
          await send(
            "/view?" +
              new URLSearchParams({ filename: file.filename, type: "output" }),
          ),
          9 * 1024 * 1024,
        ),
        cfg.maxSide,
      );
      if (image.width !== input.side || image.height !== input.side)
        throw Error("OUTPUT");
      return {
        kind: "image",
        recipe: input.recipe,
        image,
        source: source?.digest,
        reference: reference?.digest,
        workflow: Object.values(prompt).map((n) => n.class_type),
        version,
        promptId,
      };
    }
  } finally {
    // Never interrupt another owner's active prompt. A running Comfy job may finish locally.
    if (signal.aborted)
      await send("/queue", {
        ...post({ delete: [promptId] }),
        signal: AbortSignal.timeout(1500),
      }).catch(() => {});
  }
}
