import { api, ApiError, authScope } from "./api";
import type { DocumentSession } from "./document";
import {
  getPersonalTransfer,
  setPersonalTransfer,
  deletePersonalTransfer,
} from "./personalStore";
import {
  addIdeFiles,
  createIdeFile,
  ideDigest,
  ideMediaType,
  ideFiles,
  readIdeFile,
  readIdeProject,
  validIdePath,
  IDE_TEXT_LIMIT,
} from "./canvasIde";
import { uploadAsset } from "./importExport";
import {
  base64Bytes,
  bytesBase64,
  captureManagedCheckout,
  checkoutBindingIdentity,
  checkoutBytes,
  checkoutPrivateKey,
  checkoutRefusalCode,
  decodeCheckoutSaved,
  managedCheckoutCurrent,
  reviewCurrent,
  validWorkspaceId,
  CHECKOUT_NAMESPACE,
  CHECKOUT_LIMITS,
  type CheckoutBinding,
  type CheckoutDiskFile,
  type CheckoutGitContext,
  type CheckoutReceipt,
  type CheckoutReview,
  type CheckoutSaved,
} from "./canvasIdeCheckout";

export type CheckoutCapabilities = {
  enabled: boolean;
  deviceOwned: boolean;
  localOwner: boolean;
  hostId: string;
  os?: string;
};
export type CheckoutEntry = {
  name: string;
  directory: boolean;
  symlink: boolean;
};
export type CheckoutGit = {
  view: string;
  target?: string;
  output: string;
  base: string | null;
  head: string | null;
  observedHead: string | null;
  capturedAtUnixSeconds: number;
  truncated: boolean;
  runtimeOnly: boolean;
};
export type CheckoutState = {
  loaded: boolean;
  connected: boolean;
  busy: boolean;
  binding: CheckoutBinding | null;
  capabilities: CheckoutCapabilities | null;
  workspaces: string[];
  directory: string;
  entries: CheckoutEntry[];
  disk: CheckoutDiskFile | null;
  reviews: CheckoutReview[];
  receipts: CheckoutReceipt[];
  git: CheckoutGit | null;
  message: string;
  error: string;
  storageBlocked: boolean;
};
export type CheckoutTransport = <T>(
  path: string,
  method?: string,
  body?: unknown,
) => Promise<T>;
export type CheckoutStorage = {
  get: (key: string) => Promise<unknown>;
  put: (key: string, value: unknown) => Promise<void>;
  remove: (key: string) => Promise<void>;
};
const privateStorage: CheckoutStorage = {
  get: getPersonalTransfer,
  put: setPersonalTransfer,
  remove: deletePersonalTransfer,
};
const clients = new WeakMap<
  DocumentSession,
  Map<string, CanvasIdeCheckoutStore>
>();
export function checkoutStore(
  session: DocumentSession,
  projectId: string,
): CanvasIdeCheckoutStore {
  let group = clients.get(session);
  if (!group) {
    group = new Map();
    clients.set(session, group);
  }
  let client = group.get(projectId);
  if (!client) {
    client = new CanvasIdeCheckoutStore(session, projectId);
    group.set(projectId, client);
  }
  return client;
}
const message = (error: unknown) =>
  error instanceof Error
    ? error.message
    : "checkout 요청을 완료하지 못했습니다.";
export class CanvasIdeCheckoutStore {
  private state: CheckoutState = {
    loaded: false,
    connected: false,
    busy: false,
    binding: null,
    capabilities: null,
    workspaces: [],
    directory: "",
    entries: [],
    disk: null,
    reviews: [],
    receipts: [],
    git: null,
    message: "연결하지 않음 · 파일에 접근하지 않았습니다.",
    error: "",
    storageBlocked: false,
  };
  private listeners = new Set<() => void>();
  private generation = 0;
  private references = 0;
  private unsubscribe?: () => void;
  private restoreTask?: Promise<void>;
  private storageQueue: Promise<void> = Promise.resolve();
  private applying = false;
  private editingReview = false;
  private blockedReason: "read" | "decode" | "write" | undefined;
  private originalSaved: unknown;
  readonly key: string;
  readonly root: string;
  readonly transport: CheckoutTransport;
  readonly subscribe = (callback: () => void) => {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  };
  readonly snapshot = () => this.state;
  constructor(
    readonly session: DocumentSession,
    readonly projectId: string,
    transport?: CheckoutTransport,
    private storage: CheckoutStorage = privateStorage,
  ) {
    this.key = checkoutPrivateKey(session, projectId);
    this.root = `/canvases/${session.canvasId}/runtime`;
    this.transport =
      transport ??
      (<T>(path: string, method = "GET", body?: unknown) =>
        api<T>(path, session.auth.token, method, body, session.auth.serverUrl));
  }
  private patch(value: Partial<CheckoutState>) {
    this.state = { ...this.state, ...value };
    for (const listener of this.listeners) listener();
  }
  acquire() {
    this.references++;
    if (this.references === 1)
      this.unsubscribe = this.session.subscribe(() => {
        if (
          !this.session.editable ||
          !readIdeProject(
            this.session
              .snapshot()
              .objects.find((item) => item.id === this.projectId),
          )
        )
          this.disconnect(
            "권한·프로젝트 변경으로 연결을 중지했습니다. 검토 원문과 영수증은 이 기기에 보존됩니다.",
          );
      });
    void this.restore();
    return () => {
      if (--this.references === 0) {
        this.unsubscribe?.();
        this.unsubscribe = undefined;
        this.disconnect(
          "checkout 패널을 닫았습니다. 다시 파일에 접근하려면 명시적으로 연결하세요.",
        );
      }
    };
  }
  async restore() {
    if (this.state.loaded) return;
    if (this.restoreTask) return this.restoreTask;
    this.restoreTask = (async () => {
      try {
        this.blockedReason = "read";
        const value = await this.storage.get(this.key);
        this.originalSaved = value;
        if (value === null) {
          this.blockedReason = undefined;
          this.patch({ loaded: true, storageBlocked: false });
          return;
        }
        this.blockedReason = "decode";
        const saved = await decodeCheckoutSaved(
          value,
          this.session,
          this.projectId,
        );
        this.blockedReason = undefined;
        this.patch({
          loaded: true,
          storageBlocked: false,
          binding: saved.binding ?? null,
          reviews: saved.reviews,
          receipts: saved.receipts,
          message:
            "이전 연결·검토 기록을 복원했습니다. 기기·폴더 접근은 다시 승인해야 합니다.",
        });
      } catch (error) {
        this.patch({
          loaded: true,
          storageBlocked: true,
          error: message(error),
        });
      }
    })();
    return this.restoreTask;
  }
  private saved(
    reviews = this.state.reviews,
    receipts = this.state.receipts,
    binding = this.state.binding,
  ): CheckoutSaved {
    // Display strings are derived from exact bytes; do not duplicate them in the private store.
    return {
      namespace: CHECKOUT_NAMESPACE,
      version: 1,
      ...(binding ? { binding } : {}),
      reviews: reviews.map((review) => ({
        ...review,
        source: { ...review.source, text: undefined },
        disk: review.disk ? { ...review.disk, text: undefined } : null,
      })),
      receipts,
    };
  }
  private async persist(value: CheckoutSaved) {
    if (this.state.storageBlocked)
      throw Error(
        "기존 개인 복구 기록을 읽거나 저장하지 못했습니다. 파일 반영을 중지했습니다. 원문을 내보낸 뒤 기록 저장소를 확인하세요.",
      );
    if (
      new TextEncoder().encode(JSON.stringify(value)).length >
      CHECKOUT_LIMITS.recoveryBytes
    )
      throw Error(
        "개인 검토 원문은 합계 16MiB까지 보관합니다. 기존 기록을 내보내고 정리하세요.",
      );
    const work = this.storageQueue
      .catch(() => {})
      .then(() => this.storage.put(this.key, value));
    this.storageQueue = work;
    try {
      await work;
      this.blockedReason = undefined;
    } catch (error) {
      this.blockedReason = "write";
      this.patch({
        storageBlocked: true,
        error:
          "개인 검토 원문·영수증 저장에 실패했습니다. 다음 파일 반영을 중지했습니다. " +
          message(error),
      });
      throw error;
    }
  }
  exportPrivate() {
    return this.saved();
  }
  exportOriginalPrivate() {
    return this.originalSaved ?? this.saved();
  }
  async retryStorage() {
    const epoch = this.beginReviewEdit();
    try {
      if (this.blockedReason === "read" || this.blockedReason === "decode") {
        this.restoreTask = undefined;
        this.patch({ loaded: false, error: "" });
        await this.restore();
        return;
      }
      try {
        this.patch({ storageBlocked: false, error: "" });
        await this.persist(this.saved());
      } catch (error) {
        this.patch({ storageBlocked: true, error: message(error) });
        throw error;
      }
    } finally {
      this.endReviewEdit(epoch);
    }
  }
  async clearPrivate() {
    const epoch = this.beginReviewEdit();
    try {
      await this.storage.remove(this.key);
      this.blockedReason = undefined;
      this.originalSaved = null;
      this.disconnect();
      this.patch({
        binding: null,
        reviews: [],
        receipts: [],
        storageBlocked: false,
        error: "",
        message:
          "이 개인 검토 기록만 비웠습니다. 관리형·checkout 파일은 바꾸지 않았습니다.",
      });
    } finally {
      this.endReviewEdit(epoch);
    }
  }
  disconnect(reason = "기기 연결을 중지했습니다. 검토 원문은 보존합니다.") {
    this.generation++;
    this.patch({
      connected: false,
      capabilities: null,
      workspaces: [],
      entries: [],
      message: reason,
      busy: false,
    });
  }
  private writable() {
    if (!this.session.editable)
      throw Error("현재 문서에 편집 권한이 없습니다. 원문은 보존됩니다.");
  }
  private beginReviewEdit() {
    if (this.state.busy || this.applying || this.editingReview)
      throw Error(
        "이 프로젝트의 개인 검토 저장 또는 반영이 진행 중입니다. 원문을 보존하고 완료를 기다리세요.",
      );
    this.editingReview = true;
    this.patch({ busy: true });
    return this.generation;
  }
  private endReviewEdit(epoch: number) {
    this.editingReview = false;
    if (epoch === this.generation) this.patch({ busy: false });
  }
  private capabilities(value: CheckoutCapabilities) {
    if (
      !value ||
      value.enabled !== true ||
      value.deviceOwned !== true ||
      value.localOwner !== true ||
      typeof value.hostId !== "string" ||
      !/^[A-Za-z0-9_.:-]{1,128}$/.test(value.hostId)
    )
      throw Error(
        "이 기기의 owner 연결과 승인된 작업 폴더가 필요합니다. 일반 브라우저나 다른 사용자의 실행 host로 우회하지 않습니다.",
      );
    return value;
  }
  private epoch(value: number) {
    if (value !== this.generation || !this.state.connected)
      throw Error("기기·계정·작업 공간 연결이 바뀌어 요청을 중지했습니다.");
    this.writable();
  }
  private async currentHost(epoch = this.generation) {
    this.epoch(epoch);
    let cap: CheckoutCapabilities;
    try {
      cap = this.capabilities(
        await this.transport<CheckoutCapabilities>("/runtime"),
      );
    } catch (error) {
      this.disconnect(
        "현재 기기 owner·실행 승인을 확인하지 못해 접근을 중지했습니다. 검토 원문은 보존합니다.",
      );
      throw error;
    }
    this.epoch(epoch);
    if (cap.hostId !== this.state.capabilities?.hostId) {
      this.disconnect(
        "실행 기기 또는 프로세스가 바뀌었습니다. 이전 연결을 자동으로 사용하지 않았습니다.",
      );
      throw Error(
        "기기 식별이 바뀌었습니다. 다시 연결하고 작업 공간을 선택하세요.",
      );
    }
    return cap;
  }
  private async workspaceBindings(epoch: number) {
    const cap = await this.currentHost(epoch);
    const values = await this.transport<{
      hostId: string;
      workspaces: { workspaceId: string; bindingId: string }[];
    }>(this.root + "/workspaces");
    this.epoch(epoch);
    if (values.hostId !== cap.hostId || !Array.isArray(values.workspaces))
      throw Error("조회 중 기기가 바뀌었습니다.");
    return values.workspaces;
  }
  private async currentBinding(epoch: number) {
    const values = await this.workspaceBindings(epoch),
      binding = this.state.binding;
    if (
      !binding ||
      !values.some(
        (value) =>
          value.workspaceId === binding.workspaceId &&
          value.bindingId === binding.bindingId,
      )
    ) {
      this.disconnect(
        "선택한 폴더 연결이 바뀌었습니다. 기존 검토 원문을 보존하고 파일 접근을 중지했습니다.",
      );
      throw Error("WORKSPACE_CHANGED · 폴더를 다시 선택하고 검토하세요.");
    }
    return binding;
  }
  private checkResponseBinding(value: { bindingId: string }) {
    if (value.bindingId !== this.state.binding?.bindingId)
      throw Error("WORKSPACE_CHANGED · 파일 조회 중 선택 폴더가 바뀌었습니다.");
  }
  async connect() {
    if (this.applying || this.editingReview)
      throw Error(
        "진행 중인 파일의 반영 응답을 확인한 뒤 다시 연결하세요. 다음 파일 요청은 중지할 수 있습니다.",
      );
    await this.restore();
    this.writable();
    const epoch = ++this.generation;
    this.patch({ busy: true, error: "" });
    try {
      const cap = this.capabilities(
        await this.transport<CheckoutCapabilities>("/runtime"),
      );
      if (epoch !== this.generation) return;
      this.writable();
      const values = await this.transport<{
        workspaces: { workspaceId: string }[];
        hostId: string;
      }>(this.root + "/workspaces");
      if (epoch !== this.generation) return;
      if (values.hostId !== cap.hostId || !Array.isArray(values.workspaces))
        throw Error("조회 중 기기가 바뀌었습니다.");
      const workspaces = values.workspaces
        .map((item) => item.workspaceId)
        .filter((id) => typeof id === "string" && validWorkspaceId(id));
      this.patch({
        connected: true,
        capabilities: cap,
        workspaces,
        busy: false,
        error: "",
        message:
          this.state.binding && this.state.binding.hostId !== cap.hostId
            ? "이전과 다른 기기 실행 인스턴스입니다. 폴더를 새로 선택하세요. 아직 파일은 읽지 않았습니다."
            : "기기 owner를 확인했습니다. 승인된 폴더를 선택하기 전에는 파일을 읽지 않습니다.",
      });
    } catch (error) {
      if (epoch === this.generation)
        this.patch({ connected: false, busy: false, error: message(error) });
      throw error;
    }
  }
  async selectWorkspace(workspaceId: string) {
    if (this.applying || this.editingReview)
      throw Error("진행 중인 파일 반영 응답을 먼저 확인하세요.");
    if (
      !validWorkspaceId(workspaceId) ||
      !this.state.workspaces.includes(workspaceId)
    )
      throw Error("현재 기기에서 명시적으로 연결한 작업 공간을 선택하세요.");
    const epoch = ++this.generation;
    this.patch({ busy: true });
    try {
      const cap = await this.currentHost(epoch);
      const selected = (await this.workspaceBindings(epoch)).find(
        (value) => value.workspaceId === workspaceId,
      );
      if (!selected || !/^[a-f0-9]{64}$/.test(selected.bindingId))
        throw Error(
          "선택한 폴더 식별을 확인하지 못했습니다. 파일에 접근하지 않았습니다.",
        );
      const binding: CheckoutBinding = {
        version: 1,
        scope: authScope(this.session.auth),
        canvasId: this.session.canvasId,
        projectId: this.projectId,
        hostId: cap.hostId,
        deviceKind: "local-runtime-instance",
        workspaceId,
        bindingId: selected.bindingId,
        connectedAt: new Date().toISOString(),
      };
      await this.persist(
        this.saved(this.state.reviews, this.state.receipts, binding),
      );
      this.epoch(epoch);
      this.patch({
        binding,
        disk: null,
        git: null,
        directory: "",
        entries: [],
        error: "",
      });
      await this.list("");
    } finally {
      if (epoch === this.generation) this.patch({ busy: false });
    }
  }
  async attachWorkspace(workspaceId: string, path: string) {
    if (this.applying || this.editingReview)
      throw Error(
        "개인 검토 저장 또는 반영이 진행 중입니다. 폴더 연결을 바꾸지 않았습니다.",
      );
    if (!validWorkspaceId(workspaceId) || !path.trim())
      throw Error("작업 공간 ID와 승인된 기기 안의 폴더를 입력하세요.");
    const epoch = this.generation;
    await this.currentHost(epoch);
    await this.transport(this.root + "/workspaces", "POST", {
      workspaceId,
      path,
    });
    this.epoch(epoch);
    this.patch({
      workspaces: [...new Set([...this.state.workspaces, workspaceId])],
    });
    await this.selectWorkspace(workspaceId);
  }
  private workspaceRoot() {
    if (
      !this.state.connected ||
      !this.state.binding ||
      this.state.binding.hostId !== this.state.capabilities?.hostId
    )
      throw Error("기기를 연결하고 폴더를 명시적으로 선택하세요.");
    return this.root + `/workspaces/${this.state.binding.workspaceId}`;
  }
  async list(path: string) {
    if (path && !validIdePath(path))
      throw Error("폴더 안의 상대 경로만 선택하세요.");
    const epoch = this.generation;
    const binding = await this.currentBinding(epoch);
    const value = await this.transport<{
      entries: CheckoutEntry[];
      bindingId: string;
    }>(
      this.workspaceRoot() +
        "/files?" +
        new URLSearchParams({ path, expectedBindingId: binding.bindingId }),
    );
    this.epoch(epoch);
    this.checkResponseBinding(value);
    if (!Array.isArray(value.entries) || value.entries.length > 2000)
      throw Error("폴더 목록 형식을 읽지 못했습니다.");
    this.patch({
      directory: path,
      entries: value.entries.filter(
        (item) =>
          typeof item.name === "string" &&
          typeof item.directory === "boolean" &&
          typeof item.symlink === "boolean",
      ),
      error: "",
    });
  }
  private async read(path: string, epoch: number): Promise<CheckoutDiskFile> {
    if (!validIdePath(path)) throw Error("정확한 상대 파일 경로를 입력하세요.");
    const binding = await this.currentBinding(epoch);
    const value = await this.transport<{
      content: string;
      encoding: string;
      sha256: string;
      bindingId: string;
    }>(
      this.workspaceRoot() +
        "/file?" +
        new URLSearchParams({ path, expectedBindingId: binding.bindingId }),
    );
    this.epoch(epoch);
    this.checkResponseBinding(value);
    const bytes = base64Bytes(value.content),
      snapshot = await checkoutBytes(bytes);
    if (snapshot.sha256 !== value.sha256 || value.encoding !== "base64")
      throw Error("기기에서 읽은 파일의 SHA-256이 원문과 다릅니다.");
    this.epoch(epoch);
    return { ...snapshot, path, capturedAt: new Date().toISOString() };
  }
  async readDisk(path: string) {
    const epoch = this.generation;
    const disk = await this.read(path, epoch);
    this.patch({
      disk,
      error: "",
      message:
        "읽기 전용 checkout 원문입니다. 가져오기·반영은 별도 명령입니다.",
    });
    return disk;
  }
  async importDisk(managedPath: string, encoding: "utf-8" | "binary") {
    this.writable();
    const epoch = this.generation,
      disk = this.state.disk;
    if (!disk) throw Error("가져올 checkout 파일을 먼저 읽으세요.");
    if (!validIdePath(managedPath))
      throw Error("관리형 사본의 상대 경로를 입력하세요.");
    if (
      ideFiles(this.session.snapshot().objects, this.projectId).some(
        (file) => readIdeFile(file)?.path === managedPath,
      )
    )
      throw Error(
        "같은 경로의 관리형 파일이 있습니다. 다른 이름의 사본을 선택하세요. 원문은 덮어쓰지 않았습니다.",
      );
    if (disk.bytes > IDE_TEXT_LIMIT)
      throw Error(
        "관리형 사본은 최대 1,000,000바이트입니다. checkout 원문은 바꾸지 않았습니다.",
      );
    await this.currentHost(epoch);
    const latest = await this.read(disk.path, epoch);
    if (latest.sha256 !== disk.sha256)
      throw Error(
        "가져오기를 검토한 뒤 디스크가 바뀌었습니다. 이전 원문을 보존했으며 새로 읽어야 합니다.",
      );
    let object;
    if (encoding === "utf-8") {
      if (disk.text === undefined)
        throw Error(
          "UTF-8 원문이 아닙니다. 바이너리 사본으로 가져오거나 원본 인코딩을 먼저 변환하세요.",
        );
      object = createIdeFile(this.projectId, managedPath, disk.text);
    } else {
      const projectId = this.session.personal
        ? this.projectId
        : (
            await api<{ projectId: string }>(
              `/canvases/${this.session.canvasId}`,
              this.session.auth.token,
              "GET",
              undefined,
              this.session.auth.serverUrl,
            )
          ).projectId;
      const ref = await uploadAsset(
        new Blob([new Uint8Array(base64Bytes(disk.base64))], {
          type: ideMediaType(managedPath),
        }),
        managedPath,
        {
          session: this.session,
          projectId,
          title: "명시적으로 가져온 checkout 사본",
        },
      );
      object = createIdeFile(this.projectId, managedPath, "", {
        assetRef: ref,
        mediaType: ideMediaType(managedPath),
      });
    }
    this.epoch(epoch);
    if (this.state.disk !== disk)
      throw Error(
        "검토 중 선택 파일이 바뀌었습니다. 관리형 원문을 덮어쓰지 않았습니다.",
      );
    addIdeFiles(this.session, this.projectId, [object]);
    this.patch({
      message: `${managedPath}: 새 file ID의 관리형 사본을 만들었습니다. 원래 checkout 파일은 그대로입니다.`,
      error: "",
    });
    return object;
  }
  async git(
    view: "status" | "branches" | "log" | "diff",
    options: {
      target?: "commits" | "worktree";
      base?: string;
      head?: string;
      path?: string;
    } = {},
  ) {
    const epoch = this.generation;
    await this.currentBinding(epoch);
    this.workspaceRoot();
    const query = new URLSearchParams({ view, ...options });
    const value = await this.transport<CheckoutGit>(
      this.root + `/git/${this.state.binding!.workspaceId}?` + query,
    );
    this.epoch(epoch);
    await this.currentBinding(epoch);
    if (
      typeof value.output !== "string" ||
      value.output.length > 2 * 1024 * 1024 ||
      value.runtimeOnly !== true
    )
      throw Error("Git 조회 원문을 읽지 못했습니다.");
    this.patch({ git: value, error: "" });
    return value;
  }
  private async gitContext(): Promise<CheckoutGitContext> {
    const result = await this.git("status");
    const branchHeader = result.output.split(/\r?\n/, 1)[0];
    if (!branchHeader.startsWith("## "))
      throw Error(
        "Git HEAD/브랜치 문맥을 확인하지 못했습니다. 파일은 바꾸지 않았습니다.",
      );
    return {
      head: result.observedHead,
      branchHeader,
      capturedAt: result.capturedAtUnixSeconds,
    };
  }
  async prepare(fileId: string, targetPath: string, createOnly = false) {
    this.writable();
    if (this.state.storageBlocked)
      throw Error("개인 복구 기록 저장을 확인한 뒤 검토하세요.");
    if (this.state.reviews.length >= CHECKOUT_LIMITS.stages)
      throw Error(
        "검토 원문은 네 파일까지 보관합니다. 기존 원문을 내보내고 정리하세요.",
      );
    if (!validIdePath(targetPath))
      throw Error("checkout 대상의 상대 경로를 입력하세요.");
    const epoch = this.beginReviewEdit();
    try {
      await this.session.flushLocal();
      this.epoch(epoch);
      if (this.session.snapshot().pending > 0)
        throw Error("팀 서버가 관리형 변경을 저장한 뒤 다시 비교하세요.");
      const binding = { ...this.state.binding! };
      const source = await captureManagedCheckout(
        this.session,
        this.projectId,
        fileId,
      );
      this.epoch(epoch);
      const git = await this.gitContext(),
        disk = createOnly ? null : await this.read(targetPath, epoch);
      this.epoch(epoch);
      if (
        !managedCheckoutCurrent(this.session, this.projectId, source) ||
        checkoutBindingIdentity(binding) !==
          checkoutBindingIdentity(this.state.binding!)
      )
        throw Error(
          "검토를 준비하는 동안 관리형 원문 또는 연결이 바뀌었습니다. 파일을 덮어쓰지 않았습니다.",
        );
      const review: CheckoutReview = {
        id: crypto.randomUUID(),
        binding,
        source,
        disk,
        targetPath,
        createOnly,
        preparedAt: new Date().toISOString(),
        git,
      };
      const reviews = [...this.state.reviews, review];
      await this.persist(this.saved(reviews));
      this.patch({
        reviews,
        error: "",
        message:
          "양쪽 고정 원문과 SHA-256을 개인 복구 기록에 저장했습니다. 선택·확인한 파일만 반영할 수 있습니다.",
      });
      this.epoch(epoch);
      return review;
    } finally {
      this.endReviewEdit(epoch);
    }
  }
  async removeReview(id: string) {
    const epoch = this.beginReviewEdit();
    try {
      const reviews = this.state.reviews.filter((item) => item.id !== id);
      await this.persist(this.saved(reviews));
      this.patch({ reviews });
    } finally {
      this.endReviewEdit(epoch);
    }
  }
  private receipt(
    review: CheckoutReview,
    state: CheckoutReceipt["state"],
    text: string,
    extra: Partial<CheckoutReceipt> = {},
  ): CheckoutReceipt {
    return {
      id: crypto.randomUUID(),
      reviewId: review.id,
      scope: review.binding.scope,
      projectId: this.projectId,
      hostId: review.binding.hostId,
      workspaceId: review.binding.workspaceId,
      bindingId: review.binding.bindingId,
      path: review.targetPath,
      fileId: review.source.fileId,
      state,
      sourceSha256: review.source.sha256,
      diskBeforeSha256: review.disk?.sha256 ?? null,
      at: new Date().toISOString(),
      message: text.slice(0, 2000),
      ...extra,
    };
  }
  async apply(selected: string[], confirmed: boolean) {
    if (!confirmed)
      throw Error("선택한 파일의 양쪽 원문·기기·브랜치를 검토하고 확인하세요.");
    this.writable();
    if (this.state.busy || this.editingReview || this.applying)
      throw Error("이 checkout에서 반영 중인 요청이 있습니다.");
    const reviews = this.state.reviews.filter((item) =>
      selected.includes(item.id),
    );
    if (!reviews.length || reviews.length !== new Set(selected).size)
      throw Error("반영할 검토 파일을 선택하세요.");
    if (this.state.receipts.length + reviews.length > 200)
      throw Error(
        "영수증은 200개까지 보관합니다. 기존 기록을 내보내고 정리하세요.",
      );
    if (this.state.storageBlocked)
      throw Error("개인 복구 기록 저장 실패로 반영을 중지했습니다.");
    const epoch = this.generation;
    this.applying = true;
    this.patch({ busy: true, error: "" });
    let stopped = false;
    try {
      for (const review of reviews) {
        let dispatched = false,
          receipt: CheckoutReceipt;
        if (stopped) {
          receipt = this.receipt(
            review,
            "skipped",
            "앞선 실패 또는 연결 변경으로 요청하지 않았습니다.",
          );
        } else
          try {
            this.epoch(epoch);
            if (
              !this.state.binding ||
              !reviewCurrent(this.session, this.state.binding, review)
            )
              throw Error(
                "검토 이후 관리형 원문·파일 경로·기기 연결이 바뀌었습니다. 다시 비교하세요.",
              );
            if (
              this.state.receipts.some(
                (item) =>
                  item.reviewId === review.id && item.state === "applied",
              )
            )
              throw Error(
                "이미 반영한 검토입니다. 최신 원문을 다시 비교하세요.",
              );
            const source = await captureManagedCheckout(
              this.session,
              this.projectId,
              review.source.fileId,
            );
            this.epoch(epoch);
            if (source.sha256 !== review.source.sha256)
              throw Error("검토 이후 관리형 바이트가 바뀌었습니다.");
            const git = await this.gitContext();
            this.epoch(epoch);
            if (
              git.head !== review.git.head ||
              git.branchHeader !== review.git.branchHeader
            )
              throw Error(
                "검토 이후 Git HEAD 또는 브랜치가 바뀌었습니다. 기존 변경을 보존하고 다시 비교하세요.",
              );
            await this.currentBinding(epoch);
            if (
              !this.state.binding ||
              !reviewCurrent(this.session, this.state.binding, review)
            )
              throw Error(
                "반영 직전 관리형 원문이 바뀌었습니다. 디스크를 바꾸지 않았습니다.",
              );
            if (review.disk?.sha256 === source.sha256) {
              receipt = this.receipt(
                review,
                "skipped",
                "같은 바이트이므로 파일을 쓰지 않았습니다.",
              );
            } else {
              dispatched = true;
              const value = await this.transport<{
                ok: boolean;
                sha256: string;
                bindingId: string;
              }>(this.workspaceRoot() + "/file", "PUT", {
                path: review.targetPath,
                content: review.source.base64,
                ...(review.disk ? { expectedSha256: review.disk.sha256 } : {}),
                expectedBindingId: review.binding.bindingId,
                confirm: true,
              });
              if (value.ok !== true || value.sha256 !== review.source.sha256)
                throw Error(
                  "파일 반영 응답의 SHA-256을 확인하지 못했습니다. 자동으로 다시 쓰지 않습니다.",
                );
              if (value.bindingId !== review.binding.bindingId)
                throw Error(
                  "반영 응답의 폴더 식별이 다릅니다. 자동으로 다시 쓰지 않습니다.",
                );
              receipt = this.receipt(
                review,
                "applied",
                "검토한 바이트를 이 파일에 반영했습니다.",
                {
                  writtenSha256: value.sha256,
                  currentSourceChanged: !managedCheckoutCurrent(
                    this.session,
                    this.projectId,
                    review.source,
                  ),
                },
              );
            }
          } catch (error) {
            const known =
              !dispatched ||
              (error instanceof ApiError && error.status > 0) ||
              !!checkoutRefusalCode(error);
            receipt = this.receipt(
              review,
              known ? "refused" : "unknown",
              message(error),
            );
            stopped = true;
          }
        const receipts = [...this.state.receipts, receipt];
        this.patch({ receipts });
        try {
          await this.persist(this.saved(this.state.reviews, receipts));
        } catch {
          stopped = true;
        }
        if (epoch !== this.generation || !this.session.editable) stopped = true;
      }
      this.patch({
        message: stopped
          ? "반영을 중단했습니다. 앞서 성공한 파일과 모든 영수증은 유지하며 자동으로 되돌리거나 재시도하지 않습니다."
          : "파일별 반영을 마쳤습니다. 전체 파일 시스템의 한 번짜리 원자 트랜잭션은 아닙니다.",
      });
    } finally {
      this.applying = false;
      if (epoch === this.generation) this.patch({ busy: false });
    }
    return this.state.receipts;
  }
}
