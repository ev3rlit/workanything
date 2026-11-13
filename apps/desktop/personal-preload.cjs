const { contextBridge, ipcRenderer } = require("electron");
// Only explicitly selected project-folder locations cross the file bridge.
// No secrets, raw IPC, arbitrary HTTP or execution capabilities are exposed.
contextBridge.exposeInMainWorld("workanythingPersonal", {
  onProjectOpen: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("desktop:project-open", listener);
    return () => ipcRenderer.removeListener("desktop:project-open", listener);
  },
  projectFiles: (action, payload) =>
    ipcRenderer.invoke("desktop:project-files", action, payload),
  setHtmlInput: async (nonce, active) => {
    let result;
    try {
      result = await ipcRenderer.invoke("desktop:html-input", nonce, active);
    } catch (error) {
      if (/No handler registered/.test(error.message ?? ""))
        throw Error(
          "데스크톱 실행 프로세스가 이전 버전입니다. 앱을 완전히 종료한 뒤 다시 실행해 주세요.",
        );
      throw error;
    }
    if (result?.contract !== "workanything.html-input.v1")
      throw Error(
        "HTML 입력과 데스크톱 실행 버전이 다릅니다. 앱을 완전히 종료한 뒤 다시 실행해 주세요.",
      );
  },
  onWindowVisibility: (callback) => {
    if (typeof callback !== "function") return () => {};
    let alive = true,
      observed = false;
    const listener = (_event, hidden) => {
      if (alive && typeof hidden === "boolean") {
        observed = true;
        callback(hidden);
      }
    };
    ipcRenderer.on("desktop:window-visibility", listener);
    void ipcRenderer
      .invoke("desktop:window-visibility-state")
      .then((hidden) => {
        if (alive && !observed && typeof hidden === "boolean") callback(hidden);
      })
      .catch(() => {});
    return () => {
      alive = false;
      ipcRenderer.removeListener("desktop:window-visibility", listener);
    };
  },
  call: (action, payload) =>
    ipcRenderer.invoke("desktop:personal", action, payload),
  onProgressiveChunk: (callback) => {
    if (typeof callback !== "function") return () => {};
    const listener = (_event, chunk) => callback(chunk);
    ipcRenderer.on("desktop:progressive-chunk", listener);
    return () =>
      ipcRenderer.removeListener("desktop:progressive-chunk", listener);
  },
  onAccountSettings: (callback) => {
    const listener = (_event, endpoint) => callback(endpoint);
    ipcRenderer.on("desktop:account-settings", listener);
    return () =>
      ipcRenderer.removeListener("desktop:account-settings", listener);
  },
});
