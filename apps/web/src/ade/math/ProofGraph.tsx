import { useEffect, useState } from "react";
import { ArrowUpRight, Plus, Trash2 } from "lucide-react";
import { z } from "zod";
import { Diagram } from "../Diagram";
import { checkGraph } from "../graphLayout";
import type { SurfaceProps } from "../types";
import { Select } from "../widgets";
import { TextEntry, updateFields } from "../workbench";
import { ade, errorText } from "../model";
import { referenceIndex } from "../access";
import { Freshness } from "../freshness";
import { revealObject } from "../../objectSearch";
import {
  claimFor,
  leanStatuses,
  proofSettings,
  readProof,
  type Diagnostics,
} from "./proof";
import type { Calculator } from "./settings";

const kindNames = {
  definition: "정의",
  assumption: "가정",
  conjecture: "가설",
  theorem: "정리",
  proof: "증명",
};
const key = z.string().min(1).max(160);
const entries = z
  .array(
    z.object({
      id: key,
      name: z.string().trim().min(1).max(120),
      text: z.string().max(4500),
      kind: z.enum([
        "definition",
        "assumption",
        "conjecture",
        "theorem",
        "proof",
      ]),
      parents: z.array(key).max(96),
      attachment: key.nullable().optional(),
    }),
  )
  .min(1)
  .max(96);
type Entry = z.infer<typeof entries>[number];
const arrows = (items: Entry[]) =>
  items.flatMap((row) => row.parents.map((from) => ({ from, to: row.id })));
export default function ProofGraph({
  props,
  p,
}: {
  props: SurfaceProps;
  p: Calculator;
}) {
  const { objects, data, editing, readOnly, session, active, report } = props;
  const config =
    proofSettings.safeParse(data.lean ?? {}).data ?? proofSettings.parse({});
  const claim = config.claim ?? claimFor(p);
  const defaults: Entry[] = [
    {
      id: "function",
      name: "함수",
      kind: "definition",
      text: "f(x) = " + p.formula,
      parents: [],
    },
    {
      id: "domain",
      name: "변수 범위",
      kind: "assumption",
      text: "x : " + config.domain,
      parents: [],
    },
    {
      id: "statement",
      name: claim ? "등식" : "가설",
      kind: claim ? "theorem" : "conjecture",
      text: claim ?? p.formula,
      parents: ["function", "domain"],
    },
    {
      id: "argument",
      name: "논증",
      kind: "proof",
      text: "",
      parents: ["statement"],
    },
  ];
  const parsed = entries.safeParse(data.proofTerms ?? defaults);
  const rows = parsed.data ?? [];
  const [choice, select] = useState<string>("argument");
  const [checked, show] = useState<{ id: string; report: Diagnostics }>();
  const row = rows.find((x) => x.id === choice) ?? rows[0];
  const available = referenceIndex(objects);
  const records = [...available.values()]
    .filter((o) => ade(o)?.kind === "lean-check")
    .sort((a, b) => Number(ade(b)?.at) - Number(ade(a)?.at));
  const attached =
    (row?.attachment && records.find((o) => o.id === row.attachment)) ||
    undefined;
  const proof = checked?.id === attached?.id ? checked?.report : undefined;
  useEffect(() => {
    show(undefined);
    if (!attached || !active) return;
    const abort = new AbortController();
    void readProof(session, attached, abort.signal)
      .then((result) => {
        if (!abort.signal.aborted) show({ id: attached.id, report: result });
      })
      .catch((e) => {
        if (!abort.signal.aborted) report(errorText(e));
      });
    return () => abort.abort();
  }, [
    attached?.id,
    ade(attached)?.sourceHash,
    ade(attached)?.status,
    session,
    active,
    report,
  ]);
  if (!parsed.success || !row)
    return <small role="alert">증명 항목의 형식을 확인하세요.</small>;
  function save(next: Entry[], goTo?: string) {
    const valid = entries.safeParse(next);
    if (!valid.success)
      throw Error("항목 이름과 전제를 확인하세요. 최대 96개입니다.");
    checkGraph(valid.data, arrows(valid.data));
    updateFields(props, { proofTerms: valid.data });
    if (goTo) select(goTo);
  }
  function update(patch: Partial<Entry>) {
    save(rows.map((n) => (n.id === row.id ? { ...n, ...patch } : n)));
  }
  function attempt(action: () => void) {
    try {
      action();
    } catch (e) {
      report(errorText(e));
    }
  }
  function add() {
    const id = crypto.randomUUID();
    save(
      [
        ...rows,
        {
          id,
          kind: "conjecture",
          name: "가설 " + (rows.length + 1),
          text: "",
          parents: [row.id],
        },
      ],
      id,
    );
  }
  const parents = rows.filter((n) => row.parents.includes(n.id));
  const children = rows.filter((n) => n.parents.includes(row.id));
  const matching =
    proof &&
    parents.some(
      (n) => n.kind === "theorem" && n.text.trim() === proof.input.claim,
    );
  return (
    <>
      <Diagram
        label="증명 의존 관계"
        nodes={rows.map((r) => ({
          id: r.id,
          title: r.name,
          detail: kindNames[r.kind],
        }))}
        links={arrows(rows)}
        current={row.id}
        choose={select}
        preview={!editing}
      />
      {!editing ? (
        <code>{row.text}</code>
      ) : (
        <>
          <div className="ade-row">
            <Select
              name="논리 항목 유형"
              value={row.kind}
              choices={kindNames}
              disabled={readOnly}
              change={(kind) =>
                attempt(() =>
                  update({
                    kind,
                    ...(kind !== "proof" ? { attachment: null } : {}),
                  }),
                )
              }
            />
            <TextEntry
              key={row.id + "title"}
              label="항목 이름"
              value={row.name}
              limit={120}
              report={report}
              disabled={readOnly}
              save={(name) => update({ name })}
            />
            <button
              aria-label="후속 항목 추가"
              title="후속 항목 추가"
              disabled={readOnly || rows.length >= 96}
              onClick={() => attempt(add)}
            >
              <Plus size={15} />
            </button>
            <button
              aria-label="현재 항목 삭제"
              title={
                children.length
                  ? "후속 항목의 전제에서 먼저 해제하세요."
                  : "삭제"
              }
              disabled={readOnly || rows.length === 1 || !!children.length}
              onClick={() =>
                attempt(() =>
                  save(
                    rows.filter((n) => n.id !== row.id),
                    row.parents[0] ?? rows[0].id,
                  ),
                )
              }
            >
              <Trash2 size={14} />
            </button>
          </div>
          <TextEntry
            key={row.id}
            label="논리 내용"
            lines={2}
            limit={4500}
            value={row.text}
            placeholder={
              row.kind === "proof" ? "증명 과정" : kindNames[row.kind]
            }
            disabled={readOnly}
            report={report}
            save={(text) => update({ text })}
          />
          <div className="ade-row proof-relations">
            <select
              value=""
              aria-label="전제 연결"
              disabled={readOnly}
              onChange={(e) =>
                attempt(() =>
                  update({ parents: [...row.parents, e.target.value] }),
                )
              }
            >
              <option value="" disabled>
                전제 연결
              </option>
              {rows
                .filter((n) => n !== row && !row.parents.includes(n.id))
                .map((n) => (
                  <option value={n.id} key={n.id}>
                    {n.name}
                  </option>
                ))}
            </select>
            {parents.map((n) => (
              <span key={n.id}>
                <button onClick={() => select(n.id)}>{n.name}</button>
                {!readOnly ? (
                  <button
                    aria-label={n.name + " 전제 해제"}
                    onClick={() =>
                      attempt(() =>
                        update({
                          parents: row.parents.filter((id) => id !== n.id),
                        }),
                      )
                    }
                  >
                    ×
                  </button>
                ) : null}
              </span>
            ))}
          </div>
          {children.length ? (
            <div className="ade-row proof-relations">
              <small>후속</small>
              {children.map((n) => (
                <button key={n.id} onClick={() => select(n.id)}>
                  {n.name}
                </button>
              ))}
            </div>
          ) : null}
          {row.kind === "proof" ? (
            <>
              <select
                aria-label="Lean 근거"
                value={row.attachment ?? ""}
                disabled={readOnly}
                onChange={(e) =>
                  attempt(() => update({ attachment: e.target.value || null }))
                }
              >
                <option value="">Lean 검사 선택</option>
                {records.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.title +
                      " · " +
                      o.text +
                      " · " +
                      new Date(Number(ade(o)?.at)).toLocaleTimeString()}
                  </option>
                ))}
                {row.attachment && !attached ? (
                  <option value={row.attachment} disabled>
                    근거를 찾을 수 없음
                  </option>
                ) : null}
              </select>
              {attached && proof ? (
                <div className="ade-row">
                  <output data-lean={proof.status}>
                    {leanStatuses[proof.status]} · {proof.input.domain}
                  </output>
                  {matching ? (
                    <small>정리 원문 일치</small>
                  ) : (
                    <small role="alert">
                      전제에 같은 원문의 정리가 없습니다.
                    </small>
                  )}
                  <Freshness objects={objects} item={attached} />
                  <button
                    title="근거로 이동"
                    aria-label="근거로 이동"
                    onClick={() => revealObject(attached.id, true, true)}
                  >
                    <ArrowUpRight size={14} />
                  </button>
                </div>
              ) : null}
            </>
          ) : null}
        </>
      )}
    </>
  );
}
