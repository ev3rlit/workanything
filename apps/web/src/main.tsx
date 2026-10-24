import { createRoot } from "react-dom/client";
import App from "./App";
import "./style.css";
import "./preferences";
import "./preferences.css";

const secureContext =
  window.isSecureContext && typeof crypto.randomUUID === "function";
createRoot(document.getElementById("root")!).render(
  secureContext ? (
    <App />
  ) : (
    <main className="connection-requirement" aria-labelledby="connection-title">
      <h1 id="connection-title">보안 연결이 필요합니다</h1>
      <p>협업 문서를 열려면 운영자가 제공한 HTTPS 주소로 접속해 주세요.</p>
      <p>
        같은 컴퓨터에서 실행 중인 서버는 localhost 또는 127.0.0.1 주소로 열 수
        있습니다. 원격 서버의 HTTP 주소에서는 편집과 오프라인 저장을 시작할 수
        없습니다.
      </p>
      <p>운영자는 설치 문서의 TLS 설정을 적용한 뒤 새 주소를 공유해 주세요.</p>
    </main>
  ),
);

if (secureContext && import.meta.env.PROD && "serviceWorker" in navigator) {
  void navigator.serviceWorker.register("/sw.js").catch(() => {
    /* The app remains usable without offline shell caching. */
  });
}
