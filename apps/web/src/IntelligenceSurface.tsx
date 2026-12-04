import { useMemo, useState } from "react";
import type { CanvasObject } from "./document";

// Both the visible control and its native canvas hit target use the same
// percentage rectangle. No pointer forwarding or live author script is needed.
function readView(source: string) {
  // A detached document has no browsing context. Keep authored head styles
  // and body attributes without mounting any of its nodes in the editor.
  const content = document.implementation.createHTMLDocument("");
  content.documentElement.innerHTML = source;
  content
    .querySelectorAll(
      "script,meta,base,iframe,frame,object,embed,link,audio,video,animate,animateTransform,animateMotion,set",
    )
    .forEach((node) => node.remove());
  const controls = [];
  for (const node of content.querySelectorAll<HTMLButtonElement>(
    "button[data-wa-toggle][data-wa-box]",
  )) {
    const key = node.dataset.waToggle!;
    const box = node.dataset.waBox!.trim().split(/\s+/).map(Number);
    if (!key || box.length !== 4 || !box.every(Number.isFinite)) continue;
    const [x, y, width, height] = box;
    if (
      x < 0 ||
      y < 0 ||
      width <= 0 ||
      height <= 0 ||
      x + width > 100 ||
      y + height > 100
    )
      continue;
    const style = {
      left: x + "%",
      top: y + "%",
      width: width + "%",
      height: height + "%",
    };
    Object.assign(node.style, style, {
      position: "fixed",
      margin: "0",
      boxSizing: "border-box",
    });
    node.tabIndex = -1;
    node.setAttribute("aria-hidden", "true");
    controls.push({
      key,
      label: node.getAttribute("aria-label") || node.textContent.trim() || key,
      style,
    });
  }
  return {
    head: content.head?.innerHTML ?? "",
    body: content.body?.outerHTML ?? "",
    controls,
  };
}

function escapeAttribute(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;");
}

function staticDocument(
  content: ReturnType<typeof readView>,
  selected: string,
) {
  const policy =
    "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'";
  const head = (csp: string) =>
    `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}">`;
  const view = `<!doctype html><html lang="ko" data-wa-selected="${escapeAttribute(selected)}"><head>${head(policy)}<style>html,body{margin:0;width:100%;height:100%;overflow:hidden}*,*::before,*::after{animation:none!important;transition:none!important}</style>${content.head}</head>${content.body}</html>`;
  // The enclosing frame also restricts child navigation. Neither frame has
  // script, same-origin, forms, storage or pointer-lock permission.
  return `<!doctype html>${head(policy + "; frame-src about:")}<style>*{margin:0;border:0}iframe{position:fixed;inset:0;width:100%;height:100%}</style><iframe title="콘텐츠" sandbox="" srcdoc="${escapeAttribute(view)}"></iframe>`;
}

export function IntelligenceSurface({ object }: { object: CanvasObject }) {
  const view = useMemo(() => readView(object.text), [object.text]);
  const [selected, setSelected] = useState("");
  const source = useMemo(
    () => staticDocument(view, selected),
    [view, selected],
  );
  return (
    <div className="intelligence-surface">
      <iframe
        title={object.title}
        tabIndex={-1}
        sandbox=""
        referrerPolicy="no-referrer"
        srcDoc={source}
      />
      {view.controls.map(({ key, label, style }, index) => (
        <button
          type="button"
          key={index}
          className="intelligence-control"
          style={style}
          aria-label={label}
          aria-pressed={selected === key}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            setSelected((current) => (current === key ? "" : key));
          }}
          onDoubleClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget
              .closest<HTMLElement>('[data-testid="canvas-surface"]')
              ?.focus({ preventScroll: true });
          }}
        />
      ))}
    </div>
  );
}
