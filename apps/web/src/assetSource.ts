import { apiUrl, serverUrlForToken } from "./api";
import { readPersonalAsset, PERSONAL_ASSET_PREFIX } from "./personalStore";

export function isStoredAsset(value: string): boolean {
  if (value.startsWith(PERSONAL_ASSET_PREFIX)) return true;
  try {
    return /^\/api\/(assets\/|snapshots\/[^/]+\/versions\/\d+\/assets\/)/.test(
      new URL(value, location.origin).pathname,
    );
  } catch {
    return false;
  }
}
/** Only attach team credentials to the selected authority's known asset route. */
export async function readAsset(
  value: string,
  token: string,
  signal?: AbortSignal,
  projectSession?: string | null,
): Promise<Blob> {
  if (value.startsWith(PERSONAL_ASSET_PREFIX))
    return readPersonalAsset(value, projectSession);
  const url = new URL(value, location.origin);
  const stored = isStoredAsset(value);
  if (!token && url.pathname.startsWith("/api/assets/"))
    throw new Error(
      "팀 첨부는 해당 서버에 로그인한 팀 문서에서 열 수 있습니다.",
    );
  if (
    stored &&
    ![location.origin, serverUrlForToken(token)].includes(url.origin)
  )
    throw new Error("이 문서의 서버에 속한 첨부가 아닙니다.");
  const source = stored
    ? apiUrl(url.pathname.slice(4) + url.search, token)
    : url.href;
  const response = await fetch(source, {
    signal,
    headers: stored && token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!response.ok) throw new Error(`첨부 접근 실패 (${response.status})`);
  return response.blob();
}
