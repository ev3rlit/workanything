import { uploadSessionAsset } from "../api";
import { readAsset, isStoredAsset } from "../assetSource";
import type { DocumentSession } from "../document";
import { assertExecution, canonical, sha256 } from "./model";
import { concepts } from "./game/concepts";

export type Archive = {
  digest: string;
  content?: string;
  url?: string;
  bytes: number;
};
export async function archive(
  session: DocumentSession,
  subject: string,
  projectId: string | undefined,
  data: unknown,
): Promise<Archive> {
  assertExecution(session, subject);
  const content = canonical(data),
    bytes = new TextEncoder().encode(content).length,
    digest = await sha256(content);
  if (bytes <= 280_000) return { digest, content, bytes };
  if (bytes > 16 * 1024 * 1024) throw Error("기록은 최대 16 MiB입니다.");
  if (!projectId && !session.personal) throw Error("프로젝트를 확인하세요.");
  assertExecution(session, subject);
  const asset = await uploadSessionAsset(
    new Blob([content], { type: "application/json" }),
    "ade-" + digest.slice(0, 16) + ".json",
    session,
    projectId ?? "",
  );
  return { digest, url: asset.url, bytes };
}
export async function unpack(
  session: DocumentSession,
  value: Archive,
  signal?: AbortSignal,
) {
  if (
    !value ||
    typeof value.digest !== "string" ||
    !Number.isInteger(value.bytes) ||
    value.bytes < 0 ||
    value.bytes > 16 * 1024 * 1024
  )
    throw Error("기록 크기 오류");
  let text = value.content;
  if (value.url) {
    if (!isStoredAsset(value.url))
      throw Error("프로젝트에 저장한 기록만 열 수 있습니다.");
    const file = await readAsset(
      value.url,
      session.auth.token,
      signal,
      session.auth.projectSession,
    );
    if (file.size !== value.bytes) throw Error("기록 크기가 달라졌습니다.");
    text = await file.text();
  }
  if (
    typeof text !== "string" ||
    new TextEncoder().encode(text).length !== value.bytes ||
    (await sha256(text)) !== value.digest
  )
    throw Error("원본 해시가 일치하지 않습니다.");
  return JSON.parse(text) as unknown;
}
export async function allowedAsset(
  session: DocumentSession,
  url: string,
  signal?: AbortSignal,
) {
  if (
    !isStoredAsset(url) &&
    !concepts.some((c) => c.src === url) &&
    !/^data:image\/(png|jpeg|webp);base64,/i.test(url)
  )
    throw Error("프로젝트 첨부 또는 내장 시안만 읽을 수 있습니다.");
  return readAsset(
    url,
    session.auth.token,
    signal,
    session.auth.projectSession,
  );
}
export async function digestFile(file: Blob) {
  return sha256(new Uint8Array(await file.arrayBuffer()));
}
export async function reference(
  session: DocumentSession,
  subject: string,
  projectId: string | undefined,
  file: Blob,
  name: string,
  image = false,
  expectedDigest?: string,
) {
  assertExecution(session, subject);
  if (!projectId && !session.personal)
    throw Error("프로젝트 정보가 필요합니다.");
  const digest = await digestFile(file);
  if (expectedDigest !== undefined && digest !== expectedDigest)
    throw Error("원본 파일이 달라졌습니다. 다시 열어 확인하세요.");
  assertExecution(session, subject);
  const asset = await uploadSessionAsset(
    file,
    name,
    session,
    projectId ?? "",
    image,
  );
  return {
    url: asset.url,
    name,
    bytes: file.size,
    digest,
    mime: asset.mime ?? file.type,
  };
}
