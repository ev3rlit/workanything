import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, Download, Plus, Trash2 } from "lucide-react";
import { RequestObject } from "../../ApiObjects";
import { EditorActivity } from "../../EditorActivity";
import { createDataObject } from "../../dataObjects";
import { revealObject } from "../../objectSearch";
import {
  ade,
  assertExecution,
  canonical,
  commit,
  configure,
  download,
  errorText,
  link,
  nextPosition,
} from "../model";
import { responses } from "../responses";
import { RunButton, TextEntry, updateFields } from "../workbench";
import { Diagram } from "../Diagram";
import { captions } from "../captions";
import { retain, type Product } from "./store";
import {
  contract,
  parseTable,
  printTable,
  readSchema,
  responseSchema,
  specification,
  validateResponse,
  type Contract,
  type Table,
} from "./interfaces";

function ApiEditor({ product, api }: { product: Product; api: Contract }) {
  const { props, index, attempt } = product;
  const { object, session, report, readOnly } = props;
  const [opened, show] = useState(false),
    [choice, select] = useState(""),
    [busy, working] = useState(false);
  const job = useRef<AbortController | undefined>(undefined);
  const requests = [...index.values()].filter((o) => o.kind === "request");
  const names = captions(requests);
  const source = requests.find((item) => item.id === api.request);
  const snapshots = responses(source);
  const snapshot = snapshots.find((s) => s.id === choice) ?? snapshots[0];
  const checks = [...index.values()]
    .filter(
      (o) => ade(o)?.kind === "api-check" && ade(o)?.sourceId === object.id,
    )
    .sort((a, b) => Number(ade(b)?.at) - Number(ade(a)?.at));
  const latest = checks.find(
    (o) =>
      ade(o)?.snapshotId === snapshot?.id &&
      canonical(ade(o)?.api) === canonical(api),
  );
  useEffect(() => () => job.current?.abort(), []);
  useEffect(() => {
    if (!props.active || readOnly) {
      job.current?.abort();
      show(false);
    }
  }, [props.active, readOnly]);
  function save(patch: Partial<Contract>) {
    const value = contract.safeParse({ ...api, ...patch });
    if (!value.success)
      throw Error(
        "경로는 /로 시작하고 호스트·쿼리를 제외합니다. 상태 코드는 100~599입니다.",
      );
    updateFields(props, { api: value.data });
  }
  function newRequest() {
    const current = assertExecution(session, object.id);
    if (readOnly || canonical(ade(current)?.api) !== canonical(props.data.api))
      throw Error("API 설계를 다시 확인하세요.");
    const p = nextPosition(current, session.snapshot().objects, 540, 400);
    const request = createDataObject(
      "request",
      p.x,
      p.y,
      p.z,
      api.method + " " + api.path,
    );
    request.data.request = {
      method: api.method,
      urlTemplate: api.path,
      snapshots: {},
    };
    commit(session, [request, link(current, request, "reference")], () =>
      configure(session, object.id, { api: { ...api, request: request.id } }),
    );
    report("");
    select("");
    show(false);
  }
  async function check() {
    if (!source || !snapshot || job.current || readOnly) return;
    assertExecution(session, object.id);
    const task = (job.current = new AbortController());
    working(true);
    report("");
    try {
      const result = await validateResponse(api, snapshot, task.signal);
      task.signal.throwIfAborted();
      const title = {
        passed: "응답 일치",
        failed: "응답 불일치",
        skipped: "응답 검사 미실행",
      }[result.status];
      await retain(
        product,
        "api-check",
        title,
        result.messages.join("\n") ||
          api.method + " " + api.path + " · " + snapshot.status,
        {
          api,
          snapshotId: snapshot.id,
          status: result.status,
          measurements: {
            status: snapshot.status,
            errors: result.messages.length,
            elapsedMs: snapshot.elapsedMs,
          },
        },
        [source],
        () => task.signal.throwIfAborted(),
      );
    } catch (error) {
      if (!task.signal.aborted) throw error;
    } finally {
      working(false);
      job.current = undefined;
    }
  }
  const disabled = busy || readOnly;
  return (
    <div className="product-interface">
      <div className="ade-row">
        <select
          aria-label="설계 메서드"
          value={api.method}
          disabled={disabled}
          onChange={(e) =>
            attempt(() =>
              save({ method: e.target.value as Contract["method"] }),
            )
          }
        >
          {contract.shape.method.unwrap().options.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
        <TextEntry
          value={api.path}
          label="API 경로"
          report={report}
          limit={400}
          disabled={disabled}
          save={(path) => save({ path: path.trim() })}
        />
        <button
          title="OpenAPI 저장"
          aria-label="OpenAPI 저장"
          onClick={() =>
            attempt(() =>
              download(
                "openapi.json",
                JSON.stringify(specification(api), null, 2),
              ),
            )
          }
        >
          <Download size={15} />
        </button>
      </div>
      <div className="ade-row">
        <small>응답</small>
        <TextEntry
          label="예상 상태 코드"
          limit={3}
          disabled={disabled}
          report={report}
          value={String(api.status)}
          save={(s) => save({ status: Number(s) })}
        />
        <small>JSON Schema</small>
      </div>
      <TextEntry
        label="응답 조건"
        report={report}
        value={api.schema}
        lines={5}
        limit={64000}
        disabled={disabled}
        save={(schema) => {
          const pretty = JSON.stringify(responseSchema(schema), null, 2);
          save({ schema: pretty.length > 64000 ? schema : pretty });
        }}
      />
      <div className="ade-row">
        <select
          aria-label="검사 요청"
          disabled={disabled}
          value={source?.id ?? ""}
          onChange={(e) =>
            attempt(() => {
              save({ request: e.target.value });
              select("");
              show(false);
            })
          }
        >
          <option value="">
            {api.request && !source ? "요청을 찾을 수 없음" : "기존 요청 연결"}
          </option>
          {requests.map((o) => (
            <option key={o.id} value={o.id}>
              {names.get(o.id) ?? o.title}
            </option>
          ))}
        </select>
        {source ? (
          <button
            title="원본 요청"
            aria-label="원본 요청"
            onClick={() => revealObject(source.id, false, true)}
          >
            <ArrowUpRight size={14} />
          </button>
        ) : null}
        {!readOnly ? (
          <button
            title="요청 만들기"
            aria-label="요청 만들기"
            disabled={busy}
            onClick={() => attempt(newRequest)}
          >
            <Plus size={15} />
          </button>
        ) : null}
        {source && !readOnly && !source.data.locked ? (
          <button
            aria-expanded={opened}
            disabled={busy}
            onClick={() => show((v) => !v)}
          >
            실제 요청
          </button>
        ) : null}
      </div>
      {source && opened && !source.data.locked && !readOnly ? (
        <EditorActivity.Provider value={props.active}>
          <RequestObject key={source.id} object={source} session={session} />
        </EditorActivity.Provider>
      ) : null}
      {snapshot ? (
        <div className="ade-row">
          <select
            aria-label="응답 선택"
            value={snapshot.id}
            disabled={busy}
            onChange={(e) => select(e.target.value)}
          >
            {snapshots.map((o) => (
              <option key={o.id} value={o.id}>
                {o.status} · {new Date(o.observedAt).toLocaleString()}
              </option>
            ))}
          </select>
          {!readOnly ? (
            <RunButton
              label="응답 검사"
              running={busy}
              run={() => attempt(check)}
              cancel={() => job.current?.abort()}
            />
          ) : null}
        </div>
      ) : null}
      {latest ? (
        <div
          role="status"
          className="api-outcome"
          data-status={ade(latest)?.status}
        >
          <strong>{latest.title}</strong>
          <p>{latest.text}</p>
        </div>
      ) : null}
      {snapshot ? (
        <details>
          <summary>저장한 응답</summary>
          <pre>{snapshot.body}</pre>
        </details>
      ) : null}
      {checks.length ? (
        <details>
          <summary>검사 이력 · {checks.length}</summary>
          {checks.map((o) => (
            <button
              key={o.id}
              className="product-brief"
              onClick={() => revealObject(o.id, true, true)}
            >
              <span>{o.title}</span>
              <small>{new Date(Number(ade(o)?.at)).toLocaleString()}</small>
            </button>
          ))}
        </details>
      ) : null}
    </div>
  );
}
function Tables({
  product,
  model,
}: {
  product: Product;
  model: ReturnType<typeof readSchema>;
}) {
  const { props, attempt } = product;
  const { readOnly, report } = props;
  const { tables, links, sql } = model;
  const [id, select] = useState<string>();
  const [draft, edit] = useState<{
    base?: Table;
    name: string;
    body: string;
  }>();
  const current = draft?.base ?? tables.find((t) => t.name === id) ?? tables[0];
  const active = draft ? draft.base : current;
  const begin = (target?: Table) => {
    report("");
    edit({
      base: target,
      name: target?.name ?? "",
      body: target ? printTable(target) : "id INTEGER PK",
    });
  };
  function save(record?: Table) {
    if (active) {
      const latest = tables.find((t) => t.name === active.name);
      if (!latest || canonical(active) !== canonical(latest))
        throw Error("테이블이 변경됐습니다. Esc로 새로 읽으세요.");
    }
    const next = structuredClone(tables).flatMap((t) =>
      t.name === active?.name ? (record ? [record] : []) : [t],
    );
    if (!active && record) next.push(record);
    if (active && record && active.name !== record.name) {
      for (const t of next)
        for (const col of t.columns) {
          if (col.reference?.split(".")[0] === active.name)
            col.reference = record.name + "." + col.reference.split(".")[1];
        }
    }
    updateFields(props, { tables: readSchema(next).tables });
    select(record?.name);
    edit(undefined);
  }
  const field = !!draft && !readOnly;
  return (
    <div className="product-interface">
      <div className="ade-row">
        {!field && !readOnly ? (
          <button onClick={() => begin()}>
            <Plus size={14} />
            테이블
          </button>
        ) : null}
        {!field && tables.length ? (
          <button
            title="SQLite 저장"
            aria-label="SQLite 저장"
            onClick={() => download("schema.sql", sql, "application/sql")}
          >
            <Download size={15} />
            SQL
          </button>
        ) : null}
      </div>
      {tables.length ? (
        <Diagram
          label="테이블 관계"
          current={current?.name}
          nodes={tables.map((t) => ({
            id: t.name,
            title: t.name,
            detail: t.columns.length + "개 열",
          }))}
          links={links}
          choose={field ? undefined : select}
        />
      ) : null}
      {field ? (
        <form
          className="product-interface"
          data-editor-escape="draft"
          onKeyDown={(e) => {
            if (e.key === "Escape" && !e.nativeEvent.isComposing) {
              e.stopPropagation();
              edit(undefined);
              report("");
            }
          }}
          onSubmit={(e) => {
            e.preventDefault();
            attempt(() => save(parseTable(draft.name, draft.body)));
          }}
        >
          <input
            aria-label="테이블 이름"
            maxLength={63}
            autoFocus
            placeholder="테이블 이름"
            value={draft.name}
            onChange={(e) => edit({ ...draft, name: e.target.value })}
          />
          <textarea
            aria-label="열 정의"
            rows={5}
            value={draft.body}
            maxLength={16000}
            onChange={(e) => edit({ ...draft, body: e.target.value })}
          />
          <small>name TEXT REQUIRED · user_id INTEGER -&gt; users.id</small>
          <div className="ade-row">
            <button className="ade-primary">적용</button>
            <button
              type="button"
              onClick={() => {
                edit(undefined);
                report("");
              }}
            >
              취소
            </button>
          </div>
        </form>
      ) : current ? (
        <>
          <div className="ade-row">
            <strong>{current.name}</strong>
            {!readOnly ? (
              <>
                <button onClick={() => begin(current)}>열 편집</button>
                <button
                  aria-label="테이블 삭제"
                  title="테이블 삭제"
                  onClick={() => attempt(() => save())}
                >
                  <Trash2 size={14} />
                </button>
              </>
            ) : null}
          </div>
          <table aria-label={current.name + " 열"}>
            <tbody>
              {current.columns.map((c) => (
                <tr key={c.name}>
                  <td>{c.name}</td>
                  <td>{c.type}</td>
                  <td>{c.primary ? "PK" : c.required ? "필수" : ""}</td>
                  <td>
                    {c.reference ? (
                      <button
                        onClick={() => select(c.reference!.split(".")[0])}
                      >
                        → {c.reference}
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}
    </div>
  );
}
export function InterfaceEditor({
  product,
  tab,
}: {
  product: Product;
  tab: "api" | "tables";
}) {
  const { data } = product.props;
  const parsed = useMemo(() => {
    try {
      return {
        api: contract.parse(data.api ?? {}),
        model: readSchema(data.tables ?? []),
      };
    } catch (err) {
      return { error: errorText(err) };
    }
  }, [canonical(data.api), canonical(data.tables)]);
  if (!parsed.api || !parsed.model)
    return <span role="alert">{parsed.error}</span>;
  return (
    <>
      {tab === "api" ? (
        <ApiEditor product={product} api={parsed.api} />
      ) : (
        <Tables product={product} model={parsed.model} />
      )}
    </>
  );
}
