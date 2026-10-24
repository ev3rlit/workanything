// One owner for source discovery, receiver startup and cancellation. No media retry.
async function withCaptureOpen(work, { timeout = 10000 } = {}) {
  let window,
    contents,
    stopped,
    finished = false;
  let rejectCancellation;
  const cancellation = new Promise(
    (_, reject) => (rejectCancellation = reject),
  );
  const error = (code, message) =>
    Object.assign(Error(message), { code, status: 400 });
  const dispose = () => {
    if (window && !window.isDestroyed()) window.destroy();
  };
  const cancel = (reason) => {
    if (finished || stopped) return;
    stopped = reason;
    rejectCancellation(reason);
    dispose();
  };
  const closed = () =>
    cancel(error("NATIVE_OPEN_CANCELLED", "캡처 준비 중 창이 종료되었습니다"));
  const owner = {
    get active() {
      return !finished && !stopped;
    },
    check() {
      if (stopped) throw stopped;
    },
    attach(receiver, webContents) {
      window = receiver;
      contents = webContents;
      if (stopped) {
        dispose();
        throw stopped;
      }
      window.on("closed", closed);
      contents.on("render-process-gone", closed);
      if (window.isDestroyed() || contents.isDestroyed()) closed();
      owner.check();
    },
  };
  const deadline = setTimeout(
    () =>
      cancel(
        error(
          "NATIVE_OPEN_TIMEOUT",
          "캡처 준비 10초 제한을 초과했습니다. 창을 다시 명시적으로 등록하세요",
        ),
      ),
    timeout,
  );
  try {
    const result = await Promise.race([
      Promise.resolve().then(() => work(owner)),
      cancellation,
    ]);
    owner.check();
    return result;
  } catch (reason) {
    cancel(reason);
    throw reason;
  } finally {
    finished = true;
    clearTimeout(deadline);
    window?.removeListener("closed", closed);
    contents?.removeListener("render-process-gone", closed);
  }
}
module.exports = { withCaptureOpen };
