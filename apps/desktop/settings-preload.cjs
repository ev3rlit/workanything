const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld(
  "desktopSettings",
  Object.freeze({
    invoke: (action, value) =>
      ipcRenderer.invoke("desktop:settings", action, value),
    onState: (callback) => {
      const listener = (_event, value) => callback(value);
      ipcRenderer.on("desktop:state", listener);
      return () => ipcRenderer.removeListener("desktop:state", listener);
    },
  }),
);
