import { motionReduced, watchMotion } from "../../preferences";
import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent,
} from "react";
import {
  Split,
  Gauge,
  SquareFunction,
  SlidersVertical,
  Pin,
  PinOff,
  Play,
  Pause,
  LoaderCircle,
  RotateCcw,
  Square,
  BookmarkPlus,
  Gamepad2,
  SlidersHorizontal,
  Activity,
  Bot,
  Cable,
  Copy,
  Ellipsis,
  Maximize2,
  MessageSquarePlus,
  Pencil,
  Trash2,
  Unplug,
  X,
} from "lucide-react";
import type { Link } from "@workanything/ade-sdk";
import { wireKey } from "@workanything/ade-sdk/host";
import { ParameterMenu } from "./ParameterSettings";
import { ChannelGrant } from "./ChannelGrant";
import { WireTools } from "./WireTools";
import {
  connectionChoices,
  hitObject,
  options,
  portPosition,
  type Option,
  type Point,
} from "./editLink";
import type { CanvasObject, DocumentSession } from "../../document";
import EditorMenu from "../../EditorMenu";
import SelectionToolbar from "../../SelectionToolbar";
import {
  ade,
  assertExecution,
  block,
  commit,
  configure,
  errorText,
  tools,
} from "../model";
import { beside } from "./geometry";
import { channels, type CanvasChannels } from "./session";
import { cable, channel, pairs, metricPorts, type Pair } from "./contracts";
import { inputRange } from "./controls";
import { moveMenuFocus } from "../Palette";
import { statusLabel } from "./local";
import { revealObject } from "../../objectSearch";
import { enterFocus } from "../focus";
import { linkEditor, playerTools } from "../game/transport";
import type { Control } from "./contracts";
import { extendCanvas, extensions } from "./extend";
import { useEdgePan } from "./edgePan";
import { stacked, wirePath } from "./curve";
import { matchName } from "../search";
import { LevelFiles, LevelRun } from "../levels/Controls";
import "./tools.css";

const HtmlControls = lazy(() => import("../live/HtmlControls"));
const noopSubscribe = () => () => {};
export function useChannelPlugin(
  session: DocumentSession,
  selected?: CanvasObject,
) {
  const host = selected?.kind.startsWith("plugin:")
    ? channels(session).host
    : undefined;
  return useSyncExternalStore(
    host?.subscribe ?? noopSubscribe,
    () => !!(selected && host?.ports(selected.id)),
  );
}
type Rect = { left: number; top: number; right: number; bottom: number };
export type ToolProps = {
  hoverOnly?: boolean;
  activate?: () => void;
  session: DocumentSession;
  item: CanvasObject;
  objects: CanvasObject[];
  bounds: Rect;
  width: number;
  height: number;
  zoom: number;
  origin: Point;
  moveOrigin: (point: Point) => void;
  editing: boolean;
  surface: HTMLElement;
  edit: () => void;
  select: (id: string) => void;
  duplicate: () => void;
  comment?: () => void;
  agent: () => void;
};
export function addMetric(model: CanvasChannels, item: CanvasObject, p: Pair) {
  const source = assertExecution(model.session, item.id);
  const title =
    ade(source)?.tool === "parameter"
      ? source.title
      : (p.port.title ?? source.title);
  const metric = block("metric", 0, 0, 0, {}, title);
  // A live readout fits the same column as the scene editor.
  if (ade(source)?.tool === "game")
    Object.assign(metric, { width: 368, height: 210 });
  Object.assign(
    metric,
    beside(
      source,
      model.session.snapshot().objects,
      metric.width,
      metric.height,
    ),
  );
  const wire = cable(
    source,
    metric,
    p.output,
    p.input,
    model.ports(item.id),
    metricPorts,
  );
  commit(model.session, [metric, wire]);
  return metric;
}
export default function Tools(props: ToolProps) {
  const {
    session,
    objects,
    item,
    edit,
    select,
    surface,
    origin,
    zoom,
    bounds,
    width,
    height,
    duplicate,
    comment,
    agent,
  } = props;
  const graph = channels(session);
  const version = useSyncExternalStore(
    graph.host.subscribe,
    graph.host.snapshot,
  );
  const schema = graph.ports(item.id),
    wire = channel(item);
  const out = !!Object.keys(schema?.outputs ?? {}).length,
    into = !!Object.keys(schema?.inputs ?? {}).length;
  const [input, reverse] = useState(!out && into);
  const [menu, toggle] = useState(false),
    [filter, search] = useState(""),
    [narrow, only] = useState<{ id: string; screen: Point }>();
  const [failure, fail] = useState("");
  const [dismissed, dismiss] = useState("");
  const [drop, place] = useState<{ world: Point; screen: Point }>();
  const [draft, drag] = useState<Point | null>(null);
  const pan = useEdgePan(props, draft ?? undefined);
  const pointer = useRef<{ start: Point; id: number; input: boolean } | null>(
    null,
  );
  const picking = !!((menu && !drop) || draft);
  const choices = useMemo(
    () =>
      picking
        ? options(
            graph,
            item,
            narrow ? objects.filter((o) => o.id === narrow.id) : objects,
            input,
          )
        : [],
    [picking, graph, item, objects, input, version, narrow],
  );
  const profiles =
    menu && out && !narrow && !input
      ? extensions(graph, item, false).filter((p) => p.tool === "profiler")
      : [];
  const metricOptions =
    out && !narrow && !input
      ? pairs(schema, metricPorts).filter(
          (p) => p.port.mode === "state" || p.port.mode === "event",
        )
      : [];
  const self = ade(item);
  const isGame = self?.tool === "game";
  const player = isGame ? playerTools(session, item.id) : undefined;
  const playback = useSyncExternalStore(
    player?.subscribe ?? noopSubscribe,
    player?.read ?? (() => undefined),
  );
  const live = playback?.state === "playing",
    paused = playback?.state === "paused";
  const needInput = isGame && !playback?.bound;
  useEffect(() => dismiss(""), [playback?.error]);
  const alert = failure || (playback?.error !== dismissed && playback?.error);
  const playLabel = needInput
    ? "입력 연결"
    : playback?.building
      ? "빌드 중"
      : live
        ? "일시정지"
        : paused
          ? "재개"
          : playback?.state === "stale"
            ? "다시 빌드"
            : "빌드 · 플레이";
  const act = (op: Control["op"]) => {
    if (!player || op === "select" || op === "choose") return;
    if (["start", "resume", "restart", "auto"].includes(op)) edit();
    fail("");
    dismiss("");
    void player
      .run({ op })
      .then((ok) => {
        if (ok && op === "resume")
          surface
            .querySelector<HTMLElement>(
              '[data-object-id="' + CSS.escape(item.id) + '"] .garden-screen',
            )
            ?.focus({ preventScroll: true });
      })
      .catch((e) => fail(errorText(e)));
  };
  const activePeers = graph
    .list()
    .filter((w) => w.source === item.id || w.target === item.id);
  function at(e: PointerEvent) {
    const box = surface.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  }
  function port(id: string, inlet: boolean) {
    return portPosition(
      objects.find((o) => o.id === id)!,
      inlet,
      props,
      id === item.id ? undefined : item,
    );
  }
  function anchor(inlet: boolean) {
    return port(item.id, inlet);
  }
  function run(job: () => void) {
    try {
      fail("");
      job();
      toggle(false);
      search("");
      only(undefined);
    } catch (e) {
      pan.cancel();
      fail(errorText(e));
    }
  }
  function attach(p: Option) {
    run(() => {
      const route = graph.connect(p.source.id, p.target.id, p);
      pan.accept();
      if (graph.involvesExtension(route)) select(route.id);
      else if (
        bounds.right < 0 ||
        bounds.bottom < 0 ||
        bounds.left > width ||
        bounds.top > height
      )
        select(input ? p.source.id : p.target.id);
      else surface.focus({ preventScroll: true });
    });
  }
  function cancel() {
    pan.cancel();
    pointer.current = null;
    drag(null);
    place(undefined);
    only(undefined);
    toggle(false);
    search("");
  }
  function end(e: PointerEvent<HTMLButtonElement>) {
    const pending = pointer.current;
    if (!pending || pending.id !== e.pointerId) return;
    e.stopPropagation();
    pointer.current = null;
    const p = at(e);
    drag(null);
    if (p.x < 0 || p.x > width || p.y < 0 || p.y > height) return cancel();
    const to = hit(p, pending.input);
    const moved =
      draft || Math.hypot(pending.start.x - p.x, pending.start.y - p.y) > 5;
    if (!moved) {
      only(undefined);
      toggle(true);
      return;
    }
    if (!to) {
      if (
        Math.hypot(p.x - pending.start.x, p.y - pending.start.y) < 24 ||
        !extensions(graph, item, pending.input).length
      )
        return cancel();
      place({
        world: { x: (p.x - origin.x) / zoom, y: (p.y - origin.y) / zoom },
        screen: { x: e.clientX, y: e.clientY },
      });
      only(undefined);
      search("");
      toggle(true);
      return;
    }
    const { choices: valid, issue } = connectionChoices(
      graph,
      item,
      [to],
      pending.input,
    );
    if (!valid.length) {
      cancel();
      fail(issue);
      return;
    }
    if (valid.length === 1) attach(valid[0]);
    else {
      only({ id: to.id, screen: { x: e.clientX, y: e.clientY } });
      toggle(true);
    }
  }
  function hit(point: Point, inlet: boolean) {
    return hitObject(objects, item.id, point, inlet, props);
  }
  useEffect(() => {
    if (!draft) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        cancel();
      }
    };
    window.addEventListener("keydown", close, true);
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("keydown", close, true);
      window.removeEventListener("blur", cancel);
    };
  }, [!!draft]);
  const handle = (inlet: boolean) => {
    const { x, y } = anchor(inlet);
    const label = inlet ? "입력 연결" : "출력 연결";
    return (
      <button
        className="ade-plug"
        tabIndex={props.hoverOnly ? -1 : 0}
        data-plug-owner={item.id}
        aria-label={label}
        title={label}
        data-side={inlet ? "in" : "out"}
        style={{ left: x, top: y }}
        onKeyDown={(e) => {
          if (e.key === "Escape") cancel();
        }}
        onPointerDown={(e) => {
          if (e.button !== 0 || !e.isPrimary || pointer.current) return;
          e.stopPropagation();
          if (props.hoverOnly) props.activate?.();
          fail("");
          e.currentTarget.setPointerCapture(e.pointerId);
          pointer.current = { id: e.pointerId, start: at(e), input: inlet };
          reverse(inlet);
        }}
        onPointerMove={(e) => {
          if (pointer.current?.id !== e.pointerId) return;
          e.stopPropagation();
          const p = at(e);
          if (
            draft ||
            Math.hypot(
              p.x - pointer.current.start.x,
              p.y - pointer.current.start.y,
            ) > 5
          )
            drag(p);
        }}
        onPointerUp={end}
        onPointerCancel={cancel}
        onLostPointerCapture={() => {
          if (pointer.current) cancel();
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (e.detail === 0) {
            if (props.hoverOnly) props.activate?.();
            reverse(inlet);
            only(undefined);
            toggle(true);
          }
        }}
      />
    );
  };
  if (wire)
    return (
      <WireTools key={wireKey(wire)} graph={graph} wire={wire} view={props} />
    );
  const other = (p: Option) => (input ? p.source : p.target);
  const candidates = choices.filter((p) =>
    matchName(
      [other(p).title, p.port.title ?? p.output, p.dest.title ?? p.input].join(
        " ",
      ),
      filter,
    ),
  );
  const hovered = draft
    ? hit(draft, input)
    : narrow
      ? objects.find((o) => o.id === narrow.id)
      : undefined;
  const compatible = hovered && choices.some((o) => other(o).id === hovered.id);
  const start = portPosition(
      item,
      input,
      props,
      compatible ? hovered : undefined,
    ),
    stop =
      hovered && compatible
        ? port(hovered.id, !input)
        : (draft ??
          (drop
            ? {
                x: origin.x + drop.world.x * zoom,
                y: origin.y + drop.world.y * zoom,
              }
            : undefined));
  const control = !!(out || into || activePeers.length);
  const html = item.kind === "html" && !item.data.localFileId;
  const regular =
    !html && !self && !wire && !(schema && item.kind.startsWith("plugin:"));
  const linkButtons = (w: Link, close: () => void) => {
    const peer = objects.find(
      (o) => o.id === (w.target === item.id ? w.source : w.target),
    );
    const status = graph.host.status(w.id);
    return (
      <div key={w.id} className="ade-link-line">
        <button
          onClick={() => {
            close();
            select(w.id);
          }}
        >
          <span>{peer?.title ?? "대상 없음"}</span>
          <small>
            {graph.involvesExtension(w)
              ? w.output + " → " + w.input
              : (graph.ports(w.source)?.outputs[w.output]?.title ??
                w.output)}{" "}
            · {statusLabel[status]}
          </small>
        </button>
        {graph.involvesExtension(w) ? (
          <ChannelGrant
            graph={graph}
            wire={w}
            name={peer?.title ?? "대상 없음"}
            fail={fail}
          />
        ) : null}
        <button
          title="연결 해제"
          aria-label="연결 해제"
          onClick={() => run(() => graph.remove(w.id))}
        >
          <Unplug size={15} />
        </button>
      </div>
    );
  };
  const proposals = drop ? extensions(graph, item, input) : [];
  const fresh = proposals.filter((p) =>
    matchName(
      [tools[p.tool], p.port.title ?? p.output, p.dest.title ?? p.input].join(
        " ",
      ),
      filter,
    ),
  );
  const picker = control ? (
    <EditorMenu
      onNavigate={moveMenuFocus}
      label="데이터 연결"
      icon={<Cable size={17} />}
      compact
      width={
        narrow
          ? 228
          : activePeers.some((w) => graph.involvesExtension(w))
            ? 332
            : 298
      }
      position={drop?.screen ?? narrow?.screen}
      open={menu}
      afterRelease
      onOpenChange={(value) => {
        toggle(value);
        if (!value) {
          pan.cancel();
          place(undefined);
          only(undefined);
          search("");
        }
      }}
      panelClassName={
        drop || narrow ? "ade-wire-menu ade-drop-menu" : "ade-wire-menu"
      }
    >
      {(close) =>
        drop ? (
          <>
            {proposals.length > 6 ? (
              <input
                type="search"
                aria-label="새 연결 검색"
                data-menu-autofocus
                placeholder="검색"
                value={filter}
                onChange={(e) => search(e.target.value)}
              />
            ) : null}
            {fresh.slice(0, 80).map((p, i) => {
              const Icon =
                p.tool === "decision"
                  ? Split
                  : p.tool === "profiler"
                    ? Gauge
                    : p.tool === "parameter"
                      ? SlidersVertical
                      : p.tool === "metric"
                        ? Activity
                        : SquareFunction;
              const label = p.reverse
                ? (p.dest.title ?? p.input)
                : (p.port.title ?? p.output);
              return (
                <button
                  key={JSON.stringify([p.tool, p.input, p.output])}
                  data-menu-autofocus={
                    (!i && proposals.length <= 6) || undefined
                  }
                  title={
                    p.reverse
                      ? inputRange(p.dest.control) || undefined
                      : undefined
                  }
                  aria-label={tools[p.tool] + " 추가 · " + label}
                  onClick={() =>
                    run(() => {
                      const created = extendCanvas(graph, item, p, drop.world, {
                        x: (86 - origin.x) / zoom,
                        y: (68 - origin.y) / zoom,
                        width: (width - 128) / zoom,
                        height: (height - 128) / zoom,
                      });
                      pan.accept();
                      close();
                      place(undefined);
                      select(created.id);
                    })
                  }
                >
                  <Icon size={16} />
                  <span>{tools[p.tool]}</span>
                  <small>{label}</small>
                </button>
              );
            })}
            {!fresh.length ? <p>일치하는 항목이 없습니다.</p> : null}
            {failure ? <p role="alert">{failure}</p> : null}
          </>
        ) : menu ? (
          <>
            {!filter &&
            !narrow &&
            activePeers.some((w) => graph.involvesExtension(w)) ? (
              <>
                <strong>이번 실행에서만 허용</strong>
                {activePeers.map((w) => linkButtons(w, close))}
              </>
            ) : null}
            {out && into && !narrow ? (
              <div className="ade-switch">
                <button aria-pressed={!input} onClick={() => reverse(false)}>
                  출력
                </button>
                <button aria-pressed={input} onClick={() => reverse(true)}>
                  입력
                </button>
              </div>
            ) : null}
            {choices.length > 6 ? (
              <input
                aria-label="연결 대상 검색"
                placeholder="검색"
                value={filter}
                onChange={(e) => search(e.target.value)}
                data-menu-autofocus
              />
            ) : null}
            {!filter && metricOptions.length ? (
              <details open={!candidates.length && metricOptions.length < 3}>
                <summary>
                  <Activity size={15} />
                  메트릭 추가
                </summary>
                {metricOptions.map((p) => (
                  <button
                    key={p.output}
                    onClick={() =>
                      run(() => {
                        const m = addMetric(graph, item, p);
                        close();
                        select(m.id);
                        revealObject(m.id, false, true, [item.id]);
                      })
                    }
                  >
                    {p.port.title ?? p.output}
                  </button>
                ))}
              </details>
            ) : null}
            {!filter
              ? profiles.map((p) => (
                  <button
                    key={p.output}
                    onClick={() =>
                      run(() => {
                        const created = extendCanvas(
                          graph,
                          item,
                          p,
                          {
                            x: item.x + item.width + 64,
                            y: item.y + item.height / 2,
                          },
                          {
                            x: (86 - origin.x) / zoom,
                            y: (68 - origin.y) / zoom,
                            width: (width - 128) / zoom,
                            height: (height - 128) / zoom,
                          },
                        );
                        close();
                        select(created.id);
                        revealObject(created.id, false, true, [
                          item.id,
                          created.id,
                        ]);
                      })
                    }
                  >
                    <Gauge size={15} />
                    프로파일러 추가
                    {profiles.length > 1
                      ? " · " + (p.port.title ?? p.output)
                      : ""}
                  </button>
                ))
              : null}
            {candidates.slice(0, 80).map((p, i) => {
              const mapping =
                (p.port.title ?? p.output) + " → " + (p.dest.title ?? p.input);
              return (
                <button
                  key={JSON.stringify([other(p).id, p.output, p.input])}
                  data-menu-autofocus={
                    !i && choices.length <= 6 ? true : undefined
                  }
                  aria-label={
                    narrow ? other(p).title + " · " + mapping : undefined
                  }
                  onClick={() => attach(p)}
                >
                  {narrow ? (
                    mapping
                  ) : (
                    <>
                      <span>{other(p).title}</span>
                      <small>{mapping}</small>
                    </>
                  )}
                </button>
              );
            })}
            {!candidates.length &&
            (narrow ||
              filter ||
              (!activePeers.length &&
                !metricOptions.length &&
                !profiles.length)) ? (
              <p role="status">
                {filter
                  ? "일치하는 연결이 없습니다."
                  : "호환되는 빈 입력이 없습니다."}
              </p>
            ) : null}
            {!filter &&
            !narrow &&
            !activePeers.some((w) => graph.involvesExtension(w))
              ? activePeers.map((w) => linkButtons(w, close))
              : null}
            {failure ? <p role="alert">{failure}</p> : null}
          </>
        ) : null
      }
    </EditorMenu>
  ) : null;
  if (props.editing && !isGame) return null;
  if (props.hoverOnly)
    return (
      <>
        {out && handle(false)}
        {into && handle(true)}
      </>
    );
  return (
    <>
      {out && !item.data.locked && !props.editing ? handle(false) : null}
      {into && !item.data.locked ? handle(true) : null}
      {(draft || drop || narrow) && stop ? (
        <svg
          className="ade-wire-draft"
          width={width}
          height={height}
          aria-hidden="true"
        >
          <path
            d={wirePath(
              start,
              stop,
              !!(hovered && compatible && stacked(item, hovered)),
            )}
            stroke={hovered && !compatible ? "#b42318" : "#2559d6"}
            strokeDasharray={hovered && !compatible ? "5 5" : undefined}
            strokeWidth="2"
            fill="none"
          />
          {drop ? (
            <circle
              cx={stop.x}
              cy={stop.y}
              r={4}
              fill="white"
              stroke="#2559d6"
              strokeWidth="2"
            />
          ) : null}
          {[...new Set(choices.map((p) => other(p).id))].map((id) => {
            const dest = port(id, !input);
            return (
              <circle
                key={id}
                cx={dest.x}
                cy={dest.y}
                r={id === hovered?.id ? 8 : 5}
                fill="white"
                stroke="#2559d6"
                strokeWidth="2"
              />
            );
          })}
        </svg>
      ) : null}
      {!draft && !regular ? (
        <SelectionToolbar
          bounds={bounds}
          width={width}
          height={height}
          label="오브젝트 도구"
        >
          {html ? (
            <Suspense fallback={null}>
              <HtmlControls
                session={session}
                item={item}
                surface={surface}
                report={fail}
              />
            </Suspense>
          ) : isGame ? (
            <button
              title={playLabel}
              aria-label={playLabel}
              disabled={!!item.data.locked || !!playback?.building}
              onClick={() =>
                needInput
                  ? run(() =>
                      revealObject(linkEditor(session, item.id).id, true),
                    )
                  : act(live ? "pause" : paused ? "resume" : "start")
              }
            >
              {needInput ? (
                <SlidersHorizontal size={17} />
              ) : playback?.building ? (
                <LoaderCircle size={17} className="ade-busy" />
              ) : live ? (
                <Pause size={17} />
              ) : (
                <Play size={17} />
              )}
            </button>
          ) : self?.tool === "parameter" &&
            !item.data.locked &&
            !props.editing ? (
            <ParameterMenu session={session} object={item} />
          ) : (
            <button
              title="열기 · Enter"
              aria-label="열기"
              disabled={!!item.data.locked}
              onClick={edit}
            >
              <Pencil size={16} />
            </button>
          )}
          {self?.tool === "solstice" && self.renderer === "three" ? (
            <LevelRun key={item.id} session={session} item={item} />
          ) : null}
          {picker}
          {self ? (
            <button
              aria-label="전체 화면"
              title="전체 화면"
              disabled={!!item.data.locked}
              onClick={() => {
                edit();
                if (
                  isGame &&
                  !needInput &&
                  !live &&
                  !paused &&
                  !playback?.building
                )
                  act("start");
                const el = surface.querySelector<HTMLElement>(
                  '[data-object-id="' + CSS.escape(item.id) + '"] .ade',
                );
                if (!el) {
                  fail("화면이 준비되지 않았습니다.");
                  return;
                }
                void enterFocus(el).catch((e) => fail(errorText(e)));
              }}
            >
              <Maximize2 size={16} />
            </button>
          ) : null}
          <EditorMenu
            label="더 보기"
            compact
            icon={<Ellipsis size={17} />}
            panelClassName="ade-wire-menu"
            width={184}
          >
            {(close) => (
              <>
                {self?.tool === "solstice" && self.renderer === "three" && (
                  <LevelFiles
                    key={item.id}
                    session={session}
                    item={item}
                    close={close}
                    report={fail}
                  />
                )}
                {html ? (
                  <button
                    onClick={() => {
                      close();
                      void import("../../htmlPreview").then(
                        ({ stopHtmlRun }) => {
                          stopHtmlRun(session, item.id);
                          fail("");
                        },
                      );
                    }}
                  >
                    <Square size={15} />
                    실행 종료
                  </button>
                ) : null}
                {isGame ? (
                  <>
                    {playback?.error ? (
                      <p role="alert">{playback.error}</p>
                    ) : null}
                    <button
                      onClick={() =>
                        run(() => {
                          close();
                          revealObject(linkEditor(session, item.id).id, true);
                        })
                      }
                    >
                      <SlidersHorizontal size={15} />
                      편집기 연결
                    </button>
                    <button
                      disabled={needInput || !!playback?.building}
                      onClick={() => {
                        close();
                        act(playback?.automatic ? "manual" : "auto");
                      }}
                    >
                      <Gamepad2 size={15} />
                      {playback?.automatic ? "직접 조작" : "자동 플레이"}
                    </button>
                    {playback?.canSave ? (
                      <button
                        onClick={() => {
                          close();
                          act("save");
                        }}
                      >
                        <BookmarkPlus size={15} />
                        기록
                      </button>
                    ) : null}
                    {live || paused ? (
                      <button
                        onClick={() => {
                          close();
                          act("restart");
                        }}
                      >
                        <RotateCcw size={15} />
                        다시 빌드
                      </button>
                    ) : null}
                    {playback?.building ||
                    !["waiting", "stopped"].includes(
                      playback?.state ?? "waiting",
                    ) ? (
                      <button
                        onClick={() => {
                          close();
                          act("stop");
                        }}
                      >
                        <Square size={15} />
                        종료
                      </button>
                    ) : null}
                  </>
                ) : null}
                {self?.tool === "record" && self.inHistory === true ? (
                  <button
                    onClick={() =>
                      run(() => {
                        commit(session, [], () =>
                          configure(session, item.id, { pinned: !self.pinned }),
                        );
                        close();
                      })
                    }
                  >
                    {self.pinned ? <PinOff size={15} /> : <Pin size={15} />}
                    {self.pinned ? "고정 해제" : "캔버스에 고정"}
                  </button>
                ) : null}
                <button
                  onClick={() => {
                    close();
                    duplicate();
                  }}
                >
                  <Copy size={15} />
                  복제
                </button>
                <button
                  onClick={() => {
                    close();
                    agent();
                  }}
                >
                  <Bot size={15} />
                  에이전트 만들기
                </button>
                {comment ? (
                  <button
                    onClick={() => {
                      close();
                      comment();
                    }}
                  >
                    <MessageSquarePlus size={15} />
                    댓글 달기
                  </button>
                ) : null}
                <button
                  disabled={!!item.data.locked}
                  onClick={() => {
                    close();
                    session.remove([item.id]);
                    select("");
                  }}
                >
                  <Trash2 size={15} />
                  삭제
                </button>
              </>
            )}
          </EditorMenu>
        </SelectionToolbar>
      ) : null}
      {regular && menu ? (
        <div
          className="ade-anchor-menu"
          style={{ left: bounds.right, top: bounds.top }}
        >
          {picker}
        </div>
      ) : null}
      {alert && !menu ? (
        <div
          className="ade-wire-error"
          role="alert"
          style={{
            left: Math.max(10, Math.min(width - 260, bounds.left)),
            top: Math.min(height - 48, Math.max(10, bounds.bottom + 14)),
          }}
        >
          {alert}
          <button
            aria-label="오류 닫기"
            onClick={() => {
              dismiss(playback?.error ?? "");
              fail("");
            }}
          >
            <X size={14} />
          </button>
        </div>
      ) : null}
    </>
  );
}
export function Flow({
  session,
  route,
  path,
}: {
  session: DocumentSession;
  route: Link;
  path: string;
}) {
  const { host } = channels(session);
  const ref = useRef<SVGGElement>(null);
  useEffect(() => {
    const group = ref.current;
    if (!group) return;
    let forward = -Infinity,
      reverse = -Infinity;
    const stop = () => {
      if (performance.now() - Math.max(forward, reverse) >= 280) return;
      forward = reverse = -Infinity;
      group
        .querySelectorAll<SVGAnimationElement>("animateMotion,set")
        .forEach((el) => el.endElement?.());
    };
    const cancel = () => {
      if (
        document.hidden ||
        motionReduced() ||
        host.status(route.id) !== "connected"
      )
        stop();
    };
    const changed = host.subscribe(cancel);
    const unwatch = host.watchActivity(route.id, (kind) => {
      if (document.hidden || motionReduced()) return;
      // A continuous drag can publish once per frame. Let the current
      // marker reach its destination instead of restarting it every frame.
      const back = kind === "request",
        now = performance.now();
      if (now - (back ? reverse : forward) < 280) return;
      if (back) reverse = now;
      else forward = now;
      const circle = group.children[back ? 1 : 0];
      if (circle)
        for (const animation of circle.children)
          (animation as SVGAnimationElement).beginElement?.();
    });
    const stopWatching = watchMotion(cancel);
    document.addEventListener("visibilitychange", cancel);
    return () => {
      document.removeEventListener("visibilitychange", cancel);
      stopWatching();
      changed();
      unwatch();
    };
  }, [host, route.id]);
  return (
    <g ref={ref} data-ade-flow="" aria-hidden="true" pointerEvents="none">
      <circle r={3.7} fill="#2559d6" visibility="hidden">
        <animateMotion dur=".27s" begin="indefinite" path={path} />
        <set
          attributeName="visibility"
          to="visible"
          begin="indefinite"
          dur=".27s"
        />
      </circle>
      {route.mode === "command" ? (
        <circle
          r={3.7}
          fill="white"
          stroke="#2559d6"
          strokeWidth={1.6}
          visibility="hidden"
        >
          <animateMotion
            dur=".27s"
            begin="indefinite"
            path={path}
            keyPoints="1;0"
            keyTimes="0;1"
            calcMode="linear"
          />
          <set
            attributeName="visibility"
            to="visible"
            begin="indefinite"
            dur=".27s"
          />
        </circle>
      ) : null}
    </g>
  );
}
