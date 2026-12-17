import { reviewSummary } from "./verification/reviews";
import {
  lazy,
  Suspense,
  useEffect,
  useState,
  useSyncExternalStore,
  type ComponentType,
} from "react";
import {
  Gauge,
  Package,
  Box,
  AppWindow,
  Bot,
  Blocks,
  Gamepad2,
  ArrowUpRight,
  FileCheck2,
  ChartNoAxesCombined,
  X,
} from "lucide-react";
import { revealObject } from "../objectSearch";
import type { CanvasObject, DocumentSession } from "../document";
import { ade, download, edges, tools, type Tool } from "./model";
import type { SurfaceProps } from "./types";
import { readImageSet } from "@workanything/ade-sdk/images";
import { referenceIndex } from "./versions";
import { Freshness } from "./freshness";
import { Preview } from "./Preview";
import { useWorkspaceFocus } from "./useWorkspaceFocus";
import "./surface.css";

const AgentResult = lazy(() => import("./agent/Result"));
const ContactSheet = lazy(() =>
  import("./agent/ImageSet").then((m) => ({ default: m.ContactSheet })),
);
const LevelPluginView = lazy(() => import("./LevelPluginView"));
const panels: Partial<Record<Tool, ComponentType<SurfaceProps>>> = {
  architecture: lazy(() => import("./architecture/Architecture")),
  scenario: lazy(() => import("./scenarios/Scenario")),
  laboratory: lazy(() => import("./laboratory/DataLab")),
  timeline: lazy(() => import("./timeline/Timeline")),
  devices: lazy(() => import("./devices/Devices")),
  art: lazy(() => import("./art/Art")),
  decision: lazy(() => import("./decisions/Decision")),
  profiler: lazy(() => import("./live/Profiler")),
  planning: lazy(() => import("./planning/Planning")),
  math: lazy(() => import("./math/MathLab")),
  marketplace: lazy(() => import("./marketplace/Marketplace")),
  model: lazy(() => import("./modeling/ModelView")),
  application: lazy(() => import("./export/Application")),
  document: lazy(() => import("./documents/Document")),
  intelligence: lazy(() => import("./intelligence/Intelligence")),
  generator: lazy(() => import("./generator/Generator")),
  parameter: lazy(() =>
    import("./channels/signals").then((m) => ({ default: m.Parameter })),
  ),
  formula: lazy(() =>
    import("./channels/signals").then((m) => ({ default: m.Formula })),
  ),
  metric: lazy(() =>
    import("./channels/signals").then((m) => ({ default: m.Metric })),
  ),
  agent: lazy(() => import("./agent/Agent")),
  game: lazy(() => import("./game/Game")),
  solstice: lazy(() => import("./solstice/Level")),
  gameEditor: lazy(() => import("./game/Editor")),
  simulation: lazy(() => import("./game/Simulation")),
  verification: lazy(() => import("./verification/Verification")),
  history: lazy(() => import("./history/History")),
  workflow: lazy(() => import("./workflow/Workflow")),
  record: RecordView,
};
const icons = {
  profiler: Gauge,
  marketplace: Package,
  model: Box,
  application: AppWindow,
  agent: Bot,
  game: Gamepad2,
  simulation: ChartNoAxesCombined,
  record: FileCheck2,
};
const SavedProfile = lazy(() =>
  import("./live/Profiler").then((m) => ({ default: m.SavedProfile })),
);
const Proof = lazy(() => import("./verification/Proof"));
const ReplayView = lazy(() => import("./game/ReplayView"));
const TrialReview = lazy(() => import("./game/TrialReview"));
const DataReport = lazy(() =>
  import("./laboratory/Report").then((m) => ({ default: m.Report })),
);
const WorkflowOutput = lazy(() => import("./workflow/Output"));
type Props = {
  session: DocumentSession;
  object: CanvasObject;
  editing: boolean;
  active: boolean;
  visible: boolean;
  readOnly: boolean;
  zoom: number;
  projectId?: string;
  selectedIds?: string[];
  onEndEdit?: () => void;
};
export default function Surface({
  session,
  object,
  editing,
  active,
  visible,
  readOnly,
  zoom,
  projectId,
  selectedIds,
  onEndEdit,
}: Props) {
  const state = useSyncExternalStore(session.subscribe, session.snapshot);
  const [error, report] = useState("");
  const data = ade(object);
  const narrow =
    data &&
    !["game", "solstice", "parameter", "metric", "formula"].includes(data.tool)
      ? onEndEdit
      : undefined;
  const { ref, full, focusButton } = useWorkspaceFocus(
    active,
    editing,
    report,
    data?.tool === "game" || data?.tool === "solstice",
    narrow,
  );
  const direct =
    !!data &&
    [
      "architecture",
      "scenario",
      "laboratory",
      "timeline",
      "devices",
      "art",
      "decision",
      "profiler",
      "math",
      "planning",
      "model",
      "parameter",
      "metric",
      "formula",
      "game",
      "solstice",
      "gameEditor",
      "generator",
    ].includes(data.tool);
  const [started, setStarted] = useState(editing || (visible && direct));
  useEffect(() => {
    if (editing || (visible && direct)) setStarted(true);
  }, [visible, direct, editing]);
  if (!data)
    return (
      <details>
        <summary>지원하지 않는 ADE 버전</summary>
        <pre>{object.text}</pre>
      </details>
    );
  const Panel =
    data.tool === "solstice" && data.renderer !== undefined
      ? LevelPluginView
      : panels[data.tool];
  const Icon = icons[data.tool as keyof typeof icons] ?? Blocks;
  const compact = zoom < 0.42 && !editing && !full;
  const level = full
    ? "full"
    : compact
      ? "overview"
      : editing
        ? "edit"
        : "preview";
  const preview = !direct && !editing && !full;
  const photos =
    preview &&
    data.tool === "record" &&
    data.runId &&
    data.status === "complete"
      ? readImageSet(object.text)
      : undefined;
  return (
    <div
      className="ade"
      role={full ? "region" : undefined}
      aria-label={full ? object.title : undefined}
      data-tool={data.tool}
      data-zoom={level}
      ref={ref}
      tabIndex={-1}
      onWheel={(e) => {
        if (editing && !e.ctrlKey && !e.metaKey) e.stopPropagation();
      }}
      onKeyDown={(e) => {
        if (editing) e.stopPropagation();
      }}
    >
      {!preview &&
      (!direct ||
        ((data.tool === "profiler" ||
          data.tool === "generator" ||
          data.tool === "model") &&
          editing)) ? (
        <header className="ade-head">
          <Icon size={18} />
          <strong title={object.title}>
            {data.method === "human" && data.kind === "verification-run"
              ? "사람 검토"
              : object.title}
          </strong>
          {focusButton}
        </header>
      ) : null}
      {error && !preview && data.tool !== "game" ? (
        <div role="alert" className="ade-error">
          {error}
          <button aria-label="오류 닫기" onClick={() => report("")}>
            <X size={14} />
          </button>
        </div>
      ) : null}
      {photos ? (
        <Suspense fallback={null}>
          <ContactSheet
            set={photos}
            objects={state.objects}
            object={object}
            session={session}
            active={visible && active && !compact}
          />
        </Suspense>
      ) : preview ? (
        <Preview
          object={object}
          objects={state.objects}
          data={data}
          compact={compact}
        />
      ) : null}
      <div className="ade-panel" hidden={preview}>
        {Panel && started ? (
          <Suspense
            fallback={
              data.tool === "game" || data.tool === "solstice" ? null : (
                <progress data-ade-loading aria-label="도구 로딩" />
              )
            }
          >
            <Panel
              {...{
                session,
                object,
                objects: state.objects,
                data,
                projectId,
                editing,
                readOnly,
                full,
                report,
                selectedIds,
                compact,
                zoom,
                focusButton,
              }}
              active={
                active &&
                (visible || full) &&
                !preview &&
                (!compact || direct) &&
                state.connection !== "denied"
              }
            />
          </Suspense>
        ) : null}
      </div>
    </div>
  );
}
function RecordView(props: SurfaceProps) {
  const { object, data, objects, active, editing } = props;
  if (data.runId) return <AgentResult {...props} />;
  const links = edges(objects).filter((e) => e.to === object.id);
  const opinion =
    data.method === "human"
      ? reviewSummary(object, referenceIndex(objects).values())
      : undefined;

  return (
    <div className="ade-body">
      <div className="ade-row">
        {typeof data.at === "number" ? (
          <time>{new Date(data.at).toLocaleString()}</time>
        ) : null}
        {data.kind !== "verification-run" && data.sourceVersions ? (
          <Freshness item={object} objects={objects} />
        ) : null}
        {data.kind === "review" ? (
          <span>{String(data.reviewer ?? data.actor)}</span>
        ) : data.status ? (
          <b>{opinion?.label ?? String(data.status)}</b>
        ) : null}
        {data.cost !== undefined ? (
          <span>
            {data.cost === null ? "비용 미측정" : String(data.cost) + " USD"}
          </span>
        ) : null}
      </div>
      {data.kind === "data-report" ? (
        <DataReport item={object} props={props} />
      ) : null}
      {data.kind === "profile" ? <SavedProfile data={data} /> : null}
      {data.kind === "verification-run" ? <Proof {...props} /> : null}
      {data.kind === "replay" ||
      (data.kind === "verification-run" && data.tape != null) ? (
        <ReplayView
          raw={data.tape}
          initial={data.engine}
          active={active}
          editing={editing}
        />
      ) : null}
      {data.kind === "trials" || data.kind === "adoption" ? (
        <TrialReview {...props} />
      ) : null}
      {data.kind === "workflow-run" ? <WorkflowOutput {...props} /> : null}
      {object.text && !opinion && data.kind !== "profile" ? (
        <pre>{object.text}</pre>
      ) : null}
      {links.map((link) => (
        <button
          key={link.id}
          onClick={() => revealObject(link.from, false, true)}
        >
          <ArrowUpRight size={14} />
          {objects.find((o) => o.id === link.from)?.title ?? "원본 없음"}
        </button>
      ))}
      <button
        onClick={() =>
          download(
            "ade-result.json",
            JSON.stringify({ text: object.text, record: data }, null, 2),
          )
        }
      >
        기록 내보내기
      </button>
    </div>
  );
}
