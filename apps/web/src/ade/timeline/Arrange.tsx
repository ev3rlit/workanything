import { Trash2 } from "lucide-react";
import { TextEntry } from "../workbench";
import {
  chooseSection,
  stale,
  stamp,
  type Mix,
  type Score,
  type Section,
  type Listen,
} from "./score";
import { mediaOf } from "./Stage";
import { Field } from "./Editor";
import type { Playback } from "./playback";
import { errorText } from "../model";
export function Arrange({
  data,
  section,
  side,
  choose,
  save,
  player,
  disabled,
  report,
}: {
  data: Score;
  section: Section;
  side: "A" | "B";
  choose: (v?: Listen) => void;
  save: (next: Score) => void;
  player: Playback;
  disabled: boolean;
  report: (s: string) => void;
}) {
  const old = stale(data, section);
  function update(patch: Partial<Section>) {
    save({
      ...data,
      sections: data.sections.map((s) =>
        s === section ? { ...s, ...patch } : s,
      ),
    });
  }
  function mix(row: Mix, patch: Partial<Mix>) {
    update({
      edits: section.edits.map((s) => (s === row ? { ...s, ...patch } : s)),
    });
  }
  function act(run: () => void) {
    try {
      run();
    } catch (e) {
      report(errorText(e));
    }
  }
  return (
    <div className="ade-film-mix">
      <header>
        <TextEntry
          value={section.title}
          save={(title) => update({ title })}
          disabled={disabled}
          label="편곡 이름"
          report={report}
          limit={140}
        />
        <time>
          {stamp(section.start)} – {stamp(section.end)}
        </time>
        <div className="ade-film-tabs">
          {(["A", "B"] as const).map((v) => (
            <button
              aria-pressed={v === side}
              key={v}
              onClick={() => choose({ id: section.id, side: v })}
            >
              {v === "A" ? "A 원곡" : "B 편곡"}
            </button>
          ))}
        </div>
      </header>
      {old ? (
        <small role="status">
          원곡 변경 · 이 분기는 이전 버전을 재생합니다.
        </small>
      ) : null}
      {section.edits.map((row) => {
        const clip = section.original.find((c) => c.id === row.clip)!;
        const source = data.sources.find((s) => s.id === clip.source)!;
        const title = mediaOf(source, player.media).title;
        const lock = disabled || side === "A";
        return (
          <div className="ade-voice" key={row.clip}>
            <span>
              <strong title={title}>{title}</strong>
              <time>{stamp(clip.at)}</time>
            </span>
            <Field
              title="편곡 음량"
              min={0}
              max={2}
              step={0.01}
              value={side === "B" ? row.volume : clip.volume}
              disabled={lock}
              onChange={(volume) => mix(row, { volume })}
              report={report}
            />
            <Field
              title="반복 수"
              min={1}
              max={8}
              value={side === "B" ? row.repeat : 1}
              disabled={lock}
              onChange={(repeat) => mix(row, { repeat })}
              report={report}
            />
            <label>
              <input
                aria-label="편곡 역재생"
                disabled={lock}
                type="checkbox"
                checked={side === "B" ? row.reverse : clip.reverse}
                onChange={(e) =>
                  act(() => mix(row, { reverse: e.target.checked }))
                }
              />
              역재생
            </label>
            <label>
              <input
                aria-label="편곡 음소거"
                disabled={lock}
                type="checkbox"
                checked={side === "B" && row.muted}
                onChange={(e) =>
                  act(() => mix(row, { muted: e.target.checked }))
                }
              />
              음소거
            </label>
          </div>
        );
      })}
      <footer>
        <button
          title="분기 삭제"
          aria-label="분기 삭제"
          disabled={disabled}
          onClick={() =>
            act(() => {
              save({
                ...data,
                sections: data.sections.filter((s) => s !== section),
              });
              choose();
            })
          }
        >
          <Trash2 size={15} />
        </button>
        <button
          className="ade-primary"
          disabled={disabled || (!section.active && (old || side === "A"))}
          onClick={() =>
            act(() => {
              save(chooseSection(data, section.id, !section.active));
              choose();
            })
          }
        >
          {section.active ? "채택 취소" : "B 채택"}
        </button>
      </footer>
    </div>
  );
}
