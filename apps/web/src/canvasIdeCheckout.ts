import type { CanvasObject, DocumentSession } from "./document";
import { readAsset } from "./assetSource";
import {
  ideDigest,
  readIdeFile,
  validIdePath,
  validIdeId,
  IDE_TEXT_LIMIT,
} from "./canvasIde";
import { authScope } from "./api";

export const CHECKOUT_NAMESPACE = "workanything.ide-checkout.private.v1";
export const CHECKOUT_LIMITS = {
  diskBytes: 1024 * 1024,
  stages: 4,
  recoveryBytes: 16 * 1024 * 1024,
} as const;
export type CheckoutBinding = {
  version: 1;
  scope: string;
  canvasId: string;
  projectId: string;
  hostId: string;
  deviceKind: "local-runtime-instance";
  workspaceId: string;
  bindingId: string;
  connectedAt: string;
};
export type CheckoutBytes = {
  base64: string;
  sha256: string;
  bytes: number;
  text?: string;
};
export type ManagedCheckoutSource = CheckoutBytes & {
  fileId: string;
  path: string;
  mediaType: string;
  encoding: "utf-8" | "binary";
  assetRef?: string;
  canonicalText: string;
};
export type CheckoutDiskFile = CheckoutBytes & {
  path: string;
  capturedAt: string;
};
export type CheckoutGitContext = {
  head: string | null;
  branchHeader: string;
  capturedAt: number;
};
export type CheckoutReview = {
  id: string;
  binding: CheckoutBinding;
  source: ManagedCheckoutSource;
  disk: CheckoutDiskFile | null;
  targetPath: string;
  createOnly: boolean;
  preparedAt: string;
  git: CheckoutGitContext;
};
export type CheckoutReceipt = {
  id: string;
  reviewId: string;
  scope: string;
  projectId: string;
  hostId: string;
  workspaceId: string;
  bindingId: string;
  path: string;
  fileId: string;
  state: "applied" | "refused" | "unknown" | "skipped";
  sourceSha256: string;
  diskBeforeSha256: string | null;
  writtenSha256?: string;
  at: string;
  message: string;
  currentSourceChanged?: boolean;
};
export type CheckoutSaved = {
  namespace: typeof CHECKOUT_NAMESPACE;
  version: 1;
  binding?: CheckoutBinding;
  reviews: CheckoutReview[];
  receipts: CheckoutReceipt[];
};
const encoder = new TextEncoder();
export const validWorkspaceId = (id: string) =>
  /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,127}$/.test(id);
export const checkoutPrivateKey = (
  session: DocumentSession,
  projectId: string,
) =>
  `ide-checkout.v1.${authScope(session.auth)}.${session.canvasId}.${projectId}`;
export const checkoutBindingIdentity = (value: CheckoutBinding) =>
  JSON.stringify([
    value.scope,
    value.canvasId,
    value.projectId,
    value.deviceKind,
    value.hostId,
    value.workspaceId,
    value.bindingId,
  ]);
export function checkoutRefusalCode(error: unknown): string | undefined {
  const value = error instanceof Error ? error.message : "",
    code = /^([A-Z_]+) ·/.exec(value)?.[1];
  return code &&
    [
      "FILE_CHANGED",
      "FILE_CONFIRM_REQUIRED",
      "NOT_AUTHORIZED",
      "UNAUTHENTICATED",
      "RUNTIME_PATH",
      "FILES_LIMIT",
      "VALIDATION_FAILED",
      "WORKSPACE_NOT_ATTACHED",
      "WORKSPACE_CHANGED",
    ].includes(code)
    ? code
    : undefined;
}
export function bytesBase64(bytes: Uint8Array): string {
  let value = "";
  for (let offset = 0; offset < bytes.length; offset += 8192)
    value += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  return btoa(value);
}
export function base64Bytes(value: string): Uint8Array {
  if (
    typeof value !== "string" ||
    value.length > Math.ceil(CHECKOUT_LIMITS.diskBytes / 3) * 4 + 4 ||
    value.length % 4 !== 0 ||
    /[^A-Za-z0-9+/=]/.test(value)
  )
    throw Error("파일의 base64 형식·크기를 확인하세요.");
  const bytes = Uint8Array.from(atob(value), (character) =>
    character.charCodeAt(0),
  );
  if (bytes.length > CHECKOUT_LIMITS.diskBytes)
    throw Error("checkout 파일은 최대 1MiB입니다.");
  return bytes;
}
export function utf8Checkout(bytes: Uint8Array): string | undefined {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch {
    return undefined;
  }
}
export async function checkoutBytes(bytes: Uint8Array): Promise<CheckoutBytes> {
  const copy = new Uint8Array(bytes);
  return {
    base64: bytesBase64(copy),
    sha256: await ideDigest(copy),
    bytes: copy.length,
    ...(utf8Checkout(copy) !== undefined ? { text: utf8Checkout(copy) } : {}),
  };
}
export function managedCheckoutCurrent(
  session: DocumentSession,
  projectId: string,
  source: ManagedCheckoutSource,
): boolean {
  const object = session
      .snapshot()
      .objects.find((item) => item.id === source.fileId),
    metadata = readIdeFile(object);
  return (
    !!object &&
    !!metadata &&
    !metadata.deleted &&
    metadata.projectId === projectId &&
    metadata.path === source.path &&
    metadata.mediaType === source.mediaType &&
    metadata.encoding === source.encoding &&
    metadata.assetRef === source.assetRef &&
    object.text === source.canonicalText
  );
}
export async function captureManagedCheckout(
  session: DocumentSession,
  projectId: string,
  fileId: string,
): Promise<ManagedCheckoutSource> {
  const object = session.snapshot().objects.find((item) => item.id === fileId),
    metadata = readIdeFile(object);
  if (
    !object ||
    !metadata ||
    metadata.deleted ||
    metadata.projectId !== projectId
  )
    throw Error("현재 프로젝트의 관리형 파일을 선택하세요.");
  const captured = {
    fileId: object.id,
    path: metadata.path,
    mediaType: metadata.mediaType,
    encoding: metadata.encoding,
    canonicalText: object.text,
    ...(metadata.assetRef ? { assetRef: metadata.assetRef } : {}),
  };
  const bytes =
    metadata.encoding === "utf-8"
      ? encoder.encode(object.text)
      : new Uint8Array(
          await (
            await readAsset(metadata.assetRef!, session.auth.token)
          ).arrayBuffer(),
        );
  if (bytes.length > IDE_TEXT_LIMIT)
    throw Error(
      "관리형 반영 입력은 최대 1,000,000바이트입니다. 원문은 보존됩니다.",
    );
  const value = { ...captured, ...(await checkoutBytes(bytes)) };
  if (!managedCheckoutCurrent(session, projectId, value))
    throw Error(
      "비교를 준비하는 동안 관리형 원문이 바뀌었습니다. 양쪽 파일을 덮어쓰지 않았습니다.",
    );
  return value;
}
export function reviewCurrent(
  session: DocumentSession,
  binding: CheckoutBinding,
  review: CheckoutReview,
): boolean {
  return (
    checkoutBindingIdentity(binding) ===
      checkoutBindingIdentity(review.binding) &&
    managedCheckoutCurrent(session, binding.projectId, review.source)
  );
}
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const only = (value: Record<string, unknown>, keys: string[]) =>
  Object.keys(value).every((key) => keys.includes(key));
const hash = (value: unknown) =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const moment = (value: unknown) =>
  typeof value === "string" &&
  value.length <= 128 &&
  Number.isFinite(Date.parse(value));
const identity = (value: unknown) =>
  typeof value === "string" && validIdeId(value);
function validBinding(
  value: unknown,
  session: DocumentSession,
  projectId: string,
): value is CheckoutBinding {
  return (
    record(value) &&
    only(value, [
      "version",
      "scope",
      "canvasId",
      "projectId",
      "hostId",
      "deviceKind",
      "workspaceId",
      "bindingId",
      "connectedAt",
    ]) &&
    value.version === 1 &&
    value.scope === authScope(session.auth) &&
    value.canvasId === session.canvasId &&
    value.projectId === projectId &&
    value.deviceKind === "local-runtime-instance" &&
    typeof value.hostId === "string" &&
    /^[A-Za-z0-9_.:-]{1,128}$/.test(value.hostId) &&
    typeof value.workspaceId === "string" &&
    validWorkspaceId(value.workspaceId) &&
    hash(value.bindingId) &&
    moment(value.connectedAt)
  );
}
export async function decodeCheckoutSaved(
  value: unknown,
  session: DocumentSession,
  projectId: string,
): Promise<CheckoutSaved> {
  if (
    !record(value) ||
    !only(value, ["namespace", "version", "binding", "reviews", "receipts"]) ||
    value.namespace !== CHECKOUT_NAMESPACE ||
    value.version !== 1 ||
    !Array.isArray(value.reviews) ||
    value.reviews.length > CHECKOUT_LIMITS.stages ||
    !Array.isArray(value.receipts) ||
    value.receipts.length > 200 ||
    (value.binding !== undefined &&
      !validBinding(value.binding, session, projectId)) ||
    encoder.encode(JSON.stringify(value)).length > CHECKOUT_LIMITS.recoveryBytes
  )
    throw Error(
      "개인 checkout 복구 기록의 범위·형식을 읽지 못했습니다. 저장 원본은 덮어쓰지 않았습니다.",
    );
  for (const review of value.reviews) {
    if (
      !record(review) ||
      !only(review, [
        "id",
        "binding",
        "source",
        "disk",
        "targetPath",
        "createOnly",
        "preparedAt",
        "git",
      ]) ||
      !identity(review.id) ||
      !validBinding(review.binding, session, projectId) ||
      typeof review.targetPath !== "string" ||
      !validIdePath(review.targetPath) ||
      typeof review.createOnly !== "boolean" ||
      !moment(review.preparedAt) ||
      !record(review.source) ||
      !record(review.git) ||
      !only(review.git, ["head", "branchHeader", "capturedAt"]) ||
      (review.git.head !== null &&
        (typeof review.git.head !== "string" ||
          !/^[a-f0-9]{40,64}$/.test(review.git.head))) ||
      typeof review.git.branchHeader !== "string" ||
      review.git.branchHeader.length > 4096 ||
      typeof review.git.capturedAt !== "number"
    )
      throw Error("검토 복구 기록의 파일·기기 범위를 읽지 못했습니다.");
    const source = review.source;
    if (
      !only(source, [
        "fileId",
        "path",
        "mediaType",
        "encoding",
        "assetRef",
        "canonicalText",
        "base64",
        "sha256",
        "bytes",
        "text",
      ]) ||
      typeof source.fileId !== "string" ||
      !validIdeId(source.fileId) ||
      typeof source.path !== "string" ||
      !validIdePath(source.path) ||
      typeof source.mediaType !== "string" ||
      source.mediaType.length > 128 ||
      !/^[A-Za-z0-9!#$&^_.+-]+\/[A-Za-z0-9!#$&^_.+-]+$/.test(
        source.mediaType,
      ) ||
      !["utf-8", "binary"].includes(String(source.encoding)) ||
      typeof source.canonicalText !== "string" ||
      typeof source.base64 !== "string" ||
      !hash(source.sha256)
    )
      throw Error("관리형 복구 원문이 유효하지 않습니다.");
    const bytes = base64Bytes(source.base64);
    if (
      bytes.length !== source.bytes ||
      (await ideDigest(bytes)) !== source.sha256 ||
      bytes.length > IDE_TEXT_LIMIT
    )
      throw Error("관리형 복구 원문의 SHA-256이 일치하지 않습니다.");
    if (
      source.encoding === "utf-8" &&
      utf8Checkout(bytes) !== source.canonicalText
    )
      throw Error("관리형 UTF-8 복구 원문이 일치하지 않습니다.");
    if (source.text !== undefined && source.text !== utf8Checkout(bytes))
      throw Error("관리형 비교 표시 원문이 바이트와 다릅니다.");
    if (
      source.encoding === "binary" &&
      (source.canonicalText !== "" || typeof source.assetRef !== "string")
    )
      throw Error("바이너리 정본의 참조가 유효하지 않습니다.");
    if (source.encoding === "utf-8" && source.assetRef !== undefined)
      throw Error("UTF-8 정본에 다른 자산 참조를 겹쳐 저장하지 않습니다.");
    if (review.disk !== null) {
      const disk = review.disk;
      if (
        !record(disk) ||
        !only(disk, [
          "base64",
          "sha256",
          "bytes",
          "text",
          "path",
          "capturedAt",
        ]) ||
        typeof disk.base64 !== "string" ||
        !hash(disk.sha256) ||
        disk.path !== review.targetPath ||
        !moment(disk.capturedAt)
      )
        throw Error("checkout 복구 원문이 유효하지 않습니다.");
      const raw = base64Bytes(disk.base64);
      if (raw.length !== disk.bytes || (await ideDigest(raw)) !== disk.sha256)
        throw Error("checkout 복구 원문의 SHA-256이 일치하지 않습니다.");
      if (disk.text !== undefined && disk.text !== utf8Checkout(raw))
        throw Error("checkout 비교 표시 원문이 바이트와 다릅니다.");
    }
  }
  for (const receipt of value.receipts)
    if (
      !record(receipt) ||
      !only(receipt, [
        "id",
        "reviewId",
        "scope",
        "projectId",
        "hostId",
        "workspaceId",
        "bindingId",
        "path",
        "fileId",
        "state",
        "sourceSha256",
        "diskBeforeSha256",
        "writtenSha256",
        "at",
        "message",
        "currentSourceChanged",
      ]) ||
      receipt.scope !== authScope(session.auth) ||
      receipt.projectId !== projectId ||
      !identity(receipt.id) ||
      !identity(receipt.reviewId) ||
      !identity(receipt.fileId) ||
      !identity(receipt.hostId) ||
      typeof receipt.workspaceId !== "string" ||
      !validWorkspaceId(receipt.workspaceId) ||
      !hash(receipt.bindingId) ||
      typeof receipt.path !== "string" ||
      !validIdePath(receipt.path) ||
      !["applied", "refused", "unknown", "skipped"].includes(
        String(receipt.state),
      ) ||
      !hash(receipt.sourceSha256) ||
      (receipt.diskBeforeSha256 !== null && !hash(receipt.diskBeforeSha256)) ||
      (receipt.writtenSha256 !== undefined && !hash(receipt.writtenSha256)) ||
      !moment(receipt.at) ||
      typeof receipt.message !== "string" ||
      receipt.message.length > 2000 ||
      (receipt.currentSourceChanged !== undefined &&
        typeof receipt.currentSourceChanged !== "boolean")
    )
      throw Error("반영 영수증의 범위를 읽지 못했습니다.");
  return value as unknown as CheckoutSaved;
}
export function checkoutManagedFiles(
  objects: CanvasObject[],
  projectId: string,
) {
  return objects.filter((object) => {
    const metadata = readIdeFile(object);
    return metadata?.projectId === projectId && !metadata.deleted;
  });
}
