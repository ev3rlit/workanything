import { reviewSummary } from "./verification/reviews";
import { lazy, Suspense, useMemo } from "react";
import {
  Package,
  AppWindow,
  BookOpenText,
  Network,
  Bot,
  Box,
  Check,
  Clock3,
  FileText,
  GitBranch,
  History,
  Link2,
  Orbit,
  Play,
  SlidersHorizontal,
  Timer,
  Workflow,
  X,
} from "lucide-react";
import { ade, edges, type AdeData, type Tool } from "./model";
import { runs } from "./agent/run";
import { fieldSummary } from "./agent/fields";
import { members } from "./agent/parallel";
import { referenceIndex } from "./versions";
import { Freshness } from "./freshness";
import { Sparkline } from "./widgets";
import type { CanvasObject } from "../document";
const TrialInputs = lazy(() => import("./game/TrialInputs"));
const pictures = {
  marketplace: Package,
  application: AppWindow,
  document: BookOpenText,
  intelligence: Network,
  agent: Bot,
  simulation: Orbit,
  history: GitBranch,
  workflow: Workflow,
  gameEditor: SlidersHorizontal,
  record: History,
  verification: Check,
};
const marks: Record<string, string> = {
  expired: "기한 만료",
  passed: "통과",
  complete: "완료",
  waiting: "응답 대기",
  paused: "일시정지",
  pending: "검토 대기",
  failed: "실패",
  skipped: "미실행",
  stopped: "중단",
  stale: "갱신 필요",
  cancelled: "취소",
  lost: "실패",
  timeout: "시간 초과",
  running: "진행 중",
  won: "성공",
};
function preview(
  tool: Tool,
  object: CanvasObject,
  data: AdeData,
  objects: CanvasObject[],
) {
  const incoming = edges(objects).filter(
    (e) => e.to === object.id && e.relation !== "derived",
  );
  const names = [
    ...new Set(
      incoming
        .map((e) => objects.find((o) => o.id === e.from)?.title)
        .filter(Boolean),
    ),
  ];
  const children = objects
    .filter((o) => ade(o)?.sourceId === object.id && ade(o)?.tool === "record")
    .sort((a, b) => Number(ade(b)?.at) - Number(ade(a)?.at));
  const latest = ade(children[0]);
  if (tool === "agent") {
    const tasks = Object.values(runs(data))
      .filter((v) => v && v.id)
      .sort((a, b) => b.started - a.started);
    const last = tasks[0];
    const group = last?.comparison ? members(tasks, last) : [];
    const batch = group.length ? group : [last].filter(Boolean);
    const received = batch.filter((row) => row.output).length;
    const expired =
      last &&
      ["waiting", "paused"].includes(last.state) &&
      last.expires <= Date.now();
    const status = expired
      ? "expired"
      : batch.some((v) => v.state === "waiting")
        ? "waiting"
        : batch.some((v) => v.state === "failed")
          ? "failed"
          : last?.state;
    const note = last
      ? [
          "입력 " + (last.inputs?.length ?? 0),
          "출력 " + received + (group.length ? " / " + group.length : ""),
          group.length ? "대안 비교" : String(last.model),
        ].join(" · ")
      : "";
    return {
      names,
      body: String(last?.goal ?? data.goal ?? object.text),
      status,
      note,
    };
  }
  if (data.kind === "profile" && Array.isArray(data.profile))
    return {
      names,
      body: object.text,
      series: data.profile
        .slice(-900)
        .map((o) => Number(o?.ms))
        .filter(Number.isFinite),
    };
  if (tool === "simulation") {
    const trials = children.find((o) => ade(o)?.kind === "trials");
    const exp = ade(trials)?.experiment as
      { arms?: { label: string; result: { rate: number } }[] } | undefined;
    const series = Array.isArray(exp?.arms)
      ? exp.arms.map((a) => Number(a?.result?.rate)).filter(Number.isFinite)
      : [];
    return {
      names,
      body: series.length
        ? series.map((v) => (100 * v).toFixed(1) + "%").join("     ")
        : "",
      series,
      note: trials?.title,
    };
  }
  if (tool === "marketplace")
    return {
      names: children.slice(0, 6).map((o) => o.title),
      body: "",
      note: undefined,
    };
  if (tool === "application") {
    const saved = data.output as { title?: string; ids?: string[] } | undefined;
    const index = referenceIndex(objects);
    return {
      names: Array.isArray(saved?.ids)
        ? saved.ids.map((id) => index.get(id)?.title ?? "—")
        : [],
      body: String(saved?.title ?? ""),
      note: undefined,
    };
  }
  if (tool === "document") {
    const text = data.bodyId
      ? referenceIndex(objects).get(String(data.bodyId))?.text
      : object.text;
    return {
      names,
      body: text?.replace(/^#+\s*/gm, "").slice(0, 350),
      note: undefined,
    };
  }
  if (tool === "intelligence")
    return {
      names: children.slice(0, 3).map((o) => o.title),
      body: children[0]?.text ?? "",
      note: undefined,
    };
  if (tool === "history")
    return {
      names: children.slice(0, 5).map((o) => o.title),
      body: "",
      note: children.length
        ? new Date(Number(latest?.at)).toLocaleString()
        : "",
    };
  if (tool === "verification" || data.method === "human") {
    const request = tool === "verification" ? children[0] : object;
    const result = reviewSummary(request, referenceIndex(objects).values());
    if (result?.decisions.length)
      return {
        names,
        body: request.text,
        status: result.status,
        note: "승인 " + result.approvals + " · 반려 " + result.rejections,
        heading: tool === "record" ? "사람 검토" : undefined,
      };
    if (tool === "verification")
      return {
        names,
        body: children[0]?.text,
        status: String(latest?.status ?? ""),
        note: children[0]?.title,
      };
  }
  if (tool === "workflow")
    return {
      names,
      body: children[0]?.text?.startsWith("{")
        ? ""
        : children[0]?.text.slice(0, 480),
      status: String(latest?.status ?? ""),
      note: children[0]?.title,
    };
  if (tool === "gameEditor") return { names, body: "", note: undefined };
  const note =
    typeof data.at === "number"
      ? new Date(data.at).toLocaleString()
      : undefined;
  if (tool === "record" && data.runId && data.status === "complete") {
    const count = Array.isArray(data.changes) ? data.changes.length : 0;
    return {
      names,
      body: fieldSummary(object.text) ?? object.text.slice(0, 600),
      status: "complete",
      note: count ? "변경안 " + count + "개" : note,
    };
  }
  return {
    names,
    body: String(
      object.text || data.goal || data.description || data.prompt || "",
    ).slice(0, 600),
    status: String(data.status ?? latest?.status ?? ""),
    note,
  };
}
export function Preview({
  object,
  objects,
  data,
  compact,
}: {
  object: CanvasObject;
  objects: CanvasObject[];
  data: AdeData;
  compact: boolean;
}) {
  const { tool } = data;
  const content = useMemo(
    () => preview(tool, object, data, objects),
    [object, data, objects, tool],
  );
  const Icon =
    data.kind === "replay"
      ? Play
      : tool in pictures
        ? pictures[tool as keyof typeof pictures]
        : tool === "model"
          ? Box
          : FileText;
  const status = content.status && marks[content.status];
  const StatusIcon =
    status === "실패"
      ? X
      : status === "완료" || status === "통과"
        ? Check
        : Clock3;
  return (
    <article className="ade-preview" data-minimal={compact}>
      <div>
        <Icon size={compact ? 30 : 19} />
        <strong>{content.heading ?? object.title}</strong>
        {data.sourceVersions ? (
          <Freshness item={object} objects={objects} />
        ) : null}
        {status &&
        !(content.heading ?? object.title).endsWith(" · " + status) ? (
          <span data-state={content.status}>
            <StatusIcon size={14} />
            {status}
          </span>
        ) : null}
      </div>
      {content.body ? <p>{content.body}</p> : null}
      {tool === "simulation" &&
      typeof data.targetId === "string" &&
      !content.series?.length &&
      !compact &&
      object.width >= 340 &&
      object.height >= 230 ? (
        <Suspense fallback={null}>
          <TrialInputs
            plan={data.trialPlan}
            game={objects.find((o) => o.id === data.targetId)}
            objects={objects}
          />
        </Suspense>
      ) : null}
      {content.series?.length ? (
        <Sparkline
          label={data.kind === "profile" ? "프레임 시간" : "실험 승률"}
          height={78}
          values={content.series}
        />
      ) : null}
      {!compact && content.names.length ? (
        <div className="ade-sources">
          <Link2 size={14} />
          <span>{content.names.slice(0, 5).join(" · ")}</span>
        </div>
      ) : null}
      {!compact && content.note ? <small>{content.note}</small> : null}
    </article>
  );
}
