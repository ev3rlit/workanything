import { useEffect, useRef, useState } from "react";
import { validateJsonSchema } from "./jsonSchemaValidation";
import { CollaborativeText } from "./content";
import {
  compareJson,
  parseJson,
  type JsonValue,
  type HttpSnapshot,
} from "./dataObjects";
import type { DataProps } from "./ReviewObjects";
import JsonChangeReview from "./JsonChangeReview";
import { searchJson } from "./jsonSearch";

export function JsonTree({
  value,
  name = "$",
  depth = 0,
}: {
  value: unknown;
  name?: string;
  depth?: number;
}) {
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value);
    if (depth > 12) return <pre>{JSON.stringify(value, null, 2)}</pre>;
    return (
      <details className="json-branch" open={depth < 2}>
        <summary>
          <strong>{name}</strong>{" "}
          <span>
            {Array.isArray(value)
              ? `배열 ${entries.length}`
              : `오브젝트 ${entries.length}`}
          </span>
        </summary>
        {entries.slice(0, 500).map(([key, child]) => (
          <JsonTree key={key} value={child} name={key} depth={depth + 1} />
        ))}
        {entries.length > 500 && (
          <p>처음 500개 키 표시 · 전체는 원문에서 확인</p>
        )}
      </details>
    );
  }
  return (
    <div className="json-leaf">
      <strong>{name}</strong>
      <code className={`json-${typeof value}`}>{JSON.stringify(value)}</code>
    </div>
  );
}
export default function JsonObject({ object, session }: DataProps) {
  const validation = useRef<AbortController | null>(null);
  useEffect(() => () => validation.current?.abort(), []);
  const [tab, setTab] = useState("tree"),
    [search, setSearch] = useState(""),
    [compareId, setCompareId] = useState(""),
    [schemaId, setSchemaId] = useState(""),
    [result, setResult] = useState<{
      valid: boolean;
      errors: { path: string; message: string }[];
      source: string;
      schema: string;
    } | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    parsed = parseJson(object.text),
    objects = session.snapshot().objects;
  const sources = objects
    .filter(
      (item) =>
        item.id !== object.id && ["json", "request"].includes(item.kind),
    )
    .flatMap((item) =>
      item.kind === "request"
        ? Object.values(
            (item.data.request as { snapshots?: Record<string, HttpSnapshot> })
              ?.snapshots ?? {},
          ).map((snapshot) => ({
            id: `${item.id}/${snapshot.id}`,
            title: `${item.title} · ${snapshot.status}`,
            text: snapshot.body,
          }))
        : [{ id: item.id, title: item.title, text: item.text }],
    );
  const other = sources.find((item) => item.id === compareId),
    comparison = other ? parseJson(other.text) : null,
    schemas = objects.filter((item) => item.kind === "jsonschema"),
    schema = schemas.find((item) => item.id === schemaId),
    stale =
      result &&
      (result.source !== object.text || result.schema !== schema?.text);
  return (
    <div className="json-object">
      <nav className="data-tabs" aria-label="JSON 보기">
        {[
          ["tree", "트리"],
          ["source", "공동 편집 원문"],
          ["diff", "두 응답 비교"],
          ["schema", "Schema 검증"],
        ].map(([value, label]) => (
          <button
            key={value}
            aria-pressed={tab === value}
            onClick={() => setTab(value)}
          >
            {label}
          </button>
        ))}
      </nav>
      {tab === "source" ? (
        <CollaborativeText
          objectId={object.id}
          session={session}
          readOnly={!session.editable}
          code
        />
      ) : tab === "tree" ? (
        parsed.ok ? (
          <>
            <label>
              키·값 검색
              <input
                aria-label="JSON 키·값 검색"
                placeholder="접힌 내용도 검색합니다"
                value={search}
                maxLength={200}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
            {search.trim() ? (
              <JsonSearchResults value={parsed.value} query={search} />
            ) : (
              <JsonTree value={parsed.value} />
            )}
          </>
        ) : (
          <p role="alert">{parsed.error}</p>
        )
      ) : tab === "diff" ? (
        <>
          <label>
            비교할 JSON·응답
            <select
              aria-label="비교할 JSON 응답"
              value={compareId}
              onChange={(e) => setCompareId(e.target.value)}
            >
              <option value="">선택하세요</option>
              {sources.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
          </label>
          <p className="fine-print">
            현재 원문 → 선택한 원문, JSON Patch 경로로 차이를 표시합니다.
          </p>
          {parsed.ok && comparison?.ok ? (
            <>
              <JsonChangeReview
                object={object}
                session={session}
                target={other!}
                before={parsed.value}
                after={comparison.value}
                operations={compareJson(parsed.value, comparison.value)}
              />
            </>
          ) : comparison && !comparison.ok ? (
            <p role="alert">{comparison.error}</p>
          ) : null}
        </>
      ) : (
        <>
          <label>
            검증할 스키마
            <select
              aria-label="검증 스키마"
              value={schemaId}
              onChange={(e) => {
                setSchemaId(e.target.value);
                setResult(null);
              }}
            >
              <option value="">JSON Schema 오브젝트 선택</option>
              {schemas.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
          </label>
          <button
            disabled={busy || !schema || !parsed.ok}
            onClick={() => {
              if (!schema || !parsed.ok) return;
              const parsedSchema = parseJson(schema.text);
              if (!parsedSchema.ok) {
                setError(parsedSchema.error);
                return;
              }
              setBusy(true);
              setError("");
              validation.current?.abort();
              validation.current = new AbortController();
              void validateJsonSchema(
                parsedSchema.value,
                parsed.value,
                validation.current.signal,
              )
                .then((value) =>
                  setResult({
                    ...value,
                    source: object.text,
                    schema: schema.text,
                  }),
                )
                .catch((error) => setError(String(error)))
                .finally(() => setBusy(false));
            }}
          >
            {busy ? "검증 중…" : "JSON Schema로 검증"}
          </button>
          {busy ? (
            <button onClick={() => validation.current?.abort()}>
              검증 취소
            </button>
          ) : null}
          <p className="fine-print">
            이 기기에서 검증합니다. 외부 스키마 참조는 가져오지 않습니다.
          </p>
          {result && (
            <div role="status">
              <strong>
                {stale
                  ? "원문이 변경됨 · 다시 검증하세요"
                  : result.valid
                    ? "스키마에 맞습니다"
                    : "스키마 오류"}
              </strong>
              <ul>
                {result.errors.map((item, index) => (
                  <li key={index}>
                    <code>{item.path || "/"}</code> {item.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {error && <p role="alert">{error}</p>}
        </>
      )}
      {object.kind === "jsonschema" && (
        <p className="fine-print">
          스키마 원문은 공동 편집 원문에서 작성합니다. JSON 오브젝트에서 이
          스키마를 선택해 검증하세요. 외부 $ref는 서버에서 가져오지 않습니다.
        </p>
      )}
    </div>
  );
}

function JsonSearchResults({
  value,
  query,
}: {
  value: JsonValue;
  query: string;
}) {
  const { matches, limited } = searchJson(value, query);
  return (
    <section aria-label="JSON 검색 결과">
      <p role="status">
        {matches.length}개 결과
        {limited
          ? " · 표시 한도에 도달했습니다. 검색어를 좁히거나 원문에서 확인하세요."
          : ""}
      </p>
      <ol className="json-search-results">
        {matches.map((match) => (
          <li key={match.path}>
            <code>{match.path}</code>
            <pre>{match.preview}</pre>
          </li>
        ))}
      </ol>
    </section>
  );
}
export function asJson(value: unknown): JsonValue {
  return value as JsonValue;
}
