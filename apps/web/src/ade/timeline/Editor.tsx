import { useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, AudioLines, Trash2, X } from "lucide-react";
import { TextEntry } from "../workbench";
import { errorText } from "../model";
import {
  length,
  editRange,
  positions,
  range,
  type Score,
  type Sound,
  type Source,
  type Shot,
  type Span,
} from "./score";
import { mediaOf } from "./Stage";
import type { Playback } from "./playback";
type Props = {
  data: Score;
  player: Playback;
  report: (s: string) => void;
  disabled: boolean;
  save: (next: Score) => void;
  selected: string;
  select: (id: string) => void;
  region?: Span;
  mark: (s?: Span) => void;
  arrange: () => void;
  extract: (v: Source) => void;
};
export function Field({
  title,
  value,
  disabled,
  min = 0,
  max = 300000,
  step = 1,
  onChange,
  report,
}: {
  title: string;
  value: number;
  disabled?: boolean;
  min?: number;
  max?: number;
  step?: number;
  onChange: (n: number) => void;
  report: (s: string) => void;
}) {
  const [draft, edit] = useState<{ base: number; text: string }>();
  function apply() {
    if (!draft || disabled) return;
    try {
      if (draft.base !== value)
        throw Error("편집 중 값이 변경되었습니다. Esc로 새로 읽으세요.");
      const v = Number(draft.text);
      if (
        !draft.text ||
        !Number.isFinite(v) ||
        v < min ||
        v > max ||
        (step === 1 && !Number.isInteger(v))
      )
        throw Error(title + " · " + min + " ~ " + max);
      if (v !== value) onChange(v);
      edit(undefined);
      report("");
    } catch (e) {
      report(errorText(e));
    }
  }
  return (
    <label>
      {title}
      <input
        type="number"
        aria-label={title}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        value={draft?.text ?? value}
        data-editor-escape={draft ? "draft" : undefined}
        onChange={(e) =>
          edit({ base: draft?.base ?? value, text: e.target.value })
        }
        onBlur={apply}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            apply();
          }
          if (e.key === "Escape" && draft) {
            e.preventDefault();
            e.stopPropagation();
            edit(undefined);
            report("");
          }
        }}
      />
    </label>
  );
}
function Head({
  children,
  title,
  close,
}: {
  children: ReactNode;
  title: string;
  close: () => void;
}) {
  return (
    <header>
      <strong title={title}>{title}</strong>
      {children}
      <button title="접기" aria-label="접기" onClick={close}>
        <X size={15} />
      </button>
    </header>
  );
}
export function Inspector(props: Props) {
  const {
    selected,
    data,
    player,
    report,
    save,
    select,
    disabled,
    region,
    mark,
    arrange,
    extract,
  } = props;
  const sound = data.sounds.find((c) => c.id === selected);
  const index = data.shots.findIndex((c) => c.id === selected);
  const shot = data.shots[index];
  const item = sound ?? shot;
  const source = data.sources.find((s) => s.id === item?.source);
  if (!item || !source) return null;
  const title = mediaOf(source, player.media).title;
  const close = () => select("");
  function commit(run: () => void) {
    try {
      run();
    } catch (e) {
      report(errorText(e));
    }
  }
  const change = (values: Partial<Sound>) =>
    save({
      ...data,
      sounds: data.sounds.map((s) => (s === sound ? { ...s, ...values } : s)),
    });
  const cue = (values: Partial<Shot>) =>
    save({
      ...data,
      shots: data.shots.map((s) => (s === shot ? { ...s, ...values } : s)),
    });
  const move = (by: number) =>
    commit(() => {
      const shots = data.shots.slice();
      shots.splice(index, 1);
      shots.splice(index + by, 0, shot);
      save({ ...data, shots });
      player.seek(positions(shots)[index + by].start);
    });
  const action = (op: "split" | "trim" | "cut") =>
    commit(() => {
      const next = editRange(
        data,
        selected,
        op,
        op === "split" ? { start: player.time, end: player.time } : region!,
      );
      save(next);
      mark(undefined);
      if (!next.sounds.some((o) => o.id === selected)) close();
    });
  const remove = () =>
    commit(() => {
      save({
        ...data,
        sounds: data.sounds.filter((o) => o !== sound),
        shots: data.shots.filter((o) => o !== shot),
      });
      close();
    });
  return (
    <aside className="ade-clip-settings">
      <Head title={title} close={close}>
        <button
          disabled={disabled}
          onClick={remove}
          title="클립 삭제"
          aria-label="클립 삭제"
        >
          <Trash2 size={14} />
        </button>
      </Head>
      {sound ? (
        <>
          <div className="ade-clip-fields">
            <Field
              title="구간 시작 (ms)"
              value={region?.start ?? sound.at}
              min={sound.at}
              max={(region?.end ?? range(sound).end) - 20}
              onChange={(start) => {
                mark({ start, end: region?.end ?? range(sound).end });
                player.seek(start);
              }}
              report={report}
            />
            <Field
              title="구간 끝 (ms)"
              value={region?.end ?? range(sound).end}
              min={(region?.start ?? sound.at) + 20}
              max={range(sound).end}
              onChange={(end) =>
                mark({ start: region?.start ?? sound.at, end })
              }
              report={report}
            />
          </div>
          <div className="ade-cue-actions">
            {region ? (
              <>
                <button disabled={disabled} onClick={() => action("trim")}>
                  구간만 남기기
                </button>
                <button disabled={disabled} onClick={() => action("cut")}>
                  구간 삭제
                </button>
                <button disabled={disabled} onClick={arrange}>
                  편곡 분기
                </button>
              </>
            ) : (
              <button
                disabled={
                  disabled ||
                  player.time < sound.at + 20 ||
                  player.time > range(sound).end - 20
                }
                onClick={() => action("split")}
              >
                여기서 분할
              </button>
            )}
          </div>
          <div className="ade-clip-fields">
            <Field
              title="배치 (ms)"
              disabled={disabled}
              max={300000 - length(sound)}
              value={sound.at}
              onChange={(at) => {
                change({ at });
                mark(undefined);
              }}
              report={report}
            />
            <Field
              title="음량"
              disabled={disabled}
              max={2}
              step={0.01}
              value={sound.volume}
              onChange={(volume) => change({ volume })}
              report={report}
            />
            <Field
              title="페이드 인 (ms)"
              disabled={disabled}
              max={length(sound) - sound.fadeOut}
              value={sound.fadeIn}
              onChange={(fadeIn) => change({ fadeIn })}
              report={report}
            />
            <Field
              title="페이드 아웃 (ms)"
              disabled={disabled}
              max={length(sound) - sound.fadeIn}
              value={sound.fadeOut}
              onChange={(fadeOut) => change({ fadeOut })}
              report={report}
            />
          </div>
          <label>
            <input
              aria-label="역재생"
              type="checkbox"
              disabled={disabled}
              checked={sound.reverse}
              onChange={(e) =>
                commit(() => change({ reverse: e.target.checked }))
              }
            />
            역재생
          </label>
        </>
      ) : (
        <>
          <TextEntry
            value={shot.title}
            label="장면 이름"
            disabled={disabled}
            save={(title) => cue({ title })}
            limit={140}
            report={report}
          />
          <TextEntry
            value={shot.note}
            label="연출 메모"
            placeholder="연출 메모"
            disabled={disabled}
            save={(note) => cue({ note })}
            lines={2}
            limit={1200}
            report={report}
          />
          <div className="ade-clip-fields">
            {source.kind === "image" ? (
              <Field
                title="표시 시간 (ms)"
                disabled={disabled}
                min={40}
                value={length(shot)}
                onChange={(to) => cue({ from: 0, to })}
                report={report}
              />
            ) : (
              <>
                <Field
                  title="시작 (ms)"
                  disabled={disabled}
                  value={shot.from}
                  max={shot.to - 40}
                  report={report}
                  onChange={(from) => cue({ from })}
                />
                <Field
                  title="끝 (ms)"
                  disabled={disabled}
                  min={shot.from + 40}
                  value={shot.to}
                  max={source.duration}
                  report={report}
                  onChange={(to) => cue({ to })}
                />
              </>
            )}
          </div>
          <div className="ade-cue-actions">
            <button
              title="앞으로"
              aria-label="앞으로"
              disabled={disabled || !index}
              onClick={() => move(-1)}
            >
              <ArrowLeft size={15} />
            </button>
            <button
              title="뒤로"
              aria-label="뒤로"
              disabled={disabled || index === data.shots.length - 1}
              onClick={() => move(1)}
            >
              <ArrowRight size={15} />
            </button>
            {source.kind === "video" ? (
              <button
                disabled={disabled}
                title="영상에서 음원 추출"
                aria-label="영상에서 음원 추출"
                onClick={() => extract(source)}
              >
                <AudioLines size={15} />
              </button>
            ) : null}
          </div>
        </>
      )}
    </aside>
  );
}
export function Board({
  data,
  player,
  selected,
  select,
}: Pick<Props, "data" | "player" | "selected" | "select">) {
  const items = positions(data.shots);
  const i = items.findIndex((s) => s.id === selected);
  function go(index: number) {
    const shot = items[index];
    if (shot) {
      select(shot.id);
      player.seek(shot.start);
    }
  }
  return (
    <div
      className="ade-film-board"
      onKeyDown={(e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          e.preventDefault();
          const next = i + (e.key === "ArrowRight" ? 1 : -1);
          go(next);
          e.currentTarget.querySelectorAll("button")[next]?.focus();
        }
      }}
    >
      {items.map((s, i) => {
        const m = mediaOf(
          data.sources.find((o) => o.id === s.source)!,
          player.media,
        );
        return (
          <button
            key={s.id}
            aria-label={s.title + " 스토리보드"}
            aria-current={s.id === player.frame?.id}
            aria-pressed={selected === s.id}
            onClick={() => go(i)}
          >
            {m.preview ? (
              <img src={m.preview} draggable={false} alt="" />
            ) : null}
            <span>
              <small>{String(i + 1).padStart(2, "0")}</small>
              <strong>{s.title}</strong>
              <time>{length(s) / 1000} s</time>
            </span>
            {s.note ? <p>{s.note}</p> : null}
          </button>
        );
      })}
    </div>
  );
}
