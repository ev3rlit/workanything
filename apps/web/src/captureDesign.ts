import { toCanvas } from "html-to-image";
import type { CanvasObject, DocumentSession } from "./document";
import { isStoredAsset, readAsset } from "./assetSource";
import { materialMetrics } from "./materials";
const fontCache = new WeakMap<DocumentSession, Map<string, Promise<string>>>();
async function fontCss(
  element: HTMLElement,
  session: DocumentSession,
  signal: AbortSignal,
) {
  const families = [element, ...element.querySelectorAll<HTMLElement>("*")].map(
    (node) => getComputedStyle(node).fontFamily,
  );
  const fonts = session
    .snapshot()
    .objects.filter((item) => item.kind === "font")
    .map(
      (item) => item.data.font as { family: string; url: string } | undefined,
    )
    .filter(
      (font): font is { family: string; url: string } =>
        !!font && families.some((value) => value.includes(font.family)),
    );
  if (fonts.length > 8)
    throw new Error("한 효과의 첨부 폰트는 최대 8개입니다.");
  let cache = fontCache.get(session);
  if (!cache) {
    cache = new Map();
    fontCache.set(session, cache);
  }
  return (
    await Promise.all(
      fonts.map(async (font) => {
        const key = JSON.stringify(font);
        let loaded = cache!.get(key);
        if (!loaded) {
          loaded = (async () => {
            if (!isStoredAsset(font.url))
              throw new Error("효과 폰트는 자체 서버의 문서 첨부여야 합니다.");
            const blob = await readAsset(font.url, session.auth.token, signal);
            if (blob.size > 2 * 1024 * 1024)
              throw new Error(
                "효과에 포함하는 폰트는 파일별 2 MiB 이내입니다.",
              );
            materialMetrics.embeddedFontBytes += blob.size;
            const data = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result));
              reader.onerror = () => reject(reader.error);
              reader.readAsDataURL(blob);
            });
            return `@font-face{font-family:${JSON.stringify(font.family)};src:url("${data}");font-style:normal;font-weight:normal;}`;
          })();
          cache!.set(key, loaded);
          if (cache!.size > 8) cache!.delete(cache!.keys().next().value!);
          loaded.catch(() => cache!.delete(key));
        }
        return loaded;
      }),
    )
  ).join("\n");
}
/** Capture a bounded real DOM subtree. The private clone avoids changing the user's live layer. */
export async function captureDesignNode(
  element: HTMLElement,
  object: CanvasObject,
  session: DocumentSession,
  includeEffects: boolean,
): Promise<HTMLCanvasElement> {
  const started = performance.now();
  if (element.dataset.resourcesError === "true")
    throw new Error(
      "배경 첨부를 읽지 못해 효과를 캡처하지 않았습니다. 연결과 권한을 확인하세요.",
    );
  if (
    object.width > 1024 ||
    object.height > 1024 ||
    object.width < 1 ||
    object.height < 1 ||
    element.querySelectorAll("*").length > 512
  )
    throw new Error("콘텐츠 효과는 1024×1024·512 DOM 요소 이내입니다.");
  const controller = new AbortController(),
    timeout = setTimeout(() => controller.abort(), 8000);
  let holder: HTMLDivElement | undefined;
  try {
    const until = performance.now() + 5000;
    while (
      [...element.querySelectorAll("img")].some(
        (image) => !image.src || !image.complete,
      )
    ) {
      if (performance.now() > until)
        throw new Error(
          "첨부 이미지가 아직 준비되지 않았습니다. 연결을 확인하고 다시 시도하세요.",
        );
      await new Promise((resolve) => setTimeout(resolve, 30));
      controller.signal.throwIfAborted();
    }
    const css = await fontCss(element, session, controller.signal);
    controller.signal.throwIfAborted();
    const clone = element.cloneNode(true) as HTMLElement;
    const sourceCanvases = element.querySelectorAll("canvas"),
      clones = clone.querySelectorAll("canvas");
    sourceCanvases.forEach((canvas, index) => {
      clones[index].width = canvas.width;
      clones[index].height = canvas.height;
      clones[index].getContext("2d")?.drawImage(canvas, 0, 0);
    });
    if (!includeEffects) {
      clone.classList.remove("shader-effect-rendered");
      clone.querySelector(":scope > .shader-effect-surface")?.remove();
    }
    clone
      .querySelectorAll(".design-issue,.material-pending,.shader-error")
      .forEach((node) => node.remove());
    clone
      .querySelectorAll(".design-child-selected")
      .forEach((node) => node.classList.remove("design-child-selected"));
    const computed = getComputedStyle(element);
    for (const name of [
      "font-family",
      "font-size",
      "font-weight",
      "line-height",
      "color",
    ])
      if (!clone.style.getPropertyValue(name))
        clone.style.setProperty(name, computed.getPropertyValue(name));
    Object.assign(clone.style, {
      position: "relative",
      left: "0",
      top: "0",
      width: `${object.width}px`,
      height: `${object.height}px`,
      transform: "none",
    });
    holder = document.createElement("div");
    holder.setAttribute("aria-hidden", "true");
    holder.inert = true;
    Object.assign(holder.style, {
      position: "fixed",
      left: "-100000px",
      top: "0",
      width: `${object.width}px`,
      height: `${object.height}px`,
      pointerEvents: "none",
    });
    holder.append(clone);
    document.body.append(holder);
    const operation = toCanvas(clone, {
      width: object.width,
      height: object.height,
      pixelRatio: 1,
      fontEmbedCSS: css,
      fetchRequestInit: { signal: controller.signal },
    });
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) =>
        controller.signal.addEventListener(
          "abort",
          () => reject(new Error("콘텐츠 캡처의 8초 제한을 초과했습니다.")),
          { once: true },
        ),
      ),
    ]);
  } finally {
    clearTimeout(timeout);
    controller.abort();
    holder?.remove();
    const elapsed = performance.now() - started;
    materialMetrics.captures++;
    materialMetrics.captureTotalMs += elapsed;
    materialMetrics.captureMaxMs = Math.max(
      materialMetrics.captureMaxMs,
      elapsed,
    );
  }
}
