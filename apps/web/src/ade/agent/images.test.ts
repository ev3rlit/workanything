import { describe, expect, it } from "vitest";
import { imageReply, readImageSet } from "@workanything/ade-sdk/images";
import { matchFiles } from "./images";
function file(bytes: number[], type = "image/png") {
  return new File([new Uint8Array(bytes)], "device-original.png", { type });
}
const png = [137, 80, 78, 71, 13, 10, 26, 10];
const a = file([...png, 1]),
  b = file([...png, 2]);
const group = [
  { title: "원", prompt: "수채", file: a },
  { title: "별", prompt: "점토", file: b },
];
describe("image handoff", () => {
  it("matches contents independent of order, previous local file names, and canvas coordinates", async () => {
    const result = await imageReply("비교", group);
    const set = readImageSet(result.text)!;
    expect(result.text).not.toContain("device-original");
    expect(set.variants.map((v) => v.title)).toEqual(["원", "별"]);
    const abort = new AbortController();
    const files = await matchFiles([b, a], set.variants, abort.signal);
    expect(files[0].file).toBe(a);
    expect(files[1].file).toBe(b);
    await expect(matchFiles([a], set.variants, abort.signal)).rejects.toThrow(
      "2장",
    );
    await expect(
      matchFiles([a, a], set.variants, abort.signal),
    ).rejects.toThrow("일치");
    await expect(
      matchFiles([a, file([1, 2, 3])], set.variants, abort.signal),
    ).rejects.toThrow("원본 PNG");
    abort.abort();
    await expect(
      matchFiles([a, b], set.variants, abort.signal),
    ).rejects.toThrow();
  });
  it("does not accept duplicate identities, unrequested paths or executable media", async () => {
    const value = JSON.parse((await imageReply("비교", group)).text);
    for (const patch of [
      { url: "https://outside.invalid/a.png" },
      { variants: [{ ...value.variants[0], path: "/local/file" }] },
      { variants: [value.variants[0], value.variants[0]] },
      { namespace: "test" },
    ]) {
      expect(
        readImageSet(JSON.stringify({ ...value, ...patch })),
      ).toBeUndefined();
    }
    await expect(imageReply("비교", [group[0], group[0]])).rejects.toThrow();
    await expect(
      imageReply("비교", [{ ...group[0], file: file([0], "image/svg+xml") }]),
    ).rejects.toThrow();
  });
});
