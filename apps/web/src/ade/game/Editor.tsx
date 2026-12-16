import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  ChevronRight,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Scan,
} from "lucide-react";
import type { Endpoint, Status } from "@workanything/ade-sdk";
import { revealObject } from "../../objectSearch";
import { createDataObject, tableFromCsv } from "../../dataObjects";
import { initialBalance } from "../template";
import {
  ade,
  assertExecution,
  commit,
  configure,
  current,
  edges,
  errorText,
  link,
  nextPosition,
} from "../model";
import { referenceIndex } from "../versions";
import { channels } from "../channels/session";
import {
  gameEditorPorts,
  type EditorState,
  type Control,
} from "../channels/contracts";
import { statusLabel } from "../channels/local";
import { Guard, Select } from "../widgets";
import { Workspace } from "../workbench";
import type { SurfaceProps } from "../types";
import { engineNames, rulesSchema } from "./garden";
import { sourceFor } from "./binding";
import { BalanceControls } from "./Inspector";
import { Designer } from "./Designer";
import { linkEditor } from "./transport";
import { engineId } from "./Game";
import "./game.css";
const tabs = {
  balance: "값",
  scene: "씬",
  level: "레벨",
  animation: "애니메이션",
  behavior: "행동 트리",
  quest: "목표",
  story: "대화",
  assets: "에셋",
  build: "빌드",
};
const phase = {
  waiting: "대기",
  playing: "실행 중",
  paused: "일시정지",
  stopped: "종료",
  ended: "재생 완료",
  stale: "다시 빌드",
  error: "확인 필요",
};
export default function Editor(props: SurfaceProps) {
  const { session, object, objects, report, editing, active } = props;
  const graph = channels(session);
  const [scene, update] = useState<EditorState>();
  const [state, show] = useState<Status>("waiting"),
    [control, setControl] = useState<Status>("waiting");
  const [tab, go] = useState<keyof typeof tabs>("balance");
  const endpoint = useRef<Endpoint<typeof gameEditorPorts> | null>(null);
  useEffect(() => {
    if (!active) return;
    const receiver = graph.host.mount(object.id, gameEditorPorts);
    endpoint.current = receiver;
    const release = receiver.subscribe("scene", (m) => {
      show(m.status);
      update(m.packet?.value);
    });
    const stop = receiver.subscribe("control", (m) => setControl(m.status));
    return () => {
      release();
      stop();
      receiver.dispose();
      endpoint.current = null;
    };
  }, [object.id, graph, active]);
  const index = useMemo(() => referenceIndex(objects), [objects]);
  const links = graph.list().filter((w) => w.target === object.id);
  const src = links.find((w) => w.input === "scene")?.source;
  const player = index.get(src ?? "");
  const data = ade(player);
  const input = useMemo(() => {
    try {
      return { source: sourceFor([...index.values()], player) };
    } catch (e) {
      return { error: errorText(e) };
    }
  }, [index, player]);
  const source = input.source;
  const same =
    !!player && links.find((w) => w.input === "control")?.source === player.id;
  const readOnly =
    props.readOnly ||
    !!player?.data.locked ||
    !same ||
    !active ||
    control !== "connected" ||
    state !== "connected";
  const engine = engineId(data?.engine);
  const running = scene?.state === "playing";
  if (!editing)
    return (
      <div className="garden-editor-summary">
        <div>
          <SlidersHorizontal size={17} />
          <strong>{object.title}</strong>
        </div>
        {player ? (
          <div>
            <span>{engineNames[engine]}</span>
            <small>{scene ? phase[scene.state] : statusLabel[state]}</small>
          </div>
        ) : null}
        {scene?.items.map((item) => (
          <p key={item.focus}>{item.name}</p>
        ))}
        {!scene?.items.length && source
          ? [source.table, source.entry].map((item) =>
              item ? <p key={item.id}>{item.title}</p> : null,
            )
          : null}
      </div>
    );
  if (!player || data?.tool !== "game" || !same)
    return (
      <div className="ade-body">
        <label>
          게임 화면
          <select
            value=""
            disabled={props.readOnly}
            onChange={(e) => {
              try {
                linkEditor(session, e.target.value, object.id);
                report("");
              } catch (err) {
                report(errorText(err));
              }
            }}
          >
            <option value="" disabled>
              연결
            </option>
            {[...index.values()]
              .filter(
                (o) =>
                  ade(o)?.tool === "game" && (!player || player.id === o.id),
              )
              .map((o) => (
                <option key={o.id} value={o.id}>
                  {o.title}
                </option>
              ))}
          </select>
        </label>
        {props.focusButton}
      </div>
    );
  const id = player.id;
  const gameProps = { ...props, object: player, data, readOnly };
  async function send(action: Control) {
    const receiver = endpoint.current;
    if (!receiver || readOnly) return false;
    try {
      report("");
      return await receiver.request("control", action, { timeoutMs: 30000 });
    } catch (e) {
      report(errorText(e));
      return false;
    }
  }
  function settings(patch: Record<string, unknown>) {
    try {
      if (
        readOnly ||
        graph.list().filter((w) => w.target === object.id && w.source === id)
          .length !== 2
      )
        throw Error("편집기 연결을 확인하세요.");
      assertExecution(session, id);
      commit(session, [], () => configure(session, id, patch));
      report("");
    } catch (e) {
      report(errorText(e));
    }
  }
  function bind(field: "entryId" | "sourceId", value: string) {
    try {
      if (readOnly) return;
      const game = assertExecution(session, id),
        next = index.get(value);
      if (!next) return;
      const relation = field === "entryId" ? "depends" : "input";
      const linked = edges(objects).filter(
        (e) => e.to === id && e.relation === relation,
      );
      const edge = linked.find((e) => e.from === data?.[field]);
      if (edge && current(session, edge.id).data.locked)
        throw Error("연결이 잠겨 있습니다.");
      commit(
        session,
        linked.some((e) => e.from === value)
          ? []
          : [link(next, game, relation)],
        () => {
          if (edge && edge.from !== value) session.objects.delete(edge.id);
          configure(session, id, { [field]: value });
        },
      );
      report("");
    } catch (e) {
      report(errorText(e));
    }
  }
  const playLabel = running
    ? "일시정지"
    : scene?.state === "paused"
      ? "재개"
      : "빌드 · 플레이";
  return (
    <section className="garden-controls">
      <Workspace name="편집 작업" choices={tabs} mode={tab} onChange={go}>
        <button
          type="button"
          title={playLabel}
          aria-label={playLabel}
          disabled={readOnly || !source}
          onClick={() =>
            void send({
              op: running
                ? "pause"
                : scene?.state === "paused"
                  ? "resume"
                  : "start",
            })
          }
        >
          {running ? (
            <Pause size={15} />
          ) : scene?.state === "stale" ? (
            <RotateCcw size={15} />
          ) : (
            <Play size={15} />
          )}
        </button>
        <small aria-label="실행 상태">
          {state === "connected" && scene
            ? phase[scene.state]
            : statusLabel[state]}
        </small>
        <button
          type="button"
          aria-label="함께 보기"
          title={player.title + " 함께 보기"}
          onClick={() => revealObject(object.id, true, true, [id])}
        >
          <Scan size={15} />
        </button>
        {props.focusButton}
      </Workspace>
      <div key={tab} className="ade-body">
        {scene?.error || (!!data?.sourceId && input.error) ? (
          <p role="alert">{scene?.error || input.error}</p>
        ) : null}
        {!source || tab === "build" ? (
          <>
            <label>
              게임 엔진
              <Select
                name="게임 엔진"
                choices={engineNames}
                value={engine}
                disabled={readOnly}
                change={async (value) => {
                  if (await send({ op: "stop" })) settings({ engine: value });
                }}
              />
            </label>
            <label>
              밸런스 표
              <select
                disabled={readOnly}
                value={String(data.sourceId ?? "")}
                onChange={(e) => bind("sourceId", e.target.value)}
              >
                <option disabled value="">
                  표
                </option>
                {[...index.values()]
                  .filter((o) => o.kind === "table")
                  .map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.title}
                    </option>
                  ))}
              </select>
            </label>
            {!data?.sourceId ? (
              <button
                disabled={readOnly}
                onClick={() => {
                  try {
                    const game = assertExecution(session, id);
                    if (ade(game)?.sourceId)
                      throw Error("표 연결이 바뀌었습니다.");
                    const pos = nextPosition(object, objects, 396, 264);
                    const table = createDataObject(
                      "table",
                      pos.x,
                      pos.y,
                      pos.z,
                      "밸런스 · CSV",
                    );
                    table.data.table = tableFromCsv(initialBalance);
                    table.width = 396;
                    table.height = 264;
                    commit(session, [table, link(table, game, "input")], () =>
                      configure(session, id, { sourceId: table.id }),
                    );
                    report("");
                  } catch (e) {
                    report(errorText(e));
                  }
                }}
              >
                기본 표 만들기
              </button>
            ) : null}
            <label>
              TypeScript
              <select
                disabled={readOnly}
                value={String(data.entryId ?? "")}
                onChange={(e) => bind("entryId", e.target.value)}
              >
                <option disabled value="">
                  내장 규칙
                </option>
                {[...index.values()]
                  .filter((o) => o.kind === "code")
                  .map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.title}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              시드
              <input
                type="number"
                disabled={readOnly}
                min={1}
                max={4294967295}
                key={String(data.seed)}
                defaultValue={Number(data.seed ?? 7341)}
                onBlur={(e) => {
                  if (e.target.validity.valid && e.target.valueAsNumber)
                    settings({ seed: e.target.valueAsNumber });
                  else report("시드 범위를 확인하세요.");
                }}
              />
            </label>
            {scene?.artifact ? (
              <details>
                <summary>
                  {scene.renderer} · TS {scene.version}
                </summary>
                <pre>{scene.artifact}</pre>
              </details>
            ) : null}
            {source?.entry ? (
              <button onClick={() => revealObject(source.entry!.id)}>
                <ArrowUpRight size={14} />
                {source.entry.title}
              </button>
            ) : null}
            <details>
              <summary>실행 권한</summary>
              <p>
                빌드 시 선택한 TS의 main을 격리된 QuickJS에서 실행합니다.
                파일·네트워크·호스트 API는 제공하지 않습니다.
              </p>
            </details>
          </>
        ) : null}
        {source && tab === "balance" ? (
          <BalanceControls
            props={gameProps}
            source={source}
            live={scene?.inputs}
            rules={rulesSchema.safeParse(scene?.rules).data}
            enabled={
              !readOnly && scene?.state !== "stale" && scene?.state !== "ended"
            }
          />
        ) : null}
        {tab === "scene" ? (
          <div className="garden-scenes">
            {scene?.items.map((item) => {
              const focus = item.focus,
                point =
                  focus === "keeper" || focus === "echo"
                    ? scene[focus]
                    : undefined;
              return (
                <div key={focus} data-tree={focus}>
                  <button
                    aria-expanded={scene.focus === focus}
                    aria-pressed={scene.focus === focus}
                    disabled={readOnly}
                    onClick={() => void send({ op: "select", focus })}
                  >
                    <ChevronRight size={14} />
                    {item.name}
                    {point ? <span aria-hidden>HP {point.hp}</span> : null}
                  </button>
                  {scene.focus === focus ? (
                    <div className="garden-children">
                      {point ? (
                        <output>
                          x {point.x.toFixed(2)} · z {point.z.toFixed(2)}
                        </output>
                      ) : null}
                      <ul>
                        {[...new Set(item.children)].map((child) => {
                          const count = item.children.filter(
                            (v) => v === child,
                          ).length;
                          return (
                            <li key={child}>
                              {child}
                              {count > 1 ? <small> × {count}</small> : null}
                            </li>
                          );
                        })}
                      </ul>
                      {focus === "keeper" && engine === "three" ? (
                        <Guard
                          disabled={readOnly}
                          report={report}
                          run={async () => {
                            const { fromGame } =
                              await import("../modeling/store");
                            const model = await fromGame(session, player);
                            revealObject(model.id, true);
                          }}
                        >
                          모델 열기
                          <ArrowUpRight size={14} />
                        </Guard>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
            {scene?.renderer ? (
              <details>
                <summary>{scene.renderer}</summary>
                <small>
                  {scene.draws !== undefined ? "Draw " + scene.draws : ""}{" "}
                  {scene.triangles !== undefined
                    ? " · △ " + scene.triangles.toLocaleString()
                    : ""}
                </small>
              </details>
            ) : (
              <small>
                {scene?.state === "stale"
                  ? "변경한 장면을 다시 빌드하세요."
                  : "아직 실행 전"}
              </small>
            )}
          </div>
        ) : null}
        {source && tab !== "build" && tab !== "scene" && tab !== "balance" ? (
          <Designer
            source={source}
            props={gameProps}
            snapshot={scene}
            mode={tab}
            send={send}
          />
        ) : null}
      </div>
    </section>
  );
}
