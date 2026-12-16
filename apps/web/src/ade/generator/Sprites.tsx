import { useEffect, useRef, useState } from "react";
import { Download, Pause, Play } from "lucide-react";
import { type ToolSpec } from "@workanything/ade-sdk/tool";
import type { CanvasObject } from "../../document";
import { download, errorText } from "../model";
import { asBlob, readPixels, surface } from "../art/pixels";
import type { SurfaceProps } from "../types";
import { Guard } from "../widgets";
import { setting } from "./spec";

export function Sprites({
  props,
  item,
  spec,
}: {
  props: SurfaceProps;
  item: CanvasObject;
  spec: ToolSpec;
}) {
  const { active, editing, session, report } = props;
  const [playing, play] = useState(false),
    [index, seek] = useState(0);
  const [sheet, set] = useState<HTMLCanvasElement>();
  const cols = setting(spec, "columns"),
    rows = setting(spec, "rows"),
    fps = setting(spec, "fps");
  const count = rows * cols,
    frame = Math.min(index, count - 1);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const task = new AbortController();
    set(undefined);
    play(false);
    seek(0);
    if (!active) return;
    void readPixels(session, item, task.signal)
      .then(({ pixels }) => {
        if (task.signal.aborted) return;
        const ctx = surface(pixels.width, pixels.height);
        const data = ctx.createImageData(pixels.width, pixels.height);
        data.data.set(pixels.data);
        ctx.putImageData(data, 0, 0);
        set(ctx.canvas);
      })
      .catch((e) => {
        if (!task.signal.aborted) report(errorText(e));
      });
    return () => task.abort();
  }, [session, item.id, JSON.stringify(item.data), active]);
  useEffect(() => {
    if (!editing || !active) play(false);
  }, [editing, active]);
  useEffect(() => {
    if (!playing || !sheet || !editing || !active) return;
    let id = 0;
    const start = performance.now(),
      initial = index;
    const tick = (time: number) => {
      seek(
        (initial + Math.floor((Math.max(0, time - start) * fps) / 1000)) %
          count,
      );
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [playing, sheet, editing, active, fps, count]);
  useEffect(() => {
    const el = canvas.current;
    if (!el || !sheet) return;
    const col = frame % cols,
      row = Math.floor(frame / cols);
    const x = Math.floor((sheet.width * col) / cols),
      y = Math.floor((sheet.height * row) / rows);
    const w = Math.floor((sheet.width * (col + 1)) / cols) - x,
      h = Math.floor((sheet.height * (row + 1)) / rows) - y;
    el.width = w;
    el.height = h;
    if (w && h) el.getContext("2d")?.drawImage(sheet, x, y, w, h, 0, 0, w, h);
  }, [sheet, cols, rows, frame]);
  if (!sheet) return <progress aria-label="시트 불러오기" />;
  if (sheet.width < cols || sheet.height < rows)
    return <p role="alert">원본보다 칸이 많습니다.</p>;
  return (
    <div className="ade-generated-sprites">
      <canvas aria-label="프레임" ref={canvas} data-frame={frame} />
      {editing ? (
        <div className="ade-row">
          <button
            aria-label={playing ? "정지" : "재생"}
            onClick={() => play(!playing)}
          >
            {playing ? <Pause size={15} /> : <Play size={15} />}
          </button>
          <input
            type="range"
            min={0}
            max={count - 1}
            aria-label="프레임 이동"
            value={frame}
            onChange={(e) => {
              play(false);
              seek(e.target.valueAsNumber);
            }}
          />
          <output>
            {frame + 1} / {count}
          </output>
          <Guard
            run={async () => {
              if (canvas.current)
                download(
                  "frame-" + (frame + 1) + ".png",
                  await asBlob(canvas.current),
                );
            }}
            report={report}
          >
            <Download size={15} />
            PNG
          </Guard>
        </div>
      ) : null}
    </div>
  );
}
