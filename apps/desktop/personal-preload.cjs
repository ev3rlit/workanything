const { contextBridge, ipcRenderer } = require("electron");
// No paths, secrets, raw IPC, arbitrary HTTP or execution capabilities cross this bridge.
contextBridge.exposeInMainWorld("workanythingPersonal", {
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
