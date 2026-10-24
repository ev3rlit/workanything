import { useEffect, useState } from "react";
import { api } from "./api";
import { isStoredAsset, readAsset } from "./assetSource";
import type { CanvasObject, DocumentSession } from "./document";
import { slideFrames } from "./teamModel";
import { slideHtml } from "./presentation";
import {
  evidenceOf,
  parseReport,
  reportLogHash,
  reportObject,
  type TestReport,
} from "./teamEvidence";
import { ReviewComments } from "./ReviewObjects";
import "./team.css";
import StaticFrame from "./StaticFrame";
type Snapshot = {
  kind: string;
  url: string;
  observedAt?: string;
  sourceRef?: string;
  browserRevision?: number;
  source?: {
    revision?: string;
    fingerprint?: string;
    status?: string;
    verification?: string;
  };
};
function snapshot(object: CanvasObject) {
  const value = object.data.snapshot as Snapshot | undefined;
  return !object.kind.startsWith("plugin:") &&
    value?.kind === "browser" &&
    isStoredAsset(value.url)
    ? value
    : undefined;
}
export default function TeamPanel({
  session,
  objects,
  selected,
  projectId,
}: {
  session: DocumentSession;
  objects: CanvasObject[];
  selected: string[];
  projectId: string;
}) {
  const frames = slideFrames(objects),
    snapshots = objects.filter((o) => snapshot(o)),
    [tab, setTab] = useState("compare"),
    [design, setDesign] = useState(
      () =>
        frames.find((f) => selected.includes(f.id))?.id ?? frames[0]?.id ?? "",
    ),
    [runtime, setRuntime] = useState(() => snapshots[0]?.id ?? ""),
    [mode, setMode] = useState("side"),
    [opacity, setOpacity] = useState(0.5),
    [html, setHtml] = useState(""),
    [size, setSize] = useState({ width: 640, height: 360 }),
    [image, setImage] = useState(""),
    [error, setError] = useState(""),
    [warnings, setWarnings] = useState<string[]>([]),
    [report, setReport] = useState<TestReport | null>(null),
    [verified, setVerified] = useState(false),
    [start, setStart] = useState(1),
    [end, setEnd] = useState(1),
    [confirm, setConfirm] = useState(false),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [entry, setEntry] = useState("");
  const frame = frames.find((f) => f.id === design),
    object = snapshots.find((o) => o.id === runtime),
    captured = object ? snapshot(object) : undefined,
    entryObject = objects.find((o) => o.id === entry),
    entries = objects.filter(evidenceOf);
  useEffect(() => {
    if (!frame) return;
    const controller = new AbortController();
    setHtml("");
    void slideHtml(frame, session, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) {
          setHtml(value.html);
          setSize({ width: value.width, height: value.height });
          setWarnings(value.warnings);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(err.message);
      });
    return () => controller.abort();
  }, [frame, session]);
  useEffect(() => {
    setImage("");
    if (!captured) return;
    const controller = new AbortController();
    let url = "";
    void readAsset(captured.url, session.auth.token, controller.signal)
      .then(async (blob) => {
        if (
          blob.size > 16 * 1024 * 1024 ||
          !/^image\/(png|jpeg|webp)$/.test(blob.type)
        )
          throw Error("고정 캡처는 16MiB 이하 PNG/JPEG/WebP만 비교합니다.");
        url = URL.createObjectURL(blob);
        if (!controller.signal.aborted) setImage(url);
        else URL.revokeObjectURL(url);
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(err.message);
      });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [captured, session.auth.token]);
  const ingest = async () => {
    if (!report || !confirm || !session.editable) return;
    setBusy(true);
    setError("");
    try {
      const evidence = reportObject(
        report,
        start,
        end,
        session.snapshot().revision,
        selected,
        verified,
      );
      await api(
        `/canvases/${session.canvasId}/commands`,
        session.auth.token,
        "POST",
        {
          protocolVersion: 1,
          schemaVersion: 1,
          idempotencyKey: crypto.randomUUID(),
          expectedRevision: session.snapshot().revision,
          operations: [{ type: "create", object: evidence }],
        },
      );
      setNotice(
        "검토한 로그 구간을 공통 문서에 저장했습니다. 다른 참여자도 같은 원문과 의견을 봅니다.",
      );
      setReport(null);
      setConfirm(false);
      setEntry(evidence.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "결과 공유 실패");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="team-panel" aria-label="실행과 검증 검토">
      <div className="dashboard-tabs" role="group" aria-label="검토 종류">
        <button
          aria-pressed={tab === "compare"}
          onClick={() => setTab("compare")}
        >
          시안·실행 비교
        </button>
        <button aria-pressed={tab === "tests"} onClick={() => setTab("tests")}>
          테스트·CI 근거
        </button>
      </div>
      {error ? (
        <p className="error-banner" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="team-notice" role="status">
          {notice}
        </p>
      ) : null}
      {tab === "compare" ? (
        <>
          <p>
            시안은 현재 문서의 정적 렌더링, 실행 결과는 사용자가 명시적으로
            저장한 고정 캡처입니다. 비교 화면에서 실행·새 캡처·외부 요청을 자동
            시작하지 않습니다.
          </p>
          <div className="team-comparison-filters">
            <label>
              시안 프레임
              <select
                aria-label="비교 시안 프레임"
                value={design}
                onChange={(e) => setDesign(e.target.value)}
              >
                <option value="">선택하세요</option>
                {frames.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.title}
                  </option>
                ))}
              </select>
            </label>
            <label>
              고정 실행 캡처
              <select
                aria-label="비교 실행 캡처"
                value={runtime}
                onChange={(e) => setRuntime(e.target.value)}
              >
                <option value="">선택하세요</option>
                {snapshots.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.title}
                  </option>
                ))}
              </select>
            </label>
            <label>
              배치
              <select
                aria-label="비교 배치"
                value={mode}
                onChange={(e) => setMode(e.target.value)}
              >
                <option value="side">나란히</option>
                <option value="overlay">겹쳐 보기</option>
              </select>
            </label>
          </div>
          {captured ? (
            <dl className="team-provenance">
              <dt>캡처 시점</dt>
              <dd>{captured.observedAt ?? "미확인"}</dd>
              <dt>반영 소스</dt>
              <dd>
                <code>{captured.source?.revision ?? "미확인"}</code>
              </dd>
              <dt>지문·검증</dt>
              <dd>
                <code>{captured.source?.fingerprint ?? "미확인"}</code> ·{" "}
                {captured.source?.verification ?? "외부 캡처 자기 보고"} /{" "}
                {captured.source?.status ?? "현재 상태 미확인"}
              </dd>
              <dt>페이지 변경 번호</dt>
              <dd>
                {captured.browserRevision ?? "미확인"} · 자동 최신화하지 않음
              </dd>
            </dl>
          ) : (
            <p className="team-empty">
              실행 브라우저에서 ‘고정 캡처 저장’을 명시적으로 선택한 뒤
              비교하세요.
            </p>
          )}
          {mode === "overlay" ? (
            <label>
              실행 캡처 불투명도 {Math.round(opacity * 100)}%
              <input
                aria-label="실행 캡처 불투명도"
                type="range"
                min="0"
                max="1"
                step=".05"
                value={opacity}
                onChange={(e) => setOpacity(Number(e.target.value))}
              />
            </label>
          ) : null}
          <div className={`team-comparison compare-${mode}`}>
            <div className="comparison-design">
              <strong>시안 · 현재 문서</strong>
              {html ? (
                <StaticFrame
                  title="비교 시안 정적 보기"
                  html={html}
                  width={size.width}
                  height={size.height}
                />
              ) : (
                <p>시안 프레임을 선택하세요.</p>
              )}
            </div>
            <div
              className="comparison-runtime"
              style={mode === "overlay" ? { opacity } : undefined}
            >
              <strong>실행 · 고정 캡처</strong>
              {image ? (
                <img src={image} alt="명시적으로 저장한 실행 캡처" />
              ) : (
                <p>비교할 고정 캡처가 없습니다.</p>
              )}
            </div>
          </div>
          {warnings.length ? (
            <p className="fine-print">
              정적 렌더링 참고: {warnings.join(" · ")}
            </p>
          ) : null}
        </>
      ) : (
        <>
          <p>
            실제로 실행한 로컬 테스트·CI 결과의 선택 구간을 문서에 연결합니다.
            업로드된 결과는 작성자가 제공한 근거이며, 서버가 실행이나 소스
            최신성을 인증하지 않습니다.
          </p>
          <details>
            <summary>실제 실행 보고서 만들기</summary>
            <code>
              task ci:record -- --allow-process --output &lt;private.json&gt;
              --cwd &lt;checkout&gt; --workspace app --scenario &quot;회귀
              검사&quot; -- node --test
            </code>
            <p>
              출력 JSON은 장치의 0600 파일입니다. 로그 원본은 자동 공유하지
              않습니다. 이미 실행한 CI pipeline에서도 같은 명령으로 실제 exit
              code·시간·선택 소스 지문을 기록할 수 있습니다.
            </p>
          </details>
          <label>
            실제 실행 보고서 JSON
            <input
              aria-label="실제 실행 보고서 JSON"
              type="file"
              accept="application/json,.json"
              disabled={!session.editable}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                setError("");
                setReport(null);
                setVerified(false);
                setConfirm(false);
                if (file.size > 2 * 1024 * 1024) {
                  setError("보고서는 최대 2MiB입니다.");
                  return;
                }
                void file
                  .text()
                  .then(async (text) => {
                    const value = parseReport(text),
                      valid = await reportLogHash(value);
                    if (!valid)
                      throw Error("원본 로그 해시가 일치하지 않습니다.");
                    setReport(value);
                    setVerified(true);
                    setStart(1);
                    setEnd(Math.min(value.log.split(/\r?\n/).length, 100));
                  })
                  .catch((err) => setError(err.message));
              }}
            />
          </label>
          {report ? (
            <div className="team-report-preview">
              <h3>
                {report.scenario} ·{" "}
                {report.timedOut
                  ? "시간 제한"
                  : report.exitCode === 0
                    ? "통과"
                    : "실패"}
              </h3>
              <p>
                실제 exit {report.exitCode ?? "없음"} · {report.startedAt} –{" "}
                {report.finishedAt}
              </p>
              <p>
                소스 {report.source.workspaceId} ·{" "}
                {report.source.revision ?? "미확인"} · 로그 SHA-256{" "}
                {verified ? "일치" : "불일치"}
              </p>
              <div className="team-actions">
                <label>
                  시작 행
                  <input
                    aria-label="공유 로그 시작 행"
                    type="number"
                    min="1"
                    value={start}
                    onChange={(e) => {
                      setStart(Number(e.target.value));
                      setConfirm(false);
                    }}
                  />
                </label>
                <label>
                  끝 행
                  <input
                    aria-label="공유 로그 끝 행"
                    type="number"
                    min="1"
                    value={end}
                    onChange={(e) => {
                      setEnd(Number(e.target.value));
                      setConfirm(false);
                    }}
                  />
                </label>
              </div>
              <pre aria-label="공유할 로그 미리보기">
                {report.log
                  .split(/\r?\n/)
                  .slice(Math.max(0, start - 1), Math.max(start, end))
                  .join("\n")}
              </pre>
              <p>
                연결 대상:{" "}
                {selected.length
                  ? selected
                      .map(
                        (id) => objects.find((o) => o.id === id)?.title ?? id,
                      )
                      .join(" · ")
                  : "현재 캔버스 전체"}{" "}
                · 문서 revision <code>{session.snapshot().revision}</code>
              </p>
              <label className="team-check">
                <input
                  type="checkbox"
                  aria-label="선택한 로그 구간과 공유할 내용을 확인했습니다"
                  checked={confirm}
                  onChange={(e) => setConfirm(e.target.checked)}
                />
                선택한 로그 구간과 공유할 내용을 확인했습니다. 원본 로그의
                비밀정보·장치 경로를 검토했습니다.
              </label>
              <button
                className="primary"
                disabled={!confirm || !verified || busy || !session.editable}
                onClick={() => void ingest()}
              >
                검토한 결과 문서에 연결
              </button>
            </div>
          ) : null}
          <label>
            문서에 연결한 검증 결과
            <select
              aria-label="연결한 검증 결과"
              value={entry}
              onChange={(e) => setEntry(e.target.value)}
            >
              <option value="">결과를 선택하세요</option>
              {entries.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.title}
                </option>
              ))}
            </select>
          </label>
          {entryObject && evidenceOf(entryObject) ? (
            <article className="team-evidence-detail">
              <h3>{entryObject.title}</h3>
              <pre>{entryObject.text}</pre>
              <p>
                연결 문서 버전{" "}
                <code>{String(evidenceOf(entryObject)!.canvasRevision)}</code> ·
                대상{" "}
                {((evidenceOf(entryObject)!.targetIds as string[]) ?? []).map(
                  (id) => (
                    <button
                      key={id}
                      onClick={() =>
                        window.dispatchEvent(
                          new CustomEvent("workanything-design-select", {
                            detail: { id },
                          }),
                        )
                      }
                    >
                      {objects.find((o) => o.id === id)?.title ??
                        `삭제된 대상 ${id}`}
                    </button>
                  ),
                )}
              </p>
              <ReviewComments
                object={entryObject}
                session={session}
                readOnly={!session.editable}
              />
            </article>
          ) : null}
        </>
      )}
      <p className="fine-print">
        프로젝트 {projectId}의 문서·첨부 권한을 그대로 사용합니다. 게시한 결과도
        문서 명령·개인 undo·portable backup의 대상입니다.
      </p>
    </section>
  );
}
