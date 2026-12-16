import { scopedLocalKey, type Auth } from "./api";

export type WebScreen = { id: string; title: string };
export const VFX_SCREEN: WebScreen = {
  id: "builtin-vfx",
  title: "VFX · 입자 소용돌이",
};
export const SCREEN_DRAG = "application/x-workanything-web-screen";
export function webScreenId(object: {
  kind: string;
  data: Record<string, unknown>;
}) {
  const id = object.data.webScreenId;
  return object.kind === "browser" &&
    typeof id === "string" &&
    (id === VFX_SCREEN.id ||
      /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id))
    ? id
    : null;
}
export function checkedScreenUrl(value: string) {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw Error("HTTP(S) 주소를 확인하세요.");
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.href.length > 8192
  )
    throw Error("계정 정보가 없는 HTTP(S) 주소를 입력하세요.");
  return url.href;
}
export function screenBindingKey(auth: Auth, project: string, id: string) {
  return scopedLocalKey("web-screen-url", auth, project, id);
}
