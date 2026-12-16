import { ActiveEditorSurface } from "./EditorActivity";
import UiDraftRecoveryPanel from "./UiDraftRecoveryPanel";
import { lazy, Suspense, useEffect, useState, useRef } from "react";
import {
  AlignLeft,
  AlignCenter,
  AlignRight,
  Pencil,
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
import {
  designOf,
  designProblems,
  instanceProblems,
  patchDesign,
  setInstanceOverride,
} from "./design";
import { DATA_KINDS } from "./dataObjects";
import { canColorSelection, recolorSelection } from "./selectionTools";
import ColorPalette from "./ColorPalette";
import { codeReference } from "./objectViews";
import { readIdeView } from "./canvasIde";
import { uploadAsset } from "./importExport";
import "./data-objects.css";
import "./inspector.css";

const kindNames: Record<string, string> = {
  sticky: "포스트잇",
  text: "텍스트",
  shape: "도형",
  connector: "연결선",
  section: "섹션",
  group: "그룹",
  markdown: "문서",
  code: "코드",
  image: "이미지",
  video: "동영상",
  audio: "오디오",
  pdf: "PDF 문서",
  mermaid: "Mermaid 도식",
  html: "HTML 화면",
  "ui-screen": "UI 화면",
  "ui-design": "UI 시안",
  "design-system": "디자인 시스템",
  frame: "디자인 프레임",
  "ide-project": "프로젝트 파일",
  "ide-view": "파일 보기",
  "ide-file": "파일",
  terminal: "터미널",
  database: "데이터베이스",
  git: "Git 기록",
  workspace: "작업 공간",
  browser: "실행 브라우저",
  preview: "소스 프리뷰",
  "native-window": "외부 OS 창",
  script: "스크립트",
  shader: "셰이더",
  emoji: "이모지",
  icon: "아이콘",
  path: "경로",
  json: "JSON 트리",
  jsonschema: "JSON Schema",
  table: "표",
  openapi: "API 명세",
  request: "API 요청",
  decision: "의사결정",
  board: "작업 보드",
  component: "컴포넌트",
  instance: "인스턴스",
  slot: "슬롯",
};
const quickColorKinds = new Set([
  "sticky",
  "shape",
  "section",
  "frame",
  "path",
  "connector",
]);
const inlineTextKinds = new Set([
  "sticky",
  "text",
  "shape",
  "markdown",
  "code",
  "mermaid",
]);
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

function QuickAppearance({
  object,
  session,
  disabled,
  update,
  data,
}: {
  object: CanvasObject;
  session: DocumentSession;
  disabled: boolean;
  update: (patch: Partial<CanvasObject>) => unknown;
  data: (patch: Record<string, unknown>) => void;
}) {
  const typography = ["sticky", "text"].includes(object.kind);
  const design = designOf(object);
  const hasFill = Object.keys(design.fills ?? {}).length > 0;
  const write = (field: string, value: unknown) => {
    const current = session
      .snapshot()
      .objects.find((item) => item.id === object.id);
    if (!disabled && session.editable && current && !current.data.locked)
      patchDesign(session, object.id, { [field]: value });
  };
  if (!quickColorKinds.has(object.kind) && !typography) return null;
  return (
    <section
      className="inspector-section inspector-appearance"
      aria-label="기본 모양"
    >
      <fieldset disabled={disabled}>
        <div className="property-grid">
          {quickColorKinds.has(object.kind) ? (
            <label className="field-label">
              {object.kind === "connector" || object.kind === "path"
                ? "색상"
                : "배경색"}
              <div className="color-control">
                <input
                  aria-label="오브젝트 색상"
                  type="color"
                  disabled={hasFill}
                  title={
                    hasFill
                      ? "고급 디자인에서 적용된 채우기를 수정하세요"
                      : undefined
                  }
                  value={
                    /^#[\da-f]{6}$/i.test(object.color)
                      ? object.color
                      : "#ffffff"
                  }
                  onChange={(event) => update({ color: event.target.value })}
                />
                <span>{object.color}</span>
              </div>
            </label>
          ) : null}
          {typography ? (
            <label className="field-label">
              글자 색
              <div className="color-control">
                <input
                  aria-label="글자 색"
                  type="color"
                  value={
                    /^#[\da-f]{6}$/i.test(String(design.foreground))
                      ? String(design.foreground)
                      : object.kind === "sticky"
                        ? "#4b401a"
                        : "#202631"
                  }
                  onChange={(event) => write("foreground", event.target.value)}
                />
              </div>
            </label>
          ) : null}
        </div>
        {hasFill ? (
          <p className="fine-print">
            고급 채우기가 적용되어 있습니다. 아래 고급 디자인에서 수정할 수
            있습니다.
          </p>
        ) : null}
        {typography ? (
          <>
            <div className="property-grid inspector-type-size">
              <NumberField
                label="글자 크기"
                min={1}
                value={
                  design.typography?.size ??
                  (object.kind === "sticky" ? 16 : 14)
                }
                onChange={(value) => write("typography.size", value)}
              />
              <label className="field-label">
                굵기
                <select
                  aria-label="글자 굵기"
                  value={design.typography?.weight ?? 400}
                  onChange={(event) =>
                    write("typography.weight", Number(event.target.value))
                  }
                >
                  {[100, 200, 300, 400, 500, 600, 700, 800, 900].map(
                    (weight) => (
                      <option key={weight} value={weight}>
                        {weight === 400
                          ? "보통"
                          : weight === 700
                            ? "굵게"
                            : weight}
                      </option>
                    ),
                  )}
                </select>
              </label>
            </div>
            <div
              className="inspector-text-align"
              role="group"
              aria-label="글자 정렬"
            >
              {(
                [
                  ["left", "왼쪽", AlignLeft],
                  ["center", "가운데", AlignCenter],
                  ["right", "오른쪽", AlignRight],
                ] as const
              ).map(([value, label, Icon]) => (
                <button
                  key={value}
                  type="button"
                  aria-label={`글자 ${label} 정렬`}
                  aria-pressed={(design.typography?.align ?? "left") === value}
                  onClick={() => write("typography.align", value)}
                >
                  <Icon size={16} />
                </button>
              ))}
            </div>
          </>
        ) : null}
        {object.kind === "shape" ? (
          <label className="field-label inspector-shape-kind">
            도형
            <select
              aria-label="기본 도형"
              value={String(object.data.shape ?? "rectangle")}
              onChange={(event) => data({ shape: event.target.value })}
            >
              <option value="rectangle">사각형</option>
              <option value="ellipse">타원</option>
            </select>
          </label>
        ) : null}
      </fieldset>
    </section>
  );
}

export function InspectorDocumentTools({
  session,
  state,
  selected,
  onSelectObject,
  readOnly,
}: {
  session: DocumentSession;
  state: SessionStatus;
  selected: string[];
  onSelectObject?: (id: string) => void;
  readOnly: boolean;
}) {
  return (
    <>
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
          readOnly={readOnly}
        />
      </Suspense>
      <Suspense fallback={<p>미디어 작업 준비 중…</p>}>
        <MediaPanel session={session} readOnly={readOnly} />
      </Suspense>
    </>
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
      <div className="object-id">
        ID <code>{object.id}</code>
      </div>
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
  onEditObject,
}: {
  session: DocumentSession;
  state: SessionStatus;
  selected: string[];
  plugins: PluginType[];
  userName: string;
  projectId: string;
  readOnly?: boolean;
  onSelectObject?: (id: string) => void;
  onEditObject?: (id: string) => void;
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
    const current =
      object &&
      session.snapshot().objects.find((item) => item.id === object.id);
    const unlock =
      patch.data?.locked === false && Object.keys(patch.data).length === 1;
    if (object && current && editable && (!current.data.locked || unlock)) {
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
  const designIssues = object
    ? [...designProblems(object), ...instanceProblems(object)]
    : [];
  const appliedDesign = object
    ? Object.entries(designOf(object))
        .filter(
          ([key, value]) =>
            !["typography", "foreground"].includes(key) &&
            value !== undefined &&
            value !== null &&
            (typeof value !== "object" || Object.keys(value).length > 0),
        )
        .map(
          ([key]) =>
            ({
              fills: "채우기",
              stroke: "테두리",
              shadows: "그림자",
              shaderEffects: "효과",
              bindings: "변수",
              layout: "레이아웃",
              path: "경로",
              opacity: "불투명도",
              radius: "모서리",
              blur: "흐림",
              theme: "테마",
            })[key] ?? "설정",
        )
    : [];
  if (selected.length > 1) {
    const colors = new Set(
      state.objects
        .filter((item) => selected.includes(item.id))
        .map((item) => item.color),
    );
    return (
      <aside className="inspector">
        <div className="panel-heading">
          <h2>{selected.length}개 선택</h2>
        </div>
        <section className="inspector-section">
          {canColorSelection(state.objects, selected) ? (
            <fieldset disabled={!editable}>
              <ColorPalette
                key={selected.join("|")}
                value={colors.size === 1 ? object?.color : undefined}
                labelPrefix="공통 "
                onSelect={(color) => {
                  recolorSelection(session, selected, color);
                }}
              />
            </fieldset>
          ) : (
            <p className="fine-print">
              공통으로 바꿀 수 있는 색상이 없습니다. 잠금 상태와 종류를
              확인하거나 하나를 선택해 편집하세요.
            </p>
          )}
          <h3>개별 편집</h3>
          {state.objects
            .filter((item) => selected.includes(item.id))
            .map((item) => (
              <button
                key={item.id}
                className="secondary"
                onClick={() => onSelectObject?.(item.id)}
              >
                {item.title || kindNames[item.kind] || item.kind} 선택
              </button>
            ))}
        </section>
      </aside>
    );
  }
  if (!object) return <aside className="inspector" aria-label="속성" />;
  return (
    <aside className="inspector">
      <div className="panel-heading">
        <h2>{plugin?.title ?? kindNames[object.kind] ?? "오브젝트"}</h2>
        {!editable ? <span className="inspector-state">보기 전용</span> : null}
        {object.data.locked ? (
          <button
            className="inspector-unlock"
            disabled={!editable}
            onClick={() => data({ locked: false })}
          >
            <Unlock size={14} />
            잠금 해제
          </button>
        ) : null}
      </div>
      <div className="inspector-scroll">
        <section className="inspector-section inspector-summary">
          <label className="field-label">
            이름
            <input
              aria-label="오브젝트 이름"
              disabled={!editable || !!object.data.locked}
              value={object.title}
              onChange={(event) => update({ title: event.target.value })}
            />
          </label>
          {(inlineTextKinds.has(object.kind) || object.data.localFileId) &&
          onEditObject ? (
            <button
              className="inspector-edit-content"
              disabled={!editable || !!object.data.locked}
              onClick={() => onEditObject(object.id)}
            >
              <Pencil size={15} />
              캔버스에서 편집
            </button>
          ) : null}
        </section>
        {object.data.designFoundation ? (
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
        {object.kind === "html" && !object.data.localFileId ? (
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
        <fieldset disabled={!editable || !!object.data.locked}>
          <QuickAppearance
            object={object}
            session={session}
            disabled={
              !editable || !!object.data.locked || designIssues.length > 0
            }
            update={update}
            data={data}
          />
          <details
            className="inspector-disclosure inspector-placement"
            key={`${object.id}.placement`}
          >
            <summary>
              배치와 표시
              <span>
                {Math.round(object.width)} × {Math.round(object.height)}
              </span>
            </summary>
            <div className="inspector-disclosure-body">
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
                  보기 폭은 시안 선택 도구에서 바꿉니다. 전체 높이는 콘텐츠에
                  맞춰 계산되며 스타일은 반응형 원문에서 수정합니다.
                </p>
              ) : null}
              <div className="property-grid">
                {object.kind !== "ui-design" &&
                !quickColorKinds.has(object.kind) ? (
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
                  {object.data.hidden ? (
                    <EyeOff size={14} />
                  ) : (
                    <Eye size={14} />
                  )}{" "}
                  {object.data.hidden ? "표시" : "숨기기"}
                </button>
                <button
                  className="secondary"
                  onClick={() => data({ locked: !object.data.locked })}
                >
                  {object.data.locked ? (
                    <Unlock size={14} />
                  ) : (
                    <Lock size={14} />
                  )}{" "}
                  {object.data.locked ? "잠금 해제" : "잠그기"}
                </button>
              </div>
              <div className="button-row">
                <button
                  className="secondary"
                  onClick={() =>
                    update({
                      z: Math.max(...state.objects.map((o) => o.z)) + 1,
                    })
                  }
                >
                  <ArrowUp size={14} />맨 앞으로
                </button>
                <button
                  className="secondary"
                  onClick={() =>
                    update({
                      z: Math.min(...state.objects.map((o) => o.z)) - 1,
                    })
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
            </div>
          </details>
          {!object.data.localFileId &&
          ["image", "video", "audio", "pdf", "preview"].includes(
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
          {!object.data.localFileId &&
          [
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
            <details
              className="inspector-disclosure inspector-body-source"
              key={`${object.id}.body`}
            >
              <summary>
                {object.kind === "connector"
                  ? "연결선 레이블"
                  : object.kind === "shape"
                    ? "도형 레이블"
                    : "본문 원문 편집"}
              </summary>
              <div className="inspector-editor">
                <CollaborativeText
                  key={object.id}
                  session={session}
                  objectId={object.id}
                  markdown={object.kind === "markdown"}
                  label={
                    object.kind === "markdown" ? "문서 본문" : "오브젝트 본문"
                  }
                  readOnly={!editable || !!object.data.locked}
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
            </details>
          ) : null}
          {pluginError ? (
            <p className="field-error" role="alert">
              {pluginError}
            </p>
          ) : null}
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
            <details
              className="inspector-disclosure inspector-advanced"
              key={`${object.id}.advanced`}
              open={designIssues.length > 0 ? true : undefined}
            >
              <summary>
                고급 디자인
                <span title={appliedDesign.join(" · ")}>
                  {designIssues.length
                    ? "확인 필요"
                    : appliedDesign.length
                      ? appliedDesign.slice(0, 2).join(" · ")
                      : ""}
                </span>
              </summary>
              <fieldset disabled={!editable || !!object.data.locked}>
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
              </fieldset>
            </details>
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
        {["browser", "preview"].includes(object.kind) &&
        !object.data.webScreenId ? (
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
        {object.kind === "image" && !object.data.localFileId ? (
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
        {object.kind === "image" && !object.data.localFileId ? (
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
        <fieldset disabled={!editable || !!object.data.locked}>
          <section className="inspector-section inspector-original">
            <DataEditor
              object={object}
              readOnly={object.kind.startsWith("plugin:") && !plugin}
              onChange={(next) => session.replaceData(object.id, next)}
            />
          </section>
        </fieldset>
      </div>
    </aside>
  );
}
