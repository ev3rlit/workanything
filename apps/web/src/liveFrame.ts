/** Decode one live frame, paint it, and release its backing image immediately. */
export async function drawLiveFrame(
  canvas: HTMLCanvasElement,
  blob: Blob,
  current: () => boolean,
) {
  const bitmap = await createImageBitmap(blob);
  try {
    if (!current()) return null;
    const { width, height } = bitmap;
    if (width < 1 || height < 1 || width > 1920 || height > 1440)
      throw Error("창 프레임 크기가 허용 범위를 벗어났습니다");
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw Error("창 프레임을 표시할 수 없습니다");
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    context.drawImage(bitmap, 0, 0);
    canvas.dataset.frameSequence = String(
      Number(canvas.dataset.frameSequence ?? 0) + 1,
    );
    canvas.dataset.frameDrawnAt = String(Date.now());
    return { width, height };
  } finally {
    bitmap.close();
  }
}

export function clearLiveFrame(canvas: HTMLCanvasElement) {
  // Drop the old pixels and backing storage on revocation, failure or unmount.
  canvas.width = 1;
  canvas.height = 1;
  delete canvas.dataset.frameSequence;
  delete canvas.dataset.frameDrawnAt;
}
