import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import type { IdeSnapshot, IdeSnapshotFile } from "./canvasIde";

export const IDE_RUN_ARCHIVE_NAMESPACE = "workanything.ide-run-archive.v1";
const MAX_FILES = 512,
  MAX_FILE_BYTES = 1_000_000,
  MAX_TOTAL_BYTES = 16 * 1024 * 1024,
  MAX_ZIP_BYTES = 64 * 1024 * 1024,
  MAX_MANIFEST_BYTES = 2 * 1024 * 1024;
const encoder = new TextEncoder();
const object = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === "object" && !Array.isArray(value));
const only = (value: Record<string, unknown>, fields: string[]) =>
  Object.keys(value).every((key) => fields.includes(key));
const id = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value) &&
  !["constructor", "prototype", "__proto__"].includes(value);
const path = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  encoder.encode(value).length <= 1024 &&
  !/[\\\u0000-\u001f\u007f-\u009f:%?#]/.test(value) &&
  value
    .split("/")
    .every((segment) => segment !== "" && segment !== "." && segment !== "..");
const mime = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length <= 128 &&
  /^[A-Za-z0-9!#$&^_.+-]+\/[A-Za-z0-9!#$&^_.+-]+$/.test(value);
const digest = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const asset = (value: unknown): value is string =>
  typeof value === "string" &&
  (/^personal-asset:[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(
    value,
  ) ||
    (value.startsWith("/api/assets/") && id(value.slice(12))));
const failure = (message: string) =>
  new Error(`실행 원본 아카이브: ${message}`);
type FileMetadata = Omit<IdeSnapshotFile, "text"> & { bytes: number };
type SnapshotMetadata = Omit<IdeSnapshot, "files"> & { files: FileMetadata[] };
type Manifest = {
  namespace: typeof IDE_RUN_ARCHIVE_NAMESPACE;
  version: 1;
  snapshot: SnapshotMetadata;
};

async function sha(bytes: Uint8Array) {
  return [
    ...new Uint8Array(
      await crypto.subtle.digest("SHA-256", new Uint8Array(bytes)),
    ),
  ]
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
}
function header(value: unknown): Omit<IdeSnapshot, "files"> {
  if (
    !object(value) ||
    !digest(value.id) ||
    !id(value.projectId) ||
    !id(value.entryId) ||
    !path(value.entryPath) ||
    !id(value.profileId) ||
    value.profileVersion !== 1 ||
    (value.lockFileId !== undefined && !id(value.lockFileId)) ||
    typeof value.createdAt !== "string" ||
    value.createdAt.length > 128 ||
    !Number.isFinite(Date.parse(value.createdAt))
  )
    throw failure(
      "snapshot 식별·entry·profile·버전·생성 시간이 유효하지 않습니다.",
    );
  return {
    id: value.id,
    projectId: value.projectId,
    entryId: value.entryId,
    entryPath: value.entryPath,
    profileId: value.profileId,
    profileVersion: 1,
    ...(value.lockFileId ? { lockFileId: value.lockFileId as string } : {}),
    createdAt: value.createdAt,
  };
}
function fileMetadata(value: unknown): Omit<IdeSnapshotFile, "text"> {
  if (
    !object(value) ||
    !id(value.id) ||
    !path(value.path) ||
    !mime(value.mediaType) ||
    !digest(value.digest) ||
    !["utf-8", "binary"].includes(String(value.encoding)) ||
    (value.encoding === "binary" && !asset(value.assetRef)) ||
    (value.encoding === "utf-8" && value.assetRef !== undefined)
  )
    throw failure(
      "파일 ID·경로·MIME·인코딩·자산 참조·digest가 유효하지 않습니다.",
    );
  return {
    id: value.id,
    path: value.path,
    mediaType: value.mediaType,
    encoding: value.encoding as "utf-8" | "binary",
    ...(value.encoding === "binary"
      ? { assetRef: value.assetRef as string }
      : {}),
    digest: value.digest,
  };
}
function uniqueFiles(files: { id: string; path: string }[]) {
  if (!files.length || files.length > MAX_FILES)
    throw failure("파일은 1~512개여야 합니다.");
  const ids = new Set<string>(),
    paths = new Set<string>();
  for (const file of files) {
    if (ids.has(file.id) || paths.has(file.path))
      throw failure("파일 ID 또는 경로가 중복됩니다.");
    ids.add(file.id);
    paths.add(file.path);
  }
}
function consistentBinaryRefs(files: Omit<IdeSnapshotFile, "text">[]) {
  const hashes = new Map<string, string>();
  for (const file of files)
    if (file.encoding === "binary") {
      const prior = hashes.get(file.assetRef!);
      if (prior && prior !== file.digest)
        throw failure("같은 자산 참조에 서로 다른 원문 digest가 있습니다.");
      hashes.set(file.assetRef!, file.digest);
    }
}
async function assertIdentity(snapshot: IdeSnapshot) {
  const entry = snapshot.files.find((file) => file.path === snapshot.entryPath);
  if (!entry || entry.encoding !== "utf-8" || entry.mediaType !== "text/html")
    throw failure("HTML entry 파일이 없습니다.");
  if (
    snapshot.lockFileId &&
    !snapshot.files.some((file) => file.id === snapshot.lockFileId)
  )
    throw failure("의존성 lock 파일이 없습니다.");
  // Property order is part of the existing content-addressed snapshot contract.
  const identity = {
    projectId: snapshot.projectId,
    entryId: snapshot.entryId,
    entryPath: snapshot.entryPath,
    profileId: snapshot.profileId,
    profileVersion: snapshot.profileVersion,
    ...(snapshot.lockFileId ? { lockFileId: snapshot.lockFileId } : {}),
    files: snapshot.files.map((file) => ({
      id: file.id,
      path: file.path,
      mediaType: file.mediaType,
      encoding: file.encoding,
      ...(file.encoding === "utf-8"
        ? { text: file.text! }
        : { assetRef: file.assetRef! }),
      digest: file.digest,
    })),
  };
  if ((await sha(encoder.encode(JSON.stringify(identity)))) !== snapshot.id)
    throw failure("전체 snapshot ID가 입력 원본과 일치하지 않습니다.");
}

/** Archive only captured sources and explicit metadata, never a host/session configuration. */
export async function archiveIdeSnapshot(
  snapshot: IdeSnapshot,
  readBinary: (assetRef: string) => Promise<Uint8Array>,
): Promise<Uint8Array> {
  const metadata = header(snapshot);
  if (!Array.isArray(snapshot.files) || snapshot.files.length > MAX_FILES)
    throw failure("파일은 최대 512개입니다.");
  const captured = snapshot.files.map((file) => ({
    ...fileMetadata(file),
    ...(file.encoding === "utf-8" ? { text: file.text } : {}),
  }));
  uniqueFiles(captured);
  consistentBinaryRefs(captured);
  const files: Record<string, Uint8Array> = {},
    manifestFiles: FileMetadata[] = [],
    restored: IdeSnapshotFile[] = [];
  let total = 0;
  for (const file of captured) {
    if (
      file.encoding === "utf-8" &&
      (typeof file.text !== "string" || file.text.length > MAX_FILE_BYTES)
    )
      throw failure(
        `${file.path}: UTF-8 텍스트 크기·형식이 유효하지 않습니다.`,
      );
    const bytes =
      file.encoding === "utf-8"
        ? encoder.encode(file.text!)
        : new Uint8Array(await readBinary(file.assetRef!));
    if (
      file.encoding === "utf-8" &&
      new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
        bytes,
      ) !== file.text
    )
      throw failure(`${file.path}: UTF-8로 그대로 보존할 수 없는 본문입니다.`);
    if (bytes.length > MAX_FILE_BYTES)
      throw failure(`${file.path}: 파일은 최대 1,000,000바이트입니다.`);
    total += bytes.length;
    if (total > MAX_TOTAL_BYTES) throw failure("합계는 최대 16MiB입니다.");
    if ((await sha(bytes)) !== file.digest)
      throw failure(`${file.path}: 원문 SHA-256이 일치하지 않습니다.`);
    files[`source/${file.path}`] = bytes;
    const exact = fileMetadata(file);
    manifestFiles.push({ ...exact, bytes: bytes.length });
    restored.push({
      id: exact.id,
      path: exact.path,
      mediaType: exact.mediaType,
      encoding: exact.encoding,
      ...(exact.encoding === "utf-8"
        ? { text: file.text! }
        : { assetRef: exact.assetRef! }),
      digest: exact.digest,
    });
  }
  await assertIdentity({ ...metadata, files: restored });
  const manifest: Manifest = {
    namespace: IDE_RUN_ARCHIVE_NAMESPACE,
    version: 1,
    snapshot: { ...metadata, files: manifestFiles },
  };
  const manifestBytes = strToU8(JSON.stringify(manifest));
  if (
    manifestBytes.length > MAX_MANIFEST_BYTES ||
    total + manifestBytes.length > MAX_TOTAL_BYTES
  )
    throw failure("원문과 manifest 합계는 최대 16MiB입니다.");
  files["manifest.json"] = manifestBytes;
  const zipped = zipSync(files, { level: 6 });
  if (zipped.length > MAX_ZIP_BYTES)
    throw failure("ZIP 입력은 최대 64MiB입니다.");
  return zipped;
}

/** Restore historical input bytes in memory; no server, filesystem, credentials or execution. */
export async function readIdeRunArchive(
  bytes: Uint8Array,
): Promise<{ snapshot: IdeSnapshot; binaries: Map<string, Uint8Array> }> {
  if (!(bytes instanceof Uint8Array) || bytes.length > MAX_ZIP_BYTES)
    throw failure("ZIP 입력은 최대 64MiB입니다.");
  let total = 0,
    count = 0;
  const names = new Set<string>();
  const files = unzipSync(bytes, {
    filter: (entry) => {
      if (names.has(entry.name)) throw failure("ZIP 파일 경로가 중복됩니다.");
      names.add(entry.name);
      count++;
      if (count > MAX_FILES + 1) throw failure("파일은 최대 512개입니다.");
      if (entry.name === "manifest.json") {
        if (entry.originalSize > MAX_MANIFEST_BYTES)
          throw failure("manifest가 너무 큽니다.");
      } else if (
        !entry.name.startsWith("source/") ||
        !path(entry.name.slice(7)) ||
        entry.originalSize > MAX_FILE_BYTES
      )
        throw failure("ZIP 원문 경로 또는 크기가 유효하지 않습니다.");
      total += entry.originalSize;
      if (total > MAX_TOTAL_BYTES)
        throw failure("압축 해제 합계는 최대 16MiB입니다.");
      return true;
    },
  });
  if (!files["manifest.json"]) throw failure("manifest가 없습니다.");
  const manifest: unknown = JSON.parse(strFromU8(files["manifest.json"]));
  if (
    !object(manifest) ||
    manifest.namespace !== IDE_RUN_ARCHIVE_NAMESPACE ||
    manifest.version !== 1 ||
    !only(manifest, ["namespace", "version", "snapshot"]) ||
    !object(manifest.snapshot) ||
    !only(manifest.snapshot, [
      "id",
      "projectId",
      "entryId",
      "entryPath",
      "profileId",
      "profileVersion",
      "lockFileId",
      "createdAt",
      "files",
    ]) ||
    !Array.isArray(manifest.snapshot.files)
  )
    throw failure("지원하지 않는 manifest 형식·버전입니다.");
  const metadata = header(manifest.snapshot),
    records = manifest.snapshot.files;
  const restored: IdeSnapshotFile[] = [],
    binaries = new Map<string, Uint8Array>(),
    expected = new Set(["manifest.json"]);
  const parsed = records.map((value) => {
    if (
      !object(value) ||
      !only(value, [
        "id",
        "path",
        "mediaType",
        "encoding",
        "assetRef",
        "digest",
        "bytes",
      ]) ||
      !Number.isSafeInteger(value.bytes) ||
      Number(value.bytes) < 0 ||
      Number(value.bytes) > MAX_FILE_BYTES
    )
      throw failure("파일 manifest 크기·필드가 유효하지 않습니다.");
    return { ...fileMetadata(value), bytes: value.bytes as number };
  });
  uniqueFiles(parsed);
  consistentBinaryRefs(parsed);
  for (const file of parsed) {
    const name = `source/${file.path}`,
      source = files[name];
    expected.add(name);
    if (
      !source ||
      source.length !== file.bytes ||
      source.length > MAX_FILE_BYTES ||
      (await sha(source)) !== file.digest
    )
      throw failure(`${file.path}: 원문 누락 또는 SHA-256 오류입니다.`);
    if (file.encoding === "utf-8") {
      let text: string;
      try {
        text = new TextDecoder("utf-8", {
          fatal: true,
          ignoreBOM: true,
        }).decode(source);
      } catch {
        throw failure(`${file.path}: UTF-8 원문이 아닙니다.`);
      }
      restored.push({
        id: file.id,
        path: file.path,
        mediaType: file.mediaType,
        encoding: "utf-8",
        text,
        digest: file.digest,
      });
    } else {
      binaries.set(file.assetRef!, new Uint8Array(source));
      restored.push({
        id: file.id,
        path: file.path,
        mediaType: file.mediaType,
        encoding: "binary",
        assetRef: file.assetRef!,
        digest: file.digest,
      });
    }
  }
  if (
    Object.keys(files).some((name) => !expected.has(name)) ||
    expected.size !== Object.keys(files).length
  )
    throw failure("manifest에 없는 원문 파일이 있습니다.");
  const snapshot: IdeSnapshot = { ...metadata, files: restored };
  await assertIdentity(snapshot);
  return { snapshot, binaries };
}
