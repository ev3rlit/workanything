import type { CanvasObject } from "../document";
import type { UiDesign } from "../uiDesign";
import { METADATA_KINDS, isLibraryDefinition } from "../design";
import { CANVAS_INFO_ID, CANVAS_INFO_NAMESPACE } from "../teamModel";
import { isRoleTemplate, type RoleId } from "../templates/catalog";

type Rect = { x: number; y: number; width: number; height: number };
type Opening = { primary: Rect; all: Rect; template: RoleId | "ade-game" };

function bounds(objects: CanvasObject[]): Rect {
  const x = Math.min(...objects.map((o) => o.x)),
    y = Math.min(...objects.map((o) => o.y));
  return {
    x,
    y,
    width: Math.max(...objects.map((o) => o.x + o.width)) - x,
    height: Math.max(...objects.map((o) => o.y + o.height)) - y,
  };
}

function layout(
  objects: CanvasObject[],
  template: Opening["template"],
): Opening | undefined {
  const cards = objects.filter(
    (o) =>
      o.kind !== "connector" &&
      !METADATA_KINDS.has(o.kind) &&
      !isLibraryDefinition(o) &&
      !o.data.hidden,
  );
  const primary = cards.filter((o) => {
    const tool = (o.data.ade as { tool?: string } | undefined)?.tool;
    switch (template) {
      case "ade-game":
        return o.kind !== "code" && tool !== "simulation";
      case "game-playtest":
        return tool === "game" || tool === "parameter";
      case "plan-balance":
        return tool === "game";
      case "plan-release":
        return tool === "planning";
      case "ui-responsive":
      case "ui-booking": {
        const variant = !!(o.data.uiDesign as UiDesign | undefined)?.baseId;
        return (
          o.kind === "ui-design" &&
          (template === "ui-responsive" ? variant : !variant)
        );
      }
      case "game-lighting":
        return true;
    }
  });
  if (!cards.length) return;
  return {
    template,
    primary: bounds(primary.length ? primary : cards),
    all: bounds(cards),
  };
}

function fitCamera(
  { primary, all, template }: Opening,
  width: number,
  height: number,
) {
  const left = 72,
    top = 20,
    w = Math.max(1, width - left - 16),
    h = Math.max(1, height - top - 58);
  const fit = (rect: Rect) => Math.min(1, w / rect.width, h / rect.height);
  const design = template === "ui-responsive" || template === "ui-booking";
  const interactive = !design && template !== "ade-game";
  // ADE widgets switch to compact previews below 42%. Keep inputs usable
  // on short screens. Design frames have no such cutoff.
  const threshold = interactive ? 0.43 : design ? 0.36 : fit(primary) * 0.85;
  const view = fit(all) >= threshold ? all : primary;
  const zoom = Math.max(interactive ? 0.43 : 0.15, fit(view));
  return {
    x: left + (w - view.width * zoom) / 2 - view.x * zoom,
    y: top + (h - view.height * zoom) / 2 - view.y * zoom,
    zoom,
  };
}

// A new viewer uses their actual panel size. This is only a starting view,
// never a camera command from a document or a collaborator.
export function templateCamera(
  objects: CanvasObject[],
  width: number,
  height: number,
) {
  const info = objects.find(
    (o) => o.id === CANVAS_INFO_ID && o.kind === "canvas-info",
  )?.data;
  const origin = info?.canvasTemplate as
    { id?: string; version?: number } | undefined;
  if (
    (info?.canvasInfo as { namespace?: string } | undefined)?.namespace !==
      CANVAS_INFO_NAMESPACE ||
    origin?.version !== 1 ||
    !origin.id ||
    !isRoleTemplate(origin.id)
  )
    return;
  const opening = layout(objects, origin.id);
  if (opening && width > 0 && height > 0 && Number.isFinite(width + height))
    return fitCamera(opening, width, height);
}

// The existing garden example has no origin record. Remember this one
// creation request only until the right canvas has real bounds.
let pending: { canvas: string; opening: Opening } | undefined;
export function frameNewWorkspace(canvas: string, objects: CanvasObject[]) {
  const opening = layout(objects, "ade-game");
  pending = opening ? { canvas, opening } : undefined;
}
export function openingCamera(canvas: string, width: number, height: number) {
  if (
    !pending ||
    pending.canvas !== canvas ||
    !Number.isFinite(width + height) ||
    width <= 0 ||
    height <= 0
  )
    return;
  const { opening } = pending;
  pending = undefined;
  return fitCamera(opening, width, height);
}
