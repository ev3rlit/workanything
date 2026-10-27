import type { CanvasObject } from "./document";
import {
  resolveUiDesign,
  remapUiDesignAssets,
  UI_DESIGN_LIMITS,
} from "./uiDesign";
import {
  compileUiDesign,
  designAtViewport,
  designViewportCss,
  designAssetCss,
  designAssetValue,
} from "./uiDesignCompiler";
import { uiDesignFrameDocument } from "./uiDesignRuntime";

export type UiDesignSnapshot = {
  html: string;
  fonts: string;
  width: number;
  height: number;
};
/** A bounded static DOM snapshot from the same sandbox renderer. It never enables authored code. */
export async function snapshotUiDesign(
  object: CanvasObject,
  objects: CanvasObject[],
  assets: Map<string, string>,
  signal?: AbortSignal,
): Promise<UiDesignSnapshot> {
  let design = remapUiDesignAssets(
    resolveUiDesign(object, objects),
    (reference) => assets.get(reference) ?? reference,
  );
  let css = await compileUiDesign(design);
  const bindings = new Map(
    Object.entries(design.assets ?? {}).map(([key, value]) => [
      `asset:${key}`,
      value,
    ]),
  );
  for (const [key, value] of Object.entries(design.assets ?? {})) {
    const reference = `asset:${key}`;
    for (const element of Object.values(design.elements ?? {})) {
      for (const attribute of ["src", "poster"])
        if (element.attrs?.[attribute] === reference)
          element.attrs[attribute] = value;
    }
  }
  for (const element of Object.values(design.elements ?? {}))
    for (const [property, value] of Object.entries(element.style ?? {}))
      element.style![property] = designAssetValue(value, bindings);
  css = designAssetCss(css, bindings);
  if (signal?.aborted) throw Error("시안 출력이 취소되었습니다.");
  design = designAtViewport(design, 900);
  css = designViewportCss(css, 900);
  const nonce = crypto.randomUUID(),
    renderId = crypto.randomUUID();
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = `position:fixed;left:-20000px;top:0;border:0;width:${Math.min(2560, Math.max(240, object.width))}px;height:900px`;
  frame.srcdoc = uiDesignFrameDocument(nonce).replace(
    "img-src data: blob: https: http:",
    "img-src data: blob:",
  );
  return new Promise((resolve, reject) => {
    let requested = false;
    const cleanup = () => {
      clearTimeout(timer);
      removeEventListener("message", receive);
      signal?.removeEventListener("abort", abort);
      frame.remove();
    };
    const fail = (error: Error) => {
      cleanup();
      reject(error);
    };
    const abort = () => fail(Error("시안 출력이 취소되었습니다."));
    const receive = (event: MessageEvent) => {
      const value = event.data;
      if (
        event.source !== frame.contentWindow ||
        value?.channel !== "wa-ui-design" ||
        value.nonce !== nonce
      )
        return;
      if (value.type === "ready")
        frame.contentWindow!.postMessage(
          {
            channel: "wa-ui-design",
            nonce,
            type: "render",
            renderId,
            design,
            css,
            mode: "canvas",
            selecting: false,
            selected: "",
            viewportHeight: 900,
            state: {},
          },
          "*",
        );
      else if (
        value.renderId === renderId &&
        value.type === "measure" &&
        !requested
      ) {
        requested = true;
        frame.contentWindow!.postMessage(
          { channel: "wa-ui-design", nonce, type: "snapshot" },
          "*",
        );
      } else if (value.renderId === renderId && value.type === "snapshot") {
        if (
          typeof value.html !== "string" ||
          value.html.length > 16 * 1024 * 1024 ||
          !Number.isFinite(value.height) ||
          value.height > UI_DESIGN_LIMITS.height
        ) {
          fail(
            Error("시안 정적 출력 한도를 넘었습니다. 화면을 나눠 출력하세요."),
          );
          return;
        }
        cleanup();
        resolve({
          html: value.html,
          fonts: typeof value.fonts === "string" ? value.fonts : "",
          width: value.width,
          height: value.height,
        });
      } else if (value.type === "snapshotError")
        fail(Error("시안 정적 표시를 만들지 못했습니다."));
    };
    const timer = setTimeout(
      () =>
        fail(
          Error(
            "시안 출력 제한 시간 15초를 넘었습니다. 자산/글꼴과 화면 크기를 확인하세요.",
          ),
        ),
      15000,
    );
    addEventListener("message", receive);
    signal?.addEventListener("abort", abort, { once: true });
    document.body.append(frame);
  });
}
