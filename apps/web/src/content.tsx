import { isLiveSurface } from "./ade/live/visibility";
import { ActiveEditorSurface } from "./EditorActivity";
import { safeUrl } from "./safeUrl";
export { safeUrl } from "./safeUrl";
import {
  lazy,
  memo,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AlertCircle,
  Check,
  Copy,
  ExternalLink,
  FileCode,
  ImageOff,
  Puzzle,
} from "lucide-react";
import type { CanvasObject, DocumentSession } from "./document";
import { isDesignObject } from "./design";
import { isStoredAsset, readAsset } from "./assetSource";
import { DATA_KINDS } from "./dataObjects";
import { codeReference } from "./objectViews";
import "./object-views.css";
import ImageViewport from "./ImageViewport";
import { useAssetSource } from "./useAssetSource";
import { isImageDataUrl } from "./imageInput";
const DataObjects = lazy(() => import("./DataObjectView"));
const LiveSurface = lazy(() => import("./ade/live/LiveSurface"));
const AdeSurface = lazy(() => import("./ade/Surface"));
const DesignSystemObject = lazy(() => import("./DesignSystemObject"));
const UiDesignObject = lazy(() => import("./UiDesignObject"));
const HtmlSurface = lazy(() =>
  import("./HtmlObject").then((module) => ({ default: module.HtmlSurface })),
);
const CanvasIdeContent = lazy(() =>
  import("./CanvasIdePanel").then((module) => ({
    default: module.CanvasIdeContent,
  })),
);
const ProgressiveContent = lazy(() =>
  import("./ProgressivePanel").then((module) => ({
    default: module.ProgressiveContent,
  })),
);
const ShaderContent = lazy(() =>
  import("./ShaderPanel").then((module) => ({ default: module.ShaderContent })),
);
const ScriptContent = lazy(() =>
  import("./ScriptPanel").then((module) => ({ default: module.ScriptContent })),
);
const BrowserContent = lazy(() =>
  import("./BrowserPanel").then((module) => ({
    default: module.BrowserContent,
  })),
);
const NativeWindowContent = lazy(() =>
  import("./NativeWindowPanel").then((module) => ({
    default: module.NativeWindowContent,
  })),
);
const DesignContent = lazy(() => import("./DesignContent"));
const ExtensionView = lazy(() =>
  import("./ExtensionView").then((module) => ({
    default: module.ExtensionView,
  })),
);
const RuntimeContent = lazy(() =>
  import("./RuntimePanel").then((module) => ({
    default: module.RuntimeContent,
  })),
);

export { CollaborativeText } from "./CollaborativeText";
import { CollaborativeText } from "./CollaborativeText";

export function Mermaid({ text }: { text: string }) {
  const [svg, setSvg] = useState("");
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const readingView = useRef<HTMLDivElement>(null);
  const readingToggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (reading) readingView.current?.focus({ preventScroll: true });
  }, [reading]);
  const diagramSize = useMemo(() => {
    if (!svg) return undefined;
    const root = new DOMParser().parseFromString(
      svg,
      "image/svg+xml",
    ).documentElement;
    const [, , width, height] = (root.getAttribute("viewBox") ?? "")
      .trim()
      .split(/\s+/)
      .map(Number);
    return Number.isFinite(width) &&
      Number.isFinite(height) &&
      width > 0 &&
      height > 0
      ? { width, height }
      : undefined;
  }, [svg]);
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      void import("mermaid").then(async ({ default: mermaid }) => {
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: "neutral",
          suppressErrorRendering: true,
        });
        try {
          const result = await mermaid.render(
            `mermaid-${crypto.randomUUID()}`,
            text,
          );
          if (active) {
            setSvg(result.svg);
            setError("");
          }
        } catch (err) {
          if (active) {
            setSvg("");
            setError(
              err instanceof Error
                ? err.message.split("\n")[0]
                : "문법을 확인해 주세요",
            );
          }
        }
      });
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [text]);
  return error ? (
    <div className="object-error">
      <AlertCircle size={18} />
      <span>
        Mermaid 구문 오류
        <br />
        {error}
      </span>
    </div>
  ) : (
    <div className="mermaid-object">
      <div
        ref={readingView}
        className={`mermaid-view${reading ? " mermaid-reading" : ""}`}
        role="region"
        aria-label="Mermaid 확대 읽기"
        tabIndex={reading ? 0 : -1}
        onPointerDown={(event) => {
          if (reading) event.stopPropagation();
        }}
        onKeyDown={(event) => {
          if (!reading) return;
          if (
            [
              "ArrowLeft",
              "ArrowRight",
              "ArrowUp",
              "ArrowDown",
              "Home",
              "End",
              "PageUp",
              "PageDown",
              " ",
            ].includes(event.key)
          )
            event.stopPropagation();
          if (event.key === "Escape") {
            event.stopPropagation();
            setReading(false);
            readingToggle.current?.focus();
          }
        }}
      >
        <div
          className="mermaid-diagram"
          style={reading ? diagramSize : undefined}
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      </div>
      {svg && diagramSize ? (
        <button
          ref={readingToggle}
          className="mermaid-read-toggle"
          aria-pressed={reading}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => setReading((value) => !value)}
        >
          {reading ? "전체 보기" : "원래 크기로 읽기"}
        </button>
      ) : null}
    </div>
  );
}

export function Media({
  object,
  session,
}: {
  object: CanvasObject;
  session: DocumentSession;
}) {
  const [failed, setFailed] = useState(false);
  const url =
    object.kind === "image" && isImageDataUrl(object.data.url)
      ? object.data.url
      : safeUrl(object.data.url);
  const { source, error, loading, retry, attempt } = useAssetSource(
    url,
    session.auth.token,
    session.auth.projectSession ?? null,
    object.kind === "image",
  );
  useEffect(() => setFailed(false), [url, attempt]);
  if (!url || failed || error)
    return (
      <div className="object-error" role={url ? "alert" : undefined}>
        <ImageOff size={24} />
        <span>
          {url
            ? error ||
              "원본에 접근할 수 없습니다. 이미지 파일 형식과 접근 권한을 확인하세요."
            : "오른쪽 속성에서 URL을 입력하세요"}
        </span>
        {url ? <button onClick={retry}>이미지 다시 불러오기</button> : null}
        {source ? (
          <a
            href={source}
            target={!isStoredAsset(url ?? "") ? "_blank" : undefined}
            rel="noreferrer"
            download={isStoredAsset(url ?? "") ? object.title : undefined}
          >
            {isStoredAsset(url ?? "") ? "원본 파일 저장" : "원본 열기"}{" "}
            <ExternalLink size={12} />
          </a>
        ) : null}
      </div>
    );
  if (loading || !source) return <p role="status">이미지를 불러오는 중…</p>;
  return object.kind === "video" ? (
    <video
      key={attempt}
      src={source ?? undefined}
      controls
      preload="metadata"
      onError={() => setFailed(true)}
      onPointerDown={(e) => e.stopPropagation()}
    />
  ) : (
    <ImageViewport
      key={`${url}:${attempt}`}
      object={object}
      session={session}
      source={source}
      onError={() => setFailed(true)}
    />
  );
}

function CodeSource({
  object,
  session,
  editing,
  readOnly,
}: {
  object: CanvasObject;
  session: DocumentSession;
  editing: boolean;
  readOnly: boolean;
}) {
  const reference = codeReference(object),
    [copied, setCopied] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    setCopied(false);
    setError("");
  }, [object.text]);
  return (
    <div className="code-source-body">
      <div className="code-source-header">
        <div className="code-source-caption" aria-label="코드 소스 참조">
          {reference.language}{" "}
          {reference.repository ? `· ${reference.repository}` : ""}{" "}
          {reference.file
            ? `· ${reference.file}:${reference.startLine}–${reference.endLine}`
            : ""}
        </div>
        <button
          type="button"
          aria-label="코드 복사"
          title="코드 본문 복사"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(object.text);
              setCopied(true);
              setError("");
            } catch {
              setError(
                "클립보드에 접근할 수 없습니다. 편집기에서 코드를 선택해 복사하세요.",
              );
            }
          }}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
          {copied ? "복사됨" : "복사"}
        </button>
      </div>
      {error ? (
        <p className="fine-print" role="alert">
          {error}
        </p>
      ) : null}
      {editing ? (
        <CollaborativeText
          session={session}
          objectId={object.id}
          code
          language={reference.language}
          startLine={reference.startLine}
          readOnly={readOnly}
          autoFocus
        />
      ) : (
        <div className="text-preview code-preview">
          {object.text || "두 번 클릭해 코드 편집"}
        </div>
      )}
    </div>
  );
}

export type PluginField = {
  key: string;
  label: string;
  type: "string" | "number" | "boolean" | "color";
};
export type PluginType = {
  kind: string;
  title: string;
  fields: PluginField[];
  defaults?: Record<string, unknown>;
  pluginId?: string;
  pluginVersion?: string;
  schemaVersion?: number;
  recommended?: boolean;
};
export type Plugin = {
  id: string;
  version: string;
  title: string;
  objectTypes: PluginType[];
};

export const ObjectContent = memo(function ObjectContent({
  object,
  session,
  editing,
  readOnly,
  viewOnly = session.viewOnly,
  plugin,
  selectedIds = [],
  onSelectObject,
  onDirectEdit,
  onEndEdit,
  interactionActive = true,
  zoom = 1,
  visible = true,
  projectId,
}: {
  object: CanvasObject;
  session: DocumentSession;
  editing: boolean;
  readOnly: boolean;
  viewOnly?: boolean;
  plugin?: PluginType;
  selectedIds?: string[];
  onSelectObject?: (object: CanvasObject) => void;
  onDirectEdit?: () => void;
  onEndEdit?: () => void;
  interactionActive?: boolean;
  zoom?: number;
  visible?: boolean;
  projectId?: string;
}) {
  if (object.data.localFileId)
    return (
      <div className="object-error">
        로컬 연결 파일은 원본 프로젝트의 캔버스에서 확인하세요.
      </div>
    );
  if (object.kind === "ade")
    return (
      <Suspense fallback={null}>
        <AdeSurface
          {...{
            session,
            object,
            editing,
            zoom,
            visible,
            projectId,
            selectedIds,
            onEndEdit,
          }}
          active={interactionActive}
          readOnly={readOnly || viewOnly}
        />
      </Suspense>
    );
  if (isLiveSurface(object.kind)) {
    const locked = readOnly || viewOnly;
    const body =
      object.kind === "request" ? (
        <DataObjects object={object} session={session} />
      ) : object.kind === "shader" ? (
        <ShaderContent object={object} session={session} />
      ) : object.kind === "native-window" ? (
        <NativeWindowContent
          object={object}
          session={session}
          readOnly={locked}
        />
      ) : ["browser", "preview"].includes(object.kind) ? (
        <BrowserContent object={object} session={session} readOnly={locked} />
      ) : (
        <RuntimeContent object={object} session={session} readOnly={locked} />
      );
    return (
      <Suspense fallback={null}>
        <LiveSurface
          {...{
            session,
            object,
            editing,
            zoom,
            visible,
            projectId,
            interactionActive,
            onEndEdit,
          }}
          readOnly={locked}
        >
          {object.kind === "request" ? (
            body
          ) : (
            <ActiveEditorSurface>{body}</ActiveEditorSurface>
          )}
        </LiveSurface>
      </Suspense>
    );
  }
  if (object.kind === "design-system")
    return (
      <Suspense
        fallback={<div className="object-error">디자인 시스템 준비 중…</div>}
      >
        <DesignSystemObject object={object} />
      </Suspense>
    );
  if (object.kind === "html")
    return (
      <Suspense fallback={null}>
        <HtmlSurface
          session={session}
          object={object}
          zoom={zoom}
          visible={visible}
        />
      </Suspense>
    );
  if (["ide-project", "ide-view"].includes(object.kind))
    return (
      <Suspense
        fallback={<div className="object-error">프로젝트 파일 준비 중…</div>}
      >
        <CanvasIdeContent object={object} session={session} />
      </Suspense>
    );
  if (object.kind === "ui-design")
    return (
      <Suspense fallback={<div role="status">UI 시안 준비 중…</div>}>
        <UiDesignObject
          object={object}
          session={session}
          selected={interactionActive && selectedIds.includes(object.id)}
          onSelectObject={() => onSelectObject?.(object)}
        />
      </Suspense>
    );
  if (object.kind === "ui-screen")
    return (
      <Suspense fallback={<div className="object-error">UI 화면 준비 중…</div>}>
        <ProgressiveContent
          object={object}
          session={session}
          editing={editing}
          selected={
            selectedIds.length === 1 &&
            selectedIds.includes(object.id) &&
            !object.data.locked
          }
          onSelectObject={onSelectObject && (() => onSelectObject(object))}
        />
      </Suspense>
    );
  if (object.kind === "script")
    return (
      <Suspense fallback={<div className="object-error">Script 준비 중…</div>}>
        <ScriptContent object={object} />
      </Suspense>
    );
  if (object.kind.startsWith("plugin:"))
    return (
      <Suspense
        fallback={<div className="object-error">확장을 확인하는 중…</div>}
      >
        <ExtensionView
          object={object}
          session={session}
          editing={editing}
          onEndEdit={onEndEdit}
        />
      </Suspense>
    );
  if (DATA_KINDS.has(object.kind))
    return (
      <Suspense
        fallback={<div className="object-error">데이터 화면 준비 중…</div>}
      >
        <DataObjects
          object={object}
          session={session}
          preview={
            object.kind === "table" &&
            object.data.tablePreview === "values" &&
            !editing
          }
          onEdit={readOnly ? undefined : onDirectEdit}
        />
      </Suspense>
    );
  if (isDesignObject(object))
    return (
      <Suspense
        fallback={<div className="object-error">디자인을 불러오는 중…</div>}
      >
        <DesignContent
          object={object}
          session={session}
          editing={editing}
          selectedIds={selectedIds}
        />
      </Suspense>
    );
  if (["git", "workspace"].includes(object.kind))
    return (
      <Suspense
        fallback={<div className="object-error">실행 화면을 불러오는 중…</div>}
      >
        <ActiveEditorSurface>
          <RuntimeContent
            object={object}
            session={session}
            readOnly={viewOnly}
          />
        </ActiveEditorSurface>
      </Suspense>
    );
  if (object.kind === "image" || object.kind === "video")
    return <Media object={object} session={session} />;
  if (object.kind === "emoji")
    return <div className="emoji-object">{object.text}</div>;
  if (object.kind === "shape")
    return editing ? (
      <CollaborativeText
        session={session}
        objectId={object.id}
        readOnly={readOnly}
        autoFocus
      />
    ) : (
      <div
        className={`shape-content ${object.data.shape === "ellipse" ? "ellipse" : ""}`}
      >
        {object.text}
      </div>
    );
  if (object.kind === "section" || object.kind === "group") return null;
  if (object.kind === "mermaid" && !editing)
    return <Mermaid text={object.text} />;
  if (object.kind === "code")
    return (
      <CodeSource
        object={object}
        session={session}
        editing={editing}
        readOnly={readOnly}
      />
    );
  if (object.kind === "markdown")
    return (
      <CollaborativeText
        session={session}
        objectId={object.id}
        markdown
        readOnly={readOnly}
        autoFocus={editing}
        label="문서 본문"
      />
    );
  if (
    [
      "text",
      "sticky",
      "markdown",
      "code",
      "mermaid",
      "openapi",
      "comment",
    ].includes(object.kind)
  )
    return editing ? (
      <CollaborativeText
        session={session}
        objectId={object.id}
        code={["code", "mermaid", "openapi"].includes(object.kind)}
        readOnly={readOnly}
        autoFocus
      />
    ) : (
      <div
        className={`text-preview ${object.kind === "code" || object.kind === "openapi" ? "code-preview" : ""}`}
      >
        {object.text || "두 번 클릭해 내용 편집"}
      </div>
    );
  if (plugin)
    return (
      <div className="plugin-content">
        <div className="plugin-kind">
          <Puzzle size={16} />
          {plugin.title}
        </div>
        {plugin.fields.map((field) => (
          <div className="plugin-field" key={field.key}>
            <span>{field.label}</span>
            <strong>{String(object.data[field.key] ?? "")}</strong>
          </div>
        ))}
      </div>
    );
  return (
    <div className="object-fallback">
      <FileCode size={22} />
      <strong>{object.kind}</strong>
      <span>
        이 형식의 보기를 사용할 수 없습니다. 원문과 데이터는 보존됩니다.
      </span>
      {object.text ? <pre aria-label="보존된 본문">{object.text}</pre> : null}
      <pre aria-label="보존된 데이터">
        {JSON.stringify(object.data, null, 2)}
      </pre>
    </div>
  );
});
