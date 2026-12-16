import { useOperation } from "../useOperation";
import { useState } from "react";
import { ImageIcon, Plus, Square, X } from "lucide-react";
import { revealObject } from "../../objectSearch";
import { ade } from "../model";
import type { SurfaceProps } from "../types";
import { RunButton } from "../workbench";
import { Pair } from "../devices/Pair";
import { Frame } from "../devices/Results";
import { useDevices } from "../devices/client";
import { Swatches } from "./Guide";
import { Raster, Thumb } from "./Images";
import { imageSources } from "./store";
import { guideSchema, guidePrompt } from "./style";
import { guides } from "./library";
import {
  recipes,
  useImageJob,
  working,
  type Options,
  type Recall,
} from "./imageJob";
import type { Pixels } from "./pixels";

const progress = {
  preparing: "조건 확인 중",
  queued: "대기 중",
  running: "생성 중",
  receiving: "결과 받는 중",
  cancelled: "중단됨",
  idle: "",
  done: "",
  failed: "",
};
const defaults: Options = {
  recipe: "tint",
  amount: 0.5,
  side: 512,
  prompt: "",
  negative: "",
  seed: 42,
  steps: 16,
  color: "#8ec7d8",
};
const parseSize = (val: number) => (Number.isFinite(val) ? val : "");
export function Generate({
  props,
  pixels,
  recall,
}: {
  props: SurfaceProps;
  pixels?: Pixels;
  recall?: Recall;
}) {
  const machines = useDevices(props.session).filter((d) => d.info.images);
  const [requested, select] = useState("");
  const [options, set] = useState<Options>(
    () =>
      recall?.options ?? { ...defaults, recipe: pixels ? "tint" : "generate" },
  );
  const [ref, choose] = useState(recall?.ref ?? "");
  const { state, job } = useImageJob(props);
  const { busy, run, cancel } = useOperation(props);
  const selected =
    machines.find((d) => d.info.device === requested) ??
    machines.find(
      (d) => recall?.model && d.info.images?.model === recall.model,
    ) ??
    machines[0];
  const machine = selected?.info.images;
  const { ready } = state;
  const loading = working(state);
  const onChange = (next: Partial<Options>) => set({ ...options, ...next });
  const validRecipes = (Object.keys(recipes) as Options["recipe"][]).filter(
    (k) =>
      k === "generate" || k === "variation" ? !!machine?.model : !!pixels,
  );
  const recipe = validRecipes.includes(options.recipe)
    ? options.recipe
    : recall && !requested
      ? undefined
      : validRecipes[0];
  const variant = recipe === "variation",
    text = recipe === "generate" || variant,
    mix = recipe === "blend",
    tint = recipe === "tint";
  const references = mix
    ? imageSources(props)
    : text || tint
      ? guides(props.objects)
      : [];
  const reference = references.find((o) => o.id === ref);
  const guide = guideSchema.safeParse(ade(reference)?.guide).data;
  const palette = guide?.colors ?? [
    "#8ec7d8",
    "#f2c978",
    "#d7bbf0",
    "#83bc98",
    "#fdacc2",
    "#7f8be3",
  ];
  const color = palette.includes(options.color) ? options.color : palette[0];
  const side = machine
    ? Math.min(Math.floor(machine.maxSide / 8) * 8, options.side)
    : options.side;
  const missing = !!ref && !reference;
  const start = () => {
    if (!selected || !machine || !recipe || missing) return;
    void job.run(
      props,
      selected,
      {
        ...options,
        recipe,
        color,
        side,
        amount: variant
          ? Math.max(0.05, Math.min(0.85, options.amount))
          : options.amount,
      },
      reference,
    );
  };
  const save = () =>
    void run(async (signal) => {
      if (!ready) return;
      const saved = await ready.save(signal);
      revealObject(saved.id, true);
    });
  if (ready)
    return (
      <div className="ade-image-columns">
        <div className="ade-art-preview">
          <Frame file={ready.product.file} label="생성 결과" />
        </div>
        <aside>
          <strong>{recipes[ready.recipe]}</strong>
          <small>ComfyUI {ready.product.version}</small>
          {ready.prompt ? (
            <p className="ade-guide-copy">{ready.prompt}</p>
          ) : null}
          <details>
            <summary>워크플로</summary>
            {ready.product.workflow.map((name, i) => (
              <div key={i}>{name}</div>
            ))}
          </details>
          <div className="ade-row">
            <RunButton
              label="결과 저장"
              run={save}
              running={busy}
              cancel={cancel}
              disabled={props.readOnly}
            />
            <button
              title="결과 닫기"
              aria-label="결과 닫기"
              disabled={busy}
              onClick={job.clear}
            >
              <X size={15} />
            </button>
          </div>
        </aside>
      </div>
    );
  const preview =
    variant && reference ? (
      <Thumb session={props.session} object={reference} active={props.active} />
    ) : pixels && !text ? (
      <Raster pixels={pixels} label="전송할 원본" max={800} />
    ) : (
      <ImageIcon size={30} strokeWidth={1.4} />
    );
  if (!machine && !loading)
    return (
      <div className="ade-device-empty">
        <strong>ComfyUI</strong>
        <Pair props={props} />
      </div>
    );
  return (
    <div className="ade-image-columns">
      <div className="ade-art-preview ade-generate-stage">
        {preview}
        {loading ? (
          <div className="ade-generation-progress" role="status">
            <progress aria-label={progress[state.status]} />
            {progress[state.status]}
            <button
              type="button"
              title="생성 중단"
              aria-label="생성 중단"
              onClick={job.cancel}
            >
              <Square size={15} />
            </button>
          </div>
        ) : null}
      </div>
      <aside>
        <fieldset disabled={props.readOnly || loading}>
          <select
            aria-label="이미지 처리 기기"
            value={selected?.info.device ?? ""}
            onChange={(e) => select(e.target.value)}
          >
            {machines.map((d) => (
              <option key={d.info.device} value={d.info.device}>
                {d.info.name} · {d.info.images?.model ?? "ComfyUI"}
              </option>
            ))}
          </select>
          {validRecipes.length ? (
            <select
              aria-label="워크플로 선택"
              value={recipe ?? ""}
              onChange={(e) => {
                onChange({ recipe: e.target.value as Options["recipe"] });
                choose("");
              }}
            >
              {!recipe ? (
                <option value="" disabled>
                  저장된 방식 사용 불가
                </option>
              ) : null}
              {validRecipes.map((r) => (
                <option key={r} value={r}>
                  {recipes[r]}
                </option>
              ))}
            </select>
          ) : (
            <small>허용된 모델 또는 원본 이미지가 필요합니다.</small>
          )}
          {text ? (
            <textarea
              aria-label="프롬프트"
              rows={3}
              maxLength={1800}
              placeholder="프롬프트"
              value={options.prompt}
              onChange={(e) => onChange({ prompt: e.target.value })}
            />
          ) : null}
          {missing ? <small role="alert">기준을 다시 선택하세요.</small> : null}
          {variant || mix || references.length || missing ? (
            <select
              aria-label={mix ? "혼합 이미지" : "스타일 기준"}
              value={missing ? "missing" : (reference?.id ?? "")}
              onChange={(e) => choose(e.target.value)}
            >
              {missing ? (
                <option value="missing" disabled>
                  원본 없음
                </option>
              ) : null}
              <option value="">
                {mix
                  ? "혼합 이미지"
                  : variant
                    ? "얼굴을 유지할 기준"
                    : missing
                      ? "기준 해제"
                      : "기준 사용 안 함"}
              </option>
              {references.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.title}
                </option>
              ))}
            </select>
          ) : null}
          {tint ? (
            <Swatches
              colors={palette}
              current={color}
              choose={(color) => onChange({ color })}
            />
          ) : null}
          {text && guide ? (
            <details>
              <summary>전송할 기준</summary>
              <p className="ade-guide-copy">{guidePrompt(guide)}</p>
            </details>
          ) : null}
          {variant ? (
            <label>
              얼굴 외 변형{" "}
              {Math.round(Math.max(0.05, Math.min(0.85, options.amount)) * 100)}
              %
              <input
                type="range"
                aria-label="얼굴 외 변형"
                min={0.05}
                max={0.85}
                step={0.05}
                value={Math.max(0.05, Math.min(0.85, options.amount))}
                onChange={(e) => onChange({ amount: e.target.valueAsNumber })}
              />
            </label>
          ) : null}
          {mix || tint || recipe === "quantize" || recipe === "blur" ? (
            <label>
              {recipe === "quantize"
                ? "색상 " + (Math.round(options.amount * 62) + 2) + "개"
                : "강도 " + Math.round(options.amount * 100) + "%"}
              <input
                aria-label="효과 강도"
                type="range"
                min="0"
                max="1"
                step=".01"
                value={options.amount}
                onChange={(e) => onChange({ amount: e.target.valueAsNumber })}
              />
            </label>
          ) : null}
          {recipe ? (
            <select
              aria-label="출력 크기"
              value={side}
              onChange={(e) => onChange({ side: Number(e.target.value) })}
            >
              {[...new Set([128, 256, 384, 512, 768, 1024, 1536, 2048, side])]
                .sort((a, b) => a - b)
                .filter((n) => n <= (machine?.maxSide ?? 0))
                .map((n) => (
                  <option key={n} value={n}>
                    {n} × {n}
                  </option>
                ))}
            </select>
          ) : null}
          {text ? (
            <details className="ade-image-more">
              <summary>생성 조건</summary>
              <label>
                시드
                <input
                  type="number"
                  aria-label="생성 시드"
                  step={1}
                  min={0}
                  max={4294967295}
                  value={parseSize(options.seed)}
                  onChange={(e) => onChange({ seed: e.target.valueAsNumber })}
                />
              </label>
              <label>
                단계
                <input
                  type="number"
                  aria-label="생성 단계"
                  min={1}
                  max={48}
                  value={parseSize(options.steps)}
                  onChange={(e) => onChange({ steps: e.target.valueAsNumber })}
                />
              </label>
              <textarea
                aria-label="제외할 내용"
                rows={2}
                maxLength={512}
                placeholder="제외할 내용"
                value={options.negative}
                onChange={(e) => onChange({ negative: e.target.value })}
              />
            </details>
          ) : null}
        </fieldset>
        {state.issue ? <small role="alert">{state.issue}</small> : null}
        {!loading ? (
          <RunButton
            label={text ? "생성" : "변형"}
            running={false}
            run={start}
            disabled={
              !recipe ||
              missing ||
              props.readOnly ||
              !props.active ||
              ((mix || variant) && !reference) ||
              (text && !options.prompt.trim() && !guide)
            }
          />
        ) : null}
        {machine && !loading && (
          <details>
            <summary className="ade-add-machine">
              <Plus size={13} />
              기기
            </summary>
            <Pair props={props} />
          </details>
        )}
      </aside>
    </div>
  );
}
