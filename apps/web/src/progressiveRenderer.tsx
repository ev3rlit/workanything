import { memo, useEffect, useMemo, useRef } from "react";
import runtime from "virtual:progressive-frame-runtime";
import styles from "./progressive-renderer.css?inline";
import notices from "../../../docs/features/progressive-ui/third-party-notices.txt?raw";
import type { UiScreen } from "./progressiveUi";
import { createPlayer } from "./progressiveUi";

export type ProgressiveRenderInfo = {
  screenId: string;
  runId: string;
  displayedAt: number;
  at: number;
  elementCount: number;
  elements: number;
  elementIds: string[];
};
export type ProgressiveFrameProps = {
  screen: UiScreen;
  mode: "canvas" | "edit" | "connect" | "play";
  runId?: string;
  selectedElement?: string;
  values?: Record<string, unknown>;
  onSelect?: (id: string) => void;
  onPress?: (id: string) => void;
  onInput?: (id: string, value: unknown) => void;
  onRendered?: (info: ProgressiveRenderInfo) => void;
  onEscape?: () => void;
};

function frameDocument(nonce: string) {
  const policy = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`;
  const licenseText = notices
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="${policy}"><style>${styles.replace(/<\/style/gi, "<\\/style")}</style></head><body><div id="pui-root"></div><pre hidden id="wa-third-party-notices">${licenseText}</pre><script nonce="${nonce}">window.__WA_FRAME_NONCE__=${JSON.stringify(nonce)};${runtime.replace(/<\/script/gi, "<\\/script")}</script></body></html>`;
}

/** The frame receives validated UI only, never auth, desktop bridges or source code. */
export const ProgressiveFrame = memo(function ProgressiveFrame(
  props: ProgressiveFrameProps,
) {
  const frame = useRef<HTMLIFrameElement>(null);
  const ready = useRef(false);
  const nonce = useMemo(() => crypto.randomUUID(), []);
  const document = useMemo(() => frameDocument(nonce), [nonce]);
  const latest = useRef(props);
  latest.current = props;
  const publish = () => {
    if (!ready.current) return;
    const { screen, mode, runId, selectedElement, values } = latest.current;
    frame.current?.contentWindow?.postMessage(
      {
        waProgressive: 1,
        nonce,
        method: "state",
        screen,
        mode,
        runId: runId ?? screen.screenId,
        selectedElement,
        values: values ?? {},
      },
      "*",
    );
  };
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (
        event.source !== frame.current?.contentWindow ||
        event.origin !== "null"
      )
        return;
      const value = event.data;
      if (!value || value.waProgressive !== 1 || value.nonce !== nonce) return;
      if (value.method === "ready") {
        ready.current = true;
        publish();
        return;
      }
      const current = latest.current;
      if (
        value.runId !== (current.runId ?? current.screen.screenId) ||
        value.screenId !== current.screen.screenId
      )
        return;
      if (
        value.method === "rendered" &&
        typeof value.displayedAt === "number" &&
        Array.isArray(value.elementIds) &&
        value.elementIds.length <= 1000
      ) {
        current.onRendered?.({
          screenId: value.screenId,
          runId: value.runId,
          displayedAt: value.displayedAt,
          at: value.displayedAt,
          elementCount: value.elementIds.length,
          elements: value.elementIds.length,
          elementIds: value.elementIds,
        });
      } else if (value.method === "escape" && current.mode === "play")
        current.onEscape?.();
      else if (
        typeof value.elementId === "string" &&
        value.elementId in current.screen.ui.elements
      ) {
        if (value.method === "select" && current.mode !== "play")
          current.onSelect?.(value.elementId);
        else if (value.method === "press" && current.mode === "play")
          current.onPress?.(value.elementId);
        else if (
          value.method === "input" &&
          current.mode === "play" &&
          ["string", "boolean"].includes(typeof value.value)
        )
          current.onInput?.(value.elementId, value.value);
      }
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [nonce]);
  useEffect(publish, [
    props.screen,
    props.mode,
    props.runId,
    props.selectedElement,
    props.values,
  ]);
  return (
    <iframe
      ref={frame}
      className="progressive-frame"
      title={`UI 화면 · ${props.screen.screenId}`}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      srcDoc={document}
      inert={props.mode === "canvas"}
      tabIndex={props.mode === "play" ? 0 : -1}
      style={{
        display: "block",
        width: "100%",
        height: "100%",
        border: 0,
        background: props.screen.theme === "dark" ? "#151a24" : "#fff",
      }}
    />
  );
});

/** Self-contained fixed renderer and data; no account, server, CDN or generated code. */
export function createReplayHtml(
  screens: UiScreen[],
  startId?: string,
): string {
  const player = createPlayer(screens, startId);
  const nonce = crypto.randomUUID();
  const data = JSON.stringify({
    screens: player.screens,
    startId: player.start,
  }).replace(/</g, "\\u003c");
  const html = frameDocument(nonce);
  return html.replace(
    `<script nonce="${nonce}">`,
    `<script nonce="${nonce}">window.__WA_REPLAY__=${data};`,
  );
}
