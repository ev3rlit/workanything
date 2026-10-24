import { api, uploadSessionAsset } from "./api";
import { isStoredAsset, readAsset } from "./assetSource";
import {
  createDesignObject,
  createInstance,
  resolveDesignTree,
  type ResolvedDesignNode,
  type Variable,
} from "./design";
import {
  insertObject,
  reconcileShared,
  copiedData,
  sharedData,
  sharedJson,
  libraryMemberOf,
  libraryFontScopeOf,
  type CanvasObject,
  type DocumentSession,
} from "./document";
import {
  dependencyClosure,
  remapObjects,
  validateImport,
} from "./importExport";
import * as Y from "yjs";
import { compare, type Operation } from "fast-json-patch";

export type LibrarySource = {
  format: "workanything.library.v1";
  title: string;
  revision: string;
  canvasId?: string;
  projectId?: string;
  objects: CanvasObject[];
  dependencies?: {
    title: string;
    revision: string;
    provenance?: LibrarySource["provenance"];
  }[];
  provenance?: {
    name: string;
    url: string;
    version: string;
    license: string;
    notice?: string;
  };
};
export type LibraryRecord = {
  schemaVersion: 1;
  namespace: string;
  source: Omit<LibrarySource, "objects">;
  mapping: Record<string, string>;
  hashes: Record<string, string>;
  assets: Record<string, string>;
  removed: string[];
  updatedAt: string;
};
export type LibraryPreview = {
  source: LibrarySource;
  libraryId: string;
  namespace: string;
  beforeRecord?: LibraryRecord;
  beforeObjects: Map<string, string>;
  record: LibraryRecord;
  objects: CanvasObject[];
  changes: {
    id: string;
    title: string;
    kind: "added" | "updated" | "removed";
    localModified: boolean;
    diff?: Operation[];
  }[];
  warnings: string[];
};
const allowed = new Set([
  "component",
  "instance",
  "frame",
  "slot",
  "text",
  "path",
  "icon",
  "image",
  "variable",
  "theme",
  "font",
  "shader",
]);
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value).sort(([a], [b]) => a.localeCompare(b)),
        )
      : value,
  );
async function digest(value: unknown) {
  return [
    ...new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(canonical(value)),
      ),
    ),
  ]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
export const libraryRecord = (
  object: CanvasObject,
): LibraryRecord | undefined => {
  const record = object.data.library as Partial<LibraryRecord> | undefined;
  return object.kind === "library" &&
    record?.schemaVersion === 1 &&
    typeof record.namespace === "string" &&
    typeof record.source?.title === "string" &&
    typeof record.source?.revision === "string" &&
    record.mapping &&
    typeof record.mapping === "object" &&
    !Array.isArray(record.mapping) &&
    record.hashes &&
    record.assets &&
    Array.isArray(record.removed)
    ? (record as LibraryRecord)
    : undefined;
};
export const libraryMember = libraryMemberOf;
function sourceObject(object: CanvasObject): CanvasObject {
  const copy = structuredClone(object);
  if (libraryMemberOf(copy)) delete copy.data.libraryMember;
  if (libraryFontScopeOf(copy)) delete copy.data.libraryFontScope;
  if (
    (copy.data.review as { namespace?: string } | undefined)?.namespace ===
    "workanything.review.v1"
  )
    delete copy.data.review;
  // Reviews belong to the source collaboration, not a reusable component definition.
  return copy;
}
export function collectLibrary(objects: CanvasObject[]): CanvasObject[] {
  const roots = objects.filter(
    (o) =>
      (o.kind === "component" ||
        ["variable", "theme", "font", "shader"].includes(o.kind)) &&
      !libraryMember(o),
  );
  const selected = new Set(roots.map((o) => o.id));
  let added = true;
  while (added) {
    added = false;
    for (const object of objects)
      if (
        object.parentId &&
        selected.has(object.parentId) &&
        !selected.has(object.id)
      ) {
        selected.add(object.id);
        added = true;
      }
  }
  const values = dependencyClosure(
    objects,
    objects.filter((o) => selected.has(o.id)),
  ).objects.filter((o) => o.kind !== "library");
  if (!values.length)
    throw Error("컴포넌트·변수·테마·폰트·Shader가 없는 문서입니다.");
  for (const object of values)
    if (!allowed.has(object.kind))
      throw Error(
        `라이브러리에서 지원하지 않는 종류: ${object.kind}. 실행 오브젝트는 라이브러리에 포함하지 않습니다.`,
      );
  const included = new Set(values.map((o) => o.id));
  return values.map((object) => {
    const copy = sourceObject(object);
    if (copy.parentId && !included.has(copy.parentId)) delete copy.parentId;
    return copy;
  });
}
export function libraryOrigins(objects: CanvasObject[]) {
  return objects
    .filter((o) => o.kind === "library")
    .flatMap((object) => {
      const source = libraryRecord(object)?.source;
      return source
        ? [
            {
              title: source.title,
              revision: source.revision,
              ...(source.provenance ? { provenance: source.provenance } : {}),
            },
            ...(source.dependencies ?? []),
          ]
        : [];
    });
}
export async function loadLibraryCanvas(
  session: DocumentSession,
  canvasId: string,
): Promise<LibrarySource> {
  const canvas = await api<{
    id: string;
    title: string;
    projectId: string;
    revision: string;
    objects: CanvasObject[];
  }>(`/canvases/${encodeURIComponent(canvasId)}`, session.auth.token);
  return {
    format: "workanything.library.v1",
    title: canvas.title,
    revision: canvas.revision,
    canvasId: canvas.id,
    projectId: canvas.projectId,
    objects: collectLibrary(canvas.objects),
    dependencies: libraryOrigins(canvas.objects),
  };
}
export async function readLibraryPackage(text: string): Promise<LibrarySource> {
  if (text.length > 16_000_000)
    throw Error("라이브러리는 16 MB 이하로 제한합니다.");
  const value = JSON.parse(text) as LibrarySource;
  if (
    value.format !== "workanything.library.v1" ||
    typeof value.title !== "string" ||
    typeof value.revision !== "string"
  )
    throw Error("지원하지 않는 라이브러리 형식입니다.");
  validateImport(value.objects);
  value.objects = collectLibrary(value.objects);
  // A file's source IDs are informational. Reconnection is always an explicit UI action.
  return value;
}
function comparable(object: CanvasObject) {
  return sourceObject(object);
}
async function fingerprint(
  object: CanvasObject,
  mapping: Record<string, string>,
  assets: Record<string, string>,
) {
  const inverse = new Map(
    Object.entries(mapping).map(([source, local]) => [local, source]),
  );
  const original = remapObjects([comparable(object)], 0, inverse)[0];
  return digest(
    mapAssets(
      original,
      Object.fromEntries(
        Object.entries(assets).map(([source, local]) => [local, source]),
      ),
    ),
  );
}
function mapAssets(value: unknown, assets: Record<string, string>): unknown {
  if (typeof value === "string") return assets[value] ?? value;
  if (Array.isArray(value)) return value.map((v) => mapAssets(v, assets));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, mapAssets(v, assets)]),
    );
  return value;
}
export async function previewLibrary(
  session: DocumentSession,
  source: LibrarySource,
  namespace: string,
  existingId?: string,
): Promise<LibraryPreview> {
  namespace = namespace.trim();
  if (!/^[\p{L}\p{N}_-]{1,48}$/u.test(namespace))
    throw Error(
      "라이브러리 이름은 1~48자 문자·숫자·밑줄·하이픈으로 지정하세요.",
    );
  const current = session.snapshot().objects,
    existing = current.find((o) => o.id === existingId),
    beforeRecord = existing ? libraryRecord(existing) : undefined;
  if (existingId && !beforeRecord)
    throw Error("라이브러리 연결을 찾을 수 없습니다.");
  if (
    current.some(
      (o) =>
        o.kind === "library" &&
        o.id !== existingId &&
        libraryRecord(o)?.namespace === namespace,
    )
  )
    throw Error("같은 라이브러리 이름이 있습니다. 다른 이름을 사용하세요.");
  const libraryId = existingId ?? crypto.randomUUID(),
    mapping = new Map(Object.entries(beforeRecord?.mapping ?? {}));
  const raw = collectLibrary(source.objects);
  validateImport(raw);
  const fontNames = new Map(
    raw
      .filter((o) => o.kind === "font")
      .map((o) => [
        (o.data.font as { family: string }).family,
        `${namespace}/${(o.data.font as { family: string }).family}`,
      ]),
  );
  const values = remapObjects(raw, 0, mapping).map((object, index) => {
    if (
      (object.data.libraryMember !== undefined && !libraryMemberOf(object)) ||
      (object.data.libraryFontScope !== undefined &&
        !libraryFontScopeOf(object))
    )
      throw Error(
        "원본이 제품 라이브러리 예약 필드를 다른 용도로 사용하고 있습니다. 원본은 보존했으며 자동으로 덮어쓰지 않습니다.",
      );
    object.data.libraryMember = {
      namespace: "workanything.library-member.v1",
      libraryId,
      sourceId: raw[index].id,
    };
    if (object.kind === "component")
      object.title = `${namespace} / ${object.title}`;
    if (object.kind === "variable") {
      const variable = object.data.variable as Variable;
      variable.name = `${namespace}/${variable.name}`;
      const token = object.data.cssToken as { name?: string } | undefined;
      if (token?.name)
        token.name = `--${namespace}-${token.name.replace(/^--/, "")}`;
    }
    if (object.kind === "font") {
      const font = object.data.font as {
        family: string;
        sourceFamily?: string;
      };
      font.sourceFamily ??= font.family;
      font.family = fontNames.get(font.family) ?? font.family;
    }
    const design = object.data.design as
      { typography?: { family?: string } } | undefined;
    const family = design?.typography?.family;
    if (family && fontNames.has(family))
      design!.typography!.family = fontNames.get(family);
    const imported = object.data.importStyle as
      Record<string, string> | undefined;
    if (imported?.["font-family"])
      imported["font-family"] = imported["font-family"]
        .split(",")
        .map((value) => {
          const name = value.trim().replace(/^["']|["']$/g, "");
          return fontNames.has(name)
            ? JSON.stringify(fontNames.get(name))
            : value;
        })
        .join(",");
    return mapAssets(object, beforeRecord?.assets ?? {}) as CanvasObject;
  });
  const beforeObjects = new Map<string, string>(),
    changes: LibraryPreview["changes"] = [],
    hashes: Record<string, string> = {},
    newIds = new Set(raw.map((o) => o.id));
  for (let index = 0; index < values.length; index++) {
    const object = values[index],
      sourceId = raw[index].id,
      old = current.find((o) => o.id === object.id);
    if (old) beforeObjects.set(old.id, canonical(old));
    hashes[sourceId] = await fingerprint(
      object,
      Object.fromEntries(mapping),
      beforeRecord?.assets ?? {},
    );
    const localHash = old
      ? await fingerprint(
          old,
          Object.fromEntries(mapping),
          beforeRecord?.assets ?? {},
        )
      : undefined;
    if (!old || localHash !== hashes[sourceId])
      changes.push({
        id: object.id,
        title: object.title,
        kind: old ? "updated" : "added",
        localModified: !!old && localHash !== beforeRecord?.hashes[sourceId],
        diff: compare(old ? comparable(old) : {}, comparable(object)),
      });
  }
  const removed = Object.keys(beforeRecord?.mapping ?? {}).filter(
    (id) => !newIds.has(id),
  );
  for (const id of removed) {
    const old = current.find((o) => o.id === mapping.get(id));
    if (old) {
      beforeObjects.set(old.id, canonical(old));
      const localModified =
        (await fingerprint(
          old,
          Object.fromEntries(mapping),
          beforeRecord?.assets ?? {},
        )) !== beforeRecord?.hashes[id];
      if (
        beforeRecord?.removed.includes(id) &&
        libraryMember(old)?.missing &&
        !localModified
      )
        continue;
      changes.push({
        id: old.id,
        title: old.title,
        kind: "removed",
        localModified,
      });
    }
  }
  const { objects: _, ...sourceMeta } = source;
  const record: LibraryRecord = {
    schemaVersion: 1,
    namespace,
    source: sourceMeta,
    mapping: Object.fromEntries(mapping),
    hashes: { ...beforeRecord?.hashes, ...hashes },
    assets: { ...beforeRecord?.assets },
    removed,
    updatedAt: new Date().toISOString(),
  };
  const warnings: string[] = [];
  if (removed.length)
    warnings.push(
      "원본에서 제거된 정의는 기존 인스턴스 복구를 위해 고정 사본으로 남기고 누락 표시합니다.",
    );
  if (changes.some((c) => c.localModified))
    warnings.push(
      "현재 문서에서 직접 수정한 라이브러리 정의가 있습니다. 갱신하려면 덮어쓰기를 명시적으로 선택하세요.",
    );
  if (raw.some((o) => JSON.stringify(o.data).includes("http")))
    warnings.push(
      "외부 URL 참조가 있습니다. 자체 첨부 외의 원격 자산은 다운로드하지 않습니다.",
    );
  return {
    source,
    libraryId,
    namespace,
    beforeRecord,
    beforeObjects,
    record,
    objects: values,
    changes,
    warnings,
  };
}
function checkPreview(session: DocumentSession, preview: LibraryPreview) {
  const current = session.snapshot().objects;
  if (!session.editable) throw Error("편집 권한이 필요합니다.");
  if (
    canonical(current.find((o) => o.id === preview.libraryId)?.data.library) !==
    canonical(preview.beforeRecord)
  )
    throw Error("라이브러리 연결이 변경되었습니다. diff를 다시 확인하세요.");
  for (const [id, before] of preview.beforeObjects)
    if (canonical(current.find((o) => o.id === id)) !== before)
      throw Error(
        "미리보기 이후 라이브러리 정의가 변경되었습니다. diff를 다시 확인하세요.",
      );
  for (const object of preview.objects)
    if (!preview.beforeObjects.has(object.id) && session.objects.has(object.id))
      throw Error("가져올 ID가 다른 변경과 충돌합니다.");
}
async function copyAssets(
  session: DocumentSession,
  projectId: string,
  preview: LibraryPreview,
) {
  const refs = new Set<string>();
  const scan = (value: unknown) => {
    if (typeof value === "string" && isStoredAsset(value)) refs.add(value);
    else if (Array.isArray(value)) value.forEach(scan);
    else if (value && typeof value === "object")
      Object.values(value).forEach(scan);
  };
  preview.source.objects.forEach(scan);
  for (const ref of refs)
    if (!preview.record.assets[ref]) {
      const blob = await readAsset(ref, session.auth.token);
      const asset = await uploadSessionAsset(
        blob,
        `library-${ref.split("/").pop()}`,
        session,
        projectId,
      );
      preview.record.assets[ref] = asset.url;
    }
}
export async function applyLibrary(
  session: DocumentSession,
  projectId: string,
  preview: LibraryPreview,
  overwriteLocal = false,
) {
  checkPreview(session, preview);
  if (preview.changes.some((c) => c.localModified) && !overwriteLocal)
    throw Error("로컬 정의를 덮어쓸지 먼저 확인하세요.");
  await copyAssets(session, projectId, preview);
  checkPreview(session, preview);
  const objects = mapAssets(
    preview.objects,
    preview.record.assets,
  ) as CanvasObject[];
  for (const object of objects) {
    const sourceId = libraryMember(object)!.sourceId;
    preview.record.hashes[sourceId] = await fingerprint(
      object,
      preview.record.mapping,
      preview.record.assets,
    );
  }
  checkPreview(session, preview);
  const global = session
    .snapshot()
    .objects.find((o) => o.kind === "theme" && !libraryMember(o));
  const currentTheme = global?.data.theme as
    | { axes?: Record<string, string[]>; selected?: Record<string, string> }
    | undefined;
  const axes: Record<string, string[]> = { ...currentTheme?.axes };
  for (const object of objects.filter((o) => o.kind === "theme"))
    for (const [axis, values] of Object.entries(
      (object.data.theme as { axes?: Record<string, string[]> })?.axes ?? {},
    )) {
      if (
        !/^[a-zA-Z][\w-]{0,63}$/.test(axis) ||
        !Array.isArray(values) ||
        !values.every((v) => typeof v === "string" && v.length <= 64)
      )
        throw Error("지원하지 않는 테마 축 형식입니다.");
      axes[axis] = [...new Set([...(axes[axis] ?? []), ...values])];
    }
  session.undoManager.stopCapturing();
  session.transact(() => {
    for (const object of objects) {
      const old = session.objects.get(object.id);
      if (!old) insertObject(session.doc, object);
      else {
        // Keep the destination's authored review map. Library updates carry design only.
        const data = old.get("data"),
          review =
            data instanceof Y.Map
              ? data.get("review")
              : (data as Record<string, unknown>)?.review;
        const next = { ...object.data, review };
        for (const [key, value] of Object.entries(object))
          if (key !== "data" && key !== "text")
            value === undefined ? old.delete(key) : old.set(key, value);
        const text = old.get("text");
        if (text instanceof Y.Text && text.toString() !== object.text) {
          text.delete(0, text.length);
          text.insert(0, object.text);
        }
        if (data instanceof Y.Map) reconcileShared(data, next, true);
        else old.set("data", sharedJson(sharedData(next)));
      }
    }
    for (const id of preview.record.removed) {
      const objectId = preview.record.mapping[id];
      if (session.objects.has(objectId))
        session.update(objectId, {
          data: {
            libraryMember: {
              namespace: "workanything.library-member.v1",
              libraryId: preview.libraryId,
              sourceId: id,
              missing: true,
            },
          },
        });
    }
    if (session.objects.has(preview.libraryId))
      session.update(preview.libraryId, {
        title: preview.namespace,
        data: { library: preview.record },
      });
    else
      insertObject(session.doc, {
        ...createDesignObject("library", 0, 0, 0, preview.namespace),
        id: preview.libraryId,
        data: { library: preview.record },
      });
    if (Object.keys(axes).length) {
      const selected = { ...currentTheme?.selected };
      for (const [axis, values] of Object.entries(axes))
        selected[axis] ??= values[0];
      if (global)
        session.update(global.id, { data: { theme: { axes, selected } } });
      else
        insertObject(session.doc, {
          ...createDesignObject("theme", 0, 0, 0, "문서 테마"),
          data: { theme: { axes, selected } },
        });
    }
  });
  session.undoManager.stopCapturing();
}
export function insertLibraryComponent(
  session: DocumentSession,
  sourceId: string,
  independent = false,
) {
  if (!independent) return createInstance(session, sourceId, 120, 120);
  const source = resolveDesignTree(session.snapshot().objects, sourceId),
    rootId = crypto.randomUUID();
  const objects: CanvasObject[] = [];
  const visit = (node: ResolvedDesignNode, parentId?: string) => {
    const id = parentId ? crypto.randomUUID() : rootId,
      data = copiedData(node.data);
    for (const key of [
      "instance",
      "component",
      "libraryMember",
      "__resolvedKind",
      "slotPath",
    ])
      delete data[key];
    if (data.design && typeof data.design === "object") {
      const design = data.design as Record<string, unknown>;
      delete design.bindings;
      delete design.slot;
    }
    objects.push({
      id,
      kind: ["instance", "component", "slot"].includes(node.kind)
        ? "frame"
        : node.kind,
      title: parentId ? node.title : `${node.title} 복사`,
      text: node.text,
      x: node.x - source.x + 120,
      y: node.y - source.y + 120,
      width: node.width,
      height: node.height,
      z: node.z,
      color: node.color,
      data,
      contentVersion: node.contentVersion,
      ...(parentId ? { parentId } : {}),
    });
    node.children.forEach((child) => visit(child, id));
  };
  visit(source);
  validateImport(objects);
  session.undoManager.stopCapturing();
  session.transact(() =>
    objects.forEach((object) => insertObject(session.doc, object)),
  );
  session.undoManager.stopCapturing();
  return rootId;
}
export function libraryComponents(objects: CanvasObject[], libraryId: string) {
  return objects.filter(
    (o) =>
      o.kind === "component" &&
      libraryMember(o)?.libraryId === libraryId &&
      !libraryMember(o)?.missing,
  );
}
export function clearLibraryConnection(session: DocumentSession, id: string) {
  const objects = session
    .snapshot()
    .objects.filter((o) => libraryMember(o)?.libraryId === id);
  session.undoManager.stopCapturing();
  session.transact(() => {
    for (const object of objects)
      session.update(object.id, {
        data: {
          libraryMember: undefined,
          libraryFontScope: {
            namespace: "workanything.library-font.v1",
            scopeId: id,
          },
        },
      });
    session.objects.delete(id);
  });
  session.undoManager.stopCapturing();
}
