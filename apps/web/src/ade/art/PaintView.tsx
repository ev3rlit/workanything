import { useOperation } from "../useOperation";
import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  Plus,
  Trash2,
  Download,
  Layers,
  Copy,
  Undo2,
} from "lucide-react";
import type { SurfaceProps } from "../types";
import { revealObject } from "../../objectSearch";
import ColorPalette from "../../ColorPalette";
import { canonical, download, errorText } from "../model";
import { Select, Slider, Guard } from "../widgets";
import { TextEntry, updateFields, RunButton } from "../workbench";
import { asBlob, drawPixels, type Pixels } from "./pixels";
import {
  drawing,
  paint,
  addLayer,
  svg,
  clip,
  box,
  type Drawing,
  type Layer,
  type XY,
  type Stroke,
} from "./paint";
import { useImage } from "./Images";
import { derived } from "./store";

const names = {
  pen: "펜",
  line: "직선",
  box: "사각형",
  ellipse: "타원",
  pixel: "픽셀",
  erase: "지우개",
  mask: "마스크",
  move: "레이어 이동",
};
type Tool = keyof typeof names;
type Gesture = {
  pointer: number;
  input: string;
  tool: Tool;
  points: XY[];
  layer: Layer;
};
const round = (n: number) => Math.round(n * 10000) / 10000;
function swap(list: Drawing, i: number, delta: number) {
  const copy = list.slice();
  copy.splice(i + delta, 0, ...copy.splice(i, 1));
  return copy;
}
export function Paint({ props }: { props: SurfaceProps }) {
  const { pixels, error } = useImage(
    props.session,
    props.object,
    props.active,
    true,
  );
  let parsed: Drawing;
  try {
    parsed = drawing(props.data.drawing);
  } catch (reason) {
    return <p role="alert">{errorText(reason)}</p>;
  }
  return error ? (
    <p role="alert">{error}</p>
  ) : pixels ? (
    <Editor props={props} pixels={pixels} layers={parsed} />
  ) : (
    <progress aria-label="이미지 로딩" />
  );
}
function Editor({
  props,
  pixels,
  layers,
}: {
  props: SurfaceProps;
  pixels: Pixels;
  layers: Drawing;
}) {
  const { readOnly, report } = props;
  const original = useMemo(() => drawPixels(pixels), [pixels]);
  const [picked, pick] = useState(layers.at(-1)!.id);
  const index = Math.max(
    0,
    layers.findIndex((l) => l.id === picked),
  );
  const layer = layers[index];
  const [tool, choose] = useState<Tool>("pen");
  const [color, tint] = useState("#2559d6"),
    [size, thicken] = useState(2);
  const [grid, divide] = useState(Math.min(32, pixels.width, pixels.height));
  const [settings, toggle] = useState(false);
  const [draft, preview] = useState<Layer>();
  const drag = useRef<Gesture | undefined>(undefined);
  const canvas = useRef<HTMLCanvasElement>(null);
  const { busy, run, cancel } = useOperation(props);
  const disabled = readOnly || busy;
  const stamp = canonical(layers);
  const patch = (value: Partial<Layer>) =>
    layers.map((l, i) => (i === index ? { ...layer, ...value } : l));
  const proposed = draft && draft.id === layer.id ? draft : layer;
  const list = patch(proposed);
  useEffect(() => {
    const out = canvas.current?.getContext("2d");
    if (!out) return;
    const frame = requestAnimationFrame(() => paint(original, list, out));
    return () => cancelAnimationFrame(frame);
  }, [original, stamp, draft, index]);
  const clear = () => {
    drag.current = undefined;
    preview(undefined);
  };
  function save(next: Drawing, nextId?: string) {
    clear();
    updateFields(props, { drawing: drawing(next) });
    if (nextId) pick(nextId);
  }
  function action(fn: () => void) {
    try {
      fn();
    } catch (e) {
      report(errorText(e));
    }
  }
  const alter = (value: Partial<Layer>) => action(() => save(patch(value)));
  function add(copy: boolean) {
    const next = copy
      ? {
          ...layer,
          id: crypto.randomUUID(),
          name: (layer.name + " 복사").slice(0, 60),
        }
      : addLayer("레이어 " + (layers.length + 1));
    const order = layers.slice();
    order.splice(index + 1, 0, next);
    action(() => save(order, next.id));
  }
  const position = (e: PointerEvent<HTMLCanvasElement>, basis: Layer): XY => {
    const bounds = e.currentTarget.getBoundingClientRect();
    return [
      round(clip((e.clientX - bounds.left) / bounds.width - basis.x)),
      round(clip((e.clientY - bounds.top) / bounds.height - basis.y)),
    ];
  };
  function step(e: PointerEvent<HTMLCanvasElement>, final = false) {
    const g = drag.current;
    if (!g || e.pointerId !== g.pointer) return;
    if (disabled || stamp !== g.input || layer.id !== g.layer.id) {
      clear();
      report("작업 중 레이어가 변경되었습니다.");
      return;
    }
    const here = position(e, g.layer),
      first = g.points[0],
      last = g.points.at(-1)!;
    if (here[0] !== last[0] || here[1] !== last[1]) {
      if (["pen", "erase", "pixel"].includes(g.tool) && g.points.length < 2048)
        g.points.push(here);
      else if (g.points.length === 1) g.points.push(here);
      else g.points[g.points.length - 1] = here;
    }
    let next: Layer;
    if (g.tool === "move")
      next = {
        ...g.layer,
        x: round(clip(g.layer.x + here[0] - first[0], -1, 1)),
        y: round(clip(g.layer.y + here[1] - first[1], -1, 1)),
      };
    else if (g.tool === "mask") {
      if (
        final &&
        (Math.abs(first[0] - here[0]) * pixels.width < 1 ||
          Math.abs(first[1] - here[1]) * pixels.height < 1)
      ) {
        clear();
        return;
      }
      next = { ...g.layer, mask: { a: first, b: here, invert: false } };
    } else {
      const path: Stroke = {
        kind: g.tool,
        color,
        width: size / 100,
        points: [...g.points],
        grid: Math.max(4, grid),
      };
      next = { ...g.layer, paths: [...g.layer.paths, path] };
    }
    if (!final) preview(next);
    else action(() => save(patch(next)));
  }
  const mask = proposed.mask;
  const region = mask ? box(mask.a, mask.b, 100, 100) : null;
  const visible = layer.visible && !disabled;
  const css = {
    aspectRatio: pixels.width + "/" + pixels.height,
    "--ratio": pixels.width / pixels.height,
  };
  const icon = tool !== "mask" && tool !== "move" && tool !== "erase";
  return (
    <div className="ade-art-draw">
      <div className="ade-paint-surface">
        <div style={css} className="ade-paint-square">
          <canvas
            ref={canvas}
            role="application"
            aria-label="드로잉 영역"
            tabIndex={0}
            aria-description="드래그로 그리기, Esc로 취소, 방향키로 레이어 이동"
            width={pixels.width}
            height={pixels.height}
            data-tool={tool}
            data-draft={!!draft}
            data-editor-escape={draft ? "draft" : undefined}
            onPointerDown={(e) => {
              if (!visible || e.button !== 0 || drag.current) return;
              e.preventDefault();
              e.currentTarget.focus({ preventScroll: true });
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = {
                pointer: e.pointerId,
                input: stamp,
                tool,
                points: [position(e, layer)],
                layer,
              };
              step(e);
            }}
            onPointerMove={(e) => step(e)}
            onPointerUp={(e) => step(e, true)}
            onLostPointerCapture={() => {
              if (drag.current) clear();
            }}
            onPointerCancel={clear}
            onKeyDown={(e) => {
              if (e.key === "Escape" && draft) {
                e.preventDefault();
                e.stopPropagation();
                clear();
                return;
              }
              if (!visible || drag.current) return;
              const delta = e.shiftKey ? 10 : 1;
              const dx =
                  Number(e.key === "ArrowRight") -
                  Number(e.key === "ArrowLeft"),
                dy =
                  Number(e.key === "ArrowDown") - Number(e.key === "ArrowUp");
              if (dx || dy) {
                e.preventDefault();
                alter({
                  x: clip(layer.x + (dx * delta) / pixels.width, -1, 1),
                  y: clip(layer.y + (dy * delta) / pixels.height, -1, 1),
                });
              }
            }}
          />
          {tool === "pixel" ? (
            <div
              className="ade-pixel-grid"
              style={{ backgroundSize: 100 / grid + "% " + 100 / grid + "%" }}
            />
          ) : null}
          {region ? (
            <div
              className="ade-paint-mask"
              style={{
                left: region.x + proposed.x * 100 + "%",
                top: region.y + proposed.y * 100 + "%",
                width: region.w + "%",
                height: region.h + "%",
              }}
            />
          ) : null}
        </div>
      </div>
      <aside>
        <div className="ade-art-line">
          <Select
            name="그리기 도구"
            choices={names}
            value={tool}
            disabled={disabled}
            change={(v) => {
              clear();
              choose(v);
            }}
          />
          <button
            title="레이어"
            aria-label="레이어"
            aria-pressed={settings}
            onClick={() => toggle(!settings)}
          >
            <Layers size={16} />
          </button>
        </div>
        {!settings ? (
          <fieldset disabled={disabled}>
            {icon ? (
              <ColorPalette labelPrefix="펜 " value={color} onSelect={tint} />
            ) : null}
            {tool === "pixel" ? (
              <Slider
                report={report}
                label="격자"
                value={grid}
                min={4}
                max={Math.max(4, Math.min(128, pixels.width, pixels.height))}
                step={1}
                onCommit={divide}
              />
            ) : tool !== "mask" && tool !== "move" ? (
              <Slider
                report={report}
                label="굵기"
                value={size}
                min={0.1}
                max={25}
                step={0.1}
                onCommit={thicken}
              />
            ) : null}
            {layer.mask ? (
              <div className="ade-art-line">
                <button
                  aria-pressed={layer.mask.invert}
                  onClick={() =>
                    alter({
                      mask: { ...layer.mask!, invert: !layer.mask!.invert },
                    })
                  }
                >
                  반전
                </button>
                <button onClick={() => alter({ mask: null })}>
                  마스크 해제
                </button>
              </div>
            ) : null}
            {layer.paths.length ? (
              <button
                onClick={() => alter({ paths: layer.paths.slice(0, -1) })}
              >
                <Undo2 size={14} />
                마지막 획
              </button>
            ) : null}
            <button className="ade-layer-label" onClick={() => toggle(true)}>
              {layer.visible ? <Eye size={14} /> : <EyeOff size={14} />}
              {layer.name}
            </button>
          </fieldset>
        ) : (
          <>
            <div className="ade-art-layers">
              {layers
                .slice()
                .reverse()
                .map((l) => (
                  <div className="ade-art-line" key={l.id}>
                    <button
                      aria-pressed={l.id === layer.id}
                      onClick={() => {
                        clear();
                        pick(l.id);
                      }}
                    >
                      {l.name}
                    </button>
                    <button
                      disabled={disabled}
                      aria-label={l.name + (l.visible ? " 숨기기" : " 표시")}
                      onClick={() =>
                        action(() =>
                          save(
                            layers.map((i) =>
                              i === l ? { ...i, visible: !i.visible } : i,
                            ),
                          ),
                        )
                      }
                    >
                      {l.visible ? <Eye size={15} /> : <EyeOff size={15} />}
                    </button>
                  </div>
                ))}
            </div>
            <fieldset disabled={disabled} key={layer.id}>
              <div className="ade-art-line">
                <button
                  title="레이어 추가"
                  aria-label="레이어 추가"
                  disabled={layers.length >= 12}
                  onClick={() => add(false)}
                >
                  <Plus size={15} />
                </button>
                <button
                  title="복제"
                  aria-label="복제"
                  disabled={layers.length >= 12}
                  onClick={() => add(true)}
                >
                  <Copy size={14} />
                </button>
                <button
                  title="앞으로"
                  aria-label="앞으로"
                  disabled={index === layers.length - 1}
                  onClick={() => action(() => save(swap(layers, index, 1)))}
                >
                  <ArrowUp size={15} />
                </button>
                <button
                  title="뒤로"
                  aria-label="뒤로"
                  disabled={!index}
                  onClick={() => action(() => save(swap(layers, index, -1)))}
                >
                  <ArrowDown size={15} />
                </button>
                <button
                  title="레이어 삭제"
                  aria-label="레이어 삭제"
                  disabled={layers.length === 1}
                  onClick={() =>
                    action(() =>
                      save(
                        layers.filter((l) => l !== layer),
                        layers[index === 0 ? 1 : index - 1]?.id,
                      ),
                    )
                  }
                >
                  <Trash2 size={14} />
                </button>
              </div>
              <TextEntry
                value={layer.name}
                label="레이어 이름"
                save={(name) => save(patch({ name }))}
                limit={60}
                report={report}
              />
              <Slider
                report={report}
                label="불투명도"
                min={0}
                max={1}
                step={0.01}
                value={layer.opacity}
                onPreview={(v) =>
                  preview(
                    v === undefined ? undefined : { ...layer, opacity: v },
                  )
                }
                onCommit={(opacity) => alter({ opacity })}
              />
              <Slider
                report={report}
                label="색조"
                min={-180}
                max={180}
                step={1}
                value={layer.hue}
                onPreview={(v) =>
                  preview(v === undefined ? undefined : { ...layer, hue: v })
                }
                onCommit={(hue) => alter({ hue })}
              />
            </fieldset>
          </>
        )}
        <div className="ade-art-line ade-art-save">
          <Guard
            report={report}
            title="SVG 저장"
            run={() =>
              download("layers.svg", svg(original, layers), "image/svg+xml")
            }
          >
            <Download size={14} />
            SVG
          </Guard>
          <RunButton
            label="이미지 만들기"
            running={busy}
            disabled={disabled || !!draft}
            cancel={cancel}
            run={() =>
              void run(async (signal) => {
                const file = await asBlob(paint(original, layers).canvas);
                const result = await derived(props, file, {
                  title: props.object.title + " · 편집본",
                  kind: "paint",
                  signal,
                  fields: { conditions: { layers } },
                });
                revealObject(result.id, true);
              })
            }
          />
        </div>
      </aside>
    </div>
  );
}
