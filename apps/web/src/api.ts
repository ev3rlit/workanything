import { currentProjectSession } from "./personalStore";
export type User = {
  id: string;
  name: string;
  email: string;
  serverAdmin?: boolean;
};
export type Role = "admin" | "editor" | "viewer" | "none";
export type Project = {
  id: string;
  title: string;
  role: Role;
  webScreens?: Record<string, string>;
};
export type Canvas = {
  id: string;
  title: string;
  projectId: string;
  description?: string;
};
export type Member = User & { role: Role; userId?: string };
export type Auth = {
  token: string;
  user: User;
  scope?: "personal" | "team";
  serverUrl?: string;
  projectSession?: string;
  readOnly?: boolean;
};

const tokenServers = new Map<string, string>();
const ambiguousTokens = new Set<string>();
export function personalError(error: unknown): Error {
  const original = error instanceof Error ? error.message : String(error);
  const message = original.replace(
    /^Error invoking remote method ['"][^'"]+['"]:\s*(?:Error:\s*)?/,
    "",
  );
  return message === original && error instanceof Error
    ? error
    : new Error(message);
}
export function normalizeServerUrl(value?: string): string {
  const origin =
    typeof location === "undefined" ? "http://localhost" : location.origin;
  const url = new URL(value?.trim() || origin);
  if (
    !/^https?:$/.test(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error(
      "서버 주소는 인증정보가 없는 http 또는 https 주소여야 합니다.",
    );
  if (url.pathname !== "/")
    throw new Error("서버 주소에는 경로를 포함할 수 없습니다.");
  return url.origin;
}
export function registerAuth(auth: Auth): Auth {
  if (auth.scope !== "personal" && auth.token) {
    const endpoint = normalizeServerUrl(auth.serverUrl),
      previous = tokenServers.get(auth.token);
    if (previous && previous !== endpoint) ambiguousTokens.add(auth.token);
    else tokenServers.set(auth.token, endpoint);
  }
  return auth;
}
export function serverUrlForToken(token: string | null): string {
  if (token && ambiguousTokens.has(token))
    throw new ApiError(
      "AMBIGUOUS_AUTHORITY",
      "여러 서버가 같은 인증 토큰을 사용합니다. 요청에 대상 서버를 명시해야 합니다.",
      0,
    );
  return (token && tokenServers.get(token)) || normalizeServerUrl();
}
export function authScope(auth: Auth): string {
  return auth.scope === "personal"
    ? `personal.${encodeURIComponent(auth.user.id)}${auth.projectSession ? `.${auth.projectSession}` : ""}`
    : `team.${encodeURIComponent(normalizeServerUrl(auth.serverUrl))}.${encodeURIComponent(auth.user.id)}`;
}
export function apiUrl(
  path: string,
  token: string | null = null,
  serverUrl?: string,
): string {
  return `${serverUrl ? normalizeServerUrl(serverUrl) : serverUrlForToken(token)}/api${path}`;
}

export function scopedLocalKey(
  kind: string,
  auth: Auth,
  canvasId: string,
  objectId: string,
): string {
  return `workanything.${kind}.v2.${authScope(auth)}.${canvasId}.${objectId}`;
}
export function readScopedBinding<T>(
  kind: string,
  auth: Auth,
  canvasId: string,
  objectId: string,
  fallback: T,
): T {
  const key = scopedLocalKey(kind, auth, canvasId, objectId);
  try {
    const current = localStorage.getItem(key);
    if (current !== null) return JSON.parse(current) as T;
    if (
      auth.scope !== "personal" &&
      normalizeServerUrl(auth.serverUrl) === location.origin
    ) {
      // Older device bindings were created only against this browser origin.
      // Retain the original key for recovery, and never adopt it on another server.
      const previous = localStorage.getItem(
        `workanything.${kind}.v1.${auth.user.id}.${canvasId}.${objectId}`,
      );
      if (previous !== null) {
        const value = JSON.parse(previous) as T;
        writeLocal(key, value);
        return value;
      }
    }
  } catch {
    /* Optional device bindings must not prevent editing. */
  }
  return fallback;
}

function personalDevicePath(path: string): boolean {
  return /^\/(?:runtime(?:\/|$)|canvases\/[^/?#]+\/runtime(?:\/|$)|agents(?:\/|\?|$)|media(?:\/|\?|$)|validate-json(?:\?|$))/.test(
    path,
  );
}
export async function personalDeviceRequest<T>(
  path: string,
  method: string,
  body?: unknown,
  responseType = "json",
  scope?: { projectSession: string | null },
): Promise<T> {
  const projectSession = scope ? scope.projectSession : currentProjectSession();
  if (!personalDevicePath(path))
    throw new ApiError(
      "TEAM_LOGIN_REQUIRED",
      "이 작업은 설정의 계정 및 협업에서 팀 서버에 로그인한 후 사용할 수 있습니다.",
      401,
    );
  const bridge = (
    globalThis as typeof globalThis & {
      workanythingPersonal?: {
        call(action: string, payload: unknown): Promise<unknown>;
      };
    }
  ).workanythingPersonal;
  if (!bridge)
    throw new ApiError(
      "DEVICE_CONNECTION_REQUIRED",
      "개인 실행에는 내 기기 연결이 필요합니다. 데스크톱 앱에서 기기를 연결하세요.",
      0,
    );
  try {
    return (await bridge.call("deviceRequest", {
      path,
      method,
      body,
      responseType,
      ...(scope || projectSession ? { projectSession } : {}),
    })) as T;
  } catch (error) {
    throw personalError(error);
  }
}

/** Authenticated binary requests stay on the selected authority. */
export async function fetchApi(
  path: string,
  token: string | null,
  options: RequestInit = {},
): Promise<Response> {
  const server = serverUrlForToken(token),
    url = new URL(
      path.startsWith("/api/") || /^https?:/.test(path) ? path : `/api${path}`,
      server,
    );
  if (url.origin !== server || !url.pathname.startsWith("/api/"))
    throw new ApiError(
      "AUTHORITY_MISMATCH",
      "현재 선택한 서버에 속한 요청이 아닙니다.",
      0,
    );
  if (token === "") {
    if (options.signal?.aborted)
      throw new DOMException("Aborted", "AbortError");
    const response = await personalDeviceRequest<{
      base64: string;
      mime: string;
      status?: number;
      headers?: Record<string, string>;
    }>(
      url.pathname.slice(4) + url.search,
      options.method ?? "GET",
      undefined,
      "blob",
    );
    if (options.signal?.aborted)
      throw new DOMException("Aborted", "AbortError");
    const frameHeaders = new Headers({ "Content-Type": response.mime });
    for (const name of [
      "x-wa-frame-width",
      "x-wa-frame-height",
      "x-wa-frame-zoom",
      "x-wa-frame-revision",
    ])
      if (typeof response.headers?.[name] === "string")
        frameHeaders.set(name, response.headers[name]);
    return new Response(
      Uint8Array.from(atob(response.base64), (character) =>
        character.charCodeAt(0),
      ),
      {
        status: response.status ?? 200,
        headers: frameHeaders,
      },
    );
  }
  const headers = new Headers(options.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  return fetch(url.href, { ...options, headers, redirect: "error" });
}

export async function uploadSessionAsset(
  file: Blob,
  name: string,
  session: { personal: boolean; canvasId: string; auth: Auth },
  projectId: string,
  imageInput = false,
): Promise<{ id: string; url: string; mime?: string }> {
  if (session.personal)
    return (await import("./personalStore")).putPersonalAsset(
      file,
      session.canvasId,
      name,
      session.auth.projectSession ?? null,
      imageInput,
    );
  const form = new FormData();
  form.append(imageInput ? "imageInput" : "file", file, name);
  const response = await fetchApi(
    `/projects/${projectId}/assets`,
    session.auth.token,
    { method: "POST", body: form },
  );
  const value = await response.json();
  if (!response.ok)
    throw new ApiError(
      value.code ?? "ASSET_UPLOAD_FAILED",
      value.message ?? "첨부를 저장할 수 없습니다.",
      response.status,
    );
  return value.asset;
}

export function readLocal<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback;
  } catch {
    return fallback;
  }
}
export function writeLocal(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* Editing is still persisted in IndexedDB; navigation cache is optional. */
  }
}

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export async function api<T>(
  path: string,
  token: string | null,
  method = "GET",
  body?: unknown,
  serverUrl?: string,
): Promise<T> {
  if (token === "") {
    const local = await import("./personalPlugins");
    if (
      local.isPersonalPluginPath(path) ||
      local.isPersonalPluginCommandPath(path)
    ) {
      try {
        return (await local.personalPluginRequest(path, method, body)) as T;
      } catch (error) {
        if (error instanceof ApiError) throw error;
        const message = error instanceof Error ? error.message : String(error),
          code =
            message.match(/^([A-Z_]+)(?: ·|$)/)?.[1] ??
            "PERSONAL_PLUGIN_FAILED";
        throw new ApiError(
          code,
          message,
          code === "REVISION_CONFLICT" ? 409 : 400,
        );
      }
    }
    return personalDeviceRequest(path, method, body);
  }
  const options: RequestInit = {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  };
  let response: Response;
  try {
    response = await fetch(apiUrl(path, token, serverUrl), options);
  } catch {
    throw new ApiError(
      "NETWORK_UNAVAILABLE",
      "서버에 연결할 수 없습니다. 연결 상태를 확인하고 다시 시도하세요.",
      0,
    );
  }
  const data = await response.json().catch(() => ({
    message: `서버 응답을 읽을 수 없습니다 (${response.status})`,
  }));
  if (!response.ok || data.ok === false)
    throw new ApiError(
      data.code ?? "request_failed",
      data.message ?? "요청에 실패했습니다",
      response.status,
    );
  return data as T;
}

export function readAuth(): Auth | null {
  try {
    const value = JSON.parse(
      localStorage.getItem("workanything.auth.v1") ?? "null",
    );
    return value?.token && value?.user?.id ? registerAuth(value as Auth) : null;
  } catch {
    return null;
  }
}

export function writeAuth(auth: Auth | null) {
  const previous = readAuth();
  const changed =
    previous?.token !== auth?.token ||
    Boolean(previous && auth && authScope(previous) !== authScope(auth));
  if (changed) {
    const bridge = (
      globalThis as typeof globalThis & {
        workanythingPersonal?: {
          call(action: string, payload: unknown): Promise<unknown>;
        };
      }
    ).workanythingPersonal;
    // Main knows the active device identity. Never pass credentials to this
    // lifetime notification or stop a personal device merely for signing in.
    try {
      void bridge?.call("collaborationChanged", {}).catch(() => undefined);
    } catch {
      /* An older shell has no optional lifetime bridge. */
    }
  }
  if (auth)
    localStorage.setItem(
      "workanything.auth.v1",
      JSON.stringify(registerAuth(auth)),
    );
  else localStorage.removeItem("workanything.auth.v1");
}
