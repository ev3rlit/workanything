import type { CanvasObject, DocumentSession, Peer } from "./document";
import { normalizeServerUrl } from "./api";
import { setSharedPath, METADATA_KINDS, isLibraryDefinition } from "./design";
export const CANVAS_INFO_ID = "workanything-canvas-info";
export const CANVAS_INFO_NAMESPACE = "workanything.canvas-info.v1";
export type CanvasInfo = {
  namespace: typeof CANVAS_INFO_NAMESPACE;
  status: "draft" | "active" | "archived";
  category: "board" | "design-system";
};
export function canvasInfo(objects: CanvasObject[]): {
  value: CanvasInfo;
  conflict: boolean;
} {
  const object = objects.find((o) => o.id === CANVAS_INFO_ID);
  const raw = object?.data.canvasInfo as Partial<CanvasInfo> | undefined;
  const conflict =
    !!object &&
    (object.kind !== "canvas-info" ||
      raw?.namespace !== CANVAS_INFO_NAMESPACE ||
      (raw.status !== undefined &&
        !["draft", "active", "archived"].includes(raw.status)) ||
      (raw.category !== undefined &&
        !["board", "design-system"].includes(raw.category)));
  return {
    value: {
      namespace: CANVAS_INFO_NAMESPACE,
      status: ["draft", "active", "archived"].includes(raw?.status ?? "")
        ? raw!.status!
        : "active",
      category: raw?.category === "design-system" ? "design-system" : "board",
    },
    conflict,
  };
}
export const PRESENTATION_NAMESPACE = "workanything.presentation.v1";
export type SlideMeta = {
  namespace: typeof PRESENTATION_NAMESPACE;
  order: number;
  excluded?: boolean;
};
export function slideMeta(object: CanvasObject): SlideMeta | undefined {
  const value = object.data.presentation as Partial<SlideMeta> | undefined;
  return value?.namespace === PRESENTATION_NAMESPACE &&
    typeof value.order === "number" &&
    Number.isFinite(value.order)
    ? (value as SlideMeta)
    : undefined;
}
export function slideFrames(objects: CanvasObject[]) {
  return objects
    .filter(
      (o) =>
        ["frame", "section", "ui-design", "markdown", "mermaid"].includes(
          o.kind,
        ) &&
        !o.parentId &&
        !isLibraryDefinition(o) &&
        !o.data.hidden,
    )
    .sort(
      (a, b) =>
        (slideMeta(a)?.order ?? a.z) - (slideMeta(b)?.order ?? b.z) ||
        a.id.localeCompare(b.id),
    );
}
/** The same private inclusion choices feed viewing and presentation-order PDF export. */
export function selectedSlides(
  objects: CanvasObject[],
  included: readonly string[] | null,
) {
  const frames = slideFrames(objects);
  if (included === null) return frames;
  const ids = new Set(included);
  return frames.filter((frame) => ids.has(frame.id));
}
export function setSlideOrder(session: DocumentSession, ids: string[]) {
  if (!session.editable) throw Error("편집 권한이 필요합니다.");
  const objects = session.snapshot().objects;
  for (const id of ids) {
    const frame = objects.find((o) => o.id === id);
    if (
      !frame ||
      frame.parentId ||
      !["frame", "section", "ui-design", "markdown", "mermaid"].includes(
        frame.kind,
      )
    )
      throw Error("최상위 발표 프레임을 찾을 수 없습니다.");
    if (frame.data.presentation !== undefined && !slideMeta(frame))
      throw Error(
        "기존 presentation 원문과 namespace가 달라 보존했습니다. JSON을 확인하세요.",
      );
  }
  session.undoManager.stopCapturing();
  session.transact(() =>
    ids.forEach((id, index) => {
      const map = session.objects.get(id);
      if (map) {
        setSharedPath(
          map,
          "data.presentation.namespace",
          PRESENTATION_NAMESPACE,
        );
        setSharedPath(map, "data.presentation.order", index);
      }
    }),
  );
  session.undoManager.stopCapturing();
}
export function frameLink(
  canvasId: string,
  frameId: string,
  viewOnly = false,
  present = false,
  serverUrl?: string,
) {
  const parameters = new URLSearchParams({
    canvas: canvasId,
    server: normalizeServerUrl(
      serverUrl ??
        new URLSearchParams(location.hash.slice(1)).get("server") ??
        undefined,
    ),
    frame: frameId,
    ...(viewOnly ? { view: "1" } : {}),
    ...(present ? { present: "1" } : {}),
  });
  return `${location.origin}${location.pathname}#${parameters}`;
}
export function teamCanvasHash(canvasId: string, serverUrl?: string): string {
  return `#${new URLSearchParams({ canvas: canvasId, server: normalizeServerUrl(serverUrl) })}`;
}
export function teamLinkTarget(hash: string): {
  server: string | null;
  error: string;
} {
  const query = new URLSearchParams(hash.replace(/^#/, ""));
  if (!query.has("canvas")) return { server: null, error: "" };
  try {
    return {
      server: normalizeServerUrl(query.get("server") ?? undefined),
      error: "",
    };
  } catch {
    return {
      server: null,
      error:
        "팀 링크의 서버 주소가 유효하지 않습니다. 링크를 만든 사람에게 새 주소를 요청하세요.",
    };
  }
}
export function readFrameLink(canvasId: string) {
  const p = new URLSearchParams(location.hash.slice(1));
  return p.get("canvas") === canvasId
    ? {
        id: p.get("frame"),
        viewOnly: p.get("view") === "1",
        present: p.get("present") === "1",
      }
    : null;
}
export type CameraPresence = {
  x: number;
  y: number;
  zoom: number;
  width: number;
  height: number;
};
export function validCamera(value: unknown): value is CameraPresence {
  if (!value || typeof value !== "object") return false;
  const camera = value as CameraPresence;
  return (
    [camera.x, camera.y, camera.zoom, camera.width, camera.height].every(
      Number.isFinite,
    ) &&
    Math.abs(camera.x) <= 1e9 &&
    Math.abs(camera.y) <= 1e9 &&
    camera.zoom >= 0.01 &&
    camera.zoom <= 10 &&
    camera.width >= 1 &&
    camera.width <= 20000 &&
    camera.height >= 1 &&
    camera.height <= 20000
  );
}
export function followCamera(
  camera: CameraPresence,
  width: number,
  height: number,
) {
  const zoom = Math.max(
    0.05,
    Math.min(
      3,
      camera.zoom * Math.min(width / camera.width, height / camera.height),
    ),
  );
  return {
    x: width / 2 - ((camera.width / 2 - camera.x) / camera.zoom) * zoom,
    y: height / 2 - ((camera.height / 2 - camera.y) / camera.zoom) * zoom,
    zoom,
  };
}
export function findPeer(peers: Peer[], clientId: string) {
  return peers.find((p) => p.clientId === clientId);
}
export function visibleDocumentObjects(objects: CanvasObject[]) {
  return objects.filter(
    (o) =>
      !METADATA_KINDS.has(o.kind) && !isLibraryDefinition(o) && !o.data.hidden,
  );
}
export type Recovery = {
  canvasId: string;
  title: string;
  projectId: string;
  checkedAt: number;
  revision: string;
  pending: number;
  connection: string;
  localStored: boolean;
  localError: string;
  visitedAt: number;
};
export function recoveryKey(userId: string) {
  return `workanything.recovery.v1.${userId}`;
}
export function landingKey(userId: string, serverOrigin: string) {
  return `workanything.landing.v1.${encodeURIComponent(serverOrigin)}.${encodeURIComponent(userId)}`;
}
export function prefersDashboard(
  hash: string,
  saved: unknown,
  hasCachedCanvas: boolean,
) {
  if (new URLSearchParams(hash.replace(/^#/, "")).has("canvas")) return false;
  return saved === "dashboard"
    ? true
    : saved === "canvas"
      ? false
      : !hasCachedCanvas;
}
export function recoveryLabel(
  recovery: Recovery | undefined,
  serverRevision?: string,
) {
  if (!recovery) return "이 기기 저장 기록 없음";
  if (recovery.localError) return "기기 저장 오류 · 열어 확인";
  if (recovery.pending > 0)
    return recovery.localStored
      ? "기기 변경 있음 · 서버 반영 대기"
      : "기기 저장 확인 필요";
  if (!recovery.localStored) return "기기 저장 확인 필요";
  if (recovery.connection !== "online") return "기기에 저장 · 서버 확인 필요";
  if (serverRevision && recovery.revision !== serverRevision)
    return "서버에 새 변경 있음";
  return "마지막 확인: 기기·서버 저장됨";
}
