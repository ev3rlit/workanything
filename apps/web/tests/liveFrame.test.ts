import { afterEach, describe, expect, it, vi } from "vitest";
import { clearLiveFrame, drawLiveFrame } from "../src/liveFrame";

function surface() {
  const drawImage = vi.fn();
  const canvas = {
    width: 1,
    height: 1,
    dataset: {} as Record<string, string>,
    getContext: vi.fn(() => ({ drawImage })),
  };
  return { canvas: canvas as unknown as HTMLCanvasElement, drawImage };
}
function image(width = 720, height = 480) {
  return { width, height, close: vi.fn() } as unknown as ImageBitmap;
}
afterEach(() => vi.unstubAllGlobals());

describe("live frame resource lifetime", () => {
  it("releases every decoded image after painting and keeps only the canvas pixels", async () => {
    const { canvas, drawImage } = surface();
    const images = [image(), image(640, 360)];
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn().mockResolvedValueOnce(images[0]).mockResolvedValueOnce(images[1]),
    );
    await drawLiveFrame(canvas, new Blob(), () => true);
    expect(canvas.dataset.frameSequence).toBe("1");
    await expect(
      drawLiveFrame(canvas, new Blob(), () => true),
    ).resolves.toEqual({ width: 640, height: 360 });
    expect(drawImage).toHaveBeenCalledTimes(2);
    for (const decoded of images) expect(decoded.close).toHaveBeenCalledOnce();
    expect(canvas.width).toBe(640);
    expect(canvas.height).toBe(360);
    expect(canvas.dataset.frameSequence).toBe("2");
    expect(Number(canvas.dataset.frameDrawnAt)).toBeGreaterThan(0);
    clearLiveFrame(canvas);
    expect([canvas.width, canvas.height]).toEqual([1, 1]);
    expect(canvas.dataset).toEqual({});
  });

  it("discards a decode completed after revocation without restoring old pixels", async () => {
    const { canvas, drawImage } = surface(),
      decoded = image();
    let finish!: (value: ImageBitmap) => void;
    vi.stubGlobal(
      "createImageBitmap",
      () =>
        new Promise<ImageBitmap>((resolve) => {
          finish = resolve;
        }),
    );
    let current = true;
    const pending = drawLiveFrame(canvas, new Blob(), () => current);
    current = false;
    clearLiveFrame(canvas);
    finish(decoded);
    await expect(pending).resolves.toBeNull();
    expect(decoded.close).toHaveBeenCalledOnce();
    expect(drawImage).not.toHaveBeenCalled();
    expect([canvas.width, canvas.height]).toEqual([1, 1]);
    expect(canvas.dataset).toEqual({});
  });

  it("releases invalid or failed frames without publishing a successful draw", async () => {
    const { canvas, drawImage } = surface(),
      oversized = image(1921),
      failed = image();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn().mockResolvedValueOnce(oversized).mockResolvedValueOnce(failed),
    );
    await expect(drawLiveFrame(canvas, new Blob(), () => true)).rejects.toThrow(
      "허용 범위",
    );
    expect(drawImage).not.toHaveBeenCalled();
    expect(oversized.close).toHaveBeenCalledOnce();
    drawImage.mockImplementation(() => {
      throw Error("draw unavailable");
    });
    await expect(drawLiveFrame(canvas, new Blob(), () => true)).rejects.toThrow(
      "draw unavailable",
    );
    expect(failed.close).toHaveBeenCalledOnce();
    expect(canvas.dataset).toEqual({});
  });
});
