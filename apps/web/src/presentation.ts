import type { CanvasObject, DocumentSession } from "./document";
import { isStoredAsset, readAsset } from "./assetSource";
import {
  renderHtml,
  exportRaster,
  selectedObjects,
  zipFiles,
  bounds,
} from "./importExport";
import { resolveCanvasObjects } from "./design";
export async function slideHtml(
  frame: CanvasObject,
  session: DocumentSession,
  signal: AbortSignal,
) {
  const result = await renderHtml(
    selectedObjects(session.snapshot().objects, [frame.id]),
    {
      objects: session.snapshot().objects,
      title: frame.title,
      signal,
      loadAsset: async (reference) => {
        if (!isStoredAsset(reference))
          throw Error("프레임 첨부는 같은 서버의 권한 있는 자산만 읽습니다.");
        const blob = await readAsset(reference, session.auth.token, signal);
        if (blob.size > 32 * 1024 * 1024)
          throw Error("프레임 첨부 크기 제한 초과");
        return blob;
      },
    },
  );
  const ids = new Set(
    selectedObjects(session.snapshot().objects, [frame.id]).map((o) => o.id),
  );
  const size = bounds(
    resolveCanvasObjects(session.snapshot().objects).filter((o) =>
      ids.has(o.id),
    ),
  );
  return { ...result, width: size.width, height: size.height };
}
export async function slidesPdf(
  frames: CanvasObject[],
  session: DocumentSession,
  projectId: string,
  title: string,
  separate: boolean,
  scale: number,
) {
  if (!frames.length) throw Error("발표할 최상위 프레임을 선택하세요.");
  if (frames.length > 100)
    throw Error(
      "한 번에 PDF로 출력할 프레임은 100개까지입니다. 선택 범위를 나누세요.",
    );
  const all = session.snapshot().objects,
    ordered = frames.flatMap((frame) => selectedObjects(all, [frame.id])),
    context = { session, projectId, title };
  if (!separate) {
    const result = await exportRaster(
      ordered,
      context,
      "pdf",
      scale,
      true,
      frames.map((frame) => frame.id),
    );
    return { file: result.files[0], warnings: result.warnings };
  }
  const files: { name: string; bytes: Uint8Array }[] = [],
    warnings: string[] = [];
  for (const [index, frame] of frames.entries()) {
    const result = await exportRaster(
      selectedObjects(all, [frame.id]),
      context,
      "pdf",
      scale,
      false,
    );
    files.push({
      name: `${String(index + 1).padStart(3, "0")}-${frame.title.replace(/[^\p{L}\p{N}._-]/gu, "_").slice(0, 70) || "slide"}.pdf`,
      bytes: result.files[0].bytes,
    });
    warnings.push(...result.warnings);
  }
  return {
    file: {
      name: `${title.replace(/[^\p{L}\p{N}._-]/gu, "_").slice(0, 70) || "slides"}-slides.zip`,
      bytes: zipFiles(files),
      type: "application/zip",
    },
    warnings: [...new Set(warnings)],
  };
}
