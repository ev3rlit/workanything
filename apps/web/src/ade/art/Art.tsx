import { useOperation } from "../useOperation";
import { useMemo, useState } from "react";
import { FileDrop } from "../FileDrop";
import {
  ArrowUpRight,
  Download,
  ImagePlus,
  ImageIcon,
  FilePlus2,
  X,
  ChevronsLeftRight,
} from "lucide-react";
import { revealObject } from "../../objectSearch";
import type { CanvasObject } from "../../document";
import { Workspace } from "../workbench";
import { Guard } from "../widgets";
import type { SurfaceProps } from "../types";
import { ade, commit, configure, download, errorText, link } from "../model";
import { referenceIndex, versions } from "../versions";
import { reference } from "../assets";
import {
  asBlob,
  imageUrl,
  readPixels,
  drawPixels,
  surface,
  difference,
  type Pixels,
} from "./pixels";
import { useImage, Thumb, Raster, SourcePicker } from "./Images";
import { useArtChannel } from "./channel";
import { channels } from "../channels/session";
import { statusLabel } from "../channels/local";
import {
  imageSources,
  prepare,
  importImage,
  recordSources,
  derived,
} from "./store";
import { Paint } from "./PaintView";
import { Sheet } from "./Sheet";
import { Generate } from "./Generate";
import { previous, recipes, type Recall } from "./imageJob";
import { Library } from "./library";
import { GuideEditor } from "./Guide";
import "./studio.css";

const modes = {
  view: "이미지",
  draw: "드로잉",
  sheet: "시트",
  board: "참조 보드",
  style: "스타일",
  library: "프로젝트 기준",
  generate: "생성 · 변형",
  compare: "비교",
  history: "이력",
};
const fileTypes =
  "image/png,image/jpeg,image/webp,image/avif,image/gif,image/bmp";
function Start({ props, go }: { props: SurfaceProps; go: () => void }) {
  const { session, readOnly, projectId, object, active } = props;
  const { busy, run, cancel } = useOperation(props);
  const [size, resize] = useState(512);
  const from = imageSources(props);
  const add = (files: File[]) => {
    if (files.length !== 1) {
      props.report("한 번에 이미지 한 장을 선택하세요.");
      return;
    }
    void run((signal) => importImage(props, files[0], signal));
  };
  async function blank(source?: CanvasObject) {
    await run(async (signal) => {
      const { check } = prepare(props, source ? [source] : []);
      const file = await asBlob(
        source
          ? drawPixels((await readPixels(session, source, signal)).pixels)
          : surface(size, size).canvas,
      );
      signal.throwIfAborted();
      check();
      const asset = await reference(
        session,
        object.id,
        projectId,
        file,
        "image.png",
        true,
      );
      const seed = source
        ? { sourceId: source.id, sourceVersions: await versions([source]) }
        : {};
      signal.throwIfAborted();
      check();
      commit(session, source ? [link(source, object, "derived")] : [], () =>
        configure(session, object.id, {
          kind: source ? "copy" : "blank",
          asset,
          ...seed,
        }),
      );
      go();
    });
  }
  return (
    <FileDrop
      inputLabel="이미지 파일"
      label="이미지 열기"
      icon={<ImagePlus size={30} strokeWidth={1.5} />}
      disabled={readOnly}
      busy={busy}
      cancel={cancel}
      accept={fileTypes}
      load={add}
    >
      <div className="ade-row">
        <select
          aria-label="캔버스 크기"
          value={size}
          disabled={readOnly}
          onChange={(e) => resize(Number(e.target.value))}
        >
          {[32, 64, 256, 512, 1024, 2048].map((n) => (
            <option key={n} value={n}>
              {n} × {n}
            </option>
          ))}
        </select>
        <button disabled={readOnly} onClick={() => void blank()}>
          <FilePlus2 size={14} />새 그림
        </button>
      </div>
      {from.length ? (
        <div className="ade-art-picks">
          {from.slice(0, 6).map((o) => (
            <button
              key={o.id}
              title={o.title}
              aria-label={o.title + " 복사"}
              disabled={readOnly}
              onClick={() => void blank(o)}
            >
              <Thumb session={session} object={o} active={active} />
            </button>
          ))}
        </div>
      ) : null}
      {from.length > 6 ? (
        <SourcePicker
          name="이미지 복사"
          items={from}
          disabled={readOnly}
          onChange={(id) => void blank(from.find((o) => o.id === id))}
        />
      ) : null}
    </FileDrop>
  );
}

export function selectedReferences(props: SurfaceProps) {
  const ids = props.data.references;
  return Array.isArray(ids)
    ? ids.filter((id): id is string => typeof id === "string").slice(0, 24)
    : [];
}
function Board({ props }: { props: SurfaceProps }) {
  const ids = selectedReferences(props);
  const eligible = imageSources(props);
  const available = eligible.filter((o) => !ids.includes(o.id));
  const write = (value: string[]) => {
    try {
      recordSources(props, value);
      props.report("");
    } catch (e) {
      props.report(errorText(e));
    }
  };
  return (
    <div className="ade-body">
      <SourcePicker
        name="참조 추가"
        items={available}
        disabled={props.readOnly || ids.length >= 24}
        onChange={(id) => write([...ids, id])}
      />
      <div className="ade-art-board">
        {ids.map((id) => {
          const o = eligible.find((v) => v.id === id);
          return (
            <div key={id}>
              {o ? (
                <button title={o.title} onClick={() => revealObject(id, true)}>
                  <Thumb session={props.session} object={o} />
                </button>
              ) : (
                <small>원본 접근 불가</small>
              )}
              <button
                disabled={props.readOnly}
                title="참조 해제"
                aria-label={(o?.title ?? "참조") + " 해제"}
                onClick={() => write(ids.filter((v) => v !== id))}
              >
                <X size={14} />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Compare({ props, pixels }: { props: SurfaceProps; pixels: Pixels }) {
  const sources = imageSources(props);
  const [id, change] = useState(
    String(props.data.sourceId ?? sources[0]?.id ?? ""),
  );
  const [split, set] = useState(50);
  const item = sources.find((o) => o.id === id);
  const other = useImage(props.session, item, props.active);
  return (
    <div className="ade-body">
      <SourcePicker
        name="비교 기준"
        items={sources}
        value={item?.id}
        onChange={change}
      />
      {other.error ? (
        <small role="alert">{other.error}</small>
      ) : other.pixels ? (
        <Pair {...{ pixels, split, set }} other={other.pixels} />
      ) : null}
    </div>
  );
}
function Pair({
  pixels,
  other,
  split,
  set,
}: {
  pixels: Pixels;
  other: Pixels;
  split: number;
  set: (v: number) => void;
}) {
  const same = other.width === pixels.width && other.height === pixels.height;
  const result = useMemo(
    () => (same ? difference(pixels, other) : null),
    [pixels, other, same],
  );
  return (
    <>
      <div className="ade-art-compare">
        <div
          className="ade-art-split"
          style={{
            aspectRatio: String(pixels.width / pixels.height),
            ...{ "--ratio": pixels.width / pixels.height },
          }}
        >
          <Raster pixels={pixels} label="결과" />
          <div style={{ clipPath: "inset(0 " + (100 - split) + "% 0 0)" }}>
            <Raster pixels={other} label="기준" />
          </div>
          <i style={{ left: split + "%" }}>
            <ChevronsLeftRight size={16} />
          </i>
          <input
            aria-label="비교 위치"
            type="range"
            min="0"
            max="100"
            value={split}
            onChange={(e) => set(e.currentTarget.valueAsNumber)}
          />
        </div>
      </div>
      {result ? (
        <output aria-label="이미지 차이" data-count={result.changed}>
          변경 {result.changed.toLocaleString()} px ·{" "}
          {(result.ratio * 100).toFixed(2)}% · RMSE {result.rmse.toFixed(2)}
        </output>
      ) : (
        <small>해상도가 달라 픽셀 비교가 불가능합니다.</small>
      )}
    </>
  );
}

function Log({
  props,
  recall,
}: {
  props: SurfaceProps;
  recall: (item: Recall) => void;
}) {
  const index = referenceIndex(props.objects);
  const list: CanvasObject[] = [];
  const visited = new Set<string>();
  let at: CanvasObject | undefined = props.object;
  while (at && !visited.has(at.id) && list.length < 100) {
    visited.add(at.id);
    list.unshift(at);
    at = index.get(String(ade(at)?.sourceId));
  }
  const next = [...index.values()].filter(
    (o) => ade(o)?.sourceId === props.object.id && ade(o)?.tool === "art",
  );
  return (
    <div className="ade-body ade-art-history">
      {[...list, ...next].map((o) => {
        const data = ade(o);
        const saved = previous(o);
        const controls = saved?.options;
        return (
          <section key={o.id}>
            {o === props.object ? (
              <strong>{o.title}</strong>
            ) : (
              <button onClick={() => revealObject(o.id, true)}>
                {o.title}
                <ArrowUpRight size={13} />
              </button>
            )}
            {typeof data?.prompt === "string" && data.prompt ? (
              <p>{data.prompt}</p>
            ) : null}
            {saved && controls ? (
              <details>
                <summary>생성 조건</summary>
                <dl className="ade-image-conditions">
                  <dt>워크플로</dt>
                  <dd>
                    {recipes[controls.recipe]} · ComfyUI {saved.version}
                  </dd>
                  {saved.model ? (
                    <>
                      <dt>모델</dt>
                      <dd>{saved.model}</dd>
                      <dt>시드</dt>
                      <dd>{controls.seed}</dd>
                      <dt>단계</dt>
                      <dd>{controls.steps}</dd>
                      {controls.negative ? (
                        <>
                          <dt>제외</dt>
                          <dd>{controls.negative}</dd>
                        </>
                      ) : null}
                    </>
                  ) : null}
                  {controls.recipe !== "generate" &&
                  controls.recipe !== "invert" ? (
                    <>
                      <dt>강도</dt>
                      <dd>{Math.round(100 * controls.amount)}%</dd>
                    </>
                  ) : null}
                  <dt>출력</dt>
                  <dd>
                    {controls.side} × {controls.side}
                  </dd>
                  <dt>노드</dt>
                  <dd>{saved.workflow.join(" → ")}</dd>
                </dl>
                <button onClick={() => recall(saved)}>조건 불러오기</button>
              </details>
            ) : data?.conditions ? (
              <details>
                <summary>생성 조건</summary>
                <pre>{JSON.stringify(data.conditions, null, 2)}</pre>
              </details>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}

export default function Art(props: SurfaceProps) {
  const {
    object,
    active,
    editing,
    compact,
    report,
    session,
    data,
    focusButton,
  } = props;
  const [mode, choose] = useState<keyof typeof modes>(
    data.kind === "style-guide" ? "style" : "view",
  );
  const [recall, restore] = useState<Recall>();
  const url = imageUrl(object);
  const graph = channels(session);
  const linked = graph
    .list()
    .some((l) => l.source === object.id || l.target === object.id);
  const limit = !linked && !editing ? (compact ? 264 : 960) : undefined;
  const result = useImage(
    session,
    object,
    active &&
      (linked ||
        !editing ||
        !["draw", "sheet", "board", "library", "history"].includes(mode)),
    false,
    limit,
  );
  const { output, angle, status, outside, check } = useArtChannel(
    props,
    limit ? undefined : result.pixels,
  );
  const from = referenceIndex(props.objects).get(String(data.sourceId));
  const pixels = limit || (editing && mode !== "view") ? result.pixels : output;
  const { error } = result;
  const start = !url ? <Start props={props} go={() => choose("draw")} /> : null;
  const preview = pixels ? (
    <Raster
      pixels={pixels}
      label={object.title}
      max={compact ? 264 : editing ? 4096 : 960}
    />
  ) : error ? (
    <small role="alert">{error}</small>
  ) : (
    <ImageIcon strokeWidth={1.4} />
  );
  if (!editing) return <div className="ade-art-preview">{preview}</div>;
  return (
    <section className="ade-art">
      <Workspace
        name="이미지 작업"
        choices={modes}
        mode={mode}
        onChange={(next) => {
          if (next !== "generate") restore(undefined);
          choose(next);
        }}
      >
        {mode === "view" && status && status !== "unlinked" ? (
          outside ? (
            <small role="alert">색조 −180 ~ 180°</small>
          ) : angle !== undefined && pixels ? (
            <Guard
              disabled={props.readOnly}
              title="색조 적용본 만들기"
              report={report}
              run={async () => {
                const wire = graph
                  .list()
                  .find((l) => l.target === object.id && l.input === "hue");
                const source = referenceIndex(props.objects).get(
                  wire?.source ?? "",
                );
                if (!source) throw Error("색조 입력이 끊겼습니다.");
                const result = await derived(
                  props,
                  await asBlob(drawPixels(pixels)),
                  {
                    title: object.title + " · 색조 " + angle + "°",
                    kind: "tint",
                    inputs: [source],
                    fields: { conditions: { hue: angle } },
                    validate: check,
                  },
                );
                revealObject(result.id, true);
              }}
            >
              {angle.toFixed(1)}° 적용
            </Guard>
          ) : (
            <small>{statusLabel[status]}</small>
          )
        ) : null}
        {pixels && mode === "view" ? (
          <small>
            {pixels.width} × {pixels.height}
          </small>
        ) : null}
        {from ? (
          <button
            title={from.title}
            aria-label="원본으로"
            onClick={() => revealObject(from.id, true)}
          >
            <ArrowUpRight size={16} />
          </button>
        ) : null}
        {pixels && mode === "view" ? (
          <Guard
            report={report}
            title="PNG 저장"
            run={async () =>
              download(object.title + ".png", await asBlob(drawPixels(pixels)))
            }
          >
            <Download size={15} />
          </Guard>
        ) : null}
        {focusButton}
      </Workspace>
      {mode === "generate" ? (
        <Generate props={props} pixels={result.pixels} recall={recall} />
      ) : mode === "library" ? (
        <Library props={props} />
      ) : mode === "board" ? (
        <Board props={props} />
      ) : mode === "history" ? (
        <Log
          props={props}
          recall={(item) => {
            restore(item);
            choose("generate");
          }}
        />
      ) : (
        (start ??
        (mode === "draw" ? (
          <Paint props={props} />
        ) : mode === "sheet" ? (
          <Sheet props={props} />
        ) : mode === "style" && pixels ? (
          <GuideEditor props={props} pixels={pixels} />
        ) : mode === "compare" && pixels ? (
          <Compare props={props} pixels={pixels} />
        ) : (
          <div className="ade-art-preview">{preview}</div>
        )))
      )}
    </section>
  );
}
