import { z } from "zod";
import { defaultDesign, designSchema } from "../game/garden";
import { finish } from "./appearance";

export const storedFile = z.object({
  url: z.string().min(1),
  name: z
    .string()
    .min(1)
    .max(240)
    .refine((s) => !/[\\/\0]/.test(s) && s !== "." && s !== ".."),
  bytes: z
    .number()
    .int()
    .positive()
    .max(32 * 1024 * 1024),
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  mime: z.string().max(150),
});
export const fileGroup = z.array(storedFile).min(1).max(48);
export type FileGroup = z.infer<typeof fileGroup>;
export type StoredFile = z.infer<typeof storedFile>;
// Legacy source-less objects were explicit procedural examples. Only new
// palette entries opt in to the empty state. It has no renderable geometry.
export const modelSchema = z.object({
  waitingForSource: z
    .literal(false, { error: "3D 원본을 먼저 선택하세요." })
    .optional(),
  files: fileGroup.nullish(),
  design: designSchema.default(defaultDesign),
  finish: finish.nullish(),
  environment: storedFile.nullish(),
  exposure: z.number().min(0.05).max(4).default(1.12),
  light: z.number().min(0).max(10).default(2.55),
  direction: z.number().min(-180).max(180).default(-34),
  ambient: z.number().min(0).max(5).default(1.7),
  backdrop: z
    .string()
    .regex(/^#[a-f0-9]{6}$/i)
    .default("#edf1f6"),
  budget: z.number().int().min(1).max(2_000_000).default(60000),
  animationFiles: fileGroup.nullish(),
  retargetMap: z
    .array(z.object({ from: z.string().max(140), to: z.string().max(140) }))
    .max(128)
    .default([]),
});
export type Model = z.infer<typeof modelSchema>;
const angle = z.number().min(-360).max(360);
export const cameraSchema = z.object({
  yaw: angle.default(18),
  pitch: z.number().min(-85).max(85).default(8),
  distance: z.number().min(0.4).max(6).default(1.08),
  x: z.number().min(-1.2).max(1.2).default(0),
  y: z.number().min(-1.2).max(1.2).default(0.03),
  fov: z.number().min(12).max(85).default(32),
});
export type Camera = z.infer<typeof cameraSchema>;
export const views = {
  front: "정면",
  side: "측면",
  material: "재질",
  animation: "애니메이션",
};
export const visual = {
  surface: "원래 재질",
  wire: "와이어프레임",
  uv: "UV",
  normal: "노멀",
  rig: "뼈대",
};
export const viewSchema = z.object({
  viewer: z.enum(["front", "side", "material", "animation"]).optional(),
  display: z
    .enum(["surface", "wire", "uv", "normal", "rig"])
    .default("surface"),
  camera: cameraSchema.default(cameraSchema.parse({})),
  clip: z.number().int().nonnegative().default(0),
  speed: z.number().min(0.1).max(3).default(1),
  offset: z.number().min(0).max(7200).default(0),
  motion: z.boolean().default(false),
});
export type View = z.infer<typeof viewSchema>;
export function preset(key: keyof typeof views): View {
  return viewSchema.parse({
    viewer: key,
    camera: {
      yaw: { front: 0, side: 90, animation: -21, material: 32 }[key],
      pitch: key === "material" ? 16 : 0,
      distance: key === "material" ? 0.78 : 1.08,
    },
    motion: key === "animation",
  });
}
export const panels = {
  model: "모델",
  camera: "카메라",
  light: "조명",
  surface: "머티리얼",
  geometry: "형상",
  mesh: "메시 · UV",
  rig: "리그",
  animation: "애니메이션",
  shader: "셰이더",
  formula: "수학 공식",
};
export type Mode = keyof typeof panels;
export const primary = /\.(?:glb|gltf|obj|fbx|usd|usda|usdc)$/i;
export const support = /\.(?:bin|png|jpe?g|webp|mtl|avif)$/i;
export function inspectBundle<T extends { name: string }>(
  files: T[],
  size: (item: T) => number,
) {
  const models = files.filter((o) => primary.test(o.name));
  if (
    models.length !== 1 ||
    files.length > 48 ||
    files.some((o) => !primary.test(o.name) && !support.test(o.name))
  )
    throw Error("모델 한 개와 함께 쓰는 텍스처·BIN·MTL만 선택하세요.");
  if (
    new Set(files.map((o) => o.name)).size !== files.length ||
    files.some((o) => /[\\/\0]/.test(o.name))
  )
    throw Error("폴더 경로나 같은 이름의 첨부를 확인하세요.");
  if (
    files.some((o) => size(o) <= 0) ||
    files.reduce((s, o) => s + size(o), 0) > 32 * 1024 * 1024
  )
    throw Error("빈 파일을 제외하고 전체 32 MiB까지 선택하세요.");
  return [models[0], ...files.filter((o) => o !== models[0])];
}
