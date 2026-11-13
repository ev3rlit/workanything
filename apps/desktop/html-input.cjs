const CONTRACT = "workanything.html-input.v1";
// Native frame handles can have different JS wrappers for the same frame.
const sameFrame = (a, b) =>
  !!a && !!b && a.processId === b.processId && a.routingId === b.routingId;

function createHtmlInputGate({ window: getWindow, origin: getOrigin }) {
  let nonce = null;
  return {
    clear() {
      nonce = null;
    },
    set(event, next, active) {
      const window = getWindow();
      if (
        !window ||
        window.isDestroyed() ||
        event.sender.id !== window.webContents.id ||
        !sameFrame(event.senderFrame, window.webContents.mainFrame) ||
        new URL(event.senderFrame.url).origin !== getOrigin() ||
        typeof next !== "string" ||
        !/^[a-f0-9-]{36}$/.test(next) ||
        typeof active !== "boolean"
      )
        throw Error("HTML 입력은 기본 편집 화면에서만 설정할 수 있습니다.");
      if (active) nonce = next;
      else if (nonce === next) nonce = null;
      return { contract: CONTRACT };
    },
    allows(contents, permission, details) {
      try {
        const window = getWindow();
        if (permission === "fullscreen") {
          return (
            !!window &&
            !window.isDestroyed() &&
            window.isFocused() &&
            !!contents &&
            contents.id === window.webContents.id &&
            details?.isMainFrame === true &&
            new URL(details.requestingUrl).origin === getOrigin()
          );
        }
        if (
          permission !== "pointerLock" ||
          !nonce ||
          !window ||
          window.isDestroyed() ||
          !contents ||
          contents.id !== window.webContents.id ||
          !window.isFocused() ||
          details?.isMainFrame !== false ||
          details.requestingUrl !== "about:srcdoc"
        )
          return false;
        const frame = contents.focusedFrame;
        return (
          !!frame &&
          !sameFrame(frame, contents.mainFrame) &&
          sameFrame(frame.parent, contents.mainFrame) &&
          frame.url === "about:srcdoc" &&
          frame.name === `workanything-html-${nonce}`
        );
      } catch {
        return false;
      }
    },
  };
}
module.exports = { CONTRACT, createHtmlInputGate };
