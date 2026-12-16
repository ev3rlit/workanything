import { useState, useRef, useMemo, useEffect } from "react";
import {
  Download,
  Film,
  FolderPlus,
  Plus,
  RefreshCw,
  Square,
} from "lucide-react";
import { download, errorText } from "../model";
import { Workspace } from "../workbench";
import type { SurfaceProps } from "../types";
import type { CanvasObject } from "../../document";
import {
  blank,
  createSection,
  duration,
  positions,
  sequence,
  stale,
  type Score,
  type Listen,
  type Span,
  type Source,
} from "./score";
import { inputs, insert, save } from "./media";
import { renderAudio } from "./audio";
import { usePlayback } from "./playback";
import { Bar, Stage, mediaOf } from "./Stage";
import { Tracks } from "./Tracks";
import { Board, Inspector } from "./Editor";
import { Arrange } from "./Arrange";
import "./timeline.css";
const modes = { edit: "타임라인", board: "스토리보드", mix: "편곡" };
export default function Timeline(props: SurfaceProps) {
  const {
    data,
    active,
    editing,
    readOnly,
    session,
    object,
    report,
    focusButton,
  } = props;
  const parsed = useMemo(() => {
    try {
      return { score: sequence(data.score) };
    } catch (e) {
      return { score: blank, issue: errorText(e) };
    }
  }, [data.score]);
  const score = parsed.score;
  const [mode, change] = useState<keyof typeof modes>("edit");
  const [loop, repeat] = useState(false);
  const [selection, pick] = useState("");
  const [selectedSpan, mark] = useState<Span>();
  const [audition, hear] = useState<Listen>();
  const [busy, setBusy] = useState(false);
  const [show, display] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const work = useRef<AbortController | undefined>(undefined);
  const selected =
    [...score.shots, ...score.sounds].find((c) => c.id === selection)?.id ?? "";
  const region =
    selected && selectedSpan && selectedSpan.end <= duration(score)
      ? selectedSpan
      : undefined;
  const section =
    mode === "mix"
      ? (score.sections.find((s) => s.id === audition?.id) ??
        score.sections.at(-1))
      : undefined;
  const listen = section
    ? { id: section.id, side: audition?.side ?? "B" }
    : undefined;
  const player = usePlayback(
    props,
    score,
    listen,
    loop
      ? (section ?? region ?? { start: 0, end: duration(score) })
      : undefined,
  );
  const choices = useMemo(
    () => (editing ? inputs(props) : []),
    [editing, props.objects, object.id],
  );
  const disabled = readOnly || !active || busy;
  const old = score.sections.some((s) => s.active && stale(score, s));
  const stop = player.stop;
  useEffect(
    () => () => {
      work.current?.abort();
      stop();
    },
    [object.id, session, editing, active, readOnly, stop],
  );
  useEffect(() => {
    if (!editing) display(false);
  }, [editing]);
  function select(id: string) {
    mark(undefined);
    pick(id);
  }
  function go(next: keyof typeof modes) {
    change(next);
    display(false);
    stop();
    report("");
    if (next === "mix") {
      const s =
        score.sections.find((s) => s.id === audition?.id) ??
        score.sections.at(-1);
      if (s) {
        player.seek(s.start);
        repeat(true);
      }
    } else {
      if (mode === "mix") repeat(false);
      if (next === "board" && !score.shots.some((c) => c.id === selected))
        select(player.frame?.id ?? score.shots[0]?.id ?? "");
    }
  }
  function put(next: Score) {
    save(props, next);
  }
  function arrange() {
    if (!region) return;
    try {
      const section = createSection(
        score,
        region,
        "편곡 " + (score.sections.length + 1),
      );
      put({ ...score, sections: [...score.sections, section] });
      select("");
      hear({ id: section.id, side: "B" });
      repeat(true);
      player.seek(section.start);
      change("mix");
    } catch (e) {
      report(errorText(e));
    }
  }
  async function run(action: (signal: AbortSignal) => Promise<void>) {
    if (work.current || !active || !editing) return;
    const check = new AbortController();
    work.current = check;
    setBusy(true);
    report("");
    stop();
    display(false);
    try {
      await action(check.signal);
    } catch (e) {
      if (!check.signal.aborted) report(errorText(e));
    } finally {
      if (work.current === check) {
        work.current = undefined;
        setBusy(false);
      }
    }
  }
  function add(input: File | CanvasObject | Source, extract = false) {
    if (disabled) return;
    void run(async (signal) => {
      const at = extract
        ? (positions(score.shots).find((s) => s.id === selected)?.start ?? 0)
        : player.time;
      const id = await insert(props, score, input, at, signal, extract);
      if (signal.aborted) return;
      if (
        mode !== "board" ||
        extract ||
        (input instanceof File && input.type.startsWith("audio"))
      )
        change("edit");
      select(id);
    });
  }
  function output() {
    void run(async (signal) => {
      const blob = await renderAudio(
        score,
        player.media!,
        player.gain,
        signal,
        listen,
      );
      signal.throwIfAborted();
      download("mix" + (listen ? "-" + listen.side : "") + ".wav", blob);
    });
  }
  if (parsed.issue)
    return (
      <div role="alert" className="ade-error">
        {parsed.issue}
      </div>
    );
  if (!editing)
    return (
      <div className="ade-film-preview">
        <Stage player={player} score={score} report={report} />
        {!player.span ? <strong>{object.title}</strong> : null}
      </div>
    );
  const hasSources = !!(choices.length || score.sources.length);
  const upload = (text?: string) => (
    <button
      aria-label="미디어 추가"
      title="미디어 추가"
      disabled={disabled}
      onClick={() => file.current?.click()}
    >
      <FolderPlus size={17} />
      {text}
    </button>
  );
  const error =
    player.error || (old ? "원곡이 바뀌어 채택한 편곡이 중지되었습니다." : "");
  const inspect = selected && !section && (
    <Inspector
      key={selected}
      data={score}
      {...{ player, report, select, selected, region, mark, arrange, disabled }}
      save={put}
      extract={(s) => add(s, true)}
    />
  );
  return (
    <div
      className="ade-film"
      tabIndex={0}
      data-ade-autofocus
      role="group"
      aria-label="타임라인 편집"
      data-playing={player.playing}
      data-ready={!!player.media}
      onKeyDown={(e) => {
        const node = e.target as HTMLElement;
        if (
          e.code === "Space" &&
          !e.repeat &&
          !node.closest("button,input,select,textarea,[contenteditable]")
        ) {
          e.preventDefault();
          void player.toggle();
        }
        if (e.key === "Escape" && show) {
          e.preventDefault();
          e.stopPropagation();
          display(false);
        }
      }}
      onDragOver={(e) => {
        if (!disabled && e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      onDrop={(e) => {
        if (disabled || !e.dataTransfer.files.length) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.dataTransfer.files.length > 1) {
          report("한 번에 파일 하나를 넣으세요.");
          return;
        }
        add(e.dataTransfer.files[0]);
      }}
    >
      <input
        type="file"
        hidden
        aria-label="미디어 파일"
        accept="audio/*,video/*,image/png,image/jpeg,image/webp,image/gif,image/avif"
        ref={file}
        disabled={disabled}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) add(f);
        }}
      />
      <Workspace<string>
        name="미디어 작업"
        choices={
          score.sections.length
            ? modes
            : { edit: modes.edit, board: modes.board }
        }
        mode={mode === "mix" && !section ? "edit" : mode}
        onChange={(v) => go(v as keyof typeof modes)}
        disabled={busy}
      >
        {busy ? (
          <button
            title="작업 중단"
            aria-label="작업 중단"
            onClick={() => work.current?.abort()}
          >
            <Square size={14} />
          </button>
        ) : section && score.sections.length > 1 ? (
          <select
            aria-label="편곡 선택"
            value={section.id}
            onChange={(e) => {
              const s = score.sections.find((s) => s.id === e.target.value)!;
              player.seek(s.start);
              hear({ id: s.id, side: "B" });
            }}
          >
            {score.sections.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
                {s.active ? " ✓" : ""}
              </option>
            ))}
          </select>
        ) : !section ? (
          <>
            {player.span ? upload() : null}
            {hasSources ? (
              <button
                title="캔버스와 사용한 자료"
                aria-label="자료에서 추가"
                aria-expanded={show}
                disabled={disabled}
                onClick={() => display(!show)}
              >
                <Plus size={18} />
              </button>
            ) : null}
          </>
        ) : null}
        {score.sounds.length ? (
          <button
            disabled={disabled || !!player.error || !player.media}
            aria-label="WAV 저장"
            title="WAV 저장"
            onClick={output}
          >
            <Download size={16} />
          </button>
        ) : null}
        {focusButton}
      </Workspace>
      {show && !section ? (
        <div className="ade-cue-sources">
          {score.sources.length ? (
            <div>
              <small>사용한 자료</small>
              {score.sources.map((s) => (
                <button disabled={disabled} key={s.id} onClick={() => add(s)}>
                  {mediaOf(s, player.media).title}
                </button>
              ))}
            </div>
          ) : null}
          {choices.length ? (
            <div>
              <small>캔버스</small>
              {choices.map((o) => (
                <button disabled={disabled} key={o.id} onClick={() => add(o)}>
                  {o.title}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
      {error ? (
        <div role="alert" className="ade-error">
          {error}
          {player.issue ? (
            <button aria-label="다시 읽기" onClick={player.retry}>
              <RefreshCw size={14} />
            </button>
          ) : null}
        </div>
      ) : null}
      {busy || (!error && !player.media) ? (
        <progress aria-label="미디어 처리 중" />
      ) : null}
      <div className="ade-film-main">
        {section && listen ? (
          <Arrange
            data={score}
            section={section}
            side={listen.side}
            player={player}
            report={report}
            disabled={disabled}
            save={put}
            choose={(v) => {
              hear(v);
              if (!v) {
                go("edit");
                select("");
              }
            }}
          />
        ) : mode === "board" && score.shots.length ? (
          <Board data={score} {...{ player, selected, select }} />
        ) : (
          <Stage
            score={score}
            player={player}
            report={report}
            empty={readOnly ? <Film size={40} /> : upload("미디어 추가")}
          />
        )}
        {inspect}
      </div>
      {player.span ? <Bar player={player} loop={loop} change={repeat} /> : null}
      {mode !== "board" ? (
        <Tracks
          score={score}
          {...{ player, selected }}
          select={(id) => {
            if (section) go("edit");
            select(id);
          }}
          region={section ?? region}
          mark={mark}
        />
      ) : null}
    </div>
  );
}
