import { useOperation } from "../useOperation";
import { useEffect, useMemo, useState, useRef, type PointerEvent } from "react";
import { X } from "lucide-react";
import { revealObject } from "../../objectSearch";
import { ade } from "../model";
import type { SurfaceProps } from "../types";
import { Select } from "../widgets";
import { RunButton } from "../workbench";
import {
  guideSchema,
  sections,
  zones,
  type Guide,
  type Region,
  type Zone,
} from "./style";
import { asBlob, describeImage, drawPixels, type Pixels } from "./pixels";
import { clip } from "./paint";
import { Raster } from "./Images";
import { derived } from "./store";

export function Swatches({
  colors,
  choose,
  toggle,
  current,
  limit = false,
}: {
  colors: string[];
  choose?: (hex: string) => void;
  toggle?: (hex: string) => void;
  current?: string;
  limit?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const handlers = useRef({ colors, toggle, choose });
  handlers.current = { colors, toggle, choose };
  const editable = !!toggle;
  useEffect(() => {
    const field = input.current;
    if (!field) return;
    const commit = () => {
      const { colors, toggle, choose } = handlers.current;
      if (field.matches(":disabled")) return;
      if (colors.includes(field.value)) choose?.(field.value);
      else toggle?.(field.value);
    };
    field.addEventListener("change", commit);
    return () => field.removeEventListener("change", commit);
  }, [editable]);
  return (
    <div className="ade-art-swatches" role="group" aria-label="팔레트">
      {colors.map((c) => (
        <button
          key={c}
          type="button"
          style={{ backgroundColor: c }}
          title={c}
          aria-label={c}
          aria-pressed={current === c}
          onClick={() =>
            choose
              ? choose(c)
              : void navigator.clipboard.writeText(c).catch(() => {})
          }
        />
      ))}
      {toggle && current ? (
        <button
          type="button"
          aria-label="색상 제외"
          disabled={colors.length < 2}
          onClick={() => toggle(current)}
        >
          <X size={14} />
        </button>
      ) : null}
      {toggle ? (
        <label className="ade-art-wheel" title="직접 색상 지정">
          <input
            type="color"
            disabled={limit}
            ref={input}
            aria-label="색상 추가"
          />
        </label>
      ) : null}
    </div>
  );
}
function Crop({
  pixels,
  value,
  change,
  disabled,
}: {
  pixels: Pixels;
  value: Guide;
  change: (item: Guide) => void;
  disabled: boolean;
}) {
  const [zone, select] = useState<Zone>("portrait");
  const drag = useRef<{ x: number; y: number; id: number } | undefined>(
    undefined,
  );
  const [draft, show] = useState<Region>();
  const position = (e: PointerEvent<HTMLDivElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    const unit = (n: number) => Math.round(clip(n) * 1000) / 1000;
    return {
      x: unit((e.clientX - b.x) / b.width),
      y: unit((e.clientY - b.y) / b.height),
    };
  };
  const cancel = () => {
    drag.current = undefined;
    show(undefined);
  };
  function update(e: PointerEvent<HTMLDivElement>, end = false) {
    const g = drag.current;
    if (!g || g.id !== e.pointerId || disabled) return;
    const p = position(e);
    const rect: Region = [
      Math.min(p.x, g.x),
      Math.min(p.y, g.y),
      Math.max(p.x, g.x),
      Math.max(p.y, g.y),
    ];
    if (end) {
      if (rect[2] - rect[0] > 0.01 && rect[3] - rect[1] > 0.01)
        change({ ...value, [zone]: rect });
      cancel();
    } else show(rect);
  }
  const [x, y, u, v] = draft ?? value[zone];
  const ratio = pixels.width / pixels.height;
  return (
    <div className="ade-region">
      <div className="ade-paint-surface">
        <div
          className="ade-paint-square"
          role="application"
          tabIndex={0}
          aria-label="검사 영역"
          aria-description="드래그로 지정, 방향키로 이동, Shift와 방향키로 크기 조절"
          style={{ aspectRatio: String(ratio), ...{ "--ratio": ratio } }}
          data-editor-escape={draft ? "draft" : undefined}
          onPointerDown={(e) => {
            if (disabled || e.button !== 0) return;
            e.currentTarget.focus({ preventScroll: true });
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { id: e.pointerId, ...position(e) };
          }}
          onPointerMove={(e) => update(e)}
          onPointerUp={(e) => update(e, true)}
          onPointerCancel={cancel}
          onLostPointerCapture={cancel}
          onKeyDown={(e) => {
            if (e.key === "Escape" && draft) {
              e.preventDefault();
              e.stopPropagation();
              cancel();
              return;
            }
            const dx =
              (Number(e.key === "ArrowRight") - Number(e.key === "ArrowLeft")) /
              100;
            const dy =
              (Number(e.key === "ArrowDown") - Number(e.key === "ArrowUp")) /
              100;
            if (disabled || drag.current || (!dx && !dy)) return;
            e.preventDefault();
            const next = [
              x + (e.shiftKey ? 0 : dx),
              y + (e.shiftKey ? 0 : dy),
              u + dx,
              v + dy,
            ].map((n) => Math.round(n * 1000) / 1000);
            if (
              next.every((n) => n >= 0 && n <= 1) &&
              next[2] - next[0] > 0.01 &&
              next[3] - next[1] > 0.01
            )
              change({ ...value, [zone]: next });
          }}
        >
          <Raster pixels={pixels} label={value.title} />
          <i
            className="ade-paint-mask"
            style={{
              left: x * 100 + "%",
              top: y * 100 + "%",
              width: (u - x) * 100 + "%",
              height: (v - y) * 100 + "%",
            }}
          />
        </div>
      </div>
      <Select choices={zones} name="검사 부위" value={zone} change={select} />
    </div>
  );
}
export function GuideEditor({
  props,
  pixels,
}: {
  props: SurfaceProps;
  pixels: Pixels;
}) {
  const palette = useMemo(() => describeImage(pixels).palette, [pixels]);
  const stored = guideSchema.safeParse(props.data.guide).data;
  const base: Guide = stored ?? {
    title: props.object.title,
    face: "",
    wardrobe: "",
    proportions: "",
    style: "",
    colors: palette,
    portrait: [0.28, 0.21, 0.72, 0.55],
    clothing: [0.25, 0.55, 0.75, 0.89],
  };
  const [draft, change] = useState<Guide>();
  const value = draft ?? base;
  const [color, select] = useState("");
  const { busy, cancel, run } = useOperation(props);
  const valid = guideSchema.safeParse(value).success;
  const toggle = (hex: string) => {
    const exists = value.colors.includes(hex);
    change({
      ...value,
      colors: exists
        ? value.colors.filter((c) => c !== hex)
        : [...value.colors, hex],
    });
    select(exists ? "" : hex);
  };
  const create = () =>
    void run(async (signal) => {
      const guide = guideSchema.parse(value);
      const file = await asBlob(drawPixels(pixels));
      const result = await derived(props, file, {
        title: guide.title + " · 기준",
        kind: "style-guide",
        signal,
        fields: { guide, conditions: { palette, guide } },
      });
      revealObject(result.id, true);
    });
  return (
    <div className="ade-image-columns">
      <Crop
        value={value}
        pixels={pixels}
        change={change}
        disabled={props.readOnly || busy}
      />
      <aside>
        <fieldset disabled={props.readOnly || busy}>
          <input
            value={value.title}
            maxLength={90}
            aria-label="가이드 이름"
            placeholder="가이드 이름"
            onChange={(e) => change({ ...value, title: e.target.value })}
          />
          <Swatches
            colors={value.colors}
            current={color}
            choose={(hex) => select(hex === color ? "" : hex)}
            toggle={toggle}
            limit={value.colors.length >= 12}
          />
          {Object.entries(sections).map(([k, name]) => (
            <label key={k}>
              {name}
              <input
                value={value[k as keyof typeof sections]}
                aria-label={name}
                maxLength={360}
                onChange={(e) => change({ ...value, [k]: e.target.value })}
              />
            </label>
          ))}
        </fieldset>
        <RunButton
          label={
            ade(props.object)?.kind === "style-guide"
              ? "새 기준 저장"
              : "기준 등록"
          }
          running={busy}
          cancel={cancel}
          disabled={props.readOnly || !valid}
          run={create}
        />
      </aside>
    </div>
  );
}
