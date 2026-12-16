import { motionReduced } from "../../preferences";
import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  FilePlus2,
  MessageSquarePlus,
  Network,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Diagram } from "../Diagram";
import { ade, errorText } from "../model";
import { referenceIndex } from "../access";
import { revealObject } from "../../objectSearch";
import { Select } from "../widgets";
import { TextEntry, updateFields } from "../workbench";
import type { SurfaceProps } from "../types";
import {
  annotation,
  importPaper,
  library,
  readPaper,
  relationNames,
  type Citation,
  type Note,
  type Paper,
} from "./papers";
import "./reader.css";

function Page({
  props,
  entry,
  page,
  to,
  zoom,
  adding,
  change,
  selected,
  pick,
  cancel,
}: {
  props: SurfaceProps;
  entry: Paper;
  page: number;
  to: (n: number) => void;
  zoom: number;
  adding: boolean;
  change: (patch: Partial<Paper>) => void;
  selected?: Note;
  pick: (n: Note) => void;
  cancel: () => void;
}) {
  const { session, active, report, readOnly } = props;
  const surface = useRef<HTMLDivElement>(null);
  const [book, open] = useState<PDFDocumentProxy>();
  const [rendered, ready] = useState<{ page: number; text: string }>();
  const [point, stamp] = useState<{ x: number; y: number }>();
  const [retry, again] = useState(0),
    [failure, failed] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    open(undefined);
    failed("");
    if (!active) return;
    const controller = new AbortController();
    void readPaper(session, entry, controller.signal)
      .then((doc) => {
        if (!controller.signal.aborted) open(doc);
      })
      .catch((e) => {
        if (!controller.signal.aborted) failed(errorText(e));
      });
    return () => controller.abort();
  }, [entry.file.digest, entry.file.url, active, session, retry]);
  useEffect(() => {
    ready(undefined);
    stamp(undefined);
    if (!book || !active) return;
    let abandoned = false,
      task: RenderTask | undefined;
    const canvas = document.createElement("canvas");
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", entry.title + " · " + page + "쪽");
    const render = async () => {
      const pdfPage = await book.getPage(page);
      if (abandoned || !surface.current) return;
      const base = pdfPage.getViewport({ scale: 1 });
      const limit = Math.min(2250 / base.width, 3200 / base.height, 3);
      if (!(limit > 0 && Number.isFinite(limit)))
        throw Error("PDF 용지 크기가 올바르지 않습니다.");
      const viewport = pdfPage.getViewport({ scale: limit });
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      task = pdfPage.render({ canvas, viewport });
      const [, text] = await Promise.all([
        task.promise,
        pdfPage.getTextContent(),
      ]);
      if (abandoned || !surface.current) return;
      surface.current.replaceChildren(canvas);
      const box = surface.current.closest(".paper-scroll");
      box?.scrollTo(0, 0);
      ready({
        page,
        text: text.items
          .map((item) =>
            "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "",
          )
          .join("")
          .slice(0, 60000),
      });
    };
    void render().catch((e) => {
      if (!abandoned) failed(errorText(e));
    });
    return () => {
      abandoned = true;
      task?.cancel();
      canvas.remove();
      canvas.width = canvas.height = 1;
    };
  }, [book, page, active]);
  useEffect(() => {
    if (!adding) stamp(undefined);
  }, [adding]);
  useEffect(() => {
    if (point) field.current?.focus({ preventScroll: true });
  }, [point]);
  useEffect(() => {
    if (selected && rendered?.page === page) {
      const parent = surface.current?.closest(".paper-scroll");
      if (parent)
        parent.scrollTo({
          left: selected.x * parent.scrollWidth - parent.clientWidth / 2,
          top: selected.y * parent.scrollHeight - parent.clientHeight / 2,
          behavior: motionReduced() ? "instant" : "smooth",
        });
    }
  }, [selected?.id, rendered, page]);
  if (failure)
    return (
      <div role="alert">
        {failure}
        <button onClick={() => again(retry + 1)}>다시 읽기</button>
      </div>
    );
  const notes = entry.notes.filter((n) => n.page === page);
  return (
    <>
      <div
        className="paper-scroll"
        tabIndex={0}
        aria-label="PDF 본문"
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
            e.preventDefault();
            to(page + (e.key === "ArrowRight" ? 1 : -1));
          }
          if (e.key === "Enter" && adding) {
            e.preventDefault();
            stamp({ x: 0.5, y: 0.5 });
          }
        }}
      >
        {!rendered ? <progress aria-label="쪽 열기" /> : null}
        <div className="paper-page" style={{ width: zoom + "%" }}>
          <div
            ref={surface}
            data-annotate={adding}
            onClick={(e) => {
              if (!adding || !rendered || readOnly) return;
              const rect = e.currentTarget.getBoundingClientRect();
              stamp({
                x: (e.clientX - rect.x) / rect.width,
                y: (e.clientY - rect.y) / rect.height,
              });
            }}
          />
          {rendered
            ? notes.map((n) => (
                <button
                  type="button"
                  key={n.id}
                  aria-label={"주석 " + n.note}
                  onClick={() => pick(n)}
                  className="paper-marker"
                  aria-pressed={n.id === selected?.id}
                  style={{ left: n.x * 100 + "%", top: n.y * 100 + "%" }}
                  title={n.note}
                >
                  <span>{entry.notes.indexOf(n) + 1}</span>
                </button>
              ))
            : null}
          {point ? (
            <span
              className="paper-marker"
              style={{ left: point.x * 100 + "%", top: point.y * 100 + "%" }}
            >
              +
            </span>
          ) : null}
        </div>
      </div>
      {adding && point ? (
        <form
          className="paper-entry"
          onSubmit={(e) => {
            e.preventDefault();
            try {
              const note = annotation.parse({
                ...point,
                id: crypto.randomUUID(),
                actor: session.auth.user.id,
                page,
                note: field.current?.value,
              });
              change({ notes: [...entry.notes, note] });
              pick(note);
              cancel();
            } catch (e) {
              report(errorText(e));
            }
          }}
        >
          <textarea
            ref={field}
            rows={2}
            aria-label="새 주석"
            maxLength={4000}
            required
            disabled={readOnly}
            data-editor-escape="draft"
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                cancel();
              }
              if (
                e.key === "Enter" &&
                !e.nativeEvent.isComposing &&
                (e.ctrlKey || e.metaKey)
              ) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
          />
          <button type="submit" className="ade-primary" disabled={readOnly}>
            기록
          </button>
        </form>
      ) : adding ? (
        <small>본문을 클릭하거나 본문에서 Enter를 누르세요.</small>
      ) : null}
      {!adding && selected ? (
        <div className="ade-row paper-note">
          <TextEntry
            key={selected.id}
            label="주석 내용"
            limit={4000}
            value={selected.note}
            lines={2}
            report={report}
            disabled={readOnly}
            save={(note) =>
              change({
                notes: entry.notes.map((n) =>
                  n === selected ? annotation.parse({ ...n, note }) : n,
                ),
              })
            }
          />
          {!readOnly ? (
            <button
              aria-label="주석 삭제"
              onClick={() => {
                try {
                  change({
                    notes: entry.notes.filter((n) => n.id !== selected.id),
                  });
                } catch (e) {
                  report(errorText(e));
                }
              }}
            >
              <Trash2 size={14} />
            </button>
          ) : null}
        </div>
      ) : null}
      {rendered?.text ? (
        <details className="paper-text">
          <summary>페이지 텍스트</summary>
          <pre>{rendered.text}</pre>
        </details>
      ) : null}
    </>
  );
}

export default function Reader(props: SurfaceProps) {
  const {
    data,
    objects,
    object,
    session,
    readOnly,
    editing,
    active,
    report,
    projectId,
  } = props;
  const [choice, select] = useState(""),
    [connected, graph] = useState(false);
  const [index, turn] = useState(1),
    [zoom, scale] = useState(100);
  const [annotating, addNote] = useState(false),
    [selected, choose] = useState<string>();
  const [relation, kind] = useState<Citation["type"]>("cites"),
    [loading, pending] = useState(false);
  const file = useRef<HTMLInputElement>(null),
    current = useRef<AbortController | undefined>(undefined);
  const parsed = library.safeParse(data.papers ?? []);
  const books = parsed.data ?? [];
  const entry = books.find((b) => b.id === choice) ?? books[0];
  const page = entry ? Math.min(entry.count, index) : 1;
  const note = entry?.notes.find((n) => n.id === selected);
  const available = referenceIndex(objects);
  const studies = [...available.values()].filter(
    (o) =>
      ade(o)?.kind === "research-experiment" || ade(o)?.kind === "lean-check",
  );
  useEffect(() => {
    if (!active || readOnly) current.current?.abort();
    return () => current.current?.abort();
  }, [session, active, editing, readOnly]);
  function open(item: string) {
    select(item);
    turn(1);
    addNote(false);
    choose(undefined);
    scale(100);
    report("");
  }
  function commit(next: Paper[]) {
    const valid = library.safeParse(next);
    if (!valid.success)
      throw Error("쪽 수·논문 제목·중복 인용이나 주석의 내용을 확인하세요.");
    updateFields(props, { papers: valid.data });
  }
  function change(patch: Partial<Paper>) {
    commit(
      books.map((row) => (row.id === entry.id ? { ...row, ...patch } : row)),
    );
  }
  function save(patch: Partial<Paper>) {
    try {
      change(patch);
    } catch (e) {
      report(errorText(e));
    }
  }
  async function upload(blob: File) {
    if (loading || readOnly || !active) return;
    const controller = new AbortController();
    current.current = controller;
    pending(true);
    report("");
    try {
      const added = await importPaper(
        session,
        object.id,
        projectId,
        blob,
        books,
        controller.signal,
      );
      controller.signal.throwIfAborted();
      commit([...books, added]);
      open(added.id);
      graph(false);
    } catch (e) {
      if (!controller.signal.aborted) report(errorText(e));
    } finally {
      pending(false);
    }
  }
  function go(n: number) {
    turn(Math.max(1, Math.min(entry.count, n)));
    choose(undefined);
    addNote(false);
  }
  function pick(n: Note) {
    choose(n.id);
    turn(n.page);
    addNote(false);
  }
  if (!parsed.success)
    return <small role="alert">저장된 논문이나 인용 정보를 확인하세요.</small>;
  if (!editing)
    return (
      <>
        <strong>{entry?.title}</strong>
        {entry?.author ? <small>{entry.author}</small> : null}
        {entry ? (
          <small>
            {entry.count}쪽 · 주석 {entry.notes.length} · 인용{" "}
            {entry.citations.length}
          </small>
        ) : null}
      </>
    );
  const citedBy = entry
    ? books.filter((row) => row.citations.some((c) => c.target === entry.id))
    : [];
  return (
    <>
      <div className="ade-row paper-choices">
        {entry ? (
          <select
            aria-label="논문 선택"
            value={entry.id}
            onChange={(e) => open(e.target.value)}
          >
            {books.map((b) => (
              <option key={b.id} value={b.id}>
                {b.title}
              </option>
            ))}
          </select>
        ) : null}
        {!readOnly ? (
          <button
            aria-label="PDF 추가"
            title="PDF 추가"
            onClick={() => file.current?.click()}
            disabled={loading || books.length >= 60}
          >
            <FilePlus2 size={16} />
            {!entry ? "PDF 추가" : null}
          </button>
        ) : null}
        <input
          hidden
          type="file"
          accept="application/pdf,.pdf"
          aria-label="논문 파일"
          ref={file}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.currentTarget.value = "";
            if (f) void upload(f);
          }}
        />
        {entry ? (
          <button
            aria-label={connected ? "논문 읽기" : "인용 그래프"}
            title={connected ? "논문 읽기" : "인용 그래프"}
            onClick={() => {
              graph(!connected);
              addNote(false);
            }}
          >
            {connected ? <BookOpen size={16} /> : <Network size={16} />}
          </button>
        ) : null}
        {loading ? (
          <>
            <progress aria-label="PDF 검사" />
            <button onClick={() => current.current?.abort()}>중단</button>
          </>
        ) : null}
      </div>
      {entry ? (
        connected ? (
          <>
            <Diagram
              label="인용 관계"
              nodes={books.map((b) => ({
                id: b.id,
                title: b.title,
                detail: b.author || b.count + "쪽",
              }))}
              links={books.flatMap((b) =>
                b.citations.map((c) => ({
                  from: b.id,
                  to: c.target,
                  label: relationNames[c.type],
                })),
              )}
              choose={open}
              current={entry.id}
            />
            <div className="ade-row">
              <Select
                name="연구 관계"
                value={relation}
                choices={relationNames}
                change={kind}
                disabled={readOnly}
              />
              <select
                aria-label="참고 논문 연결"
                disabled={readOnly}
                value=""
                onChange={(e) =>
                  save({
                    citations: [
                      ...entry.citations,
                      { target: e.target.value, type: relation, page },
                    ],
                  })
                }
              >
                <option value="" disabled>
                  {page}쪽에서 연결
                </option>
                {books
                  .filter(
                    (b) =>
                      b !== entry &&
                      !entry.citations.some((c) => c.target === b.id),
                  )
                  .map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.title}
                    </option>
                  ))}
              </select>
            </div>
            {entry.citations.map((c) => (
              <div className="ade-row paper-link" key={c.target}>
                <button
                  onClick={() => {
                    go(c.page);
                    graph(false);
                  }}
                >
                  {c.page}쪽
                </button>
                <small>{relationNames[c.type]}</small>
                <ArrowRight size={13} />
                <button onClick={() => open(c.target)}>
                  {books.find((b) => b.id === c.target)?.title}
                </button>
                {!readOnly ? (
                  <button
                    title="인용 해제"
                    aria-label="인용 해제"
                    onClick={() =>
                      save({
                        citations: entry.citations.filter(
                          (r) => r.target !== c.target,
                        ),
                      })
                    }
                  >
                    <X size={14} />
                  </button>
                ) : null}
              </div>
            ))}
            {citedBy.map((b) => (
              <div className="ade-row paper-link" key={b.id}>
                <ArrowLeft size={13} />
                <small>이 논문을 참조한 자료</small>
                <button onClick={() => open(b.id)}>{b.title}</button>
              </div>
            ))}
            {studies.length ? (
              <select
                value=""
                aria-label="연구 기록 연결"
                disabled={readOnly}
                onChange={(e) =>
                  save({ studies: [...entry.studies, e.target.value] })
                }
              >
                <option disabled value="">
                  실험·증명 연결
                </option>
                {studies
                  .filter((s) => !entry.studies.includes(s.id))
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title + " · " + s.text.slice(0, 120)}
                    </option>
                  ))}
              </select>
            ) : null}
            {entry.studies.map((id) => (
              <div className="ade-row paper-link" key={id}>
                <button
                  disabled={!available.has(id)}
                  onClick={() => revealObject(id, true, true)}
                >
                  {available.get(id)?.title ?? "기록을 찾을 수 없음"}
                </button>
                {!readOnly ? (
                  <button
                    aria-label="연구 기록 해제"
                    onClick={() =>
                      save({ studies: entry.studies.filter((s) => s !== id) })
                    }
                  >
                    <X size={14} />
                  </button>
                ) : null}
              </div>
            ))}
            <details key={entry.id}>
              <summary>서지 정보</summary>
              {(
                [
                  ["title", "논문 제목"],
                  ["author", "저자"],
                  ["doi", "DOI"],
                ] as const
              ).map(([key, label]) => (
                <TextEntry
                  key={key}
                  label={label}
                  placeholder={label}
                  limit={key === "author" ? 320 : key === "doi" ? 180 : 220}
                  value={entry[key]}
                  report={report}
                  disabled={readOnly}
                  save={(value) => change({ [key]: value })}
                />
              ))}
              <small>
                {entry.file.name} · {entry.file.digest.slice(0, 16)}
              </small>
            </details>
          </>
        ) : (
          <>
            <div className="ade-row paper-tools">
              <button
                aria-label="이전 쪽"
                title="이전 쪽"
                disabled={page <= 1}
                onClick={() => go(page - 1)}
              >
                <ChevronLeft size={15} />
              </button>
              <input
                key={entry.id + page}
                aria-label="쪽"
                type="number"
                defaultValue={page}
                min={1}
                max={entry.count}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
                onBlur={(e) => {
                  if (e.currentTarget.validity.valid && e.currentTarget.value)
                    go(e.currentTarget.valueAsNumber);
                  else e.currentTarget.value = String(page);
                }}
              />
              <small>/ {entry.count}</small>
              <button
                aria-label="다음 쪽"
                title="다음 쪽"
                disabled={page >= entry.count}
                onClick={() => go(page + 1)}
              >
                <ChevronRight size={15} />
              </button>
              <button
                aria-label="PDF 축소"
                title="축소"
                disabled={zoom <= 65}
                onClick={() => scale(Math.max(65, zoom - 25))}
              >
                <ZoomOut size={15} />
              </button>
              <button
                aria-label="PDF 확대"
                title="확대"
                disabled={zoom >= 250}
                onClick={() => scale(zoom + 25)}
              >
                <ZoomIn size={15} />
              </button>
              {entry.notes.length ? (
                <select
                  aria-label="주석 목록"
                  value={selected ?? ""}
                  onChange={(e) => {
                    const n = entry.notes.find((n) => n.id === e.target.value);
                    if (n) pick(n);
                  }}
                >
                  <option value="" disabled>
                    주석 {entry.notes.length}
                  </option>
                  {entry.notes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.page}쪽 · {n.note}
                    </option>
                  ))}
                </select>
              ) : null}
              {!readOnly ? (
                <button
                  aria-label="주석 작성"
                  title="주석 작성"
                  aria-pressed={annotating}
                  onClick={() => addNote(!annotating)}
                >
                  <MessageSquarePlus size={15} />
                </button>
              ) : null}
            </div>
            <Page
              key={entry.id}
              props={props}
              entry={entry}
              page={page}
              to={go}
              zoom={zoom}
              adding={annotating}
              change={change}
              pick={pick}
              selected={note}
              cancel={() => addNote(false)}
            />
          </>
        )
      ) : null}
    </>
  );
}
