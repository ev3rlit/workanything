import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  MessageSquare,
  MessageSquarePlus,
  Pencil,
  X,
} from "lucide-react";
import type { CanvasObject, DocumentSession } from "./document";
import EditorMenu from "./EditorMenu";
import { ReviewComments } from "./ReviewObjects";
import { commentThreads } from "./commentThreads";
import "./canvas-comments.css";

export type CommentRequest = { objectId: string; version: number };

export default function CanvasComments({
  session,
  objects,
  selected,
  request,
  host,
  active,
  canView,
  onReveal,
}: {
  session: DocumentSession;
  objects: CanvasObject[];
  selected: string[];
  request: CommentRequest | null;
  host: HTMLElement | null;
  active: boolean;
  canView: boolean;
  onReveal: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [targetId, setTargetId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [draftNames, setDraftNames] = useState<Record<string, string>>({});
  const [unresolvedOnly, setUnresolvedOnly] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const threads = useMemo(
    () => commentThreads(canView ? objects : []),
    [objects, canView],
  );
  const openCount = threads.reduce((sum, row) => sum + row.open, 0);
  const draftRows = Object.entries(drafts).filter(
    ([id, text]) =>
      text.trim() && !threads.some((thread) => thread.object.id === id),
  );
  const target = canView
    ? objects.find((item) => item.id === targetId)
    : undefined;
  const selectedObject =
    selected.length === 1
      ? objects.find((item) => item.id === selected[0])
      : undefined;
  useEffect(() => {
    if (!request) return;
    opener.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setTargetId(request.objectId);
    setOpen(true);
  }, [request]);
  useEffect(() => {
    if (!active) setOpen(false);
  }, [active]);
  const restoreFocus = () =>
    requestAnimationFrame(() => {
      const target = opener.current?.isConnected
        ? opener.current
        : host?.querySelector("button");
      target?.focus({ preventScroll: true });
    });
  if (!host || !active) return null;
  return createPortal(
    <EditorMenu
      label="댓글"
      compact
      width={360}
      panelClassName="canvas-comments-menu"
      icon={
        <>
          <MessageSquare size={17} />
          {openCount > 0 ? (
            <span className="comment-count" aria-hidden="true">
              {openCount > 99 ? "99+" : openCount}
            </span>
          ) : null}
        </>
      }
      open={open}
      onOpenChange={setOpen}
      onTrigger={() => {
        opener.current =
          document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;
        setTargetId(null);
      }}
    >
      {(close) => (
        <div
          className="canvas-comments-content"
          onKeyDown={(event) => {
            if (event.key === "Escape" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              close();
              restoreFocus();
            }
          }}
        >
          <header className="canvas-comments-heading">
            {targetId ? (
              <button
                type="button"
                aria-label="모든 댓글 보기"
                title="모든 댓글 보기"
                onClick={() => setTargetId(null)}
              >
                <ArrowLeft size={17} />
              </button>
            ) : null}
            <h2>
              {target ? (
                <button
                  className="comment-target"
                  type="button"
                  title="작업물로 이동"
                  aria-label={`${target.title}로 이동`}
                  onClick={() => onReveal(target.id)}
                >
                  {target.title}
                </button>
              ) : targetId ? (
                "댓글 대상"
              ) : (
                "댓글"
              )}
            </h2>
            <button
              type="button"
              aria-label="댓글 닫기"
              title="닫기"
              onClick={() => {
                close();
                restoreFocus();
              }}
            >
              <X size={18} />
            </button>
          </header>
          {!canView ? (
            <p role="status">
              문서 접근 권한을 확인하세요. 작성 중인 댓글은 이 세션에 남아
              있습니다.
            </p>
          ) : targetId ? (
            target ? (
              <>
                <ReviewComments
                  key={target.id}
                  object={target}
                  session={session}
                  compact
                  readOnly={!session.editable}
                  composeValue={drafts[target.id] ?? ""}
                  onComposeChange={(value) => {
                    setDrafts((current) => ({
                      ...current,
                      [target.id]: value,
                    }));
                    setDraftNames((current) => ({
                      ...current,
                      [target.id]: target.title,
                    }));
                  }}
                  onAnchor={() => onReveal(target.id)}
                />
                {threads.find((thread) => thread.object.id === target.id)
                  ?.legacy.length ? (
                  <details className="comment-legacy">
                    <summary>기존 기록 · 작성자 미검증</summary>
                    {threads
                      .find((thread) => thread.object.id === target.id)!
                      .legacy.map((item) => (
                        <article key={item.id}>
                          <strong>
                            {String(item.data.authorName ?? "참여자")}
                          </strong>
                          <p>{item.text}</p>
                        </article>
                      ))}
                  </details>
                ) : null}
              </>
            ) : (
              <p role="status">
                이 작업물이 삭제되었거나 더 이상 표시할 수 없습니다.
              </p>
            )
          ) : (
            <>
              {threads.length > 0 ? (
                <label className="comment-filter">
                  <input
                    type="checkbox"
                    checked={unresolvedOnly}
                    onChange={(event) =>
                      setUnresolvedOnly(event.target.checked)
                    }
                  />
                  미해결만
                </label>
              ) : null}
              <div className="comment-thread-list">
                {!unresolvedOnly || !threads.length
                  ? draftRows.map(([id, text]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => {
                          setTargetId(id);
                          if (objects.some((object) => object.id === id))
                            onReveal(id);
                        }}
                      >
                        <Pencil size={16} />
                        <span>
                          <strong>
                            {objects.find((object) => object.id === id)
                              ?.title ??
                              draftNames[id] ??
                              "댓글 대상"}
                          </strong>
                          <span>{text}</span>
                        </span>
                        <small>초안</small>
                      </button>
                    ))
                  : null}
                {threads
                  .filter((thread) => !unresolvedOnly || thread.open > 0)
                  .map((thread) => (
                    <button
                      key={thread.object.id}
                      type="button"
                      onClick={() => {
                        setTargetId(thread.object.id);
                        onReveal(thread.object.id);
                      }}
                    >
                      <MessageSquare size={16} />
                      <span>
                        <strong>{thread.object.title}</strong>
                        <span>
                          {drafts[thread.object.id]?.trim() || thread.preview}
                        </span>
                      </span>
                      <small>
                        {drafts[thread.object.id]?.trim()
                          ? "초안"
                          : thread.count || "기록"}
                      </small>
                    </button>
                  ))}
              </div>
              {!threads.length && !draftRows.length ? (
                <p className="comment-empty">아직 댓글이 없습니다.</p>
              ) : unresolvedOnly && !threads.some((thread) => thread.open) ? (
                <p className="comment-empty">미해결 댓글이 없습니다.</p>
              ) : null}
              {selectedObject ? (
                <button
                  className="comment-compose-selected"
                  type="button"
                  onClick={() => setTargetId(selectedObject.id)}
                >
                  <MessageSquarePlus size={16} />
                  {selectedObject.title}에 댓글
                </button>
              ) : (
                <p className="comment-empty">
                  작업물을 선택하면 댓글을 남길 수 있습니다.
                </p>
              )}
            </>
          )}
          {targetId && (!target || !canView) && drafts[targetId] ? (
            <label className="comment-orphan-draft">
              작성 중인 댓글
              <textarea
                aria-label="보존된 댓글 초안"
                readOnly
                value={drafts[targetId]}
              />
            </label>
          ) : null}
        </div>
      )}
    </EditorMenu>,
    host,
  );
}
