import { useState } from "react";
import {
  ArrowLeft,
  Plus,
  X,
  Trash2,
  RotateCcw,
  Play,
  Pencil,
} from "lucide-react";
import { Diagram } from "../Diagram";
import { TextEntry } from "../workbench";
import type { Control, EditorState } from "../channels/contracts";
import { canonical, errorText } from "../model";
import type { Design } from "./garden";
import { type Story, checkStory, follow, intro } from "./story";
import { Slider } from "../widgets";

type Props = {
  design: Design;
  scene?: EditorState;
  disabled: boolean;
  save: (patch: Partial<Design>) => void;
  report: (s: string) => void;
  send: (value: Control) => Promise<boolean>;
};
export function StoryEditor({
  design,
  scene,
  disabled,
  save,
  report,
  send,
}: Props) {
  const lines = intro(design);
  const [picked, choose] = useState(lines[0].id);
  const [playing, play] = useState(false);
  const [walk, setWalk] = useState<{ path: number[]; version: string }>();
  const version = canonical(lines);
  const path = walk?.version === version ? walk.path : [];
  const set = (p: number[]) => setWalk({ path: p, version });
  const { line, choice, steps } = follow(lines, path);
  const current = lines.find((l) => l.id === picked) ?? lines[0];
  const names = { $1: "속도", $2: "파동" };
  const links = lines.flatMap((n) =>
    Array.from(new Set(n.choices.map((c) => c.to)))
      .filter((id) => !id.startsWith("$"))
      .map((to) => ({
        from: n.id,
        to,
        label: String(n.choices.findIndex((c) => c.to === to) + 1),
      })),
  );
  const change = (rows: Story, focus?: string) => {
    const story = checkStory(rows);
    save({
      story,
      dialogue: story[0].body,
      choiceA: story[0].choices[0].caption,
      choiceB: story[0].choices[1]?.caption ?? "",
    });
    if (focus) choose(focus);
  };
  const run = (fn: () => void) => {
    try {
      fn();
    } catch (e) {
      report(errorText(e));
    }
  };
  const update = (v: Partial<Story[number]>) =>
    change(lines.map((n) => (n === current ? { ...n, ...v } : n)));
  const modify = (i: number, key: "to" | "caption", value: string) =>
    current.choices.map((option, j) =>
      j === i ? { ...option, [key]: value } : option,
    );
  const connect = (i: number, to: string) => {
    if (to !== "+") return update({ choices: modify(i, "to", to) });
    const id = "s" + crypto.randomUUID().slice(0, 8);
    const old = current.choices[i];
    change(
      [
        ...lines.map((n) =>
          n === current ? { ...n, choices: modify(i, "to", id) } : n,
        ),
        { id, body: old.caption, choices: [{ caption: "계속", to: old.to }] },
      ],
      id,
    );
  };
  const back = (n: number) => set(path.slice(0, n));
  const title = (row: Story[number]) =>
    lines.indexOf(row) + 1 + " · " + row.body.slice(0, 30);
  const result = choice ? names[choice === 1 ? "$1" : "$2"] : "";
  return (
    <div className="ade-story">
      <div className="ade-row">
        <button
          type="button"
          onClick={() => {
            set([]);
            play(!playing);
          }}
        >
          {playing ? (
            <>
              <Pencil size={14} />
              편집
            </>
          ) : (
            <>
              <Play size={14} />
              선택지 재생
            </>
          )}
        </button>
        {playing && path.length ? (
          <>
            <button
              aria-label="이전 대사"
              onClick={() => back(path.length - 1)}
            >
              <ArrowLeft size={15} />
            </button>
            <button aria-label="처음부터 재생" onClick={() => back(0)}>
              <RotateCcw size={15} />
            </button>
          </>
        ) : null}
        {scene?.choice ? (
          <small>실행 중 · {scene.choice === 1 ? "속도" : "파동"}</small>
        ) : null}
      </div>
      {playing ? (
        <div className="ade-story-player" key={path.join(".")}>
          {steps.map(({ line, move }, i) => (
            <button key={line.id} onClick={() => back(i)}>
              {move.caption}
            </button>
          ))}
          {line ? (
            <>
              <strong>{line.body}</strong>
              {line.choices.map((c, i) => (
                <button key={i} onClick={() => set([...path, i])}>
                  {c.caption}
                </button>
              ))}
            </>
          ) : choice ? (
            <>
              <output aria-label="대화 결과">
                {result} +{Math.round(design.shift * 100)}%
              </output>
              {scene?.state === "playing" &&
              !scene.choice &&
              !scene.automatic ? (
                <button
                  className="ade-primary"
                  disabled={disabled}
                  onClick={() => void send({ op: "choose", choice })}
                >
                  실행에 반영
                </button>
              ) : null}
            </>
          ) : null}
        </div>
      ) : (
        <>
          {lines.length > 1 ? (
            <Diagram
              label="대화 경로"
              current={current.id}
              choose={choose}
              nodes={lines.map((n) => ({
                id: n.id,
                title: title(n),
                detail: n.choices.map((o) => o.caption).join(" · "),
              }))}
              links={links}
            />
          ) : null}
          <fieldset disabled={disabled} key={current.id}>
            <TextEntry
              label="대사"
              lines={2}
              limit={300}
              value={current.body}
              save={(body) => update({ body })}
              report={report}
            />
            {current.choices.map((c, i) => (
              <div className="ade-story-choice" key={i}>
                <TextEntry
                  label={"선택지 " + (i + 1)}
                  limit={80}
                  value={c.caption}
                  report={report}
                  save={(caption) =>
                    update({ choices: modify(i, "caption", caption) })
                  }
                />
                <div className="ade-row">
                  <select
                    value={c.to}
                    aria-label={"이동 " + (i + 1)}
                    onChange={(e) =>
                      run(() => connect(i, e.currentTarget.value))
                    }
                  >
                    {Object.entries(names).map(([key, name]) => (
                      <option key={key} value={key}>
                        {name}
                      </option>
                    ))}
                    {lines
                      .filter((n) => n !== current)
                      .map((n) => (
                        <option key={n.id} value={n.id}>
                          {title(n)}
                        </option>
                      ))}
                    {lines.length < 24 ? (
                      <option value="+">＋ 다음 대사</option>
                    ) : null}
                  </select>
                  {current.choices.length > 1 ? (
                    <button
                      aria-label={"선택지 삭제 " + (i + 1)}
                      onClick={() =>
                        run(() =>
                          update({
                            choices: current.choices.filter((_, j) => j !== i),
                          }),
                        )
                      }
                    >
                      <X size={14} />
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
            <div className="ade-row">
              <button
                aria-label="선택지 추가"
                disabled={current.choices.length >= 4}
                onClick={() =>
                  run(() =>
                    update({
                      choices: [
                        ...current.choices,
                        { caption: "새 선택지", to: "$1" },
                      ],
                    }),
                  )
                }
              >
                <Plus size={16} />
              </button>
              {lines[0] !== current ? (
                <button
                  aria-label="장면 삭제"
                  onClick={() =>
                    run(() => {
                      const to = current.choices[0].to;
                      change(
                        lines
                          .filter((n) => n !== current)
                          .map((n) => ({
                            ...n,
                            choices: n.choices.map((c) =>
                              c.to === current.id ? { ...c, to } : c,
                            ),
                          })),
                        lines[0].id,
                      );
                    })
                  }
                >
                  <Trash2 size={15} />
                </button>
              ) : null}
            </div>
            <Slider
              label="보너스"
              value={design.shift}
              min={0}
              max={1}
              step={0.01}
              report={report}
              onCommit={(shift) => run(() => save({ shift }))}
            />
          </fieldset>
        </>
      )}
    </div>
  );
}
