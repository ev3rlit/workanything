import { useEffect, useRef, useSyncExternalStore } from "react";
import { Download, Play, RotateCcw, Square, Upload } from "lucide-react";
import type { CanvasObject, DocumentSession } from "../../document";
import { ade, download, errorText } from "../model";
import {
  initialLevelSource,
  readSource,
  saveSource,
  levelRun,
  customSource,
} from "./source";

type Props = { session: DocumentSession; item: CanvasObject };

export function LevelRun({ session, item }: Props) {
  const data = ade(item)!;
  const exec = levelRun(session, item.id);
  const run = useSyncExternalStore(exec.watch, exec.read);
  let snapshot: string;
  try {
    snapshot = customSource(data)
      ? JSON.stringify(readSource(data.levelSource))
      : "";
  } catch {
    return null;
  }
  const running = !run.stopped && (!snapshot || run.source === snapshot);
  const label = running ? "레벨 정지" : "레벨 실행";
  return (
    <button
      title={label}
      aria-label={label}
      onClick={() => (running ? exec.set("", true) : exec.set(snapshot))}
    >
      {running ? <Square size={15} /> : <Play size={16} />}
    </button>
  );
}

export function LevelFiles({
  session,
  item,
  close,
  report,
}: Props & { close: () => void; report: (message: string) => void }) {
  const upload = useRef<HTMLInputElement>(null);
  const original = useRef("");
  const pending = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => pending.current?.abort(), [session, item.id]);
  const data = ade(item)!;
  const locked = !!item.data.locked || session.viewOnly || !session.editable;
  function snapshot() {
    return JSON.stringify(readSource(data.levelSource));
  }
  async function load(file: File) {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const { signal } = controller;
    try {
      if (file.size > 1000000) throw Error("파일은 1 MB 이내여야 합니다.");
      const base = original.current;
      const source = readSource(JSON.parse(await file.text()));
      // Check syntax without granting execution to an imported file.
      const { compileScene } = await import("../compute");
      await compileScene(source.files, signal);
      if (!signal.aborted) saveSource(session, item.id, base, source);
    } catch (error) {
      if (!signal.aborted) report(errorText(error));
    }
  }
  return (
    <>
      <button
        onClick={() => {
          close();
          try {
            download("harbor.source.json", snapshot());
          } catch (error) {
            report(errorText(error));
          }
        }}
      >
        <Download size={15} /> 소스 내려받기
      </button>
      <input
        hidden
        type="file"
        accept=".json"
        ref={upload}
        aria-label="레벨 소스 파일"
        disabled={locked}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void load(file);
        }}
      />
      <button
        disabled={locked}
        onClick={() => {
          close();
          report("");
          try {
            original.current = snapshot();
            upload.current?.click();
          } catch (error) {
            report(errorText(error));
          }
        }}
      >
        <Upload size={15} /> 소스 가져오기
      </button>
      {customSource(data) && (
        <button
          disabled={locked}
          onClick={() => {
            close();
            report("");
            pending.current?.abort();
            try {
              saveSource(session, item.id, snapshot(), initialLevelSource());
            } catch (error) {
              report(errorText(error));
            }
          }}
        >
          <RotateCcw size={15} /> 기본 소스로 되돌리기
        </button>
      )}
    </>
  );
}
