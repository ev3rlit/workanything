import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import type { DocumentSession } from "./document";
import {
  uiDesignAssetReferences,
  remapUiDesignAssets,
  type MockValue,
  type UiDesign,
} from "./uiDesign";
import {
  compileUiDesign,
  designAtViewport,
  designViewportCss,
  designAssetCss,
  designAssetValue,
} from "./uiDesignCompiler";
import { uiDesignFrameDocument } from "./uiDesignRuntime";
import { isStoredAsset, readAsset } from "./assetSource";

export type DesignFrameMessage = {
  type: string;
  key?: string;
  id?: string;
  name?: string;
  parents?: string[];
  height?: number;
  width?: number;
  hidden?: boolean;
  hiddenReason?: string;
  settled?: boolean;
  failedImages?: number;
  failedFonts?: number;
  target?: string;
  state?: Record<string, MockValue>;
};
export default function UiDesignFrame({
  design,
  session,
  mode = "canvas",
  width,
  height,
  viewportHeight = 900,
  selecting = false,
  selected = "",
  state,
  onMessage,
  title,
}: {
  design: UiDesign;
  session: DocumentSession;
  mode?: "canvas" | "present" | "test";
  width: number;
  height: number;
  viewportHeight?: number;
  selecting?: boolean;
  selected?: string;
  state?: Record<string, MockValue>;
  onMessage: (message: DesignFrameMessage) => void;
  title: string;
}) {
  const frame = useRef<HTMLIFrameElement>(null),
    callback = useRef(onMessage);
  const currentMode = useRef(mode);
  currentMode.current = mode;
  callback.current = onMessage;
  const [nonce] = useState(() => crypto.randomUUID()),
    [ready, setReady] = useState(false),
    [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const attachFrame = useCallback((node: HTMLIFrameElement | null) => {
    if (node && frame.current !== node) setReady(false);
    frame.current = node;
  }, []);
  const [prepared, setPrepared] = useState<{
    design: UiDesign;
    css: string;
    renderId: string;
  } | null>(null);
  const source = JSON.stringify(design);
  const html = useMemo(() => uiDesignFrameDocument(nonce), [nonce]);
  useEffect(() => {
    const abort = new AbortController();
    callback.current({ type: "renderStart" });
    setError("");
    setPrepared(null);
    const load = async () => {
      let copy = JSON.parse(source) as UiDesign;
      const urls = new Set(uiDesignAssetReferences(copy).filter(isStoredAsset));
      const css = await compileUiDesign(copy);
      const mapped = new Map(
        await Promise.all(
          [...urls].map(async (url) => {
            const blob = await readAsset(
              url,
              session.auth.token,
              AbortSignal.any([abort.signal, AbortSignal.timeout(15000)]),
            );
            if (blob.size > 32 * 1024 * 1024)
              throw Error("자산은 32MB 이하로 나눠 주세요.");
            const data = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result));
              reader.onerror = reject;
              reader.readAsDataURL(blob);
            });
            return [url, data] as const;
          }),
        ),
      );
      copy = remapUiDesignAssets(
        copy,
        (reference) => mapped.get(reference) ?? reference,
      );
      for (const [key, value] of Object.entries(copy.assets ?? {}))
        mapped.set(`asset:${key}`, mapped.get(value) ?? value);
      for (const spec of Object.values(copy.elements ?? {})) {
        for (const key of ["src", "poster"])
          if (spec.attrs?.[key] && mapped.has(spec.attrs[key]))
            spec.attrs[key] = mapped.get(spec.attrs[key])!;
        for (const [key, value] of Object.entries(spec.style ?? {}))
          spec.style![key] = designAssetValue(value, mapped);
      }
      const bundled = designAssetCss(css, mapped);
      if (!abort.signal.aborted)
        setPrepared({
          design: copy,
          css: bundled,
          renderId: crypto.randomUUID(),
        });
    };
    void load().catch((failure) => {
      if (!abort.signal.aborted)
        setError(failure instanceof Error ? failure.message : String(failure));
    });
    return () => abort.abort();
  }, [source, session, retry]);
  const currentRender = useRef("");
  currentRender.current = prepared?.renderId ?? "";
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (
        event.source !== frame.current?.contentWindow ||
        event.data?.channel !== "wa-ui-design" ||
        event.data.nonce !== nonce
      )
        return;
      if (
        ["wheel", "pan"].includes(event.data.type) &&
        currentMode.current === "canvas"
      ) {
        const node = frame.current,
          surface = node?.closest(".canvas-surface"),
          bounds = node?.getBoundingClientRect();
        if (
          !surface ||
          !bounds ||
          !Number.isFinite(event.data.deltaX) ||
          !Number.isFinite(event.data.deltaY)
        )
          return;
        const scale = bounds.width / (node?.clientWidth || 1),
          pan = event.data.type === "pan";
        surface.dispatchEvent(
          new WheelEvent("wheel", {
            bubbles: true,
            cancelable: true,
            deltaX: pan ? -event.data.deltaX * scale : event.data.deltaX,
            deltaY: pan ? -event.data.deltaY * scale : event.data.deltaY,
            deltaMode: event.data.deltaMode ?? 0,
            ctrlKey: !pan && Boolean(event.data.ctrlKey),
            metaKey: !pan && Boolean(event.data.metaKey),
            clientX: bounds.left + (event.data.x ?? 0) * scale,
            clientY: bounds.top + (event.data.y ?? 0) * scale,
          }),
        );
      } else if (event.data.type === "ready") setReady(true);
      else if (event.data.renderId === currentRender.current)
        callback.current(event.data as DesignFrameMessage);
    };
    addEventListener("message", receive);
    return () => removeEventListener("message", receive);
  }, [nonce]);
  const stateText = JSON.stringify(state ?? {});
  const rendered = useMemo(() => {
    if (!prepared) return null;
    try {
      return {
        ...prepared,
        ...(mode !== "test"
          ? {
              design: designAtViewport(prepared.design, viewportHeight),
              css: designViewportCss(prepared.css, viewportHeight),
            }
          : {}),
        error: "",
      };
    } catch (failure) {
      return {
        ...prepared,
        error: failure instanceof Error ? failure.message : String(failure),
      };
    }
  }, [prepared, mode, viewportHeight]);
  useEffect(() => {
    if (error || rendered?.error) callback.current({ type: "renderError" });
  }, [error, rendered]);
  useEffect(() => {
    if (ready && rendered && !rendered.error)
      frame.current?.contentWindow?.postMessage(
        {
          channel: "wa-ui-design",
          nonce,
          type: "render",
          ...rendered,
          mode,
          selecting,
          selected,
          viewportHeight,
          state: JSON.parse(stateText),
        },
        "*",
      );
  }, [
    ready,
    rendered,
    mode,
    selecting,
    selected,
    viewportHeight,
    nonce,
    stateText,
  ]);
  if (error || rendered?.error)
    return (
      <div className="ui-design-error" role="alert">
        시안을 표시하지 못했습니다. {error || rendered?.error}
        <button
          onClick={() => {
            setError("");
            setReady(false);
            setPrepared(null);
            setRetry((value) => value + 1);
          }}
        >
          다시 열기
        </button>
      </div>
    );
  return (
    <iframe
      key={retry}
      ref={attachFrame}
      className="ui-design-frame"
      title={title}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      srcDoc={html}
      style={{ width, height }}
    />
  );
}
