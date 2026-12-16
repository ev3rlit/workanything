/** Derived execution only. The shared HTML stays byte-for-byte in Object.text. */
function htmlFrameBridge(nonce: string) {
  // A preserved framebuffer also captures WebGL scenes that render only once.
  const prototype = HTMLCanvasElement.prototype as unknown as {
    getContext: (type: string, options?: object) => RenderingContext | null;
  };
  const getContext = prototype.getContext;
  prototype.getContext = function (type, options) {
    return getContext.call(
      this,
      type,
      ["webgl", "webgl2", "experimental-webgl"].includes(type)
        ? { ...options, preserveDrawingBuffer: true }
        : options,
    );
  };
  const capture = (
    window as Window & {
      htmlToImage?: {
        toPng: (node: HTMLElement, options: object) => Promise<string>;
      };
    }
  ).htmlToImage?.toPng;
  let capturing = false;
  const capturePreview = (request: string) => {
    if (capturing || !capture) return;
    capturing = true;
    requestAnimationFrame(async () => {
      const restores: (() => void)[] = [];
      try {
        // html-to-image visits canvases asynchronously. Freeze their pixels now,
        // in this frame, so DOM cloning cannot lose or mix animation frames.
        for (const canvas of document.querySelectorAll("canvas")) {
          const png = canvas.toDataURL();
          const descriptor = Object.getOwnPropertyDescriptor(
            canvas,
            "toDataURL",
          );
          Object.defineProperty(canvas, "toDataURL", {
            configurable: true,
            value: () => png,
          });
          restores.push(() => {
            if (descriptor)
              Object.defineProperty(canvas, "toDataURL", descriptor);
            else delete (canvas as Partial<HTMLCanvasElement>).toDataURL;
          });
        }
        const ratio = Math.min(1, 960 / Math.max(innerWidth, innerHeight));
        const rootStyle = getComputedStyle(document.documentElement);
        const transparent = (color: string) =>
          color === "transparent" ||
          color.replaceAll(" ", "") === "rgba(0,0,0,0)";
        // CSS propagates body background to the document canvas. A foreignObject
        // clone loses that propagation, so paint the same viewport base color.
        const canvasColor =
          transparent(rootStyle.backgroundColor) &&
          rootStyle.backgroundImage === "none"
            ? getComputedStyle(document.body).backgroundColor
            : rootStyle.backgroundColor;
        const png = await capture(document.documentElement, {
          width: innerWidth,
          height: innerHeight,
          canvasWidth: Math.round(innerWidth * ratio),
          canvasHeight: Math.round(innerHeight * ratio),
          pixelRatio: 1,
          skipAutoScale: true,
          backgroundColor: transparent(canvasColor) ? "#ffffff" : canvasColor,
          filter: (node: Node) => !(node instanceof HTMLScriptElement),
        });
        parent.postMessage(
          {
            channel: "workanything.html.v1",
            nonce,
            type: "preview",
            request,
            png,
          },
          "*",
        );
      } catch (error) {
        parent.postMessage(
          {
            channel: "workanything.html.v1",
            nonce,
            type: "preview-error",
            request,
            message: String(error).slice(0, 2000),
          },
          "*",
        );
      } finally {
        restores.reverse().forEach((restore) => restore());
        capturing = false;
      }
    });
  };
  let input = false,
    armed = false,
    escapeDown = false;
  let locked = !!document.pointerLockElement;
  const send = (type: string, message = "") =>
    parent.postMessage(
      {
        channel: "workanything.html.v1",
        nonce,
        type,
        message: String(message).slice(0, 2000),
      },
      "*",
    );
  const arm = (value: boolean) => {
    if (armed === value) return;
    armed = value;
    send(value ? "escape-armed" : "escape-reset");
  };
  window.addEventListener("message", (event) => {
    const value = event.data;
    if (
      event.source !== parent ||
      value?.channel !== "workanything.html.v1" ||
      value.nonce !== nonce
    )
      return;
    if (value.type === "preview" && typeof value.request === "string") {
      capturePreview(value.request);
      return;
    }
    if (value.type !== "input" || typeof value.active !== "boolean") return;
    input = value.active;
    escapeDown = false;
    arm(false);
    if (!input && document.pointerLockElement) document.exitPointerLock();
  });
  window.addEventListener("error", (event) => send("error", event.message));
  window.addEventListener("unhandledrejection", (event) =>
    send("error", event.reason?.message || event.reason),
  );
  window.addEventListener("load", () => send("ready"), { once: true });
  window.addEventListener(
    "keydown",
    (event) => {
      if (!input || event.isComposing || event.keyCode === 229) return;
      if (event.key !== "Escape") {
        if (!["Shift", "Control", "Alt", "Meta"].includes(event.key))
          arm(false);
        return;
      }
      if (event.repeat || escapeDown) return;
      escapeDown = true;
      if (!armed) {
        arm(true);
        return;
      } // First Escape belongs to the HTML app.
      input = false;
      arm(false);
      event.preventDefault();
      event.stopImmediatePropagation();
      if (document.pointerLockElement) document.exitPointerLock();
      send("escape");
    },
    true,
  );
  window.addEventListener(
    "keyup",
    (event) => {
      if (event.key === "Escape") escapeDown = false;
    },
    true,
  );
  window.addEventListener("pointerdown", () => arm(false), true);
  window.addEventListener("wheel", () => arm(false), {
    capture: true,
    passive: true,
  });
  window.addEventListener("compositionstart", () => arm(false), true);
  document.addEventListener("pointerlockchange", () => {
    const next = !!document.pointerLockElement;
    // Chromium may consume the unlocking Escape before DOM keydown. Count
    // that unlock once, but keep HTML input until the next Escape.
    if (input && locked && !next) {
      escapeDown = false;
      arm(true);
    }
    locked = next;
  });
}

export function htmlPreviewDocument(
  source: string,
  nonce: string,
  captureLibrary = "",
) {
  const policy =
    "default-src 'none'; script-src 'unsafe-inline' data: blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; worker-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
  const script =
    `<script>${captureLibrary.replace(/<\/script/gi, "<\\/script")}\n;(${htmlFrameBridge.toString()})(${JSON.stringify(nonce)})` +
    "</" +
    "script>";
  const inner = `<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="${policy}">${script}</head><body>${source}</body></html>`;
  // A meta CSP and the sandbox cannot stop a frame from navigating itself to
  // a remote page. Nest the HTML one level down so this owned wrapper's
  // frame-src blocks that navigation before any request is sent. A srcdoc
  // child also inherits the wrapper policy, so it must allow what `policy`
  // allows.
  const wrapperPolicy = policy.replace("frame-src 'none'", "frame-src about:");
  const packet = (value: unknown) =>
    JSON.stringify(value).replace(/</g, "\\u003c");
  const relay = `(()=>{const nonce=${packet(nonce)},host=parent,child=document.getElementById('renderer');const focusChild=()=>{try{child.focus({preventScroll:true});child.contentWindow.focus()}catch{}};addEventListener('message',event=>{const m=event.data;if(event.source===child.contentWindow&&event.origin==='null'&&m?.scope==='workanything.ade-html.v1'&&m.nonce===nonce&&event.ports.length===1){host.postMessage({scope:m.scope,nonce},'*',[event.ports[0]]);return}if(!m||m.channel!=='workanything.html.v1'||m.nonce!==nonce)return;if(event.source===child.contentWindow&&event.origin==='null')host.postMessage(m,'*');else if(event.source===host){child.contentWindow.postMessage(m,'*');if(m.type==='input'&&m.active===true)focusChild()}});addEventListener('focus',focusChild);child.srcdoc=${packet(inner)};})();`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="${wrapperPolicy}"><style>html,body,iframe{margin:0;width:100%;height:100%;border:0;display:block;overflow:hidden}</style></head><body><iframe id="renderer" name="${HTML_RENDERER_FRAME}" title="HTML" sandbox="allow-scripts allow-pointer-lock" referrerpolicy="no-referrer"></iframe><script>${relay}</script></body></html>`;
}
/** Name of the nested frame that runs the shared HTML; the desktop pointer-lock gate matches it. */
export const HTML_RENDERER_FRAME = "workanything-html-renderer";
