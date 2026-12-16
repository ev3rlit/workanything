import * as Y from "yjs";
import { adeReferences, compositionReferences } from "./ade/objectRefs";
import { apiUrl } from "./api";
import { readAsset } from "./assetSource";
import { putPersonalAsset } from "./personalStore";
import { designView } from "./uiDesignSession";
import { cssAssetReferences, replaceCssAssetReferences } from "./cssAssets";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import type { CanvasObject, DocumentSession } from "./document";
import { insertObject, libraryMemberOf } from "./document";
import { isDesignSource } from "./designSystem";
import { fitImageObject, imageView, imageViewBox } from "./objectViews";
import {
  readScreen,
  screenData,
  supportedUiCatalog,
  validateScreen,
} from "./progressiveUi";
import { remapUiScreenIdentities } from "./uiDraftApplication";
import {
  readUiDesign,
  remapUiDesign,
  uiDesignAssetReferences,
  remapUiDesignAssets,
  uiDesignDependencies,
  validateUiDesign,
} from "./uiDesign";
import {
  readDesignFoundation,
  remapDesignFoundation,
} from "./designFoundationMetadata";
import {
  remapUiDesignRuleAssets,
  uiDesignRuleAssetReferences,
} from "./uiDesignAssets";
import {
  readUiDesignContext,
  validateObjectUiDesignContext,
} from "./uiDesignContext";
import {
  assertIdeObjectSet,
  ideFiles,
  readIdeFile,
  readIdeProject,
  readIdeView,
  IDE_FILE_NAMESPACE,
  IDE_PROJECT_NAMESPACE,
  IDE_VIEW_NAMESPACE,
} from "./canvasIde";
import {
  connectorGeometry,
  flattenConnectorScene,
  resolvedConnectorChildren,
} from "./figjamDrawing";
import {
  designCss,
  resolveCanvasObjects,
  pathSvgMarkup,
  designOf,
  designProblems,
} from "./design";
import {
  editableSvgPaths,
  importProvenance,
  prepareHtmlSource,
  type ImportedResource,
} from "./importSources";
import {
  orderedData,
  parseOpenApi,
  formatTime,
  type TableData,
  type BoardData,
  type ReviewData,
  type HttpSnapshot,
} from "./dataObjects";

export type TransferReport = {
  warnings: string[];
  objects: CanvasObject[];
  source: string;
  resources?: ImportedResource[];
};
export type TransferContext = {
  session: DocumentSession;
  projectId: string;
  title: string;
};
export const TRANSFER_LIMIT = 64 * 1024 * 1024;
export const RASTER_LIMITS = {
  files: 64,
  pixels: 40_000_000,
  bytes: TRANSFER_LIMIT,
} as const;
export function assertRasterBudget(
  files: number,
  pixels: number,
  bytes: number,
) {
  if (files > RASTER_LIMITS.files)
    throw new Error(
      "개별 출력은 최대 64개 파일·페이지입니다. 선택 영역을 줄이세요.",
    );
  if (pixels > RASTER_LIMITS.pixels)
    throw new Error(
      "전체 출력은 합계 4000만 픽셀 이내입니다. 선택 영역이나 배율을 줄이세요.",
    );
  if (bytes > RASTER_LIMITS.bytes)
    throw new Error(
      "전체 출력 파일은 합계 64MiB 이내입니다. 선택 영역이나 배율을 줄이세요.",
    );
}
const encoder = new TextEncoder();
const esc = (s: unknown) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
const safeName = (name: string) =>
  name.replace(/[^\p{L}\p{N}._-]+/gu, "-").slice(0, 100) || "canvas";
const jsonClone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export function downloadFile(
  content: BlobPart,
  filename: string,
  type: string,
) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export function mapStrings(
  value: unknown,
  replace: (s: string) => string,
): unknown {
  if (typeof value === "string") return replace(value);
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, replace));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, mapStrings(v, replace)]),
    );
  return value;
}
export function validateImport(objects: unknown): CanvasObject[] {
  if (!Array.isArray(objects) || objects.length > 5000)
    throw new Error("오브젝트 배열은 최대 5000개여야 합니다.");
  const ids = new Set<string>();
  for (const o of objects as CanvasObject[]) {
    if (
      !o ||
      typeof o.id !== "string" ||
      !o.id ||
      ids.has(o.id) ||
      typeof o.kind !== "string" ||
      typeof o.text !== "string" ||
      !o.data ||
      typeof o.data !== "object" ||
      Array.isArray(o.data)
    )
      throw new Error("오브젝트 ID·종류·본문·데이터 형식을 확인하세요.");
    if (
      ![o.x, o.y, o.width, o.height, o.z].every(
        (n) =>
          typeof n === "number" &&
          Number.isFinite(n) &&
          Math.abs(n) <= 10000000,
      ) ||
      o.width < 1 ||
      o.height < 1
    )
      throw new Error("좌표와 크기가 유효하지 않습니다.");
    ids.add(o.id);
    if (o.kind === "ui-design") {
      const design = readUiDesign(o);
      if (!design)
        throw Error("지원하지 않는 UI 시안 형식입니다. 원본을 보존하세요.");
      const errors = validateUiDesign(design);
      if (errors.length) throw Error(errors.join("\n"));
    }
    const contextErrors = validateObjectUiDesignContext(o);
    if (contextErrors.length) throw Error(contextErrors.join("\n"));
  }
  for (const o of objects as CanvasObject[]) {
    let parent = o.parentId;
    const seen = new Set([o.id]);
    while (parent) {
      if (seen.has(parent)) throw new Error("부모 관계가 순환합니다.");
      seen.add(parent);
      parent = (objects as CanvasObject[]).find(
        (p) => p.id === parent,
      )?.parentId;
    }
  }
  return objects as CanvasObject[];
}
export function remapObjects(
  objects: CanvasObject[],
  offset = 40,
  mapping?: Map<string, string>,
): CanvasObject[] {
  const ids =
    mapping ?? new Map(objects.map((o) => [o.id, crypto.randomUUID()]));
  for (const object of objects)
    if (!ids.has(object.id)) ids.set(object.id, crypto.randomUUID());
  const screens = objects.flatMap((object) => {
    const screen = readScreen(object);
    return screen &&
      supportedUiCatalog(screen.catalog) &&
      !validateScreen(screen).length
      ? [
          {
            object,
            screen,
            elements: new Map(
              Object.keys(screen.ui.elements).map((id) => [
                id,
                crypto.randomUUID(),
              ]),
            ),
          },
        ]
      : [];
  });
  const screenIds = new Map(
    screens.map(({ object, screen }) => [screen.screenId, ids.get(object.id)!]),
  );
  const inputAliases = new Set(
    screens.flatMap(({ screen }) =>
      Object.values(screen.ui.elements)
        .filter((element) =>
          ["Input", "Textarea", "Select", "Checkbox"].includes(element.type),
        )
        .flatMap((element) =>
          typeof element.props.name === "string" ? [element.props.name] : [],
        ),
    ),
  );
  const mockStateIds = new Map<string, string>();
  const ambiguousIds = new Set<string>();
  for (const { elements } of screens)
    for (const [oldId, newId] of elements) {
      if (mockStateIds.has(oldId)) ambiguousIds.add(oldId);
      else mockStateIds.set(oldId, newId);
    }
  for (const id of ambiguousIds) mockStateIds.delete(id);
  const remappedScreens = new Map(
    screens.map((known) => [
      known.object.id,
      remapUiScreenIdentities(
        known.screen,
        ids.get(known.object.id)!,
        screenIds,
        undefined,
        {
          elementIds: known.elements,
          mockStateIds,
          namedInputAliases: inputAliases,
        },
      ),
    ]),
  );
  const foundationSources = new Map(
    objects
      .filter(isDesignSource)
      .map((object) => [object.id, ids.get(object.id)!]),
  );
  for (const object of objects)
    if (object.kind === "library") {
      const members = (
        object.data.library as { mapping?: Record<string, string> } | undefined
      )?.mapping;
      for (const local of Object.values(members ?? {}))
        if (!ids.has(local)) ids.set(local, crypto.randomUUID());
    }
  return objects.map((o) => {
    const cloned = jsonClone(o);
    const rewrite = (value: unknown, key = ""): unknown => {
      if (o.kind === "ade" && key === "ade" && value === cloned.data.ade) {
        return adeReferences(value, ids, true);
      }
      if (key === "adeComposition" && value === cloned.data.adeComposition) {
        return compositionReferences(value, ids);
      }
      if (
        o.kind === "ui-design" &&
        key === "uiDesign" &&
        value === cloned.data.uiDesign
      ) {
        const design = readUiDesign(cloned);
        return design ? remapUiDesign(design, ids) : value;
      }
      if (
        o.kind === "ui-screen" &&
        key === "progressiveUi" &&
        value === cloned.data.progressiveUi
      ) {
        const known = screens.find(({ object }) => object.id === o.id);
        // Unknown or malformed catalog data remains opaque for explicit recovery.
        return known
          ? screenData(remappedScreens.get(o.id)!).progressiveUi
          : value;
      }
      if (
        o.kind === "ui-screen" &&
        key === "designFoundation" &&
        value === cloned.data.designFoundation
      )
        return remapDesignFoundation(value, {
          sourceIds: foundationSources,
          elementIds: screens.find((known) => known.object.id === o.id)
            ?.elements,
          screen: remappedScreens.get(o.id),
        });
      if (
        o.kind === "ui-screen" &&
        key === "designRuleAssets" &&
        value === cloned.data.designRuleAssets
      )
        return value;
      if (
        o.kind === "ui-screen" &&
        key === "designContext" &&
        value === cloned.data.designContext
      ) {
        const context = readUiDesignContext(value);
        if (context.status !== "supported") return value;
        return {
          ...context.context,
          rules: Object.fromEntries(
            Object.entries(context.context.rules).map(([sourceId, rule]) => [
              ids.get(sourceId) ?? sourceId,
              rule,
            ]),
          ),
        };
      }
      // File source bytes and historical run references are never rewritten by
      // incidental property names. Only the explicit IDE wire schema is mapped.
      if (key === "ideResult") return value;
      if (value && typeof value === "object" && !Array.isArray(value)) {
        const item = value as Record<string, unknown>;
        if (key === "ide" && item.namespace === IDE_PROJECT_NAMESPACE) {
          const project = readIdeProject(o);
          if (project)
            return {
              ...project,
              entries: Object.fromEntries(
                Object.entries(project.entries).map(([id, entry]) => [
                  id,
                  { ...entry, fileId: ids.get(entry.fileId) ?? entry.fileId },
                ]),
              ),
              profiles: Object.fromEntries(
                Object.entries(project.profiles).map(([id, profile]) => [
                  id,
                  {
                    ...profile,
                    ...(profile.lockFileId
                      ? {
                          lockFileId:
                            ids.get(profile.lockFileId) ?? profile.lockFileId,
                        }
                      : {}),
                  },
                ]),
              ),
            };
        }
        if (key === "ideFile" && item.namespace === IDE_FILE_NAMESPACE)
          return {
            ...item,
            projectId: ids.get(String(item.projectId)) ?? item.projectId,
          };
        if (key === "ideView" && item.namespace === IDE_VIEW_NAMESPACE)
          return {
            ...item,
            projectId: ids.get(String(item.projectId)) ?? item.projectId,
            targetId:
              item.view === "runtime"
                ? item.targetId
                : (ids.get(String(item.targetId)) ?? item.targetId),
          };
      }
      // Script inputs are primitive user values, never document references.
      if (key === "script" || key === "scriptArchive") return value;
      if (
        key === "review" &&
        value &&
        typeof value === "object" &&
        !Array.isArray(value)
      ) {
        const review = value as Record<string, unknown>;
        if (review.namespace !== "workanything.review.v1") return value;
        // Live decision links follow copied objects. Historical comment anchors
        // retain the original IDs, values and revision they were written against.
        const related = review.relatedIds;
        return {
          ...review,
          ...(related && typeof related === "object" && !Array.isArray(related)
            ? {
                relatedIds: Object.fromEntries(
                  Object.entries(related).map(([id, included]) => [
                    ids.get(id) ?? id,
                    included,
                  ]),
                ),
              }
            : {}),
        };
      }
      if (
        typeof value === "string" &&
        ["screenId", "startScreenId"].includes(key)
      )
        return screenIds.get(value) ?? value;
      if (typeof value === "string")
        return [
          "sourceId",
          "entryId",
          "modelId",
          "gameId",
          "originalId",
          "experimentId",
          "checkpointId",
          "documentOwner",
          "checker",
          "generator",
          "fromId",
          "toId",
          "from",
          "to",
          "frameId",
          "objectId",
          "targetId",
          "variableId",
          "shaderId",
          "componentId",
          "alias",
        ].includes(key)
          ? (ids.get(value) ?? value)
          : value;
      if (Array.isArray(value)) return value.map((v) => rewrite(v, key));
      if (key === "libraryMember") {
        const member = value as
          { namespace?: string; libraryId?: string } | undefined;
        return member?.namespace === "workanything.library-member.v1" &&
          typeof member.libraryId === "string"
          ? {
              ...member,
              libraryId: ids.get(member.libraryId) ?? member.libraryId,
            }
          : value;
      }
      if (
        key === "libraryFontScope" &&
        value &&
        typeof value === "object" &&
        (value as { namespace?: string }).namespace ===
          "workanything.library-font.v1"
      ) {
        const scope = value as { scopeId?: string };
        return {
          ...scope,
          scopeId: scope.scopeId
            ? (ids.get(scope.scopeId) ?? scope.scopeId)
            : scope.scopeId,
        };
      }
      if (key === "libraryFontScope") return value;
      if (
        value &&
        typeof value === "object" &&
        (key === "overrideFields" || key === "overrides")
      )
        return Object.fromEntries(
          Object.entries(value).map(([path, override]) => {
            const [encoded, field] = path.split("|");
            const original =
              key === "overrideFields" ? decodeURIComponent(encoded) : path;
            const mapped = original
              .split("/")
              .map((id) => ids.get(id) ?? id)
              .join("/");
            const next =
              key === "overrideFields"
                ? `${encodeURIComponent(mapped).replaceAll(".", "%2E")}|${field}`
                : mapped;
            return [next, rewrite(override)];
          }),
        );
      if (value && typeof value === "object")
        return Object.fromEntries(
          Object.entries(value).map(([k, v]) => [
            k,
            k === "bindings"
              ? mapStrings(v, (s) => ids.get(s) ?? s)
              : rewrite(v, k),
          ]),
        );
      return value;
    };
    const data = o.kind.startsWith("plugin:")
      ? cloned.data
      : (rewrite(cloned.data) as typeof cloned.data);
    if (o.kind === "library") {
      const library = data.library as
        { mapping?: Record<string, string> } | undefined;
      if (library?.mapping)
        library.mapping = Object.fromEntries(
          Object.entries(library.mapping).map(([source, local]) => [
            source,
            ids.get(local) ?? local,
          ]),
        );
    }
    return {
      ...cloned,
      id: ids.get(o.id)!,
      parentId: o.parentId ? (ids.get(o.parentId) ?? o.parentId) : undefined,
      data,
      x: cloned.x + (libraryMemberOf(cloned) ? 0 : offset),
      y: cloned.y + (libraryMemberOf(cloned) ? 0 : offset),
    };
  });
}
export async function applyImported(
  session: DocumentSession,
  objects: CanvasObject[],
  preserveIds = false,
) {
  if (!session.editable) throw new Error("편집 권한이 필요합니다.");
  const safe = normalizeImportedReviews(objects);
  const values = await Promise.all(
    (preserveIds ? safe : remapObjects(safe)).map((object) =>
      session.prepareImage(object),
    ),
  );
  validateImport(values);
  assertIdeObjectSet(values);
  if (values.some((o) => session.objects.has(o.id)))
    throw new Error("이미 존재하는 오브젝트 ID가 있습니다.");
  if (!session.editable || session.viewOnly)
    throw Error("편집 권한이 필요합니다.");
  session.undoManager.stopCapturing();
  session.transact(() => values.forEach((o) => insertObject(session.doc, o)));
  session.undoManager.stopCapturing();
}
export function normalizeImportedReviews(
  objects: CanvasObject[],
): CanvasObject[] {
  return objects.map((object) => {
    const copy = jsonClone(object),
      review = copy.data.review;
    if (!review || typeof review !== "object" || Array.isArray(review))
      return copy;
    const value = review as Record<string, unknown>;
    if (value.namespace !== "workanything.review.v1") return copy;
    const hasAuthorship = ["comments", "votes"].some(
      (key) =>
        value[key] &&
        typeof value[key] === "object" &&
        Object.keys(value[key] as object).length > 0,
    );
    if (hasAuthorship) {
      const imported = Array.isArray(value.imported) ? value.imported : [];
      copy.data.review = {
        ...value,
        votes: {},
        comments: {},
        imported: [
          ...imported,
          {
            source: "external-document",
            verified: false,
            comments: value.comments ?? {},
            votes: value.votes ?? {},
          },
        ],
      };
    }
    return copy;
  });
}
export function selectedObjects(
  objects: CanvasObject[],
  ids: string[],
): CanvasObject[] {
  if (!ids.length) return objects.filter((o) => !o.data.hidden);
  const included = new Set(ids);
  let changed = true;
  while (changed) {
    changed = false;
    for (const o of objects)
      if (o.parentId && included.has(o.parentId) && !included.has(o.id)) {
        included.add(o.id);
        changed = true;
      }
  }
  return objects.filter((o) => included.has(o.id) && !o.data.hidden);
}
export function bounds(objects: CanvasObject[]) {
  if (!objects.length) throw new Error("내보낼 오브젝트가 없습니다.");
  const x = Math.min(...objects.map((o) => o.x)),
    y = Math.min(...objects.map((o) => o.y));
  return {
    x,
    y,
    width: Math.max(...objects.map((o) => o.x + o.width)) - x,
    height: Math.max(...objects.map((o) => o.y + o.height)) - y,
  };
}
/** Select from the full derived scene, retaining ancestor layout and theme. */
export function resolveExportObjects(
  all: CanvasObject[],
  selected: CanvasObject[],
): CanvasObject[] {
  const chosen = new Set(selected.map((object) => object.id)),
    result: CanvasObject[] = [];
  const scene = resolveCanvasObjects(all),
    flat = flattenConnectorScene(scene);
  const children = resolvedConnectorChildren;
  let measure: CanvasRenderingContext2D | null | undefined;
  const decorate = (node: CanvasObject): CanvasObject => {
    let result = node;
    if (children(node).length) {
      const nested = children(node).map(decorate);
      result = {
        ...node,
        data: { ...node.data, __resolvedChildren: nested },
        ...("children" in node ? { children: nested } : {}),
      };
    }
    if (node.kind !== "connector") return result;
    const geometry = connectorGeometry(node, flat),
      { start, end, label } = geometry;
    let x = Math.min(start.x, end.x) - 16,
      y = Math.min(start.y, end.y) - 16,
      right = Math.max(start.x, end.x) + 16,
      bottom = Math.max(start.y, end.y) + 16;
    if (node.text) {
      if (measure === undefined)
        measure =
          typeof document === "undefined"
            ? null
            : document.createElement("canvas").getContext("2d");
      if (measure) measure.font = "13px sans-serif";
      const lines = node.text.slice(0, 500).split("\n").slice(0, 6),
        width = Math.max(
          ...lines.map(
            (line) => measure?.measureText(line).width ?? line.length * 13,
          ),
        );
      x = Math.min(x, label.x - width / 2 - 4);
      right = Math.max(right, label.x + width / 2 + 4);
      y = Math.min(y, label.y - 17);
      bottom = Math.max(bottom, label.y + (lines.length - 1) * 15.6 + 8);
    }
    return {
      ...result,
      x,
      y,
      width: right - x,
      height: bottom - y,
      data: { ...result.data, __resolvedConnector: geometry },
    };
  };
  const visit = (nodes: CanvasObject[]) => {
    for (const node of nodes) {
      if (node.data.hidden) continue;
      if (chosen.has(node.id)) result.push(decorate(node));
      else visit(children(node));
    }
  };
  visit(scene);
  return result;
}
export function rasterSize(
  box: { width: number; height: number },
  scale: number,
) {
  if (!Number.isFinite(scale) || scale < 0.25 || scale > 4)
    throw new Error("배율은 0.25~4 사이여야 합니다.");
  if (
    ![box.width, box.height].every(
      (value) => Number.isFinite(value) && value > 0,
    )
  )
    throw new Error("출력 크기는 유한한 양수여야 합니다.");
  const width = Math.ceil(box.width * scale),
    height = Math.ceil(box.height * scale);
  if (width > 16384 || height > 16384 || width * height > 40_000_000)
    throw new Error(
      "출력은 한 변 16384px·4000만 픽셀 이내입니다. 선택 영역이나 배율을 줄이세요.",
    );
  return { width, height };
}
async function sha(bytes: Uint8Array) {
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>),
    ),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
}
function assetReferences(objects: CanvasObject[]) {
  const refs = new Set<string>();
  mapStrings(
    objects.map((object) => {
      const value = ["ide-file", "html"].includes(object.kind)
        ? { ...object, text: "" }
        : object;
      // UI images are embedded data URLs. UI text, named inputs and opaque future
      // catalog data are not live attachment bindings; adopted rule bytes are historical.
      if (value.kind === "ui-design")
        return { ...value, data: { ...value.data, uiDesign: undefined } };
      return value.kind === "ui-screen"
        ? {
            ...value,
            data: {
              ...value.data,
              designContext: undefined,
              progressiveUi: undefined,
              designRuleAssets: undefined,
            },
          }
        : value;
    }),
    (s) => {
      for (const ref of s.match(/personal-asset:[\da-f-]{36}/gi) ?? [])
        refs.add(ref);
      if (
        /^\/api\/(?:assets|snapshots\/[a-zA-Z0-9-]+\/versions\/\d+\/assets)\/[a-zA-Z0-9-]+$/.test(
          s,
        )
      )
        refs.add(s);
      return s;
    },
  );
  for (const object of objects) {
    const design = readUiDesign(object);
    if (design)
      for (const ref of uiDesignAssetReferences(design)) refs.add(ref);
    if (object.kind === "ui-screen")
      for (const ref of uiDesignRuleAssetReferences(object.data)) refs.add(ref);
    if (object.kind.startsWith("plugin:")) continue;
    const style = object.data.importStyle;
    if (style && typeof style === "object" && !Array.isArray(style))
      for (const value of Object.values(style))
        if (typeof value === "string")
          for (const ref of cssAssetReferences(value)) refs.add(ref);
  }
  return refs;
}
function mapDocumentAssets(
  objects: CanvasObject[],
  lookup: (ref: string) => string,
): CanvasObject[] {
  const copied = mapStrings(
    objects.map((object) =>
      object.kind === "ui-design"
        ? { ...object, data: { ...object.data, uiDesign: undefined } }
        : object.kind === "ui-screen"
          ? {
              ...object,
              data: {
                ...object.data,
                designContext: undefined,
                progressiveUi: undefined,
                designRuleAssets: undefined,
              },
            }
          : object,
    ),
    (value) => lookup(value).replace(/personal-asset:[\da-f-]{36}/gi, lookup),
  ) as CanvasObject[];
  // Managed UTF-8 files are source artifacts. Runtime assets are connected by
  // file metadata, while an asset-shaped string in user code remains literal.
  copied.forEach((object, index) => {
    const design = readUiDesign(objects[index]);
    if (design) object.data.uiDesign = remapUiDesignAssets(design, lookup);
    if (["ide-file", "html"].includes(object.kind))
      object.text = objects[index].text;
    if (object.kind === "ui-screen") {
      for (const key of ["designContext", "progressiveUi"]) {
        const value = objects[index].data[key];
        if (value === undefined) delete object.data[key];
        else object.data[key] = jsonClone(value);
      }
      const mapped = remapUiDesignRuleAssets(objects[index].data, lookup);
      if (mapped.designRuleAssets === undefined)
        delete object.data.designRuleAssets;
      else object.data.designRuleAssets = mapped.designRuleAssets;
    }
  });
  for (const object of copied) {
    if (object.kind.startsWith("plugin:")) continue;
    const style = object.data.importStyle;
    if (style && typeof style === "object" && !Array.isArray(style))
      for (const [property, value] of Object.entries(style))
        if (typeof value === "string")
          (style as Record<string, unknown>)[property] =
            replaceCssAssetReferences(value, lookup);
  }
  return copied;
}
export function dependencyClosure(
  all: CanvasObject[],
  selected: CanvasObject[],
) {
  const ids = new Set(selected.map((o) => o.id)),
    initial = new Set(ids),
    index = new Map(all.map((o) => [o.id, o]));
  const add = (id: string, descendants = false) => {
    if (!index.has(id)) throw new Error(`문서 의존성을 찾지 못했습니다: ${id}`);
    ids.add(id);
    if (descendants) {
      const subtree = new Set([id]);
      let changed = true;
      while (changed) {
        changed = false;
        for (const o of all)
          if (o.parentId && subtree.has(o.parentId) && !subtree.has(o.id)) {
            subtree.add(o.id);
            ids.add(o.id);
            changed = true;
          }
      }
    }
  };
  let previous = -1;
  while (previous !== ids.size) {
    previous = ids.size;
    for (const id of [...ids]) {
      const o = index.get(id)!;
      if (o.kind.startsWith("plugin:")) continue;
      const project = readIdeProject(o),
        file = readIdeFile(o),
        view = readIdeView(o);
      if (project) {
        for (const dependency of ideFiles(all, o.id, true)) add(dependency.id);
        for (const dependency of all)
          if (readIdeView(dependency)?.projectId === o.id) add(dependency.id);
      }
      const projectId = file?.projectId ?? view?.projectId;
      // IDE document review links include current files/entries and immutable
      // results. Broken references remain literal; source text is never parsed.
      if (file) {
        const review = o.data.review as
          | { namespace?: string; relatedIds?: Record<string, boolean> }
          | undefined;
        if (review?.namespace === "workanything.review.v1")
          for (const [relatedId, linked] of Object.entries(
            review.relatedIds ?? {},
          ))
            if (linked && index.has(relatedId)) add(relatedId);
      }
      // Missing references remain recoverable literal references. Existing
      // project dependencies include their file set, entries, locks and views.
      if (projectId && index.has(projectId)) add(projectId);
      if (view && view.view !== "runtime" && index.has(view.targetId))
        add(view.targetId);
      const screen = readScreen(o);
      const freeDesign = readUiDesign(o);
      if (freeDesign)
        for (const id of uiDesignDependencies(freeDesign))
          if (index.has(id)) add(id);
      const context =
        o.kind === "ui-screen"
          ? readUiDesignContext(o.data.designContext)
          : { status: "absent" as const };
      if (o.kind === "ui-screen") {
        const foundation = readDesignFoundation(o.data.designFoundation);
        if (
          foundation.status === "supported" &&
          index.has(foundation.metadata.sourceId) &&
          isDesignSource(index.get(foundation.metadata.sourceId)!)
        )
          add(foundation.metadata.sourceId);
      }
      if (context.status === "supported")
        for (const sourceId of Object.keys(context.context.rules)) {
          // A deleted or retyped source stays a literal historical link. The adopted snapshot is retained.
          if (index.has(sourceId) && isDesignSource(index.get(sourceId)!))
            add(sourceId);
        }
      if (screen)
        for (const interaction of Object.values(screen.interactions ?? {})) {
          const action = interaction?.action;
          if (!action) continue;
          if (action.type !== "navigate" && action.type !== "openOverlay")
            continue;
          const target = all.find(
            (candidate) => readScreen(candidate)?.screenId === action.screenId,
          );
          // Preserve broken references literally; a valid reference includes the whole flow.
          if (target) add(target.id);
        }
      const library = libraryMemberOf(o)?.libraryId;
      if (library) add(library);
      const instance = o.data.instance as { sourceId?: string } | undefined;
      if (o.kind === "instance" && instance?.sourceId)
        add(instance.sourceId, true);
      for (const value of Object.values(designOf(o).bindings ?? {})) add(value);
      for (const paint of Object.values(designOf(o).fills ?? {}))
        if (paint.shaderId) add(paint.shaderId);
      for (const effect of Object.values(designOf(o).shaderEffects ?? {}))
        if (effect.shaderId) add(effect.shaderId);
      if (
        o.kind === "shader" &&
        (o.data.shader as { namespace?: string } | undefined)?.namespace ===
          "workanything.shader.v1"
      )
        for (const uniform of Object.values(
          (
            o.data.shader as {
              uniforms?: Record<string, { variableId?: string }>;
            }
          ).uniforms ?? {},
        ))
          if (uniform.variableId) add(uniform.variableId);
      if (o.kind === "variable") {
        const variable = o.data.variable as
          | { value?: unknown; values?: Record<string, { value: unknown }> }
          | undefined;
        for (const value of [
          variable?.value,
          ...Object.values(variable?.values ?? {}).map((v) => v.value),
        ])
          if (value && typeof value === "object" && "alias" in value)
            add(String(value.alias));
      }
      const family = String(
        designOf(o).typography?.family ??
          (o.data.importStyle as Record<string, unknown> | undefined)?.[
            "font-family"
          ] ??
          "",
      );
      for (const font of all.filter((v) => v.kind === "font")) {
        const descriptor = font.data.font as { family?: string } | undefined;
        if (descriptor?.family && family.includes(descriptor.family))
          ids.add(font.id);
      }
    }
  }
  for (const theme of all.filter((o) => o.kind === "theme")) ids.add(theme.id);
  return {
    objects: all.filter((o) => ids.has(o.id)),
    dependencyIds: [...ids].filter((id) => !initial.has(id)),
  };
}
async function getAsset(ref: string, context: TransferContext) {
  const blob = await readAsset(ref, context.session.auth.token);
  if (blob.size > TRANSFER_LIMIT)
    throw new Error("첨부 크기 제한을 초과했습니다.");
  return blob;
}
export async function uploadAsset(
  file: Blob,
  filename: string,
  context: TransferContext,
) {
  if (context.session.personal)
    return (await putPersonalAsset(file, context.session.canvasId, filename))
      .url;
  const form = new FormData();
  form.append("file", file, filename);
  const response = await fetch(
    apiUrl(`/projects/${context.projectId}/assets`, context.session.auth.token),
    {
      method: "POST",
      headers: { Authorization: `Bearer ${context.session.auth.token}` },
      body: form,
    },
  );
  const value = await response.json();
  if (!response.ok) throw new Error(value.message ?? "첨부 업로드 실패");
  return value.asset.url as string;
}
export async function portableBundle(
  objects: CanvasObject[],
  context: TransferContext,
): Promise<Uint8Array> {
  const captured = context.session.snapshot();
  const selectedIds = objects.map((o) => o.id);
  const closure = dependencyClosure(captured.objects ?? objects, objects);
  objects = jsonClone(closure.objects);
  assertIdeObjectSet(objects, { allowOversizedText: true });
  // Freeze source/history before any asset I/O. An edit during export must not
  // label older file bytes with a newer revision or merge history.
  const complete =
    objects.length === context.session.objects.size &&
    objects.every((object) => context.session.objects.has(object.id));
  let originalState: Uint8Array;
  if (complete) originalState = Y.encodeStateAsUpdate(context.session.doc);
  else {
    const scoped = new Y.Doc();
    scoped.transact(() =>
      objects.forEach((object) => insertObject(scoped, object)),
    );
    originalState = Y.encodeStateAsUpdate(scoped);
    scoped.destroy();
  }
  const files: Record<string, Uint8Array> = {},
    refs: Record<string, string> = {},
    assets: { path: string; mime: string; hash: string }[] = [];
  let total = 0;
  for (const ref of assetReferences(objects)) {
    const blob = await getAsset(ref, context).catch((error) => {
        throw Error(
          `첨부를 찾거나 읽지 못했습니다: ${ref}. 원본 첨부를 복원하고 다시 내보내세요. ${error instanceof Error ? error.message : ""}`,
        );
      }),
      bytes = new Uint8Array(await blob.arrayBuffer());
    total += bytes.length;
    if (total > TRANSFER_LIMIT)
      throw new Error("Bundle 크기는 64MiB로 제한됩니다.");
    const hash = await sha(bytes),
      path = `assets/${hash}`;
    files[path] = bytes;
    refs[ref] = `bundle:${path}`;
    assets.push({ path, mime: blob.type, hash });
  }
  const json = {
    format: "workanything.bundle",
    schemaVersion: 1,
    title: context.title,
    sourceCanvas: context.session.canvasId,
    revision: captured.revision,
    pendingChanges: captured.pending ?? 0,
    sourceStateSha256: await sha(originalState),
    objects: mapDocumentAssets(objects, (s) => refs[s] ?? s),
    selectedIds,
    dependencyIds: closure.dependencyIds,
    assetReferences: refs,
    assets,
  };
  files["document.json"] = strToU8(JSON.stringify(json, null, 2));
  // Preserve the original merge history as a separate, integrity-checked artifact.
  files["state.ydoc"] = originalState;
  files["manifest.json"] = strToU8(
    JSON.stringify({
      format: "workanything.bundle",
      version: 1,
      files: await Promise.all(
        Object.entries(files).map(async ([path, bytes]) => ({
          path,
          bytes: bytes.length,
          sha256: await sha(bytes),
        })),
      ),
    }),
  );
  return zipSync(files, { level: 6 });
}
export async function readBundle(
  bytes: Uint8Array,
  context: TransferContext,
): Promise<TransferReport> {
  if (bytes.length > TRANSFER_LIMIT)
    throw new Error("Bundle 크기는 64MiB로 제한됩니다.");
  let expanded = 0;
  const files = unzipSync(bytes, {
    filter: (file) => {
      expanded += file.originalSize;
      if (
        expanded > TRANSFER_LIMIT ||
        file.name.startsWith("/") ||
        file.name.split("/").includes("..")
      )
        throw new Error("Bundle의 크기 또는 파일 경로가 유효하지 않습니다.");
      return true;
    },
  });
  const manifest = JSON.parse(
    strFromU8(files["manifest.json"] ?? new Uint8Array()),
  );
  if (
    manifest.format !== "workanything.bundle" ||
    manifest.version !== 1 ||
    !Array.isArray(manifest.files)
  )
    throw new Error("지원하지 않는 Bundle 버전입니다.");
  for (const file of manifest.files)
    if (!files[file.path] || (await sha(files[file.path])) !== file.sha256)
      throw new Error(`Bundle 무결성 오류: ${file.path}`);
  const doc = JSON.parse(strFromU8(files["document.json"]));
  if (doc.schemaVersion !== 1)
    throw new Error(
      "지원하지 않는 문서 스키마입니다. 원본 Bundle을 보존하세요.",
    );
  const objects = validateImport(doc.objects),
    urls = new Map<string, string>();
  for (const asset of doc.assets ?? []) {
    if (!files[asset.path] || (await sha(files[asset.path])) !== asset.hash)
      throw new Error(`누락·손상된 첨부: ${asset.path}`);
    urls.set(
      `bundle:${asset.path}`,
      await uploadAsset(
        new Blob([files[asset.path] as Uint8Array<ArrayBuffer>], {
          type: asset.mime,
        }),
        asset.path.split("/").pop(),
        context,
      ),
    );
  }
  for (const object of objects)
    if (object.kind === "ui-screen")
      for (const ref of uiDesignRuleAssetReferences(object.data))
        if (ref.startsWith("bundle:") && !urls.has(ref))
          throw Error(
            `규칙 첨부 bytes가 Bundle에 없습니다: ${ref}. 원본 첨부를 복원해 다시 내보내세요.`,
          );
  for (const object of objects) {
    const design = readUiDesign(object);
    if (design)
      for (const reference of uiDesignAssetReferences(design))
        if (reference.startsWith("bundle:") && !urls.has(reference))
          throw Error(
            `시안 첨부 bytes가 Bundle에 없습니다: ${reference}. 원본 첨부를 복원하세요.`,
          );
  }
  return {
    objects: mapDocumentAssets(objects, (s) => urls.get(s) ?? s),
    source: doc.title,
    warnings: [
      "가져오기는 새 ID의 독립 사본을 추가합니다. 원본 CRDT 이력은 Bundle의 state.ydoc에 보존되며 이 캔버스의 과거 이력과 합치지 않습니다.",
      ...(doc.pendingChanges
        ? [
            "내보내기 당시 서버 확인을 기다리던 변경을 포함한 기기 snapshot입니다. 원본 bytes는 sourceStateSha256과 manifest로 식별합니다.",
          ]
        : []),
      ...(doc.dependencyIds?.length
        ? [
            `프로젝트 파일·보기·lock 및 컴포넌트·변수·테마·폰트 참조를 보존하기 위해 의존성 ${doc.dependencyIds.length}개를 함께 추가합니다.`,
          ]
        : []),
      ...(objects.some((object) => object.data.ideResult)
        ? [
            "고정 실행 결과는 원본 snapshot 참조를 유지합니다. 가져온 프로젝트의 새 실행과 같다고 표시하지 않으며, 당시 전체 소스 snapshot이 없는 결과는 이미지와 참조만 보존됩니다.",
          ]
        : []),
    ],
  };
}
function basic(
  kind: string,
  title: string,
  x: number,
  y: number,
  width: number,
  height: number,
  index: number,
): CanvasObject {
  return {
    id: crypto.randomUUID(),
    kind,
    title,
    x,
    y,
    width: Math.max(1, width),
    height: Math.max(1, height),
    z: index,
    color: "transparent",
    text: "",
    data: {},
    contentVersion: 1,
  };
}
const importCss = [
  "background-color",
  "background-image",
  "background-size",
  "background-position",
  "background-repeat",
  "color",
  "font-family",
  "font-size",
  "font-weight",
  "line-height",
  "text-align",
  "border-radius",
  "border-color",
  "border-width",
  "border-style",
  "box-shadow",
  "opacity",
  "mix-blend-mode",
  "filter",
  "overflow",
  "padding",
  "object-fit",
  "object-position",
];
const allowedCss = new Set([
  ...importCss,
  "display",
  "flex-direction",
  "gap",
  "justify-content",
  "align-items",
  "width",
  "height",
  "position",
  "left",
  "top",
  "box-sizing",
  "white-space",
  "transform",
  "clip-path",
  "outline",
  "outline-offset",
  "background-blend-mode",
  "z-index",
]);
function styleEntries(style: Record<string, unknown>): [string, string][] {
  return Object.entries(style)
    .map(
      ([k, v]) =>
        [k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`), String(v)] as [
          string,
          string,
        ],
    )
    .filter(
      ([k, v]) =>
        allowedCss.has(k) &&
        !/[<>{}]/.test(v) &&
        !/javascript:|expression\(/i.test(v) &&
        (typeof CSS !== "undefined" ? CSS.supports(k, v) : !v.includes(";")),
    );
}
function inlineStyle(style: Record<string, unknown>) {
  return styleEntries(style)
    .map(([k, v]) => `${k}:${v}`)
    .join(";");
}
export async function importHtml(
  html: string,
  source: string,
  selector = "body",
  assets: File[] = [],
): Promise<TransferReport> {
  if (encoder.encode(html).length > 5 * 1024 * 1024)
    throw new Error("HTML은 최대 5MiB입니다.");
  let parsed = new DOMParser().parseFromString(html, "text/html");
  const warnings: string[] = [];
  const dropped = parsed.querySelectorAll(
    "script,iframe,object,embed,base,meta,form input[type=password]",
  );
  if (dropped.length)
    warnings.push(
      `${dropped.length}개 실행·세션 요소를 제외했습니다. JavaScript 동작은 가져오지 않습니다.`,
    );
  dropped.forEach((e) => e.remove());
  for (const element of parsed.querySelectorAll("*"))
    for (const attr of [...element.attributes])
      if (
        attr.name.startsWith("on") ||
        ["srcdoc", "action", "formaction"].includes(attr.name)
      )
        element.removeAttribute(attr.name);
  const prepared = await prepareHtmlSource(
    parsed.documentElement.outerHTML,
    source,
    assets,
  );
  parsed = new DOMParser().parseFromString(prepared.html, "text/html");
  warnings.push(...prepared.warnings);
  const iframe = document.createElement("iframe");
  iframe.setAttribute("sandbox", "allow-same-origin");
  iframe.title = "HTML 정적 가져오기 측정";
  iframe.style.cssText =
    "position:fixed;left:-20000px;top:0;width:1280px;height:900px;border:0;pointer-events:none";
  const csp = parsed.createElement("meta");
  csp.httpEquiv = "Content-Security-Policy";
  csp.content =
    "default-src 'none'; style-src 'unsafe-inline' http: https: data:; img-src http: https: data: blob:; font-src http: https: data:; script-src 'none'; form-action 'none'";
  parsed.head.prepend(csp);
  const loaded = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("HTML 측정 시간이 초과되었습니다.")),
      10000,
    );
    iframe.onload = () => {
      clearTimeout(timer);
      resolve();
    };
  });
  iframe.srcdoc = parsed.documentElement.outerHTML;
  document.body.append(iframe);
  try {
    await loaded;
    const doc = iframe.contentDocument!,
      win = iframe.contentWindow!;
    await Promise.race([
      doc.fonts.ready,
      new Promise((r) => setTimeout(r, 2000)),
    ]);
    let root: Element | null;
    try {
      root = doc.querySelector(selector);
    } catch {
      throw new Error("CSS 선택자가 유효하지 않습니다.");
    }
    if (!root) throw new Error("선택자에 해당하는 요소가 없습니다.");
    const origin = root.getBoundingClientRect(),
      objects: CanvasObject[] = [],
      nodeIds = new Map<Element, string>();
    for (const node of [root, ...root.querySelectorAll("*")]) {
      if (
        ["STYLE", "LINK", "SCRIPT", "META", "HEAD"].includes(node.tagName) ||
        node.closest("defs")
      )
        continue;
      if (objects.length >= 1000) {
        warnings.push("한 번에 최대 1000개 HTML 요소를 변환합니다.");
        break;
      }
      const rect = node.getBoundingClientRect(),
        css = win.getComputedStyle(node);
      const svgElement = node.namespaceURI === "http://www.w3.org/2000/svg";
      const svgMatrix = svgElement
        ? (node as SVGGraphicsElement).getScreenCTM?.()
        : null;
      const scaleX = svgMatrix ? Math.hypot(svgMatrix.a, svgMatrix.b) : 1,
        scaleY = svgMatrix ? Math.hypot(svgMatrix.c, svgMatrix.d) : 1;
      const strokeWidth =
        svgElement && css.stroke !== "none"
          ? (Number.parseFloat(css.strokeWidth) || 0) *
            (css.getPropertyValue("vector-effect") === "non-scaling-stroke"
              ? 1
              : Math.sqrt((scaleX * scaleX + scaleY * scaleY) / 2))
          : 0;
      const strokePadding = Math.max(0, strokeWidth / 2);
      if (
        rect.width + strokePadding * 2 < 1 ||
        rect.height + strokePadding * 2 < 1 ||
        css.display === "none" ||
        css.visibility === "hidden"
      )
        continue;
      const direct = [...node.childNodes]
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.textContent)
        .join("")
        .trim();
      const image = node.tagName === "IMG";
      const o = basic(
        image ? "image" : direct ? "text" : "section",
        node.getAttribute("aria-label") ||
          node.id ||
          node.tagName.toLowerCase(),
        rect.x - origin.x + 80 - strokePadding,
        rect.y - origin.y + 80 - strokePadding,
        rect.width + strokePadding * 2,
        rect.height + strokePadding * 2,
        objects.length,
      );
      o.text = direct;
      o.color = css.backgroundColor;
      o.parentId = node.parentElement
        ? nodeIds.get(node.parentElement)
        : undefined;
      o.data = {
        design: {},
        importStyle: Object.fromEntries(
          importCss.map((k) => [k, css.getPropertyValue(k)]),
        ),
        importSource: {
          format: "html-static",
          source: importProvenance(source),
          tag: node.tagName,
          selector,
        },
      };
      if (image) o.data.url = (node as HTMLImageElement).src;
      const subpaths: CanvasObject[] = [];
      if (svgElement) {
        const tag = node.tagName.toLowerCase(),
          n = (key: string) => Number(node.getAttribute(key) ?? 0);
        let d = node.getAttribute("d") ?? "";
        if (tag === "rect")
          d = `M${n("x")} ${n("y")}h${n("width")}v${n("height")}h${-n("width")}Z`;
        if (tag === "line") d = `M${n("x1")} ${n("y1")}L${n("x2")} ${n("y2")}`;
        if (tag === "circle" || tag === "ellipse") {
          const rx = n(tag === "circle" ? "r" : "rx"),
            ry = n(tag === "circle" ? "r" : "ry"),
            cx = n("cx"),
            cy = n("cy");
          d = `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${rx * 2} 0a${rx} ${ry} 0 1 0 ${-rx * 2} 0Z`;
        }
        if (tag === "polygon" || tag === "polyline")
          d = `M${node.getAttribute("points") ?? ""}${tag === "polygon" ? "Z" : ""}`;
        if (d) {
          const matrix = svgMatrix;
          if (matrix) {
            try {
              const converted = editableSvgPaths(d, [
                matrix.a,
                matrix.b,
                matrix.c,
                matrix.d,
                matrix.e - rect.x + strokePadding,
                matrix.f - rect.y + strokePadding,
              ]);
              warnings.push(
                ...converted.warnings.map(
                  (message) => `${o.title}: ${message}`,
                ),
              );
              const stroke = {
                color: css.stroke,
                width: strokeWidth,
                align: "center",
              };
              if (strokeWidth && Math.abs(scaleX - scaleY) > 0.001)
                warnings.push(
                  `${o.title}: 비균일 SVG transform의 stroke 폭은 균일 폭으로 근사했습니다. 원본과 비교하세요.`,
                );
              if (converted.paths.length === 1) {
                o.kind = "path";
                o.color = css.fill;
                o.data.design = { path: converted.paths[0], stroke };
              } else if (converted.paths.length > 1) {
                o.kind = "section";
                o.color = "transparent";
                for (const [index, path] of converted.paths.entries())
                  subpaths.push({
                    ...basic(
                      "path",
                      `${o.title} · 경로 ${index + 1}`,
                      o.x,
                      o.y,
                      o.width,
                      o.height,
                      objects.length + index + 1,
                    ),
                    parentId: o.id,
                    color: css.fill,
                    data: {
                      design: { path, stroke },
                      importSource: {
                        format: "svg-subpath",
                        source: importProvenance(source),
                        subpath: index + 1,
                      },
                    },
                  });
              }
            } catch (error) {
              warnings.push(
                `${o.title}: ${error instanceof Error ? error.message : "SVG 경로 변환 실패"}`,
              );
            }
          }
        }
        if (css.fill.startsWith("url("))
          warnings.push(
            `${o.title}: SVG paint 서버 참조는 별도 그라디언트로 보완해야 합니다.`,
          );
      }
      if (css.backgroundImage !== "none")
        warnings.push(
          `${o.title}: CSS 배경 이미지·그라디언트는 정적 스타일로 보존합니다.`,
        );
      if (css.transform !== "none")
        warnings.push(
          `${o.title}: CSS transform은 측정된 bounds로 변환했습니다.`,
        );
      nodeIds.set(node, o.id);
      objects.push(o);
      objects.push(...subpaths);
    }
    warnings.push(
      "정적 HTML 레이어입니다. JavaScript 이벤트·브라우저 로그인·원본 반응형 규칙은 포함하지 않습니다.",
    );
    objects.push(...prepared.fonts);
    return {
      objects,
      source: importProvenance(source),
      resources: prepared.resources,
      warnings: [...new Set(warnings)],
    };
  } finally {
    iframe.remove();
  }
}
export function importFigma(value: unknown): TransferReport {
  const source = value as Record<string, unknown>,
    objects: CanvasObject[] = [],
    warnings = new Set<string>();
  const walk = (node: Record<string, unknown>, parentId?: string) => {
    const type = String(node.type),
      box = node.absoluteBoundingBox as
        { x: number; y: number; width: number; height: number } | undefined;
    let parent = parentId;
    if (box && box.width > 0 && box.height > 0) {
      const kind =
        type === "TEXT"
          ? "text"
          : ["FRAME", "GROUP", "COMPONENT", "INSTANCE", "SECTION"].includes(
                type,
              )
            ? "section"
            : "shape";
      const o = basic(
        kind,
        String(node.name ?? type),
        box.x,
        box.y,
        box.width,
        box.height,
        objects.length,
      );
      o.parentId = parentId;
      o.text = String(node.characters ?? "");
      o.data.importSource = { format: "figma-api-json", nodeId: node.id, type };
      if (type === "ELLIPSE") o.data.shape = "ellipse";
      const fill = (
        node.fills as
          | {
              type: string;
              color?: { r: number; g: number; b: number; a?: number };
              opacity?: number;
            }[]
          | undefined
      )?.find((f) => f.type === "SOLID" && f.color);
      if (fill?.color) {
        const c = fill.color;
        o.color = `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${fill.opacity ?? c.a ?? 1})`;
      }
      const style = node.style as Record<string, unknown> | undefined;
      if (style)
        o.data.importStyle = {
          "font-family": style.fontFamily,
          "font-size": `${style.fontSize ?? 14}px`,
          "font-weight": style.fontWeight ?? 400,
          "line-height": `${style.lineHeightPx ?? 20}px`,
        };
      const importedStyle = (o.data.importStyle ??= {}) as Record<
        string,
        unknown
      >;
      if (typeof node.opacity === "number")
        importedStyle.opacity = node.opacity;
      if (typeof node.cornerRadius === "number")
        importedStyle["border-radius"] = `${node.cornerRadius}px`;
      for (const [key, explanation] of Object.entries({
        effects: "그림자·blur 효과",
        strokes: "stroke·정렬",
        vectorPaths: "벡터 경로",
        fillGeometry: "복합 fill geometry",
        strokeGeometry: "stroke geometry",
        boundVariables: "변수 binding",
        componentProperties: "컴포넌트 속성",
        componentPropertyReferences: "컴포넌트 속성 참조",
        interactions: "prototype 상호작용",
        characterStyleOverrides: "문자별 스타일",
        styleOverrideTable: "문자 스타일 표",
        rectangleCornerRadii: "모서리별 반경",
      })) {
        const value = node[key];
        if (
          value &&
          (Array.isArray(value)
            ? value.length
            : typeof value === "object"
              ? Object.keys(value).length
              : true)
        )
          warnings.add(
            `${o.title}: ${explanation}는 자동 변환하지 않았습니다. 원본과 비교해 수동 보완하세요.`,
          );
      }
      if (node.layoutMode && node.layoutMode !== "NONE")
        warnings.add(
          `${o.title}: 원본 auto layout을 현재 bounds의 고정 배치로 변환했습니다. Hug/Fill·constraints는 수동 보완하세요.`,
        );
      if (node.rotation)
        warnings.add(
          `${o.title}: 회전은 측정된 bounds만 유지합니다. 경로 회전은 수동 확인하세요.`,
        );
      if (node.clipsContent) importedStyle.overflow = "hidden";
      if (
        node.blendMode &&
        !["NORMAL", "PASS_THROUGH"].includes(String(node.blendMode))
      )
        warnings.add(
          `${o.title}: 원본 blend mode ${String(node.blendMode)}는 자동 변환하지 않았습니다.`,
        );
      if (
        !["FRAME", "GROUP", "TEXT", "RECTANGLE", "ELLIPSE", "SECTION"].includes(
          type,
        )
      )
        warnings.add(
          `${type}: 일반 편집 레이어로 변환했습니다. 원본 컴포넌트 연결·고급 효과는 수동 확인이 필요합니다.`,
        );
      if (
        (node.fills as { type: string }[] | undefined)?.some(
          (f) => f.type !== "SOLID",
        )
      )
        warnings.add(
          "이미지·그라디언트 fill은 별도 자산과 수동 보완이 필요합니다.",
        );
      objects.push(o);
      parent = o.id;
    }
    for (const child of (node.children as
      Record<string, unknown>[] | undefined) ?? [])
      walk(child, parent);
  };
  if (source.document) walk(source.document as Record<string, unknown>);
  else if (source.nodes)
    for (const node of Object.values(
      source.nodes as Record<string, { document: Record<string, unknown> }>,
    ))
      walk(node.document);
  else walk(source);
  validateImport(objects);
  if (!objects.length)
    throw new Error(
      "Figma REST 파일·선택 레이어 JSON에서 변환할 노드를 찾지 못했습니다. .fig 바이너리는 지원하지 않습니다.",
    );
  warnings.add(
    "Figma REST 파일·선택 레이어 JSON의 bounds·계층·텍스트·첫 solid fill·폰트 이름을 정적 레이어로 변환합니다. .fig 바이너리·원본 실행·컴포넌트 연결을 재현하지 않습니다.",
  );
  if (objects.some((object) => Boolean(object.text)))
    warnings.add(
      "Figma 폰트 파일은 JSON에 포함되지 않습니다. 동일한 폰트를 별도로 첨부하거나 대체 폰트를 확인하세요.",
    );
  return { objects, source: "Figma REST JSON", warnings: [...warnings] };
}
export async function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("파일을 읽지 못했습니다."));
    reader.readAsDataURL(blob);
  });
}

export async function exportHtml(
  objects: CanvasObject[],
  context: TransferContext,
  tailwind = false,
): Promise<{
  html: string;
  warnings: string[];
  box: ReturnType<typeof bounds>;
}> {
  return renderHtml(
    objects,
    {
      title: context.title,
      objects: (context.session.snapshot().objects ?? objects).map((object) =>
        object.kind === "ui-design"
          ? { ...object, width: designView(context.session, object).width }
          : object,
      ),
      loadAsset: (ref) => getAsset(ref, context),
    },
    tailwind,
  );
}
export type HtmlSource = {
  title: string;
  objects: CanvasObject[];
  loadAsset: (ref: string) => Promise<Blob>;
  signal?: AbortSignal;
};
export async function renderHtml(
  objects: CanvasObject[],
  context: HtmlSource,
  tailwind = false,
): Promise<{
  html: string;
  warnings: string[];
  box: ReturnType<typeof bounds>;
}> {
  let all = context.objects;
  const scripts = new Set(
    dependencyClosure(all, objects)
      .objects.filter((object) => object.kind === "script")
      .map((object) => object.id),
  );
  const scriptWarnings: string[] = [];
  if (scripts.size) {
    const { materializeScripts } = await import("./scriptEngine");
    const result = await materializeScripts(all, scripts, context.signal);
    all = result.objects;
    scriptWarnings.push(...result.warnings);
  }
  let resolved = resolveExportObjects(all, objects);
  const walk = (nodes: CanvasObject[], visit: (node: CanvasObject) => void) => {
    for (const node of nodes) {
      visit(node);
      walk(resolvedConnectorChildren(node), visit);
    }
  };
  let hasRasterPaint = false;
  walk(resolved, (node) => {
    if (scriptWarnings.length < 100)
      scriptWarnings.push(
        ...designProblems(node).map(
          (problem) =>
            `${node.title}: ${problem} 원문은 보존하고 기본 모양으로 출력합니다.`,
        ),
      );
    if (
      Object.values(designOf(node).fills ?? {}).some((paint) =>
        ["angular", "mesh", "shader"].includes(paint.type),
      )
    )
      hasRasterPaint = true;
  });
  if (hasRasterPaint) {
    const { materializePaints } = await import("./materials");
    const result = await materializePaints(resolved, {
      sourceObjects: all,
      time: 0,
      pointer: [0.5, 0.5],
      signal: context.signal,
      loadAsset: context.loadAsset,
    });
    resolved = result.objects;
    scriptWarnings.push(...result.warnings);
    scriptWarnings.push(
      "Angular·Mesh·Shader 채우기는 시간 0·중심 포인터의 유한 PNG를 포함합니다. HTML에서 애니메이션이나 Shader 원문을 실행하지 않습니다.",
    );
  }
  const effectNodes: CanvasObject[] = [];
  walk(resolved, (node) => {
    if (Object.keys(designOf(node).shaderEffects ?? {}).length)
      effectNodes.push(node);
  });
  const effectFrames = new Map<
    string,
    { url: string; observedAt: string; state: string }
  >();
  if (effectNodes.length) {
    const { effectSnapshotState } = await import("./effectSnapshot");
    for (const node of effectNodes) {
      const state = await effectSnapshotState(node, all);
      const snapshot = node.data.effectSnapshot as
        { url?: string; observedAt?: string } | undefined;
      if (state !== "missing" && snapshot?.url) {
        effectFrames.set(node.id, {
          url: snapshot.url,
          observedAt: snapshot.observedAt ?? "",
          state,
        });
        scriptWarnings.push(
          `${node.title}: 명시적으로 저장한 효과 화면(${snapshot.observedAt ?? "시각 없음"})을 사용합니다.${state === "stale" ? " 원문·입력·콘텐츠가 바뀐 이전 캡처입니다." : ""} 경계 밖 그림자는 포함하지 않습니다.`,
        );
      } else
        scriptWarnings.push(
          `${node.title}: 효과 캡처가 없어 원본 레이어만 내보냅니다. 앱에서 현재 효과 프레임을 저장하세요.`,
        );
    }
  }
  const dependencies = dependencyClosure(all, objects).objects;
  const warnings: string[] = scriptWarnings,
    assets = new Map<string, string>(),
    blobs = new Map<string, Blob>();
  for (const ref of assetReferences(dependencies)) {
    const blob = await context.loadAsset(ref);
    blobs.set(ref, blob);
    assets.set(ref, await dataUrl(blob));
  }
  const designSnapshots = new Map<
    string,
    import("./uiDesignSnapshot").UiDesignSnapshot
  >();
  const designNodes: CanvasObject[] = [];
  resolved = jsonClone(resolved);
  walk(resolved, (node) => {
    if (node.kind === "image") node.height = fitImageObject(node).height;
    if (node.kind === "ui-design") designNodes.push(node);
  });
  if (designNodes.length) {
    const { snapshotUiDesign } = await import("./uiDesignSnapshot");
    // Bound concurrent frame/DOM work; each snapshot uses the same frozen source.
    for (const node of designNodes) {
      const snapshot = await snapshotUiDesign(
        node,
        all,
        assets,
        context.signal,
      );
      designSnapshots.set(node.id, snapshot);
      node.width = snapshot.width;
      node.height = snapshot.height;
    }
    warnings.push(
      "UI 시안은 현재 기기 보기 폭의 초기 상태를 정적으로 출력합니다. 개인 모의 입력과 외부 이미지·서비스 실행은 포함하지 않습니다.",
    );
  }
  const b = resolved.length
    ? bounds(resolved)
    : { x: 0, y: 0, width: 640, height: 360 };
  const pdfPreviews = new Map<string, { image: string; pages: number }>();
  let pdfAttempts = 0;
  for (const object of dependencies.filter((object) => object.kind === "pdf")) {
    const ref = String(object.data.url ?? ""),
      blob = blobs.get(ref);
    if (!blob || pdfPreviews.has(ref)) continue;
    if (pdfAttempts++ >= 8) {
      warnings.push(
        "PDF 정적 미리보기는 한 번에 최대 8개 파일의 첫 페이지만 포함합니다. 원본 첨부를 내려받아 전체 내용을 확인하세요.",
      );
      continue;
    }
    const pdf = await import("pdfjs-dist"),
      worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
    pdf.GlobalWorkerOptions.workerSrc = worker.default;
    const base = `/pdfjs/${pdf.version}/`,
      task = pdf.getDocument({
        data: new Uint8Array(await blob.arrayBuffer()),
        cMapUrl: `${base}cmaps/`,
        standardFontDataUrl: `${base}standard_fonts/`,
        wasmUrl: `${base}wasm/`,
        iccUrl: `${base}iccs/`,
        useWorkerFetch: false,
        enableXfa: false,
        maxImageSize: 8 * 1024 * 1024,
        stopAtErrors: true,
      });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const abort = () => void task.destroy();
    context.signal?.addEventListener("abort", abort, { once: true });
    try {
      const preview = await Promise.race([
        (async () => {
          const doc = await task.promise,
            page = await doc.getPage(1),
            original = page.getViewport({ scale: 1 }),
            viewport = page.getViewport({
              scale: Math.min(1, 1024 / original.width, 1024 / original.height),
            }),
            canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.ceil(viewport.width));
          canvas.height = Math.max(1, Math.ceil(viewport.height));
          await page.render({ canvas, viewport }).promise;
          return { image: canvas.toDataURL("image/png"), pages: doc.numPages };
        })(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("PDF 정적 표시 제한 시간 초과")),
            5000,
          );
        }),
      ]);
      pdfPreviews.set(ref, preview);
    } catch {
      if (context.signal?.aborted)
        throw new Error("표시 작업이 취소되었습니다.");
      warnings.push(
        `${object.title}: PDF 첫 페이지를 정적으로 표시하지 못했습니다. 문서와 첨부 다운로드에서 원본을 확인하세요.`,
      );
    } finally {
      if (timer) clearTimeout(timer);
      context.signal?.removeEventListener("abort", abort);
      await task.destroy().catch(() => {});
    }
  }
  const classes = new Map<string, string>();
  const diagrams = new Map<string, string>();
  if (objects.some((o) => o.kind === "mermaid")) {
    const { default: mermaid } = await import("mermaid");
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      suppressErrorRendering: true,
    });
    for (const o of objects.filter((o) => o.kind === "mermaid")) {
      try {
        diagrams.set(
          o.id,
          (await mermaid.render(`export-${crypto.randomUUID()}`, o.text)).svg,
        );
      } catch {
        warnings.push(`${o.title}: Mermaid 구문 오류로 원문을 내보냈습니다.`);
      }
    }
  }
  const render = (o: CanvasObject, parentX = b.x, parentY = b.y): string => {
    const effectFrame = effectFrames.get(o.id),
      frozenEffect = effectFrame ? assets.get(effectFrame.url) : undefined;
    const css: Record<string, unknown> = {
      ...designCss(o),
      ...(o.kind === "shape" && o.data.shape === "ellipse"
        ? { borderRadius: "50%" }
        : {}),
      zIndex: o.z,
      position: "absolute",
      left: `${o.x - parentX}px`,
      top: `${o.y - parentY}px`,
      width: `${o.width}px`,
      height: `${o.height}px`,
      "box-sizing": "border-box",
      "white-space": "pre-wrap",
      "overflow-wrap": "anywhere",
    };
    const legacyOpacity = Number(o.data.opacity ?? 1),
      rotation = Number(o.data.rotation ?? 0);
    if (Number.isFinite(legacyOpacity))
      css.opacity =
        Math.max(0, Math.min(1, legacyOpacity)) * Number(css.opacity ?? 1);
    if (Number.isFinite(rotation) && rotation)
      css.transform = `${css.transform ?? ""} rotate(${rotation}deg)`.trim();
    if (frozenEffect) {
      for (const key of Object.keys(css))
        if (
          ![
            "position",
            "left",
            "top",
            "width",
            "height",
            "zIndex",
            "box-sizing",
            "transform",
          ].includes(key)
        )
          delete css[key];
      css.overflow = "hidden";
      if (Number.isFinite(legacyOpacity))
        css.opacity = Math.max(0, Math.min(1, legacyOpacity));
    } else if (effectFrame)
      warnings.push(
        `${o.title}: 효과 캡처 첨부를 찾지 못해 원본 레이어를 표시합니다.`,
      );
    const isPath =
      !frozenEffect && (o.kind === "path" || Boolean(designOf(o).path));
    if (
      [
        "table",
        "board",
        "decision",
        "vote",
        "request",
        "openapi",
        "json",
        "jsonschema",
        "pdf",
        "audio",
        "video",
      ].includes(o.kind)
    ) {
      css.overflow = "auto";
      css.padding = "12px";
    }
    for (const [property, value] of Object.entries(css))
      if (typeof value === "string") {
        let embedded = value;
        for (const [ref, url] of assets)
          embedded = embedded.replaceAll(ref, url);
        css[property] = embedded;
      }
    if (isPath)
      for (const property of [
        "backgroundImage",
        "backgroundColor",
        "outline",
        "outlineOffset",
        "boxShadow",
        "filter",
      ])
        delete css[property];
    if (!frozenEffect && o.kind === "connector") {
      delete css.backgroundImage;
      css.backgroundColor = "transparent";
      css.overflow = "visible";
      css.padding = 0;
    }
    let attr = `style="${esc(inlineStyle(css))}"`;
    if (tailwind) {
      const names = styleEntries(css).map(([k, v]) => {
        const name = `[${k}:${v.replace(/ /g, "_")}]`;
        classes.set(name, `${k}:${v}`);
        return name;
      });
      attr = `class="${esc(names.join(" "))}"`;
    }
    // Concurrent edits to the former Script's Y.Text remain recoverable data;
    // a converted frame displays its ordinary children, never that source code.
    let body =
      o.kind === "frame" &&
      (o.data.scriptArchive as { namespace?: string } | undefined)
        ?.namespace === "workanything.script-archive.v1"
        ? ""
        : esc(o.text);
    if (frozenEffect)
      body = `<img alt="${esc(o.title)} · 고정 효과${effectFrame?.state === "stale" ? " · 이전 캡처" : ""}" title="${esc(effectFrame?.observedAt)}" src="${esc(frozenEffect)}" style="width:100%;height:100%;object-fit:fill">`;
    else if (o.kind === "ui-design") {
      const snapshot = designSnapshots.get(o.id);
      body = snapshot
        ? `<style>${snapshot.fonts.replaceAll("<", "\\3c ")}</style>${snapshot.html}`
        : "<p>시안 출력 실패 · 원문을 확인하세요.</p>";
    } else if (o.kind === "connector") {
      const geometry =
        (o.data.__resolvedConnector as
          ReturnType<typeof connectorGeometry> | undefined) ??
        connectorGeometry(o, flattenConnectorScene(resolveCanvasObjects(all)));
      const marker = `wa-arrow-${crypto.randomUUID()}`,
        arrows = `${o.data.arrow === "start" || o.data.arrow === "both" ? ` marker-start="url(#${marker})"` : ""}${o.data.arrow === "none" || o.data.arrow === "start" ? "" : ` marker-end="url(#${marker})"`}`;
      body = `<svg role="img" aria-label="${esc(o.title)}" xmlns="http://www.w3.org/2000/svg" viewBox="${o.x} ${o.y} ${o.width} ${o.height}" style="width:100%;height:100%;overflow:visible"><defs><marker id="${marker}" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto-start-reverse"><path d="M0 0L8 4L0 8Z" fill="${esc(o.color)}"/></marker></defs><path d="${esc(geometry.d)}" fill="none" stroke="${esc(o.color)}" stroke-width="2"${arrows}/><text x="${geometry.label.x}" y="${geometry.label.y}" text-anchor="middle" font-size="13" font-family="sans-serif" fill="${esc(o.color)}">${o.text
        .split(/\r?\n/)
        .slice(0, 6)
        .map(
          (line, index) =>
            `<tspan x="${geometry.label.x}" dy="${index ? 16 : 0}">${esc(line)}</tspan>`,
        )
        .join("")}</text></svg>`;
    } else if (o.kind === "image") {
      const url = String(o.data.url ?? "");
      const embedded =
        assets.get(url) ??
        (/^data:image\/(?:png|jpeg|webp|gif|svg\+xml)[;,]/i.test(url)
          ? url
          : "");
      const crop = imageView(o);
      body = embedded
        ? crop
          ? `<svg role="img" aria-label="${esc(o.data.alt ?? o.title)}" xmlns="http://www.w3.org/2000/svg" viewBox="${esc(imageViewBox(crop))}" preserveAspectRatio="xMidYMid meet" style="width:100%;height:100%;overflow:hidden"><image href="${esc(embedded)}" width="${crop.sourceWidth}" height="${crop.sourceHeight}"/></svg>`
          : `<img alt="${esc(o.data.alt ?? o.title)}" src="${esc(embedded)}" style="width:100%;height:100%;object-fit:contain">`
        : `<p>${esc(o.title)}</p><p>외부 이미지는 고정 버전에 포함되지 않았습니다.</p>`;
      if (!embedded)
        warnings.push(
          `${o.title}: 외부 이미지는 자동으로 불러오지 않습니다. 자체 서버에 첨부한 이미지를 사용하세요.`,
        );
    } else if (o.kind === "native-window") {
      const nativeWindow = o.data.nativeWindow as
        { snapshot?: { assetUrl?: unknown; capturedAt?: unknown } } | undefined;
      const snapshot = nativeWindow?.snapshot;
      const embedded =
        typeof snapshot?.assetUrl === "string"
          ? assets.get(snapshot.assetUrl)
          : undefined;
      body = embedded
        ? `<figure style="margin:0;width:100%;height:100%;display:flex;flex-direction:column"><img alt="${esc(o.title)} · 저장한 OS 창 화면" src="${esc(embedded)}" style="width:100%;min-height:0;flex:1;object-fit:contain"><figcaption>${esc(snapshot?.capturedAt ?? "")} · 명시적으로 저장한 화면</figcaption></figure>`
        : "<p>저장한 OS 창 화면이 없습니다. 앱에서 화면을 저장한 뒤 다시 내보내세요.</p>";
      warnings.push(
        `${o.title}: 저장한 화면만 정적으로 표시합니다. OS 창·입력 제어·실행 호스트에는 접근하지 않습니다.`,
      );
    } else if (o.kind === "browser" || o.kind === "preview") {
      const snapshot = o.data.snapshot as
        | {
            kind?: unknown;
            url?: unknown;
            observedAt?: unknown;
            source?: { status?: unknown; revision?: unknown };
          }
        | undefined;
      const embedded =
        snapshot?.kind === "browser" && typeof snapshot.url === "string"
          ? assets.get(snapshot.url)
          : undefined;
      body = embedded
        ? `<figure style="margin:0;width:100%;height:100%;display:flex;flex-direction:column"><img alt="${esc(o.title)} · 저장한 브라우저 화면" src="${esc(embedded)}" style="width:100%;min-height:0;flex:1;object-fit:contain"><figcaption>${esc(snapshot?.observedAt ?? "")} · 캡처 시점 소스: ${esc(snapshot?.source?.status ?? "확인하지 않음")}${snapshot?.source?.revision ? ` · ${esc(snapshot.source.revision)}` : ""} · 현재 소스 상태는 확인하지 않습니다.</figcaption></figure>`
        : "<p>명시적으로 저장한 브라우저 화면이 없습니다. 앱에서 화면을 공유한 뒤 다시 내보내세요.</p>";
      warnings.push(
        `${o.title}: 저장한 화면만 정적으로 표시합니다. 브라우저를 열거나 현재 페이지·세션에 접근하지 않습니다.`,
      );
    } else if (isPath) body = pathSvgMarkup(o, `export-${o.id}`);
    else if (["terminal", "database", "git", "workspace"].includes(o.kind)) {
      body = o.data.snapshot
        ? `<pre>${esc(JSON.stringify(o.data.snapshot, null, 2))}</pre>`
        : "<p>공유한 실행 결과가 없습니다.</p>";
      warnings.push(
        `${o.title}: 명시적으로 공유된 snapshot만 내보냈습니다. 실행 세션은 포함하지 않습니다.`,
      );
    } else if (o.kind.startsWith("plugin:")) {
      body = `<pre>${esc(JSON.stringify(o.data, null, 2))}</pre>`;
      warnings.push(`${o.title}: 확장 원본 데이터를 정적으로 표시합니다.`);
    } else if (o.kind === "mermaid") body = diagrams.get(o.id) ?? esc(o.text);
    else if (o.kind === "table") {
      const table = (o.data.table ?? {}) as TableData,
        columns = orderedData(table.columns),
        rows = orderedData(table.rows);
      body = `<h3>${esc(o.title)}</h3><table><thead><tr>${columns.map((column) => `<th>${esc(column.label)}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${columns.map((column) => `<td>${esc(row.cells?.[column.id])}</td>`).join("")}</tr>`).join("")}</tbody></table>${!rows.length ? "<p>기록된 행이 없습니다.</p>" : ""}`;
    } else if (o.kind === "board") {
      const board = (o.data.board ?? {}) as BoardData,
        columns = orderedData(board.columns),
        cards = orderedData(board.cards);
      body = `<h3>${esc(o.title)}</h3><div class="wa-board">${columns
        .map(
          (column) =>
            `<section><h4>${esc(column.title)} · ${cards.filter((card) => card.columnId === column.id).length}</h4><ul>${cards
              .filter((card) => card.columnId === column.id)
              .map(
                (card) =>
                  `<li>${esc(card.title)}${card.assigneeId ? `<small>담당: ${esc(card.assigneeId)}</small>` : ""}</li>`,
              )
              .join("")}</ul></section>`,
        )
        .join(
          "",
        )}</div>${!columns.length ? "<p>등록된 보드 열이 없습니다.</p>" : ""}`;
    } else if (o.kind === "decision" || o.kind === "vote") {
      const review = (o.data.review ?? {}) as ReviewData,
        options = orderedData(review.options),
        votes = review.votes ?? {};
      body = `<h3>${esc(o.title)}</h3><p>${esc(o.text)}</p><p>상태: ${esc(review.status ?? "proposed")}</p><ul>${options.map((option) => `<li>${esc(option.title)} · ${Object.values(votes).filter((value) => value === option.id).length}표</li>`).join("")}</ul>${review.reviewedRevision ? `<p>검토 기준: ${esc(review.reviewedRevision)}</p>` : ""}`;
    } else if (o.kind === "request") {
      const request = (o.data.request ?? {}) as {
          method?: string;
          urlTemplate?: string;
          snapshots?: Record<string, HttpSnapshot>;
        },
        snapshots = orderedData(request.snapshots);
      body = `<h3>${esc(o.title)}</h3><p>${esc(request.method ?? "GET")} ${esc(request.urlTemplate ?? "")}</p><h4>공유된 응답 ${snapshots.length}개</h4>${snapshots.map((snapshot) => `<section><p>${esc(snapshot.status)} · ${esc(snapshot.observedAt)}${snapshot.truncated ? " · 일부 결과" : ""}</p><pre>${esc(snapshot.body)}</pre></section>`).join("")}`;
      warnings.push(
        `${o.title}: 요청 템플릿과 명시적으로 저장한 응답만 표시합니다. 요청을 실행하지 않습니다.`,
      );
    } else if (o.kind === "openapi") {
      try {
        const parsed = parseOpenApi(o.text);
        body = `<h3>${esc(o.title)}</h3><ul>${parsed.endpoints.map((endpoint) => `<li><code>${esc(endpoint.method)} ${esc(endpoint.path)}</code> ${esc(endpoint.summary)}</li>`).join("")}</ul><pre>${esc(o.text)}</pre>`;
      } catch {
        body = `<h3>${esc(o.title)}</h3><pre>${esc(o.text)}</pre>`;
      }
    } else if (o.kind === "json" || o.kind === "jsonschema")
      body = `<h3>${esc(o.title)}</h3><pre>${esc(o.text)}</pre>`;
    else if (o.kind === "pdf") {
      const preview = pdfPreviews.get(String(o.data.url ?? ""));
      body = preview
        ? `<figure><img alt="${esc(o.title)} · PDF 첫 페이지" src="${preview.image}" style="width:100%;height:80%;object-fit:contain"><figcaption>${esc(o.title)} · 미리보기 1페이지 / 전체 ${preview.pages}페이지</figcaption></figure>`
        : `<h3>${esc(o.title)}</h3><p>PDF 원본은 문서와 첨부 다운로드에서 확인하세요.</p>`;
      warnings.push(
        `${o.title}: PDF는 첫 페이지를 정적으로 표시합니다. 전체 페이지와 주석 원문은 문서와 첨부 다운로드에 포함됩니다.`,
      );
    } else if (o.kind === "audio" || o.kind === "video") {
      const src = assets.get(String(o.data.url ?? ""));
      body = `<h3>${esc(o.title)}</h3>${src ? `<${o.kind} controls preload="metadata" src="${esc(src)}" style="max-width:100%;max-height:75%"></${o.kind}>` : "<p>외부 미디어는 고정 버전에 포함되지 않았습니다.</p>"}`;
      if (!src)
        warnings.push(
          `${o.title}: 외부 미디어는 자동으로 불러오지 않습니다. 자체 서버 첨부 원본을 사용하세요.`,
        );
    }
    const review = o.data.review as
      (Partial<ReviewData> & { imported?: unknown }) | undefined;
    if (review?.namespace === "workanything.review.v1") {
      const comments = Object.values(review.comments ?? {})
        .filter((comment) => comment && typeof comment === "object")
        .sort(
          (a, b) =>
            String(a.createdAt).localeCompare(String(b.createdAt)) ||
            String(a.id).localeCompare(String(b.id)),
        );
      if (comments.length)
        body += `<section class="wa-comments"><h4>검토 의견 ${comments.length}개</h4>${comments.map((comment) => `<article><strong>${esc(comment.authorName)}</strong><p>${esc(comment.text)}</p>${comment.anchor?.page ? `<small>PDF ${esc(comment.anchor.page)}페이지</small>` : comment.anchor?.start !== undefined ? `<small>${formatTime(comment.anchor.start)}${comment.anchor.end !== undefined ? `–${formatTime(comment.anchor.end)}` : ""}</small>` : ""}</article>`).join("")}</section>`;
      if (review.imported)
        body += `<details><summary>가져온 기록 · 작성자 미검증</summary><pre>${esc(JSON.stringify(review.imported, null, 2))}</pre></details>`;
    }
    const children = frozenEffect ? [] : resolvedConnectorChildren(o);
    return `<div data-wa-id="${esc(o.id)}" aria-label="${esc(o.title)}" ${attr}>${body}${children?.map((child) => render(child, o.x, o.y)).join("") ?? ""}</div>`;
  };
  const fontFaces = dependencies
    .filter((o) => o.kind === "font")
    .map((o) => {
      const font = o.data.font as { family?: string; url?: string } | undefined;
      if (!font?.family || !font.url) return "";
      const url = assets.get(font.url);
      if (!url) {
        warnings.push(`${o.title}: 내보낼 폰트 첨부를 찾지 못했습니다.`);
        return "";
      }
      const family = JSON.stringify(font.family).replace(/</g, "\\3c ");
      return `@font-face{font-family:${family};src:url(${JSON.stringify(url).replace(/</g, "\\3c ")});font-display:swap}`;
    })
    .join("\n");
  const body = resolved.length
    ? resolved.map((o) => render(o)).join("\n")
    : "<p>표시할 캔버스 오브젝트가 없습니다.</p>";
  const utility = tailwind
    ? [...classes]
        .map(([k, v]) => `.${CSS.escape(k)}{${v}}`.replaceAll("<", "\\3c "))
        .join("\n")
    : "";
  const html = `<!doctype html>\n<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; connect-src 'none'; img-src data:; media-src data:; font-src data:; style-src 'unsafe-inline'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"><title>${esc(context.title)}</title><style>body{margin:0;font-family:system-ui,sans-serif;color:#202631}main{position:relative;width:${b.width}px;height:${b.height}px}pre{white-space:pre-wrap;margin:0}h3,h4,p{margin:0 0 8px}h3{font-size:16px}h4{font-size:14px}figure{height:100%;margin:0}table{border-collapse:collapse;width:100%;font-size:13px}td,th{border:1px solid #dce1e8;padding:6px;text-align:left}ul{margin:0;padding-left:20px}small{display:block;color:#606b7b}.wa-board{display:flex;gap:12px}.wa-board>section{min-width:120px;flex:1}.wa-board li,.wa-comments article{padding:8px;border-bottom:1px solid #dce1e8}.wa-comments{margin-top:16px}${fontFaces}${utility}</style></head><body><main aria-label="${esc(context.title)}">${body}</main></body></html>`;
  return { html, warnings: [...new Set(warnings)], box: b };
}

export async function exportRaster(
  objects: CanvasObject[],
  context: TransferContext,
  format: "png" | "jpeg" | "webp" | "pdf",
  scale: number,
  separate: boolean,
  rootOrder?: readonly string[],
): Promise<{
  files: { name: string; bytes: Uint8Array; type: string }[];
  warnings: string[];
}> {
  if (!Number.isFinite(scale) || scale < 0.25 || scale > 4)
    throw new Error("배율은 0.25~4 사이여야 합니다.");
  // Fix the document before the first asynchronous operation; every separate file
  // shares this same model even when another participant edits during asset loading.
  const all = jsonClone(
    (context.session.snapshot().objects ?? objects).map((object) =>
      object.kind === "ui-design"
        ? { ...object, width: designView(context.session, object).width }
        : object,
    ),
  );
  const { toCanvas } = await import("html-to-image"),
    files: { name: string; bytes: Uint8Array; type: string }[] = [],
    warnings: string[] = [];
  const visualRoots = resolveExportObjects(all, objects);
  if (rootOrder) {
    // Page order is an export choice, independent of the document's z-order.
    const order = new Map(rootOrder.map((id, index) => [id, index]));
    visualRoots.sort(
      (a, b) =>
        (order.get(a.id) ?? rootOrder.length) -
        (order.get(b.id) ?? rootOrder.length),
    );
  }
  if (!visualRoots.length)
    throw new Error(
      "출력할 표시 오브젝트가 없습니다. 변수·테마·폰트는 의존성으로만 포함합니다.",
    );
  const groups = separate
    ? visualRoots.map((o) => selectedObjects(all, [o.id]))
    : [objects];
  assertRasterBudget(groups.length, 0, 0);
  let totalPixels = 0,
    totalEncodedBytes = 0;
  const pdf =
    format === "pdf"
      ? await (await import("pdf-lib")).PDFDocument.create()
      : null;
  for (const [index, group] of groups.entries()) {
    const {
      html,
      warnings: issues,
      box,
    } = await renderHtml(group, {
      title: context.title,
      objects: all,
      loadAsset: (ref) => getAsset(ref, context),
    });
    warnings.push(...issues);
    const pixels = rasterSize(box, scale);
    totalPixels += pixels.width * pixels.height;
    assertRasterBudget(groups.length, totalPixels, totalEncodedBytes);
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-same-origin");
    frame.style.cssText = `position:fixed;left:-20000px;top:0;border:0;width:${Math.ceil(box.width)}px;height:${Math.ceil(box.height)}px`;
    const loaded = new Promise<void>((resolve, reject) => {
      const t = setTimeout(
        () => reject(new Error("내보내기 렌더링 시간이 초과되었습니다.")),
        15000,
      );
      frame.onload = () => {
        clearTimeout(t);
        resolve();
      };
    });
    frame.srcdoc = html;
    document.body.append(frame);
    try {
      await loaded;
      const doc = frame.contentDocument!;
      await doc.fonts.ready;
      await Promise.all(
        [...doc.images].map((image) =>
          image.decode().catch(() => {
            warnings.push(`이미지 누락: ${image.alt}`);
          }),
        ),
      );
      const canvas = await toCanvas(doc.querySelector("main")!, {
        pixelRatio: 1,
        canvasWidth: pixels.width,
        canvasHeight: pixels.height,
        skipAutoScale: true,
        width: box.width,
        height: box.height,
        backgroundColor: format === "jpeg" ? "#ffffff" : undefined,
      });
      const type =
        format === "jpeg"
          ? "image/jpeg"
          : format === "webp"
            ? "image/webp"
            : "image/png";
      const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (b) =>
            b
              ? resolve(b)
              : reject(new Error("이미지를 인코딩하지 못했습니다.")),
          type,
          0.95,
        ),
      );
      totalEncodedBytes += blob.size;
      assertRasterBudget(groups.length, totalPixels, totalEncodedBytes);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (pdf) {
        const image = await pdf.embedPng(bytes);
        const page = pdf.addPage([box.width, box.height]);
        page.drawImage(image, {
          x: 0,
          y: 0,
          width: box.width,
          height: box.height,
        });
      } else
        files.push({
          name: `${safeName(context.title)}${separate ? `-${index + 1}` : ""}.${format}`,
          bytes,
          type,
        });
    } finally {
      frame.remove();
    }
  }
  if (pdf) {
    const bytes = await pdf.save();
    assertRasterBudget(groups.length, totalPixels, bytes.byteLength);
    files.push({
      name: `${safeName(context.title)}.pdf`,
      bytes,
      type: "application/pdf",
    });
  }
  return { files, warnings: [...new Set(warnings)] };
}
export function zipFiles(
  files: { name: string; bytes: Uint8Array }[],
): Uint8Array {
  return zipSync(Object.fromEntries(files.map((f) => [f.name, f.bytes])), {
    level: 6,
  });
}
