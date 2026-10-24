import { useEffect, useState } from "react";
import * as Y from "yjs";
import { CollaborativeText } from "./content";
import DesignContent from "./DesignContent";
import { resolveDesignTree, setSharedPath } from "./design";
import {
  insertObject,
  type CanvasObject,
  type DocumentSession,
} from "./document";
import { generateScript, scriptSpec } from "./scriptEngine";
import { SCRIPT_LIMITS, type ScriptInput } from "./scriptRuntime";

function useScript(object: CanvasObject) {
  const [attempt, setAttempt] = useState(0);
  const key = JSON.stringify([
    object.id,
    object.text,
    object.width,
    object.height,
    object.data.script,
  ]);
  const [result, setResult] = useState<{
    key: string;
    nodes: CanvasObject[];
    error: string;
    pending: boolean;
  }>({ key: "", nodes: [], error: "", pending: true });
  useEffect(() => {
    const controller = new AbortController();
    setResult({ key, nodes: [], error: "", pending: true });
    const timer = setTimeout(() => {
      void generateScript({ ...object, x: 0, y: 0 }, controller.signal)
        .then((nodes) => {
          if (!controller.signal.aborted)
            setResult({ key, nodes, error: "", pending: false });
        })
        .catch((error) => {
          if (!controller.signal.aborted)
            setResult({
              key,
              nodes: [],
              error: error instanceof Error ? error.message : "생성 실패",
              pending: false,
            });
        });
    }, 120);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // Position, comments and peer presence do not affect the generator input.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);
  useEffect(() => {
    const retry = (event: Event) => {
      if ((event as CustomEvent<string>).detail === object.id)
        setAttempt((value) => value + 1);
    };
    window.addEventListener("workanything:script-retry", retry);
    return () => window.removeEventListener("workanything:script-retry", retry);
  }, [object.id]);
  return { ...result, pending: result.pending || result.key !== key };
}
export function ScriptContent({ object }: { object: CanvasObject }) {
  const result = useScript(object);
  if (result.pending)
    return (
      <div className="object-error" role="status">
        Script로 레이어 생성 중…
      </div>
    );
  if (result.error)
    return (
      <div className="object-error" role="alert">
        {result.error}
      </div>
    );
  const root = {
    ...object,
    kind: "frame",
    text: "",
    x: 0,
    y: 0,
    data: { design: { layout: { direction: "none", clip: true } } },
  };
  const tree = resolveDesignTree([root, ...result.nodes], root.id);
  return (
    <div
      data-script-result={object.id}
      style={{ height: "100%", pointerEvents: "none" }}
    >
      <DesignContent
        object={{
          ...tree,
          data: {
            ...tree.data,
            __resolvedChildren: tree.children,
            __resolvedIssues: tree.issues,
          },
        }}
      />
    </div>
  );
}
export default function ScriptPanel({
  object,
  session,
}: {
  object: CanvasObject;
  session: DocumentSession;
}) {
  const spec = scriptSpec(object),
    result = useScript(object),
    [error, setError] = useState("");
  const [inputId, setInputId] = useState(""),
    [inputType, setInputType] = useState<ScriptInput["type"]>("number");
  if (!spec)
    return (
      <section className="inspector-section">
        <p role="alert">
          지원하지 않는 Script 형식입니다. JSON 원본은 보존합니다.
        </p>
      </section>
    );
  const write = (id: string, value: unknown) => {
    session.undoManager.stopCapturing();
    session.transact(() => {
      const map = session.objects.get(object.id);
      if (map) setSharedPath(map, `data.script.values.${id}`, value);
    });
    session.undoManager.stopCapturing();
  };
  const freeze = () => {
    try {
      const current = session.objects.get(object.id)?.toJSON() as
        CanvasObject | undefined;
      if (
        !current ||
        current.text !== object.text ||
        JSON.stringify(current.data.script) !==
          JSON.stringify(object.data.script) ||
        current.width !== object.width ||
        current.height !== object.height
      )
        throw new Error("Script가 변경되었습니다. 새 결과를 확인하세요.");
      const mapping = new Map(
        result.nodes.map((node) => [node.id, crypto.randomUUID()]),
      );
      session.undoManager.stopCapturing();
      session.transact(() => {
        const data = structuredClone(current.data);
        data.scriptArchive = {
          namespace: "workanything.script-archive.v1",
          source: current.text,
          spec: data.script,
        };
        // Keep the inactive input map while the kind is a frame. Deleting the
        // Y.Map would tombstone a peer's offline input and undo could restore
        // only defaults. The frame never evaluates this retained definition.
        session.replaceData(current.id, data);
        session.update(current.id, { kind: "frame" });
        const text = session.objects.get(current.id)?.get("text") as Y.Text;
        if (text?.length) text.delete(0, text.length);
        for (const node of result.nodes)
          insertObject(session.doc, {
            ...node,
            id: mapping.get(node.id)!,
            x: current.x + node.x,
            y: current.y + node.y,
            parentId:
              node.parentId === current.id
                ? current.id
                : mapping.get(node.parentId!),
          });
      });
      session.undoManager.stopCapturing();
      setError("");
    } catch (error) {
      setError(error instanceof Error ? error.message : "변환 실패");
    }
  };
  return (
    <section
      className="inspector-section script-panel"
      aria-label="Script 생성 설정"
    >
      <h3>Code on Canvas</h3>
      <p className="fine-print">
        원문과 입력을 함께 편집합니다. 결과는 기기에서 계산하며 문서 이력에
        자동으로 추가하지 않습니다.
      </p>
      <fieldset disabled={!session.editable}>
        {Object.values(spec.inputs).map((input) => {
          const value = spec.values[input.id] ?? input.default;
          return (
            <label className="field-label" key={input.id}>
              {input.label}
              {input.type === "boolean" ? (
                <input
                  aria-label={`Script ${input.label}`}
                  type="checkbox"
                  checked={Boolean(value)}
                  onChange={(event) => write(input.id, event.target.checked)}
                />
              ) : input.type === "select" ? (
                <select
                  aria-label={`Script ${input.label}`}
                  value={String(value)}
                  onChange={(event) => write(input.id, event.target.value)}
                >
                  {input.options?.map((option) => (
                    <option key={option}>{option}</option>
                  ))}
                </select>
              ) : (
                <input
                  aria-label={`Script ${input.label}`}
                  type={
                    input.type === "number"
                      ? "number"
                      : input.type === "color"
                        ? "color"
                        : "text"
                  }
                  min={input.min}
                  max={input.max}
                  value={String(value)}
                  onChange={(event) =>
                    write(
                      input.id,
                      input.type === "number"
                        ? Number(event.target.value)
                        : event.target.value,
                    )
                  }
                />
              )}
            </label>
          );
        })}
        <details>
          <summary>입력 정의 관리</summary>
          <label className="field-label">
            입력 ID
            <input
              aria-label="새 Script 입력 ID"
              value={inputId}
              onChange={(event) => setInputId(event.target.value)}
              placeholder="spacing"
            />
          </label>
          <label className="field-label">
            타입
            <select
              aria-label="새 Script 입력 타입"
              value={inputType}
              onChange={(event) =>
                setInputType(event.target.value as ScriptInput["type"])
              }
            >
              {["number", "string", "boolean", "color", "select"].map(
                (type) => (
                  <option key={type}>{type}</option>
                ),
              )}
            </select>
          </label>
          <button
            className="secondary"
            onClick={() => {
              if (
                !/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(inputId) ||
                ["prototype", "constructor", "__proto__"].includes(inputId) ||
                spec.inputs[inputId] ||
                Object.keys(spec.inputs).length >= 32
              ) {
                setError(
                  "입력 ID는 영문자로 시작하는 고유한 이름이어야 하며 최대 32개입니다.",
                );
                return;
              }
              const input: ScriptInput = {
                id: inputId,
                label: inputId,
                type: inputType,
                default:
                  inputType === "number"
                    ? 0
                    : inputType === "boolean"
                      ? false
                      : inputType === "color"
                        ? "#2559d6"
                        : inputType === "select"
                          ? "첫째"
                          : "",
                ...(inputType === "select"
                  ? { options: ["첫째", "둘째"] }
                  : {}),
              };
              session.undoManager.stopCapturing();
              session.transact(() => {
                const map = session.objects.get(object.id);
                if (map)
                  setSharedPath(map, `data.script.inputs.${inputId}`, input);
              });
              session.undoManager.stopCapturing();
              setInputId("");
              setError("");
            }}
          >
            Script 입력 추가
          </button>
          {Object.values(spec.inputs).map((input) => (
            <div className="button-row" key={input.id}>
              <code>
                {input.id} · {input.type}
              </code>
              <button
                aria-label={`Script 입력 ${input.id} 삭제`}
                onClick={() => {
                  session.undoManager.stopCapturing();
                  session.transact(() => {
                    const map = session.objects.get(object.id);
                    if (map) {
                      setSharedPath(
                        map,
                        `data.script.inputs.${input.id}`,
                        undefined,
                      );
                      setSharedPath(
                        map,
                        `data.script.values.${input.id}`,
                        undefined,
                      );
                    }
                  });
                  session.undoManager.stopCapturing();
                }}
              >
                삭제
              </button>
            </div>
          ))}
        </details>
        <label className="field-label">공유 JavaScript 원문</label>
        <div className="inspector-editor">
          <CollaborativeText
            session={session}
            objectId={object.id}
            code
            readOnly={!session.editable}
          />
        </div>
        <button
          className="secondary"
          disabled={result.pending || !!result.error}
          onClick={freeze}
        >
          일반 레이어로 변환
        </button>
        <button
          className="secondary"
          onClick={() =>
            window.dispatchEvent(
              new CustomEvent("workanything:script-retry", {
                detail: object.id,
              }),
            )
          }
        >
          Script 다시 계산
        </button>
      </fieldset>
      {result.pending ? (
        <p role="status">입력으로 결과를 계산하는 중…</p>
      ) : result.error ? (
        <p className="field-error" role="alert">
          {result.error}
        </p>
      ) : (
        <p role="status">파생 레이어 {result.nodes.length}개</p>
      )}
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
      <p className="fine-print">
        최대 {SCRIPT_LIMITS.nodes}개 · 계산 {SCRIPT_LIMITS.executionMs}ms · JS
        heap 8MiB. DOM·네트워크·파일·현재 시각·난수·비동기 함수는 제공하지
        않습니다. 입력 정의는 오브젝트 JSON에서
        number/string/boolean/color/select로 설정합니다.
      </p>
    </section>
  );
}
