import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Scan,
  Check,
  ChevronRight,
  FileText,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { revealObject } from "../../objectSearch";
import {
  ade,
  canonical,
  commit,
  errorText,
  nextPosition,
  link,
} from "../model";
import { captions } from "../captions";
import { TextEntry, updateFields } from "../workbench";
import { Select } from "../widgets";
import { entry, lanes, priorities, type Requirement } from "./schedule";
import {
  findings,
  group,
  historyFor,
  referenceKinds,
  traceOf,
  type Finding,
  type ReferenceKind,
} from "./trace";
import { relatedObjects, retain, type Product } from "./store";
import { assertExecution } from "../model";

export function AddTask({ product }: { product: Product }) {
  const { props, rows, attempt, save, select } = product;
  const input = useRef<HTMLInputElement>(null);
  if (props.readOnly) return null;
  return (
    <form
      className="product-new"
      onSubmit={(e) => {
        e.preventDefault();
        attempt(() => {
          const title = input.current!.value.trim();
          if (!title) throw Error("요구사항 이름을 입력하세요.");
          const item = entry.parse({ title, id: crypto.randomUUID() });
          save([...rows, item], item.id);
          select(item.id);
          input.current!.value = "";
        });
      }}
    >
      <input
        ref={input}
        aria-label="새 요구사항"
        placeholder="새 요구사항"
        maxLength={160}
        required
        disabled={rows.length >= 120}
      />
      <button
        aria-label="요구사항 추가"
        title="요구사항 추가"
        disabled={rows.length >= 120}
      >
        <Plus size={15} />
      </button>
    </form>
  );
}
function References({
  product,
  item,
}: {
  product: Product;
  item: Requirement;
}) {
  const { index, props, attempt, edit } = product;
  const { objects, object, readOnly } = props;
  const { linked, ids } = traceOf(objects, object.id, item);
  const names = captions(objects);
  const [issues, show] = useState<Finding[]>();
  const [category, pick] = useState<ReferenceKind>("screens");
  useEffect(() => {
    let active = true;
    show(undefined);
    void findings(objects, object.id, item)
      .then((items) => {
        if (active) show(items);
      })
      .catch((error) => {
        if (active) props.report(errorText(error));
      });
    return () => {
      active = false;
    };
  }, [objects, object.id, canonical(item)]);
  const missing = issues
    ?.filter((issue) => issue.text.endsWith(" 연결 없음"))
    .map((issue) => issue.text.replace(/ 연결 없음$/, ""));
  const choices = [...index.values()].filter(
    (o) => group(o) === category && !linked[category].has(o.id),
  );
  return (
    <div className="product-trace">
      <div className="ade-row">
        {!readOnly ? (
          <>
            <Select
              name="연결 유형"
              choices={referenceKinds}
              value={category}
              change={pick}
            />
            <select
              aria-label="근거 연결"
              value=""
              onChange={(e) =>
                attempt(() =>
                  edit({ [category]: [...item[category], e.target.value] }),
                )
              }
            >
              <option value="" disabled>
                {choices.length ? "자료 연결" : "남은 자료 없음"}
              </option>
              {choices.map((o) => (
                <option key={o.id} value={o.id}>
                  {names.get(o.id) ?? o.title}
                </option>
              ))}
            </select>
          </>
        ) : null}
        {ids.length && !props.full ? (
          <button
            aria-label="관련 자료 한눈에 보기"
            title="관련 자료 한눈에 보기"
            onClick={() => revealObject(object.id, true, true, ids)}
          >
            <Scan size={15} />
          </button>
        ) : null}
      </div>
      {(Object.keys(linked) as ReferenceKind[]).flatMap((name) =>
        [...linked[name]].map((id) => {
          const target = index.get(id);
          return (
            <div className="ade-row" key={name + id}>
              <small>{referenceKinds[name]}</small>
              <button
                disabled={!target}
                title={names.get(id)}
                onClick={() => revealObject(id, false, true)}
              >
                <ArrowUpRight size={13} />
                <span>
                  {target
                    ? (names.get(id) ?? target.title)
                    : "원본을 찾을 수 없음"}
                </span>
              </button>
              {item[name].includes(id) && !readOnly ? (
                <button
                  onClick={() =>
                    attempt(() =>
                      edit({ [name]: item[name].filter((v) => v !== id) }),
                    )
                  }
                  title="연결 해제"
                  aria-label={(target?.title ?? name) + " 연결 해제"}
                >
                  <X size={14} />
                </button>
              ) : null}
            </div>
          );
        }),
      )}
      {issues ? (
        <div role="status" className="product-gaps">
          {missing?.length ? (
            <small className="product-needed">
              연결 필요 · {missing.join(", ")}
            </small>
          ) : null}
          {issues.length ? (
            issues
              .filter((issue) => !issue.text.endsWith(" 연결 없음"))
              .map((msg, i) => (
                <small key={i} data-issue={msg.kind}>
                  {msg.text}
                </small>
              ))
          ) : (
            <small>
              <Check size={13} />
              연결·검사 일치
            </small>
          )}
        </div>
      ) : null}
    </div>
  );
}
export function Requirements({ product }: { product: Product }) {
  const { props, rows, item, edit, attempt, save, select } = product;
  const { readOnly, report } = props;
  const [query, filter] = useState("");
  const depends = new Set(item?.depends);
  const parents = rows.filter((t) => depends.has(t.id));
  return (
    <div className="product-outline">
      <section>
        <AddTask product={product} />
        {rows.length >= 7 ? (
          <input
            type="search"
            placeholder="검색"
            aria-label="요구사항 검색"
            value={query}
            onChange={(e) => filter(e.target.value)}
          />
        ) : null}
        {rows
          .filter((row) =>
            [row.title, row.owner, row.story].some((text) =>
              text.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
            ),
          )
          .map((row) => (
            <button
              key={row.id}
              type="button"
              aria-pressed={item?.id === row.id}
              onClick={() => select(row.id)}
              title={row.title}
            >
              <i data-priority={row.priority} />
              <span>{row.title}</span>
              {row.lane === "done" ? (
                <Check size={13} />
              ) : (
                <ChevronRight size={13} />
              )}
            </button>
          ))}
      </section>
      {item ? (
        <section key={item.id}>
          <div className="ade-row">
            <TextEntry
              label="요구사항 제목"
              value={item.title}
              limit={160}
              disabled={readOnly}
              report={report}
              save={(title) => edit({ title })}
            />
            {!readOnly ? (
              <button
                aria-label="요구사항 삭제"
                title="요구사항 삭제"
                disabled={rows.some((r) => r.depends.includes(item.id))}
                onClick={() =>
                  attempt(() => save(rows.filter((r) => r !== item)))
                }
              >
                <Trash2 size={14} />
              </button>
            ) : null}
          </div>
          <div className="ade-row">
            <Select
              name="진행 상태"
              value={item.lane}
              choices={lanes}
              change={(lane) => attempt(() => edit({ lane }))}
              disabled={readOnly}
            />
            <Select
              name="우선순위"
              value={item.priority}
              choices={priorities}
              change={(priority) => attempt(() => edit({ priority }))}
              disabled={readOnly}
            />
            <TextEntry
              label="담당자"
              placeholder="담당자"
              value={item.owner}
              limit={100}
              save={(owner) => edit({ owner: owner.trim() })}
              report={report}
              disabled={readOnly}
            />
          </div>
          {(
            [
              ["story", "사용자 여정", "누가, 어떤 상황에서 무엇을 하는가"],
              ["criteria", "인수 조건", "관찰할 수 있는 완료 조건"],
            ] as const
          ).map(([key, label, placeholder]) => (
            <div key={key}>
              <small>{label}</small>
              <TextEntry
                label={label}
                lines={2}
                value={item[key]}
                placeholder={placeholder}
                limit={4000}
                save={(v) => edit({ [key]: v })}
                report={report}
                disabled={readOnly}
              />
            </div>
          ))}
          <div className="ade-row product-parents">
            <label>
              소요 일수
              <input
                disabled={readOnly}
                key={item.effort}
                aria-label="소요 일수"
                type="number"
                min="1"
                max="3650"
                required
                defaultValue={item.effort}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
                onBlur={(e) => {
                  if (e.currentTarget.validity.valid)
                    attempt(() => edit({ effort: e.target.valueAsNumber }));
                  else e.target.value = String(item.effort);
                }}
              />
            </label>
            <select
              value=""
              aria-label="선행 작업 추가"
              disabled={readOnly}
              onChange={(e) =>
                attempt(() =>
                  edit({ depends: [...item.depends, e.target.value] }),
                )
              }
            >
              <option value="" disabled>
                선행 작업
              </option>
              {rows
                .filter((r) => r !== item && !depends.has(r.id))
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.title}
                  </option>
                ))}
            </select>
            {parents.map((row) => (
              <button
                key={row.id}
                aria-label={row.title + " 선행 해제"}
                disabled={readOnly}
                onClick={() =>
                  attempt(() =>
                    edit({
                      depends: item.depends.filter((id) => id !== row.id),
                    }),
                  )
                }
              >
                {row.title}
                <X size={13} />
              </button>
            ))}
          </div>
          <details>
            <summary>코드 검사</summary>
            <TextEntry
              label="코드 조건"
              lines={3}
              value={item.checks}
              placeholder={"한 줄에 필수 코드 하나 · !로 시작하면 제외"}
              limit={4000}
              save={(checks) => edit({ checks })}
              report={report}
              disabled={readOnly}
            />
          </details>
          <References product={product} item={item} />
        </section>
      ) : null}
    </div>
  );
}

export function Brief({ product }: { product: Product }) {
  const { props, rows, select, attempt } = product;
  const { session, object, data, report, readOnly } = props;
  const overview = String(data.brief ?? "");
  function publish() {
    const current = assertExecution(session, object.id);
    if (canonical(ade(current)) !== canonical(data))
      throw Error("변경된 요구사항을 확인하세요.");
    const doc = {
      id: crypto.randomUUID(),
      kind: "markdown",
      ...nextPosition(current, props.objects, 540, 440),
      width: 540,
      height: 440,
      title: "PRD · " + object.title,
      text: [
        "# " + object.title,
        overview,
        ...rows.map(
          (r, i) =>
            "## " +
            (i + 1) +
            ". " +
            r.title +
            "\n\n" +
            r.story +
            "\n\n" +
            r.criteria,
        ),
      ].join("\n\n"),
      color: "#ffffff",
      contentVersion: 1,
      data: {},
    };
    commit(session, [doc, link(object, doc, "derived")]);
    revealObject(doc.id, false, true);
  }
  return (
    <>
      <div className="ade-row">
        <strong>{object.title}</strong>
        {!readOnly ? (
          <button
            disabled={!rows.length && !overview}
            onClick={() => attempt(publish)}
            title="기획서 사본 만들기"
          >
            <FileText size={14} />
            문서로 펼치기
          </button>
        ) : null}
      </div>
      <TextEntry
        label="제품 목표"
        placeholder="대상 사용자, 문제, 성공 지표와 범위"
        value={overview}
        lines={5}
        limit={12000}
        report={report}
        disabled={readOnly}
        save={(brief) => updateFields(props, { brief })}
      />
      {rows.map((item) => (
        <button
          className="product-brief"
          key={item.id}
          onClick={() => select(item.id, "requirements")}
        >
          <strong>{item.title}</strong>
          <small>{item.story}</small>
          <p>{item.criteria}</p>
        </button>
      ))}
    </>
  );
}
export function Decisions({ product }: { product: Product }) {
  const { props, item, index, attempt } = product;
  const [detail, write] = useState("");
  const [reason, why] = useState("");
  const [running, busy] = useState(false);
  if (!item) return <AddTask product={product} />;
  const rows = historyFor([...index.values()], props.object.id, item).filter(
    (o) => ade(o)?.kind === "product-decision",
  );
  return (
    <>
      <form
        className="decision-form"
        onSubmit={(e) => {
          e.preventDefault();
          attempt(async () => {
            if (running) return;
            const sources = relatedObjects(product).filter(
              (o) => ade(o)?.tool !== "record",
            );
            if (!detail.trim() || !reason.trim())
              throw Error("결정과 근거를 입력하세요.");
            busy(true);
            try {
              await retain(
                product,
                "product-decision",
                detail.trim(),
                reason.trim(),
                { requirementTitle: item.title },
                sources,
              );
              write("");
              why("");
            } finally {
              busy(false);
            }
          });
        }}
      >
        <input
          placeholder="결정"
          aria-label="결정"
          disabled={props.readOnly}
          value={detail}
          maxLength={160}
          required
          onChange={(e) => write(e.target.value)}
        />
        <textarea
          placeholder="근거와 보류한 대안"
          aria-label="결정 근거"
          rows={3}
          disabled={props.readOnly}
          value={reason}
          required
          maxLength={4000}
          onChange={(e) => why(e.target.value)}
        />
        <button
          type="submit"
          className="ade-primary"
          disabled={props.readOnly || running}
        >
          기록
        </button>
      </form>
      {rows.map((o) => (
        <button
          className="product-brief"
          key={o.id}
          onClick={() => revealObject(o.id, true, true)}
        >
          <strong>{o.title}</strong>
          <span>{o.text}</span>
          <small>{new Date(Number(ade(o)?.at)).toLocaleString()}</small>
        </button>
      ))}
    </>
  );
}
