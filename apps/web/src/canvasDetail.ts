import type { CSSProperties } from "react";
import {
  designCss,
  designOf,
  designProblems,
  isDesignObject,
  ordered,
  rgba,
} from "./design";
import type { CanvasObject } from "./document";
import { resolvedConnectorChildren } from "./figjamDrawing";

const COMPACT_KINDS = new Set(["sticky", "text", "shape"]);
const COMPACT_MAX_ZOOM = 0.35;
const COMPACT_MAX_EDGE = 36; // CSS pixels along the shorter edge.
const appearances = new WeakMap<CanvasObject, CSSProperties | null>();

/** The canvas wrapper keeps selection and input. Only passive leaf artwork can
 * skip its body, so an editor, renderer or nested subtree keeps its lifecycle. */
export function compactCanvasStyle(
  object: CanvasObject,
  zoom: number,
): CSSProperties | null {
  const edge = Math.min(object.width, object.height);
  if (zoom > COMPACT_MAX_ZOOM || edge <= 0 || edge * zoom > COMPACT_MAX_EDGE)
    return null;
  const cached = appearances.get(object);
  if (cached !== undefined) return cached;
  const style = compactAppearance(object);
  appearances.set(object, style);
  return style;
}

function compactAppearance(object: CanvasObject): CSSProperties | null {
  if (
    !COMPACT_KINDS.has(object.kind) ||
    object.data.importStyle ||
    typeof object.data.localFileId === "string" ||
    resolvedConnectorChildren(object).length
  )
    return null;
  if (!isDesignObject(object))
    return object.kind === "text" ? { backgroundColor: "transparent" } : {};

  const design = designOf(object);
  const paints = ordered(design.fills);
  const issues = object.data.__resolvedIssues;
  if (
    design.path ||
    design.icon ||
    design.slot ||
    design.blur ||
    design.blend ||
    ordered(design.shadows).length ||
    ordered(design.shaderEffects).some((effect) => effect.enabled !== false) ||
    paints.length > 1 ||
    paints.some((paint) => paint.type !== "solid" || paint.blend) ||
    (Array.isArray(issues) && issues.length) ||
    designProblems(object).length
  )
    return null;

  const style: CSSProperties = designCss(object);
  const fill = paints[0];
  if (fill) {
    delete style.backgroundImage;
    style.backgroundColor = rgba(fill.color ?? "#ffffff", fill.opacity ?? 1);
  } else if (object.kind === "text") {
    style.backgroundColor = "transparent";
  }
  if (object.kind === "shape" && object.data.shape === "ellipse")
    style.borderRadius = "50%";
  if (design.opacity !== undefined)
    style.opacity =
      design.opacity *
      (typeof object.data.opacity === "number" ? object.data.opacity : 1);
  return style;
}
