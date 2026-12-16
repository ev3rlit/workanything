/** Data only. Imported by the opt-in Node service and the web client. */
import { z } from "zod";

export const alias = z
  .string()
  .regex(/^[가-힣A-Za-z0-9_-][가-힣A-Za-z0-9 _-]{0,47}$/);
export const checksum = z.string().regex(/^[0-9a-f]{64}$/);
export const ticket = z.uuid();
const count = z.int().nonnegative();
const frame = z.int().min(1).max(999999);
const scene = z
  .strictObject({ name: alias, revision: checksum, first: frame, last: frame })
  .refine((s) => s.last >= s.first);
export const pulse = z.strictObject({
  device: ticket,
  pending: count,
  busy: count,
});
export const capabilities = z.strictObject({
  protocol: z.literal(1),
  device: ticket,
  name: alias,
  slots: z.int().min(1).max(8),
  pending: count,
  busy: count,
  limitMs: z.int().min(100).max(3600000),
  render: z
    .strictObject({
      engine: z.enum(["BLENDER_WORKBENCH", "CYCLES", "BLENDER_EEVEE"]),
      scenes: z.array(scene).max(64),
    })
    .optional(),
  simulation: z.strictObject({ maxSamples: count.max(50000000) }).optional(),
  images: z
    .strictObject({
      maxSide: z.int().min(128).max(2048),
      model: alias.optional(),
    })
    .optional(),
});
export const simulation = z.strictObject({
  kind: z.literal("simulation"),
  seed: count.max(0xffffffff),
  offset: count.max(1000000000),
  samples: z.int().min(1).max(50000000),
  gravity: z.number().min(0.1).max(40),
  height: z.number().min(1).max(5000),
  variation: z.number().min(0).max(0.75),
});
export const render = z.strictObject({
  kind: z.literal("render"),
  scene: alias,
  revision: checksum,
  frame,
  engine: z.enum(["BLENDER_WORKBENCH", "CYCLES", "BLENDER_EEVEE"]),
});
export const imageRecipe = z.enum([
  "blend",
  "quantize",
  "blur",
  "invert",
  "tint",
  "generate",
  "variation",
]);
const png = z
  .string()
  .min(32)
  .max(12 * 1024 * 1024)
  .startsWith("iVBORw0KGgo")
  .regex(/^[A-Za-z0-9+/]+=*$/);
const unit = z.number().min(0).max(1);
const bounds = z
  .tuple([unit, unit, unit, unit])
  .refine(([x, y, u, v]) => u - x > 0.005 && v - y > 0.005);
export const picture = z
  .strictObject({
    kind: z.literal("image"),
    recipe: imageRecipe,
    keep: bounds.optional(),
    side: z.int().min(128).max(2048).multipleOf(8),
    amount: z.number().min(0).max(1),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    source: png.optional(),
    reference: png.optional(),
    prompt: z.string().trim().max(2000),
    negative: z.string().trim().max(512),
    seed: count.max(0xffffffff),
    steps: z.int().min(1).max(48),
    model: alias.optional(),
  })
  .refine((i) => {
    if (i.recipe === "variation")
      return (
        !!i.model &&
        !!i.prompt &&
        !!i.reference &&
        !i.source &&
        !!i.keep &&
        i.amount >= 0.05 &&
        i.amount <= 0.85
      );
    if (i.keep) return false;
    return i.recipe === "generate"
      ? !!i.model && !!i.prompt && !i.source && !i.reference
      : !!i.source && !i.model && !!i.reference === (i.recipe === "blend");
  });
export const request = z.discriminatedUnion("kind", [
  simulation,
  render,
  picture,
]);
export const job = z.strictObject({
  id: ticket,
  status: z.enum([
    "queued",
    "running",
    "done",
    "failed",
    "cancelled",
    "interrupted",
  ]),
  kind: z.enum(["render", "image", "simulation"]),
  digest: checksum,
  created: count,
  started: count.optional(),
  ended: count.optional(),
  code: z
    .enum([
      "TIMEOUT",
      "SOURCE_CHANGED",
      "RENDER",
      "IMAGE",
      "OUTPUT",
      "WORKER",
      "INTERRUPTED",
      "REVOKED",
    ])
    .optional(),
});
export const batch = z
  .strictObject({
    scope: checksum,
    group: ticket,
    index: count.max(63),
    size: z.int().min(1).max(64),
  })
  .refine((v) => v.index < v.size);
export const receipt = z.strictObject({
  batch,
  job,
  input: z.discriminatedUnion("kind", [render, simulation]),
});
export const history = z.array(receipt).max(128);
export type Batch = z.infer<typeof batch>;
export type Receipt = z.infer<typeof receipt>;
export const raster = z.strictObject({
  bytes: png,
  sha256: checksum,
  width: count.positive(),
  height: count.positive(),
});
export const output = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("render"),
    image: raster,
    revision: checksum,
    engine: render.shape.engine,
    frame,
    version: z.string().regex(/^[0-9.]{3,20}$/),
  }),
  z.strictObject({
    kind: z.literal("image"),
    image: raster,
    recipe: imageRecipe,
    workflow: z
      .array(z.string().regex(/^[a-zA-Z0-9_]{1,64}$/))
      .min(1)
      .max(24),
    source: checksum.optional(),
    reference: checksum.optional(),
    version: z.string().regex(/^[0-9.]{3,20}$/),
    promptId: ticket,
  }),
  z.strictObject({
    kind: z.literal("simulation"),
    samples: count.positive(),
    sum: z.number().positive(),
    sumSquares: z.number().positive(),
    min: z.number().positive(),
    max: z.number().positive(),
  }),
]);
export type Capability = z.infer<typeof capabilities>;
export type TaskInput = z.infer<typeof request>;
export type Render = z.infer<typeof render>;
export type Simulation = z.infer<typeof simulation>;
export type Picture = z.infer<typeof picture>;
export type Job = z.infer<typeof job>;
export type Output = z.infer<typeof output>;
