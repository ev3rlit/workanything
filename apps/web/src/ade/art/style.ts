import { z } from "zod";
import { describeImage, type Pixels } from "./pixels";

const note = z.string().trim().min(1).max(360);
const normalized = z.number().min(0).max(1);
const region = z
  .tuple([normalized, normalized, normalized, normalized])
  .refine(([x, y, u, v]) => u - x > 0.01 && v - y > 0.01);
export const guideSchema = z.strictObject({
  title: note,
  face: note,
  wardrobe: note,
  proportions: note,
  style: note,
  colors: z
    .array(z.string().regex(/^#[a-f\d]{6}$/i))
    .min(1)
    .max(12),
  portrait: region,
  clothing: region,
});
export type Guide = z.infer<typeof guideSchema>;
export type Region = z.infer<typeof region>;
export type Zone = "portrait" | "clothing";
export const sections = {
  face: "얼굴",
  proportions: "비율",
  wardrobe: "의상",
  style: "표현",
};
export const zones = { portrait: "얼굴 영역", clothing: "의상 영역" };
export function guidePrompt(d: Guide) {
  return [
    d.title,
    ...Object.entries(sections).map(
      ([k, label]) => label + " · " + d[k as keyof typeof sections],
    ),
    "색상 · " + d.colors.join(" "),
  ].join("\n");
}
export function regionDelta(a: Pixels, b: Pixels, [x, y, u, v]: Region) {
  // Sample the same normalised area at the centre of each of 64×64 cells.
  const index = (r: Pixels, i: number, j: number) => {
    const col = Math.min(
      r.width - 1,
      Math.floor(r.width * (x + ((u - x) * (i + 0.5)) / 64)),
    );
    const row = Math.min(
      r.height - 1,
      Math.floor(r.height * (y + ((v - y) * (j + 0.5)) / 64)),
    );
    return 4 * (row * r.width + col);
  };
  let total = 0;
  for (let j = 0; j < 64; j++)
    for (let i = 0; i < 64; i++) {
      const left = index(a, i, j),
        right = index(b, i, j);
      for (let k = 0; k < 4; k++)
        total += Math.abs(a.data[left + k] - b.data[right + k]);
    }
  return total / (64 * 64 * 4);
}
function rgb(color: string) {
  return [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
}
export function styleDelta(guide: Guide, reference: Pixels, sample: Pixels) {
  const colors = describeImage(sample, 512).palette.map(rgb);
  const distance = guide.colors.map((hex) => {
    const a = rgb(hex);
    return colors.length
      ? Math.min(
          ...colors.map((b) =>
            Math.sqrt(b.reduce((sum, c, i) => sum + (a[i] - c) ** 2, 0) / 3),
          ),
        )
      : 255;
  });
  const palette = distance.reduce((n, v) => n + v, 0) / distance.length;
  const portrait = regionDelta(reference, sample, guide.portrait),
    clothing = regionDelta(reference, sample, guide.clothing);
  const aspect =
    255 *
    (1 -
      Math.min(
        (reference.width * sample.height) / (reference.height * sample.width),
        (sample.width * reference.height) / (sample.height * reference.width),
      ));
  return {
    portrait,
    clothing,
    palette,
    aspect,
    maximum: Math.max(palette, portrait, clothing, aspect),
  };
}
