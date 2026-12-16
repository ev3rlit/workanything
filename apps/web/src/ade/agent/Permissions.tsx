import { useMemo, useState } from "react";
import { File, Image as Picture, ListFilter, Search, X } from "lucide-react";
import type { Candidate, Rights, Scope } from "./context";
import { canIllustrate } from "./illustrations";
import type { CanvasObject } from "../../document";
import type { Canvas } from "../../api";
import { referenceIndex } from "../access";
import { ade } from "../model";
import { exclusion } from "./context";
const labels = {
  read: "읽기",
  send: "외부 전달",
  write: "수정 제안",
  execute: "실행 요청",
  picture: "화면 포함",
};
type Permission = keyof typeof labels;
type Props = {
  caption: (canvas: string, id: string, fallback: string) => string;
  rows: Candidate[];
  objects: CanvasObject[];
  canvas: string;
  agent: string;
  scope: Scope;
  list: Canvas[];
  anchors: string[];
  change: (ids: string[]) => void;
  grants: Map<string, Rights>;
  canRun: boolean;
  grant: (key: string, permission: Permission, value: boolean) => void;
};
export default function Permissions({
  rows,
  objects,
  canvas,
  agent,
  scope,
  caption: display,
  anchors,
  change,
  grants,
  canRun,
  grant,
}: Props) {
  const [query, filter] = useState("");
  const [selecting, select] = useState(!anchors.length);
  const index = useMemo(() => referenceIndex(objects), [objects]);
  const pick = ["frame", "connected", "selection"].includes(scope);
  const choices = [...index.values()].filter(
    (o) =>
      o.id !== agent &&
      o.kind !== "connector" &&
      (scope !== "frame" || ["frame", "section", "group"].includes(o.kind)) &&
      (scope !== "selection" || !exclusion(o)),
  );
  const available = rows.filter((r) => r.available);
  const excluded = rows.filter(
    (r) => !r.available && r.reason !== "선택 범위 밖",
  );
  const title = (o: CanvasObject) => display(canvas, o.id, o.title || o.kind);
  const caption = (r: Candidate) =>
    display(r.canvas, r.object.id, r.object.title || r.object.kind);
  const names = new Map<string, number>();
  for (const r of available)
    names.set(r.object.title, 1 + (names.get(r.object.title) ?? 0));
  function possible(r: Candidate, k: Permission) {
    if (k === "read" || k === "send") return true;
    if (r.canvas !== canvas) return false;
    if (k === "picture") return canIllustrate(r.object);
    if (r.object.data.locked) return false;
    return (
      k === "write"
        ? ["markdown", "text", "sticky", "code", "mermaid", "json", "table"]
        : ["code", "shader", "script", "html"]
    ).includes(r.object.kind);
  }
  const columns = (Object.keys(labels) as Permission[]).filter((k) =>
    available.some((r) => possible(r, k)),
  );
  const matches = (title: string) =>
    title.toLocaleLowerCase().includes(query.toLocaleLowerCase().trim());
  const picking = pick && (selecting || !available.length);
  const search = (
    <label className="agent-filter">
      <Search size={14} />
      <input
        type="search"
        value={query}
        aria-label="자료 검색"
        placeholder="자료 검색"
        onChange={(e) => filter(e.target.value)}
      />
    </label>
  );
  return (
    <>
      {pick && (
        <div className="agent-sources">
          {picking ? search : null}
          {available.length ? (
            <button
              type="button"
              aria-expanded={picking}
              aria-label="자료 선택"
              title="자료 선택"
              onClick={() => {
                select(!picking);
                filter("");
              }}
            >
              {picking ? <X size={15} /> : <ListFilter size={16} />}
            </button>
          ) : null}
        </div>
      )}
      {picking ? (
        <div className="agent-pick">
          {choices
            .filter((o) => matches(title(o)))
            .map((o) => (
              <label key={o.id}>
                <input
                  type="checkbox"
                  aria-label={"선택 · " + title(o)}
                  checked={anchors.includes(o.id)}
                  onChange={() => {
                    change(
                      anchors.includes(o.id)
                        ? anchors.filter((id) => id !== o.id)
                        : [...anchors, o.id],
                    );
                    select(true);
                  }}
                />
                {canIllustrate(o) ? <Picture size={14} /> : <File size={14} />}
                <span title={title(o)}>{title(o)}</span>
              </label>
            ))}
        </div>
      ) : null}
      {!pick && available.length > 6 ? search : null}
      {available.length ? (
        <div
          className="ade-rights"
          style={{ "--grants": columns.length } as React.CSSProperties}
        >
          <div>
            <strong>자료</strong>
            {columns.map((k) => (
              <span key={k}>{labels[k]}</span>
            ))}
          </div>
          {available
            .filter((r) => pick || matches(caption(r)))
            .map((r) => {
              const rights = grants.get(r.key);
              return (
                <div key={r.key} data-source-id={r.object.id}>
                  <span title={caption(r)}>{caption(r)}</span>
                  {columns.map((k) =>
                    possible(r, k) ? (
                      <label key={k} className="agent-grant">
                        <input
                          type="checkbox"
                          aria-label={
                            ((names.get(r.object.title) ?? 0) > 1
                              ? caption(r)
                              : r.object.title || r.object.kind) +
                            " " +
                            labels[k]
                          }
                          checked={rights?.[k] ?? false}
                          disabled={
                            !canRun ||
                            (k !== "read" && !rights?.read) ||
                            (k !== "send" && k !== "read" && !rights?.send)
                          }
                          onChange={(e) => grant(r.key, k, e.target.checked)}
                        />
                      </label>
                    ) : (
                      <span key={k} />
                    ),
                  )}
                </div>
              );
            })}
        </div>
      ) : null}
      {excluded.length ? (
        <details className="agent-excluded">
          <summary>제외 {excluded.length}</summary>
          {excluded.map((r) => (
            <p key={r.key}>
              {r.reason.includes("비공개") || r.reason.includes("확인 불가")
                ? ""
                : caption(r) + " · "}
              {r.reason}
            </p>
          ))}
        </details>
      ) : null}
    </>
  );
}
