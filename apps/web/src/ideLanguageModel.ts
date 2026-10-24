import * as Y from "yjs";
import type { DocumentSession } from "./document";
import {
  ideDigest,
  ideFiles,
  readIdeFile,
  readIdeProject,
  IDE_TEXT_LIMIT,
} from "./canvasIde";
import {
  IDE_LANGUAGE_LIMITS,
  type LanguageFile,
  type LanguageRenamePlan,
  type LanguageSnapshot,
} from "./ideLanguageProtocol";

function currentFiles(
  session: DocumentSession,
  projectId: string,
): LanguageFile[] {
  if (
    !readIdeProject(
      session.snapshot().objects.find((item) => item.id === projectId),
    )
  )
    throw Error("관리형 프로젝트를 찾을 수 없습니다.");
  const files = ideFiles(session.snapshot().objects, projectId)
    .filter((item) => readIdeFile(item)?.encoding === "utf-8")
    .map((file) => ({
      id: file.id,
      path: readIdeFile(file)!.path,
      text: file.text,
    }));
  return files;
}
export function ideLanguageFiles(
  session: DocumentSession,
  projectId: string,
): LanguageFile[] {
  const files = currentFiles(session, projectId);
  if (
    files.length > IDE_LANGUAGE_LIMITS.files ||
    files.reduce(
      (bytes, file) => bytes + new TextEncoder().encode(file.text).length,
      0,
    ) > IDE_LANGUAGE_LIMITS.bytes
  )
    throw Error("언어 도구는 128파일·텍스트 합계 4MiB까지 지원합니다.");
  return files;
}
export async function captureIdeLanguageSnapshot(
  session: DocumentSession,
  projectId: string,
): Promise<LanguageSnapshot> {
  const files = ideLanguageFiles(session, projectId),
    input = JSON.stringify({ projectId, files }),
    revision = await ideDigest(input);
  if (
    JSON.stringify({
      projectId,
      files: ideLanguageFiles(session, projectId),
    }) !== input
  )
    throw Error(
      "언어 요청을 준비하는 동안 파일이 바뀌었습니다. 최신 소스에서 다시 시도하세요.",
    );
  return { projectId, revision, files };
}
export function ideLanguageSnapshotCurrent(
  session: DocumentSession,
  snapshot: LanguageSnapshot,
): boolean {
  try {
    const files = currentFiles(session, snapshot.projectId);
    return (
      files.length === snapshot.files.length &&
      files.every(
        (file, index) =>
          file.id === snapshot.files[index].id &&
          file.path === snapshot.files[index].path &&
          file.text === snapshot.files[index].text,
      )
    );
  } catch {
    return false;
  }
}
/** Validate every source and range first, then change all files in a single user undo unit. */
export function applyIdeLanguageRename(
  session: DocumentSession,
  plan: LanguageRenamePlan,
) {
  if (!session.editable)
    throw Error("이름 변경을 적용할 편집 권한이 없습니다.");
  if (
    !plan ||
    plan.kind !== "rename" ||
    !plan.edits.length ||
    plan.edits.length > 1000 ||
    !ideLanguageSnapshotCurrent(session, {
      projectId: plan.projectId,
      revision: plan.revision,
      files: plan.sources,
    })
  )
    throw Error(
      "검토 이후 소스가 바뀌었습니다. 현재 파일을 보존했으며 이름 변경을 다시 검토해야 합니다.",
    );
  const prepared: { text: Y.Text; edits: typeof plan.edits }[] = [];
  for (const fileId of new Set(plan.edits.map((edit) => edit.fileId))) {
    const file = plan.sources.find((source) => source.id === fileId),
      text = session.objects.get(fileId)?.get("text");
    if (!file || !(text instanceof Y.Text) || text.toString() !== file.text)
      throw Error("파일 정본이 달라 이름 변경을 적용하지 않았습니다.");
    const edits = plan.edits
      .filter((edit) => edit.fileId === fileId)
      .sort((a, b) => b.start - a.start);
    let next = file.text,
      boundary = file.text.length;
    for (const edit of edits) {
      if (
        edit.path !== file.path ||
        !Number.isInteger(edit.start) ||
        !Number.isInteger(edit.length) ||
        edit.start < 0 ||
        edit.length < 1 ||
        edit.start + edit.length > boundary ||
        typeof edit.text !== "string" ||
        edit.text.length > 512
      )
        throw Error("이름 변경의 위치·겹침·텍스트가 유효하지 않습니다.");
      boundary = edit.start;
      next =
        next.slice(0, edit.start) +
        edit.text +
        next.slice(edit.start + edit.length);
    }
    if (new TextEncoder().encode(next).length > IDE_TEXT_LIMIT)
      throw Error("이름 변경 결과가 파일 한도를 초과합니다.");
    prepared.push({ text, edits });
  }
  session.undoManager.stopCapturing();
  session.transact(() => {
    for (const file of prepared)
      for (const edit of file.edits) {
        file.text.delete(edit.start, edit.length);
        if (edit.text) file.text.insert(edit.start, edit.text);
      }
  });
  session.undoManager.stopCapturing();
}
