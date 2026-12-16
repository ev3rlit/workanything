import { useEffect, useMemo, useRef, useState } from "react";
import { useOperation } from "../useOperation";
import { FileDrop } from "../FileDrop";
import {
  ArrowRight,
  Box,
  ArrowUpRight,
  Camera as CameraIcon,
  Download,
  Pause,
  Play,
  RotateCcw,
  SplitSquareHorizontal,
  X,
} from "lucide-react";
import ColorPalette from "../../ColorPalette";
import { revealObject } from "../../objectSearch";
import type { CanvasObject, ObjectData } from "../../document";
import type { SurfaceProps } from "../types";
import { ade, canonical, download, errorText } from "../model";
import { referenceIndex } from "../versions";
import { reference } from "../assets";
import { Guard, Select, Slider, Sparkline } from "../widgets";
import { useInput } from "../channels/signals";
import { channels } from "../channels/session";
import { statusLabel, type Snapshot } from "../channels/local";
import { concepts } from "../game/concepts";
import { compileScalarGraph } from "@workanything/ade-sdk/graph";
import {
  ScalarGraphView,
  ScalarInspector,
  type ScalarProps,
} from "./ScalarEditor";
import { presetGraph } from "./nodes";
import {
  finish,
  classic,
  satin,
  fragment,
  equation,
  field,
  type Finish,
} from "./appearance";
import {
  panels,
  views,
  visual,
  modelSchema,
  cameraSchema,
  viewSchema,
  preset,
  type Model,
  type View,
  type Mode,
} from "./schema";
import { update, appendViews, applyToGame, checked, resolved } from "./store";
import { parseEnvironment, readSource, storeFiles } from "./formats";
import { withinBudget } from "./inspect";
import Stage, { type Info } from "./Stage";
import type { Viewer } from "./viewer";
import "./viewer.css";

const label = { model: "원본", animation: "모션", environment: "환경" };
const modelAccept =
  ".gltf,.glb,.obj,.fbx,.usd,.usda,.usdc,.mtl,.bin,.png,.jpeg,.jpg,.webp,.avif";
const viewing = {
  camera: "카메라",
  mesh: "메시 · UV",
  rig: "리그",
  animation: "애니메이션",
};
const patterns = { solid: "단색", ribbon: "줄무늬", dots: "격자" };
function resolveView(props: SurfaceProps, state: Snapshot) {
  const { data, object, objects, session } = props;
  const active = referenceIndex(objects);
  if (!active.has(object.id)) throw Error("이 모델에 접근할 수 없습니다.");
  const view = viewSchema.parse(data);
  let source = object;
  if (view.viewer) {
    const input = state.inputs.model;
    const key = (input?.packet?.value as { modelId?: string } | undefined)
      ?.modelId;
    const root = key && active.get(key);
    const live =
      !!root &&
      channels(session)
        .list()
        .some(
          (w) =>
            w.target === object.id &&
            w.input === "model" &&
            w.source === root.id,
        );
    if (
      !root ||
      !live ||
      input?.status !== "connected" ||
      ade(root)?.tool !== "model" ||
      ade(root)?.viewer
    )
      throw Error("모델 · " + statusLabel[input?.status ?? "unlinked"]);
    source = root;
  }
  const model = modelSchema.parse(ade(source));
  const original = resolved(model, channels(session).read(source.id));
  const output = source === object ? original : resolved(original, state);
  const time = state.inputs.time?.packet?.value;
  if (
    state.inputs.time &&
    !["connected", "unlinked"].includes(state.inputs.time.status)
  )
    throw Error("애니메이션 연결을 확인하세요.");
  if (
    time !== undefined &&
    (typeof time !== "number" || time < 0 || time > 7200)
  )
    throw Error("재생 시간 · 0–7200초");
  return {
    view,
    source,
    model: output,
    frame: typeof time === "number" ? time : undefined,
  };
}
function Source(props: SurfaceProps) {
  const { editing, session, object, projectId, readOnly } = props;
  const { run, cancel, busy } = useOperation({
    ...props,
    active: editing && props.active,
  });
  function open(files?: File[]) {
    void run(async (signal) => {
      checked(session, object);
      const group = files
        ? await storeFiles(session, object.id, projectId, files, signal)
        : null;
      signal.throwIfAborted();
      update(session, object, { files: group, waitingForSource: false });
    });
  }
  if (!editing || readOnly)
    return (
      <div className="ade-model-empty">
        <Box size={32} strokeWidth={1.4} aria-label="3D 원본 없음" />
      </div>
    );
  return (
    <FileDrop
      inputLabel="모델 파일"
      label="모델 불러오기"
      icon={<Box size={30} strokeWidth={1.5} />}
      accept={modelAccept}
      disabled={readOnly}
      busy={busy}
      multiple
      cancel={cancel}
      load={open}
    >
      <button className="ade-example" onClick={() => open()}>
        예제로 시작
      </button>
    </FileDrop>
  );
}
export default function ModelView(props: SurfaceProps) {
  if (props.data.waitingForSource && !props.data.viewer)
    return <Source {...props} />;
  return <Scene {...props} />;
}
function Scene(props: SurfaceProps) {
  const state = useInput(props);
  const source =
    (state.inputs.model?.packet?.value as { modelId?: string } | undefined)
      ?.modelId ?? props.object.id;
  useInput({
    ...props,
    object: useMemo(
      () => ({ ...props.object, id: source }),
      [props.object, source],
    ),
  });
  const scene = useMemo(() => {
    try {
      return { value: resolveView(props, state) };
    } catch (e) {
      return { error: errorText(e) };
    }
  }, [
    props.objects,
    props.object,
    props.session,
    props.data,
    state,
    channels(props.session).read(source),
  ]);
  if (!scene.value)
    return props.active ? (
      <div className="ade-model-invalid" role="alert">
        {scene.error?.slice(0, 200)}
      </div>
    ) : null;
  return <Workspace {...props} {...scene.value} key={scene.value.source.id} />;
}
type Props = SurfaceProps & {
  view: View;
  source: CanvasObject;
  model: Model;
  frame?: number;
};
function Workspace(props: Props) {
  const {
    object,
    active,
    compact,
    source,
    session,
    projectId,
    readOnly,
    report,
    model,
    editing,
    view,
    frame,
    objects,
  } = props;
  const generic = props.data.waitingForSource === false;
  const [mode, choose] = useState<Mode>(
    view.viewer === "animation"
      ? "animation"
      : view.viewer
        ? "camera"
        : "model",
  );
  const [camera, aim] = useState(view.camera);
  const [compare, keep] = useState<{
    model: Model;
    name: string;
    view: View;
  } | null>(null);
  const [mesh, pick] = useState("");
  const [node, selectNode] = useState("");
  const [info, ready] = useState<Info>();
  const [time, clock] = useState(0);
  const [preview, seek] = useState<number>();
  const [busy, start] = useState(false);
  const [game, setGame] = useState("");
  const [from, bind] = useState("");
  const [draft, adjust] = useState<Partial<Model>>({});
  const [pose, changeView] = useState<Partial<View>>({});
  const [showBox, highlight] = useState(false);
  const ctrl = useRef<AbortController | null>(null);
  const api = useRef<Viewer | null>(null);
  const index = useMemo(() => referenceIndex(objects), [objects]);
  const linked = !!view.viewer;
  const granted = !readOnly && active && !busy;
  const local = editing ? pose : {};
  const v = { ...view, ...local, camera };
  const m = editing ? { ...model, ...draft } : model;
  const design = m.design;
  const shape = design.shape ?? classic;
  const result = info?.result;
  const selected = result?.meshes.find(
    (o) =>
      o.name ===
      (mesh ||
        m.finish?.target ||
        (m.files ? result?.meshes[0]?.name : "Hood")),
  );
  const target =
    selected?.name ??
    m.finish?.target ??
    (m.files ? result?.meshes[0]?.name : "Hood") ??
    "";
  const mat = {
    ...(model.finish ??
      model.design.finish ?? {
        ...satin,
        tint: design.palette[design.concept],
      }),
    target,
  };
  const clip = info?.animations[v.clip] ?? info?.animations[0];
  const duration = clip?.duration ?? 0;
  const baseModel = ade(source);
  const parent = index.get(String(baseModel?.sourceId ?? ""));
  const games = [...index.values()].filter(
    (o) => ade(o)?.tool === "game" && (ade(o)?.engine ?? "three") === "three",
  );
  const gameRef =
    games.find((o) => o.id === game) ??
    games.find((o) => ade(o)?.modelId === object.id) ??
    games[0];
  const savedCamera = canonical(view.camera);
  useEffect(() => aim(view.camera), [savedCamera]);
  useEffect(() => {
    if (!editing) {
      highlight(false);
      keep(null);
      adjust({});
      changeView({});
      seek(undefined);
    }
  }, [editing]);
  useEffect(() => {
    if (!active || readOnly || !editing) start(false);
    return () => ctrl.current?.abort();
  }, [active, readOnly, editing]);
  useEffect(() => {
    if (linked || !active || !result) return;
    const graph = channels(session);
    graph.geometry(object.id, {
      triangles: result.triangles,
      vertices: result.vertices,
      bones: result.bones.length,
    });
    return () => graph.geometry(object.id);
  }, [linked, active, result, session, object.id]);
  function save(patch: ObjectData) {
    try {
      if (granted) {
        update(session, object, patch);
        report("");
      }
    } catch (e) {
      report(errorText(e));
    }
  }
  function go(next: Mode) {
    choose(next);
    highlight(next === "mesh");
    changeView((p) => ({
      ...p,
      display:
        next === "rig"
          ? "rig"
          : next === "mesh"
            ? p.display === "uv"
              ? "uv"
              : "wire"
            : "surface",
    }));
  }
  function connect(wanted: (keyof typeof views)[]) {
    const created = appendViews(session, object, wanted).filter(
      (o) => o.kind === "ade",
    );
    revealObject(created[0].id, false, true, [
      object.id,
      ...created.map((o) => o.id),
    ]);
  }
  function setFinish(patch: Partial<Finish>) {
    const value = finish.parse({ ...mat, ...patch });
    save({ finish: value });
  }
  async function install(files: File[], kind: keyof typeof label) {
    if (!files.length || !granted || linked) return;
    const owner = new AbortController();
    const signal = owner.signal;
    ctrl.current?.abort();
    ctrl.current = owner;
    report("");
    start(true);
    try {
      checked(session, object);
      let patch: ObjectData;
      if (kind === "environment") {
        const file = files[0];
        const env = await parseEnvironment(file);
        env.dispose();
        signal.throwIfAborted();
        checked(session, object);
        patch = {
          environment: await reference(
            session,
            object.id,
            projectId,
            file,
            file.name,
          ),
        };
      } else {
        const group = await storeFiles(
          session,
          object.id,
          projectId,
          files,
          signal,
        );
        patch =
          kind === "model"
            ? {
                files: group,
                finish: null,
                animationFiles: null,
                retargetMap: [],
                motion: false,
                clip: 0,
                offset: 0,
              }
            : {
                animationFiles: group,
                retargetMap: [],
                motion: false,
                offset: 0,
              };
      }
      signal.throwIfAborted();
      update(session, object, patch);
      pick("");
      seek(undefined);
      changeView({});
    } catch (e) {
      if (!signal.aborted) report(errorText(e));
    } finally {
      if (!signal.aborted) start(false);
    }
  }
  const input = (kind: keyof typeof label) => (
    <label className="ade-model-import">
      {kind === "model"
        ? "모델 불러오기"
        : kind === "animation"
          ? "모션 연결"
          : "HDR 환경"}
      <input
        type="file"
        multiple={kind !== "environment"}
        aria-label={
          kind === "model"
            ? "모델 파일"
            : kind === "animation"
              ? "모션 파일"
              : "HDR 파일"
        }
        accept={kind === "environment" ? ".hdr" : modelAccept}
        disabled={!granted}
        onChange={(e) => {
          const files = Array.from(e.currentTarget.files ?? []);
          e.currentTarget.value = "";
          void install(files, kind);
        }}
      />
    </label>
  );
  const chooseMesh = (
    <label>
      메시
      <select
        aria-label="메시"
        value={target}
        onChange={(e) => pick(e.target.value)}
      >
        {result?.meshes.map((o) => (
          <option key={o.name} value={o.name}>
            {o.name}
          </option>
        ))}
      </select>
    </label>
  );
  const viewport = {
    session,
    active,
    compact,
    interactive: editing,
    direct: active && !compact && !readOnly,
    view: v,
    frame: frame ?? preview,
    drive: aim,
    floating: !editing && !linked && !compact,
  };
  const side = mode === "surface" || mode === "shader" || mode === "formula";
  const scalar: ScalarProps = {
    selected: node,
    select: selectNode,
    value: mat.graph ?? presetGraph(mat.pattern),
    frequency: draft.finish?.frequency ?? mat.frequency,
    commit: (graph) => setFinish({ graph }),
    preview: (graph) => adjust(graph ? { finish: { ...mat, graph } } : {}),
    report,
    disabled: !granted,
  };
  const evaluate = useMemo(() => field(mat), [canonical(mat)]);
  return (
    <section className="ade-model" data-active={editing} data-linked={linked}>
      <div className="ade-model-main">
        <div className="ade-model-stages" data-compare={!!compare}>
          {compare ? (
            <Stage
              {...viewport}
              view={{
                ...compare.view,
                camera,
                display: v.display,
                motion: v.motion,
              }}
              frame={frame ?? preview ?? (v.motion ? time : undefined)}
              label={"비교 · " + compare.name}
              model={compare.model}
            />
          ) : null}
          <Stage
            {...viewport}
            model={m}
            api={api}
            label={object.title + " 렌더링"}
            ready={ready}
            clock={clock}
            chosen={showBox ? target : undefined}
            pick={(name) => {
              if (!editing) return;
              pick(name);
              if (name) {
                choose(linked ? "mesh" : "surface");
                highlight(linked);
              }
            }}
          />
        </div>
        {editing && mode === "shader" && !linked ? (
          <ScalarGraphView
            {...scalar}
            value={draft.finish?.graph ?? scalar.value}
          />
        ) : null}
      </div>
      {editing ? (
        <aside className="ade-model-inspector">
          <div className="ade-row">
            <Select
              name="3D 작업"
              choices={
                linked
                  ? (viewing as Partial<typeof panels> as typeof panels)
                  : panels
              }
              value={mode}
              change={go}
            />
            {linked ? (
              <button
                aria-label="모델 원본으로"
                title={source.title}
                onClick={() => revealObject(source.id, true)}
              >
                <ArrowUpRight size={15} />
              </button>
            ) : (
              <button
                aria-label={compare ? "비교 닫기" : "현재 모습과 비교"}
                title={compare ? "비교 닫기" : "현재 모습과 비교"}
                aria-pressed={!!compare}
                onClick={() =>
                  keep(compare ? null : { model, view: v, name: object.title })
                }
              >
                {compare ? (
                  <X size={14} />
                ) : (
                  <SplitSquareHorizontal size={15} />
                )}
              </button>
            )}
          </div>
          <div className="ade-model-scroll" key={mode}>
            {busy ? (
              <button
                onClick={() => {
                  ctrl.current?.abort();
                  start(false);
                }}
              >
                취소
              </button>
            ) : null}
            {mode === "model" ? (
              <>
                {m.files ? (
                  <div className="ade-model-files">
                    {m.files.map((file) => (
                      <Guard
                        key={file.digest + file.name}
                        report={report}
                        disabled={!granted}
                        run={async () => {
                          checked(session, source);
                          const data = await readSource(session, file);
                          checked(session, source);
                          download(file.name, data);
                        }}
                      >
                        <Download size={13} />
                        {file.name}
                      </Guard>
                    ))}
                  </div>
                ) : (
                  <div className="ade-model-sources">
                    {concepts.map((o, i) => (
                      <button
                        key={i}
                        disabled={!granted}
                        aria-label={o.name}
                        aria-pressed={i === design.concept}
                        onClick={() =>
                          save({
                            design: { ...design, concept: i },
                            finish: null,
                          })
                        }
                      >
                        <img src={o.src} alt={o.name} />
                      </button>
                    ))}
                  </div>
                )}
                {input("model")}
                {m.files ? (
                  <button
                    disabled={!granted}
                    onClick={() =>
                      save({
                        files: null,
                        finish: null,
                        animationFiles: null,
                        retargetMap: [],
                        motion: false,
                        offset: 0,
                        clip: 0,
                      })
                    }
                  >
                    {generic ? "예제 모델로" : "기본 모델로"}
                  </button>
                ) : null}
                {parent ? (
                  <button onClick={() => revealObject(parent.id, true)}>
                    <ArrowUpRight size={14} />
                    {parent.title}
                  </button>
                ) : null}
                <Guard
                  disabled={!granted || !info}
                  report={report}
                  run={async () => {
                    checked(session, source);
                    const entity = api.current;
                    if (!entity) return;
                    const blob = await entity.export();
                    checked(session, source);
                    if (api.current === entity) download("model.glb", blob);
                  }}
                >
                  <Download size={14} />
                  GLB
                </Guard>
                <details>
                  <summary>연결 보기</summary>
                  <div className="ade-model-links">
                    {(Object.keys(views) as (keyof typeof views)[]).map((k) => (
                      <Guard
                        key={k}
                        report={report}
                        disabled={!granted}
                        run={() => connect([k])}
                      >
                        {views[k]}
                      </Guard>
                    ))}
                  </div>
                  <Guard
                    report={report}
                    disabled={!granted}
                    run={() =>
                      connect(Object.keys(views) as (keyof typeof views)[])
                    }
                  >
                    네 보기 연결
                  </Guard>
                </details>
                {gameRef && !m.files ? (
                  <details>
                    <summary>장면에 적용</summary>
                    <select
                      aria-label="적용할 게임"
                      value={gameRef.id}
                      onChange={(e) => setGame(e.target.value)}
                    >
                      {games.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.title}
                        </option>
                      ))}
                    </select>
                    <Guard
                      disabled={!granted || !!gameRef.data.locked}
                      report={report}
                      run={() => applyToGame(session, source, gameRef)}
                    >
                      모델 적용
                    </Guard>
                  </details>
                ) : null}
              </>
            ) : null}
            {mode === "camera" ? (
              <>
                <div className="ade-model-links">
                  {(["front", "side"] as const).map((k) => (
                    <button key={k} onClick={() => aim(preset(k).camera)}>
                      {views[k]}
                    </button>
                  ))}
                </div>
                {(["yaw", "pitch", "fov", "distance"] as const).map((k, i) => (
                  <label key={k} className="ade-slider">
                    <span>
                      {["회전", "높이", "화각", "거리"][i]}
                      <output>{Number(camera[k].toFixed(2))}</output>
                    </span>
                    <input
                      type="range"
                      aria-label={["회전", "높이", "화각", "거리"][i]}
                      min={[-180, -85, 12, 0.4][i]}
                      max={[180, 85, 85, 6][i]}
                      step={i === 3 ? 0.01 : 1}
                      value={camera[k]}
                      onChange={(e) =>
                        aim({ ...camera, [k]: e.target.valueAsNumber })
                      }
                    />
                  </label>
                ))}
                <div className="ade-row">
                  <button
                    className="ade-primary"
                    disabled={!granted || canonical(camera) === savedCamera}
                    onClick={() => save({ camera: cameraSchema.parse(camera) })}
                  >
                    <CameraIcon size={14} />
                    시점 저장
                  </button>
                  <button
                    onClick={() => aim(view.camera)}
                    aria-label="시점 복원"
                    title="시점 복원"
                  >
                    <RotateCcw size={15} />
                  </button>
                </div>
              </>
            ) : null}
            {mode === "light" ? (
              <fieldset disabled={!granted}>
                {input("environment")}
                {m.environment ? (
                  <button onClick={() => save({ environment: null })}>
                    {m.environment.name}
                    <X size={14} />
                  </button>
                ) : null}
                {(["light", "direction", "ambient", "exposure"] as const).map(
                  (key, i) => (
                    <Slider
                      key={key}
                      label={["광량", "방향", "환경광", "노출"][i]}
                      min={[0, -180, 0, 0.05][i]}
                      max={[10, 180, 5, 4][i]}
                      step={i === 1 ? 1 : 0.05}
                      value={model[key]}
                      report={report}
                      onPreview={(n) =>
                        adjust(n === undefined ? {} : { [key]: n })
                      }
                      onCommit={(n) => save({ [key]: n })}
                    />
                  ),
                )}
                <details>
                  <summary>배경색</summary>
                  <ColorPalette
                    labelPrefix="배경 "
                    value={m.backdrop}
                    onSelect={(color) => save({ backdrop: color })}
                  />
                </details>
              </fieldset>
            ) : null}
            {side ? (
              <>
                {chooseMesh}
                {mode === "surface" ? (
                  <fieldset disabled={!granted}>
                    <ColorPalette
                      value={mat.tint}
                      labelPrefix="재질 "
                      onSelect={(tint) => setFinish({ tint })}
                    />
                    {(["roughness", "metalness"] as const).map((key, i) => (
                      <Slider
                        key={key}
                        label={i ? "금속성" : "거칠기"}
                        min={0}
                        max={1}
                        step={0.01}
                        value={mat[key]}
                        report={report}
                        onPreview={(n) =>
                          adjust(
                            n === undefined
                              ? {}
                              : { finish: { ...mat, [key]: n } },
                          )
                        }
                        onCommit={(n) => setFinish({ [key]: n })}
                      />
                    ))}
                    <button onClick={() => go("shader")}>
                      셰이더
                      <ArrowRight size={14} />
                    </button>
                    {m.finish ? (
                      <button onClick={() => save({ finish: null })}>
                        원래 재질
                      </button>
                    ) : null}
                  </fieldset>
                ) : null}
                {mode === "shader" ? (
                  <>
                    <fieldset disabled={!granted} className="ade-material-flow">
                      <select
                        aria-label="패턴"
                        value={mat.graph ? "custom" : mat.pattern}
                        onChange={(event) => {
                          selectNode("");
                          setFinish({
                            pattern: event.currentTarget
                              .value as Finish["pattern"],
                            graph: null,
                          });
                        }}
                      >
                        {mat.graph ? (
                          <option value="custom" disabled>
                            직접 연결
                          </option>
                        ) : null}
                        {Object.entries(patterns).map(([key, name]) => (
                          <option value={key} key={key}>
                            {name}
                          </option>
                        ))}
                      </select>
                      {(["frequency", "amount"] as const).map((key, i) => (
                        <Slider
                          key={key}
                          label={i ? "강도" : "주파수"}
                          min={i ? 0 : 1}
                          max={i ? 1 : 24}
                          step={i ? 0.01 : 1}
                          value={mat[key]}
                          report={report}
                          onPreview={(n) =>
                            adjust(
                              n === undefined
                                ? {}
                                : { finish: { ...mat, [key]: n } },
                            )
                          }
                          onCommit={(n) => setFinish({ [key]: n })}
                        />
                      ))}
                    </fieldset>
                    <ScalarInspector {...scalar} />
                    <button onClick={() => go("formula")}>
                      수학 공식
                      <ArrowRight size={14} />
                    </button>
                    <details>
                      <summary>GLSL</summary>
                      <pre aria-label="사용 중인 GLSL">{fragment(mat)}</pre>
                    </details>
                  </>
                ) : null}
                {mode === "formula" ? (
                  <>
                    {mat.graph ? (
                      <pre>
                        {compileScalarGraph(mat.graph, mat.frequency).formula}
                      </pre>
                    ) : (
                      <code>{equation(mat.pattern)}</code>
                    )}
                    <code>1 − {mat.amount} × clamp(s, 0, 1)</code>
                    <Sparkline
                      values={Array.from({ length: 257 }, (_, i) =>
                        evaluate(1 / (4 * mat.frequency), i / 256),
                      )}
                      height={100}
                      label="UV 마스크"
                    />
                    <small>f = {mat.frequency} · u = 1/(4f) · 0 ≤ v ≤ 1</small>
                    <button onClick={() => go("shader")}>셰이더</button>
                  </>
                ) : null}
              </>
            ) : null}
            {mode === "geometry" ? (
              m.files ? (
                <p>가져온 메시의 형상은 원본 파일에서 편집하세요.</p>
              ) : (
                <fieldset disabled={!granted}>
                  {(["sides", "hem", "hood"] as const).map((key, i) => (
                    <Slider
                      key={key}
                      label={["둘레 분할", "옷자락 반경", "후드 크기"][i]}
                      min={[4, 0.22, 0.7][i]}
                      max={[64, 0.55, 1.3][i]}
                      step={i === 0 ? 1 : 0.01}
                      value={shape[key]}
                      report={report}
                      onCommit={(n) =>
                        save({
                          design: { ...design, shape: { ...shape, [key]: n } },
                        })
                      }
                    />
                  ))}
                  {result ? (
                    <output aria-label="현재 삼각형">{result.triangles}</output>
                  ) : null}
                </fieldset>
              )
            ) : null}
            {mode === "mesh" && result ? (
              <>
                <Select
                  name="표시 방식"
                  value={v.display}
                  choices={visual}
                  change={(display) => changeView({ display })}
                />
                {chooseMesh}
                {selected ? (
                  <small>
                    {selected.triangles.toLocaleString()} △ ·{" "}
                    {selected.uv ? "UV" : "UV 없음"} ·{" "}
                    {selected.material.join(", ")}
                  </small>
                ) : null}
                <p>
                  {result.meshes.length} 메시 ·{" "}
                  {result.vertices.toLocaleString()} 정점
                </p>
                <label>
                  삼각형 예산
                  <input
                    aria-label="삼각형 예산"
                    disabled={!granted || linked}
                    type="number"
                    min={1}
                    max={2000000}
                    key={m.budget}
                    defaultValue={m.budget}
                    onBlur={(e) => {
                      if (
                        e.target.validity.valid &&
                        e.target.valueAsNumber !== m.budget
                      )
                        save({ budget: e.target.valueAsNumber });
                    }}
                  />
                </label>
                <output
                  aria-label="메시 검사"
                  data-pass={withinBudget(result, m.budget, true, true)}
                >
                  {result.triangles.toLocaleString()} △ ·{" "}
                  {withinBudget(result, m.budget, true, true)
                    ? "통과"
                    : "확인 필요"}
                </output>
                <small>
                  오류 {result.errors} · 퇴화 {result.flat} · UV 누락{" "}
                  {result.missingUV} · 노멀 누락 {result.missingNormals}
                </small>
                {selected ? (
                  <small>
                    UV 퇴화 {selected.degenerateUV} · 범위 밖{" "}
                    {selected.uvOutside}
                  </small>
                ) : null}
                {!linked ? (
                  <button onClick={() => go("surface")}>
                    머티리얼
                    <ArrowRight size={14} />
                  </button>
                ) : null}
              </>
            ) : null}
            {mode === "rig" && result ? (
              <>
                <p>
                  관절 {result.bones.length} · 스킨 {result.skins} · 오류{" "}
                  {result.badSkin}
                </p>
                {result.bones.map((o, i) => (
                  <details key={o.name + i}>
                    <summary>{o.name}</summary>
                    <small>
                      {o.parent} → {o.name}
                    </small>
                    <pre>
                      {o.position.map((v) => v.toFixed(3)).join(" ")}
                      {"\n"}
                      {o.rotation.map((v) => v.toFixed(3)).join(" ")}
                    </pre>
                  </details>
                ))}
              </>
            ) : null}
            {mode === "animation" ? (
              <>
                {info?.animations.length ? (
                  <>
                    <select
                      aria-label="모션"
                      value={v.clip}
                      onChange={(e) => {
                        seek(undefined);
                        changeView({
                          ...pose,
                          clip: Number(e.target.value),
                          offset: 0,
                        });
                      }}
                    >
                      {info.animations.map((item, i) => (
                        <option key={i} value={i}>
                          {item.name || "모션 " + (i + 1)}
                        </option>
                      ))}
                    </select>
                    <div className="ade-row">
                      <button
                        disabled={frame !== undefined}
                        aria-label={v.motion ? "모션 정지" : "모션 재생"}
                        onClick={() => {
                          const next = {
                            ...pose,
                            motion: !v.motion,
                            offset: preview ?? time,
                          };
                          changeView(next);
                          seek(v.motion ? time : undefined);
                        }}
                      >
                        {v.motion ? <Pause size={15} /> : <Play size={15} />}
                      </button>
                      <output aria-label="재생 시간">
                        {(frame ?? preview ?? time).toFixed(2)} /{" "}
                        {duration.toFixed(2)}
                      </output>
                    </div>
                    <input
                      type="range"
                      aria-label="타임라인"
                      min={0}
                      max={duration}
                      step={0.001}
                      disabled={frame !== undefined}
                      value={frame ?? preview ?? time}
                      onChange={(e) => {
                        seek(e.target.valueAsNumber);
                        changeView({
                          ...pose,
                          offset: e.target.valueAsNumber,
                          motion: false,
                        });
                      }}
                    />
                    <Slider
                      label="배속"
                      min={0.1}
                      max={3}
                      step={0.1}
                      value={v.speed}
                      report={report}
                      onCommit={(speed) => changeView({ ...pose, speed })}
                    />
                    <button
                      disabled={!granted}
                      onClick={() =>
                        save({
                          clip: v.clip,
                          motion: v.motion,
                          offset: v.offset,
                          speed: v.speed,
                        })
                      }
                    >
                      재생 설정 저장
                    </button>
                  </>
                ) : (
                  <p>재생할 트랙이 없습니다.</p>
                )}
                {!linked ? (
                  <>
                    {input("animation")}
                    {m.animationFiles && info ? (
                      <details open>
                        <summary>
                          리타게팅 · {info.mapped.length}개 연결
                        </summary>
                        <small>
                          {info.missing.length
                            ? "미연결 · " + info.missing.join(", ")
                            : info.mapped.join(", ")}
                        </small>
                        <select
                          aria-label="원래 관절"
                          value={from}
                          onChange={(e) => bind(e.target.value)}
                        >
                          <option value="">원래 관절</option>
                          {[...info.mapped, ...info.missing].map((o) => (
                            <option key={o}>{o}</option>
                          ))}
                        </select>
                        <select
                          aria-label="대상 관절"
                          disabled={!granted || !from}
                          value={
                            m.retargetMap.find((o) => o.from === from)?.to ?? ""
                          }
                          onChange={(e) =>
                            save({
                              retargetMap: [
                                ...m.retargetMap.filter((o) => o.from !== from),
                                { from, to: e.target.value },
                              ],
                            })
                          }
                        >
                          <option value="" disabled>
                            대상 관절
                          </option>
                          {result?.bones.map((o) => (
                            <option key={o.name}>{o.name}</option>
                          ))}
                        </select>
                        <button
                          disabled={!granted}
                          onClick={() => {
                            changeView({});
                            save({
                              animationFiles: null,
                              retargetMap: [],
                              clip: 0,
                              offset: 0,
                            });
                          }}
                        >
                          모션 연결 해제
                        </button>
                      </details>
                    ) : null}
                  </>
                ) : null}
              </>
            ) : null}
            {!linked ? (
              <details>
                <summary>다른 모델과 비교</summary>
                <select
                  aria-label="비교 모델"
                  value=""
                  onChange={(e) => {
                    const other = index.get(e.target.value);
                    if (!other) return;
                    const parsed = modelSchema.safeParse(ade(other));
                    if (parsed.success)
                      keep({
                        model: parsed.data,
                        view: viewSchema.parse(ade(other)),
                        name: other.title,
                      });
                  }}
                >
                  <option value="">비교 모델</option>
                  {[...index.values()]
                    .filter(
                      (o) =>
                        ade(o)?.tool === "model" &&
                        o.id !== object.id &&
                        !ade(o)?.viewer,
                    )
                    .map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.title}
                      </option>
                    ))}
                </select>
              </details>
            ) : null}
          </div>
        </aside>
      ) : null}
    </section>
  );
}
