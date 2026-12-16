/** Trusted frame program. It is serialized into an opaque-origin sandbox; no authored JS is evaluated. */
export function uiDesignRuntime(nonce: string) {
  type ElementSpec = import("./uiDesign").DesignElement;
  type Design = import("./uiDesign").UiDesign;
  type Value = import("./uiDesign").MockValue;
  type Action = import("./uiDesign").DesignAction;
  let design: Design,
    mode = "canvas",
    selecting = false,
    selected = "",
    state: Record<string, Value> = {};
  let hover = "",
    renderId = "",
    frame = 0;
  let space = false,
    pan: { x: number; y: number; pointerId: number } | null = null;
  const root = document.getElementById("wa-root")!;
  const css = document.getElementById("wa-css")!;
  const boxes = new Map<string, HTMLElement | SVGElement>();
  const selection = document.getElementById("wa-selection")!;
  const hoverBox = document.getElementById("wa-hover")!;
  const send = (type: string, payload: Record<string, unknown> = {}) =>
    parent.postMessage(
      { channel: "wa-ui-design", nonce, type, renderId, ...payload },
      "*",
    );
  const label = (id: string) =>
    design.elements?.[id]?.name ||
    design.elements?.[id]?.attrs?.["aria-label"] ||
    design.elements?.[id]?.attrs?.alt ||
    design.elements?.[id]?.text?.slice(0, 60) ||
    design.elements?.[id]?.tag ||
    id;
  let hiddenReason = "";
  let readyForMeasure = false,
    resourceTimeout = false;
  function outline(id: string, box: HTMLElement) {
    const element = boxes.get(id),
      rect = element?.getBoundingClientRect();
    let hidden =
      !rect || !rect.width || !rect.height || !element?.getClientRects().length;
    let left = rect?.left ?? 0,
      top = rect?.top ?? 0,
      right = rect?.right ?? 0,
      bottom = rect?.bottom ?? 0,
      reason = hidden ? "현재 폭/상태에서 숨겨진 요소" : "";
    for (
      let parent = element?.parentElement;
      !hidden && parent && parent !== document.body;
      parent = parent.parentElement
    ) {
      const style = getComputedStyle(parent),
        clip = parent.getBoundingClientRect();
      if (/^(auto|scroll|hidden|clip)$/.test(style.overflowX)) {
        left = Math.max(left, clip.left + parent.clientLeft);
        right = Math.min(
          right,
          clip.left + parent.clientLeft + parent.clientWidth,
        );
      }
      if (/^(auto|scroll|hidden|clip)$/.test(style.overflowY)) {
        top = Math.max(top, clip.top + parent.clientTop);
        bottom = Math.min(
          bottom,
          clip.top + parent.clientTop + parent.clientHeight,
        );
      }
      if (right <= left || bottom <= top) {
        hidden = true;
        reason = "내부 스크롤 영역 밖의 요소";
      }
    }
    if (box === selection) hiddenReason = reason;
    box.hidden = !selecting || hidden;
    if (!hidden && rect)
      Object.assign(box.style, {
        left: `${left + scrollX}px`,
        top: `${top + scrollY}px`,
        width: `${right - left}px`,
        height: `${bottom - top}px`,
      });
    return hidden;
  }
  function measure() {
    // Chromium suspends animation frames in offscreen cross-origin frames.
    // The first whole-page measurement must also finish outside the camera.
    window.clearTimeout(frame);
    frame = window.setTimeout(() => {
      const height = Math.ceil(
        Math.max(root.scrollHeight, root.getBoundingClientRect().height),
      );
      const hidden = outline(selected, selection);
      outline(hover, hoverBox);
      send("measure", {
        height,
        width: root.scrollWidth,
        hidden,
        hiddenReason,
        settled:
          readyForMeasure && (mode !== "canvas" || innerHeight + 1 >= height),
        selected,
        failedImages: [...root.querySelectorAll("img")].filter(
          (img) =>
            (img.complete && !img.naturalWidth) ||
            (resourceTimeout && !img.complete),
        ).length,
        failedFonts: [...document.fonts].filter(
          (font) =>
            font.status === "error" ||
            (resourceTimeout && font.status === "loading"),
        ).length,
      });
    }, 8);
  }
  function select(id: string) {
    document.body.tabIndex = 0;
    document.body.focus({ preventScroll: true });
    selected = id;
    outline(id, selection);
    const parents: string[] = [];
    let current = boxes.get(id)?.parentElement;
    while (current && current !== root) {
      if (current.dataset.waId) parents.push(current.dataset.waId);
      current = current.parentElement;
    }
    send("select", { id, name: label(id), parents });
  }
  function visible(spec: ElementSpec): boolean {
    const condition = spec.when;
    if (!condition) return true;
    const value = state[condition.key];
    let matches = true;
    if (
      condition.equals !== undefined &&
      JSON.stringify(value) !== JSON.stringify(condition.equals)
    )
      matches = false;
    if (
      condition.contains !== undefined &&
      !(Array.isArray(value)
        ? value.includes(condition.contains)
        : String(value ?? "").includes(condition.contains))
    )
      matches = false;
    if (
      condition.empty !== undefined &&
      condition.empty !==
        (!value || (Array.isArray(value) && value.length === 0))
    )
      matches = false;
    if (
      condition.search !== undefined &&
      !condition.search
        .toLocaleLowerCase()
        .includes(String(value ?? "").toLocaleLowerCase())
    )
      matches = false;
    return condition.not ? !matches : matches;
  }
  function applyState() {
    for (const [id, element] of boxes) {
      const spec = design.elements![id];
      element.toggleAttribute("hidden", !visible(spec));
      if (
        spec.bind?.value &&
        (element instanceof HTMLInputElement ||
          element instanceof HTMLTextAreaElement ||
          element instanceof HTMLSelectElement)
      ) {
        if (element instanceof HTMLInputElement && element.type === "checkbox")
          element.checked = Boolean(state[spec.bind.value]);
        else if (document.activeElement !== element)
          element.value = String(state[spec.bind.value] ?? "");
      }
      if (spec.bind?.text && !spec.children?.length)
        element.textContent = String(state[spec.bind.text] ?? spec.text ?? "");
    }
    measure();
  }
  function act(actions: Action[], input?: string | boolean) {
    for (const action of actions) {
      const key = action.key ?? "";
      const value =
        action.value === "$input" ? (input ?? "") : (action.value ?? "");
      switch (action.type) {
        case "navigate":
          send("navigate", { target: action.target, state });
          return;
        case "back":
          send("back", { state });
          return;
        case "reset":
          send("reset");
          return;
        case "set":
          state[key] = value;
          break;
        case "toggle":
          state[key] = !state[key];
          break;
        case "add":
          state[key] = [
            ...new Set([
              ...(Array.isArray(state[key]) ? (state[key] as string[]) : []),
              String(value),
            ]),
          ];
          break;
        case "remove":
          state[key] = (
            Array.isArray(state[key]) ? (state[key] as string[]) : []
          ).filter((item) => item !== String(value));
          break;
        case "validate": {
          const missing = (action.required ?? []).filter(
            (field) => !String(state[field] ?? "").trim(),
          );
          state[action.errorKey ?? "error"] = missing.length
            ? "필수 입력을 확인하세요."
            : "";
          if (missing.length) {
            applyState();
            send("state", { state });
            return;
          }
          break;
        }
      }
    }
    applyState();
    send("state", { state });
  }
  function build(id: string, svg = false): Element {
    const spec = design.elements![id];
    svg ||= spec.tag === "svg";
    const element = svg
      ? document.createElementNS("http://www.w3.org/2000/svg", spec.tag)
      : document.createElement(spec.tag);
    element.setAttribute("data-wa-id", id);
    element.setAttribute("id", id);
    if (spec.className) element.setAttribute("class", spec.className);
    for (const [key, value] of Object.entries(spec.attrs ?? {})) {
      if (
        !/^(?:aria-[\w-]+|data-[\w-]+|alt|title|type|name|value|placeholder|required|disabled|checked|selected|multiple|min|max|step|rows|cols|for|role|width|height|viewBox|d|fill|stroke|stroke-width|stroke-linecap|stroke-linejoin|cx|cy|r|rx|ry|x|y|x1|x2|y1|y2|points|offset|stop-color|preserveAspectRatio|colspan|rowspan|loading|src|poster)$/.test(
          key,
        ) ||
        key === "data-wa-id"
      )
        continue;
      if (
        (key === "src" || key === "poster") &&
        !/^(?:blob:|data:image\/|https?:\/\/)/i.test(value)
      )
        continue;
      element.setAttribute(key, value);
    }
    if (element instanceof HTMLButtonElement) element.type = "button";
    if (element instanceof HTMLElement || element instanceof SVGElement) {
      for (const [key, value] of Object.entries(spec.style ?? {}))
        element.style.setProperty(
          key.replace(/[A-Z]/g, (part) => `-${part.toLowerCase()}`),
          value,
        );
      boxes.set(id, element);
    }
    if (spec.text) element.append(document.createTextNode(spec.text));
    for (const child of spec.children ?? []) element.append(build(child, svg));
    return element;
  }
  const hit = (event: Event) =>
    (event.target as Element)
      ?.closest?.("[data-wa-id]")
      ?.getAttribute("data-wa-id") ?? "";
  document.addEventListener("pointermove", (event) => {
    if (pan) {
      send("pan", {
        deltaX: event.clientX - pan.x,
        deltaY: event.clientY - pan.y,
      });
      pan.x = event.clientX;
      pan.y = event.clientY;
      return;
    }
    if (!selecting) return;
    const id = hit(event);
    if (id === hover) return;
    hover = id;
    outline(id, hoverBox);
    send("hover", { id, name: label(id) });
  });
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (mode === "test") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (
        mode === "canvas" &&
        (event.button === 1 || (space && event.button === 0))
      ) {
        pan = {
          x: event.clientX,
          y: event.clientY,
          pointerId: event.pointerId,
        };
        root.setPointerCapture(event.pointerId);
        return;
      }
      if (selecting) select(hit(event));
      else send("object");
    },
    true,
  );
  document.addEventListener("pointerup", () => {
    pan = null;
  });
  document.addEventListener("pointercancel", () => {
    pan = null;
  });
  document.addEventListener(
    "wheel",
    (event) => {
      if (mode !== "canvas") return;
      if (!event.ctrlKey && !event.metaKey)
        for (
          let node = event.target instanceof Element ? event.target : null;
          node && node !== root;
          node = node.parentElement
        ) {
          const style = getComputedStyle(node);
          const y =
            /^(auto|scroll)$/.test(style.overflowY) &&
            node.scrollHeight > node.clientHeight &&
            ((event.deltaY < 0 && node.scrollTop > 0) ||
              (event.deltaY > 0 &&
                node.scrollTop + node.clientHeight < node.scrollHeight - 1));
          const x =
            /^(auto|scroll)$/.test(style.overflowX) &&
            node.scrollWidth > node.clientWidth &&
            ((event.deltaX < 0 && node.scrollLeft > 0) ||
              (event.deltaX > 0 &&
                node.scrollLeft + node.clientWidth < node.scrollWidth - 1));
          if (x || y) return;
        }
      event.preventDefault();
      send("wheel", {
        deltaX: event.deltaX,
        deltaY: event.deltaY,
        deltaMode: event.deltaMode,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        x: event.clientX,
        y: event.clientY,
      });
    },
    { passive: false },
  );
  document.addEventListener("keyup", (event) => {
    if (event.code === "Space") space = false;
  });
  for (const eventName of ["click", "input", "change", "submit"] as const)
    document.addEventListener(
      eventName,
      (event) => {
        if (mode !== "test") {
          event.preventDefault();
          event.stopImmediatePropagation();
          return;
        }
        if (eventName === "click" || eventName === "submit")
          event.preventDefault();
        let target = (event.target as Element)?.closest?.("[data-wa-id]");
        const input =
          event.target instanceof HTMLInputElement &&
          event.target.type === "checkbox"
            ? event.target.checked
            : (event.target as HTMLInputElement).value;
        const direct = hit(event),
          binding = design.elements?.[direct]?.bind?.value;
        if (direct && eventName !== "input")
          send("interaction", { id: direct, key: eventName });
        if (binding && (eventName === "input" || eventName === "change")) {
          state[binding] = input ?? "";
          applyState();
          send("state", { state });
        }
        while (target) {
          const spec = design.elements?.[target.getAttribute("data-wa-id")!];
          const actions = spec?.on?.[eventName];
          if (actions) {
            act(actions, input);
            break;
          }
          target = target.parentElement?.closest("[data-wa-id]") ?? null;
        }
      },
      true,
    );
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.isComposing) return;
      if (mode !== "canvas" && event.key === "Escape") {
        event.preventDefault();
        send("viewerEscape");
        return;
      }
      if (
        mode === "present" &&
        [
          "ArrowDown",
          "ArrowUp",
          "PageDown",
          "PageUp",
          "Home",
          "End",
          " ",
        ].includes(event.key)
      ) {
        event.preventDefault();
        send("pageScroll", { key: event.key });
        return;
      }
      if (mode === "canvas" && event.code === "Space") {
        event.preventDefault();
        space = true;
        return;
      }
      if (mode === "test" || !selecting) return;
      if (["Escape", "ArrowUp", "ArrowDown", "Tab"].includes(event.key)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.key === "Escape") {
          if (selected) select("");
          else send("exitSelection");
        } else if (event.key === "ArrowUp")
          select(
            boxes.get(selected)?.parentElement?.dataset.waId ?? design.root!,
          );
        else if (event.key === "ArrowDown")
          select(design.elements?.[selected]?.children?.[0] ?? design.root!);
        else {
          const ids = [...boxes.keys()],
            index = ids.indexOf(selected);
          select(
            ids[(index + (event.shiftKey ? -1 : 1) + ids.length) % ids.length],
          );
        }
      }
    },
    true,
  );
  addEventListener("message", (event) => {
    if (
      event.source !== parent ||
      event.data?.nonce !== nonce ||
      event.data.channel !== "wa-ui-design"
    )
      return;
    const message = event.data;
    if (message.type === "select") {
      select(message.id);
      return;
    }
    if (message.type === "snapshot" && design) {
      void (async () => {
        await document.fonts.ready;
        await Promise.all(
          [...root.querySelectorAll("img")].map((image) =>
            image.decode().catch(() => {}),
          ),
        );
        const clone = root.cloneNode(true) as HTMLElement;
        const originals = [root, ...root.querySelectorAll("*")],
          copies = [clone, ...clone.querySelectorAll("*")];
        const ids = new Map(
          originals
            .filter((node) => node.id)
            .map((node) => [node.id, `wa-${renderId}-${node.id}`]),
        );
        const scopeUrl = (value: string) =>
          value.replace(
            /url\((["']?)(?:about:srcdoc)?#([-a-zA-Z0-9_]+)\1\)/g,
            (match, _quote, id: string) =>
              ids.has(id) ? `url("#${ids.get(id)}")` : match,
          );
        for (let index = 0; index < originals.length; index++) {
          const original = originals[index],
            copy = copies[index] as HTMLElement | SVGElement,
            computed = getComputedStyle(original);
          const declarations = [...computed]
            .map((key) => `${key}:${scopeUrl(computed.getPropertyValue(key))};`)
            .join("");
          copy.setAttribute("style", declarations);
          copy.removeAttribute("data-wa-id");
          if (original.id) copy.id = ids.get(original.id)!;
          for (const attribute of [
            "for",
            "aria-labelledby",
            "aria-describedby",
          ]) {
            const value = copy.getAttribute(attribute);
            if (value)
              copy.setAttribute(
                attribute,
                value
                  .split(/\s+/)
                  .map((id) => ids.get(id) ?? id)
                  .join(" "),
              );
          }
          for (const pseudo of ["::before", "::after"]) {
            const style = getComputedStyle(original, pseudo),
              content = style.content;
            if (!content || content === "none" || content === "normal")
              continue;
            if (!/^".*"$/.test(content)) continue;
            const span = document.createElement("span");
            try {
              span.textContent = JSON.parse(content);
            } catch {
              continue;
            }
            span.style.cssText = [...style]
              .map((key) => `${key}:${style.getPropertyValue(key)};`)
              .join("");
            if (pseudo === "::before") copy.prepend(span);
            else copy.append(span);
          }
        }
        const fonts: string[] = [];
        for (const sheet of document.styleSheets)
          for (const rule of sheet.cssRules)
            if (rule.type === CSSRule.FONT_FACE_RULE) fonts.push(rule.cssText);
        send("snapshot", {
          html: clone.outerHTML,
          fonts: fonts.join("\n"),
          height: Math.ceil(root.scrollHeight),
          width: innerWidth,
        });
      })().catch((error) => send("snapshotError", { message: String(error) }));
      return;
    }
    if (message.type !== "render") return;
    const rebuild = renderId !== message.renderId || mode !== message.mode;
    design = message.design;
    renderId = message.renderId;
    mode = message.mode;
    selecting = message.selecting;
    selected = message.selected ?? "";
    state = Object.assign(
      Object.create(null),
      design.initialState,
      message.state,
    );
    document.body.dataset.mode = mode;
    if (!rebuild) {
      applyState();
      return;
    }
    readyForMeasure = false;
    resourceTimeout = false;
    css.textContent = message.css;
    // A fixed-height containing block keeps fixed elements at the modeled viewport
    // while ordinary content may extend to its full scroll height. Test mode uses the real viewport.
    root.style.height = mode === "test" ? "" : `${message.viewportHeight}px`;
    root.style.transform = mode === "test" ? "" : "translateZ(0)";
    boxes.clear();
    root.replaceChildren(build(design.root!));
    applyState();
    void root.scrollHeight;
    const loadingRender = renderId,
      loadingMode = mode;
    let completed = false;
    const finish = (timedOut: boolean) => {
      if (completed) return;
      completed = true;
      clearTimeout(deadline);
      if (renderId !== loadingRender || mode !== loadingMode) return;
      readyForMeasure = true;
      resourceTimeout = timedOut;
      measure();
    };
    const deadline = setTimeout(() => finish(true), 10000);
    void Promise.allSettled([
      document.fonts.ready,
      ...[...root.querySelectorAll("img")].map((image) => image.decode()),
    ]).then(() => finish(false));
  });
  root.addEventListener("load", measure, true);
  root.addEventListener("error", measure, true);
  new ResizeObserver(measure).observe(root);
  document.fonts.addEventListener("loadingerror", measure);
  document.fonts.addEventListener("loadingdone", measure);
  addEventListener("resize", measure);
  addEventListener("scroll", measure, true);
  send("ready");
}

export function uiDesignFrameDocument(nonce: string) {
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data: blob: https: http:; font-src data: blob:; media-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'"><style id="wa-css"></style><style>html,body{margin:0;min-height:0!important}#wa-root{display:flow-root}#wa-root [hidden]{display:none!important}.wa-outline{position:absolute;box-sizing:border-box;pointer-events:none;z-index:2147483647;border:2px solid #2559d6}.wa-outline.hover{border:1px dashed #2559d6}img{max-width:100%}img:not([src]),img[src=""]{min-height:48px}*:focus-visible{outline:2px solid #2559d6;outline-offset:2px}</style></head><body><div id="wa-root"></div><div id="wa-hover" class="wa-outline hover" hidden></div><div id="wa-selection" class="wa-outline" hidden></div><script nonce="${nonce}">(${uiDesignRuntime.toString()})(${JSON.stringify(nonce)});</script></body></html>`;
}
