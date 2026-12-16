import { useState } from "react";
import type { CanvasObject, DocumentSession } from "../../document";
import { ade } from "../model";
import { Slider } from "../widgets";
import Stage from "../modeling/Stage";
import { modelSchema, viewSchema } from "../modeling/schema";
import "../modeling/viewer.css";

export default function CompareModels({
  before,
  after,
  session,
  report,
}: {
  before: CanvasObject;
  after: CanvasObject;
  session: DocumentSession;
  report: (message: string) => void;
}) {
  const [camera, rotate] = useState(
    viewSchema.parse({ camera: { yaw: 12 } }).camera,
  );
  const [frame, seek] = useState(0);
  const [duration, measure] = useState(0);
  const view = { ...viewSchema.parse({}), camera };
  const inputs = [before, after];
  if (inputs.some((o) => ade(o)?.viewer))
    return <small>연결 보기 대신 원본 모델의 시점을 선택하세요.</small>;
  return (
    <>
      <div className="ade-model-pair" aria-label="동일 카메라 모델 비교">
        {inputs.map((o, i) => {
          const parsed = modelSchema.safeParse(ade(o));
          if (!parsed.success)
            return <small key={i}>모델 형식을 확인하세요.</small>;
          return (
            <Stage
              key={i}
              active
              interactive
              session={session}
              model={parsed.data}
              view={view}
              drive={rotate}
              frame={frame}
              label={i ? "변경안 모델" : "기준 모델"}
              ready={(info) => {
                if (info?.animations.length)
                  measure((d) => Math.max(d, info.animations[0].duration));
              }}
            />
          );
        })}
        <small aria-hidden="true">기준</small>
        <small aria-hidden="true">변경안</small>
      </div>
      <Slider
        label="공통 회전"
        value={Math.round(camera.yaw)}
        min={-180}
        max={180}
        step={1}
        onCommit={(yaw) => rotate({ ...camera, yaw })}
        report={report}
      />
      {duration > 0 ? (
        <label>
          같은 시점 · {frame.toFixed(2)}초
          <input
            type="range"
            aria-label="동일 시간"
            min={0}
            max={duration}
            step={0.01}
            value={frame}
            onChange={(e) => seek(e.target.valueAsNumber)}
          />
        </label>
      ) : null}
    </>
  );
}
