import { useOperation } from "../useOperation";
import { useEffect, useState } from "react";
import type { Canvas } from "../../api";
import type { CanvasObject } from "../../document";
import { revealObject } from "../../objectSearch";
import { projectCanvases, loadSource } from "../agent/sources";
import type { SurfaceProps } from "../types";
import { ade, errorText } from "../model";
import { fingerprint, referenceIndex, version } from "../versions";
import { RunButton } from "../workbench";
import { imageUrl, readPixels, asBlob, drawPixels } from "./pixels";
import { guideSchema, guidePrompt } from "./style";
import { Swatches } from "./Guide";
import { derived, prepare } from "./store";
import { Thumb } from "./Images";

export function guides(objects: CanvasObject[]) {
  return [...referenceIndex(objects).values()].filter((o) => {
    const item = ade(o);
    return (
      item?.kind === "style-guide" &&
      item.tool === "art" &&
      !!imageUrl(o) &&
      guideSchema.safeParse(item.guide).success
    );
  });
}

/** Enumerate only canvas titles. Read another canvas after a specific user choice. */
export function Library({ props }: { props: SurfaceProps }) {
  const { session, projectId, active, objects, readOnly, report } = props;
  const [choices, set] = useState<Canvas[]>([]);
  const [canvas, pick] = useState("");
  const [other, show] = useState<CanvasObject[]>([]);
  const [chosen, select] = useState("");
  const [loading, wait] = useState(false);
  const { run, busy, cancel } = useOperation(props);
  useEffect(() => {
    if (!active || !projectId) return;
    let ignore = false;
    projectCanvases(session, projectId).then(
      (list) => {
        if (!ignore) set(list);
      },
      (e) => {
        if (!ignore) report(errorText(e));
      },
    );
    return () => {
      ignore = true;
    };
  }, [session, projectId, active, report]);
  useEffect(() => {
    show([]);
    if (!canvas || !projectId || !active) {
      wait(false);
      return;
    }
    let ignore = false;
    wait(true);
    loadSource(session, projectId, canvas)
      .then(
        (result) => {
          if (!ignore) show(guides(result.objects));
        },
        (e) => {
          if (!ignore) report(errorText(e));
        },
      )
      .finally(() => {
        if (!ignore) wait(false);
      });
    return () => {
      ignore = true;
    };
  }, [canvas, projectId, active, session, report]);
  const list = canvas ? other : guides(objects);
  const selected = list.find((o) => o.id === chosen) ?? list[0];
  const guide = guideSchema.safeParse(ade(selected)?.guide).data;
  const copy = () =>
    void run(async (signal) => {
      if (!projectId || !canvas || !selected || !guide) return;
      const { check } = prepare(props);
      const assertFresh = async () => {
        const result = await loadSource(session, projectId, canvas);
        const current = referenceIndex(result.objects).get(selected.id);
        if (!current || fingerprint(current) !== fingerprint(selected))
          throw Error("다른 캔버스의 기준이 바뀌었습니다. 다시 선택하세요.");
        signal.throwIfAborted();
        check();
      };
      await assertFresh();
      const { pixels } = await readPixels(session, selected, signal);
      const file = await asBlob(drawPixels(pixels));
      const source = await version(selected);
      await assertFresh();
      const result = await derived(props, file, {
        title: selected.title,
        kind: "style-guide",
        signal,
        fields: {
          guide,
          conditions: { fromCanvas: canvas, source, guide },
        },
      });
      revealObject(result.id, true);
    });
  return (
    <div className="ade-image-columns">
      <div className="ade-art-preview">
        {selected ? (
          <Thumb session={session} object={selected} active={active} />
        ) : loading ? (
          <progress aria-label="기준 읽기" />
        ) : (
          <small>등록된 기준 없음</small>
        )}
      </div>
      <aside>
        <select
          aria-label="기준 캔버스"
          value={canvas}
          disabled={busy}
          onChange={(e) => {
            pick(e.target.value);
            select("");
            report("");
          }}
        >
          <option value="">현재 캔버스</option>
          {choices.map((c) => (
            <option value={c.id} key={c.id}>
              {c.title}
            </option>
          ))}
        </select>
        {selected && guide ? (
          <>
            <select
              aria-label="등록한 기준"
              value={selected.id}
              disabled={busy}
              onChange={(e) => select(e.target.value)}
            >
              {list.map((o) => (
                <option value={o.id} key={o.id}>
                  {o.title}
                </option>
              ))}
            </select>
            <Swatches colors={guide.colors} />
            <p className="ade-guide-copy">
              {guidePrompt(guide).split("\n").slice(1, -1).join("\n")}
            </p>
            {canvas ? (
              <RunButton
                label="기준 가져오기"
                running={busy}
                run={copy}
                cancel={cancel}
                disabled={readOnly}
              />
            ) : (
              <button onClick={() => revealObject(selected.id, true)}>
                기준 열기
              </button>
            )}
          </>
        ) : null}
      </aside>
    </div>
  );
}
