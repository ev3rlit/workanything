import { useEffect, useRef, useState } from "react";
import UiDesignQualityPanel, {
  type UiDesignQualityPanelProps,
} from "./UiDesignQualityPanel";
import { getPersonalTransfer, setPersonalTransfer } from "./personalStore";
import {
  UI_DESIGN_QUALITY_AXES,
  type UiDesignQualityNotes,
} from "./uiDesignQuality";

type SavedNotes = {
  format: "workanything.ui-quality-notes.v1";
  notes: UiDesignQualityNotes;
};
type NotesState = {
  notes: UiDesignQualityNotes;
  dirty: boolean;
  saving: boolean;
  saved: boolean;
  paused: boolean;
  error: string;
};
const format = "workanything.ui-quality-notes.v1" as const;
const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
// Different mounts of the same private scope also wait for an already dispatched write.
const queues = new Map<string, Promise<void>>();

/** Failed writes pause automatic saving; only an explicit retry resumes it. */
export function createUiQualityNotesWriter(
  key: string,
  initial: UiDesignQualityNotes,
  write: (key: string, value: SavedNotes) => Promise<void>,
  onState: (state: NotesState) => void,
  isCurrent: () => boolean = () => true,
) {
  let notes = structuredClone(initial),
    version = 0,
    savedVersion = 0,
    pending = 0,
    paused = false,
    error = "",
    active = true;
  const current = () => active && isCurrent();
  const snapshot = (): NotesState => ({
    notes: structuredClone(notes),
    dirty: version !== savedVersion,
    saving: pending > 0,
    saved: savedVersion > 0,
    paused,
    error,
  });
  const publish = () => {
    if (current()) onState(snapshot());
  };
  const save = (explicit: boolean) => {
    const saved = { format, notes: structuredClone(notes) },
      requestedVersion = version;
    pending++;
    publish();
    const task = (queues.get(key) ?? Promise.resolve()).then(async () => {
      try {
        if (!current() || (!explicit && paused)) return;
        await write(key, saved);
        if (!current()) return;
        savedVersion = requestedVersion;
        error = "";
        if (explicit) paused = version !== requestedVersion;
      } catch (reason) {
        if (current()) {
          paused = true;
          error = message(reason);
        }
      } finally {
        pending--;
        publish();
      }
    });
    queues.set(key, task);
    void task.then(() => {
      if (queues.get(key) === task) queues.delete(key);
    });
    return task;
  };
  return {
    snapshot,
    update(next: UiDesignQualityNotes) {
      if (!current()) return;
      notes = structuredClone(next);
      version++;
      publish();
      if (!paused) void save(false);
    },
    retry() {
      return current() && !pending ? save(true) : Promise.resolve();
    },
    dispose() {
      active = false;
    },
  };
}

function checkedNotes(value: unknown): UiDesignQualityNotes {
  const candidate = value as SavedNotes;
  if (
    candidate?.format !== format ||
    !candidate.notes ||
    typeof candidate.notes !== "object" ||
    Array.isArray(candidate.notes) ||
    Object.keys(candidate).some((key) => !["format", "notes"].includes(key)) ||
    Object.entries(candidate.notes).some(
      ([key, note]) =>
        !UI_DESIGN_QUALITY_AXES.some((axis) => axis.id === key) ||
        typeof note !== "string" ||
        note.length > 12000,
    )
  )
    throw Error(
      "개인 품질 메모 형식을 읽지 못했습니다. 기존 원문을 보존했습니다.",
    );
  return structuredClone(candidate.notes);
}
function downloadNotes(value: unknown, fileName: string) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function UiQualityReview(
  props: UiDesignQualityPanelProps & { scopeKey: string },
) {
  return <QualityReviewBody key={props.scopeKey} {...props} />;
}
function QualityReviewBody({
  scopeKey,
  ...props
}: UiDesignQualityPanelProps & { scopeKey: string }) {
  const [state, setState] = useState<NotesState>(),
    [loadError, setLoadError] = useState(""),
    [raw, setRaw] = useState<{ value: unknown }>(),
    [loadAttempt, setLoadAttempt] = useState(0);
  const writer = useRef<
      ReturnType<typeof createUiQualityNotesWriter> | undefined
    >(undefined),
    active = useRef(true);
  useEffect(() => {
    let live = true;
    active.current = true;
    setLoadError("");
    setRaw(undefined);
    setState(undefined);
    void (queues.get(scopeKey) ?? Promise.resolve())
      .then(() => getPersonalTransfer<unknown>(scopeKey))
      .then((value) => {
        if (!live) return;
        setRaw({ value });
        const notes = value === null ? {} : checkedNotes(value);
        const controller = createUiQualityNotesWriter(
          scopeKey,
          notes,
          setPersonalTransfer,
          setState,
          () => live && active.current && writer.current === controller,
        );
        writer.current = controller;
        setState(controller.snapshot());
      })
      .catch((reason) => {
        if (live) setLoadError(message(reason));
      });
    return () => {
      live = false;
      active.current = false;
      writer.current?.dispose();
      writer.current = undefined;
    };
  }, [scopeKey, loadAttempt]);
  return (
    <>
      <UiDesignQualityPanel
        {...props}
        notes={state?.notes ?? {}}
        disabled={props.disabled || !state}
        notesHint="평가 메모는 이 기기·계정·화면·요청에만 저장하며 공유 문서와 모델 요청에 포함하지 않습니다."
        onNotesChange={(notes) => {
          if (!props.disabled) writer.current?.update(notes);
        }}
      />
      {state ? (
        <>
          {state.error ? (
            <p className="field-error" role="alert">
              {state.error} 최신 입력은 이 화면에 유지했습니다. 저장을 다시
              시도하거나 JSON으로 내려받으세요.
            </p>
          ) : null}
          <p className="fine-print" role="status">
            {state.saving
              ? "품질 메모 저장 중…"
              : state.dirty
                ? "최신 품질 메모가 아직 저장되지 않았습니다."
                : state.saved
                  ? "최신 품질 메모를 저장했습니다."
                  : raw?.value === null
                    ? "품질 메모를 입력할 수 있습니다."
                    : "저장된 품질 메모를 불러왔습니다."}
          </p>
          <div className="pui-actions">
            {state.paused || (state.dirty && !state.saving) ? (
              <button
                className="secondary"
                disabled={props.disabled || state.saving}
                onClick={() => void writer.current?.retry()}
              >
                최신 메모 저장 다시 시도
              </button>
            ) : null}
            <button
              className="secondary"
              onClick={() =>
                downloadNotes(
                  {
                    format,
                    notes: writer.current?.snapshot().notes ?? state.notes,
                  },
                  "ui-quality-notes-latest.json",
                )
              }
            >
              최신 품질 메모 JSON 저장
            </button>
          </div>
          {state.error ? (
            <details>
              <summary>최신 미저장 메모</summary>
              <pre>
                {JSON.stringify({ format, notes: state.notes }, null, 2)}
              </pre>
            </details>
          ) : null}
        </>
      ) : null}
      {loadError ? (
        <>
          <p className="field-error" role="alert">
            {loadError} 기존 기록을 덮어쓰지 않았습니다.
          </p>
          {raw ? (
            <>
              <button
                className="secondary"
                onClick={() =>
                  downloadNotes(
                    raw.value,
                    "ui-quality-notes-stored-recovery.json",
                  )
                }
              >
                읽지 못한 기존 메모 원문 저장
              </button>
              <details>
                <summary>보존한 기존 메모 원문 · 읽기 전용</summary>
                <pre>{JSON.stringify(raw.value, null, 2)}</pre>
              </details>
            </>
          ) : (
            <button
              className="secondary"
              onClick={() => setLoadAttempt((value) => value + 1)}
            >
              품질 메모 다시 읽기
            </button>
          )}
        </>
      ) : null}
    </>
  );
}
