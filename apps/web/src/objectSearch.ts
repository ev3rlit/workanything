import type { CanvasObject } from "./document";

// Only the already-authorized shared document is indexed, never device bindings.
export function objectSearchText(object: CanvasObject): string {
  const values = [object.title, object.text];
  const visit = (value: unknown, depth: number) => {
    if (typeof value === "string") values.push(value);
    else if (depth < 32 && value && typeof value === "object")
      for (const child of Object.values(value)) visit(child, depth + 1);
  };
  visit(object.data, 0);
  return values.join("\n").toLowerCase();
}
export function revealObject(
  id: string,
  open = false,
  history = open,
  include?: string[],
) {
  window.dispatchEvent(
    new CustomEvent("workanything:reveal-object", {
      detail: { id, open, history, include },
    }),
  );
}

export type CanvasVisit = {
  from: string;
  projectId: string;
  canvas: string;
  id: string;
  open: boolean;
};
export function visitCanvasObject(
  from: string,
  projectId: string,
  canvas: string,
  id: string,
  open = false,
) {
  window.dispatchEvent(
    new CustomEvent<CanvasVisit>("workanything:visit-object", {
      detail: { from, projectId, canvas, id, open },
    }),
  );
}
