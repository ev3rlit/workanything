import { currentProjectSession } from "./personalStore";
import { hasProjectFiles } from "./projectFiles";

type Mode = "files" | "search" | "hierarchy" | "screens" | null;
// Keep the side panel overlaid on small screens. Beyond that breakpoint,
// reserve room for the canvas, its rail and at least one editable object.
export function navigatorBounds(viewport: number) {
  const overlay = viewport <= 700;
  const maxWidth = overlay ? 420 : Math.min(420, viewport - 360);
  return { overlay, maxWidth };
}

export function initialNavigator(project: string, personal: boolean) {
  const session = currentProjectSession();
  const key = `workanything.navigator.v1.${session ? `${session}.` : ""}${project}`;
  const files = personal && hasProjectFiles();
  // A new small workspace stays folded on its first rotation. A preference
  // explicitly saved in a wider window is restored when the window fits.
  const { overlay, maxWidth } = navigatorBounds(window.innerWidth);
  let mode: Mode =
    session || overlay
      ? null
      : personal
        ? files
          ? "files"
          : null
        : "hierarchy";
  let width = 260;
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "{}");
    if (v.mode === "screens") mode = personal ? "screens" : null;
    else if (v.mode === "files") mode = files ? "files" : null;
    else if (v.mode === "search" || v.mode === "hierarchy" || v.mode === null)
      mode = v.mode;
    if (typeof v.width === "number" && Number.isFinite(v.width))
      width = Math.max(200, Math.min(420, v.width));
  } catch {
    // Invalid or unavailable preferences must not block opening the canvas.
  }
  const inset = mode && !overlay ? Math.min(width, maxWidth) : 0;
  return { key, files, mode, width, inset };
}
