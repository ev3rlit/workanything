import { useState } from "react";
import { ArrowUpRight, RotateCcw } from "lucide-react";
import { revealObject } from "../../objectSearch";
import type { SurfaceProps } from "../types";
import {
  ade,
  assertExecution,
  block,
  canonical,
  commit,
  configure,
  edges,
  errorText,
  link,
  nextPosition,
} from "../model";
import { referenceIndex } from "../versions";
import { Guard, Select } from "../widgets";
import { RuleBook } from "../decisions/RuleBook";
import { conceptHashes, conceptPrompts, concepts } from "./concepts";
import { allowedAsset, reference } from "../assets";
import { prepare } from "../operation";
import { defaultDesign, designSchema, type Design } from "./garden";
import { books, fields, tableFor, type Book } from "./decisions";
import { LevelEditor } from "./LevelEditor";
import { StoryEditor } from "./StoryEditor";
import type { Source } from "./binding";
import type { Control, EditorState } from "../channels/contracts";

const behavior = { hunt: "추적", guard: "정원 지키기", evade: "후퇴" };
const objectives = { both: "별빛 + 정화", light: "별빛 모으기", echo: "정화" };
type Props = {
  props: SurfaceProps;
  source: Source;
  snapshot?: EditorState;
  mode: Book | "story" | "assets" | "level";
  send: (action: Control) => Promise<boolean>;
};
export function Designer({ source, props, snapshot, mode, send }: Props) {
  const { session, object, objects, readOnly, report } = props;
  const { design: d } = source;
  const [filter, search] = useState("");
  function checked() {
    if (readOnly) throw Error("편집기 연결을 확인하세요.");
    const game = assertExecution(session, object.id);
    const live = ade(game);
    if (
      canonical(designSchema.parse(live?.design ?? defaultDesign)) !==
      canonical(d)
    )
      throw Error("설계 원본이 바뀌었습니다.");
    return game;
  }
  function save(patch: Partial<Design>) {
    checked();
    const next = designSchema.parse({ ...d, ...patch });
    if (canonical(next) !== canonical(d))
      commit(session, [], () =>
        configure(session, object.id, { design: next }),
      );
    report("");
  }
  function run(patch: Partial<Design>) {
    try {
      save(patch);
    } catch (error) {
      report(errorText(error));
    }
  }
  const shared = {
    design: d,
    disabled: readOnly,
    scene: snapshot,
    save,
    report,
  };
  if (mode === "level") return <LevelEditor {...shared} />;
  if (mode === "story") return <StoryEditor {...shared} send={send} />;
  const connections = edges(objects);
  async function derive(concept: number) {
    checked();
    const { check } = prepare(props);
    const next = designSchema.parse({ ...d, concept });
    const digest = conceptHashes[concept];
    // Pin only the chosen original. Older documents still resolve their
    // bundled index, and opening the gallery never imports a file.
    const file = await allowedAsset(session, concepts[concept].src);
    check();
    const asset = await reference(
      session,
      object.id,
      props.projectId,
      file,
      "concept-" + digest.slice(0, 16) + ".png",
      true,
      digest,
    );
    const { owner: game, all } = check();
    const p = nextPosition(game, all, 640, 510);
    const art = block(
      "art",
      p.x,
      p.y,
      p.z,
      {
        concept,
        kind: "character",
        asset,
        prompt: conceptPrompts[concept],
        palette: next.palette,
        at: Date.now(),
      },
      "루미 · " + concepts[concept].name,
    );
    const q = nextPosition(art, [...all, art], 640, 510);
    const model = block(
      "model",
      q.x,
      q.y,
      q.z,
      { sourceId: art.id, design: next, at: Date.now() },
      "루미 · 3D",
    );
    const items = [
      art,
      model,
      link(art, model, "transform"),
      link(model, game, "depends"),
    ];
    const plan = [...referenceIndex(all).values()].find(
      (o) => o.kind === "markdown" && o.title === "달빛 정원 · 기획서",
    );
    if (plan) items.push(link(plan, art, "reference"));
    commit(session, items, () =>
      configure(session, game.id, { design: next, modelId: model.id }),
    );
    revealObject(model.id, true);
  }
  if (mode === "assets") {
    const visible = referenceIndex(
      objects.filter((o) => !o.data.private && !o.data.hidden),
    );
    const list = [...visible.values()].filter(
      (o) =>
        ([
          "image",
          "file",
          "audio",
          "video",
          "table",
          "code",
          "shader",
          "ide-file",
        ].includes(o.kind) ||
          ["art", "model"].includes(ade(o)?.tool ?? "")) &&
        o.title.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase()),
    );
    return (
      <>
        <div className="garden-concepts">
          {concepts.map((c, i) => (
            <button
              key={c.name}
              aria-pressed={d.concept === i}
              disabled={readOnly}
              onClick={() => run({ concept: i })}
            >
              <img alt={c.name} src={c.src} />
              {c.name}
            </button>
          ))}
        </div>
        <Guard
          run={() => derive(d.concept)}
          disabled={readOnly}
          primary
          report={report}
        >
          시안 → 3D · 게임 연결
        </Guard>
        <details>
          <summary>생성 조건</summary>
          <p>{conceptPrompts[d.concept]}</p>
        </details>
        <input
          type="search"
          aria-label="에셋 검색"
          value={filter}
          placeholder="에셋 검색"
          onChange={(e) => search(e.target.value)}
        />
        {list.map((o) => {
          const links = connections.filter(
            (c) =>
              visible.has(c.id) &&
              visible.has(c.from) &&
              visible.has(c.to) &&
              (c.from === o.id || c.to === o.id),
          );
          return (
            <details key={o.id} data-asset={o.id}>
              <summary>
                {o.title} · {links.length}
              </summary>
              <button onClick={() => revealObject(o.id, true)}>
                <ArrowUpRight size={14} />
                원본
              </button>
              {links.map((c) => {
                const asset = visible.get(c.from === o.id ? c.to : c.from);
                return asset ? (
                  <button
                    key={c.id}
                    onClick={() => revealObject(asset.id, true)}
                  >
                    {c.from === o.id ? "→" : "←"} {asset.title}
                  </button>
                ) : null;
              })}
            </details>
          );
        })}
      </>
    );
  }

  const { name, labels } = books[mode];
  const table = tableFor(mode, d);
  const observation =
    snapshot && ["playing", "paused", "ended"].includes(snapshot.state)
      ? snapshot.observations?.[mode]
      : undefined;
  const names: Record<string, string> = labels;
  const clear = { ...d.machines, [mode]: null };
  return (
    <div className="garden-rules">
      <div className="ade-row">
        {mode === "behavior" ? (
          <Select
            name="기본 행동"
            choices={behavior}
            value={d.behavior}
            disabled={readOnly}
            change={(value) => run({ behavior: value, machines: clear })}
          />
        ) : null}
        {mode === "quest" ? (
          <Select
            name="기본 목표"
            choices={objectives}
            value={d.objective}
            disabled={readOnly}
            change={(objective) => run({ objective, machines: clear })}
          />
        ) : null}
        {observation ? (
          <output
            aria-label="현재 상태"
            data-action={observation.choice.action}
          >
            {names[observation.choice.action]}
          </output>
        ) : null}
        {d.machines?.[mode] ? (
          <button
            title="기본 규칙으로"
            aria-label="기본 규칙으로"
            disabled={readOnly}
            onClick={() => run({ machines: clear })}
          >
            <RotateCcw size={15} />
          </button>
        ) : null}
      </div>
      <RuleBook
        key={mode}
        title={name}
        fields={fields[mode]}
        labels={labels}
        table={table}
        allowFrom
        choice={observation?.choice}
        previous={observation?.previous}
        values={observation?.values}
        disabled={readOnly}
        report={report}
        apply={(value) => save({ machines: { ...d.machines, [mode]: value } })}
      />
    </div>
  );
}
