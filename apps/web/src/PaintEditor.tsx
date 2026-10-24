import { useEffect, useState } from "react";
import type { CanvasObject, DocumentSession } from "./document";
import { ordered, type Paint } from "./design";
import { createMesh, meshPoints } from "./paint";
import { EffectSnapshotButton } from "./ShaderPanel";
function Value({
  label,
  value,
  onCommit,
  type = "text",
  min,
  max,
}: {
  label: string;
  value: unknown;
  onCommit: (value: string) => void;
  type?: string;
  min?: number;
  max?: number;
}) {
  const [draft, setDraft] = useState(String(value ?? ""));
  useEffect(() => setDraft(String(value ?? "")), [value]);
  return (
    <label className="field-label">
      {label}
      <input
        aria-label={label}
        value={draft}
        type={type}
        min={min}
        max={max}
        step={type === "number" ? "any" : undefined}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          if (draft !== String(value ?? "")) onCommit(draft);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") {
            setDraft(String(value ?? ""));
            event.currentTarget.blur();
          }
        }}
      />
    </label>
  );
}
export function newPaint(type: Paint["type"], order: number): Paint {
  const id = crypto.randomUUID();
  return {
    id,
    order,
    type,
    color: "#2559d6",
    opacity: 1,
    angle: type === "angular" ? 0 : 90,
    cx: 50,
    cy: 50,
    length: 100,
    rx: 50,
    ry: 50,
    rotation: 0,
    ...(type === "mesh"
      ? { mesh: createMesh() }
      : type === "solid" || type === "shader"
        ? {}
        : {
            stops: {
              start: {
                id: "start",
                order: 0,
                offset: 0,
                color: "#2559d6",
                opacity: 1,
              },
              end: {
                id: "end",
                order: 1,
                offset: 1,
                color: "#a3c3ff",
                opacity: 1,
              },
            },
          }),
  };
}
function PaintControls({
  paint,
  write,
  objects,
}: {
  paint: Paint;
  write: (path: string, value: unknown) => void;
  objects: CanvasObject[];
}) {
  const [pointId, setPoint] = useState(""),
    [rows, setRows] = useState(3),
    [columns, setColumns] = useState(3);
  const base = `fills.${paint.id}`,
    set = (key: string, value: unknown) => write(`${base}.${key}`, value),
    numeric = (
      key: string,
      label: string,
      value: number,
      min?: number,
      max?: number,
    ) => (
      <Value
        label={label}
        value={value}
        type="number"
        min={min}
        max={max}
        onCommit={(value) => {
          const n = Number(value);
          if (Number.isFinite(n))
            set(key, Math.max(min ?? -1e6, Math.min(max ?? 1e6, n)));
        }}
      />
    );
  let meshError = "";
  try {
    if (paint.mesh) meshPoints(paint.mesh);
  } catch (error) {
    meshError = String(error);
  }
  const points = Object.values(paint.mesh?.points ?? {}).sort(
      (a, b) => a.row - b.row || a.column - b.column,
    ),
    point = points.find((item) => item.id === pointId) ?? points[0];
  return (
    <div className="paint-entry">
      <div className="design-inline">
        <strong>{paint.type}</strong>
        <button aria-label="채우기 삭제" onClick={() => write(base, undefined)}>
          삭제
        </button>
      </div>
      <label className="field-label">
        종류
        <select
          aria-label={`채우기 ${paint.id} 종류`}
          value={paint.type}
          onChange={(event) =>
            write(base, {
              ...newPaint(event.target.value as Paint["type"], paint.order),
              id: paint.id,
            })
          }
        >
          {[
            ["solid", "단색"],
            ["linear", "선형"],
            ["radial", "방사형"],
            ["angular", "각도형"],
            ["mesh", "메시"],
            ["shader", "Shader"],
          ].map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {paint.type === "solid" ? (
        <Value
          label="채우기 색"
          value={paint.color ?? "#2559d6"}
          onCommit={(value) => set("color", value)}
        />
      ) : paint.type === "shader" ? (
        <label className="field-label">
          Shader 원본
          <select
            aria-label="채우기 Shader 원본"
            value={paint.shaderId ?? ""}
            onChange={(event) => set("shaderId", event.target.value)}
          >
            <option value="">원본 선택</option>
            {objects
              .filter((item) => item.kind === "shader")
              .map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
          </select>
        </label>
      ) : paint.type === "mesh" ? (
        <>
          <p className="fine-print">
            격자 점을 선택해 위치와 색을 편집하세요. 셀 안에서 실제 위치·색을
            쌍선형 보간합니다. 접힌 셀은 오류로 표시하고 원문을 보존합니다.
          </p>
          <div
            className="mesh-point-grid"
            style={{
              gridTemplateColumns: `repeat(${paint.mesh?.columns ?? 3},minmax(0,1fr))`,
            }}
          >
            {points.map((item) => (
              <button
                key={item.id}
                aria-label={`메시 점 ${item.row + 1}-${item.column + 1}`}
                aria-pressed={point?.id === item.id}
                style={{ background: item.color }}
                onClick={() => setPoint(item.id)}
              >
                <i style={{ background: item.color }} />
                {item.row + 1},{item.column + 1}
              </button>
            ))}
          </div>
          {point ? (
            <>
              <div className="design-form-grid">
                {numeric(
                  `mesh.points.${point.id}.x`,
                  "메시 점 X %",
                  point.x,
                  -50,
                  150,
                )}
                {numeric(
                  `mesh.points.${point.id}.y`,
                  "메시 점 Y %",
                  point.y,
                  -50,
                  150,
                )}
              </div>
              <Value
                label="메시 점 색"
                value={point.color}
                onCommit={(value) =>
                  set(`mesh.points.${point.id}.color`, value)
                }
              />
              {numeric(
                `mesh.points.${point.id}.opacity`,
                "메시 점 불투명도",
                point.opacity ?? 1,
                0,
                1,
              )}
            </>
          ) : null}
          <div className="design-form-grid">
            <label className="field-label">
              격자 행
              <input
                aria-label="메시 행"
                type="number"
                min="2"
                max="8"
                value={rows}
                onChange={(event) => setRows(Number(event.target.value))}
              />
            </label>
            <label className="field-label">
              격자 열
              <input
                aria-label="메시 열"
                type="number"
                min="2"
                max="8"
                value={columns}
                onChange={(event) => setColumns(Number(event.target.value))}
              />
            </label>
          </div>
          <button
            className="secondary"
            disabled={
              !Number.isInteger(rows) ||
              !Number.isInteger(columns) ||
              rows < 2 ||
              rows > 8 ||
              columns < 2 ||
              columns > 8
            }
            onClick={() => set("mesh", createMesh(rows, columns))}
          >
            격자 재생성 · 기존 점 교체
          </button>
          {meshError ? <p role="alert">{meshError}</p> : null}
        </>
      ) : (
        <>
          <div className="design-form-grid">
            {numeric("cx", "중심 X %", paint.cx ?? 50, -100, 200)}
            {numeric("cy", "중심 Y %", paint.cy ?? 50, -100, 200)}
          </div>
          {paint.type === "linear" ? (
            <>
              {numeric("angle", "그라디언트 각도", paint.angle ?? 90)}
              {numeric("length", "선형 길이 %", paint.length ?? 100, 0.1, 1000)}
            </>
          ) : (
            <>
              <div className="design-form-grid">
                {numeric("rx", "반경 X %", paint.rx ?? 50, 0.1, 1000)}
                {numeric("ry", "반경 Y %", paint.ry ?? 50, 0.1, 1000)}
              </div>
              {paint.type === "radial"
                ? numeric("rotation", "타원 회전", paint.rotation ?? 0)
                : numeric("angle", "각도형 시작 각도", paint.angle ?? 0)}
            </>
          )}
          {ordered(paint.stops).map((stop) => (
            <div className="gradient-stop" key={stop.id}>
              <Value
                label={`그라디언트 ${stop.id} 색`}
                value={stop.color}
                onCommit={(value) => set(`stops.${stop.id}.color`, value)}
              />
              {numeric(
                `stops.${stop.id}.offset`,
                `그라디언트 ${stop.id} 위치`,
                stop.offset,
                0,
                1,
              )}
              {numeric(
                `stops.${stop.id}.opacity`,
                `그라디언트 ${stop.id} 불투명도`,
                stop.opacity ?? 1,
                0,
                1,
              )}
              <button
                aria-label="색상점 삭제"
                onClick={() => set(`stops.${stop.id}`, undefined)}
              >
                삭제
              </button>
            </div>
          ))}
          <button
            className="secondary"
            onClick={() => {
              const id = crypto.randomUUID();
              set(`stops.${id}`, {
                id,
                order: ordered(paint.stops).length,
                offset: 0.5,
                color: "#ffffff",
                opacity: 1,
              });
            }}
          >
            색상점 추가
          </button>
        </>
      )}
      <div className="design-form-grid">
        {numeric("opacity", "채우기 불투명도", paint.opacity ?? 1, 0, 1)}
        <label className="field-label">
          채우기 혼합
          <select
            value={paint.blend ?? "normal"}
            onChange={(event) => set("blend", event.target.value)}
          >
            {[
              "normal",
              "multiply",
              "screen",
              "overlay",
              "darken",
              "lighten",
              "difference",
            ].map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
      </div>
    </div>
  );
}
export default function PaintEditor({
  paints,
  write,
  objects,
  object,
  session,
  projectId,
}: {
  paints: Paint[];
  write: (path: string, value: unknown) => void;
  objects: CanvasObject[];
  object: CanvasObject;
  session: DocumentSession;
  projectId: string;
}) {
  const [shaderId, setShader] = useState("");
  const effects = ordered(
    (
      object.data.design as {
        shaderEffects?: Record<string, import("./design").ShaderEffect>;
      }
    )?.shaderEffects,
  );
  return (
    <>
      <details className="design-details">
        <summary>채우기 · 그라디언트</summary>
        {paints.map((paint) => (
          <PaintControls
            key={paint.id}
            paint={paint}
            write={write}
            objects={objects}
          />
        ))}
        <div className="button-row">
          {[
            ["solid", "단색"],
            ["linear", "선형"],
            ["radial", "방사형"],
            ["angular", "각도형"],
            ["mesh", "메시"],
            ["shader", "Shader 채우기"],
          ].map(([type, title]) => (
            <button
              key={type}
              className="secondary"
              onClick={() => {
                const paint = newPaint(type as Paint["type"], paints.length);
                write(`fills.${paint.id}`, paint);
              }}
            >
              {title}
            </button>
          ))}
        </div>
      </details>
      <details className="design-details">
        <summary>Shader 콘텐츠 효과</summary>
        <p className="fine-print">
          오브젝트의 실제 텍스트·채우기·자식을 텍스처로 전달합니다. 한
          오브젝트에 최대 4개 순서대로 적용합니다. 효과 캡처는 오브젝트 경계
          안의 현재 프레임입니다.
        </p>
        {effects.map((effect) => (
          <div className="design-inline" key={effect.id}>
            <span>
              {objects.find((item) => item.id === effect.shaderId)?.title ??
                "원본 없음"}
            </span>
            <label>
              <input
                type="checkbox"
                aria-label="Shader 효과 활성"
                checked={effect.enabled !== false}
                onChange={(event) =>
                  write(
                    `shaderEffects.${effect.id}.enabled`,
                    event.target.checked,
                  )
                }
              />
              활성
            </label>
            <button
              onClick={() => write(`shaderEffects.${effect.id}`, undefined)}
            >
              삭제
            </button>
          </div>
        ))}
        <label className="field-label">
          효과 Shader 원본
          <select
            aria-label="효과 Shader 원본"
            value={shaderId}
            onChange={(event) => setShader(event.target.value)}
          >
            <option value="">원본 선택</option>
            {objects
              .filter((item) => item.kind === "shader")
              .map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
          </select>
        </label>
        <button
          className="secondary"
          disabled={!shaderId || effects.length >= 4}
          onClick={() => {
            const id = crypto.randomUUID();
            write(`shaderEffects.${id}`, {
              id,
              order: effects.length,
              shaderId,
              enabled: true,
            });
          }}
        >
          콘텐츠 효과 추가
        </button>
        <EffectSnapshotButton
          object={object}
          session={session}
          projectId={projectId}
        />
      </details>
    </>
  );
}
