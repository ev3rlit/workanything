import { ActiveEditorSurface } from "./EditorActivity";
import UiDraftRecoveryPanel from "./UiDraftRecoveryPanel";
import { lazy, Suspense, useEffect, useState, useRef } from "react";
import {
  AlignLeft,
  ArrowDown,
  ArrowUp,
  Check,
  Eye,
  EyeOff,
  Lock,
  Unlock,
  MessageSquare,
  Puzzle,
  Trash2,
} from "lucide-react";
import { CollaborativeText, safeUrl, type PluginType } from "./content";
import type { CanvasObject, DocumentSession, SessionStatus } from "./document";
import { setInstanceOverride } from "./design";
import { ReviewComments } from "./ReviewObjects";
import { DATA_KINDS } from "./dataObjects";
import { codeReference } from "./objectViews";
import { readIdeView } from "./canvasIde";
import { uploadAsset } from "./importExport";
import "./data-objects.css";
const DesignPanel = lazy(() => import("./DesignPanel"));
const RuntimePanel = lazy(() => import("./RuntimePanel"));
const GitPatchReview = lazy(() => import("./GitPatchReview"));
const BrowserPanel = lazy(() => import("./BrowserPanel"));
const NativeWindowPanel = lazy(() => import("./NativeWindowPanel"));
const ShaderPanel = lazy(() => import("./ShaderPanel"));
const ScriptPanel = lazy(() => import("./ScriptPanel"));
const CodeReferencePanel = lazy(() => import("./CodeReferencePanel"));
const CodeExecutionPanel = lazy(() => import("./CodeExecutionPanel"));
const ImageReviewPanel = lazy(() => import("./ImageReviewPanel"));
const MediaPanel = lazy(() => import("./MediaPanel"));
const ProgressivePanel = lazy(() => import("./ProgressivePanel"));
const DesignFoundationPanel = lazy(() => import("./DesignFoundationPanel"));
const HtmlInspector = lazy(() => import("./HtmlObject"));
const CanvasIdeContent = lazy(() =>
  import("./CanvasIdePanel").then((module) => ({
    default: module.CanvasIdeContent,
  })),
);

function NumberField({
  label,
  value,
  onChange,
  min,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(Math.round(value * 100) / 100)), [value]);
  return (
    <label className="number-field">
      <span>{label}</span>
      <input
        type="number"
        min={min}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          const next = Number(draft);
          if (Number.isFinite(next) && (min === undefined || next >= min)) {
            // Merely focusing an unchanged field must not overwrite a peer's
            // concurrent edit when the two offline documents merge.
            if (next !== value) onChange(next);
          } else setDraft(String(value));
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
    </label>
  );
}

function DataEditor({
  object,
  onChange,
  readOnly = false,
}: {
  object: CanvasObject;
  onChange: (data: CanvasObject["data"]) => void | Promise<void>;
  readOnly?: boolean;
}) {
  const sourceJson = JSON.stringify(object.data, null, 2);
  const [draft, setDraft] = useState(sourceJson),
    [baseJson, setBaseJson] = useState(sourceJson);
  const baseId = useRef(object.id);
  const stale = baseId.current === object.id && sourceJson !== baseJson;
  const [error, setError] = useState("");
  useEffect(() => {
    // An unrelated update must not erase a local recovery draft. A changed
    // source requires explicit refresh before whole-data replacement.
    if (
      baseId.current !== object.id ||
      draft === baseJson ||
      draft === sourceJson
    ) {
      baseId.current = object.id;
      setDraft(sourceJson);
      setBaseJson(sourceJson);
      setError("");
    }
  }, [object.id, sourceJson]);
  return (
    <details className="data-editor">
      <summary>오브젝트 JSON 데이터</summary>
      <textarea
        aria-label="오브젝트 JSON 데이터"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        spellCheck={false}
        readOnly={readOnly}
      />
      <button
        className="secondary"
        disabled={readOnly || stale}
        onClick={async () => {
          try {
            const data: unknown = JSON.parse(draft);
            if (!data || Array.isArray(data) || typeof data !== "object")
              throw new Error("JSON object를 입력하세요");
            await onChange(data as CanvasObject["data"]);
            setBaseJson(draft);
            setError("");
          } catch (err) {
            setError(err instanceof Error ? err.message : "JSON을 확인하세요");
          }
        }}
      >
        <Check size={14} />
        적용
      </button>
      {error ? <p className="field-error">{error}</p> : null}
      {stale && draft !== baseJson ? (
        <div role="alert" className="field-error">
          <p>
            다른 변경으로 데이터가 바뀌었습니다. 작성 중인 JSON은 보존했으며
            적용을 멈췄습니다. 필요한 초안을 복사한 뒤 최신 값을 불러오세요.
          </p>
          <button
            className="secondary"
            onClick={() => {
              setDraft(sourceJson);
              setBaseJson(sourceJson);
              setError("");
            }}
          >
            최신 JSON 불러오기
          </button>
        </div>
      ) : null}
      {readOnly ? (
        <p className="fine-print">
          확장이 설치되지 않아 원본 데이터는 읽기 전용입니다.
        </p>
      ) : null}
      <p className="fine-print">
        팀과 공유할 데이터만 입력하세요. 경로·계정·비밀정보는 로컬 연결에서
        관리합니다.
      </p>
    </details>
  );
}

export default function Inspector({
  session,
  state,
  selected,
  plugins,
  projectId,
  readOnly = false,
  onSelectObject,
}: {
  session: DocumentSession;
  state: SessionStatus;
  selected: string[];
  plugins: PluginType[];
  userName: string;
  projectId: string;
  readOnly?: boolean;
  onSelectObject?: (id: string) => void;
}) {
  const [uploadError, setUploadError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [pluginError, setPluginError] = useState("");
  const object = state.objects.find((item) => item.id === selected[0]);
  const plugin =
    object && typeof object.data.pluginVersion === "string"
      ? plugins.find(
          (item) =>
            item.kind === object.kind &&
            item.pluginVersion === object.data.pluginVersion &&
            (item.schemaVersion ?? 1) === object.contentVersion,
        )
      : undefined;
  const editable = session.editable && !readOnly;
  const mediaUrl = object ? safeUrl(object.data.url) : null;
  const deviceLocalLink =
    mediaUrl &&
    typeof object?.data.url === "string" &&
    /^https?:/i.test(object.data.url) &&
    ["localhost", "127.0.0.1", "[::1]"].includes(new URL(mediaUrl).hostname);
  const update = (patch: Partial<CanvasObject>) => {
    if (object) {
      session.undoManager.stopCapturing();
      if (object.kind === "instance")
        for (const field of ["width", "height", "color"])
          if (field in patch) {
            setInstanceOverride(
              session,
              object.id,
              "$root",
              field,
              patch[field],
            );
            delete patch[field];
          }
      const result = session.update(object.id, patch);
      session.undoManager.stopCapturing();
      return result;
    }
  };
  const data = (patch: Record<string, unknown>) => {
    if (!object) return;
    try {
      const result = update({ data: patch });
      if (result instanceof Promise)
        void result
          .then(() => setPluginError(""))
          .catch((error) =>
            setPluginError(
              error instanceof Error
                ? error.message
                : "확장 입력을 적용하지 못했습니다.",
            ),
          );
    } catch (error) {
      setPluginError(
        error instanceof Error
          ? error.message
          : "확장 입력을 적용하지 못했습니다.",
      );
    }
  };
  const comments = state.objects.filter(
    (item) => item.kind === "comment" && item.data.objectId === object?.id,
  );
  if (
    selected.length > 1 &&
    state.objects.some(
      (item) => selected.includes(item.id) && item.kind === "ui-screen",
    )
  )
    return (
      <aside className="inspector">
        <div className="panel-heading">
          <h2>{selected.length}개 선택</h2>
        </div>
        <UiDraftRecoveryPanel
          session={session}
          objects={state.objects}
          onSelectObject={onSelectObject}
        />
        <section className="inspector-section">
          <Suspense fallback={<p>디자인 기준 준비 중…</p>}>
            <DesignFoundationPanel
              session={session}
              state={state}
              selected={selected}
              onSelectObject={onSelectObject}
              readOnly={!editable}
            />
          </Suspense>
          <p>시안을 수정하거나 시연하려면 화면 하나를 선택하세요.</p>
          <p className="fine-print">
            여러 오브젝트의 복제·삭제는 캔버스 도구에서 할 수 있습니다.
          </p>
          {state.objects
            .filter((item) => selected.includes(item.id))
            .map((item) => (
              <button
                key={item.id}
                className="secondary"
                onClick={() => onSelectObject?.(item.id)}
              >
                {item.title || item.kind} 선택
              </button>
            ))}
        </section>
      </aside>
    );
  if (!object)
    return (
      <aside className="inspector">
        <div className="panel-heading">
          <h2>속성</h2>
          <AlignLeft size={16} />
        </div>
        <div className="inspector-empty">
          <MousePointerSymbol />
          <h3>오브젝트를 선택하세요</h3>
          <p>
            위치, 크기, 색과 콘텐츠를
            <br />
            이곳에서 편집합니다.
          </p>
          <dl>
            <dt>N</dt>
            <dd>포스트잇 추가</dd>
            <dt>T</dt>
            <dd>텍스트 추가</dd>
            <dt>Shift + 클릭</dt>
            <dd>다중 선택</dd>
            <dt>⌘ / Ctrl + Z</dt>
            <dd>내 변경 실행 취소</dd>
          </dl>
        </div>
        <UiDraftRecoveryPanel
          session={session}
          objects={state.objects}
          onSelectObject={onSelectObject}
        />
        <Suspense fallback={<p>디자인 기준 준비 중…</p>}>
          <DesignFoundationPanel
            session={session}
            state={state}
            selected={selected}
            onSelectObject={onSelectObject}
            readOnly={!editable}
          />
        </Suspense>
        <div className="local-boundary">
          <strong>사용 중인 AI 도구와 연결</strong>
          <p>
            외부 에이전트가 같은 서버의 CLI로 문서를 읽고 수정할 수 있습니다.
          </p>
          <code>wa --help</code>
          <p>모델 연결 없이도 모든 수동 편집과 협업을 사용할 수 있습니다.</p>
        </div>
        <Suspense fallback={<p>미디어 작업 준비 중…</p>}>
          <MediaPanel session={session} readOnly={!session.editable} />
        </Suspense>
      </aside>
    );
  return (
    <aside className="inspector">
      <div className="panel-heading">
        <h2>
          {selected.length > 1
            ? `${selected.length}개 선택 · 첫 오브젝트 속성`
            : "속성"}
        </h2>
        <span className="kind-label">{plugin?.title ?? object.kind}</span>
      </div>
      <div className="inspector-scroll">
        {object.kind === "markdown" || object.kind === "ui-screen" ? (
          <Suspense fallback={<p>디자인 기준 준비 중…</p>}>
            <DesignFoundationPanel
              session={session}
              state={state}
              selected={selected}
              onSelectObject={onSelectObject}
              readOnly={!editable}
            />
          </Suspense>
        ) : null}
        {object.kind === "design-system" ? (
          <p className="fine-print">
            오브젝트 위 선택 도구에서 테마와 DESIGN.md를 편집하고 목업에 적용할
            수 있습니다.
          </p>
        ) : null}
        <UiDraftRecoveryPanel
          session={session}
          objects={state.objects}
          onSelectObject={onSelectObject}
        />
        {object.kind === "html" ? (
          <Suspense fallback={<p>HTML 편집 준비 중…</p>}>
            <HtmlInspector
              key={object.id}
              session={session}
              object={object}
              readOnly={!editable}
            />
          </Suspense>
        ) : null}
        {["ide-project", "ide-view"].includes(object.kind) ? (
          readIdeView(object)?.view === "runtime" ? (
            <section className="inspector-section">
              <strong>웹 실행 보기</strong>
              <p>
                캔버스의 실행 화면에서 시작·입력·중지합니다. 속성 선택은 별도
                실행을 만들지 않습니다.
              </p>
              <code>{readIdeView(object)?.targetId} · web-static v1</code>
            </section>
          ) : (
            <Suspense fallback={<p>프로젝트 파일 준비 중…</p>}>
              <CanvasIdeContent
                key={object.id}
                object={object}
                session={session}
              />
            </Suspense>
          )
        ) : null}
        {object.kind === "ui-screen" &&
        (object.data.designFoundation as { role?: string } | undefined)
          ?.role !== "board" ? (
          <Suspense fallback={<p>UI 편집 준비 중…</p>}>
            <ProgressivePanel
              key={object.id}
              object={object}
              session={session}
              onSelectObject={onSelectObject}
            />
          </Suspense>
        ) : null}
        <fieldset disabled={!editable}>
          <section className="inspector-section">
            <label className="field-label">
              이름
              <input
                aria-label="오브젝트 이름"
                value={object.title}
                onChange={(e) => update({ title: e.target.value })}
              />
            </label>
            <div className="property-grid">
              <NumberField
                label="X"
                value={object.x}
                onChange={(x) => update({ x })}
              />
              <NumberField
                label="Y"
                value={object.y}
                onChange={(y) => update({ y })}
              />
              {object.kind !== "ui-design" ? (
                <>
                  <NumberField
                    label="너비"
                    value={object.width}
                    min={1}
                    onChange={(width) => update({ width })}
                  />
                  <NumberField
                    label="높이"
                    value={object.height}
                    min={1}
                    onChange={(height) => update({ height })}
                  />
                </>
              ) : null}
            </div>
            {object.kind === "ui-design" ? (
              <p className="fine-print">
                보기 폭은 시안 선택 도구에서 바꿉니다. 전체 높이는 콘텐츠에 맞춰
                계산되며 스타일은 반응형 원문에서 수정합니다.
              </p>
            ) : null}
            <div className="property-grid">
              {object.kind !== "ui-design" ? (
                <label className="field-label">
                  색상
                  <div className="color-control">
                    <input
                      aria-label="오브젝트 색상"
                      type="color"
                      value={
                        /^#[\da-f]{6}$/i.test(object.color)
                          ? object.color
                          : "#ffffff"
                      }
                      onChange={(e) => update({ color: e.target.value })}
                    />
                    <span>{object.color}</span>
                  </div>
                </label>
              ) : null}
              {!["ide-project", "ide-file", "ide-view"].includes(
                object.kind,
              ) ? (
                <NumberField
                  label="불투명도"
                  value={Number(object.data.opacity ?? 1)}
                  min={0}
                  onChange={(value) => data({ opacity: Math.min(1, value) })}
                />
              ) : null}
            </div>
            <div className="button-row">
              <button
                className="secondary"
                onClick={() => data({ hidden: !object.data.hidden })}
              >
                {object.data.hidden ? <EyeOff size={14} /> : <Eye size={14} />}{" "}
                {object.data.hidden ? "표시" : "숨기기"}
              </button>
              <button
                className="secondary"
                onClick={() => data({ locked: !object.data.locked })}
              >
                {object.data.locked ? <Unlock size={14} /> : <Lock size={14} />}{" "}
                {object.data.locked ? "잠금 해제" : "잠그기"}
              </button>
            </div>
            <div className="button-row">
              <button
                className="secondary"
                onClick={() =>
                  update({ z: Math.max(...state.objects.map((o) => o.z)) + 1 })
                }
              >
                <ArrowUp size={14} />맨 앞으로
              </button>
              <button
                className="secondary"
                onClick={() =>
                  update({ z: Math.min(...state.objects.map((o) => o.z)) - 1 })
                }
              >
                <ArrowDown size={14} />맨 뒤로
              </button>
            </div>
            <label className="field-label">
              부모 섹션
              <select
                aria-label="부모 섹션"
                value={object.parentId ?? ""}
                onChange={(e) =>
                  update({ parentId: e.target.value || undefined })
                }
              >
                <option value="">캔버스</option>
                {state.objects
                  .filter(
                    (item) =>
                      ["section", "group"].includes(item.kind) &&
                      item.id !== object.id &&
                      item.parentId !== object.id,
                  )
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.title}
                    </option>
                  ))}
              </select>
            </label>
          </section>
          {object.kind === "shape" ? (
            <section className="inspector-section">
              <label className="field-label">
                도형
                <select
                  aria-label="기본 도형"
                  value={String(object.data.shape ?? "rectangle")}
                  onChange={(e) => data({ shape: e.target.value })}
                >
                  <option value="rectangle">사각형</option>
                  <option value="ellipse">타원</option>
                </select>
              </label>
            </section>
          ) : null}
          {["image", "video", "audio", "pdf", "preview"].includes(
            object.kind,
          ) ? (
            <section className="inspector-section">
              <label className="field-label">
                원본 URL
                <input
                  aria-label="원본 URL"
                  type="url"
                  value={String(object.data.url ?? "")}
                  onChange={(e) => data({ url: e.target.value })}
                  placeholder="https://"
                />
              </label>
              <p className="fine-print">
                원본 접근 권한은 외부 서비스에 따라 달라집니다. 링크는 공유
                문서에 저장됩니다.
              </p>
              {deviceLocalLink ? (
                <p className="fine-print">
                  localhost 주소는 참여자마다 다른 기기를 가리킵니다. 같은
                  파일을 공유하려면 서버 첨부 또는 팀에서 접근할 수 있는 주소를
                  사용하세요.
                </p>
              ) : null}
              {["image", "video", "audio", "pdf"].includes(object.kind) ? (
                <label className="field-label" style={{ marginTop: 14 }}>
                  {session.personal
                    ? "또는 이 기기에 파일 첨부"
                    : "또는 서버에 파일 첨부"}
                  <input
                    aria-label="미디어 파일 첨부"
                    type="file"
                    accept={
                      object.kind === "image"
                        ? "image/png,image/jpeg,image/gif,image/webp"
                        : object.kind === "pdf"
                          ? "application/pdf"
                          : object.kind === "audio"
                            ? "audio/*"
                            : "video/*"
                    }
                    disabled={uploading || !editable}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (!file) return;
                      setUploading(true);
                      setUploadError("");
                      void uploadAsset(file, file.name, {
                        session,
                        projectId,
                        title: object.title,
                      })
                        .then((url) => {
                          data({
                            url,
                            alt: file.name,
                          });
                        })
                        .catch((error) => setUploadError(error.message))
                        .finally(() => setUploading(false));
                    }}
                  />
                  {uploading ? <span>파일 첨부 중…</span> : null}
                </label>
              ) : null}
              {uploadError ? (
                <p className="field-error" role="alert">
                  {uploadError}
                </p>
              ) : null}
            </section>
          ) : null}
          {object.kind === "emoji" ? (
            <section className="inspector-section">
              <label className="field-label">
                이모지
                <input
                  aria-label="이모지"
                  value={object.text}
                  onChange={(e) => {
                    const text = session.objects.get(object.id)?.get("text");
                    if (
                      text &&
                      typeof text === "object" &&
                      "delete" in text &&
                      "insert" in text
                    )
                      session.transact(() => {
                        const ytext = text as import("yjs").Text;
                        ytext.delete(0, ytext.length);
                        ytext.insert(0, e.target.value);
                      });
                  }}
                />
              </label>
              <div className="emoji-palette">
                {["💡", "✅", "🎯", "🔥", "👍", "❤️", "🚀", "👀"].map(
                  (emoji) => (
                    <button
                      key={emoji}
                      onClick={() => {
                        const text = session.objects
                          .get(object.id)
                          ?.get("text") as import("yjs").Text;
                        session.transact(() => {
                          text.delete(0, text.length);
                          text.insert(0, emoji);
                        });
                      }}
                    >
                      {emoji}
                    </button>
                  ),
                )}
              </div>
            </section>
          ) : null}
          {plugin ? (
            <section className="inspector-section">
              <h3>
                <Puzzle size={14} />
                {plugin.title}
              </h3>
              {plugin.fields.map((field) => (
                <label className="field-label" key={field.key}>
                  {field.label}
                  {field.type === "boolean" ? (
                    <input
                      type="checkbox"
                      checked={Boolean(object.data[field.key])}
                      onChange={(e) => data({ [field.key]: e.target.checked })}
                    />
                  ) : (
                    <input
                      type={
                        field.type === "number"
                          ? "number"
                          : field.type === "color"
                            ? "color"
                            : "text"
                      }
                      value={String(object.data[field.key] ?? "")}
                      onChange={(e) =>
                        data({
                          [field.key]:
                            field.type === "number"
                              ? Number(e.target.value)
                              : e.target.value,
                        })
                      }
                    />
                  )}
                </label>
              ))}
              <p className="fine-print">
                {plugin.pluginId} · {plugin.pluginVersion}
              </p>
            </section>
          ) : null}
          {[
            "text",
            "sticky",
            "markdown",
            "code",
            "mermaid",
            "openapi",
            "json",
            "jsonschema",
            "decision",
            "shape",
            "connector",
          ].includes(object.kind) ? (
            <section className="inspector-section">
              <h3>
                {object.kind === "connector"
                  ? "연결선 레이블 · 실시간 공동 편집"
                  : object.kind === "shape"
                    ? "도형 레이블 · 실시간 공동 편집"
                    : "본문 · 실시간 공동 편집"}
              </h3>
              <div className="inspector-editor">
                <CollaborativeText
                  key={object.id}
                  session={session}
                  objectId={object.id}
                  markdown={object.kind === "markdown"}
                  label={
                    object.kind === "markdown" ? "문서 본문" : "오브젝트 본문"
                  }
                  readOnly={!editable}
                  code={["code", "mermaid", "openapi"].includes(object.kind)}
                  language={
                    object.kind === "code"
                      ? codeReference(object).language
                      : "plain"
                  }
                  startLine={
                    object.kind === "code" ? codeReference(object).startLine : 1
                  }
                />
              </div>
            </section>
          ) : null}
          {pluginError ? (
            <p className="field-error" role="alert">
              {pluginError}
            </p>
          ) : null}
          <section className="inspector-section">
            <DataEditor
              object={object}
              readOnly={object.kind.startsWith("plugin:") && !plugin}
              onChange={(next) => session.replaceData(object.id, next)}
            />
          </section>
        </fieldset>
        {object.kind === "shader" ? (
          <Suspense fallback={<section>Shader 준비 중…</section>}>
            <ActiveEditorSurface>
              <ShaderPanel object={object} session={session} />
            </ActiveEditorSurface>
          </Suspense>
        ) : null}
        {object.kind === "script" ? (
          <Suspense
            fallback={
              <section className="inspector-section">Script 준비 중…</section>
            }
          >
            <ScriptPanel object={object} session={session} />
          </Suspense>
        ) : null}
        {!DATA_KINDS.has(object.kind) &&
          ![
            "terminal",
            "database",
            "git",
            "workspace",
            "browser",
            "preview",
            "native-window",
            "script",
          ].includes(object.kind) &&
          !object.kind.startsWith("plugin:") && (
            <Suspense
              fallback={
                <section className="inspector-section">
                  디자인 편집 준비 중…
                </section>
              }
            >
              <DesignPanel
                object={object}
                objects={state.objects}
                selected={selected}
                session={session}
                projectId={projectId}
              />
            </Suspense>
          )}
        {object.kind === "native-window" ? (
          <Suspense
            fallback={
              <section className="inspector-section">창 연결 확인 중…</section>
            }
          >
            <ActiveEditorSurface>
              <NativeWindowPanel
                readOnly={!editable}
                key={object.id}
                object={object}
                session={session}
                projectId={projectId}
              />
            </ActiveEditorSurface>
          </Suspense>
        ) : null}
        {["browser", "preview"].includes(object.kind) ? (
          <Suspense
            fallback={
              <section className="inspector-section">
                브라우저 연결 확인 중…
              </section>
            }
          >
            <ActiveEditorSurface>
              <BrowserPanel
                readOnly={!editable}
                key={object.id}
                object={object}
                session={session}
                projectId={projectId}
              />
            </ActiveEditorSurface>
          </Suspense>
        ) : null}
        {object.kind === "image" ? (
          <Suspense
            fallback={
              <section className="inspector-section">
                미디어 작업 준비 중…
              </section>
            }
          >
            <MediaPanel
              session={session}
              object={object}
              readOnly={!editable}
            />
          </Suspense>
        ) : null}
        {object.kind === "image" ? (
          <Suspense
            fallback={
              <section className="inspector-section">
                이미지 보기 준비 중…
              </section>
            }
          >
            <ImageReviewPanel
              key={object.id}
              object={object}
              session={session}
              readOnly={!editable}
            />
          </Suspense>
        ) : null}
        {object.kind === "code" ? (
          <Suspense
            fallback={
              <section className="inspector-section">
                코드 참조 준비 중…
              </section>
            }
          >
            <CodeReferencePanel
              key={object.id}
              object={object}
              session={session}
              readOnly={!editable}
            />
          </Suspense>
        ) : null}
        {object.kind === "code" ? (
          <Suspense
            fallback={
              <section className="inspector-section">
                실행 환경 확인 중…
              </section>
            }
          >
            <ActiveEditorSurface>
              <CodeExecutionPanel
                key={object.id}
                object={object}
                session={session}
                readOnly={!editable}
              />
            </ActiveEditorSurface>
          </Suspense>
        ) : null}
        {["terminal", "database", "git", "workspace"].includes(object.kind) ? (
          <Suspense
            fallback={
              <section className="inspector-section">
                실행 호스트 확인 중…
              </section>
            }
          >
            <ActiveEditorSurface>
              <RuntimePanel
                key={object.id}
                object={object}
                session={session}
                projectId={projectId}
              />
            </ActiveEditorSurface>
          </Suspense>
        ) : null}
        {object.kind === "git" ? (
          <Suspense
            fallback={
              <section className="inspector-section">
                패치 검토 준비 중…
              </section>
            }
          >
            <ActiveEditorSurface>
              <GitPatchReview
                object={object}
                session={session}
                readOnly={!editable}
              />
            </ActiveEditorSurface>
          </Suspense>
        ) : null}
        <section className="inspector-section">
          {!["browser", "preview"].includes(object.kind) ? (
            <ReviewComments
              object={object}
              session={session}
              readOnly={!editable}
            />
          ) : null}
          {comments.length ? (
            <details>
              <summary>기존 기록 · 작성자 미검증</summary>
              {comments.map((item) => (
                <article className="comment" key={item.id}>
                  <strong>{String(item.data.authorName ?? "참여자")}</strong>
                  <p>{item.text}</p>
                </article>
              ))}
            </details>
          ) : null}
        </section>
        <div className="object-id">
          ID <code>{object.id}</code>
        </div>
      </div>
    </aside>
  );
}

function MousePointerSymbol() {
  return (
    <svg
      width="36"
      height="36"
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M9 5v23l7-7 6 11 5-3-6-10 10-2L9 5Z"
        stroke="currentColor"
        strokeWidth="1.5"
      />
    </svg>
  );
}
