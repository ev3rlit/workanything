import { personalBridge } from "@workanything/personal-bridge";
import * as Y from "yjs";
import {
  isImageDataUrl,
  needsImageInput,
  prepareImageInput,
} from "./imageInput";
import { IndexeddbPersistence } from "y-indexeddb";
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
} from "y-protocols/awareness";
import {
  authScope,
  api,
  uploadSessionAsset,
  normalizeServerUrl,
  registerAuth,
  type Auth,
  type Role,
} from "./api";
import {
  desktopPersonalCall,
  hasDesktopPersonalStore,
  listPersonalCanvases,
  personalDocumentName,
  updatePersonalCanvasDescription,
} from "./personalStore";
import { ImeInbox } from "./imeInbox";
import {
  fitImageObject,
  imageAspectRatio,
  imageSourceRef,
  type ImageDimensions,
} from "./objectViews";
import { validateObjectUiDesignContext } from "./uiDesignContext";
import { readUiDesign, validateUiDesign } from "./uiDesign";
import {
  committedPersonalPluginHistory,
  personalPluginAvailable,
  validatePersonalPluginMutation,
  validatePersonalPluginSnapshot,
} from "./personalPlugins";

export type ObjectData = Record<string, unknown>;
export type CanvasObject = {
  id: string;
  kind: string;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  z: number;
  color: string;
  text: string;
  data: ObjectData;
  contentVersion: number;
  parentId?: string;
  [key: string]: unknown;
};
export type LibraryMember = {
  namespace: "workanything.library-member.v1";
  libraryId: string;
  sourceId: string;
  missing?: boolean;
};
export function libraryMemberOf(
  object: CanvasObject,
): LibraryMember | undefined {
  const value = object.data.libraryMember as Partial<LibraryMember> | undefined;
  return !object.kind.startsWith("plugin:") &&
    value?.namespace === "workanything.library-member.v1" &&
    typeof value.libraryId === "string" &&
    typeof value.sourceId === "string"
    ? (value as LibraryMember)
    : undefined;
}
export function libraryFontScopeOf(object: CanvasObject): string | undefined {
  const value = object.data.libraryFontScope as
    { namespace?: string; scopeId?: string } | undefined;
  return !object.kind.startsWith("plugin:") &&
    value?.namespace === "workanything.library-font.v1" &&
    typeof value.scopeId === "string"
    ? value.scopeId
    : undefined;
}
export type SessionStatus = {
  mode?: "personal" | "team";
  connection: "connecting" | "online" | "offline" | "denied";
  role: Role;
  revision: string;
  pending: number;
  error: string;
  localReady: boolean;
  localStored: boolean;
  localError: string;
  objects: CanvasObject[];
  peers: Peer[];
  undo: boolean;
  redo: boolean;
  recovery: LocalRecovery[];
};
export type LocalRecovery = {
  id: string;
  observedAt: string;
  serverRevision: string;
  objects: CanvasObject[];
  reason?: "removed" | "kind-changed";
};
export type Peer = {
  userId: string;
  name: string;
  clientId: string;
  cursor?: { x: number; y: number } | null;
  selection?: string[];
  editing?: string | null;
  color?: string;
  appliedRevision?: string;
  camera?: {
    x: number;
    y: number;
    zoom: number;
    width: number;
    height: number;
  };
  presentation?: { active: boolean; frameId?: string };
};
export const LOCAL_ORIGIN = { source: "workanything-ui" };
const HTML_PREVIEW_ORIGIN = { source: "workanything-html-preview" };
const IMAGE_SIZE_ORIGIN = { source: "workanything-image-size" };
export const REMOTE_ORIGIN = { source: "workanything-server" };
export const COMMAND_ORIGIN = { source: "workanything-own-command" };
function validateUiObject(value: Pick<CanvasObject, "kind" | "data">) {
  const errors = validateObjectUiDesignContext(value);
  if (value.kind === "ui-design") {
    const design = readUiDesign(value);
    errors.push(
      ...(design
        ? validateUiDesign(design)
        : ["지원하지 않는 UI 시안 형식입니다."]),
    );
  }
  return errors;
}

type DocumentPersistence = Pick<
  IndexeddbPersistence,
  "db" | "whenSynced" | "get" | "set" | "destroy"
>;
/** Explicit transaction completion and rejection handling for canonical personal storage. */
class PersonalPersistence {
  db: IDBDatabase | null = null;
  readonly whenSynced: Promise<this>;
  private closed = false;
  private opening: Promise<IDBDatabase>;
  private writing: Promise<void> = Promise.resolve();
  private hydrated = false;
  private committed: CanvasObject[] = [];
  private pluginHistory = new Set<string>();
  constructor(
    readonly name: string,
    readonly doc: Y.Doc,
    readonly failure: () => void,
  ) {
    this.opening = new Promise((resolve, reject) => {
      const opening = indexedDB.open(name, 1);
      opening.onupgradeneeded = () => {
        opening.result.createObjectStore("updates", { autoIncrement: true });
        opening.result.createObjectStore("custom");
      };
      opening.onerror = () =>
        reject(
          opening.error ?? new Error("개인 문서 저장소를 열 수 없습니다."),
        );
      opening.onblocked = () =>
        reject(new Error("다른 창에서 개인 저장소를 사용하고 있습니다."));
      opening.onsuccess = () => {
        if (this.closed) {
          opening.result.close();
          reject(new Error("Document closed"));
          return;
        }
        this.db = opening.result;
        this.db.onversionchange = () => {
          this.closed = true;
          this.db?.close();
          this.db = null;
          this.failure();
        };
        resolve(opening.result);
      };
    });
    this.whenSynced = this.opening.then(async (db) => {
      const updates = await new Promise<Uint8Array[]>((resolve, reject) => {
        const tx = db.transaction("updates", "readonly"),
          request = tx.objectStore("updates").getAll();
        tx.oncomplete = () => resolve(request.result);
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
      if (this.closed) return this;
      const loaded = new Y.Doc();
      updates.forEach((update) => Y.applyUpdate(loaded, update));
      this.committed = [
        ...loaded.getMap<Y.Map<unknown>>("objects").values(),
      ].map(objectFromMap);
      loaded.destroy();
      this.pluginHistory = new Set(
        await new Promise<string[]>((resolve, reject) => {
          const tx = db.transaction("custom", "readonly"),
            request = tx.objectStore("custom").getAllKeys();
          tx.oncomplete = () =>
            resolve(
              request.result.filter(
                (key): key is string =>
                  typeof key === "string" &&
                  key.startsWith("personalPluginHistory:"),
              ),
            );
          tx.onerror = tx.onabort = () => reject(tx.error);
        }),
      );
      doc.transact(
        () => updates.forEach((update) => Y.applyUpdate(doc, update)),
        this,
      );
      this.hydrated = true;
      // Includes edits made while the storage was opening, in the same CRDT.
      await this.writeUpdate(Y.encodeStateAsUpdate(doc));
      return this;
    });
    void this.whenSynced.catch(failure);
    doc.on("update", this.onUpdate);
  }
  private onUpdate = (update: Uint8Array, origin: unknown) => {
    if (origin === this || !this.db || this.closed || !this.hydrated) return;
    void this.writeUpdate(update).catch(this.failure);
  };
  private writeUpdate(update: Uint8Array): Promise<void> {
    const snapshot = [
        ...this.doc.getMap<Y.Map<unknown>>("objects").values(),
      ].map(objectFromMap),
      full = Y.encodeStateAsUpdate(this.doc);
    const next = this.writing
      .catch(() => {})
      .then(async () => {
        const db = await this.opening;
        if (this.closed) return;
        const keys = await validatePersonalPluginSnapshot(
          snapshot,
          this.committed,
          this.name.split("workanything.personal.document.v1.")[1] ?? this.name,
          this.pluginHistory,
        );
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(["updates", "custom"], "readwrite");
          tx.objectStore("updates").add(
            snapshot.some((object) => object.kind.startsWith("plugin:")) ||
              this.committed.some((object) => object.kind.startsWith("plugin:"))
              ? full
              : update,
          );
          keys.forEach((key) => tx.objectStore("custom").put(true, key));
          tx.oncomplete = () => resolve();
          tx.onerror = tx.onabort = () => reject(tx.error);
        });
        this.committed = snapshot;
        keys.forEach((key) => this.pluginHistory.add(key));
        committedPersonalPluginHistory(
          this.name.split("workanything.personal.document.v1.")[1] ?? this.name,
          keys,
        );
      });
    this.writing = next;
    return next;
  }
  flush() {
    return this.writing;
  }
  checkpoint() {
    return this.writeUpdate(Y.encodeStateAsUpdate(this.doc));
  }
  async get(key: string) {
    const db = await this.opening;
    return new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction("custom", "readonly"),
        request = tx.objectStore("custom").get(key);
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  }
  async set(key: string, value: unknown) {
    const db = await this.opening;
    return new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction("custom", "readwrite");
      tx.objectStore("custom").put(value, key);
      tx.oncomplete = () => resolve(value);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  }
  async destroy() {
    this.closed = true;
    this.doc.off("update", this.onUpdate);
    this.db?.close();
    await this.opening.catch(() => {});
  }
}

type PersonalCommandUpdate = { cursor: number; update: string; actor: string };
type PersonalOwnerSnapshot = {
  state: string;
  revision?: string;
  commandCursor?: number;
  commandUpdates?: PersonalCommandUpdate[];
  moreCommands?: boolean;
  objects?: CanvasObject[];
};
function canvasDescription(object: CanvasObject | undefined): string {
  const info = object?.data?.canvasInfo as { namespace?: string } | undefined;
  return object?.id === "workanything-canvas-info" &&
    object.kind === "canvas-info" &&
    info?.namespace === "workanything.canvas-info.v1" &&
    typeof object.text === "string"
    ? [...object.text.trim()].slice(0, 500).join("")
    : "";
}
class DesktopPersonalPersistence {
  readonly db = null;
  readonly whenSynced: Promise<this>;
  private closed = false;
  private polling?: ReturnType<typeof setInterval>;
  private flushing: Promise<void> = Promise.resolve();
  private reading?: Promise<void>;
  private commandCursor?: number;
  constructor(
    readonly canvasId: string,
    readonly doc: Y.Doc,
    readonly failure: () => void,
    readonly revision: (revision: string, description?: string) => void,
    readonly integrate: (apply: () => void, bytes: number) => void,
    readonly command: (update: Uint8Array, actor: string) => void,
    readonly projectSession: string | null,
    readonly readOnly: boolean,
  ) {
    this.whenSynced = this.read().then(() => {
      if (personalBridge()?.pollChanges !== false)
        this.polling = setInterval(() => {
          void this.read().catch(failure);
        }, 1500);
      return this;
    });
    void this.whenSynced.catch(failure);
  }
  private async read() {
    if (this.closed) return;
    if (this.reading) return this.reading;
    const reading = this.exchange("readDocument", { id: this.canvasId });
    this.reading = reading;
    try {
      await reading;
    } finally {
      if (this.reading === reading) this.reading = undefined;
    }
  }
  async refresh() {
    // An earlier poll can have read before the command that the caller just ACKed.
    await this.reading;
    await this.read();
  }
  flush() {
    if (this.readOnly) return Promise.resolve();
    const next = this.flushing
      .catch(() => {})
      .then(async () => {
        if (this.closed) return;
        await this.exchange("saveDocument", {
          id: this.canvasId,
          state: encode(Y.encodeStateAsUpdate(this.doc)),
        });
      });
    this.flushing = next;
    return next;
  }
  async get(_key: string): Promise<unknown> {
    await this.whenSynced;
    return undefined;
  }
  private async exchange(
    action: "readDocument" | "saveDocument",
    payload: Record<string, unknown>,
  ) {
    let after = this.commandCursor;
    let saved = await desktopPersonalCall<PersonalOwnerSnapshot>(
      action,
      {
        ...payload,
        ...(after !== undefined ? { afterCommand: after } : {}),
      },
      this.projectSession,
    );
    while (!this.closed) {
      this.apply(saved);
      if (!saved.moreCommands) return;
      if (
        saved.commandCursor === undefined ||
        (after !== undefined && saved.commandCursor <= after)
      )
        throw new Error("개인 명령 이력을 이어서 읽을 수 없습니다.");
      after = saved.commandCursor;
      saved = await desktopPersonalCall<PersonalOwnerSnapshot>(
        "readDocument",
        {
          id: this.canvasId,
          afterCommand: after,
        },
        this.projectSession,
      );
    }
  }
  private apply(saved: PersonalOwnerSnapshot) {
    this.integrate(
      () => {
        if (this.closed) return;
        for (const command of saved.commandUpdates ?? []) {
          if (command.cursor <= (this.commandCursor ?? -1)) continue;
          this.command(decode(command.update), command.actor);
          this.commandCursor = command.cursor;
        }
        if (saved.commandCursor !== undefined)
          this.commandCursor = Math.max(
            this.commandCursor ?? 0,
            saved.commandCursor,
          );
        if (!saved.moreCommands) {
          if (saved.state) Y.applyUpdate(this.doc, decode(saved.state), this);
          if (saved.revision !== undefined)
            this.revision(
              String(saved.revision),
              saved.objects
                ? canvasDescription(
                    saved.objects.find(
                      (object) => object.id === "workanything-canvas-info",
                    ),
                  )
                : undefined,
            );
        }
      },
      (saved.state?.length * 4 || 0) +
        (saved.commandUpdates ?? []).reduce(
          (sum, command) => sum + command.update.length * 4,
          0,
        ),
    );
  }
  async set(_key: string, _value: unknown): Promise<unknown> {
    throw new Error("개인 저장 owner에는 별도 복구 기록이 없습니다.");
  }
  async destroy() {
    this.closed = true;
    clearInterval(this.polling);
    await this.flushing.catch(() => {});
  }
}

export function encode(data: Uint8Array): string {
  let result = "";
  for (let i = 0; i < data.length; i += 8192)
    result += String.fromCharCode(...data.subarray(i, i + 8192));
  return btoa(result);
}
export function decode(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
}

export function objectFromMap(map: Y.Map<unknown>): CanvasObject {
  return fitImageObject(map.toJSON() as CanvasObject);
}

export function sharedJson(value: unknown): unknown {
  if (value instanceof Y.AbstractType) return value;
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const result = new Y.Map<unknown>();
    for (const [key, child] of Object.entries(value))
      if (child !== undefined) result.set(key, sharedJson(child));
    return result;
  }
  return value;
}
export function sharedData(data: ObjectData): ObjectData {
  const previous = data.review;
  // Unknown legacy review values are preserved verbatim, including plugin fields.
  const known =
    previous &&
    typeof previous === "object" &&
    !Array.isArray(previous) &&
    (previous as ObjectData).namespace === "workanything.review.v1";
  if (previous !== undefined && !known) return data;
  const review = known ? (previous as ObjectData) : {};
  return {
    ...data,
    review: {
      ...review,
      namespace: "workanything.review.v1",
      comments: review.comments ?? {},
      votes: review.votes ?? {},
    },
  };
}
export function copiedData(data: ObjectData): ObjectData {
  const next = structuredClone(data),
    review = next.review as ObjectData | undefined;
  if (review?.namespace === "workanything.review.v1")
    next.review = {
      ...review,
      comments: {},
      votes: {},
      ...(Object.keys((review.comments as object) ?? {}).length ||
      Object.keys((review.votes as object) ?? {}).length
        ? {
            imported: {
              source: "copied-object",
              verified: false,
              comments: review.comments,
              votes: review.votes,
              previous: review.imported,
            },
          }
        : {}),
    };
  return next;
}
/** Patch existing shared keys, so an unrelated concurrent field is never replaced. */
export function reconcileShared(
  map: Y.Map<unknown>,
  patch: ObjectData,
  replace = false,
) {
  if (replace)
    for (const key of map.keys()) if (!(key in patch)) map.delete(key);
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) {
      map.delete(key);
      continue;
    }
    const current = map.get(key);
    if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      !(value instanceof Y.AbstractType)
    ) {
      if (current instanceof Y.Map)
        reconcileShared(current, value as ObjectData, replace);
      else map.set(key, sharedJson(value));
    } else if (JSON.stringify(current) !== JSON.stringify(value))
      map.set(key, sharedJson(value));
  }
}

function patchedData(
  current: ObjectData,
  patch: ObjectData,
  replace: boolean,
): ObjectData {
  const next: ObjectData = replace ? {} : { ...current };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete next[key];
    else if (value && typeof value === "object" && !Array.isArray(value))
      next[key] = patchedData(
        current[key] &&
          typeof current[key] === "object" &&
          !Array.isArray(current[key])
          ? (current[key] as ObjectData)
          : {},
        value as ObjectData,
        replace,
      );
    else next[key] = value;
  }
  return next;
}
function pluginContentData(data: ObjectData): ObjectData {
  const next = { ...data };
  if (
    (next.review as ObjectData | undefined)?.namespace ===
    "workanything.review.v1"
  )
    delete next.review;
  return next;
}
function sameJson(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object")
    return false;
  if (Array.isArray(left) || Array.isArray(right))
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((value, index) => sameJson(value, right[index]))
    );
  const a = left as ObjectData,
    b = right as ObjectData;
  return (
    Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every(
      (key) => Object.hasOwn(b, key) && sameJson(a[key], b[key]),
    )
  );
}

export function insertObject(doc: Y.Doc, value: CanvasObject): Y.Map<unknown> {
  const contextErrors = validateUiObject({
    kind: value.kind,
    data: sharedData(value.data),
  });
  if (contextErrors.length) throw Error(contextErrors.join("\n"));
  const map = new Y.Map<unknown>();
  for (const [key, val] of Object.entries(value))
    if (key !== "text" && val !== undefined)
      map.set(
        key,
        key === "data" ? sharedJson(sharedData(value.data)) : sharedJson(val),
      );
  map.set("text", new Y.Text(value.text));
  doc.getMap<Y.Map<unknown>>("objects").set(value.id, map);
  return map;
}

export class DocumentSession {
  readonly doc = new Y.Doc();
  readonly objects = this.doc.getMap<Y.Map<unknown>>("objects");
  readonly undoManager = new Y.UndoManager(this.objects, {
    trackedOrigins: new Set([LOCAL_ORIGIN, COMMAND_ORIGIN]),
    captureTimeout: 400,
  });
  readonly awareness = new Awareness(this.doc);
  private storage:
    DocumentPersistence | PersonalPersistence | DesktopPersonalPersistence;
  readonly personal: boolean;
  readonly storageName: string;
  private roleKey: string;
  private socket?: WebSocket;
  private disposed = false;
  private retry?: ReturnType<typeof setTimeout>;
  private heartbeat?: ReturnType<typeof setInterval>;
  private retryDelay = 600;
  private listeners = new Set<() => void>();
  private waiting = new Map<string, string>();
  private peers = new Map<string, Peer & { seen: number }>();
  private imageDimensions = new Map<string, ImageDimensions>();
  private serverClientId = "";
  private ready = false;
  private localViewOnly = false;
  private lastPresence = 0;
  private presenceTimer?: ReturnType<typeof setTimeout>;
  private localPresence: Partial<Peer> = {};
  private localVersion = 0;
  private localFailureVersion = 0;
  private lastDescription?: string;
  private localSaveTimer?: ReturnType<typeof setTimeout>;
  private storageOpenTimer?: ReturnType<typeof setTimeout>;
  private appliedFrame = 0;
  private permissionVersion = 0;
  private legacyChecked = false;
  private legacyMigrationError = "";
  private imeNeedsResync = false;
  private imeInbox = new ImeInbox<() => void>(
    (apply) => apply(),
    () => {
      this.imeNeedsResync = true;
      this.ready = false;
      cancelAnimationFrame(this.appliedFrame);
      const previous = this.socket;
      this.socket = undefined;
      previous?.close();
      this.patch({
        connection: "offline",
        error:
          "한글 조합 중 원격 변경 대기 한도에 도달했습니다. 입력을 마치거나 다른 곳에 초점을 옮기면 로컬 내용을 보존해 다시 연결합니다.",
      });
    },
    () => {
      if (this.personal && !this.disposed && !this.state.localStored)
        this.queueLocalSaveCheck();
      if (this.imeNeedsResync && !this.disposed) {
        this.imeNeedsResync = false;
        this.retryConnection();
      }
    },
  );
  private state: SessionStatus = {
    connection: "connecting",
    role: "viewer",
    revision: "",
    pending: 0,
    error: "",
    localReady: false,
    localStored: false,
    localError: "",
    objects: [],
    peers: [],
    undo: false,
    redo: false,
    recovery: [],
  };

  constructor(
    readonly canvasId: string,
    readonly auth: Auth,
  ) {
    this.personal = auth.scope === "personal";
    registerAuth(auth);
    this.storageName = this.personal
      ? personalDocumentName(canvasId)
      : `workanything.v2.${authScope(auth)}.${canvasId}`;
    this.roleKey = `workanything.role.v2.${authScope(auth)}.${canvasId}`;
    if (this.personal)
      this.state = {
        ...this.state,
        mode: "personal",
        role: auth.readOnly ? "viewer" : "admin",
        connection: "offline",
      };
    else this.state = { ...this.state, mode: "team" };
    this.storage = this.personal
      ? hasDesktopPersonalStore()
        ? new DesktopPersonalPersistence(
            canvasId,
            this.doc,
            this.storageFailure,
            (revision, description) => {
              this.patch({ revision });
              if (description !== undefined)
                this.publishDescription(description);
            },
            (apply, bytes) => {
              if (!this.imeInbox.receive(apply, bytes)) apply();
            },
            (update, actor) => {
              this.undoManager.stopCapturing();
              Y.applyUpdate(
                this.doc,
                update,
                actor === auth.user.id ? COMMAND_ORIGIN : REMOTE_ORIGIN,
              );
              this.undoManager.stopCapturing();
            },
            auth.projectSession ?? null,
            Boolean(auth.readOnly),
          )
        : new PersonalPersistence(
            this.storageName,
            this.doc,
            this.storageFailure,
          )
      : new IndexeddbPersistence(this.storageName, this.doc);
    let savedRole: string | null = null;
    try {
      savedRole = localStorage.getItem(this.roleKey);
    } catch {
      /* Role cache is optional. */
    }
    if (
      !auth.readOnly &&
      (savedRole === "admin" ||
        savedRole === "editor" ||
        savedRole === "viewer")
    )
      this.state = { ...this.state, role: savedRole };
    this.doc.on("update", this.onUpdate);
    this.objects.observeDeep(this.refreshObjects);
    this.undoManager.on("stack-item-added", this.refreshObjects);
    this.undoManager.on("stack-item-popped", this.refreshObjects);
    this.awareness.setLocalStateField("user", {
      name: auth.user.name,
      color: "#2559d6",
      colorLight: "#2559d630",
    });
    this.awareness.on("update", this.onAwareness);
    // y-indexeddb.whenSynced does not reject when opening IndexedDB fails.
    // Its public get() shares that open promise, so observe failure separately.
    void this.storage.get("workanything.health").catch(this.storageFailure);
    void this.storage
      .get("workanything.recovery.v1")
      .then((raw) => {
        const value: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
        if (this.disposed || !Array.isArray(value)) return;
        const valid = value.filter(
          (item): item is LocalRecovery =>
            item && typeof item.id === "string" && Array.isArray(item.objects),
        );
        const current = new Set(this.state.recovery.map((item) => item.id));
        this.patch({
          recovery: [
            ...valid.filter((item) => !current.has(item.id)),
            ...this.state.recovery,
          ].slice(-20),
        });
      })
      .catch(this.storageFailure);
    this.storageOpenTimer = setTimeout(() => {
      if (!this.state.localReady) this.storageFailure();
    }, 10000);
    void this.storage.whenSynced
      .then(() => {
        if (this.disposed) return;
        clearTimeout(this.storageOpenTimer);
        this.storage.db?.addEventListener("error", this.storageFailure);
        this.storage.db?.addEventListener("abort", this.storageFailure);
        this.patch({ localReady: true });
        this.queueLocalSaveCheck();
        this.refreshObjects();
        if (!this.personal) this.connect();
      })
      .catch(this.storageFailure);
    if (!this.personal) {
      window.addEventListener("online", this.reconnect);
      window.addEventListener("offline", this.disconnectOffline);
      this.heartbeat = setInterval(() => {
        const now = Date.now();
        for (const [id, peer] of this.peers)
          if (now - peer.seen > 35000) this.peers.delete(id);
        this.presence({}, true);
        this.patch({ peers: [...this.peers.values()] });
      }, 15000);
    }
  }

  subscribe = (callback: () => void) => {
    this.listeners.add(callback);
    return () => {
      this.listeners.delete(callback);
    };
  };
  snapshot = () => this.state;
  get editable() {
    return (
      !this.localViewOnly &&
      (this.state.role === "admin" || this.state.role === "editor")
    );
  }
  get viewOnly() {
    return this.localViewOnly;
  }
  setLocalViewOnly(value: boolean) {
    if (this.localViewOnly === value) return;
    this.localViewOnly = value;
    this.patch({});
  }
  private patch(patch: Partial<SessionStatus>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
  private cacheRole(role: string) {
    try {
      localStorage.setItem(this.roleKey, role);
    } catch {
      /* Role cache is optional. */
    }
  }
  private async migrateLegacyCache(allowed: () => boolean) {
    // Before endpoint selection existed, every request used this browser origin.
    // An external endpoint must never adopt that older, unscoped cache.
    if (
      this.personal ||
      normalizeServerUrl(this.auth.serverUrl) !== location.origin ||
      !allowed()
    )
      return;
    if (!indexedDB.databases || !this.storage.db) return;
    const marker = "workanything.legacy-cache-migrated.v1";
    if (await this.storage.get(marker)) return;
    const legacyName = `workanything.v1.${this.auth.user.id}.${this.canvasId}`;
    if (
      !(await indexedDB.databases()).some(
        (database) => database.name === legacyName,
      )
    )
      return;
    const legacy = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = indexedDB.open(legacyName);
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = () => reject(opening.error);
      opening.onblocked = () =>
        reject(new Error("기존 팀 캐시를 읽을 수 없습니다."));
    });
    let updates: Uint8Array[];
    try {
      updates = await new Promise<Uint8Array[]>((resolve, reject) => {
        const tx = legacy.transaction("updates", "readonly"),
          request = tx.objectStore("updates").getAll();
        tx.oncomplete = () => resolve(request.result);
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
    } finally {
      legacy.close();
    }
    if (!allowed() || this.disposed) return;
    const merged = Y.mergeUpdates(updates);
    const db = this.storage.db;
    if (!db) return;
    // Keep the original database. The new snapshot and migration receipt commit together.
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(["updates", "custom"], "readwrite");
      tx.objectStore("updates").add(merged);
      tx.objectStore("custom").put(legacyName, marker);
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
    if (allowed() && !this.disposed) {
      Y.applyUpdate(this.doc, merged, this.storage);
      if (this.state.localError) await this.retryStorage();
      this.legacyMigrationError = "";
    }
  }
  private applyRemote(update: Uint8Array, origin: unknown, revision: string) {
    const before = this.state.objects;
    Y.applyUpdate(this.doc, update, origin);
    const removed = before.filter(
      (object) =>
        !this.objects.has(object.id) ||
        this.objects.get(object.id)?.get("kind") !== object.kind,
    );
    if (!removed.length) return;
    const recovery = [
      ...this.state.recovery,
      {
        id: crypto.randomUUID(),
        observedAt: new Date().toISOString(),
        serverRevision: revision,
        objects: structuredClone(removed),
        reason: removed.some((object) => this.objects.has(object.id))
          ? ("kind-changed" as const)
          : ("removed" as const),
      },
    ].slice(-20);
    // This is an explicit device-only recovery copy, never a resurrection or
    // an upload. Retain bounded recent batches, including unknown object data.
    let size = new TextEncoder().encode(JSON.stringify(recovery)).byteLength;
    while (recovery.length > 1 && size > 32 * 1024 * 1024) {
      recovery.shift();
      size = new TextEncoder().encode(JSON.stringify(recovery)).byteLength;
    }
    this.patch({ recovery });
    void this.storeRecovery(recovery);
  }
  private async storeRecovery(recovery: LocalRecovery[]) {
    try {
      await this.storage.set(
        "workanything.recovery.v1",
        JSON.stringify(recovery),
      );
      // Observe the commit of the custom-store transaction as well.
      const db = this.storage.db;
      if (!db) throw new Error("IndexedDB unavailable");
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction("custom", "readonly");
        transaction.objectStore("custom").get("workanything.recovery.v1");
        transaction.oncomplete = () => resolve();
        transaction.onerror = transaction.onabort = () =>
          reject(transaction.error);
      });
    } catch {
      this.storageFailure();
    }
  }
  clearRecovery = () => {
    this.patch({ recovery: [] });
    void this.storeRecovery([]);
  };
  private refreshObjects = () =>
    this.patch({
      objects: [...this.objects.values()]
        .map((map) => {
          const object = objectFromMap(map);
          return fitImageObject(
            object,
            this.imageDimensions.get(imageSourceRef(object)),
          );
        })
        .sort((a, b) => a.z - b.z || a.id.localeCompare(b.id)),
      undo: this.undoManager.canUndo(),
      redo: this.undoManager.canRedo(),
    });

  private onUpdate = (update: Uint8Array, origin: unknown) => {
    if (origin !== this.storage) this.queueLocalSaveCheck();
    if (this.personal) return;
    if (
      origin === REMOTE_ORIGIN ||
      origin === COMMAND_ORIGIN ||
      origin === this.storage
    )
      return;
    // CodeMirror's binding uses its own origin, which is tracked by the shared UndoManager.
    if (
      origin !== LOCAL_ORIGIN &&
      origin !== HTML_PREVIEW_ORIGIN &&
      origin !== IMAGE_SIZE_ORIGIN &&
      origin !== this.undoManager &&
      !this.undoManager.trackedOrigins.has(origin)
    )
      return;
    const requestId = crypto.randomUUID();
    this.waiting.set(requestId, encode(update));
    this.patch({ pending: this.waiting.size });
    if (this.ready && this.editable)
      this.send({
        type: "update",
        update: encode(update),
        idempotencyKey: requestId,
      });
  };
  private storageFailure = () => {
    if (this.disposed) return;
    this.localFailureVersion++;
    this.patch({
      localStored: false,
      localError: this.personal
        ? "기기 저장 실패 · 현재 편집은 메모리에 남아 있습니다. 저장을 재시도하거나 첨부를 포함한 사본을 내보내세요."
        : "기기 저장 오류 · 서버 저장 상태를 확인하고 저장을 재시도하세요.",
    });
    // A failed local cache must not prevent online manual editing and saving.
    if (!this.personal) this.connect();
  };
  reportStorageFailure = (error?: unknown) => {
    this.storageFailure();
    if (error instanceof Error && error.message)
      this.patch({ localError: `기기 저장 실패 · ${error.message}` });
  };
  private description() {
    const info = this.objects.get("workanything-canvas-info");
    return info?.get("text") instanceof Y.Text
      ? canvasDescription(objectFromMap(info))
      : "";
  }
  private publishDescription(description: string) {
    if (this.disposed || this.lastDescription === description) return;
    this.lastDescription = description;
    window.dispatchEvent(
      new CustomEvent("workanything-personal-canvas-metadata", {
        detail: { id: this.canvasId, description },
      }),
    );
  }
  private async projectDescription(description: string) {
    if (!this.personal) return;
    await updatePersonalCanvasDescription(this.canvasId, description);
    this.publishDescription(description);
  }
  /** Retry writes of the full current CRDT without discarding in-memory edits. */
  retryStorage = async () => {
    if (this.disposed) return;
    const version = this.localVersion,
      failureVersion = this.localFailureVersion;
    const committed = () =>
      this.patch({
        localReady: true,
        localStored:
          version === this.localVersion &&
          failureVersion === this.localFailureVersion,
        localError:
          failureVersion === this.localFailureVersion
            ? ""
            : this.state.localError,
      });
    try {
      if (this.storage instanceof DesktopPersonalPersistence) {
        await this.storage.flush();
        committed();
        return;
      }
      if (
        this.personal &&
        !(await listPersonalCanvases()).some(
          (canvas) => canvas.id === this.canvasId,
        )
      )
        throw new Error(
          "삭제되었거나 복구되지 않은 개인 문서입니다. 현재 메모리 내용을 내보내고 개인 문서함에서 다시 여세요.",
        );
      if (!this.storage.db && this.personal) {
        void this.storage.destroy().catch(() => {});
        this.storage = new PersonalPersistence(
          this.storageName,
          this.doc,
          this.storageFailure,
        );
        await this.storage.whenSynced;
      }
      await this.storage.get("workanything.health");
      const db = this.storage.db;
      if (!db) throw new Error("IndexedDB unavailable");
      const description = this.description();
      if (this.storage instanceof PersonalPersistence)
        await this.storage.checkpoint();
      else
        await new Promise<void>((resolve, reject) => {
          const transaction = db.transaction("updates", "readwrite");
          transaction
            .objectStore("updates")
            .add(Y.encodeStateAsUpdate(this.doc));
          transaction.oncomplete = () => resolve();
          transaction.onerror = transaction.onabort = () =>
            reject(transaction.error);
        });
      await this.projectDescription(description);
      committed();
    } catch (error) {
      this.storageFailure();
      throw error;
    }
  };
  flushLocal = async () => {
    if (this.imeInbox.held)
      throw Error("입력 중인 내용을 확정한 뒤 저장하세요.");
    clearTimeout(this.localSaveTimer);
    await this.retryStorage();
  };
  refreshPersonal = async () => {
    if (!this.disposed && this.storage instanceof DesktopPersonalPersistence)
      await this.storage.refresh();
  };
  private queueLocalSaveCheck() {
    const version = ++this.localVersion;
    this.patch({ localStored: false });
    clearTimeout(this.localSaveTimer);
    this.localSaveTimer = setTimeout(() => {
      if (this.personal && this.imeInbox.held) return;
      if (this.storage instanceof PersonalPersistence) {
        void this.retryStorage().catch(this.storageFailure);
        return;
      }
      if (this.storage instanceof DesktopPersonalPersistence) {
        void this.storage
          .flush()
          .then(() => {
            if (!this.disposed && version === this.localVersion)
              this.patch({ localStored: !this.state.localError });
          })
          .catch(this.storageFailure);
        return;
      }
      const db = this.storage.db;
      if (!db || this.disposed || this.state.localError) return;
      try {
        // The provider enqueues its write before this listener. A later read
        // transaction on the same store cannot finish before that write commits.
        // Await transaction completion, not a request's success or whenSynced.
        const transaction = db.transaction("updates", "readonly");
        transaction.objectStore("updates").count();
        transaction.oncomplete = () => {
          if (
            !this.disposed &&
            version === this.localVersion &&
            !this.state.localError
          )
            void this.projectDescription(this.description())
              .then(() => {
                if (
                  !this.disposed &&
                  version === this.localVersion &&
                  !this.state.localError
                )
                  this.patch({ localStored: true });
              })
              .catch(this.storageFailure);
        };
        transaction.onerror = transaction.onabort = this.storageFailure;
      } catch {
        this.storageFailure();
      }
    }, 80);
  }
  private reportApplied() {
    cancelAnimationFrame(this.appliedFrame);
    // Report after the document update and a paint opportunity. This is a peer
    // acknowledgement, not proof that a human read the canvas.
    this.appliedFrame = requestAnimationFrame(() => {
      this.appliedFrame = requestAnimationFrame(() => {
        if (!this.disposed && this.ready && !this.imeInbox.held)
          this.presence({ appliedRevision: this.state.revision }, true);
      });
    });
  }
  private onAwareness = (
    {
      added,
      updated,
      removed,
    }: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ) => {
    if (origin === REMOTE_ORIGIN) return;
    const clients = added.concat(updated, removed);
    if (clients.length && this.ready)
      this.send({
        type: "presence",
        clientId: this.doc.clientID,
        awareness: encode(encodeAwarenessUpdate(this.awareness, clients)),
      });
  };
  private send(value: unknown) {
    if (this.socket?.readyState === WebSocket.OPEN)
      this.socket.send(JSON.stringify(value));
  }
  private reconnect = () => {
    if (
      this.state.connection !== "online" &&
      this.state.connection !== "denied"
    )
      this.connect();
  };
  private disconnectOffline = () => {
    this.ready = false;
    this.patch({ connection: "offline" });
    this.socket?.close();
  };
  retryConnection = () => {
    if (this.disposed) return;
    if (this.personal) {
      void this.retryStorage().catch(() => {});
      return;
    }
    this.legacyChecked = false;
    this.legacyMigrationError = "";
    clearTimeout(this.retry);
    this.ready = false;
    const previous = this.socket;
    this.socket = undefined;
    if (previous) {
      // Retain the local CRDT and undo history, but create a new authenticated
      // state-vector exchange even when a rejected update left the socket open.
      // Old socket callbacks must not mark the replacement connection offline.
      previous.onopen =
        previous.onmessage =
        previous.onclose =
        previous.onerror =
          null;
      previous.close();
    }
    this.patch({ connection: "connecting", error: "" });
    this.connect();
  };
  beginComposition(owner: symbol, active: () => boolean) {
    if (!this.disposed) this.imeInbox.begin(owner, active);
  }
  endComposition(owner: symbol, destroyed = false) {
    if (!this.disposed) this.imeInbox.end(owner, destroyed);
  }
  private connect() {
    if (this.personal) return;
    if (this.imeNeedsResync && this.imeInbox.held) return;
    // OS online heuristics can be false while the local self-hosted server is
    // reachable. The authenticated socket, not navigator.onLine, decides this.
    if (
      this.disposed ||
      this.socket?.readyState === WebSocket.OPEN ||
      this.socket?.readyState === WebSocket.CONNECTING
    )
      return;
    clearTimeout(this.retry);
    const endpoint = new URL(normalizeServerUrl(this.auth.serverUrl));
    const protocol = endpoint.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(
      `${protocol}//${endpoint.host}/api/canvases/${this.canvasId}/ws`,
    );
    this.socket = socket;
    socket.onopen = () => {
      if (this.socket === socket)
        this.send({ type: "auth", token: this.auth.token });
    };
    socket.onmessage = (event) => {
      if (this.socket !== socket || this.disposed) return;
      try {
        const raw = event.data as string;
        const message = JSON.parse(raw);
        const permissionVersion = this.permissionVersion;
        const apply = () => {
          if (
            this.socket !== socket ||
            this.disposed ||
            this.state.connection === "denied"
          )
            return;
          try {
            if (message.type === "sync" && !this.legacyChecked) {
              this.legacyChecked = true;
              const allowed = () =>
                this.socket === socket &&
                !this.disposed &&
                permissionVersion === this.permissionVersion &&
                (message.role === "admin" || message.role === "editor");
              void this.migrateLegacyCache(allowed)
                .catch(() => {
                  this.legacyMigrationError =
                    "기존 팀 캐시 이행에 실패했습니다. 원본 캐시는 보존되어 있습니다. 같은 서버에 다시 로그인하거나 다시 연결해 재시도하세요.";
                  this.patch({
                    error: this.legacyMigrationError,
                  });
                })
                .then(apply);
              return;
            }
            if (message.type === "sync") {
              const role =
                permissionVersion === this.permissionVersion
                  ? message.role
                  : this.state.role;
              this.serverClientId = message.clientId;
              // Offline clients can miss leave events. A new connection discovers
              // currently active peers again instead of showing stale sessions twice.
              this.peers.clear();
              const remote = new Y.Doc();
              Y.applyUpdate(remote, decode(message.state));
              const vector = Y.encodeStateVector(remote);
              this.applyRemote(
                decode(message.state),
                REMOTE_ORIGIN,
                message.revision,
              );
              const diff = Y.encodeStateAsUpdate(this.doc, vector);
              remote.destroy();
              this.ready = true;
              this.retryDelay = 600;
              this.patch({
                connection: "online",
                role,
                revision: message.revision,
                error: this.legacyMigrationError,
                peers: [],
              });
              this.cacheRole(role);
              // Reconnects use a CRDT differential, preserving edits already stored in IndexedDB.
              if (this.editable && diff.length > 2) {
                this.waiting.clear();
                const id = crypto.randomUUID();
                this.waiting.set(id, encode(diff));
                this.send({
                  type: "update",
                  update: encode(diff),
                  idempotencyKey: id,
                });
              } else if (diff.length <= 2) this.waiting.clear();
              this.patch({ pending: this.waiting.size });
              this.presence({}, true);
              this.reportApplied();
            } else if (message.type === "update") {
              if (message.command && message.actor === this.auth.user.id)
                this.undoManager.stopCapturing();
              this.applyRemote(
                decode(message.update),
                message.command && message.actor === this.auth.user.id
                  ? COMMAND_ORIGIN
                  : REMOTE_ORIGIN,
                message.revision,
              );
              if (message.command && message.actor === this.auth.user.id)
                this.undoManager.stopCapturing();
              this.patch({ revision: message.revision });
              this.reportApplied();
            } else if (message.type === "ack") {
              this.waiting.delete(message.requestId);
              this.patch({
                revision: message.revision,
                pending: this.waiting.size,
              });
              this.reportApplied();
            } else if (message.type === "presence") {
              if (message.clientId !== this.serverClientId && message.userId) {
                const newPeer =
                  !message.left && !this.peers.has(message.clientId);
                if (message.left) this.peers.delete(message.clientId);
                else
                  this.peers.set(message.clientId, {
                    ...this.peers.get(message.clientId),
                    ...message,
                    seen: Date.now(),
                  });
                if (message.awareness)
                  applyAwarenessUpdate(
                    this.awareness,
                    decode(message.awareness),
                    REMOTE_ORIGIN,
                  );
                this.patch({ peers: [...this.peers.values()] });
                if (newPeer) this.presence({}, true);
              }
            } else if (message.type === "role") {
              this.permissionVersion++;
              this.patch({ role: message.role });
              this.cacheRole(message.role);
            } else if (message.type === "plugins") {
              window.dispatchEvent(new Event("workanything:plugins-changed"));
            } else if (message.type === "error") {
              const denied =
                /denied|forbidden|revoked|unauthorized|unauthenticated|not_authorized|permission/i.test(
                  message.code ?? "",
                );
              this.patch({
                error:
                  message.code === "VALIDATION_FAILED"
                    ? `${message.message} · 서버에 반영되지 않은 변경은 이 기기에 남아 있습니다. 실행 취소하거나 내용을 수정한 뒤 다시 연결하세요.`
                    : message.message,
                ...(denied
                  ? { connection: "denied" as const, role: "viewer" as const }
                  : {}),
              });
              if (denied) {
                this.permissionVersion++;
                this.imeInbox.discard();
                cancelAnimationFrame(this.appliedFrame);
                this.cacheRole("viewer");
                this.ready = false;
                socket.close();
              }
            }
          } catch {
            this.patch({
              error:
                "서버의 동기화 메시지를 처리할 수 없습니다. 다시 연결해 주세요.",
            });
          }
        };
        if (
          ["sync", "update", "ack", "presence"].includes(message.type) &&
          this.imeInbox.receive(apply, raw.length * 4)
        )
          return;
        apply();
      } catch {
        this.patch({
          error:
            "서버의 동기화 메시지를 처리할 수 없습니다. 다시 연결해 주세요.",
        });
      }
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.imeInbox.discard();
      this.ready = false;
      if (this.disposed || this.state.connection === "denied") return;
      this.patch({ connection: "offline" });
      this.retry = setTimeout(() => this.connect(), this.retryDelay);
      this.retryDelay = Math.min(this.retryDelay * 1.7, 10000);
    };
    socket.onerror = () => {
      if (this.socket === socket) socket.close();
    };
  }

  presence(patch: Partial<Peer>, force = false) {
    if (this.disposed || this.personal) return;
    this.localPresence = { ...this.localPresence, ...patch };
    if (!force && Date.now() - this.lastPresence < 40) {
      // Coalesce bursts, but always deliver the final cursor/selection/camera.
      // Waiting for the 15-second heartbeat leaves followers on stale state.
      if (!this.presenceTimer)
        this.presenceTimer = setTimeout(
          () => {
            this.presenceTimer = undefined;
            this.presence({}, true);
          },
          40 - (Date.now() - this.lastPresence),
        );
      return;
    }
    clearTimeout(this.presenceTimer);
    this.presenceTimer = undefined;
    this.lastPresence = Date.now();
    this.send({
      type: "presence",
      clientId: this.doc.clientID,
      ...this.localPresence,
    });
  }
  transact(action: () => void) {
    if (this.editable) this.doc.transact(action, LOCAL_ORIGIN);
  }
  update(id: string, patch: Partial<CanvasObject>): void | Promise<void> {
    const current = this.objects.get(id);
    if (
      current &&
      (patch.kind ?? current.get("kind")) === "image" &&
      (patch.data !== undefined || patch.kind !== undefined)
    ) {
      const old = objectFromMap(current);
      const next = {
        ...old,
        ...patch,
        data: patch.data ? patchedData(old.data, patch.data, false) : old.data,
      };
      if (needsImageInput(next, old))
        return this.prepareImage(next, old).then(async (prepared) => {
          if (
            !this.objects.has(id) ||
            !sameJson(objectFromMap(this.objects.get(id)!), old)
          )
            throw Error(
              "이미지 저장 중 오브젝트가 변경되었습니다. 현재 값을 확인하고 다시 시도하세요.",
            );
          this.undoManager.stopCapturing();
          try {
            // Re-enter the normal UI/extension validation with stored refs.
            await this.update(id, { ...patch, data: prepared.data });
          } finally {
            this.undoManager.stopCapturing();
          }
        });
    }
    if (
      current &&
      (["ui-screen", "ui-design"].includes(String(current.get("kind"))) ||
        ["ui-screen", "ui-design"].includes(patch.kind ?? ""))
    ) {
      const old = objectFromMap(current),
        hasData = Object.hasOwn(patch, "data");
      if (
        hasData &&
        (!patch.data ||
          typeof patch.data !== "object" ||
          Array.isArray(patch.data))
      )
        throw Error("오브젝트 데이터 형식을 확인하세요.");
      const errors = validateUiObject({
        kind: patch.kind ?? old.kind,
        data: hasData ? patchedData(old.data, patch.data!, false) : old.data,
      });
      if (errors.length) throw Error(errors.join("\n"));
    }
    if (
      this.personal &&
      current &&
      String(current.get("kind")).startsWith("plugin:")
    ) {
      const old = objectFromMap(current),
        hasData = Object.hasOwn(patch, "data");
      if (
        hasData &&
        (!patch.data ||
          typeof patch.data !== "object" ||
          Array.isArray(patch.data))
      )
        throw new Error(
          "미설치·알 수 없는 확장의 고유 데이터는 읽기 전용입니다.",
        );
      const data = hasData
        ? patchedData(old.data, patch.data!, false)
        : old.data;
      if (
        (Object.hasOwn(patch, "kind") && patch.kind !== old.kind) ||
        (Object.hasOwn(patch, "contentVersion") &&
          patch.contentVersion !== old.contentVersion) ||
        (Object.hasOwn(patch, "text") && patch.text !== old.text) ||
        !sameJson(pluginContentData(old.data), pluginContentData(data))
      ) {
        if (!personalPluginAvailable(old))
          throw new Error(
            "미설치·알 수 없는 확장의 본문과 고유 데이터는 읽기 전용입니다. 위치·크기·공통 주석은 편집할 수 있습니다.",
          );
        return validatePersonalPluginMutation(this, old, {
          ...old,
          ...patch,
          data,
        }).then(() => this.applyObjectPatch(id, patch));
      }
    }
    this.applyObjectPatch(id, patch);
  }
  private applyObjectPatch(id: string, patch: Partial<CanvasObject>) {
    const current = this.objects.get(id);
    if (current && (patch.kind ?? current.get("kind")) === "image") {
      const old = objectFromMap(current);
      const next = {
        ...old,
        ...patch,
        data: patch.data ? patchedData(old.data, patch.data, false) : old.data,
      };
      const ratio = imageAspectRatio(
        next,
        this.imageDimensions.get(imageSourceRef(next)),
      );
      if (ratio) {
        const width =
          patch.height !== undefined && patch.width === undefined
            ? patch.height * ratio
            : next.width;
        patch = { ...patch, width, height: width / ratio };
      }
    }
    this.transact(() => {
      const map = this.objects.get(id);
      if (map)
        for (const [key, value] of Object.entries(patch))
          if (key !== "text") {
            if (key === "data" && value && typeof value === "object") {
              const current = map.get("data");
              if (current instanceof Y.Map)
                reconcileShared(current, value as ObjectData);
              else
                map.set(
                  "data",
                  sharedJson(
                    sharedData({
                      ...(current as ObjectData),
                      ...(value as ObjectData),
                    }),
                  ),
                );
            } else
              value === undefined
                ? map.delete(key)
                : map.set(key, sharedJson(value));
          }
    });
  }
  /** Intrinsic image size is display metadata, never a user undo step. */
  observeImageDimensions(id: string, sourceUrl: string, size: ImageDimensions) {
    const map = this.objects.get(id);
    if (
      this.disposed ||
      !map ||
      map.get("kind") !== "image" ||
      !Number.isFinite(size.width) ||
      !Number.isFinite(size.height) ||
      size.width <= 0 ||
      size.height <= 0
    )
      return;
    const object = objectFromMap(map);
    if (imageSourceRef(object) !== sourceUrl) return;
    const previous = this.imageDimensions.get(sourceUrl);
    this.imageDimensions.set(sourceUrl, size);
    const stored = object.data.imageSize as
      (ImageDimensions & { sourceUrl: string }) | undefined;
    if (
      this.editable &&
      !this.viewOnly &&
      !isImageDataUrl(sourceUrl) &&
      !object.data.locked &&
      (stored?.sourceUrl !== sourceUrl ||
        stored.width !== size.width ||
        stored.height !== size.height)
    ) {
      this.doc.transact(() => {
        const data = map.get("data");
        const imageSize = { sourceUrl, ...size };
        if (data instanceof Y.Map) reconcileShared(data, { imageSize });
        else map.set("data", sharedJson({ ...object.data, imageSize }));
        map.set("height", fitImageObject(object, size).height);
      }, IMAGE_SIZE_ORIGIN);
    } else if (
      previous?.width !== size.width ||
      previous?.height !== size.height
    )
      this.refreshObjects();
  }
  /** Generated HTML covers sync and persist without adding a user undo step. */
  updateGeneratedHtmlPreview(
    id: string,
    source: string,
    preview: { version: 1; url: string; sourceHash: string },
  ) {
    const object = this.objects.get(id);
    if (
      this.disposed ||
      !this.editable ||
      this.viewOnly ||
      !object ||
      object.get("kind") !== "html" ||
      String(object.get("text")) !== source ||
      preview.version !== 1 ||
      !/^[a-f0-9]{64}$/.test(preview.sourceHash) ||
      !/^(?:personal-asset:[a-f0-9-]{36}|\/api\/assets\/[a-zA-Z0-9-]+)$/.test(
        preview.url,
      )
    )
      throw Error("HTML 프리뷰를 저장할 수 없는 문서 상태입니다.");
    this.doc.transact(() => {
      const data = object.get("data");
      if (data instanceof Y.Map)
        reconcileShared(data, { htmlPreview: preview });
      else
        object.set(
          "data",
          sharedJson({ ...(data as ObjectData), htmlPreview: preview }),
        );
    }, HTML_PREVIEW_ORIGIN);
  }
  replaceData(id: string, data: ObjectData): void | Promise<void> {
    const map = this.objects.get(id);
    if (!map) return;
    const oldImage = objectFromMap(map);
    if (needsImageInput({ ...oldImage, data }, oldImage))
      return this.prepareImage({ ...oldImage, data }, oldImage).then(
        (prepared) => {
          if (
            !this.objects.has(id) ||
            !sameJson(objectFromMap(this.objects.get(id)!), oldImage)
          )
            throw Error(
              "이미지 저장 중 오브젝트가 변경되었습니다. 다시 확인하세요.",
            );
          return this.replaceData(id, prepared.data);
        },
      );
    const previous = map.get("data"),
      previousJson =
        previous instanceof Y.Map
          ? previous.toJSON()
          : (previous as ObjectData);
    const next = sharedData({
      ...data,
      review: data.review ?? previousJson?.review,
    });
    const contextErrors = validateUiObject({
      kind: String(map.get("kind")),
      data: next,
    });
    if (contextErrors.length) throw Error(contextErrors.join("\n"));
    const apply = () =>
      this.transact(() => {
        const current = this.objects.get(id);
        if (!current) return;
        const target = current.get("data");
        if (target instanceof Y.Map) reconcileShared(target, next, true);
        else current.set("data", sharedJson(next));
        if (current.get("kind") === "image") {
          const object = objectFromMap(current);
          current.set(
            "height",
            fitImageObject(
              object,
              this.imageDimensions.get(imageSourceRef(object)),
            ).height,
          );
        }
      });
    if (
      this.personal &&
      String(map.get("kind")).startsWith("plugin:") &&
      !sameJson(pluginContentData(previousJson ?? {}), pluginContentData(next))
    ) {
      const old = objectFromMap(map);
      if (!personalPluginAvailable(old))
        throw new Error(
          "미설치·알 수 없는 확장의 본문과 고유 데이터는 읽기 전용입니다. 위치·크기·공통 주석은 편집할 수 있습니다.",
        );
      return validatePersonalPluginMutation(this, old, {
        ...old,
        data: next,
      }).then(apply);
    }
    apply();
  }
  async prepareImage(
    value: CanvasObject,
    before?: CanvasObject,
    fitIn?: { width: number; height: number },
  ): Promise<CanvasObject> {
    if (!needsImageInput(value, before)) return value;
    if (this.disposed || !this.editable || this.viewOnly)
      throw Error("이미지를 저장할 편집 권한이 필요합니다.");
    const permission = this.permissionVersion;
    const project = this.personal
      ? ""
      : (
          await api<{ projectId: string }>(
            `/canvases/${this.canvasId}`,
            this.auth.token,
          )
        ).projectId;
    const prepared = await prepareImageInput(
      value,
      async (blob) => {
        if (
          this.disposed ||
          !this.editable ||
          this.viewOnly ||
          permission !== this.permissionVersion
        )
          throw Error("문서 상태가 변경되어 이미지 저장을 취소했습니다.");
        return (await uploadSessionAsset(blob, "image", this, project, true))
          .url;
      },
      before,
      fitIn,
    );
    if (
      this.disposed ||
      !this.editable ||
      this.viewOnly ||
      permission !== this.permissionVersion
    )
      throw Error("문서 상태가 변경되어 이미지 적용을 취소했습니다.");
    return prepared;
  }
  add(value: CanvasObject): void | Promise<void> {
    if (needsImageInput(value))
      return this.prepareImage(value).then((prepared) => {
        if (this.objects.has(value.id))
          throw Error("이미 존재하는 오브젝트 ID입니다.");
        this.add(prepared);
      });
    this.undoManager.stopCapturing();
    this.transact(() => insertObject(this.doc, value));
    this.undoManager.stopCapturing();
  }
  remove(ids: string[]) {
    this.undoManager.stopCapturing();
    this.transact(() => {
      for (const id of ids) this.objects.delete(id);
    });
    this.undoManager.stopCapturing();
  }
  undo = () => {
    if (this.editable) {
      this.undoManager.undo();
      this.refreshObjects();
    }
  };
  redo = () => {
    if (this.editable) {
      this.undoManager.redo();
      this.refreshObjects();
    }
  };
  destroy() {
    this.disposed = true;
    this.imeInbox.destroy();
    clearTimeout(this.retry);
    clearTimeout(this.presenceTimer);
    clearTimeout(this.localSaveTimer);
    clearTimeout(this.storageOpenTimer);
    cancelAnimationFrame(this.appliedFrame);
    clearInterval(this.heartbeat);
    window.removeEventListener("online", this.reconnect);
    window.removeEventListener("offline", this.disconnectOffline);
    this.socket?.close();
    this.awareness.destroy();
    this.undoManager.destroy();
    this.storage.db?.removeEventListener("error", this.storageFailure);
    this.storage.db?.removeEventListener("abort", this.storageFailure);
    void this.storage.destroy().catch(() => {});
    this.doc.destroy();
  }
}
