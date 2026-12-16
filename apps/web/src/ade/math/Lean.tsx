import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Download, FileInput, RotateCcw } from "lucide-react";
import {
  desktopPersonalCall,
  hasDesktopPersonalStore,
} from "../../personalStore";
import { revealObject } from "../../objectSearch";
import type { SurfaceProps } from "../types";
import { ade, download, errorText } from "../model";
import { referenceIndex } from "../access";
import { Freshness } from "../freshness";
import { RunButton, TextEntry, setFields, updateFields } from "../workbench";
import { Select } from "../widgets";
import {
  claimFor,
  leanStatuses,
  proofContext,
  proofRequest,
  proofSettings,
  proposition,
  readProof,
  saveProof,
  tactics,
  type Diagnostics,
} from "./proof";
import type { Calculator } from "./experiments";

export function Lean({
  props,
  p,
  blocked,
}: {
  props: SurfaceProps;
  p: Calculator;
  blocked: boolean;
}) {
  const { session, object, objects, data, readOnly, editing, active, report } =
    props;
  const [fileRequest, setRequest] = useState<ReturnType<typeof proofContext>>();
  const file = useRef<HTMLInputElement>(null),
    wrapper = useRef<HTMLDivElement>(null);
  const [busy, run] = useState(false),
    [chosen, select] = useState(""),
    [details, show] = useState<Diagnostics>();
  const live = useRef<AbortController | undefined>(undefined);
  useEffect(() => {
    const job = new AbortController();
    live.current = job;
    if (readOnly || !active) job.abort();
    return () => job.abort();
  }, [session, object.id, readOnly, active]);
  const config =
    proofSettings.safeParse(data.lean ?? {}).data ?? proofSettings.parse({});
  const generated = claimFor(p);
  const claim = config.claim ?? generated ?? "";
  const native = hasDesktopPersonalStore() && session.personal;
  const records = [...referenceIndex(objects).values()]
    .filter(
      (o) => ade(o)?.kind === "lean-check" && ade(o)?.sourceId === object.id,
    )
    .sort((a, b) => Number(ade(b)?.at) - Number(ade(a)?.at));
  const current =
    records.find((o) => o.id === chosen) ??
    records.find(
      (o) =>
        ade(o)?.claim === claim &&
        ade(o)?.domain === config.domain &&
        ade(o)?.tactic === config.tactic,
    );
  const key = ade(current)?.sourceHash;
  useEffect(() => {
    show(undefined);
    if (!current || !active || !editing) return;
    const abort = new AbortController();
    void readProof(session, current, abort.signal)
      .then((d) => {
        if (!abort.signal.aborted) show(d);
      })
      .catch((e) => {
        if (!abort.signal.aborted) report(errorText(e));
      });
    return () => abort.abort();
  }, [current?.id, key, active, editing, session, report]);
  useEffect(() => {
    select("");
  }, [claim, config.tactic, config.domain]);
  if (!editing)
    return (
      <>
        <code>{claim}</code>
        {current ? <small>{current.title}</small> : null}
      </>
    );
  function begin() {
    if (wrapper.current?.querySelector(".ade-inline-write>button"))
      throw Error("편집 중인 명제를 적용하세요.");
    const parsed = proofRequest.safeParse({
      ...config,
      namespace: "workanything.lean.v1",
      id: crypto.randomUUID(),
      claim,
    });
    if (!parsed.success)
      throw Error(
        "x와 정수, 사칙연산 중 + − ×, 거듭제곱 및 비교식을 확인하세요.",
      );
    return proofContext(props, parsed.data);
  }
  async function process(source: "download" | "device" | "file", input?: File) {
    const signal = live.current?.signal;
    if (!signal || signal.aborted || busy || blocked) return;
    try {
      report("");
      run(true);
      const ctx = source === "file" ? fileRequest : begin();
      if (!ctx) throw Error("현재 조건으로 검사 요청을 먼저 저장하세요.");
      ctx.check();
      if (source === "download") {
        setRequest(ctx);
        download(
          "lean-" + ctx.input.id + ".json",
          JSON.stringify(ctx.input, null, 2),
        );
        return;
      }
      if (input && input.size > 1100000)
        throw Error("결과 파일이 너무 큽니다.");
      const result = input
        ? JSON.parse(await input.text())
        : await desktopPersonalCall("checkLeanProof", ctx.input, null);
      if (result?.cancelled || signal.aborted) return;
      const item = await saveProof(props, ctx, result, source, signal);
      select(item.id);
      if (input) setRequest(undefined);
    } catch (error) {
      if (!signal.aborted) report(errorText(error));
    } finally {
      run(false);
    }
  }
  const disabled = readOnly || busy;
  return (
    <div className="math-lean" ref={wrapper}>
      <div className="ade-row">
        <Select
          name="변수 범위"
          choices={{ Int: "x ∈ ℤ", Nat: "x ∈ ℕ" }}
          value={config.domain}
          change={(domain) => setFields(props, { lean: { ...config, domain } })}
          disabled={disabled}
        />
        <Select
          name="증명 방법"
          choices={tactics}
          value={config.tactic}
          change={(tactic) => setFields(props, { lean: { ...config, tactic } })}
          disabled={disabled}
        />
        {config.claim && generated ? (
          <button
            aria-label="계수로 명제 복원"
            title="계수로 명제 복원"
            disabled={disabled}
            onClick={() =>
              setFields(props, {
                lean: {
                  domain: config.domain,
                  tactic: config.tactic,
                  claim: null,
                },
              })
            }
          >
            <RotateCcw size={14} />
          </button>
        ) : null}
        {native ? (
          <RunButton
            label="Lean 검사"
            running={busy}
            disabled={disabled || blocked || !claim}
            run={() => void process("device")}
          />
        ) : null}
      </div>
      <TextEntry
        label="산술 명제"
        value={claim}
        lines={2}
        placeholder="x^2 = x*x"
        disabled={disabled}
        report={report}
        save={(claim) => {
          if (!proposition.safeParse(claim).success)
            throw Error("한 줄의 정수 산술 명제가 필요합니다. 예) x^2 = x*x");
          updateFields(props, { lean: { ...config, claim } });
        }}
      />
      {records.length ? (
        <select
          aria-label="증명 기록"
          value={current?.id ?? ""}
          onChange={(e) => select(e.target.value)}
        >
          <option value="" disabled>
            현재 조건 미검사
          </option>
          {records.map((o) => (
            <option key={o.id} value={o.id}>
              {o.title + " · " + ade(o)?.tactic + " · " + o.text}
            </option>
          ))}
        </select>
      ) : null}
      {current && details ? (
        <section>
          <div className="ade-row">
            <output data-lean={details.status}>
              {leanStatuses[details.status]}
            </output>
            <small>
              {ade(current)?.origin === "device"
                ? "기기 실행 기록"
                : "가져온 보고서"}{" "}
              · {details.duration} ms
            </small>
            <Freshness item={current} objects={objects} />
            <button
              aria-label="검사 기록 열기"
              title="검사 기록 열기"
              onClick={() => revealObject(current.id, true, true)}
            >
              <ArrowUpRight size={14} />
            </button>
          </div>
          <pre>
            {details.messages
              .map((m) => m.data)
              .join("\n")
              .slice(0, 6000)}
          </pre>
          <details>
            <summary>검사 원문 · 버전</summary>
            <pre>
              {details.source +
                "\n" +
                details.version +
                "\n" +
                details.sourceHash}
            </pre>
          </details>
        </section>
      ) : null}
      <details open={!native || !!fileRequest}>
        <summary>CLI 검사</summary>
        <div className="ade-row">
          <button
            disabled={disabled || blocked || !claim}
            onClick={() => void process("download")}
          >
            <Download size={14} />
            검사 요청 저장
          </button>
          {fileRequest ? (
            <button
              disabled={disabled || blocked}
              onClick={() => file.current?.click()}
            >
              <FileInput size={14} />
              결과 가져오기
            </button>
          ) : null}
          <input
            hidden
            ref={file}
            type="file"
            accept=".json"
            aria-label="Lean 결과 파일"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.currentTarget.value = "";
              if (f) void process("file", f);
            }}
          />
        </div>
        {fileRequest ? (
          <pre>
            {"wa ade prove --request lean-" +
              fileRequest.input.id +
              ".json --lean /path/to/lean > result.json"}
          </pre>
        ) : null}
      </details>
    </div>
  );
}
