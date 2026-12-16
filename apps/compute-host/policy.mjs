import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import {
  readFileSync,
  writeFileSync,
  existsSync,
  statSync,
  mkdirSync,
  realpathSync,
  lstatSync,
} from "node:fs";
import { createReadStream } from "node:fs";
import { join, isAbsolute } from "node:path";
import { z } from "zod";
import { alias, capabilities, render, ticket } from "./protocol.ts";

const file = z
  .string()
  .min(1)
  .refine((s) => isAbsolute(s) && !s.includes("\0"));
const port = z.int().min(1024).max(65535);
function loopback(origin) {
  const url = URL.parse(origin);
  return (
    !!url &&
    url.origin === origin &&
    (url.protocol === "https:" ||
      (url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
  );
}
const first = z.int().min(1).max(999999);
const scene = z
  .strictObject({ name: alias, file, first, last: first })
  .refine((s) => s.first <= s.last && /\.blend$/i.test(s.file));
export const policy = z
  .strictObject({
    origin: z.string().refine(loopback),
    name: alias,
    root: file,
    port: port.default(4786),
    slots: z.int().min(1).max(8).default(1),
    queue: z.int().min(1).max(128).default(24),
    limitMs: z.int().min(100).max(3600000).default(120000),
    render: z
      .strictObject({
        executable: file,
        engine: render.shape.engine,
        cyclesDevice: z
          .enum(["CPU", "METAL", "CUDA", "OPTIX", "HIP", "ONEAPI"])
          .default("CPU"),
        threads: z.int().min(1).max(32).default(1),
        scenes: z
          .array(scene)
          .min(1)
          .max(64)
          .refine(
            (items) => new Set(items.map((s) => s.name)).size === items.length,
          ),
      })
      .optional(),
    simulation: z
      .strictObject({ maxSamples: z.int().min(1).max(50000000) })
      .optional(),
    images: z
      .strictObject({
        port,
        maxSide: z.int().min(128).max(2048),
        checkpoint: z
          .strictObject({
            name: alias,
            file: z
              .string()
              .regex(/^[A-Za-z0-9_-][\w. -]{0,160}\.safetensors$/),
          })
          .optional(),
      })
      .optional(),
  })
  .refine(
    (c) =>
      !!(c.render || c.simulation || c.images) && c.images?.port !== c.port,
  );
export const sha = (data) => createHash("sha256").update(data).digest("hex");
export async function revision(path) {
  const hash = createHash("sha256");
  for await (const part of createReadStream(path)) hash.update(part);
  return hash.digest("hex");
}
export function identity(cfg) {
  const root = cfg.root;
  mkdirSync(root, { recursive: true, mode: 0o700 });
  if (
    !lstatSync(root).isDirectory() ||
    (process.platform !== "win32" && statSync(root).mode & 0o077)
  )
    throw Error("PRIVATE_ROOT_REQUIRED");
  const idFile = join(root, "device.id");
  const path = join(root, "pair.txt");
  if (!existsSync(idFile))
    writeFileSync(idFile, randomUUID(), { mode: 0o600, flag: "wx" });
  const id = ticket.parse(readFileSync(idFile, "utf8").trim());
  if (!existsSync(path))
    writeFileSync(
      path,
      "http://127.0.0.1:" +
        cfg.port +
        "#" +
        randomBytes(32).toString("base64url") +
        "\n",
      { mode: 0o600, flag: "wx" },
    );
  function fingerprint() {
    try {
      const info = lstatSync(path);
      if (
        !info.isFile() ||
        info.size > 256 ||
        (process.platform !== "win32" && info.mode & 0o077)
      )
        return;
      const pair = readFileSync(path, "utf8").trim();
      const token = pair.split("#")[1];
      if (
        !/^[\w-]{43}$/.test(token) ||
        pair !== "http://127.0.0.1:" + cfg.port + "#" + token
      )
        return;
      return sha(token);
    } catch {
      return;
    }
  }
  return {
    id,
    fingerprint,
    authorize(value) {
      const expected = fingerprint();
      if (!expected || !/^Bearer [\w-]{43}$/.test(value ?? "")) return;
      return timingSafeEqual(
        Buffer.from(expected),
        Buffer.from(sha(value.substring(7))),
      )
        ? expected
        : undefined;
    },
  };
}
export async function profile(cfg, device, queue) {
  const scenes = [];
  for (const s of cfg.render?.scenes ?? []) {
    try {
      const path = realpathSync(s.file);
      if (!statSync(path).isFile()) continue;
      scenes.push({
        name: s.name,
        first: s.first,
        last: s.last,
        revision: await revision(path),
      });
    } catch {
      /* A removed owner file is not an executable scene. */
    }
  }
  return capabilities.parse({
    protocol: 1,
    name: cfg.name,
    device,
    slots: cfg.slots,
    busy: queue.running,
    pending: queue.waiting,
    limitMs: cfg.limitMs,
    simulation: cfg.simulation,
    render: cfg.render && { engine: cfg.render.engine, scenes },
    images: cfg.images && {
      maxSide: cfg.images.maxSide,
      model: cfg.images.checkpoint?.name,
    },
  });
}
export function allowed(cfg, input) {
  switch (input.kind) {
    case "render":
      return (
        cfg.render?.engine === input.engine &&
        cfg.render.scenes.some(
          (s) =>
            s.name === input.scene &&
            s.first <= input.frame &&
            s.last >= input.frame,
        )
      );
    case "simulation":
      return !!cfg.simulation && input.samples <= cfg.simulation.maxSamples;
    case "image":
      return (
        !!cfg.images &&
        input.side <= cfg.images.maxSide &&
        (!["generate", "variation"].includes(input.recipe) ||
          (!!cfg.images.checkpoint &&
            cfg.images.checkpoint.name === input.model))
      );
    default:
      return false;
  }
}
