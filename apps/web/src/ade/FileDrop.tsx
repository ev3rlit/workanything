import { useRef, useState, type ReactNode, type DragEvent } from "react";
import "./file-drop.css";

type Props = {
  inputLabel: string;
  label: string;
  icon: ReactNode;
  accept: string;
  disabled: boolean;
  multiple?: boolean;
  busy: boolean;
  cancel: () => void;
  load: (files: File[]) => void;
  children?: ReactNode;
};

// Keyboard input, touch, and a drag from the OS all use the same loader.
// Do not consume a canvas link, an internal project drag, or pasted text.
export function FileDrop({
  inputLabel,
  label,
  icon,
  accept,
  disabled,
  busy,
  cancel,
  load,
  children,
  multiple,
}: Props) {
  const pick = useRef<HTMLInputElement>(null);
  const [over, highlight] = useState(false);
  function acceptDrag(e: DragEvent<HTMLDivElement>) {
    if (!e.dataTransfer.types.includes("Files")) return false;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = disabled || busy ? "none" : "copy";
    return true;
  }
  function take(files: FileList | null) {
    if (!disabled && !busy && files?.length) load(Array.from(files));
  }
  return (
    <div
      className="ade-file-drop"
      data-over={over && !disabled && !busy}
      onDragOver={(e) => {
        if (acceptDrag(e)) highlight(true);
      }}
      onDragLeave={(e) => {
        if (!(
          e.relatedTarget instanceof Node &&
          e.currentTarget.contains(e.relatedTarget)
        ))
          highlight(false);
      }}
      onDrop={(e) => {
        highlight(false);
        if (acceptDrag(e)) take(e.dataTransfer.files);
      }}
    >
      <input
        ref={pick}
        type="file"
        multiple={multiple}
        aria-label={inputLabel}
        accept={accept}
        hidden
        disabled={disabled || busy}
        onChange={(e) => {
          take(e.currentTarget.files);
          e.currentTarget.value = "";
        }}
      />
      {busy ? (
        <button onClick={cancel}>취소</button>
      ) : (
        <>
          <button
            data-ade-autofocus
            className="ade-file-open"
            disabled={disabled}
            onClick={() => pick.current?.click()}
          >
            {icon}
            {label}
          </button>
          {children}
        </>
      )}
    </div>
  );
}
