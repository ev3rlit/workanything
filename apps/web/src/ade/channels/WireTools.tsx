import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { ArrowRight, Cable, Check, Unplug, X } from "lucide-react";
import type { Link } from "@workanything/ade-sdk";
import EditorMenu from "../../EditorMenu";
import SelectionToolbar from "../../SelectionToolbar";
import { errorText } from "../model";
import { moveMenuFocus } from "../Palette";
import { pairs } from "./contracts";
import { inputRange } from "./controls";
import { statusLabel } from "./local";
import {
  connectionChoices,
  hitObject,
  options,
  portPosition,
  type Option,
  type Point,
} from "./editLink";
import type { CanvasChannels } from "./session";
import type { ToolProps } from "./Tools";
import { useEdgePan } from "./edgePan";
import { stacked, wirePath } from "./curve";
import { matchName } from "../search";

type End = "source" | "target";
type Picker = { side: End; at: Point; only?: string };
type Drag = { side: End; point: Point };
type Press = Drag & { id: number };

export function WireTools({
  wire,
  graph,
  view,
}: {
  wire: Link;
  graph: CanvasChannels;
  view: ToolProps;
}) {
  const { width, height, bounds, surface, objects, item, select } = view;
  const [failure, fail] = useState("");
  const [moving, drag] = useState<Drag>();
  const pan = useEdgePan(view, moving?.point);
  const [picker, show] = useState<Picker>();
  const [filter, search] = useState("");
  const press = useRef<Press | undefined>(undefined);
  const source = objects.find((o) => o.id === wire.source),
    target = objects.find((o) => o.id === wire.target);
  const locked = !!item.data.locked;
  const reverse = (moving?.side ?? picker?.side) === "source";
  const fixed = reverse ? target : source;
  const editing = !!(moving || picker);
  const version = graph.host.snapshot();
  const candidates = useMemo(
    () =>
      fixed && editing ? options(graph, fixed, objects, reverse, wire) : [],
    [fixed, editing, objects, reverse, wire, graph, version],
  );
  const other = (p: Option) => (reverse ? p.source : p.target);
  const peerPort = (p: Option) =>
    reverse ? (p.port.title ?? p.output) : (p.dest.title ?? p.input);
  const eligible = candidates.filter(
    (p) => !picker?.only || other(p).id === picker.only,
  );
  const matches = eligible.filter((p) =>
    matchName([other(p).title, peerPort(p)].join(" "), filter),
  );
  const over =
    moving && fixed
      ? hitObject(objects, fixed.id, moving.point, reverse, view)
      : picker?.only
        ? objects.find((o) => o.id === picker.only)
        : undefined;
  const valid = over && candidates.some((p) => other(p).id === over.id);
  const invalid =
    over && !valid && over.id !== wire[reverse ? "source" : "target"];
  const limits = inputRange(
    graph.ports(wire.target)?.inputs[wire.input]?.control,
  );
  const active = graph.involvesExtension(wire);
  const toward = valid ? over : reverse ? source : target;
  const start = fixed && portPosition(fixed, reverse, view, toward);
  const end = valid ? portPosition(over, !reverse, view, fixed) : moving?.point;
  const cancel = () => {
    press.current = undefined;
    drag(undefined);
    pan.cancel();
  };
  const reset = () => {
    pan.cancel();
    show(undefined);
    search("");
  };
  function run(fn: () => void) {
    try {
      fail("");
      fn();
    } catch (error) {
      pan.cancel();
      fail(errorText(error));
    }
  }
  function move(p: Option) {
    run(() => {
      graph.connect(p.source.id, p.target.id, p, wire);
      pan.accept();
      reset();
      surface.focus({ preventScroll: true });
    });
  }
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (press.current && e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        cancel();
      }
    };
    window.addEventListener("keydown", escape, true);
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("blur", cancel);
    };
  }, []);
  function local(e: PointerEvent) {
    const box = surface.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  }
  function finish(e: PointerEvent) {
    const pending = press.current;
    if (!pending || pending.id !== e.pointerId) return;
    e.stopPropagation();
    const { side } = pending;
    const anchor = side === "source" ? target : source;
    const p = local(e);
    const at = { x: e.clientX, y: e.clientY };
    press.current = undefined;
    drag(undefined);
    if (!anchor || locked || p.x < 0 || p.x > width || p.y < 0 || p.y > height)
      return cancel();
    if (
      !moving &&
      Math.hypot(p.x - pending.point.x, p.y - pending.point.y) < 5
    ) {
      show({ side, at });
      return;
    }
    const hit = hitObject(objects, anchor.id, p, side === "source", view);
    if (!hit || hit.id === wire[side]) return cancel();
    const { choices, issue } = connectionChoices(
      graph,
      anchor,
      [hit],
      side === "source",
      wire,
    );
    if (!choices.length) {
      cancel();
      fail(issue);
      return;
    }
    if (choices.length === 1) move(choices[0]);
    else show({ side, at, only: hit.id });
  }
  function handle(side: End) {
    const out = side === "source",
      peer = out ? source : target;
    if (locked || !peer || peer.data.hidden || !source || !target) return null;
    const { x, y } = portPosition(peer, !out, view, out ? target : source);
    // Keep the capturing button mounted while the viewport moves past it.
    if (moving?.side !== side && (x < 0 || y < 0 || x > width || y > height))
      return null;
    const label = out ? "출력 옮기기" : "입력 옮기기";
    return (
      <button
        type="button"
        className="ade-plug"
        aria-label={label}
        title={label}
        aria-expanded={picker?.side === side}
        data-side={out ? "out" : "in"}
        style={{ left: x, top: y }}
        data-dragging={moving?.side === side || undefined}
        onPointerDown={(e) => {
          if (e.button !== 0 || !e.isPrimary || press.current) return;
          e.stopPropagation();
          fail("");
          reset();
          e.currentTarget.setPointerCapture(e.pointerId);
          press.current = { side, id: e.pointerId, point: local(e) };
        }}
        onPointerMove={(e) => {
          const pending = press.current;
          if (pending?.id !== e.pointerId) return;
          e.stopPropagation();
          const p = local(e);
          if (
            moving ||
            Math.hypot(p.x - pending.point.x, p.y - pending.point.y) >= 5
          )
            drag({ side, point: p });
        }}
        onPointerUp={finish}
        onPointerCancel={cancel}
        onLostPointerCapture={() => {
          if (press.current) cancel();
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (e.detail !== 0) return;
          fail("");
          const b = e.currentTarget.getBoundingClientRect();
          show({ side, at: { x: b.left, y: b.bottom } });
        }}
      />
    );
  }
  const stackedPair = source && target && stacked(source, target);
  const avoid =
    source && target
      ? [
          portPosition(source, false, view, target),
          portPosition(target, true, view, source),
        ].map(({ x, y }) => ({
          left: x - 22,
          top: y - 22,
          right: x + 22,
          bottom: y + 22,
        }))
      : undefined;
  const alternatives =
    source && target
      ? pairs(graph.ports(source.id), graph.ports(target.id))
      : [];
  return (
    <>
      {handle("source")}
      {handle("target")}
      {(moving || picker?.only) && start && end ? (
        <svg
          className="ade-wire-draft"
          data-rewire=""
          width={width}
          height={height}
          aria-hidden="true"
        >
          <path
            d={wirePath(
              start,
              end,
              !!(fixed && toward && stacked(fixed, toward)),
            )}
            stroke={invalid ? "#b42318" : "#2559d6"}
            strokeDasharray={invalid ? "5 5" : undefined}
            strokeWidth="2"
            fill="none"
          />
          {[
            ...new Map(eligible.map((p) => [other(p).id, other(p)])).values(),
          ].map((o) => {
            const pt = portPosition(o, !reverse, view, fixed);
            return (
              <circle
                key={o.id}
                cx={pt.x}
                cy={pt.y}
                r={over?.id === o.id ? 8 : 5}
                fill="white"
                stroke="#2559d6"
                strokeWidth="2"
              />
            );
          })}
        </svg>
      ) : null}
      {!moving ? (
        <SelectionToolbar
          bounds={bounds}
          width={width}
          height={height}
          label="채널 도구"
          beside={stackedPair}
          avoid={avoid}
        >
          <EditorMenu
            label="연결 설정"
            icon={<Cable size={16} />}
            compact
            panelClassName={
              picker?.only ? "ade-wire-menu ade-drop-menu" : "ade-wire-menu"
            }
            open={!!picker}
            afterRelease
            onOpenChange={(value) => {
              if (!value) reset();
            }}
            position={picker?.at}
            onNavigate={moveMenuFocus}
          >
            {(close) =>
              picker ? (
                <>
                  {eligible.length > 6 ? (
                    <input
                      type="search"
                      autoComplete="off"
                      aria-label="연결 검색"
                      data-menu-autofocus
                      placeholder="검색"
                      value={filter}
                      onChange={(e) => search(e.target.value)}
                      onKeyDown={(e) => {
                        if (
                          !e.nativeEvent.isComposing &&
                          e.key === "ArrowDown"
                        ) {
                          e.preventDefault();
                          e.currentTarget.parentElement
                            ?.querySelector("button")
                            ?.focus();
                        }
                      }}
                    />
                  ) : null}
                  {matches.slice(0, 80).map((p, i) => (
                    <button
                      key={JSON.stringify([other(p).id, p.output, p.input])}
                      data-menu-autofocus={
                        !i && eligible.length <= 6 ? true : undefined
                      }
                      onClick={() => move(p)}
                    >
                      <span>{other(p).title}</span>
                      <small>{peerPort(p)}</small>
                    </button>
                  ))}
                  {!matches.length ? (
                    <small role="status">옮길 수 있는 연결이 없습니다.</small>
                  ) : null}
                  {failure ? <p role="alert">{failure}</p> : null}
                </>
              ) : (
                <>
                  <strong>
                    {source?.title} <ArrowRight size={13} /> {target?.title}
                  </strong>
                  <small title={wire.contract}>
                    {statusLabel[graph.host.status(wire.id)]} ·{" "}
                    {limits || wire.contract}
                  </small>
                  {alternatives.map((p) => (
                    <button
                      key={JSON.stringify([p.output, p.input])}
                      aria-pressed={
                        p.output === wire.output && p.input === wire.input
                      }
                      disabled={
                        locked ||
                        (p.output === wire.output && p.input === wire.input)
                      }
                      onClick={() =>
                        run(() => {
                          graph.connect(wire.source, wire.target, p, wire);
                          close();
                          select(wire.target);
                        })
                      }
                    >
                      <span>{p.port.title ?? p.output}</span>
                      <ArrowRight size={13} />
                      <span>{p.dest.title ?? p.input}</span>
                      {p.output === wire.output && p.input === wire.input ? (
                        <Check size={15} />
                      ) : null}
                    </button>
                  ))}
                  {active ? (
                    <button
                      onClick={() =>
                        run(() => graph.grant(wire, !graph.isGranted(wire)))
                      }
                    >
                      {graph.isGranted(wire)
                        ? "허용 취소"
                        : wire.mode === "command"
                          ? "이 세션에서 변경 요청 허용"
                          : "이 세션에서 데이터 전달 허용"}
                    </button>
                  ) : null}
                </>
              )
            }
          </EditorMenu>
          <button
            aria-label="연결 해제"
            title="연결 해제"
            disabled={locked}
            onClick={() =>
              run(() => {
                graph.remove(wire.id);
                select("");
              })
            }
          >
            <Unplug size={16} />
          </button>
        </SelectionToolbar>
      ) : null}
      {failure && !picker ? (
        <div
          role="alert"
          className="ade-wire-error"
          style={{
            left: Math.max(10, Math.min(width - 260, bounds.left)),
            top: Math.min(height - 48, Math.max(10, bounds.bottom + 14)),
          }}
        >
          {failure}
          <button aria-label="오류 닫기" onClick={() => fail("")}>
            <X size={14} />
          </button>
        </div>
      ) : null}
    </>
  );
}
