import type { CanvasObject, DocumentSession } from "../../document";
import { readPixels, surface, asBlob } from "../art/pixels";
import { referenceIndex, version } from "../versions";
import { ade, edges, sha256 } from "../model";
import {
  sourceKey,
  type Illustration,
  type Request,
  type Rights,
} from "./context";

export function canIllustrate(object: CanvasObject) {
  return (
    object.kind === "image" ||
    ["model", "game", "art"].includes(ade(object)?.tool ?? "")
  );
}

function subject(objects: CanvasObject[], id: string) {
  const allowed = referenceIndex(objects),
    o = allowed.get(id);
  if (!o || !canIllustrate(o)) throw Error("화면을 전달할 수 없는 자료입니다.");
  if (
    edges(objects).some(
      (w) =>
        w.to === id &&
        w.relation !== "reference" &&
        (!allowed.has(w.id) || !allowed.has(w.from)),
    )
  )
    throw Error("비공개 입력과 연결된 화면은 전달할 수 없습니다.");
  return o;
}

// Read only the explicitly selected visual surface. Never rasterize the
// enclosing document, other objects, extension frames or off-origin resources.
async function selectedView(
  session: DocumentSession,
  item: CanvasObject,
  root: HTMLElement,
): Promise<CanvasImageSource & { width: number; height: number }> {
  if (item.kind === "image" || ade(item)?.tool === "art") {
    const { pixels } = await readPixels(session, item);
    const source = surface(pixels.width, pixels.height);
    source.putImageData(pixels, 0, 0);
    return source.canvas;
  }
  const name = ade(item)?.tool;
  const selector =
    name === "model"
      ? ".ade-model-viewport canvas[data-ready]"
      : ".garden-still canvas, .garden-still img, .garden-render canvas";
  const view = root
    .closest(".canvas-surface")
    ?.querySelector(
      '[data-object-id="' +
        CSS.escape(item.id) +
        '"] .ade[data-tool="' +
        name +
        '"]',
    );
  const element = view?.querySelector<HTMLCanvasElement | HTMLImageElement>(
    selector,
  );
  if (
    !element ||
    !element.isConnected ||
    !element.getClientRects().length ||
    !element.width ||
    !element.height
  )
    throw Error(
      "자료와 에이전트가 함께 보이도록 화면을 조정한 뒤 다시 검토하세요.",
    );
  if (
    element instanceof HTMLImageElement &&
    !element.src.startsWith("data:image/png;")
  )
    throw Error("현재 장면을 읽을 수 없습니다.");
  return element;
}
export async function illustrate(
  session: DocumentSession,
  packet: Request,
  grants: Map<string, Rights>,
  root: HTMLElement,
) {
  const captures: Illustration[] = [];
  let total = 0;
  for (const row of packet.inputs) {
    const grant = grants.get(sourceKey(row.canvas, row.id));
    if (!grant?.picture) continue;
    if (!grant.send || !grant.read || row.canvas !== session.canvasId)
      throw Error("현재 캔버스에서 승인한 자료만 캡처할 수 있습니다.");
    if (captures.length === 8)
      throw Error("이미지는 한 요청에 최대 8개입니다.");
    const item = subject(session.snapshot().objects, row.id);
    const source = await selectedView(session, item, root);
    const ratio = Math.min(1, 640 / Math.max(source.width, source.height));
    const width = Math.max(1, Math.round(source.width * ratio)),
      height = Math.max(1, Math.round(source.height * ratio));
    const target = surface(width, height);
    target.drawImage(source, 0, 0, width, height);
    const file = await asBlob(target.canvas, "image/webp", 0.87);
    if (file.type !== "image/webp")
      throw Error("WebP 변환을 사용할 수 없습니다.");
    total += file.size;
    if (total > 480_000)
      throw Error("선택한 화면의 합이 480KB를 넘습니다. 이미지를 줄이세요.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 8192)
      binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    captures.push({
      id: item.id,
      canvas: row.canvas,
      width,
      height,
      mime: "image/webp",
      digest: await sha256(bytes),
      sourceHash: (await version(item)).hash,
      base64: btoa(binary),
    });
  }
  if (captures.length) packet.illustrations = captures;
  if (new TextEncoder().encode(JSON.stringify(packet)).byteLength > 960_000)
    throw Error("외부 요청이 960KB를 넘습니다. 자료를 나눠 주세요.");
  return packet;
}
export async function confirmImages(
  session: DocumentSession,
  packet: Request,
  objects = session.snapshot().objects,
) {
  for (const image of packet.illustrations ?? []) {
    const item = subject(objects, image.id);
    if (
      image.canvas !== session.canvasId ||
      (await version(item)).hash !== image.sourceHash
    )
      throw Error("이미지 원본이 변경되었습니다. 다시 검토하세요.");
  }
}
