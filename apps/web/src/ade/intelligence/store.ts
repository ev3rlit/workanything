import type { CanvasObject, DocumentSession } from "../../document";
import { assertExecution, commit, record } from "../model";
import { fingerprint, referenceIndex, versions } from "../versions";
import { queries } from "./graph";

export async function annotate(
  session: DocumentSession,
  explorer: CanvasObject,
  subject: CanvasObject,
  kind: "reason" | "assumption",
  note: string,
) {
  const actor = session.auth.user.id;
  assertExecution(session, explorer.id);
  if (!note.trim() || note.length > 8000)
    throw Error("1~8,000자로 기록하세요.");
  const sourceVersions = await versions([subject]);
  const now = referenceIndex(session.snapshot().objects).get(subject.id);
  if (
    !now ||
    actor !== session.auth.user.id ||
    fingerprint(now) !== fingerprint(subject)
  )
    throw Error("근거가 바뀌었습니다. 원본을 다시 확인하세요.");
  const origin = assertExecution(session, explorer.id);
  const result = record(
    session,
    origin,
    now.title + " · " + queries[kind],
    note.trim(),
    {
      kind,
      actor,
      inHistory: true,
      sourceVersions,
      originalId: now.id,
    },
    [now],
  );
  commit(session, result);
  return result[0];
}
