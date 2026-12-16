import { useEffect, useRef, useState } from "react";
import {
  Camera,
  Link2,
  Unplug,
  Image as Picture,
  RotateCcw,
} from "lucide-react";
import { personalDeviceRequest, uploadSessionAsset } from "./api";
import {
  BrowserContent,
  browserRecord,
  type BrowserSession,
} from "./BrowserPanel";
import type { CanvasObject, DocumentSession } from "./document";
import { htmlPreviewDocument } from "./htmlFrameDocument";
import { captureScript } from "./htmlCaptureLibrary";
import { demoGestures } from "./webScreenGestures";
import { isStoredAsset } from "./assetSource";
import { useAssetSource } from "./useAssetSource";
import { checkedScreenUrl, screenBindingKey, VFX_SCREEN } from "./webScreens";

export default function WebScreenSurface({
  session,
  project,
  object,
  id,
  live,
  setLive,
  editable,
}: {
  session: DocumentSession;
  project: string;
  object: CanvasObject;
  id: string;
  live: boolean;
  setLive: (open: boolean) => void;
  editable: boolean;
}) {
  const demo = id === VFX_SCREEN.id;
  const [frameDoc, setFrameDoc] = useState(""),
    [remote, setRemote] = useState(""),
    [error, setError] = useState("");
  const [retry, setRetry] = useState(0),
    [capturing, setCapturing] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null),
    root = useRef<HTMLDivElement>(null);
  const nonce = useRef(""),
    ticket = useRef(""),
    generation = useRef(0);
  const snapshot = object.data.snapshot as { url?: string } | undefined;
  const { source: cover, error: coverError } = useAssetSource(
    typeof snapshot?.url === "string" && isStoredAsset(snapshot.url)
      ? snapshot.url
      : null,
    session.auth.token,
    session.auth.projectSession ?? null,
  );
  const focusCanvas = () =>
    root.current
      ?.closest<HTMLElement>('[data-testid="canvas-surface"]')
      ?.focus({ preventScroll: true });
  useEffect(() => {
    const epoch = ++generation.current;
    let owned = "";
    const controller = new AbortController();
    const current = () => generation.current === epoch;
    setFrameDoc("");
    setRemote("");
    setError("");
    setCapturing(false);
    ticket.current = "";
    if (!live || !editable) return;
    const base = `/canvases/${session.canvasId}/runtime/browsers`;
    const scope = { projectSession: session.auth.projectSession ?? null };
    const release = (sid: string) => {
      browserRecord(session, object.id).detach(sid);
      void personalDeviceRequest(
        base + "/" + sid,
        "DELETE",
        undefined,
        "json",
        scope,
      ).catch(() => {});
    };
    const start = async () => {
      if (demo) {
        const res = await fetch(
          import.meta.env.BASE_URL + "html-templates/vfx.html",
          { signal: controller.signal, credentials: "omit" },
        );
        if (!res.ok) throw Error("내장 VFX 화면을 열지 못했습니다.");
        const html = await res.text();
        if (!current()) return;
        nonce.current = crypto.randomUUID();
        setFrameDoc(
          htmlPreviewDocument(
            html,
            nonce.current,
            captureScript +
              "\n;(" +
              demoGestures.toString() +
              ")(" +
              JSON.stringify(nonce.current) +
              ");",
          ),
        );
      } else {
        const saved = localStorage.getItem(
          screenBindingKey(session.auth, project, id),
        );
        if (!saved) throw Error("탐색기에서 이 기기의 주소를 연결하세요.");
        await session.flushLocal();
        if (!current()) return;
        const result = await personalDeviceRequest<{ session: BrowserSession }>(
          base,
          "POST",
          {
            objectId: object.id,
            url: checkedScreenUrl(saved),
            device: "desktop",
            shared: false,
          },
          "json",
          scope,
        );
        if (!current()) {
          release(result.session.id);
          return;
        }
        owned = result.session.id;
        browserRecord(session, object.id).adopt(result.session);
        setRemote(owned);
      }
    };
    const timer = setTimeout(
      () =>
        void start().catch((e) => {
          if (current()) setError(e instanceof Error ? e.message : String(e));
        }),
      0,
    );
    return () => {
      generation.current++;
      clearTimeout(timer);
      controller.abort();
      if (owned) release(owned);
    };
  }, [session, project, id, object.id, demo, editable, live, retry]);
  useEffect(() => {
    if (!demo || !live) return;
    const receive = (event: MessageEvent) => {
      const m = event.data,
        element = frame.current;
      if (
        !element ||
        event.source !== element.contentWindow ||
        event.origin !== "null" ||
        m?.channel !== "workanything.html.v1" ||
        m.nonce !== nonce.current
      )
        return;
      if (m.type === "screen-exit") {
        focusCanvas();
        return;
      }
      if (
        m.type !== "screen-wheel" ||
        ![m.dx, m.dy, m.x, m.y].every(Number.isFinite)
      )
        return;
      const box = element.getBoundingClientRect();
      root.current?.closest('[data-testid="canvas-surface"]')?.dispatchEvent(
        new WheelEvent("wheel", {
          bubbles: true,
          cancelable: true,
          deltaX: m.dx,
          deltaY: m.dy,
          ctrlKey: m.zoom === true,
          clientX: box.x + box.width * m.x,
          clientY: box.y + box.height * m.y,
        }),
      );
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [demo, live]);
  async function save(png: string, epoch: number) {
    if (
      !/^data:image\/png;base64,[a-zA-Z0-9+/=]+$/.test(png) ||
      png.length > 12_000_000
    )
      throw Error("화면을 캡처하지 못했습니다.");
    const valid = () =>
      generation.current === epoch &&
      session.editable &&
      !session.viewOnly &&
      session
        .snapshot()
        .objects.some(
          (o) =>
            o.id === object.id && o.data.webScreenId === id && !o.data.locked,
        );
    if (!valid()) return;
    const bytes = Uint8Array.from(atob(png.slice(png.indexOf(",") + 1)), (c) =>
      c.charCodeAt(0),
    );
    const asset = await uploadSessionAsset(
      new Blob([bytes], { type: "image/png" }),
      "web-screen.png",
      session,
      project,
    );
    if (valid())
      await session.update(object.id, {
        data: {
          snapshot: {
            kind: "browser",
            url: asset.url,
            assetId: asset.id,
            observedAt: new Date().toISOString(),
          },
        },
      });
  }
  async function capture() {
    if (ticket.current) return;
    const request = crypto.randomUUID(),
      epoch = generation.current;
    ticket.current = request;
    setCapturing(true);
    setError("");
    try {
      let png: string;
      if (demo) {
        const target = frame.current?.contentWindow;
        if (!target) throw Error("화면을 준비 중입니다.");
        png = await new Promise<string>((resolve, reject) => {
          const end = () => {
            window.removeEventListener("message", receive);
            clearTimeout(timer);
          };
          const receive = (event: MessageEvent) => {
            const m = event.data;
            if (
              event.source !== target ||
              event.origin !== "null" ||
              m?.channel !== "workanything.html.v1" ||
              m.nonce !== nonce.current ||
              m.request !== request
            )
              return;
            if (m.type === "preview" || m.type === "preview-error") {
              end();
              if (m.type === "preview") resolve(m.png);
              else reject(Error("화면 캡처에 실패했습니다."));
            }
          };
          const timer = setTimeout(() => {
            end();
            reject(Error("화면 캡처 시간이 초과되었습니다."));
          }, 15000);
          window.addEventListener("message", receive);
          target.postMessage(
            {
              channel: "workanything.html.v1",
              nonce: nonce.current,
              type: "preview",
              request,
            },
            "*",
          );
        });
      } else {
        const record = browserRecord(session, object.id);
        if (!remote || record.state.active?.id !== remote)
          throw Error("연결 상태를 확인하세요.");
        const result = await record.act({ type: "capture", element: false });
        if (!result.capture) throw Error("화면 캡처에 실패했습니다.");
        png = "data:image/png;base64," + result.capture.image;
      }
      await save(png, epoch);
    } catch (e) {
      if (epoch === generation.current)
        setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (ticket.current === request) {
        ticket.current = "";
        setCapturing(false);
      }
    }
  }
  return (
    <div ref={root} className="ws-surface">
      {live && frameDoc ? (
        <iframe
          ref={frame}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          title={object.title}
          srcDoc={frameDoc}
        />
      ) : live && remote ? (
        <BrowserContent
          session={session}
          object={object}
          readOnly={!editable}
          expectedSessionId={remote}
          webScreen
          onEscape={focusCanvas}
        />
      ) : cover ? (
        <img alt={object.title + " 고정 화면"} src={cover} draggable={false} />
      ) : (
        <strong className="ws-cover-title">{object.title}</strong>
      )}
      {(!live || (!frameDoc && !remote)) && (
        <div className="ws-cover-actions">
          {cover && <Picture size={16} aria-label="고정 화면" />}
          {editable && (!live || error) && (
            <button
              type="button"
              aria-label="화면 연결"
              title="화면 연결"
              onClick={() => {
                if (live) setRetry((n) => n + 1);
                else setLive(true);
              }}
            >
              {error ? <RotateCcw size={19} /> : <Link2 size={19} />}
            </button>
          )}
        </div>
      )}
      {live && editable && (
        <div className="ws-session-actions">
          <button
            type="button"
            title="화면 고정"
            aria-label="화면 고정"
            disabled={capturing || (!frameDoc && !remote)}
            onClick={() => void capture()}
          >
            <Camera size={16} />
          </button>
          <button
            type="button"
            title="연결 닫기"
            aria-label="연결 닫기"
            onClick={() => {
              setLive(false);
              focusCanvas();
            }}
          >
            <Unplug size={16} />
          </button>
        </div>
      )}
      {(error || coverError) && <p role="alert">{error || coverError}</p>}
    </div>
  );
}
