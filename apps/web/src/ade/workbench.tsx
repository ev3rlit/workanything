import { useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, LoaderCircle, Play, Square } from "lucide-react";
import { ade, canonical, commit, configure, current, errorText } from "./model";
import type { SurfaceProps } from "./types";
import "./workbench.css";

/** Validate only the fields being edited. Other collaborators' changes survive. */
export function updateFields(
  { object, session, readOnly, report }: SurfaceProps,
  changes: Record<string, unknown>,
) {
  if (readOnly) throw Error("편집 권한이 없습니다.");
  const shown = ade(object),
    latest = ade(current(session, object.id));
  if (
    !shown ||
    latest?.tool !== shown.tool ||
    Object.keys(changes).some(
      (key) => canonical(shown[key]) !== canonical(latest[key]),
    )
  )
    throw Error("같은 값이 변경되었습니다. 현재 내용을 확인하세요.");
  if (
    Object.entries(changes).some(
      ([key, value]) => canonical(latest[key]) !== canonical(value),
    )
  )
    commit(session, [], () => configure(session, object.id, changes));
  report("");
}
export function setFields(props: SurfaceProps, patch: Record<string, unknown>) {
  try {
    updateFields(props, patch);
    return true;
  } catch (e) {
    props.report(errorText(e));
    return false;
  }
}

export function Workspace<T extends string>({
  name,
  choices,
  mode,
  onChange,
  children,
  disabled,
}: {
  name: string;
  choices: Partial<Record<T, string>>;
  mode: T;
  onChange: (key: T) => void;
  children?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <div className="ade-work-menu">
      <label>
        <select
          aria-label={name}
          value={mode}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value as T)}
        >
          {Object.entries(choices).map(([k, title]) => (
            <option key={k} value={k}>
              {String(title)}
            </option>
          ))}
        </select>
        <ChevronDown size={14} />
      </label>
      {children}
    </div>
  );
}
export function TextEntry({
  value,
  label,
  disabled,
  save,
  placeholder,
  limit = 500,
  lines = 1,
  report,
}: {
  value: string;
  label: string;
  disabled?: boolean;
  save: (next: string) => void;
  placeholder?: string;
  limit?: number;
  lines?: number;
  report: (message: string) => void;
}) {
  const [draft, setDraft] = useState<{ base: string; value: string }>();
  const ref = useRef<HTMLFormElement>(null);
  const edit = {
    value: draft?.value ?? value,
    placeholder,
    "data-editor-escape": draft ? "draft" : undefined,
    "aria-label": label,
    maxLength: limit,
    disabled,
    onChange: (e: { target: { value: string } }) =>
      setDraft({ base: draft?.base ?? value, value: e.target.value }),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === "Escape" && draft) {
        e.preventDefault();
        e.stopPropagation();
        setDraft(undefined);
        report("");
      }
      if (
        lines > 1 &&
        e.key === "Enter" &&
        (e.metaKey || e.ctrlKey) &&
        !e.nativeEvent.isComposing
      ) {
        e.preventDefault();
        ref.current?.requestSubmit();
      }
    },
  };
  return (
    <form
      className="ade-inline-write"
      ref={ref}
      onSubmit={(e) => {
        e.preventDefault();
        if (disabled || !draft) return;
        if (draft.base !== value) {
          report("편집 중 원본이 바뀌었습니다. Esc로 현재 내용을 확인하세요.");
          return;
        }
        try {
          save(draft.value);
          setDraft(undefined);
          report("");
        } catch (err) {
          report(errorText(err));
        }
      }}
    >
      {lines > 1 ? <textarea {...edit} rows={lines} /> : <input {...edit} />}
      {draft ? (
        <button
          disabled={disabled || draft.base !== value}
          type="submit"
          aria-label={label + " 적용"}
          title="적용"
        >
          <Check size={16} />
        </button>
      ) : null}
      {draft && draft.base !== value ? (
        <small role="alert">다른 곳에서 수정됨 · Esc로 새로 읽기</small>
      ) : null}
    </form>
  );
}
export function RunButton({
  label,
  running,
  disabled,
  run,
  cancel,
}: {
  label: string;
  running: boolean;
  disabled?: boolean;
  run: () => void;
  cancel?: () => void;
}) {
  return running ? (
    <button
      type="button"
      disabled={!cancel}
      aria-label={label + " 중단"}
      title="중단"
      onClick={cancel}
    >
      {cancel ? <Square size={14} /> : <LoaderCircle size={14} />}
    </button>
  ) : (
    <button
      type="button"
      className="ade-primary"
      disabled={disabled}
      onClick={run}
    >
      <Play size={13} />
      {label}
    </button>
  );
}
