import {
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { EditorActivity } from "./EditorActivity";
import { api } from "./api";
import { CollaborativeText } from "./content";
import {
  addDataObjects,
  createDataObject,
  orderedData,
  parseOpenApi,
  patchData,
  publicTemplateUrl,
  resolveLocalReference,
  validateRequestUrl,
  type HttpSnapshot,
} from "./dataObjects";
import { JsonTree } from "./JsonObject";
import type { DataProps } from "./ReviewObjects";

export function OpenApiObject({ object, session }: DataProps) {
  const [source, setSource] = useState(false),
    [search, setSearch] = useState(""),
    [selected, setSelected] = useState(""),
    [part, setPart] = useState("parameters");
  let parsed: ReturnType<typeof parseOpenApi> | null = null,
    error = "";
  try {
    parsed = parseOpenApi(object.text);
  } catch (value) {
    error = String(value);
  }
  const endpoints =
      parsed?.endpoints.filter((item) =>
        `${item.id} ${item.summary}`
          .toLocaleLowerCase()
          .includes(search.toLocaleLowerCase()),
      ) ?? [],
    endpoint = endpoints.find((item) => item.id === selected) ?? endpoints[0];
  return (
    <div className="openapi-object">
      <div className="data-actions">
        <button
          aria-pressed={source}
          onClick={() => setSource((value) => !value)}
        >
          {source ? "엔드포인트 탐색" : "공동 편집 원문"}
        </button>
        <input
          aria-label="OpenAPI 엔드포인트 검색"
          placeholder="경로·메서드 검색"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      {source ? (
        <CollaborativeText
          objectId={object.id}
          session={session}
          readOnly={!session.editable}
          code
        />
      ) : error ? (
        <p role="alert">{error}</p>
      ) : (
        <div className="openapi-explorer">
          <nav aria-label="OpenAPI 엔드포인트">
            {endpoints.map((item) => (
              <button
                key={item.id}
                aria-pressed={endpoint?.id === item.id}
                onClick={() => setSelected(item.id)}
              >
                <code>{item.method}</code> {item.path}
                <small>{item.summary}</small>
              </button>
            ))}
            {!endpoints.length && (
              <p role="status">
                {search.trim()
                  ? "검색 결과가 없습니다. 경로·메서드·설명을 다시 검색하세요."
                  : "명세의 paths에 엔드포인트를 추가하세요."}
              </p>
            )}
          </nav>
          {endpoint && parsed && (
            <section>
              <h4>{endpoint.id}</h4>
              <p>{endpoint.summary}</p>
              <div className="data-tabs">
                {[
                  ["parameters", "파라미터"],
                  ["request", "요청 본문"],
                  ["responses", "응답 스키마"],
                ].map(([id, label]) => (
                  <button
                    key={id}
                    aria-pressed={part === id}
                    onClick={() => setPart(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <JsonTree
                value={
                  part === "parameters"
                    ? endpoint.parameters.map((value) =>
                        resolveLocalReference(parsed?.document, value),
                      )
                    : part === "request"
                      ? resolveLocalReference(
                          parsed.document,
                          endpoint.requestBody,
                        )
                      : Object.fromEntries(
                          Object.entries(endpoint.responses).map(
                            ([key, value]) => [
                              key,
                              resolveLocalReference(parsed?.document, value),
                            ],
                          ),
                        )
                }
              />
              <button
                disabled={!session.editable}
                onClick={() => {
                  if (!parsed || !endpoint) return;
                  const request = createDataObject(
                    "request",
                    object.x + 80,
                    object.y + 80,
                    Math.max(
                      0,
                      ...session.snapshot().objects.map((item) => item.z),
                    ) + 1,
                    endpoint.id,
                  );
                  request.data.request = {
                    method: endpoint.method,
                    urlTemplate: publicTemplateUrl(
                      `${parsed.servers[0] ?? ""}${endpoint.path}`,
                    ),
                    snapshots: {},
                    specObjectId: object.id,
                    operationId: endpoint.id,
                  };
                  addDataObjects(session, [request]);
                }}
              >
                이 엔드포인트의 요청 템플릿 만들기
              </button>
              <p className="fine-print">
                실제 요청은 별도 요청 오브젝트에서 직접 실행합니다. 외부 참조와
                요청을 자동 실행하지 않습니다.
              </p>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
type HttpResult = {
  status: number;
  headers: Record<string, string>;
  body: string;
  elapsedMs: number;
  truncated: boolean;
  binary: boolean;
  stored: false;
};
export function RequestObject({ object, session }: DataProps) {
  const active = useContext(EditorActivity);
  const state = useSyncExternalStore(session.subscribe, session.snapshot);
  const running = useRef<string | null>(null);
  const live = useRef(true);
  const [caps, setCaps] = useState<{
    enabled: boolean;
    deviceOwned: boolean;
    localOwner: boolean;
  }>();
  const [connectionAttempt, setConnectionAttempt] = useState(0);
  const [cancelling, setCancelling] = useState(false);
  const path = `/canvases/${session.canvasId}/runtime/http`;
  useEffect(() => {
    if (!active) return;
    // Device preferences are changed in a separate window. Refresh capability
    // metadata on return without issuing a request or interrupting a running one.
    const refresh = () => {
      if (!running.current) setConnectionAttempt((value) => value + 1);
    };
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [active]);
  useEffect(() => {
    let current = true;
    live.current = active;
    setCaps(undefined);
    setBusy(false);
    setCancelling(false);
    if (active)
      void api<{ enabled: boolean; deviceOwned: boolean; localOwner: boolean }>(
        "/runtime",
        session.auth.token,
      )
        .then((value) => {
          if (current && live.current) setCaps(value);
        })
        .catch(() => {});
    return () => {
      current = false;
      live.current = false;
      if (running.current)
        void api(`${path}/cancel`, session.auth.token, "POST", {
          requestId: running.current,
        }).catch(() => {});
      running.current = null;
    };
  }, [session, path, active, connectionAttempt]);
  const data = (object.data.request ?? {}) as {
      method?: string;
      urlTemplate?: string;
      snapshots?: Record<string, HttpSnapshot>;
    },
    [url, setUrl] = useState(""),
    [headers, setHeaders] = useState("{}"),
    [body, setBody] = useState(""),
    [method, setMethod] = useState(data.method ?? "GET"),
    [confirm, setConfirm] = useState(false),
    [busy, setBusy] = useState(false),
    [result, setResult] = useState<HttpResult | null>(null),
    [error, setError] = useState(""),
    [shareText, setShareText] = useState(""),
    [shareUrl, setShareUrl] = useState(""),
    [executedMethod, setExecutedMethod] = useState("GET");
  const write = !["GET", "HEAD", "OPTIONS"].includes(method),
    snapshots = orderedData(data.snapshots),
    ready =
      (session.personal
        ? state.localStored && !state.localError
        : state.connection === "online") && !state.pending,
    operator = !session.viewOnly && caps?.deviceOwned && caps.localOwner;
  return (
    <div className="request-object">
      <label className="field-label">
        공유 URL 템플릿
        <input
          aria-label="공유 URL 템플릿"
          value={data.urlTemplate ?? ""}
          disabled={!session.editable}
          onChange={(e) =>
            patchData(session, object.id, {
              "request.urlTemplate": e.target.value,
            })
          }
        />
      </label>
      <div className="data-actions">
        <select
          aria-label="HTTP 메서드"
          value={method}
          onChange={(e) => {
            setMethod(e.target.value);
            setConfirm(false);
          }}
        >
          {["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"].map(
            (method) => (
              <option key={method}>{method}</option>
            ),
          )}
        </select>
        <button
          disabled={!session.editable}
          onClick={() =>
            patchData(session, object.id, { "request.method": method })
          }
        >
          메서드를 템플릿에 저장
        </button>
      </div>
      <label className="field-label">
        실제 요청 URL · 이 브라우저에서만 사용
        <input
          aria-label="실제 요청 URL"
          placeholder={data.urlTemplate || "https://"}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
      </label>
      <details>
        <summary>로컬 헤더·요청 본문</summary>
        <label>
          헤더 JSON
          <textarea
            aria-label="로컬 요청 헤더"
            value={headers}
            onChange={(e) => setHeaders(e.target.value)}
            spellCheck={false}
          />
        </label>
        <label>
          요청 본문
          <textarea
            aria-label="로컬 요청 본문"
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
        </label>
      </details>
      {write && (
        <label className="data-confirm">
          <input
            type="checkbox"
            checked={confirm}
            onChange={(e) => setConfirm(e.target.checked)}
          />
          이 요청이 외부 데이터를 변경할 수 있음을 확인했습니다.
        </label>
      )}
      <button
        className="primary"
        disabled={busy || !operator || !ready || (write && !confirm)}
        onClick={() => {
          try {
            const requestUrl = validateRequestUrl(
                url || data.urlTemplate || "",
              ).toString(),
              parsed: unknown = JSON.parse(headers);
            if (
              !parsed ||
              Array.isArray(parsed) ||
              typeof parsed !== "object" ||
              Object.values(parsed).some((value) => typeof value !== "string")
            )
              throw new Error("헤더는 문자열 값의 JSON object입니다");
            setBusy(true);
            setError("");
            setResult(null);
            const requestId = crypto.randomUUID();
            running.current = requestId;
            void api<HttpResult>(path, session.auth.token, "POST", {
              url: requestUrl,
              method,
              headers: parsed,
              ...(body ? { body } : {}),
              confirmWrite: confirm,
              requestId,
            })
              .then((value) => {
                if (!live.current || running.current !== requestId) return;
                setResult(value);
                setExecutedMethod(method);
                setShareText(value.body.slice(0, 256 * 1024));
                setShareUrl(publicTemplateUrl(requestUrl));
              })
              .catch((error) => {
                if (live.current && running.current === requestId)
                  setError(String(error));
              })
              .finally(() => {
                if (running.current === requestId) {
                  running.current = null;
                  if (live.current) {
                    setBusy(false);
                    setCancelling(false);
                  }
                }
              });
          } catch (error) {
            setError(String(error));
          }
        }}
      >
        {busy ? "실행 중…" : "요청 실행"}
      </button>
      {operator &&
      !ready &&
      (state.localError ||
        (!session.personal && state.connection !== "online")) ? (
        <p role="alert">{state.localError || "다시 연결한 뒤 실행하세요."}</p>
      ) : null}
      {busy ? (
        <button
          disabled={cancelling}
          onClick={async () => {
            const id = running.current;
            if (!id) return;
            setCancelling(true);
            try {
              // A cancel can arrive before the start IPC. Retry only this cancel,
              // never the outbound request, until accepted or execution finishes.
              for (
                let attempt = 0;
                attempt < 30 && running.current === id;
                attempt++
              ) {
                const value = await api<{ cancelled: boolean }>(
                  `${path}/cancel`,
                  session.auth.token,
                  "POST",
                  { requestId: id },
                );
                if (value.cancelled) return;
                await new Promise((resolve) => setTimeout(resolve, 100));
              }
              if (live.current && running.current === id) {
                setError("취소를 확인하지 못했습니다. 연결 상태를 확인하세요.");
                setCancelling(false);
              }
            } catch (error) {
              if (live.current) {
                setError(String(error));
                setCancelling(false);
              }
            }
          }}
        >
          {cancelling ? "취소 요청 중…" : "요청 취소"}
        </button>
      ) : null}
      <button
        disabled={busy}
        onClick={() => setConnectionAttempt((value) => value + 1)}
      >
        요청 실행 연결 다시 확인
      </button>
      <p className="fine-print">
        {operator
          ? "승인한 내 기기에서 실행합니다."
          : "데스크톱 연결 설정에서 내 기기의 실행을 승인한 뒤 연결을 다시 확인하세요."}{" "}
        헤더·본문·실제 URL은 문서에 저장하지 않습니다. 취소해도 이미 전달된 외부
        변경은 되돌리지 않습니다.
      </p>
      {error && <p role="alert">{error}</p>}
      {result && (
        <section aria-label="로컬 HTTP 응답">
          <strong>
            HTTP {result.status} · {result.elapsedMs}ms{" "}
            {result.truncated ? "· 응답 잘림" : ""}
          </strong>
          <details>
            <summary>응답 헤더</summary>
            <pre>{JSON.stringify(result.headers, null, 2)}</pre>
          </details>
          {result.binary ? (
            <p>바이너리 응답은 텍스트 스냅샷으로 공유하지 않습니다.</p>
          ) : (
            <>
              <pre>{result.body}</pre>
              <details>
                <summary>
                  {session.personal
                    ? "검토한 결과만 개인 문서에 저장"
                    : "검토한 결과만 문서에 공유"}
                </summary>
                <p>
                  아래 URL·본문을 확인하고 비밀정보를 제거한 뒤 저장하세요. 최대
                  256Ki 문자입니다.
                </p>
                <input
                  aria-label="공유 스냅샷 URL"
                  value={shareUrl}
                  onChange={(e) => setShareUrl(e.target.value)}
                />
                <textarea
                  aria-label="공유 스냅샷 본문"
                  value={shareText}
                  maxLength={256 * 1024}
                  onChange={(e) => setShareText(e.target.value)}
                />
                <button
                  disabled={!session.editable}
                  onClick={() => {
                    const id = crypto.randomUUID();
                    patchData(session, object.id, {
                      [`request.snapshots.${id}`]: {
                        id,
                        order: snapshots.length,
                        observedAt: new Date().toISOString(),
                        status: result.status,
                        elapsedMs: result.elapsedMs,
                        truncated:
                          result.truncated || shareText !== result.body,
                        body: shareText,
                        contentType: result.headers["content-type"],
                        request: { method: executedMethod, url: shareUrl },
                      },
                    });
                  }}
                >
                  {session.personal
                    ? "검토한 스냅샷 개인 저장"
                    : "검토한 스냅샷 공유"}
                </button>
              </details>
            </>
          )}
        </section>
      )}
      <section aria-label="공유 응답 스냅샷">
        <h4>
          {session.personal ? "저장한 응답" : "공유된 응답"} {snapshots.length}
        </h4>
        {snapshots.map((snapshot) => (
          <details key={snapshot.id}>
            <summary>
              {snapshot.status} ·{" "}
              {new Date(snapshot.observedAt).toLocaleString("ko")}
            </summary>
            <code>
              {snapshot.request.method} {snapshot.request.url}
            </code>
            <pre>{snapshot.body}</pre>
            <button
              disabled={!session.editable}
              onClick={() =>
                patchData(session, object.id, {
                  [`request.snapshots.${snapshot.id}`]: undefined,
                })
              }
            >
              스냅샷 삭제
            </button>
          </details>
        ))}
      </section>
    </div>
  );
}
