import { manifestPorts, type ChannelManifest } from "@workanything/ade-sdk";

// A single bounded data block, never parse user markup in the host document.
export function htmlManifest(source: string) {
  const tag =
    /<script\s+type\s*=\s*(?:"application\/wa-channels"|'application\/wa-channels')\s*>/gi;
  const start = tag.exec(source);
  if (!start) return;
  const text = source.slice(tag.lastIndex, tag.lastIndex + 8202);
  const end = text.search(/<\/script\s*>/i);
  if (end < 0 || end > 8192 || tag.test(source))
    throw Error("채널 선언은 8 KiB 이내의 JSON 하나만 사용할 수 있습니다.");
  const raw = text.slice(0, end);
  if (new TextEncoder().encode(raw).length > 8192)
    throw Error("채널 선언이 8 KiB를 넘습니다.");
  try {
    const parsed: ChannelManifest = JSON.parse(raw);
    manifestPorts(parsed);
    return parsed;
  } catch {
    throw Error("채널의 포트 이름, 형식과 버전을 확인하세요.");
  }
}
export const needsReactFrame = (source: string) =>
  source.includes("<!--wa:react-->");
