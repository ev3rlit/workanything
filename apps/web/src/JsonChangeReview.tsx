import { useState } from "react";
import { getValueByPointer, type Operation } from "fast-json-patch";
import type { CanvasObject, DocumentSession } from "./document";
import { ReviewComments } from "./ReviewObjects";
import "./review-changes.css";
import type { Anchor, JsonValue } from "./dataObjects";

const excerpt = (value: unknown) => {
  const text = value === undefined ? "(없음)" : JSON.stringify(value),
    encoder = new TextEncoder();
  let output = "",
    bytes = 0;
  for (const character of text) {
    bytes += encoder.encode(character).length;
    if (bytes > 420) return output + "…";
    output += character;
  }
  return output;
};
function at(value: JsonValue, path: string) {
  try {
    return path === "" ? value : getValueByPointer(value as object, path);
  } catch {
    return undefined;
  }
}
export default function JsonChangeReview({
  object,
  session,
  target,
  before,
  after,
  operations,
}: {
  object: CanvasObject;
  session: DocumentSession;
  target: { id: string; title: string; text: string };
  before: JsonValue;
  after: JsonValue;
  operations: Operation[];
}) {
  const [selected, setSelected] = useState<{
    anchor: Anchor;
    source: string;
    target: string;
  } | null>(null);
  const stale =
    !!selected &&
    (selected.source !== object.text ||
      selected.target !== target.text ||
      selected.anchor.patch?.targetId !== target.id);
  return (
    <section className="json-change-review" aria-label="JSON 변경별 검토">
      <p>
        {operations.length}개 변경 · 변경을 선택해 해당 경로에 의견을 남깁니다.
      </p>
      <ol>
        {operations.slice(0, 500).map((operation, index) => (
          <li key={`${operation.op}-${operation.path}-${index}`}>
            <button
              disabled={new TextEncoder().encode(operation.path).length > 512}
              aria-label={`변경 ${operation.op} ${operation.path || "/"} 선택`}
              aria-pressed={
                !stale &&
                selected?.anchor.patch?.path === operation.path &&
                selected.anchor.patch.op === operation.op
              }
              onClick={() =>
                setSelected({
                  source: object.text,
                  target: target.text,
                  anchor: {
                    kind: "json-change",
                    patch: {
                      op: operation.op,
                      path: operation.path,
                      before: excerpt(at(before, operation.path)),
                      after: excerpt(at(after, operation.path)),
                      targetId: target.id,
                      targetTitle: target.title.slice(0, 100),
                    },
                  },
                })
              }
            >
              <code>
                {operation.op} {operation.path || "/"}
              </code>
            </button>
            <pre>{excerpt(operation)}</pre>
          </li>
        ))}
      </ol>
      {operations.length > 500 && (
        <p>처음 500개 변경을 표시합니다. 원문을 나눠 검토하세요.</p>
      )}
      {stale && (
        <p role="status">
          원문이나 비교 대상이 바뀌었습니다. 현재 변경을 다시 선택한 뒤 의견을
          남기세요.
        </p>
      )}
      {!selected && (
        <p className="fine-print">
          변경을 선택하면 의견 입력이 열립니다. 기존 의견의 작성 당시 소스는
          계속 확인할 수 있습니다.
        </p>
      )}
      <ReviewComments
        object={object}
        session={session}
        anchor={selected?.anchor ?? { kind: "object" }}
        readOnly={!selected || stale}
      />
    </section>
  );
}
