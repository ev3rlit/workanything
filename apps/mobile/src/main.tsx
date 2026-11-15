import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent,
} from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { installPersonalBridge } from "@workanything/personal-bridge";
import { DocumentSession, type CanvasObject } from "../../web/src/document";
import { CollaborativeText } from "../../web/src/CollaborativeText";
import { personalAssetUrl } from "../../web/src/personalStore";
import "./style.css";

installPersonalBridge({
  pollChanges: false,
  call: (action, payload) => invoke("personal_call", { action, payload }),
});

function Attachment({ object }: { object: CanvasObject }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    let allocated = "";
    void personalAssetUrl(String(object.data.url))
      .then((value) => {
        allocated = value;
        if (active) setUrl(value);
        else URL.revokeObjectURL(value);
      })
      .catch((error: unknown) => setError(String(error)));
    return () => {
      active = false;
      if (allocated) URL.revokeObjectURL(allocated);
    };
  }, [object.data.url]);
  return error ? (
    <p role="alert">{error}</p>
  ) : (
    <img src={url || undefined} alt={object.title} />
  );
}

function Experiment({ session }: { session: DocumentSession }) {
  const state = useSyncExternalStore(session.subscribe, session.snapshot);
  const [zoom, setZoom] = useState(1);
  const drag = useRef<{
    id: string;
    pointer: number;
    x: number;
    y: number;
    left: number;
    top: number;
  } | null>(null);
  function move(event: PointerEvent) {
    const current = drag.current;
    if (!current || current.pointer !== event.pointerId) return;
    session.update(current.id, {
      x: current.left + (event.clientX - current.x) / zoom,
      y: current.top + (event.clientY - current.y) / zoom,
    });
  }
  return (
    <main>
      <nav aria-label="캔버스 도구">
        <strong>iPad 실험</strong>
        <button
          aria-label="실행 취소"
          disabled={!state.undo}
          onClick={() => session.undo()}
        >
          ↶
        </button>
        <button
          aria-label="다시 실행"
          disabled={!state.redo}
          onClick={() => session.redo()}
        >
          ↷
        </button>
        <button
          aria-label="축소"
          onClick={() => setZoom((z) => Math.max(0.4, z - 0.1))}
        >
          −
        </button>
        <button
          aria-label="확대"
          onClick={() => setZoom((z) => Math.min(2, z + 0.1))}
        >
          +
        </button>
      </nav>
      {state.localError ? (
        <p role="alert">
          저장 실패: {state.localError} · 현재 편집을 유지하고 앱을 닫지 마세요.
        </p>
      ) : null}
      <div
        className="viewport"
        aria-label="캔버스"
        data-stored={state.localStored}
        data-ready={state.localReady}
      >
        <div className="board" style={{ transform: `scale(${zoom})` }}>
          {state.objects.map((object) => {
            const editable = object.kind === "sticky" || object.kind === "text";
            return (
              <section
                key={object.id}
                data-object-id={object.id}
                style={{
                  left: object.x,
                  top: object.y,
                  width: object.width,
                  height: object.height,
                  background: object.color,
                }}
              >
                <button
                  className="handle"
                  aria-label={`${object.title} 이동`}
                  disabled={!editable}
                  onPointerDown={(event) => {
                    event.currentTarget.setPointerCapture(event.pointerId);
                    session.undoManager.stopCapturing();
                    drag.current = {
                      id: object.id,
                      pointer: event.pointerId,
                      x: event.clientX,
                      y: event.clientY,
                      left: object.x,
                      top: object.y,
                    };
                  }}
                  onPointerMove={move}
                  onPointerUp={() => {
                    drag.current = null;
                    session.undoManager.stopCapturing();
                  }}
                  onPointerCancel={() => {
                    drag.current = null;
                    session.undoManager.stopCapturing();
                  }}
                >
                  {object.title}
                </button>
                {editable ? (
                  <CollaborativeText
                    session={session}
                    objectId={object.id}
                    label={`${object.title} 본문`}
                  />
                ) : object.kind === "image" ? (
                  <Attachment object={object} />
                ) : (
                  <div className="unsupported">
                    <small>이 앱에서 편집할 수 없는 오브젝트</small>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      </div>
    </main>
  );
}

async function start() {
  const workspace = await invoke<{ canvases: { id: string }[] }>(
    "personal_call",
    { action: "readPersonalWorkspace", payload: {} },
  );
  const canvas = workspace.canvases[0];
  if (!canvas)
    throw Error("실험 캔버스가 없습니다. 원본을 보존하고 파일을 확인하세요.");
  const session = new DocumentSession(canvas.id, {
    scope: "personal",
    token: "",
    user: { id: "mobile-experiment", name: "나", email: "" },
  });
  createRoot(document.getElementById("root")!).render(
    <Experiment session={session} />,
  );
}
void start().catch((error: unknown) => {
  const root = document.getElementById("root")!;
  root.setAttribute("role", "alert");
  root.textContent = `프로젝트를 열지 못했습니다. 원본을 보존했습니다. ${String(error)}`;
});
