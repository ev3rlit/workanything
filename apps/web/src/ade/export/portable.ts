import type { Application } from "./contract";

function protect(value: string) {
  return value
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026");
}
export function html(
  value: Application,
  source: string,
  notices: string,
  styles: string,
  nonce = crypto.randomUUID(),
) {
  const data = JSON.stringify(value);
  if (new TextEncoder().encode(data).length > 16 * 1024 * 1024)
    throw Error("단일 앱 크기를 줄여 주세요.");
  if (/<\/script[\s/>]/i.test(source) || /<\/style[\s/>]/i.test(styles))
    throw Error("내장 코드의 문서 경계를 확인하세요.");
  const csp =
    "default-src 'none'; base-uri 'none'; form-action 'none'; script-src 'nonce-" +
    nonce +
    "'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'";
  return (
    '<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' +
    csp +
    '"><meta name="viewport" content="width=device-width, initial-scale=1"><title>' +
    value.title
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;") +
    "</title><style>" +
    styles +
    '</style></head><body><main id="root"></main>' +
    '<script type="application/json" id="wa-source">' +
    protect(data) +
    "</script>" +
    '<script type="application/json" id="wa-licenses">' +
    protect(JSON.stringify(notices)) +
    "</script>" +
    '<script nonce="' +
    nonce +
    '">' +
    source +
    "</script></body></html>"
  );
}
export async function bundle(value: Application) {
  const [{ default: styles }, { default: source, notices }] = await Promise.all(
    [import("./portable.css?raw"), import("virtual:ade-app-runtime")],
  );
  return html(value, source, notices, styles);
}
