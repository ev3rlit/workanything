import * as Y from "yjs";
import { api, type Canvas } from "../../api";
import {
  objectFromMap,
  type CanvasObject,
  type DocumentSession,
} from "../../document";
import {
  desktopPersonalCall,
  hasDesktopPersonalStore,
  listPersonalCanvases,
  personalDocumentName,
} from "../../personalStore";
import type { ProjectSource } from "./context";

// Read already committed personal updates without opening a second writer or subscribing to peers.
async function browserRead(canvas: string): Promise<CanvasObject[]> {
  const updates = await new Promise<Uint8Array[]>((resolve, reject) => {
    const req = indexedDB.open(personalDocumentName(canvas));
    req.onupgradeneeded = () => req.transaction?.abort();
    req.onerror = () =>
      reject(Error("캔버스의 개인 저장본을 열지 못했습니다."));
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction("updates", "readonly");
      const read = tx.objectStore("updates").getAll();
      tx.oncomplete = () => {
        db.close();
        resolve(read.result);
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
  const doc = new Y.Doc();
  try {
    for (const update of updates) Y.applyUpdate(doc, update);
    return Array.from(
      doc.getMap<Y.Map<unknown>>("objects").values(),
      objectFromMap,
    );
  } finally {
    doc.destroy();
  }
}
export async function projectCanvases(
  session: DocumentSession,
  project: string,
) {
  const list = session.personal
    ? hasDesktopPersonalStore()
      ? await desktopPersonalCall<Canvas[]>(
          "listPersonalCanvases",
          { projectId: project },
          session.auth.projectSession ?? null,
        )
      : await listPersonalCanvases(project)
    : (
        await api<{ canvases: Canvas[] }>(
          `/projects/${encodeURIComponent(project)}/canvases`,
          session.auth.token,
        )
      ).canvases;
  if (!list.some((c) => c.id === session.canvasId && c.projectId === project))
    throw Error("현재 프로젝트를 다시 확인하세요.");
  return list.filter(
    (c) => c.projectId === project && c.id !== session.canvasId,
  );
}
// Before handing bytes to another program ask the saving owner directly.
// The normal desktop poll can still be displaying the pre-CLI version.
export async function readForRelease(
  session: DocumentSession,
): Promise<ProjectSource> {
  const canvas = session.canvasId;
  if (!session.personal) {
    const { objects } = await api<ProjectSource>(
      `/canvases/${encodeURIComponent(canvas)}`,
      session.auth.token,
    );
    return { canvas, objects };
  }
  if (!session.snapshot().localStored) await session.flushLocal();
  if (!hasDesktopPersonalStore())
    return { canvas, objects: await browserRead(canvas) };
  await session.refreshPersonal();
  return { canvas, objects: session.snapshot().objects };
}
export async function loadSource(
  session: DocumentSession,
  project: string,
  canvas: string,
): Promise<ProjectSource> {
  if (!(await projectCanvases(session, project)).some((c) => c.id === canvas))
    throw Error("현재 프로젝트의 자료만 사용할 수 있습니다.");
  const objects = session.personal
    ? hasDesktopPersonalStore()
      ? (
          await desktopPersonalCall<ProjectSource>(
            "readDocument",
            { id: canvas },
            session.auth.projectSession ?? null,
          )
        ).objects
      : await browserRead(canvas)
    : (
        await api<ProjectSource>(
          `/canvases/${encodeURIComponent(canvas)}`,
          session.auth.token,
        )
      ).objects;
  return { canvas, objects };
}
