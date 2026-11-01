const bridge = window.desktopSettings;
const element = (id) => document.getElementById(id);
function render(info) {
  document.querySelector(
    `input[name="mode"][value="${info.mode === "remote" ? "remote" : "local"}"]`,
  ).checked = true;
  element("endpoint").value = info.configuredEndpoint || "";
  element("endpoint").disabled = info.mode !== "remote";
  element("server").textContent = info.endpoint || "서버를 시작하는 중…";
  element("status").textContent =
    info.status === "ready"
      ? "연결됨"
      : info.status === "starting"
        ? "서버를 시작하는 중…"
        : "연결 확인 필요";
  element("error").textContent = info.error;
  element("error").hidden = !info.error;
  element("data-path").textContent = info.dataDir;
  element("cli-path").textContent = info.cliPath;
  element("version").textContent =
    `WorkAnything ${info.appVersion} · Electron ${info.versions.electron} · Chromium ${info.versions.chrome}`;
  element("download-update").hidden = !info.availableUpdate;
  element("download-update").textContent = info.availableUpdate
    ? `${info.availableUpdate.version} 다운로드`
    : "";
  element("update-status").textContent = info.updateMessage || "";
  element("update-status").hidden = !info.updateMessage;
  element("runtime-root").textContent =
    info.runtimeRoot || "작업 폴더 미선택 · 원격 DB 연결은 폴더 없이 가능";
  element("runtime-state").textContent =
    info.runtimeError ||
    (info.runtimeConnected
      ? "이 기기의 Rust 실행 서비스 연결됨"
      : info.runtimeEnabled
        ? "개인 실행 켜짐 · 앱의 실행 패널에서 연결을 시작하세요"
        : "개인 실행 꺼짐");
}
let busy = false;
async function invoke(action, value) {
  if (busy) return;
  busy = true;
  for (const button of document.querySelectorAll("button"))
    button.disabled = true;
  try {
    element("error").hidden = true;
    const result = await bridge.invoke(action, value);
    render(result);
  } catch (error) {
    element("error").hidden = false;
    element("error").textContent = String(error.message ?? error).replace(
      /^Error invoking remote method ['"][^'"]+['"]:\s*(?:Error:\s*)?/,
      "",
    );
  } finally {
    busy = false;
    for (const button of document.querySelectorAll("button"))
      button.disabled = false;
  }
}
for (const radio of document.querySelectorAll('input[name="mode"]'))
  radio.addEventListener("change", () => {
    element("endpoint").disabled =
      document.querySelector('input[name="mode"]:checked').value !== "remote";
  });
element("connection").addEventListener("submit", (event) => {
  event.preventDefault();
  void invoke("save", {
    mode: document.querySelector('input[name="mode"]:checked').value,
    endpoint: element("endpoint").value,
  });
});
for (const [id, action] of [
  ["restart", "restart"],
  ["check-update", "check-update"],
  ["download-update", "download-update"],
  ["copy-cli", "copy-cli"],
  ["skills", "open-skills"],
  ["data", "open-data"],
  ["choose-runtime-root", "runtime-root"],
])
  element(id).addEventListener("click", () => void invoke(action));
element("enable-runtime").addEventListener(
  "click",
  () => void invoke("runtime-enable", { enabled: true }),
);
element("disable-runtime").addEventListener(
  "click",
  () => void invoke("runtime-enable", { enabled: false }),
);
bridge.onState(render);
void invoke("get");
