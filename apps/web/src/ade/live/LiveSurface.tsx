import {
  lazy,
  Suspense,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { Database, Globe, Monitor, Terminal, Waypoints } from "lucide-react";
import type { CanvasObject, DocumentSession } from "../../document";
import { EditorActivity } from "../../EditorActivity";
import { useWorkspaceFocus } from "../useWorkspaceFocus";
import { responses } from "../responses";
import { dataset } from "../workflow/sheet";
import { Media } from "../../content";
import { LiveVisibility, StreamControls } from "./visibility";
import { savedDb } from "./database";
import { Results, Sqlite } from "./Sqlite";
import "./live.css";

const Source = lazy(() =>
  import("../../CollaborativeText").then((m) => ({
    default: m.CollaborativeText,
  })),
);
function Overview({
  object,
  compact,
  session,
}: {
  object: CanvasObject;
  compact: boolean;
  session: DocumentSession;
}) {
  const { kind } = object;
  const Icon =
    kind === "database"
      ? Database
      : kind === "terminal"
        ? Terminal
        : kind === "request"
          ? Waypoints
          : kind === "native-window"
            ? Monitor
            : Globe;
  const url =
    kind === "native-window"
      ? (object.data.nativeWindow as { snapshot?: { assetUrl?: string } })
          ?.snapshot?.assetUrl
      : ["browser", "preview"].includes(kind)
        ? (object.data.snapshot as { url?: string })?.url
        : null;
  if (typeof url === "string" && url)
    return (
      <Media
        object={{ ...object, kind: "image", data: { url } }}
        session={session}
      />
    );
  const request = object.data.request as
    { method?: string; urlTemplate?: string } | undefined;
  const response = kind === "request" ? responses(object)[0] : undefined;
  const snapshot = object.data.snapshot as
    | { columns?: unknown; rows?: unknown; text?: unknown; truncated?: boolean }
    | undefined;
  const sheet =
    kind === "database" && snapshot?.rows
      ? dataset.safeParse({ columns: snapshot.columns, rows: snapshot.rows })
          .data
      : undefined;
  const db = kind === "database" ? savedDb(object) : undefined;
  const label =
    kind === "request"
      ? [request?.method || "GET", request?.urlTemplate || object.title].join(
          " ",
        )
      : object.title;
  const title =
    kind === "request" && response
      ? response.status + " · " + response.elapsedMs + " ms"
      : sheet
        ? sheet.rows.length + "행" + (snapshot?.truncated ? " 이상" : "")
        : db
          ? db.tables.length + "개 테이블"
          : "";
  return (
    <div className="wa-runtime-preview">
      <div>
        <Icon size={compact ? 33 : 18} />
        <strong>{label}</strong>
        {title ? <span>{title}</span> : null}
      </div>
      {!compact && sheet ? <Results sheet={sheet} limit={6} /> : null}
      {!compact && db && !sheet ? (
        <span>{db.tables.slice(0, 8).join(" · ")}</span>
      ) : null}
      {!compact && response ? <pre>{response.body.slice(0, 2000)}</pre> : null}
      {!compact && kind === "terminal" && typeof snapshot?.text === "string" ? (
        <pre>{snapshot.text.slice(-1000)}</pre>
      ) : null}
    </div>
  );
}
type Props = {
  object: CanvasObject;
  session: DocumentSession;
  editing: boolean;
  zoom: number;
  visible: boolean;
  projectId?: string;
  interactionActive: boolean;
  readOnly: boolean;
  children: ReactNode;
  onEndEdit?: () => void;
};
export default function LiveSurface({
  object,
  session,
  editing,
  zoom,
  visible,
  projectId,
  interactionActive,
  readOnly,
  children,
  onEndEdit,
}: Props) {
  const [error, report] = useState("");
  const active = useContext(EditorActivity) && interactionActive;
  const { ref, full, focusButton } = useWorkspaceFocus(
    active,
    editing,
    report,
    false,
    onEndEdit,
  );
  const kind = object.kind,
    isDB = kind === "database",
    isRequest = kind === "request",
    shader = kind === "shader",
    terminal = kind === "terminal";
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const [sqlite, set] = useState(() => !!object.data.adeSqlite);
  const stream = ["native-window", "browser", "preview"].includes(kind);
  const mode = full
    ? "full"
    : editing
      ? "edit"
      : zoom < 0.42
        ? "overview"
        : "preview";
  const compact = mode === "overview";
  const rendering = active && (visible || full) && !compact;
  const still = (!editing && (isDB || isRequest)) || (compact && !shader);
  const [ever, keep] = useState(editing);
  useEffect(() => {
    if (editing) keep(true);
  }, [editing]);
  const showRuntime = (!isRequest && !isDB) || editing || ever;
  return (
    <div
      className="wa-runtime"
      ref={ref}
      data-zoom={mode}
      data-live={kind}
      data-rendering={rendering}
      tabIndex={-1}
      onWheel={(e) => {
        if (editing && !e.ctrlKey && !e.metaKey) e.stopPropagation();
      }}
    >
      {editing ? (
        <div className="wa-runtime-head">
          {isDB ? (
            <select
              aria-label="데이터베이스 환경"
              value={sqlite ? "copy" : "device"}
              onChange={(e) => set(e.target.value === "copy")}
            >
              <option value="device">연결 DB · 읽기 전용</option>
              <option value="copy">SQLite 사본</option>
            </select>
          ) : null}
          {stream ? <div className="wa-stream-tools" ref={setSlot} /> : null}
          {isDB && sqlite ? (
            <div ref={setSlot} className="wa-copy-controls" />
          ) : null}
          {error ? <span role="alert">{error}</span> : null}
          {focusButton}
        </div>
      ) : null}
      {still ? (
        <Overview session={session} object={object} compact={compact} />
      ) : null}
      {showRuntime ? (
        <div
          className="wa-runtime-body"
          hidden={still}
          data-editor={shader && editing}
        >
          <LiveVisibility.Provider value={rendering}>
            <EditorActivity.Provider
              value={active && (!isRequest || (rendering && editing))}
            >
              {isDB ? (
                <>
                  <div hidden={sqlite} className="wa-runtime-main">
                    {children}
                  </div>
                  <div hidden={!sqlite} className="wa-runtime-main">
                    <Suspense fallback={null}>
                      <Sqlite
                        {...{ object, session, projectId, readOnly, slot }}
                        active={rendering && editing && sqlite}
                      />
                    </Suspense>
                  </div>
                </>
              ) : shader ? (
                <>
                  {children}
                  {editing ? (
                    <Suspense fallback={null}>
                      <Source
                        session={session}
                        objectId={object.id}
                        label="GLSL 원본"
                        code
                        readOnly={readOnly}
                      />
                    </Suspense>
                  ) : null}
                </>
              ) : stream ? (
                rendering ? (
                  <StreamControls.Provider value={{ editing, slot }}>
                    {children}
                  </StreamControls.Provider>
                ) : null
              ) : terminal || rendering || isRequest ? (
                children
              ) : null}
            </EditorActivity.Provider>
          </LiveVisibility.Provider>
        </div>
      ) : null}
    </div>
  );
}
