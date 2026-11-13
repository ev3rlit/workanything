import * as Y from "yjs";
import { digest } from "lib0/hash/sha256";
import { applyPatch, compare, type Operation } from "fast-json-patch";
import { ApiError } from "./api";
import {
  desktopPersonalCall,
  hasDesktopPersonalStore,
  personalAuth,
} from "./personalStore";
import type { CanvasObject, DocumentSession } from "./document";
import {
  checkPluginData,
  copy,
  normalizePersonalPlugin,
  packageFor,
  packageRecords,
  plain,
  pluginPayload,
  stable,
  type PersonalPluginRecord,
} from "./personalPluginManifest";

export const PERSONAL_PLUGIN_DATABASE = "workanything.personal.plugins.v1";
const sessions = new Map<
  string,
  { session: DocumentSession; active: () => boolean }
>();
let epoch = 0,
  noticeChannel: BroadcastChannel | undefined;
function channel() {
  if (
    !noticeChannel &&
    typeof window !== "undefined" &&
    typeof window.BroadcastChannel === "function" &&
    !hasDesktopPersonalStore()
  ) {
    noticeChannel = new window.BroadcastChannel(PERSONAL_PLUGIN_DATABASE);
    noticeChannel.onmessage = () => {
      records = undefined;
      generation++;
      epoch++;
      window.dispatchEvent(new Event("workanything:plugins-changed"));
    };
  }
  return noticeChannel;
}
const registryStamp = (values: PersonalPluginRecord[]) =>
  stable(
    values.map((value) => ({
      id: value.manifest.id,
      version: value.manifest.packageVersion,
      enabled: value.enabled,
      installed: value.installed,
      order: value.order,
      manifest: value.manifest,
    })),
  );
async function unchangedRegistry(
  before: PersonalPluginRecord[],
  version: number,
) {
  if (epoch !== version)
    throw Error(
      "PLUGIN_REGISTRY_CHANGED · 확장 설치 상태가 바뀌었습니다. 다시 확인하세요",
    );
  if (
    !hasDesktopPersonalStore() &&
    registryStamp(await registry("readonly", (store) => store.getAll())) !==
      registryStamp(before)
  ) {
    records = undefined;
    epoch++;
    window.dispatchEvent(new Event("workanything:plugins-changed"));
    throw Error(
      "PLUGIN_REGISTRY_CHANGED · 다른 창에서 확장 설치 상태가 바뀌었습니다",
    );
  }
}
export function committedPersonalPluginHistory(
  canvasId: string,
  keys: string[],
) {
  keys.forEach((key) => approved.delete(canvasId + ":" + key));
}
let records: PersonalPluginRecord[] | undefined,
  loading: Promise<PersonalPluginRecord[]> | undefined,
  generation = 0;
const approved = new Set<string>();
const receipts = new Map<string, { fingerprint: string; result: unknown }>();
const hash = (bytes: Uint8Array) =>
  [...digest(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
export const personalPluginFingerprint = (object: CanvasObject) =>
  hash(
    new TextEncoder().encode(
      stable({
        kind: object.kind,
        contentVersion: object.contentVersion,
        text: object.text,
        data: pluginPayload(object.data),
        pluginVersion: object.data.pluginVersion,
        pluginId: object.data.pluginId,
      }),
    ),
  );
export const personalPluginHistoryKey = (object: CanvasObject) =>
  `personalPluginHistory:${object.id}:${personalPluginFingerprint(object)}`;
export function personalPluginRevision(session: DocumentSession) {
  return hasDesktopPersonalStore()
    ? session.snapshot().revision
    : hash(Y.encodeStateAsUpdate(session.doc));
}
export function registerPersonalPluginSession(
  session: DocumentSession,
  active: () => boolean = () => true,
) {
  sessions.set(session.canvasId, { session, active });
  return () => {
    if (sessions.get(session.canvasId)?.session === session)
      sessions.delete(session.canvasId);
  };
}
function requireActive(session: DocumentSession) {
  const current = sessions.get(session.canvasId);
  if (!session.editable || !current?.active() || current.session !== session)
    throw new ApiError(
      "NOT_AUTHORIZED",
      "현재 활성 개인 캔버스의 편집 권한이 필요합니다.",
      403,
    );
}
export function personalPluginAvailable(object: CanvasObject) {
  return Boolean(packageFor(records ?? [], object));
}
function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open(PERSONAL_PLUGIN_DATABASE, 1);
    opening.onupgradeneeded = () =>
      opening.result.createObjectStore("packages");
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () =>
      reject(opening.error ?? Error("개인 확장 저장소를 열지 못했습니다"));
    opening.onblocked = () =>
      reject(Error("다른 창에서 개인 확장 저장소를 사용하고 있습니다"));
  });
}
async function registry<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await database();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction("packages", mode),
        request = action(tx.objectStore("packages"));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = tx.onerror = () =>
        reject(
          tx.error ?? request.error ?? Error("개인 확장을 저장하지 못했습니다"),
        );
    });
  } finally {
    db.close();
  }
}
async function hydrate(force = false): Promise<PersonalPluginRecord[]> {
  if (records && !force) return records;
  if (loading && !force) return loading;
  channel();
  const requestGeneration = ++generation;
  const work = (async () => {
    let next: PersonalPluginRecord[];
    if (hasDesktopPersonalStore()) {
      const result = await desktopPersonalCall<{
        packages: (PersonalPluginRecord["manifest"] & {
          enabled: boolean;
          installed: boolean;
          owner: string;
        })[];
        installationOrder?: Record<string, number>;
      }>("pluginRequest", { path: "/plugins", method: "GET" });
      next = result.packages.map((manifest, order) => ({
        manifest,
        package: manifest,
        enabled: manifest.enabled,
        installed: manifest.installed,
        owner: manifest.owner,
        order:
          result.installationOrder?.[
            manifest.id + "@" + manifest.packageVersion
          ] ?? order,
      }));
    } else next = await registry("readonly", (store) => store.getAll());
    if (requestGeneration !== generation) return records ?? next;
    if (records && registryStamp(records) === registryStamp(next))
      return records;
    records = next;
    epoch++;
    return next;
  })();
  loading = work;
  try {
    return await work;
  } finally {
    if (loading === work) loading = undefined;
  }
}
async function mutateRegistry(
  key: string,
  change: (
    old: PersonalPluginRecord | undefined,
    all: PersonalPluginRecord[],
  ) => PersonalPluginRecord,
) {
  const db = await database();
  try {
    return await new Promise<PersonalPluginRecord>((resolve, reject) => {
      const tx = db.transaction("packages", "readwrite"),
        store = tx.objectStore("packages"),
        request = store.getAll();
      let next: PersonalPluginRecord | undefined, failure: unknown;
      request.onsuccess = () => {
        try {
          const all = request.result as PersonalPluginRecord[];
          next = change(
            all.find(
              (value) =>
                value.manifest.id + "@" + value.manifest.packageVersion === key,
            ),
            all,
          );
          store.put(next, key);
        } catch (error) {
          failure = error;
          tx.abort();
        }
      };
      tx.oncomplete = () => resolve(next!);
      tx.onerror = tx.onabort = () =>
        reject(failure ?? tx.error ?? Error("개인 확장을 저장하지 못했습니다"));
    });
  } finally {
    db.close();
  }
}
export async function listPersonalPlugins(force = false) {
  const all = packageRecords(await hydrate(force));
  return {
    plugins: all.filter((value) => value.enabled && value.installed),
    packages: all,
    hostApiVersion: 1,
  };
}
export async function validatePersonalPluginMutation(
  session: DocumentSession,
  old: CanvasObject,
  next: CanvasObject,
) {
  const before = personalPluginRevision(session),
    all = await hydrate(),
    record = packageFor(all, old),
    version = epoch;
  if (!record)
    throw Error(
      "미설치·비활성·제거된 확장의 본문과 고유 데이터는 읽기 전용입니다",
    );
  if (
    next.kind !== old.kind ||
    next.text !== old.text ||
    next.contentVersion !== old.contentVersion ||
    next.data.pluginId !== old.data.pluginId ||
    next.data.pluginVersion !== old.data.pluginVersion
  )
    throw Error(
      "PLUGIN_MIGRATION · 버전 변경은 확장 migration 검토에서 적용하세요",
    );
  await checkPluginData(record.manifest, next.data);
  await unchangedRegistry(all, version);
  requireActive(session);
  if (
    before !== personalPluginRevision(session) ||
    packageFor(records ?? [], old) !== record
  )
    throw new ApiError(
      "REVISION_CONFLICT",
      "다른 변경이 도착했습니다. 최신 원문을 확인하고 다시 적용하세요.",
      409,
    );
}
/** Runs before a browser canonical write; unchanged unsupported data is preserved. */
export async function validatePersonalPluginSnapshot(
  next: CanvasObject[],
  previous: CanvasObject[],
  canvasId: string,
  history: Set<string>,
): Promise<string[]> {
  const previousPlugins = previous.filter((object) =>
      object.kind.startsWith("plugin:"),
    ),
    keys = previousPlugins.map(personalPluginHistoryKey);
  for (const old of previousPlugins)
    if (next.some((object) => object.id === old.id && object.kind !== old.kind))
      throw Error("PLUGIN_KIND_IMMUTABLE · 확장 종류를 바꿀 수 없습니다");
  // A deletion must retain the exact confirmed payload, including an opaque
  // package that was unavailable when imported. Undo restores that original.
  if (!next.some((object) => object.kind.startsWith("plugin:"))) return keys;
  const all = await hydrate(),
    version = epoch;
  for (const object of next.filter((value) =>
    value.kind.startsWith("plugin:"),
  )) {
    const old = previous.find((value) => value.id === object.id),
      key = personalPluginHistoryKey(object),
      changed =
        old &&
        personalPluginFingerprint(old) !== personalPluginFingerprint(object),
      record = packageFor(all, object);
    if (old && old.kind !== object.kind)
      throw Error("PLUGIN_KIND_IMMUTABLE · 확장 종류를 바꿀 수 없습니다");
    if (!old || changed) {
      if (!record) {
        if (old && !history.has(key))
          throw Error(
            "PLUGIN_UNAVAILABLE · 미설치 확장 원문은 읽기 전용입니다",
          );
      } else {
        try {
          await checkPluginData(record.manifest, object.data);
        } catch (error) {
          // Installing a schema cannot invalidate a saved, opaque original's
          // delete/undo history. New invalid data still has no such receipt.
          if (!history.has(key)) throw error;
        }
        const versionChanged =
          old &&
          (old.contentVersion !== object.contentVersion ||
            old.data.pluginVersion !== object.data.pluginVersion);
        if (
          versionChanged &&
          !history.has(key) &&
          !approved.has(canvasId + ":" + key)
        )
          throw Error("PLUGIN_MIGRATION · 검토하지 않은 확장 버전 변경입니다");
        if (versionChanged && old && approved.has(canvasId + ":" + key))
          keys.push(personalPluginHistoryKey(old));
      }
    }
    keys.push(key);
  }
  await unchangedRegistry(all, version);
  return [...new Set(keys)];
}
function sessionFor(canvasId: string) {
  const session = sessions.get(canvasId)?.session;
  if (!session?.personal)
    throw Error(
      "PERSONAL_CANVAS_CLOSED · 현재 열린 개인 캔버스에서 확장을 사용하세요",
    );
  return session;
}
function transformed(record: PersonalPluginRecord, object: CanvasObject) {
  const target = record.manifest.schemaVersion,
    queue: [number, Record<string, unknown>][] = [
      [object.contentVersion, pluginPayload(object.data)],
    ],
    visited = new Set<number>();
  while (queue.length) {
    const [version, data] = queue.shift()!;
    if (version === target) {
      if (
        !plain(data) ||
        ["pluginId", "pluginVersion"].some((key) => Object.hasOwn(data, key)) ||
        (plain(object.data.review) &&
          object.data.review.namespace === "workanything.review.v1" &&
          Object.hasOwn(data, "review"))
      )
        throw Error("PLUGIN_MIGRATION · migration이 예약 필드를 변경했습니다");
      return {
        ...data,
        pluginVersion: record.manifest.packageVersion,
        ...(object.data.pluginId !== undefined
          ? { pluginId: object.data.pluginId }
          : {}),
        ...(plain(object.data.review) &&
        object.data.review.namespace === "workanything.review.v1"
          ? { review: copy(object.data.review) }
          : {}),
      };
    }
    if (visited.has(version)) continue;
    visited.add(version);
    for (const edge of record.manifest.migrations ?? [])
      if (edge.from === version)
        queue.push([
          edge.to,
          applyPatch(copy(data), edge.patch, true, true, true).newDocument,
        ]);
  }
  throw Error("PLUGIN_MIGRATION · 대상 schema로 가는 migration이 없습니다");
}
export function isPersonalPluginPath(path: string) {
  return (
    /^\/plugins(?:\/[^/?#]+\/versions\/[^/?#]+(?:\/export)?)?$/.test(path) ||
    /^\/canvases\/[^/?#]+\/plugins\/(?:[^/?#]+\/resolve|migrations\/preview)$/.test(
      path,
    )
  );
}
export function isPersonalPluginCommandPath(path: string) {
  return /^\/canvases\/[^/?#]+\/commands$/.test(path);
}
export async function personalPluginRequest(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<unknown> {
  if (!isPersonalPluginPath(path) && !isPersonalPluginCommandPath(path))
    throw Error("PERSONAL_PLUGIN_PATH · 허용하지 않는 개인 확장 요청입니다");
  const parts = path.split("/").slice(1).map(decodeURIComponent);
  if (parts[0] === "canvases" && parts[2] === "commands")
    return personalPluginCommand(sessionFor(parts[1]), body);
  if (hasDesktopPersonalStore()) {
    const result = await desktopPersonalCall("pluginRequest", {
      path,
      method,
      body,
    });
    if (parts[0] === "plugins") await hydrate(true);
    return result;
  }
  const all = await hydrate();
  if (parts[0] === "plugins" && parts.length === 1) {
    if (method === "GET") return listPersonalPlugins();
    if (method === "POST") {
      const value = await normalizePersonalPlugin(body),
        key = value.manifest.id + "@" + value.manifest.packageVersion,
        auth = await personalAuth();
      let reinstalled = false;
      const record = await mutateRegistry(key, (old, current) => {
        if (old && stable(old.package) !== stable(value.package))
          throw Error(
            "PLUGIN_VERSION_IMMUTABLE · 같은 버전의 다른 패키지는 덮어쓸 수 없습니다",
          );
        reinstalled = Boolean(old);
        return {
          ...value,
          enabled: true,
          installed: true,
          owner: auth.user.id,
          order:
            old?.order ??
            Math.max(-1, ...current.map((value) => value.order)) + 1,
        };
      });
      await hydrate(true);
      channel()?.postMessage({ changed: true });
      return { ok: true, plugin: record.manifest, reinstalled };
    }
  }
  if (parts[0] === "plugins" && parts[2] === "versions") {
    const record = all.find(
      (value) =>
        value.manifest.id === parts[1] &&
        value.manifest.packageVersion === parts[3],
    );
    if (!record) throw Error("PLUGIN_NOT_FOUND · 보관한 확장 버전이 없습니다");
    if (parts[4] === "export" && method === "GET") return copy(record.package);
    if (parts.length === 4 && (method === "POST" || method === "DELETE")) {
      if (
        method === "POST" &&
        (!plain(body) || typeof body.enabled !== "boolean")
      )
        throw Error(
          "PLUGIN_STATE · 설치된 버전에 enabled boolean을 지정하세요",
        );
      await mutateRegistry(
        record.manifest.id + "@" + record.manifest.packageVersion,
        (current) => {
          if (!current) throw Error("PLUGIN_NOT_FOUND");
          if (method === "POST" && !current.installed)
            throw Error("PLUGIN_NOT_INSTALLED · 패키지를 다시 설치하세요");
          return {
            ...current,
            ...(method === "DELETE"
              ? { installed: false, enabled: false }
              : { enabled: (body as { enabled: boolean }).enabled }),
          };
        },
      );
      await hydrate(true);
      channel()?.postMessage({ changed: true });
      return { ok: true };
    }
    if (method === "GET")
      return {
        plugin: copy(record.manifest),
        available: record.enabled && record.installed,
      };
  }
  if (parts[0] === "canvases") {
    const session = sessionFor(parts[1]),
      snapshot = session.snapshot();
    if (parts[4] === "resolve" && method === "GET") {
      const object = snapshot.objects.find((value) => value.id === parts[3]);
      if (!object) throw Error("OBJECT_NOT_FOUND");
      const record = packageFor(all, object);
      if (!record)
        return {
          available: false,
          reason: "PLUGIN_UNAVAILABLE",
          dataPreserved: true,
        };
      try {
        await checkPluginData(record.manifest, object.data);
      } catch {
        return {
          available: false,
          reason: "PLUGIN_SCHEMA",
          dataPreserved: true,
        };
      }
      return {
        available: true,
        plugin: copy(record.package),
        revision: personalPluginRevision(session),
      };
    }
    if (
      parts[3] === "migrations" &&
      parts[4] === "preview" &&
      method === "POST" &&
      plain(body)
    ) {
      const record = all.find(
        (value) =>
          value.manifest.id === body.pluginId &&
          value.manifest.packageVersion === body.targetPackageVersion &&
          value.enabled &&
          value.installed,
      );
      if (!record)
        throw Error("PLUGIN_NOT_INSTALLED · 대상 확장을 설치·활성화하세요");
      const revision = personalPluginRevision(session),
        version = epoch,
        operations: unknown[] = [],
        changes: unknown[] = [];
      for (const object of snapshot.objects.filter(
        (value) =>
          value.kind === `plugin:${record.manifest.id}` &&
          (!Array.isArray(body.objectIds) || body.objectIds.includes(value.id)),
      )) {
        if (
          object.contentVersion === record.manifest.schemaVersion &&
          object.data.pluginVersion === record.manifest.packageVersion
        )
          continue;
        const data = transformed(record, object);
        await checkPluginData(record.manifest, data);
        operations.push({
          type: "migrate",
          id: object.id,
          fromVersion: object.contentVersion,
          toVersion: record.manifest.schemaVersion,
          fromPackageVersion: object.data.pluginVersion ?? null,
          toPackageVersion: record.manifest.packageVersion,
          data,
        });
        changes.push({
          id: object.id,
          fromVersion: object.contentVersion,
          toVersion: record.manifest.schemaVersion,
          diff: compare(object.data, data),
        });
      }
      await unchangedRegistry(all, version);
      if (revision !== personalPluginRevision(session))
        throw Error("REVISION_CONFLICT · 원문이 바뀌었습니다. 다시 검토하세요");
      return {
        previewOnly: true,
        changes,
        command: {
          protocolVersion: 1,
          schemaVersion: 1,
          idempotencyKey: crypto.randomUUID(),
          expectedRevision: revision,
          operations,
        },
        expectedRevision: revision,
      };
    }
  }
  throw Error("PERSONAL_PLUGIN_PATH · 지원하지 않는 개인 확장 요청입니다");
}
async function personalPluginCommand(session: DocumentSession, input: unknown) {
  requireActive(session);
  if (
    !plain(input) ||
    input.protocolVersion !== 1 ||
    input.schemaVersion !== 1 ||
    typeof input.idempotencyKey !== "string" ||
    !Array.isArray(input.operations) ||
    input.operations.length > 1000
  )
    throw Error("PLUGIN_COMMAND · 공통 명령 형식을 확인하세요");
  const key = session.canvasId + ":" + input.idempotencyKey,
    fingerprint = stable(input),
    previous = receipts.get(key);
  if (previous) {
    if (previous.fingerprint !== fingerprint)
      throw Error("IDEMPOTENCY_CONFLICT");
    return previous.result;
  }
  const revision = personalPluginRevision(session);
  if (input.expectedRevision !== revision)
    throw Error(
      "REVISION_CONFLICT · 다른 변경이 도착했습니다. 다시 적용하세요",
    );
  if (hasDesktopPersonalStore()) {
    if (!session.snapshot().localStored)
      throw Error("PERSONAL_SAVE_PENDING · 기기 저장 후 다시 적용하세요");
    const result = await desktopPersonalCall(
      "command",
      {
        id: session.canvasId,
        command: input,
      },
      session.auth.projectSession ?? null,
    );
    await session.refreshPersonal();
    return result;
  }
  const all = await hydrate(),
    version = epoch,
    snapshot = session.snapshot(),
    patches: {
      object: CanvasObject;
      data: Record<string, unknown>;
      version?: number;
    }[] = [];
  for (const raw of input.operations) {
    if (!plain(raw) || typeof raw.id !== "string")
      throw Error("PLUGIN_COMMAND");
    const object = snapshot.objects.find((value) => value.id === raw.id);
    if (!object?.kind.startsWith("plugin:"))
      throw Error("PLUGIN_COMMAND · 현재 확장 오브젝트만 변경할 수 있습니다");
    if (
      raw.type === "patch" &&
      plain(raw.changes) &&
      Object.keys(raw.changes).every((key) => key === "data") &&
      plain(raw.changes.data)
    ) {
      const record = packageFor(all, object);
      if (!record) throw Error("PLUGIN_UNAVAILABLE");
      const data = { ...copy(object.data), ...copy(raw.changes.data) };
      if (
        data.pluginId !== object.data.pluginId ||
        data.pluginVersion !== object.data.pluginVersion ||
        stable(data.review) !== stable(object.data.review)
      )
        throw Error("PLUGIN_RESERVED_FIELD");
      await checkPluginData(record.manifest, data);
      patches.push({ object, data });
    } else if (raw.type === "migrate") {
      const record = all.find(
        (value) =>
          value.manifest.id === object.kind.slice(7) &&
          value.manifest.packageVersion === raw.toPackageVersion &&
          value.enabled &&
          value.installed,
      );
      if (
        !record ||
        raw.fromVersion !== object.contentVersion ||
        (raw.fromPackageVersion ?? null) !==
          (object.data.pluginVersion ?? null) ||
        raw.toVersion !== record.manifest.schemaVersion
      )
        throw Error("PLUGIN_MIGRATION");
      const data = transformed(record, object);
      if (stable(raw.data) !== stable(data))
        throw Error("PLUGIN_MIGRATION · 검토한 변환과 다른 payload입니다");
      await checkPluginData(record.manifest, data);
      patches.push({ object, data, version: record.manifest.schemaVersion });
    } else
      throw Error(
        "PLUGIN_COMMAND · patch 또는 검토한 migrate 명령만 적용할 수 있습니다",
      );
  }
  await unchangedRegistry(all, version);
  if (revision !== personalPluginRevision(session))
    throw Error("REVISION_CONFLICT · 검증 중 원문이 바뀌었습니다");
  const { reconcileShared, sharedJson } = await import("./document");
  requireActive(session);
  if (revision !== personalPluginRevision(session))
    throw Error("REVISION_CONFLICT · 적용 직전 원문이 바뀌었습니다");
  for (const patch of patches)
    if (patch.version !== undefined)
      approved.add(
        session.canvasId +
          ":" +
          personalPluginHistoryKey({
            ...patch.object,
            data: patch.data,
            contentVersion: patch.version,
          }),
      );
  session.undoManager.stopCapturing();
  session.transact(() => {
    for (const patch of patches) {
      const map = session.objects.get(patch.object.id)!;
      const current = map.get("data");
      if (current instanceof Y.Map) reconcileShared(current, patch.data, true);
      else map.set("data", sharedJson(patch.data));
      if (patch.version !== undefined) map.set("contentVersion", patch.version);
    }
  });
  session.undoManager.stopCapturing();
  await session.retryStorage();
  const result = {
    ok: true,
    revision: personalPluginRevision(session),
    objects: session.snapshot().objects,
  };
  if (receipts.size >= 256) receipts.delete(receipts.keys().next().value!);
  receipts.set(key, { fingerprint, result });
  return result;
}
