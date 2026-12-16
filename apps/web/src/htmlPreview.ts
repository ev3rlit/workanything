import type { CanvasObject, DocumentSession } from "./document";
import { isStoredAsset } from "./assetSource";
import { api } from "./api";

export type HtmlPreview = {
  version: 1;
  url: string;
  sourceHash: string;
};
export function readHtmlPreview(object: CanvasObject): HtmlPreview | null {
  const value = object.data.htmlPreview as Partial<HtmlPreview> | undefined;
  return value?.version === 1 &&
    typeof value.url === "string" &&
    isStoredAsset(value.url) &&
    typeof value.sourceHash === "string" &&
    /^[a-f0-9]{64}$/.test(value.sourceHash)
    ? (value as HtmlPreview)
    : null;
}
export async function htmlSourceHash(source: string) {
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source)),
    ),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
}

export const DEFAULT_HTML = `<!doctype html>
<html lang="ko"><meta charset="utf-8">
<style>body{margin:0;min-height:100vh;display:grid;place-content:center;font:16px system-ui;background:#fff;color:#202631}button{font:inherit;padding:8px 16px}</style>
<h1>HTML 미리보기</h1><button onclick="this.textContent='클릭했습니다'">눌러 보세요</button></html>`;

export function createHtmlObject(
  text = DEFAULT_HTML,
  title = "HTML 화면",
): CanvasObject {
  return {
    id: crypto.randomUUID(),
    kind: "html",
    title,
    x: 64,
    y: 80,
    width: 800,
    height: 680,
    z: 1,
    color: "#ffffff",
    text,
    data: { htmlExperience: "session" },
    contentVersion: 1,
  };
}

type HtmlRun = {
  source: string | null;
  generation: number;
  nonce: string;
  input: boolean;
  escapeArmed: boolean;
  status: string;
  error: string;
  previewRequest: string;
  previewOnly: boolean;
  previewError: string;
};
type Record = { value: HtmlRun; listeners: Set<() => void> };
const stores = new WeakMap<DocumentSession, Map<string, Record>>();
function record(session: DocumentSession, id: string) {
  let store = stores.get(session);
  if (!store) {
    store = new Map();
    stores.set(session, store);
  }
  let item = store.get(id);
  if (!item) {
    item = {
      value: {
        source: null,
        generation: 0,
        nonce: "",
        input: false,
        escapeArmed: false,
        status: "중지됨",
        error: "",
        previewRequest: "",
        previewOnly: false,
        previewError: "",
      },
      listeners: new Set(),
    };
    store.set(id, item);
  }
  return item;
}
export function htmlRunSnapshot(session: DocumentSession, id: string) {
  return record(session, id).value;
}
export function subscribeHtmlRun(
  session: DocumentSession,
  id: string,
  listener: () => void,
) {
  const item = record(session, id);
  item.listeners.add(listener);
  return () => {
    item.listeners.delete(listener);
  };
}
export function updateHtmlRun(
  session: DocumentSession,
  id: string,
  patch: Partial<HtmlRun>,
) {
  const item = record(session, id);
  item.value = {
    ...item.value,
    ...patch,
    ...(patch.input !== undefined || patch.source === null
      ? { escapeArmed: false }
      : {}),
  };
  item.listeners.forEach((listener) => listener());
}
export function startHtmlRun(session: DocumentSession, id: string) {
  const object = session.snapshot().objects.find((item) => item.id === id);
  if (
    !session.editable ||
    session.viewOnly ||
    object?.kind !== "html" ||
    object.data.htmlExperience === "intelligence"
  )
    throw Error("편집 가능한 HTML 오브젝트에서 실행하세요.");
  if (!object.text.trim()) throw Error("실행할 HTML을 입력하세요.");
  if (new TextEncoder().encode(object.text).length > 1_000_000)
    throw Error("HTML은 UTF-8 1,000,000바이트 이내로 입력하세요.");
  const previous = htmlRunSnapshot(session, id);
  updateHtmlRun(session, id, {
    source: object.text,
    generation: previous.generation + 1,
    nonce: crypto.randomUUID(),
    input: false,
    status: "화면 여는 중…",
    error: "",
    previewRequest: "",
    previewOnly: false,
    previewError: "",
  });
}
export function stopHtmlRun(
  session: DocumentSession,
  id: string,
  status = "중지됨",
) {
  updateHtmlRun(session, id, {
    source: null,
    input: false,
    status,
    error: "",
    previewRequest: "",
    previewOnly: false,
  });
}
/** An explicit preview gesture may briefly run HTML, then stop its own run. */
export function requestHtmlPreview(session: DocumentSession, id: string) {
  if (!session.editable || session.viewOnly)
    throw Error("편집 가능한 HTML 오브젝트에서 프리뷰를 만드세요.");
  const previous = htmlRunSnapshot(session, id);
  if (previous.previewRequest) return;
  const previewOnly = previous.source === null;
  if (previewOnly) startHtmlRun(session, id);
  updateHtmlRun(session, id, {
    previewRequest: crypto.randomUUID(),
    previewOnly,
    previewError: "",
  });
}

export function finishHtmlPreview(
  session: DocumentSession,
  id: string,
  request: string,
  error = "",
) {
  const current = htmlRunSnapshot(session, id);
  if (current.previewRequest !== request) return;
  if (current.previewOnly) stopHtmlRun(session, id);
  updateHtmlRun(session, id, { previewRequest: "", previewError: error });
}

/** Never attach a late result to a changed source, deleted object or new run. */
export async function saveHtmlPreview(
  session: DocumentSession,
  id: string,
  request: string,
  png: string,
) {
  const captured = htmlRunSnapshot(session, id);
  const assertCurrent = () => {
    const current = htmlRunSnapshot(session, id);
    const object = session.snapshot().objects.find((item) => item.id === id);
    if (
      !session.editable ||
      session.viewOnly ||
      !captured.source ||
      current.nonce !== captured.nonce ||
      current.previewRequest !== request ||
      object?.kind !== "html" ||
      object.text !== captured.source
    )
      throw Error(
        "HTML이 바뀌거나 실행이 종료되어 프리뷰를 저장하지 않았습니다. 다시 만드세요.",
      );
  };
  assertCurrent();
  await saveHtmlPreviewImage(session, id, captured.source!, png, assertCurrent);
}

/** Shared attachment writer; the caller owns live/automatic capture validity. */
export async function saveHtmlPreviewImage(
  session: DocumentSession,
  id: string,
  source: string,
  png: string,
  assertCurrent: () => void,
  automatic = false,
) {
  assertCurrent();
  if (
    !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(png) ||
    png.length > 2_800_000
  )
    throw Error("프리뷰 이미지가 없거나 크기 제한을 초과했습니다.");
  const [{ uploadAsset }, sourceHash] = await Promise.all([
    import("./importExport"),
    htmlSourceHash(source),
  ]);
  assertCurrent();
  const projectId = session.personal
    ? ""
    : (
        await api<{ projectId: string }>(
          `/canvases/${session.canvasId}`,
          session.auth.token,
        )
      ).projectId;
  assertCurrent();
  const bytes = Uint8Array.from(atob(png.slice(png.indexOf(",") + 1)), (char) =>
    char.charCodeAt(0),
  );
  const url = await uploadAsset(
    new Blob([bytes], { type: "image/png" }),
    "html-preview.png",
    {
      session,
      projectId,
      title: "HTML 프리뷰",
    },
  );
  assertCurrent();
  if (automatic)
    session.updateGeneratedHtmlPreview(id, source, {
      version: 1,
      url,
      sourceHash,
    });
  else
    await session.update(id, {
      data: { htmlPreview: { version: 1, url, sourceHash } },
    });
}
export { htmlPreviewDocument, HTML_RENDERER_FRAME } from "./htmlFrameDocument";

const templateStarts = new Map<string, string>();
/** Only the local, explicit creation gesture may start a fresh template once. */
export function allowHtmlTemplateStart(object: CanvasObject) {
  if (templateStarts.size >= 16)
    templateStarts.delete(templateStarts.keys().next().value!);
  templateStarts.set(object.id, object.text);
}
export function consumeHtmlTemplateStart(
  session: DocumentSession,
  object: CanvasObject,
) {
  const source = templateStarts.get(object.id);
  templateStarts.delete(object.id);
  if (source !== undefined && source === object.text)
    startHtmlRun(session, object.id);
}
