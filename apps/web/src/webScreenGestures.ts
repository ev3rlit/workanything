/** Runs inside the bundled demo frame. Tool controls keep ordinary pointer and key input. */
export function demoGestures(nonce: string) {
  let space = false,
    pan: number | null = null;
  const send = (type: string, detail: object = {}) =>
    parent.postMessage(
      { channel: "workanything.html.v1", type, nonce, ...detail },
      "*",
    );
  window.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      send("screen-exit");
    }
    if (
      e.code === "Space" &&
      !(e.target as Element).closest(
        "button,input,select,textarea,[contenteditable]",
      )
    ) {
      space = true;
      e.preventDefault();
    }
  });
  window.addEventListener("keyup", (e) => {
    if (e.code === "Space") space = false;
  });
  window.addEventListener("blur", () => {
    space = false;
    pan = null;
  });
  window.addEventListener(
    "pointerdown",
    (e) => {
      if (e.button !== 1 && !(space && e.button === 0)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      pan = e.pointerId;
      document.documentElement.setPointerCapture(pan);
    },
    true,
  );
  window.addEventListener("pointermove", (e) => {
    if (e.pointerId === pan)
      send("screen-wheel", { dx: -e.movementX, dy: -e.movementY, x: 0, y: 0 });
  });
  window.addEventListener("pointerup", () => {
    pan = null;
  });
  window.addEventListener("pointercancel", () => {
    pan = null;
  });
  window.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1;
      send("screen-wheel", {
        dx: e.deltaX * unit,
        dy: e.deltaY * unit,
        x: e.clientX / innerWidth,
        y: e.clientY / innerHeight,
        zoom: e.ctrlKey || e.metaKey,
      });
    },
    { passive: false },
  );
}
