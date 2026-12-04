import { personalBridge } from "@workanything/personal-bridge";
import { personalError, type Auth, type Canvas, type Project } from "./api";
import type { CanvasObject } from "./document";

/** Personal metadata and attachment bytes are kept apart from authenticated team caches. */
export const PERSONAL_DATABASE = "workanything.personal.v1";
export const PERSONAL_ASSET_PREFIX = "personal-asset:";
let projectSession: string | null = null;
let projectReadOnly = false;
export const currentProjectSession = () => projectSession;
export async function selectProjectSession(
  session: string | null,
  readOnly = false,
) {
  if (hasDesktopPersonalStore())
    await desktopPersonalCall("selectProjectSession", { session }, null);
  projectSession = session;
  projectReadOnly = readOnly;
}
export function hasDesktopPersonalStore(): boolean {
  return Boolean(personalBridge());
}
export function desktopPersonalCall<T>(
  action: string,
  payload: unknown = {},
  session: string | null = projectSession,
): Promise<T> {
  const bridge = personalBridge();
  if (!bridge)
    return Promise.reject(
      new Error("데스크톱 개인 저장 owner가 연결되지 않았습니다."),
    );
  const scoped = session
    ? { ...(payload as Record<string, unknown>), projectSession: session }
    : payload;
  return Promise.resolve()
    .then(() => bridge.call(action, scoped) as Promise<T>)
    .catch((error) => {
      throw personalError(error);
    });
}
export const personalDocumentName = (canvasId: string) =>
  `workanything.personal.document.v1.${canvasId}`;
export type PersonalView = { x: number; y: number; zoom: number };
type PersonalCanvas = Canvas & { view?: PersonalView; createdAt: string };
export type PersonalAsset = {
  id: string;
  url: string;
  canvasId: string;
  name: string;
  mime: string;
  size: number;
  blob: Blob;
};

function request<T>(value: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    value.onsuccess = () => resolve(value.result);
    value.onerror = () =>
      reject(value.error ?? new Error("기기 저장 요청에 실패했습니다."));
  });
}
async function openPersonalDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open(PERSONAL_DATABASE, 1);
    opening.onupgradeneeded = () => {
      for (const name of ["meta", "projects", "canvases", "assets"])
        if (!opening.result.objectStoreNames.contains(name))
          opening.result.createObjectStore(name);
    };
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () =>
      reject(opening.error ?? new Error("개인 저장소를 열 수 없습니다."));
    opening.onblocked = () =>
      reject(
        new Error(
          "다른 창이 개인 저장소 변경을 막고 있습니다. 다른 창을 닫고 다시 시도하세요.",
        ),
      );
  });
}
async function transaction<T>(
  names: string[],
  mode: IDBTransactionMode,
  action: (tx: IDBTransaction) => Promise<T>,
): Promise<T> {
  const database = await openPersonalDatabase();
  try {
    const tx = database.transaction(names, mode);
    const complete = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () =>
        reject(
          tx.error ??
            new Error(
              "기기 저장에 실패했습니다. 저장 공간과 브라우저 권한을 확인하세요.",
            ),
        );
    });
    // Attach rejection observation immediately; a request can reject before commit.
    void complete.catch(() => {});
    let result: T;
    try {
      result = await action(tx);
    } catch (error) {
      try {
        tx.abort();
      } catch {
        /* The failed transaction may already be closed. */
      }
      await complete.catch(() => {});
      throw error;
    }
    await complete;
    return result;
  } finally {
    database.close();
  }
}
const now = () => new Date().toISOString();
const titleOf = (title: string) => title.trim().slice(0, 200) || "제목 없음";

export async function personalAuth(): Promise<Auth> {
  if (hasDesktopPersonalStore()) {
    const auth = await desktopPersonalCall<Auth>("personalAuth");
    return projectSession
      ? { ...auth, projectSession, readOnly: projectReadOnly }
      : auth;
  }
  const id = await transaction(["meta"], "readwrite", async (tx) => {
    const store = tx.objectStore("meta");
    const previous = await request(store.get("workerId"));
    if (typeof previous === "string" && previous) return previous;
    const worker = `personal-${crypto.randomUUID()}`;
    await request(store.put(worker, "workerId"));
    return worker;
  });
  return { scope: "personal", token: "", user: { id, name: "나", email: "" } };
}

export async function ensurePersonalWorkspace(): Promise<{
  projects: Project[];
  canvases: Canvas[];
  lastCanvasId: string;
}> {
  if (hasDesktopPersonalStore())
    return desktopPersonalCall("ensurePersonalWorkspace");
  return transaction(
    ["meta", "projects", "canvases"],
    "readwrite",
    async (tx) => {
      const projectStore = tx.objectStore("projects"),
        canvasStore = tx.objectStore("canvases"),
        meta = tx.objectStore("meta");
      const projects: Project[] = await request(projectStore.getAll());
      if (!projects.length) {
        const project: Project = {
          id: crypto.randomUUID(),
          title: "개인 작업",
          role: "admin",
        };
        await request(projectStore.put(project, project.id));
        projects.push(project);
      }
      const canvases: PersonalCanvas[] = await request(canvasStore.getAll());
      if (!canvases.length) {
        const canvas: PersonalCanvas = {
          id: crypto.randomUUID(),
          projectId: projects[0].id,
          title: "새 캔버스",
          createdAt: now(),
        };
        await request(canvasStore.put(canvas, canvas.id));
        canvases.push(canvas);
      }
      const previous = await request(meta.get("lastCanvasId"));
      const lastCanvasId = canvases.some((canvas) => canvas.id === previous)
        ? (previous as string)
        : canvases[0].id;
      await request(meta.put(lastCanvasId, "lastCanvasId"));
      return { projects, canvases, lastCanvasId };
    },
  );
}
export function listPersonalProjects(): Promise<Project[]> {
  if (hasDesktopPersonalStore())
    return desktopPersonalCall("listPersonalProjects");
  return transaction(["projects"], "readonly", (tx) =>
    request(tx.objectStore("projects").getAll()),
  );
}
export async function registerWebScreen(
  projectId: string,
  id: string,
  title: string,
  session: string | null,
) {
  if (hasDesktopPersonalStore())
    return desktopPersonalCall<void>(
      "registerWebScreen",
      { projectId, id, title },
      session,
    );
  await transaction(["projects"], "readwrite", async (tx) => {
    const store = tx.objectStore("projects");
    const project: Project | undefined = await request(store.get(projectId));
    if (!project) throw Error("개인 프로젝트를 찾을 수 없습니다.");
    await request(
      store.put(
        { ...project, webScreens: { ...project.webScreens, [id]: title } },
        projectId,
      ),
    );
  });
}
export async function createPersonalProject(title: string): Promise<Project> {
  if (hasDesktopPersonalStore())
    return desktopPersonalCall("createPersonalProject", { title });
  const project: Project = {
    id: crypto.randomUUID(),
    title: titleOf(title),
    role: "admin",
  };
  await transaction(["projects"], "readwrite", (tx) =>
    request(tx.objectStore("projects").put(project, project.id)),
  );
  return project;
}
export async function renamePersonalProject(
  id: string,
  title: string,
): Promise<void> {
  if (hasDesktopPersonalStore())
    return desktopPersonalCall("renamePersonalProject", { id, title });
  await transaction(["projects"], "readwrite", async (tx) => {
    const store = tx.objectStore("projects"),
      project: Project | undefined = await request(store.get(id));
    if (!project) throw new Error("개인 프로젝트를 찾을 수 없습니다.");
    await request(store.put({ ...project, title: titleOf(title) }, id));
  });
}
export async function listPersonalCanvases(
  projectId?: string,
): Promise<Canvas[]> {
  if (hasDesktopPersonalStore())
    return desktopPersonalCall("listPersonalCanvases", { projectId });
  const canvases: Canvas[] = await transaction(["canvases"], "readonly", (tx) =>
    request(tx.objectStore("canvases").getAll()),
  );
  return projectId
    ? canvases.filter((canvas) => canvas.projectId === projectId)
    : canvases;
}
export async function createPersonalCanvas(
  projectId: string,
  title: string,
  initialObjects: CanvasObject[] = [],
): Promise<Canvas> {
  if (hasDesktopPersonalStore())
    return desktopPersonalCall("createPersonalCanvas", {
      projectId,
      title,
      ...(initialObjects.length ? { initialObjects } : {}),
    });
  const canvas: PersonalCanvas = {
    id: crypto.randomUUID(),
    projectId,
    title: titleOf(title),
    createdAt: now(),
  };
  // Prepare the new, still-unpublished document before publishing its metadata.
  // A failed creation can remove only this freshly allocated database, never an opened canvas.
  const assets: PersonalAsset[] = [];
  const { prepareImageInput } = await import("./imageInput");
  const prepared = await Promise.all(
    initialObjects.map((object) =>
      prepareImageInput(object, async (blob) => {
        const id = crypto.randomUUID(),
          url = `${PERSONAL_ASSET_PREFIX}${id}`;
        assets.push({
          id,
          url,
          canvasId: canvas.id,
          name: "image",
          mime: blob.type,
          size: blob.size,
          blob,
        });
        return url;
      }),
    ),
  );
  if (initialObjects.length)
    await initializePersonalCanvasDocument(canvas.id, prepared);
  try {
    await transaction(
      ["projects", "canvases", "meta", "assets"],
      "readwrite",
      async (tx) => {
        if (!(await request(tx.objectStore("projects").get(projectId))))
          throw new Error("개인 프로젝트를 찾을 수 없습니다.");
        await request(tx.objectStore("canvases").put(canvas, canvas.id));
        for (const asset of assets)
          await request(tx.objectStore("assets").put(asset, asset.id));
        await request(tx.objectStore("meta").put(canvas.id, "lastCanvasId"));
      },
    );
  } catch (error) {
    if (initialObjects.length)
      await removeUnpublishedCanvasDocument(canvas.id).catch(() => {});
    throw error;
  }
  return canvas;
}

function removeUnpublishedCanvasDocument(id: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const removal = indexedDB.deleteDatabase(personalDocumentName(id));
    removal.onsuccess = () => resolve();
    removal.onerror = () => reject(removal.error);
    removal.onblocked = () =>
      reject(new Error("새 템플릿 문서 정리가 지연되었습니다."));
  });
}
async function initializePersonalCanvasDocument(
  id: string,
  objects: CanvasObject[],
) {
  const [Y, { insertObject }] = await Promise.all([
    import("yjs"),
    import("./document"),
  ]);
  const document = new Y.Doc();
  let database: IDBDatabase | undefined,
    created = false;
  try {
    document.transact(() =>
      objects.forEach((object) => insertObject(document, object)),
    );
    const update = Y.encodeStateAsUpdate(document);
    database = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = indexedDB.open(personalDocumentName(id), 1);
      opening.onupgradeneeded = () => {
        created = true;
        opening.result.createObjectStore("updates", { autoIncrement: true });
        opening.result.createObjectStore("custom");
      };
      opening.onsuccess = () => {
        if (!created) {
          opening.result.close();
          reject(new Error("새 캔버스 저장 위치가 이미 존재합니다."));
          return;
        }
        resolve(opening.result);
      };
      opening.onerror = () => reject(opening.error);
      opening.onblocked = () =>
        reject(new Error("새 템플릿 문서 저장이 차단되었습니다."));
    });
    await new Promise<void>((resolve, reject) => {
      const tx = database!.transaction("updates", "readwrite");
      tx.objectStore("updates").add(update);
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () =>
        reject(tx.error ?? new Error("템플릿 문서를 저장하지 못했습니다."));
    });
  } catch (error) {
    database?.close();
    database = undefined;
    if (created) await removeUnpublishedCanvasDocument(id).catch(() => {});
    throw error;
  } finally {
    database?.close();
    document.destroy();
  }
}
export async function renamePersonalCanvas(
  id: string,
  title: string,
): Promise<void> {
  if (hasDesktopPersonalStore())
    return desktopPersonalCall("renamePersonalCanvas", { id, title });
  await transaction(["canvases"], "readwrite", async (tx) => {
    const store = tx.objectStore("canvases"),
      canvas: PersonalCanvas | undefined = await request(store.get(id));
    if (!canvas) throw new Error("개인 캔버스를 찾을 수 없습니다.");
    await request(store.put({ ...canvas, title: titleOf(title) }, id));
  });
}
export async function updatePersonalCanvasDescription(
  id: string,
  description: string,
): Promise<void> {
  if (hasDesktopPersonalStore()) return; // The Rust owner projects its canonical document in the save transaction.
  const value = [...description.trim()].slice(0, 500).join("");
  await transaction(["canvases"], "readwrite", async (tx) => {
    const store = tx.objectStore("canvases"),
      canvas: PersonalCanvas | undefined = await request(store.get(id));
    if (!canvas) throw new Error("설명을 저장할 개인 문서가 삭제되었습니다.");
    if (canvas.description !== value)
      await request(store.put({ ...canvas, description: value }, id));
  });
}
export async function deletePersonalCanvas(id: string): Promise<void> {
  if (hasDesktopPersonalStore())
    return desktopPersonalCall("deletePersonalCanvas", { id });
  // Remove discoverability and owned bytes atomically before deleting the separate
  // CRDT log. A blocked delete must never leave metadata that reopens a blank doc.
  await transaction(["canvases", "assets", "meta"], "readwrite", async (tx) => {
    await request(tx.objectStore("canvases").delete(id));
    const assets: PersonalAsset[] = await request(
      tx.objectStore("assets").getAll(),
    );
    for (const asset of assets)
      if (asset.canvasId === id)
        await request(tx.objectStore("assets").delete(asset.id));
    if ((await request(tx.objectStore("meta").get("lastCanvasId"))) === id)
      await request(tx.objectStore("meta").delete("lastCanvasId"));
    const keys = await request(tx.objectStore("meta").getAllKeys());
    for (const key of keys)
      if (
        typeof key === "string" &&
        key.startsWith("transfer:") &&
        key.endsWith(`:${id}`)
      )
        await request(tx.objectStore("meta").delete(key));
  });
  await new Promise<void>((resolve, reject) => {
    const deletion = indexedDB.deleteDatabase(personalDocumentName(id));
    deletion.onsuccess = () => resolve();
    deletion.onerror = () => reject(deletion.error);
    deletion.onblocked = () =>
      reject(
        new Error(
          "문서 목록과 첨부는 삭제했습니다. 다른 창을 닫으면 남은 문서 저장 데이터도 정리됩니다.",
        ),
      );
  });
}
export async function deletePersonalProject(id: string): Promise<void> {
  if (hasDesktopPersonalStore())
    return desktopPersonalCall("deletePersonalProject", { id });
  for (const canvas of await listPersonalCanvases(id))
    await deletePersonalCanvas(canvas.id);
  await transaction(["projects"], "readwrite", (tx) =>
    request(tx.objectStore("projects").delete(id)),
  );
}
export function getPersonalLastCanvas(): Promise<string | null> {
  if (hasDesktopPersonalStore())
    return desktopPersonalCall("getPersonalLastCanvas");
  return transaction(
    ["meta"],
    "readonly",
    async (tx) =>
      (await request(tx.objectStore("meta").get("lastCanvasId"))) ?? null,
  );
}
export async function setPersonalLastCanvas(
  id: string,
  selectedSession = projectSession,
): Promise<void> {
  if (projectReadOnly) return;
  if (hasDesktopPersonalStore())
    return desktopPersonalCall(
      "setPersonalLastCanvas",
      { id },
      selectedSession,
    );
  await transaction(["canvases", "meta"], "readwrite", async (tx) => {
    if (!(await request(tx.objectStore("canvases").get(id))))
      throw new Error("개인 캔버스를 찾을 수 없습니다.");
    await request(tx.objectStore("meta").put(id, "lastCanvasId"));
  });
}
export function getPersonalView(
  id: string,
  selectedSession = projectSession,
): Promise<PersonalView | null> {
  if (hasDesktopPersonalStore())
    return desktopPersonalCall("getPersonalView", { id }, selectedSession);
  return transaction(["canvases"], "readonly", async (tx) => {
    const canvas: PersonalCanvas | undefined = await request(
      tx.objectStore("canvases").get(id),
    );
    return canvas?.view ?? null;
  });
}
export async function setPersonalView(
  id: string,
  view: PersonalView,
  selectedSession = projectSession,
): Promise<void> {
  if (projectReadOnly) return;
  if (hasDesktopPersonalStore())
    return desktopPersonalCall(
      "setPersonalView",
      { id, view },
      selectedSession,
    );
  if (![view.x, view.y, view.zoom].every(Number.isFinite) || view.zoom <= 0)
    throw new Error("보기 위치가 유효하지 않습니다.");
  await transaction(["canvases"], "readwrite", async (tx) => {
    const store = tx.objectStore("canvases"),
      canvas: PersonalCanvas | undefined = await request(store.get(id));
    if (!canvas) throw new Error("개인 캔버스를 찾을 수 없습니다.");
    await request(store.put({ ...canvas, view }, id));
  });
}
export async function putPersonalAsset(
  blob: Blob,
  canvasId: string,
  name = "첨부",
  selectedSession = projectSession,
  imageInput = false,
): Promise<Omit<PersonalAsset, "blob">> {
  const session = selectedSession;
  if (hasDesktopPersonalStore()) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = "";
    for (let offset = 0; offset < bytes.length; offset += 8192)
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
    return desktopPersonalCall(
      "putPersonalAsset",
      {
        canvasId,
        name,
        mime: blob.type || "application/octet-stream",
        base64: btoa(binary),
        imageInput,
      },
      session,
    );
  }
  const id = crypto.randomUUID(),
    asset: PersonalAsset = {
      id,
      url: `${PERSONAL_ASSET_PREFIX}${id}`,
      canvasId,
      name,
      mime: blob.type || "application/octet-stream",
      size: blob.size,
      blob,
    };
  await transaction(["assets", "canvases"], "readwrite", async (tx) => {
    if (!(await request(tx.objectStore("canvases").get(canvasId))))
      throw new Error("첨부를 저장할 개인 캔버스를 찾을 수 없습니다.");
    await request(tx.objectStore("assets").put(asset, id));
  });
  const { blob: _blob, ...metadata } = asset;
  return metadata;
}
function personalAssetId(url: string): string {
  if (
    !url.startsWith(PERSONAL_ASSET_PREFIX) ||
    !/^[\da-f-]{36}$/i.test(url.slice(PERSONAL_ASSET_PREFIX.length))
  )
    throw new Error("개인 첨부 주소가 유효하지 않습니다.");
  return url.slice(PERSONAL_ASSET_PREFIX.length);
}
export async function readPersonalAsset(
  url: string,
  session = projectSession,
): Promise<Blob> {
  if (hasDesktopPersonalStore()) {
    const value = await desktopPersonalCall<{ base64: string; mime: string }>(
      "readPersonalAsset",
      { url },
      session,
    );
    return new Blob(
      [
        Uint8Array.from(atob(value.base64), (character) =>
          character.charCodeAt(0),
        ),
      ],
      { type: value.mime },
    );
  }
  const id = personalAssetId(url);
  const asset: PersonalAsset | undefined = await transaction(
    ["assets"],
    "readonly",
    (tx) => request(tx.objectStore("assets").get(id)),
  );
  if (!asset?.blob)
    throw new Error(
      "이 기기에서 첨부를 찾을 수 없습니다. 첨부가 포함된 내보내기 파일로 복원하세요.",
    );
  return asset.blob;
}
export async function personalAssetUrl(url: string): Promise<string> {
  return URL.createObjectURL(await readPersonalAsset(url));
}
export async function deletePersonalAsset(url: string): Promise<void> {
  if (hasDesktopPersonalStore())
    return desktopPersonalCall("deletePersonalAsset", { url });
  const id = personalAssetId(url);
  await transaction(["assets"], "readwrite", (tx) =>
    request(tx.objectStore("assets").delete(id)),
  );
}
export function listPersonalAssets(canvasId: string): Promise<PersonalAsset[]> {
  const session = projectSession;
  if (hasDesktopPersonalStore())
    return desktopPersonalCall<Omit<PersonalAsset, "blob">[]>(
      "listPersonalAssets",
      { canvasId },
      session,
    ).then((assets) =>
      Promise.all(
        assets.map(async (asset) => ({
          ...asset,
          blob: await readPersonalAsset(asset.url, session),
        })),
      ),
    );
  return transaction(["assets"], "readonly", async (tx) => {
    const assets: PersonalAsset[] = await request(
      tx.objectStore("assets").getAll(),
    );
    return assets.filter((asset) => asset.canvasId === canvasId);
  });
}
export async function personalStorageInfo(): Promise<{
  persisted: boolean;
  usage?: number;
  quota?: number;
}> {
  const estimate = await navigator.storage?.estimate?.();
  return {
    persisted: (await navigator.storage?.persisted?.()) ?? false,
    ...estimate,
  };
}
export function getPersonalTransfer<T>(key: string): Promise<T | null> {
  if (hasDesktopPersonalStore())
    return desktopPersonalCall("getPersonalTransfer", { key });
  return transaction(
    ["meta"],
    "readonly",
    async (tx) =>
      (await request(tx.objectStore("meta").get(`transfer:${key}`))) ?? null,
  );
}
export async function setPersonalTransfer(
  key: string,
  value: unknown,
): Promise<void> {
  if (hasDesktopPersonalStore())
    return desktopPersonalCall("setPersonalTransfer", { key, value });
  await transaction(["meta"], "readwrite", (tx) =>
    request(tx.objectStore("meta").put(value, `transfer:${key}`)),
  );
}
export async function deletePersonalTransfer(key: string): Promise<void> {
  if (hasDesktopPersonalStore())
    return desktopPersonalCall("deletePersonalTransfer", { key });
  await transaction(["meta"], "readwrite", (tx) =>
    request(tx.objectStore("meta").delete(`transfer:${key}`)),
  );
}
/** Promote an unsaved recovery canvas without replacing its in-memory CRDT or IDs. */
export async function savePersonalRecovery(
  project: Project,
  canvas: Canvas,
  workerId?: string,
): Promise<void> {
  if (canvas.projectId !== project.id)
    throw new Error("개인 복구 프로젝트가 일치하지 않습니다.");
  if (hasDesktopPersonalStore())
    return desktopPersonalCall("savePersonalRecovery", {
      project,
      canvas,
      workerId,
    });
  await transaction(
    ["projects", "canvases", "meta"],
    "readwrite",
    async (tx) => {
      const projectStore = tx.objectStore("projects"),
        canvasStore = tx.objectStore("canvases");
      if (workerId && !(await request(tx.objectStore("meta").get("workerId"))))
        await request(tx.objectStore("meta").put(workerId, "workerId"));
      if (!(await request(projectStore.get(project.id))))
        await request(projectStore.put(project, project.id));
      if (!(await request(canvasStore.get(canvas.id))))
        await request(
          canvasStore.put({ ...canvas, createdAt: now() }, canvas.id),
        );
      await request(tx.objectStore("meta").put(canvas.id, "lastCanvasId"));
    },
  );
}
