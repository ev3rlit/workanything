import { useOperation } from "../useOperation";
import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  FlipHorizontal2,
  Pause,
  Play,
  Plus,
  X,
} from "lucide-react";
import { revealObject } from "../../objectSearch";
import { errorText, canonical } from "../model";
import { Slider, Select } from "../widgets";
import { RunButton, updateFields } from "../workbench";
import type { SurfaceProps } from "../types";
import { asBlob } from "./pixels";
import { SourcePicker, Thumb } from "./Images";
import { imageSources, derived } from "./store";
import {
  sheetSchema,
  frame,
  renderSheet,
  geometry,
  type Sheet as Spec,
} from "./sheets";
const types = { sprite: "스프라이트", character: "캐릭터 시트" };
const sizes = {
  32: "32 px",
  64: "64 px",
  128: "128 px",
  256: "256 px",
  512: "512 px",
};

export function Sheet({ props }: { props: SurfaceProps }) {
  const { object, session, data, report, readOnly, active, objects } = props;
  const images = [object, ...imageSources(props)];
  const selected = sheetSchema.safeParse(data.sheet).data;
  const sheet: Spec = selected ?? {
    kind: "sprite",
    columns: 4,
    size: 256,
    fps: 8,
    cells: [frame(object)],
  };
  const { cells, size, kind } = sheet;
  const [position, pick] = useState(0),
    [playing, play] = useState(false);
  const at = Math.min(position, cells.length - 1);
  const input = cells[at];
  const { busy, run, cancel } = useOperation(props);
  const changed = canonical([
    sheet,
    ...images
      .filter((o) => cells.some((c) => c.source === o.id))
      .map((o) => o.data),
  ]);
  const [result, set] = useState<{ canvas: HTMLCanvasElement; key: string }>();
  const screen = useRef<HTMLCanvasElement>(null);
  const disabled = readOnly || busy;
  const invalid = !!data.sheet && !selected;
  const ready = !invalid && result?.key === changed;
  useEffect(() => {
    set(undefined);
    if (!active || invalid) return;
    const ctl = new AbortController();
    const later = setTimeout(() => {
      void renderSheet(session, objects, sheet, ctl.signal).then(
        ({ canvas }) => {
          if (!ctl.signal.aborted) {
            set({ canvas, key: changed });
            report("");
          }
        },
        (e) => {
          if (!ctl.signal.aborted) report(errorText(e));
        },
      );
    }, 60);
    return () => {
      ctl.abort();
      clearTimeout(later);
    };
  }, [changed, active, invalid, session]);
  useEffect(() => {
    if (!screen.current || !result || !ready) return;
    const c = screen.current,
      ctx = c.getContext("2d")!;
    const { x, y } = geometry(sheet).positions[at];
    c.width = playing ? size : result.canvas.width;
    c.height = playing ? size : result.canvas.height;
    if (playing)
      ctx.drawImage(result.canvas, x, y, size, size, 0, 0, size, size);
    else ctx.drawImage(result.canvas, 0, 0);
  }, [result, playing, ready, at]);
  useEffect(() => {
    if (!playing || !active || !ready) return;
    const start = performance.now();
    let id = 0;
    function next() {
      const desired =
        (position +
          Math.floor(((performance.now() - start) * sheet.fps) / 1000)) %
        cells.length;
      pick(desired);
      id = requestAnimationFrame(next);
    }
    next();
    return () => cancelAnimationFrame(id);
  }, [playing, active, ready, changed]);
  const save = (patch: Partial<Spec>, i = at) => {
    play(false);
    try {
      updateFields(props, { sheet: sheetSchema.parse({ ...sheet, ...patch }) });
      pick(i);
    } catch (e) {
      report(errorText(e));
    }
  };
  const change = (patch: Partial<typeof input>) =>
    save({ cells: cells.map((c, i) => (i === at ? { ...c, ...patch } : c)) });
  const move = (delta: number) => {
    const list = cells.slice();
    list.splice(at + delta, 0, ...list.splice(at, 1));
    save({ cells: list }, at + delta);
  };
  return (
    <div className="ade-image-columns">
      <div className="ade-art-sequence">
        <div className="ade-art-preview">
          {ready ? (
            <canvas
              ref={screen}
              className="ade-raster"
              aria-label="시트 결과"
              data-show={playing ? at : "all"}
            />
          ) : invalid ? (
            <span role="alert">시트 형식을 확인하세요.</span>
          ) : null}
        </div>
        <div className="ade-strip">
          {cells.map((c, i) => {
            const o = images.find((o) => o.id === c.source);
            return (
              <button
                key={i}
                title={c.caption}
                aria-label={"프레임 " + (i + 1)}
                aria-pressed={i === at}
                onClick={() => {
                  play(false);
                  pick(i);
                }}
              >
                {o ? <Thumb session={session} object={o} /> : <X size={16} />}
              </button>
            );
          })}
        </div>
      </div>
      <aside>
        <div className="ade-art-line">
          <Select
            choices={types}
            value={kind}
            name="시트 종류"
            disabled={disabled}
            change={(kind) => save({ kind })}
          />
          {kind === "sprite" ? (
            <button
              aria-label={playing ? "프레임 정지" : "프레임 재생"}
              title={playing ? "정지" : "재생"}
              disabled={!ready || cells.length < 2}
              onClick={() => play(!playing)}
            >
              {playing ? <Pause size={15} /> : <Play size={15} />}
            </button>
          ) : null}
        </div>
        <fieldset disabled={disabled || playing}>
          <SourcePicker
            items={images}
            name="프레임 추가"
            disabled={cells.length >= 24}
            onChange={(id) =>
              save(
                { cells: [...cells, frame(images.find((o) => o.id === id)!)] },
                cells.length,
              )
            }
          />
          <div className="ade-art-line">
            <button
              title="복제"
              aria-label="프레임 복제"
              disabled={cells.length >= 24}
              onClick={() => save({ cells: [...cells, input] }, cells.length)}
            >
              <Plus size={15} />
            </button>
            <button
              title="이전 칸"
              aria-label="이전 칸"
              disabled={!at}
              onClick={() => move(-1)}
            >
              <ArrowLeft size={15} />
            </button>
            <button
              title="다음 칸"
              aria-label="다음 칸"
              disabled={at === cells.length - 1}
              onClick={() => move(1)}
            >
              <ArrowRight size={15} />
            </button>
            <button
              title="좌우 반전"
              aria-label="좌우 반전"
              aria-pressed={input.flip}
              onClick={() => change({ flip: !input.flip })}
            >
              <FlipHorizontal2 size={15} />
            </button>
            <button
              title="프레임 삭제"
              aria-label="프레임 삭제"
              disabled={cells.length <= 1}
              onClick={() =>
                save(
                  { cells: cells.filter((_, i) => at !== i) },
                  Math.max(0, at - 1),
                )
              }
            >
              <X size={15} />
            </button>
          </div>
          {kind === "character" ? (
            <input
              aria-label="시트 설명"
              maxLength={60}
              defaultValue={input.caption}
              key={at + input.caption}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
              onBlur={(e) => change({ caption: e.currentTarget.value })}
            />
          ) : null}
          <Slider
            label="세로 위치"
            min={-0.5}
            max={0.5}
            step={0.01}
            report={report}
            value={input.offset}
            onCommit={(offset) => change({ offset })}
          />
          <Slider
            label="회전"
            min={-180}
            max={180}
            step={1}
            report={report}
            value={input.turn}
            onCommit={(turn) => change({ turn })}
          />
          <div className="ade-art-line">
            <Select
              name="한 칸 크기"
              choices={sizes}
              value={String(size)}
              change={(v) => save({ size: Number(v) })}
            />
            <select
              aria-label="열 수"
              value={sheet.columns}
              onChange={(e) => save({ columns: Number(e.target.value) })}
            >
              {Array.from({ length: 12 }, (_, i) => (
                <option key={i} value={i + 1}>
                  {i + 1}열
                </option>
              ))}
            </select>
          </div>
          {kind === "sprite" ? (
            <Slider
              label="FPS"
              value={sheet.fps}
              min={1}
              max={30}
              step={1}
              onCommit={(fps) => save({ fps })}
              report={report}
            />
          ) : null}
        </fieldset>
        <RunButton
          label="시트 만들기"
          disabled={!ready || disabled}
          running={busy}
          cancel={cancel}
          run={() =>
            void run(async (signal) => {
              if (!ready || !result) return;
              const file = await asBlob(result.canvas);
              const item = await derived(props, file, {
                signal,
                kind: kind + "-sheet",
                title: object.title + " · " + types[kind],
                fields: { conditions: sheet },
                inputs: images.filter((o) =>
                  cells.some((c) => c.source === o.id),
                ),
              });
              revealObject(item.id, true);
            })
          }
        />
      </aside>
    </div>
  );
}
