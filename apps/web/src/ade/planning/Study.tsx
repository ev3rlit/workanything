import { useState, useEffect } from "react";
import {
  ArrowUp,
  ArrowDown,
  ArrowUpRight,
  Play,
  Presentation,
  Square,
  X,
} from "lucide-react";
import type { CanvasObject } from "../../document";
import UiDesignViewer from "../../UiDesignViewer";
import { readUiDesign, uiDesignDependencies } from "../../uiDesign";
import { revealObject } from "../../objectSearch";
import { slideFrames } from "../../teamModel";
import { ade, assertExecution } from "../model";
import { useOutdated } from "../freshness";
import { fingerprint } from "../versions";
import { exitFocus, focused } from "../focus";
import { historyFor } from "./trace";
import { taskFingerprint } from "./schedule";
import { AddTask } from "./Requirements";
import { retain, type Product } from "./store";

function snapshots(id: string, index: Map<string, CanvasObject>) {
  const ids = [id],
    visited = new Set<string>(),
    screens: CanvasObject[] = [];
  for (const key of ids) {
    if (visited.has(key)) continue;
    visited.add(key);
    const target = index.get(key);
    const design = target && readUiDesign(target);
    if (!target || target.kind !== "ui-design" || !design)
      throw Error("연결된 시안이 없거나 읽기 범위를 벗어났습니다.");
    screens.push(target);
    if (screens.length > 60)
      throw Error("한 번에 최대 60개 시안을 테스트할 수 있습니다.");
    for (const dep of uiDesignDependencies(design))
      if (!visited.has(dep)) ids.push(dep);
  }
  return screens;
}
type Action = "click" | "change" | "submit" | "reset" | "navigate" | "back";
type Observation = {
  screen: string;
  action: Action;
  target?: string;
  ms: number;
};
type TestRun = {
  started: number;
  requirements: string;
  screens: CanvasObject[];
  observations: Observation[];
  finished?: number;
};
function StudyResult({
  product,
  item,
}: {
  product: Product;
  item: CanvasObject;
}) {
  const stale = useOutdated(product.props.objects, item);
  const info = ade(item);
  const changed =
    stale?.some((id) => id !== product.props.object.id) ||
    (product.item && taskFingerprint(product.item) !== info?.condition);
  return (
    <button
      className="product-brief"
      onClick={() => revealObject(item.id, true, true)}
    >
      <strong>
        {item.title}
        {changed ? " · 원본 변경" : ""}
      </strong>
      <span>{item.text}</span>
      <small>
        {Number(info?.actions)}회 · {(Number(info?.duration) / 1000).toFixed(1)}
        초
      </small>
    </button>
  );
}
export function Study({ product }: { product: Product }) {
  const { props, item, attempt, index, select } = product;
  const choices = (item?.screens ?? []).flatMap((id) => {
    const o = index.get(id);
    return o?.kind === "ui-design" ? [o] : [];
  });
  const [source, pick] = useState("");
  const start = choices.find((o) => o.id === source) ?? choices[0];
  const [test, update] = useState<TestRun>(),
    [comment, note] = useState(""),
    [outcome, judge] = useState<"passed" | "failed" | "pending">("pending");
  const [busy, loading] = useState(false);
  const finish = () =>
    update((prev) =>
      prev && !prev.finished ? { ...prev, finished: Date.now() } : prev,
    );
  useEffect(() => {
    if (!props.active || props.readOnly) update(undefined);
  }, [props.active, props.readOnly]);
  if (!item) return <AddTask product={product} />;
  const records = historyFor([...index.values()], props.object.id, item).filter(
    (x) => ade(x)?.kind === "prototype-study",
  );
  const changed =
    test &&
    (test.requirements !== taskFingerprint(item) ||
      test.screens.some(
        (o) =>
          !index.has(o.id) || fingerprint(index.get(o.id)!) !== fingerprint(o),
      ));
  async function save() {
    if (!test?.finished || !item || busy || changed || props.readOnly) return;
    if (!test.observations.length || !comment.trim())
      throw Error("상호작용과 관찰 메모가 필요합니다.");
    loading(true);
    try {
      const label = { passed: "성공", failed: "실패", pending: "검토 대기" }[
        outcome
      ];
      await retain(
        product,
        "prototype-study",
        "시안 테스트 · " + label,
        comment.trim(),
        {
          status: outcome,
          duration: test.finished - test.started,
          observations: test.observations,
          actions: test.observations.length,
          started: test.started,
          condition: test.requirements,
          measurements: {
            actions: test.observations.length,
            duration: test.finished - test.started,
          },
        },
        test.screens,
      );
      update(undefined);
      note("");
      judge("pending");
    } finally {
      loading(false);
    }
  }
  const observe = (screen: string, action: Action, target?: string) => {
    if (
      test?.finished ||
      !test?.screens.some((s) => s.id === screen) ||
      (target && target.length > 160)
    )
      return;
    update((prev) =>
      prev && prev.observations.length < 1000
        ? {
            ...prev,
            observations: [
              ...prev.observations,
              {
                action,
                screen,
                ...(target ? { target } : {}),
                ms: Date.now() - prev.started,
              },
            ],
          }
        : prev,
    );
  };
  if (test) {
    return (
      <>
        <div className="ade-row">
          <small>모의 테스트 · {test.observations.length}회</small>
          {!test.finished ? (
            <button onClick={finish}>
              <Square size={13} />
              테스트 마침
            </button>
          ) : null}
          <button
            disabled={busy}
            aria-label="결과 버리기"
            title="결과 버리기"
            onClick={() => {
              update(undefined);
              note("");
              judge("pending");
            }}
          >
            <X size={14} />
          </button>
        </div>
        {changed ? (
          <span role="alert">시안이나 요구사항 변경 · 새로 시작하세요.</span>
        ) : null}
        {!test.finished && !changed ? (
          <div className="product-player">
            <UiDesignViewer
              object={test.screens[0]}
              session={props.session}
              onMode={() => {}}
              study={{ screens: test.screens, observe, close: finish }}
            />
          </div>
        ) : (
          <>
            <textarea
              aria-label="테스트 관찰"
              placeholder="관찰한 행동, 막힌 지점, 개선점"
              rows={3}
              value={comment}
              maxLength={3000}
              onChange={(e) => note(e.target.value)}
            />
            <div className="ade-row">
              <select
                aria-label="사용자 판정"
                value={outcome}
                onChange={(e) => judge(e.target.value as typeof outcome)}
              >
                <option value="pending">검토 대기</option>
                <option value="passed">성공</option>
                <option value="failed">실패</option>
              </select>
              <button
                className="ade-primary"
                onClick={() => attempt(save)}
                disabled={
                  busy ||
                  props.readOnly ||
                  changed ||
                  !test.observations.length ||
                  !comment.trim()
                }
              >
                테스트 기록
              </button>
            </div>
            {test.observations.map((o, i) => (
              <div key={i} className="ade-row">
                <small>{o.ms} ms</small>
                <span>{index.get(o.screen)?.title}</span>
                <small>{o.action}</small>
                <span>{index.get(o.target ?? "")?.title ?? o.target}</span>
              </div>
            ))}
          </>
        )}
      </>
    );
  }
  return (
    <>
      {start ? (
        <>
          <div className="ade-row">
            <select
              aria-label="시작 시안"
              value={start.id}
              onChange={(e) => pick(e.target.value)}
            >
              {choices.map((o) => (
                <option value={o.id} key={o.id}>
                  {o.title}
                </option>
              ))}
            </select>
            <button
              className="ade-primary"
              disabled={props.readOnly}
              onClick={() =>
                attempt(() => {
                  assertExecution(props.session, props.object.id);
                  const screens = snapshots(start.id, index);
                  update({
                    started: Date.now(),
                    requirements: taskFingerprint(item),
                    screens,
                    observations: [],
                  });
                })
              }
            >
              <Play size={13} />
              모의 테스트
            </button>
          </div>
          <p>{item.criteria}</p>
          <small>
            화면 이동과 동작·시간을 기록합니다. 입력값과 실제 서비스 호출은
            제외됩니다.
          </small>
        </>
      ) : (
        <button onClick={() => select(item.id, "requirements")}>
          요구사항에 UI 시안 연결
          <ArrowUpRight size={14} />
        </button>
      )}
      {records.map((o) => (
        <StudyResult item={o} key={o.id} product={product} />
      ))}
    </>
  );
}
export function Deck({ product }: { product: Product }) {
  const { index, props, attempt } = product;
  const frames = slideFrames([...index.values()]);
  const [selected, choose] = useState<string[]>([]);
  const [order, sort] = useState<string[]>([]);
  const sequence = [
    ...order.filter((id) => frames.some((o) => o.id === id)),
    ...frames.map((o) => o.id).filter((id) => !order.includes(id)),
  ];
  const deck = sequence.filter((id) => selected.includes(id));
  function move(i: number, offset: number) {
    const copy = [...sequence];
    copy.splice(i + offset, 0, ...copy.splice(i, 1));
    sort(copy);
  }
  return (
    <>
      <div className="ade-row">
        <button
          className="ade-primary"
          disabled={!deck.length}
          onClick={(e) => {
            const root = e.currentTarget.closest<HTMLElement>(".ade");
            attempt(async () => {
              if (root && focused(root)) await exitFocus(root);
              window.dispatchEvent(
                new CustomEvent("workanything:ui-design-viewer", {
                  detail: { canvasId: props.session.canvasId, items: deck },
                }),
              );
            });
          }}
        >
          <Presentation size={15} />
          선택한 자료 발표 {deck.length || ""}
        </button>
      </div>
      {sequence.map((id, i) => {
        const o = index.get(id)!;
        return (
          <div className="ade-row product-slide" key={id}>
            <label>
              <input
                type="checkbox"
                checked={selected.includes(id)}
                onChange={(e) =>
                  choose(
                    e.target.checked
                      ? [...selected, id]
                      : selected.filter((s) => s !== id),
                  )
                }
              />
              {o.title}
            </label>
            <small>{o.kind === "ui-design" ? "UI 시안" : o.kind}</small>
            <button
              title="위로"
              aria-label={o.title + " 위로"}
              disabled={i === 0}
              onClick={() => move(i, -1)}
            >
              <ArrowUp size={14} />
            </button>
            <button
              title="아래로"
              aria-label={o.title + " 아래로"}
              disabled={i === sequence.length - 1}
              onClick={() => move(i, 1)}
            >
              <ArrowDown size={14} />
            </button>
          </div>
        );
      })}
      {!frames.length ? (
        <small>발표에 사용할 프레임·문서·시안이 없습니다.</small>
      ) : null}
    </>
  );
}
