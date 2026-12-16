import { useState, type ReactNode } from "react";
import type { CanvasObject } from "../document";
import { useWorkspaceFocus } from "./useWorkspaceFocus";
import "./sheet.css";

export function sheetObject(o: CanvasObject) {
  return (
    !o.data.localFileId &&
    ["code", "markdown", "table", "image", "pdf"].includes(o.kind)
  );
}
type Props = {
  object: CanvasObject;
  editing: boolean;
  active: boolean;
  inert: boolean;
  end: () => void;
  children: ReactNode;
};
// Keep the body and its editors in place. Only its presentation changes.
export function ObjectBody(props: Props) {
  if (sheetObject(props.object)) return <Sheet {...props} />;
  return (
    <div className="object-body" tabIndex={-1} inert={props.inert}>
      {props.children}
    </div>
  );
}
function Sheet({ object, editing, active, inert, end, children }: Props) {
  const [error, report] = useState("");
  const { ref, full, focusButton } = useWorkspaceFocus(
    active,
    editing,
    report,
    false,
    object.kind === "table" ? end : undefined,
    end,
  );
  return (
    <div
      className="object-body ade-sheet"
      ref={ref}
      tabIndex={-1}
      inert={inert}
      role={full ? "region" : undefined}
      aria-label={full ? object.title : undefined}
      onWheel={(e) => {
        if (full) e.stopPropagation();
      }}
    >
      {children}
      {full ? <div className="ade-sheet-controls">{focusButton}</div> : null}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
