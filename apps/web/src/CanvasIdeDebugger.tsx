import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { DocumentSession } from "./document";
import { type IdeSnapshot, readIdeFile } from "./canvasIde";
import { debugIdeSnapshotBrowser } from "./BrowserPanel";
import "./canvas-ide-debugger.css";

type Source = {
  id: string;
  path: string;
  digest: string;
  stale: boolean;
  mapped: boolean;
};
type Frame = {
  id: string;
  functionName: string;
  line: number;
  column: number;
  file: Source | null;
};
type Point = {
  id: string;
  fileId: string;
  path: string;
  digest: string;
  line: number;
  column: number;
  stale: boolean;
  actual: { line: number; column: number }[];
};
type DebugState = {
  enabled: boolean;
  paused: boolean;
  pauseId: number;
  snapshotId: string;
  reason: string;
  rejectedScripts: number;
  frames: Frame[];
  files: Source[];
  breakpoints: Point[];
};
type Remote = {
  type: string;
  value?: string | number | boolean | null;
  description: string;
  objectId?: string;
  expandable: boolean;
  proxyNotExpanded?: boolean;
};
type Property = { name: string; value: Remote; accessor: boolean };
type Properties = { properties: Property[]; truncated: boolean };
type FrameDetail = {
  scopes: { type: string; name: string; object: Remote }[];
  locals: Properties;
  state: DebugState;
};
type Props = {
  session: DocumentSession;
  viewId: string;
  nativeId: string;
  snapshot: IdeSnapshot;
  onPaused: (paused: boolean) => void;
  onSource: (
    fileId: string,
    line: number,
    column: number,
    source: string,
  ) => void;
};

export default function CanvasIdeDebugger({
  session,
  viewId,
  nativeId,
  snapshot,
  onPaused,
  onSource,
}: Props) {
  const document = useSyncExternalStore(session.subscribe, session.snapshot);
  const [state, setState] = useState<DebugState | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState(""),
    [line, setLine] = useState("1"),
    [column, setColumn] = useState("1");
  const [detail, setDetail] = useState<FrameDetail | null>(null),
    [expanded, setExpanded] = useState<{
      name: string;
      value: Properties;
    } | null>(null);
  const current = useRef(state),
    attached = useRef(false),
    alive = useRef(true),
    action = useRef(false),
    pausedCallback = useRef(onPaused);
  current.current = state;
  pausedCallback.current = onPaused;
  const apply = (next: DebugState) => {
    if (!alive.current) return;
    if (next.snapshotId !== snapshot.id)
      throw Error("이전 실행의 디버거 응답입니다.");
    const prior = current.current;
    if (prior?.pauseId !== next.pauseId || prior.paused !== next.paused) {
      setDetail(null);
      setExpanded(null);
    }
    current.current = next;
    setState(next);
    pausedCallback.current(next.paused);
  };
  const call = (operation: Record<string, unknown>) =>
    debugIdeSnapshotBrowser(session, viewId, nativeId, snapshot.id, operation);
  const execute = async (
    operation: Record<string, unknown>,
    accept?: (value: any) => void,
  ) => {
    if (action.current) return;
    action.current = true;
    if (operation.action === "attach") attached.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await call(operation);
      if (alive.current) {
        if (accept) accept(result);
        else apply(result as DebugState);
      }
    } catch (failure) {
      if (operation.action === "attach") attached.current = false;
      if (alive.current)
        setError(
          failure instanceof Error ? failure.message : "디버거 작업 실패",
        );
    } finally {
      action.current = false;
      if (alive.current) setBusy(false);
    }
  };
  useEffect(() => {
    alive.current = true;
    const timer = setInterval(() => {
      if (!attached.current || action.current) return;
      void execute({ action: "state" });
    }, 750);
    return () => {
      alive.current = false;
      clearInterval(timer);
      pausedCallback.current(false);
      if (attached.current) void call({ action: "detach" }).catch(() => {});
    };
  }, [nativeId, snapshot.id]);
  const file =
    state?.files.find((file) => file.id === selected) ?? state?.files[0];
  const original = snapshot.files.find((item) => item.id === file?.id);
  const canonical = document.objects.find((item) => item.id === file?.id),
    meta = readIdeFile(canonical);
  const sourceStale =
    !original ||
    !canonical ||
    !meta ||
    meta.deleted ||
    meta.projectId !== snapshot.projectId ||
    meta.path !== original.path ||
    canonical.text !== original.text;
  const location = (frame: Frame) => {
    const source = snapshot.files.find((file) => file.id === frame.file?.id);
    if (source?.text !== undefined && !frame.file?.stale)
      onSource(source.id, frame.line, frame.column, source.text);
  };
  const properties = (name: string, object: Remote) => {
    if (!object.objectId || !current.current?.paused) return;
    void execute(
      {
        action: "properties",
        pauseId: current.current.pauseId,
        objectId: object.objectId,
      },
      (value: Properties) => setExpanded({ name, value }),
    );
  };
  const rows = (values: Properties) => (
    <>
      <dl>
        {values.properties.map((property, index) => (
          <div key={index}>
            <dt>{property.name}</dt>
            <dd>
              {property.value.expandable ? (
                <button
                  disabled={busy}
                  onClick={() => properties(property.name, property.value)}
                >
                  {property.value.description || property.value.type}
                </button>
              ) : property.accessor ? (
                "접근자 · 자동 평가하지 않음"
              ) : property.value.proxyNotExpanded ? (
                "Proxy · 펼치지 않음"
              ) : property.value.value === null ||
                property.value.value === undefined ? (
                property.value.description || property.value.type
              ) : (
                String(property.value.value)
              )}
            </dd>
          </div>
        ))}
      </dl>
      {values.truncated ? <p>처음 200개 속성만 표시합니다.</p> : null}
    </>
  );
  return (
    <section className="ide-debugger" aria-label="JavaScript 디버거">
      <p>
        내 기기 실행의 외부 JS·mjs 원문만 연결합니다. TS·inline HTML·source map
        위치와 임의 표현식 평가는 지원하지 않습니다. 변수와 중단점은 이 실행에만
        남습니다.
      </p>
      {!state?.enabled ? (
        <button
          disabled={busy || !session.editable}
          onClick={() =>
            void execute(
              { action: "attach", snapshot },
              (value: DebugState) => {
                attached.current = true;
                apply(value);
              },
            )
          }
        >
          디버거 연결
        </button>
      ) : (
        <>
          <div className="ide-runtime-controls">
            <button
              disabled={busy}
              onClick={() =>
                void execute({ action: "detach" }, () => {
                  attached.current = false;
                  setState(null);
                  current.current = null;
                  setDetail(null);
                  setExpanded(null);
                  pausedCallback.current(false);
                })
              }
            >
              디버거 해제
            </button>
            <button
              disabled={busy || state.paused}
              onClick={() => void execute({ action: "pause" })}
            >
              일시 중지
            </button>
            <button
              disabled={busy || !state.paused}
              onClick={() =>
                void execute({ action: "resume", pauseId: state.pauseId })
              }
            >
              계속 실행
            </button>
            {(
              [
                ["stepOver", "다음 줄"],
                ["stepInto", "함수 안으로"],
                ["stepOut", "함수 밖으로"],
              ] as const
            ).map(([action, label]) => (
              <button
                key={action}
                disabled={busy || !state.paused}
                onClick={() => void execute({ action, pauseId: state.pauseId })}
              >
                {label}
              </button>
            ))}
          </div>
          <p role="status">
            {state.paused ? "중단됨" : "실행 중"} · snapshot{" "}
            {snapshot.id.slice(0, 16)}
            {state.reason && state.paused ? ` · ${state.reason}` : ""}
          </p>
          <label>
            디버그 파일
            <select
              aria-label="디버그 파일"
              value={file?.id ?? ""}
              onChange={(event) => setSelected(event.target.value)}
            >
              {state.files.map((file) => (
                <option key={file.id} value={file.id}>
                  {file.path}
                  {file.mapped ? "" : " · 아직 연결되지 않음"}
                </option>
              ))}
            </select>
          </label>
          <label>
            중단점 행
            <input
              aria-label="중단점 행"
              type="number"
              min="1"
              value={line}
              onChange={(event) => setLine(event.target.value)}
            />
          </label>
          <label>
            중단점 열
            <input
              aria-label="중단점 열"
              type="number"
              min="1"
              value={column}
              onChange={(event) => setColumn(event.target.value)}
            />
          </label>
          <button
            disabled={busy || sourceStale || !file?.mapped || file.stale}
            onClick={() =>
              file &&
              void execute({
                action: "breakpoint",
                fileId: file.id,
                path: file.path,
                digest: file.digest,
                line: Number(line),
                column: Number(column),
              })
            }
          >
            중단점 추가
          </button>
          {sourceStale || file?.stale ? (
            <p role="status">
              소스가 변경되었습니다. 이전 코드 위치에 중단점을 적용하지
              않습니다. 다시 실행하세요.
            </p>
          ) : null}
          <ul aria-label="중단점 목록">
            {state.breakpoints.map((point) => (
              <li key={point.id}>
                {point.path}:{point.line}:{point.column}
                {point.stale ? " · 이전 소스" : ""}{" "}
                <button
                  disabled={busy}
                  onClick={() =>
                    void execute({
                      action: "removeBreakpoint",
                      breakpointId: point.id,
                    })
                  }
                >
                  중단점 제거
                </button>
              </li>
            ))}
          </ul>
          {state.paused ? (
            <>
              <ol aria-label="호출 스택">
                {state.frames.map((frame) => (
                  <li key={frame.id}>
                    <button
                      disabled={busy}
                      onClick={() =>
                        void execute(
                          {
                            action: "frame",
                            frameId: frame.id,
                            pauseId: state.pauseId,
                          },
                          (value: FrameDetail) => {
                            apply(value.state);
                            setDetail(value);
                            setExpanded(null);
                          },
                        )
                      }
                    >
                      {frame.functionName || "익명 함수"} ·{" "}
                      {frame.file
                        ? `${frame.file.path}:${frame.line}:${frame.column}`
                        : "매핑되지 않은 코드"}
                    </button>
                    {frame.file ? (
                      <button
                        disabled={frame.file.stale || busy}
                        onClick={() => location(frame)}
                      >
                        소스 위치
                      </button>
                    ) : null}
                  </li>
                ))}
              </ol>
              {detail ? (
                <div aria-label="변수와 범위">
                  <h4>지역 변수</h4>
                  {rows(detail.locals)}
                  <h4>범위</h4>
                  <ul>
                    {detail.scopes.map((scope, index) => (
                      <li key={index}>
                        <button
                          disabled={busy || !scope.object.expandable}
                          onClick={() => properties(scope.type, scope.object)}
                        >
                          {scope.type} {scope.name}
                        </button>
                      </li>
                    ))}
                  </ul>
                  {expanded ? (
                    <div aria-label="변수 속성">
                      <h4>{expanded.name}</h4>
                      {rows(expanded.value)}
                    </div>
                  ) : null}
                </div>
              ) : (
                <p>호출 스택의 함수를 선택하면 지역 변수와 범위를 읽습니다.</p>
              )}
            </>
          ) : null}
          {state.rejectedScripts ? (
            <p>
              원문 SHA 또는 sourceURL 검사를 통과하지 않은 스크립트{" "}
              {state.rejectedScripts}개를 연결하지 않았습니다.
            </p>
          ) : null}
        </>
      )}
      {error ? <p role="alert">{error}</p> : null}
    </section>
  );
}
