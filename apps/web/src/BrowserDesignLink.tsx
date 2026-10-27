import { useEffect, useState, useRef } from "react";
import type { DocumentSession } from "./document";
import { hasDesktopPersonalStore } from "./personalStore";
import {
  bindBrowserDesignSession,
  updateBrowserDesignTitle,
  createBrowserDesignLink,
  disconnectBrowserDesignLink,
  useBrowserDesignLink,
} from "./browserDesignBridge";
import "./ui-design.css";

export default function BrowserDesignLink({
  session,
  title,
  active,
}: {
  session: DocumentSession;
  title: string;
  active: boolean;
}) {
  const status = useBrowserDesignLink(),
    [open, setOpen] = useState(false),
    [error, setError] = useState("");
  const available = session.personal && !hasDesktopPersonalStore();
  const titleRef = useRef(title);
  titleRef.current = title;
  useEffect(() => {
    if (available && active)
      return bindBrowserDesignSession(session, titleRef.current);
  }, [available, active, session]);
  useEffect(() => updateBrowserDesignTitle(session, title), [session, title]);
  if (!available || !active) return null;
  const connect = async () => {
    setError("");
    try {
      const descriptor = await createBrowserDesignLink(),
        url = URL.createObjectURL(
          new Blob([JSON.stringify(descriptor, null, 2)], {
            type: "application/json",
          }),
        ),
        link = document.createElement("a");
      link.href = url;
      link.download = "workanything-cli-link.json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  };
  return (
    <div
      className="browser-design-link"
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <button aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        CLI 연결{status.paired ? "됨" : ""}
      </button>
      {open ? (
        <section aria-label="브라우저 개인 시안 CLI 연결">
          <strong>내 외부 AI 도구와 연결</strong>
          <p>
            이 창의 활성 개인 캔버스 문맥을 읽고 UI 시안을 생성·수정합니다.
            원본은 브라우저에 저장하고, 현재 서버는 연결 중인 원문과 변경을
            메모리에서만 전달합니다. 팀에 공유하거나 계정을 만들지 않습니다.
          </p>
          <button
            disabled={status.busy || !session.editable}
            onClick={() => void connect()}
          >
            {status.connected ? "새 CLI 연결 파일" : "CLI 연결 파일 다운로드"}
          </button>
          <p>다운로드한 파일을 외부 도구에서 한 번 연결하세요.</p>
          <code>
            wa design connect --input &lt;workanything-cli-link.json 경로&gt;
          </code>
          <p>
            그다음 요소를 선택하고 피드백하면 됩니다. 파일은 2분 동안 한 번만
            사용할 수 있으며 사용 뒤에는 연결 키로 쓸 수 없습니다.
          </p>
          {status.message ? <p role="status">{status.message}</p> : null}
          {status.connected ? (
            <button
              onClick={() =>
                void disconnectBrowserDesignLink().catch((failure) =>
                  setError(failure.message),
                )
              }
            >
              CLI 연결 해제
            </button>
          ) : null}
          <button onClick={() => setOpen(false)}>연결 안내 닫기</button>
          {error ? <p role="alert">{error}</p> : null}
        </section>
      ) : null}
    </div>
  );
}
