import type { CanvasObject } from "../document";
import type { SurfaceProps } from "./types";
import { assertExecution } from "./model";
import { fingerprint, referenceIndex } from "./versions";

// Capture the exact readable inputs for an async job and revalidate before any
// document change. A switch to private access also invalidates a pending job.
export function prepare(props: SurfaceProps, refs: CanvasObject[] = []) {
  const { object, session, readOnly } = props;
  const captured = [
    ...new Map([object, ...refs].map((o) => [o.id, o])).values(),
  ];
  function check() {
    if (readOnly) throw Error("읽기 전용입니다.");
    const owner = assertExecution(session, object.id),
      all = session.snapshot().objects;
    const index = referenceIndex(all);
    for (const o of captured) {
      const now = index.get(o.id);
      if (!now || fingerprint(now) !== fingerprint(o))
        throw Error("작업 중 원본이 바뀌었거나 접근이 제한되었습니다.");
    }
    return { owner, all };
  }
  check();
  return { captured, check };
}
