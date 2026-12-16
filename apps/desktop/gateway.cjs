const http = require("node:http");
const https = require("node:https");
const { randomBytes, timingSafeEqual } = require("node:crypto");
const { readFile, stat } = require("node:fs/promises");
const path = require("node:path");

function devicePath(value) {
  const pathname = new URL(value, "http://localhost").pathname;
  return (
    /^\/api\/runtime(?:\/|$)/.test(pathname) ||
    /^\/api\/canvases\/[^/]+\/runtime(?:\/|$)/.test(pathname)
  );
}
function personalDeviceMethod(method, pathname) {
  if (["GET", "POST", "PATCH", "DELETE"].includes(method)) return true;
  return (
    method === "PUT" &&
    /^\/canvases\/[a-zA-Z0-9-]{1,128}\/runtime\/workspaces\/[a-zA-Z0-9._-]{1,128}\/file$/.test(
      pathname,
    )
  );
}
function deviceFailureMessage(failure, status) {
  const code =
    typeof failure?.code === "string" &&
    /^[A-Z][A-Z0-9_]{0,63}$/.test(failure.code)
      ? failure.code
      : "DEVICE_HTTP_ERROR";
  const message =
    typeof failure?.message === "string"
      ? failure.message.slice(0, 4000)
      : `개인 실행 요청 실패 (${status})`;
  return `${code} · ${message}`;
}
function equal(a, b) {
  const left = Buffer.from(String(a)),
    right = Buffer.from(String(b));
  return left.length === right.length && timingSafeEqual(left, right);
}
const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".bcmap": "application/octet-stream",
  ".ttf": "font/ttf",
};
function headersFor(request, target, cookieName) {
  const headers = { ...request.headers, host: target.host };
  for (const name of [
    "connection",
    "proxy-connection",
    "x-wa-device-key",
    "x-wa-device-relay",
    "x-wa-device-lease",
  ])
    delete headers[name];
  // The gateway's browser grant is never sent to a collaboration server.
  if (headers.cookie) {
    headers.cookie = headers.cookie
      .split(";")
      .filter((value) => !value.trim().startsWith(cookieName + "="))
      .join(";");
    if (!headers.cookie) delete headers.cookie;
  }
  if (headers.origin) headers.origin = target.origin;
  if (headers.referer) delete headers.referer;
  return headers;
}
function failure(response, status, code, message) {
  if (response.headersSent) return response.destroy();
  response.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify({ ok: false, code, message }));
}

/** A trusted bundled UI. It proxies data, never scripts from the authority. */
async function createGateway(options) {
  const ticket = randomBytes(32).toString("hex"),
    grant = randomBytes(32).toString("hex"),
    cookieName = "wa_desktop_" + randomBytes(8).toString("hex"),
    sockets = new Set();
  let origin = "",
    stopped = false;
  function trusted(request, websocket = false) {
    if (request.headers.host !== new URL(origin).host) return false;
    if (request.headers.origin && request.headers.origin !== origin)
      return false;
    if (websocket && request.headers.origin !== origin) return false;
    if (
      request.headers["sec-fetch-site"] &&
      !["same-origin", "none"].includes(request.headers["sec-fetch-site"])
    )
      return false;
    return (request.headers.cookie ?? "")
      .split(";")
      .some((value) => equal(value.trim(), cookieName + "=" + grant));
  }
  async function handler(request, response) {
    if (request.headers.host !== new URL(origin).host)
      return failure(
        response,
        403,
        "DEVICE_ORIGIN",
        "이 앱의 로컬 화면에서 연결하세요.",
      );
    const url = new URL(request.url, origin);
    if (url.pathname === "/__desktop/bootstrap") {
      if (
        request.method !== "GET" ||
        !equal(url.searchParams.get("ticket"), ticket) ||
        (request.headers.origin && request.headers.origin !== origin) ||
        (request.headers["sec-fetch-site"] &&
          !["none", "same-origin"].includes(request.headers["sec-fetch-site"]))
      )
        return failure(
          response,
          403,
          "DEVICE_ORIGIN",
          "앱 연결을 다시 여세요.",
        );
      response.writeHead(302, {
        Location: "/",
        "Set-Cookie": `${cookieName}=${grant}; HttpOnly; SameSite=Strict; Path=/`,
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      });
      response.end();
      return;
    }
    if (!trusted(request))
      return failure(
        response,
        403,
        "DEVICE_ORIGIN",
        "데스크톱 앱에서 다시 연결하세요.",
      );
    if (url.pathname === "/__desktop/info") {
      response.writeHead(200, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      response.end(JSON.stringify(options.info()));
      return;
    }
    if (url.pathname === "/api/logout" && request.method === "POST")
      await options.logout?.();
    if (url.pathname.startsWith("/api/")) {
      const local = devicePath(request.url),
        device = options.device();
      if (local && !device)
        return failure(
          response,
          503,
          "DEVICE_UNAVAILABLE",
          "이 기기의 실행 서비스가 꺼져 있습니다. 앱 연결 설정에서 켜세요.",
        );
      const target = new URL(local ? device.endpoint : options.authority()),
        headers = headersFor(request, target, cookieName);
      if (local) {
        headers["x-wa-device-key"] = device.key;
        if (/^Bearer \S+$/i.test(headers.authorization ?? ""))
          void options.runtimeAccess?.(headers.authorization);
      }
      const upstream = (target.protocol === "https:" ? https : http).request(
        {
          hostname: target.hostname,
          port: target.port,
          path: request.url,
          method: request.method,
          headers,
        },
        (result) => {
          const outgoing = { ...result.headers };
          if (outgoing["set-cookie"])
            outgoing["set-cookie"] = outgoing["set-cookie"].filter(
              (value) => !value.startsWith(cookieName + "="),
            );
          delete outgoing["access-control-allow-origin"];
          response.writeHead(result.statusCode, outgoing);
          result.pipe(response);
        },
      );
      upstream.setTimeout(35000, () =>
        upstream.destroy(new Error("upstream timeout")),
      );
      upstream.on("error", () =>
        failure(
          response,
          502,
          local ? "DEVICE_UNAVAILABLE" : "AUTHORITY_UNAVAILABLE",
          local
            ? "이 기기의 실행 서비스 연결을 확인하세요."
            : "협업 서버에 연결할 수 없습니다.",
        ),
      );
      request.on("aborted", () => upstream.destroy());
      request.pipe(upstream);
      return;
    }
    if (!["GET", "HEAD"].includes(request.method))
      return failure(response, 405, "METHOD", "지원하지 않는 요청입니다.");
    try {
      let decoded = decodeURIComponent(url.pathname);
      if (decoded.includes("\0") || decoded.includes("\\"))
        throw new Error("path");
      let file = path.resolve(options.webDir, "." + decoded);
      if (!file.startsWith(path.resolve(options.webDir) + path.sep))
        file = path.join(options.webDir, "index.html");
      if (!(await stat(file).catch(() => null))?.isFile())
        file = path.join(options.webDir, "index.html");
      const bytes = await readFile(file);
      response.writeHead(200, {
        "Content-Type": mime[path.extname(file)] ?? "application/octet-stream",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Cache-Control": "no-cache",
      });
      response.end(request.method === "HEAD" ? undefined : bytes);
    } catch {
      failure(
        response,
        404,
        "WEB_NOT_FOUND",
        "설치한 앱의 화면 파일을 확인하세요.",
      );
    }
  }
  const server = http.createServer(
    (request, response) =>
      void handler(request, response).catch(() =>
        failure(response, 500, "GATEWAY_ERROR", "앱 연결을 다시 여세요."),
      ),
  );
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  server.on("upgrade", (request, socket, head) => {
    if (
      !trusted(request, true) ||
      !/^\/api\/canvases\/[^/]+\/ws$/.test(
        new URL(request.url, origin).pathname,
      )
    ) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    const target = new URL(options.authority()),
      headers = headersFor(request, target, cookieName);
    headers.connection = "Upgrade";
    headers.upgrade = "websocket";
    const upstream = (target.protocol === "https:" ? https : http).request({
      hostname: target.hostname,
      port: target.port,
      path: request.url,
      method: "GET",
      headers,
    });
    upstream.on("upgrade", (response, peer, peerHead) => {
      sockets.add(peer);
      peer.on("close", () => sockets.delete(peer));
      socket.write(
        `HTTP/1.1 ${response.statusCode} Switching Protocols\r\n` +
          Object.entries(response.headers)
            .map(([key, value]) => `${key}: ${value}\r\n`)
            .join("") +
          "\r\n",
      );
      if (peerHead.length) socket.write(peerHead);
      if (head.length) peer.write(head);
      peer.pipe(socket);
      socket.pipe(peer);
      socket.on("error", () => peer.destroy());
      peer.on("error", () => socket.destroy());
      socket.on("close", () => peer.destroy());
      peer.on("close", () => socket.destroy());
    });
    upstream.on("response", () => socket.destroy());
    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
    upstream.end();
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, "127.0.0.1", resolve);
  });
  origin = `http://127.0.0.1:${server.address().port}`;
  return {
    origin,
    bootstrap: `${origin}/__desktop/bootstrap?ticket=${ticket}`,
    close: async () => {
      if (stopped) return;
      stopped = true;
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
module.exports = {
  createGateway,
  devicePath,
  personalDeviceMethod,
  deviceFailureMessage,
};

/** Session-local interception preserves the existing authority origin and its
 * IndexedDB/offline data. Only bundled UI is served; network API and WebSocket
 * traffic retain Chromium certificate validation. No key reaches the renderer.
 * https://www.electronjs.org/docs/latest/api/session#sesfetchinput-init
 */
function installSessionGateway(targetSession, options) {
  const abort = new AbortController();
  const ideHostOrigin = (() => {
    try {
      const url = new URL(options.ideHostOrigin);
      return url.protocol === "http:" &&
        url.hostname === "localhost" &&
        !url.username &&
        !url.password &&
        url.pathname === "/" &&
        !url.search &&
        !url.hash &&
        url.origin === options.ideHostOrigin
        ? url.origin
        : null;
    } catch {
      return null;
    }
  })();
  let closed = false;
  const denied = (code, message, status = 403) =>
    new Response(JSON.stringify({ ok: false, code, message }), {
      status,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    });
  const handler = async (request) => {
    if (closed)
      return denied("DEVICE_CLOSED", "앱 연결이 종료되었습니다.", 503);
    const url = new URL(request.url),
      authority = new URL(options.authority());
    const fetchNetwork = (input, init = {}) =>
      targetSession.fetch(input, {
        bypassCustomProtocolHandlers: true,
        redirect: "manual",
        signal: AbortSignal.any([
          request.signal,
          abort.signal,
          AbortSignal.timeout(35000),
        ]),
        ...init,
      });
    const trustedLogout =
      url.pathname === "/api/logout" &&
      request.method === "POST" &&
      request.initiatorOrigin === authority.origin;
    // A paired compute service has its own owner-supplied credential. Electron
    // drops Origin on some intercepted GETs. Do not attach any desktop grant.
    if (
      request.initiatorOrigin === authority.origin &&
      !request.headers.has("origin") &&
      request.headers.get("x-wa-compute") === "1" &&
      /^Bearer [\w-]{43}$/.test(request.headers.get("authorization") || "") &&
      url.origin !== authority.origin &&
      (url.protocol === "https:" ||
        ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) &&
      !url.search &&
      !url.hash &&
      !url.username &&
      !url.password &&
      ((request.method === "GET" &&
        /^\/v1\/(capabilities|pulse|history\/[a-f0-9]{64}|jobs\/[a-f0-9-]{36}(\/result)?)$/.test(
          url.pathname,
        )) ||
        (["PUT", "DELETE"].includes(request.method) &&
          /^\/v1\/jobs\/[a-f0-9-]{36}$/.test(url.pathname)))
    ) {
      const headers = new Headers(request.headers);
      headers.set("origin", authority.origin);
      headers.delete("cookie");
      return fetchNetwork(new Request(request, { headers }), {
        credentials: "omit",
      });
    }
    // protocol.handle -> session.fetch can lose Chromium's generated Origin.
    // Restore only a missing header for one explicit source-management origin,
    // using Chromium's unforgeable initiator; never grant an opaque run origin.
    if (
      ideHostOrigin &&
      url.origin === ideHostOrigin &&
      !url.search &&
      !url.hash &&
      /^\/(?:health|runs(?:\/[a-f0-9]{32})?)$/.test(url.pathname) &&
      request.initiatorOrigin === authority.origin &&
      !request.headers.has("origin")
    ) {
      const headers = new Headers(request.headers);
      headers.set("origin", authority.origin);
      return fetchNetwork(new Request(request, { headers }));
    }
    if (
      url.origin !== authority.origin &&
      !devicePath(request.url) &&
      !trustedLogout
    )
      return fetchNetwork(request);
    if (url.pathname.startsWith("/api/")) {
      const local = devicePath(request.url);
      const headers = new Headers(request.headers);
      for (const name of [
        "x-wa-device-key",
        "x-wa-device-relay",
        "x-wa-device-lease",
        "connection",
        "proxy-connection",
        "host",
      ])
        headers.delete(name);
      if (local) {
        const origin = request.headers.get("origin");
        if (
          // Electron exposes Chromium's unforgeable initiating origin. Fetch
          // metadata headers alone may be absent on intercepted requests.
          request.initiatorOrigin !== authority.origin ||
          (origin && origin !== authority.origin) ||
          !options.enabled()
        )
          return denied(
            "DEVICE_APPROVAL_REQUIRED",
            "연결 설정에서 이 기기의 개인 실행을 먼저 승인하세요.",
          );
        let device;
        try {
          device = await options.ensure(
            request.headers.get("authorization"),
            url.origin,
          );
        } catch {
          return denied(
            "DEVICE_UNAVAILABLE",
            "이 기기의 실행 연결을 확인하고 다시 명시적으로 승인하세요.",
            503,
          );
        }
        headers.set("x-wa-device-key", device.key);
        headers.delete("cookie");
        headers.delete("referer");
        if (headers.has("origin"))
          headers.set("origin", new URL(device.endpoint).origin);
        const destination =
          device.endpoint.replace(/\/$/, "") + url.pathname + url.search;
        return fetchNetwork(
          new Request(destination, {
            method: request.method,
            headers,
            body: ["GET", "HEAD"].includes(request.method)
              ? undefined
              : request.body,
            duplex: "half",
            signal: request.signal,
          }),
        );
      }
      if (
        url.pathname === "/api/logout" &&
        request.method === "POST" &&
        request.initiatorOrigin === authority.origin
      )
        await options.logout();
      return fetchNetwork(new Request(request, { headers }));
    }
    if (!["GET", "HEAD"].includes(request.method))
      return denied("METHOD", "지원하지 않는 요청입니다.", 405);
    if (options.developmentOrigin) {
      // Keep the private owner origin and API/device checks; only UI modules
      // come from the loopback Vite server. Never forward credentials to Vite.
      const destination = options.developmentOrigin + url.pathname + url.search;
      return fetchNetwork(
        new Request(destination, {
          method: request.method,
          credentials: "omit",
          cache: "no-store",
        }),
      );
    }
    try {
      const decoded = decodeURIComponent(url.pathname);
      if (decoded.includes("\0") || decoded.includes("\\"))
        return denied("WEB_PATH", "화면 경로를 확인하세요.");
      let file = path.resolve(options.webDir, "." + decoded);
      if (!file.startsWith(path.resolve(options.webDir) + path.sep))
        file = path.join(options.webDir, "index.html");
      if (!(await stat(file).catch(() => null))?.isFile())
        file = path.join(options.webDir, "index.html");
      const bytes = await readFile(file);
      return new Response(request.method === "HEAD" ? undefined : bytes, {
        headers: {
          "Content-Type":
            mime[path.extname(file)] ?? "application/octet-stream",
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "no-referrer",
          "Cache-Control": "no-cache",
        },
      });
    } catch {
      return denied(
        "WEB_NOT_FOUND",
        "설치한 앱의 화면 파일을 확인하세요.",
        404,
      );
    }
  };
  for (const scheme of ["http", "https"])
    targetSession.protocol.handle(scheme, handler);
  return {
    close() {
      if (closed) return;
      closed = true;
      abort.abort();
      for (const scheme of ["http", "https"])
        targetSession.protocol.unhandle(scheme);
    },
  };
}
module.exports.installSessionGateway = installSessionGateway;
