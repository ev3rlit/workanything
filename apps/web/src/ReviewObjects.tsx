import { useEffect, useState, useRef } from "react";
import { api, type Member } from "./api";
import type { CanvasObject, DocumentSession } from "./document";
import { CollaborativeText } from "./content";
import {
  MoreHorizontal,
  Send,
  Check,
  RotateCcw,
  Pencil,
  Trash2,
  FileText,
} from "lucide-react";
import EditorMenu from "./EditorMenu";
import {
  addComment,
  formatTime,
  orderedData,
  patchData,
  reviewData,
  reviewComments,
  vote,
  type Anchor,
  type BoardData,
  type ReviewComment,
} from "./dataObjects";

export type DataProps = { object: CanvasObject; session: DocumentSession };
export function ReviewComments({
  object,
  session,
  anchor = { kind: "object" },
  onAnchor,
  readOnly = false,
  composeDisabled = false,
  compact = false,
  composeValue,
  onComposeChange,
  onPosted,
}: {
  object: CanvasObject;
  session: DocumentSession;
  anchor?: Anchor;
  onAnchor?: (anchor: Anchor) => void;
  readOnly?: boolean;
  composeDisabled?: boolean;
  compact?: boolean;
  composeValue?: string;
  onComposeChange?: (value: string) => void;
  onPosted?: () => void;
}) {
  const editable = session.editable && !readOnly;
  const [localText, setLocalText] = useState(""),
    [editing, setEditing] = useState(""),
    [draft, setDraft] = useState("");
  const text = composeValue ?? localText;
  const setText = onComposeChange ?? setLocalText;
  const [postError, setPostError] = useState("");
  const [sourceId, setSourceId] = useState<string | null>(null);
  const composeInput = useRef<HTMLTextAreaElement>(null);
  const comments = reviewComments(object);
  const legacy = object.data.comments;
  const legacyReview =
    object.data.review !== undefined &&
    (object.data.review as { namespace?: string } | null)?.namespace !==
      "workanything.review.v1";
  const label = (item: ReviewComment) =>
    item.anchor?.kind === "git-line"
      ? `${item.anchor.git?.path} · ${item.anchor.git?.side === "before" ? "이전" : "이후"} ${item.anchor.git?.line}행`
      : item.anchor?.kind === "json-change"
        ? `${item.anchor.patch?.op ?? "변경"} ${item.anchor.patch?.path || "/"}`
        : item.anchor?.kind === "image-point"
          ? `원본 좌표 ${Math.round((item.anchor.x ?? 0) * 1000) / 10}% · ${Math.round((item.anchor.y ?? 0) * 1000) / 10}%`
          : item.anchor?.kind === "pdf"
            ? `페이지 ${item.anchor.page}`
            : item.anchor?.kind === "time"
              ? `${formatTime(item.anchor.start ?? 0)}${item.anchor.end !== undefined ? `–${formatTime(item.anchor.end)}` : ""}`
              : "";
  return (
    <section
      className={`data-comments${compact ? " compact-comments" : ""}`}
      aria-label={compact ? "댓글 스레드" : "검토 의견"}
    >
      {!compact ? <h4>의견 {comments.length}</h4> : null}
      {comments.map((item) => (
        <article key={item.id} aria-label={`${item.authorName}의 댓글`}>
          <header>
            <strong>{item.authorName}</strong>
            <time dateTime={item.createdAt}>
              {new Date(item.createdAt).toLocaleString()}
            </time>
            {compact ? (
              <EditorMenu
                label="댓글 작업"
                compact
                icon={<MoreHorizontal size={16} />}
              >
                {(close) => (
                  <>
                    <button
                      onClick={() => {
                        setSourceId(sourceId === item.id ? null : item.id);
                        close();
                      }}
                    >
                      <FileText size={15} />
                      작성 당시 소스
                    </button>
                    {editable && item.authorId === session.auth.user.id ? (
                      <>
                        <button
                          onClick={() => {
                            patchData(session, object.id, {
                              [`review.comments.${item.id}.status`]:
                                item.status === "resolved"
                                  ? "open"
                                  : "resolved",
                            });
                            close();
                          }}
                        >
                          {item.status === "resolved" ? (
                            <RotateCcw size={15} />
                          ) : (
                            <Check size={15} />
                          )}{" "}
                          {item.status === "resolved"
                            ? "다시 열기"
                            : "해결로 표시"}
                        </button>
                        {item.status === "needs-review" ? (
                          <button
                            onClick={() => {
                              patchData(session, object.id, {
                                [`review.comments.${item.id}.status`]: "open",
                              });
                              close();
                            }}
                          >
                            <RotateCcw size={15} />
                            다시 열기
                          </button>
                        ) : null}
                        {item.status !== "needs-review" ? (
                          <button
                            onClick={() => {
                              patchData(session, object.id, {
                                [`review.comments.${item.id}.status`]:
                                  "needs-review",
                              });
                              close();
                            }}
                          >
                            <RotateCcw size={15} />
                            재검토 필요
                          </button>
                        ) : null}
                        <button
                          onClick={() => {
                            setEditing(item.id);
                            setDraft(item.text);
                            close();
                          }}
                        >
                          <Pencil size={15} />
                          수정
                        </button>
                        <button
                          onClick={() => {
                            patchData(session, object.id, {
                              [`review.comments.${item.id}`]: undefined,
                            });
                            close();
                          }}
                        >
                          <Trash2 size={15} />
                          삭제
                        </button>
                      </>
                    ) : null}
                  </>
                )}
              </EditorMenu>
            ) : null}
          </header>
          {compact && item.status && item.status !== "open" ? (
            <span className="comment-status">
              {item.status === "resolved" ? "해결됨" : "재검토 필요"}
            </span>
          ) : null}
          {label(item) &&
            (onAnchor ? (
              <button
                className="text-button"
                onClick={() => {
                  if (item.anchor.kind === "image-point")
                    window.dispatchEvent(
                      new CustomEvent("workanything-image-focus", {
                        detail: { id: object.id, anchor: item.anchor },
                      }),
                    );
                  else onAnchor?.(item.anchor);
                }}
              >
                {label(item)}
              </button>
            ) : (
              <span className="fine-print">{label(item)}</span>
            ))}
          <details
            hidden={compact && sourceId !== item.id}
            open={compact && sourceId === item.id ? true : undefined}
          >
            <summary>작성 당시 소스</summary>
            <p>
              {item.anchor.sourceTitle} · 버전{" "}
              {item.anchor.sourceRevision ?? "기록 없음"}
            </p>
            <pre>
              {item.anchor.sourceText || item.anchor.sourceRef || "본문 없음"}
            </pre>
            {item.anchor.kind === "json-change" && item.anchor.patch && (
              <>
                <p>
                  비교 대상: {item.anchor.patch.targetTitle} ·{" "}
                  {item.anchor.patch.targetId}
                </p>
                <p>변경 전</p>
                <pre>{item.anchor.patch.before}</pre>
                <p>변경 후</p>
                <pre>{item.anchor.patch.after}</pre>
                <p className="fine-print">
                  작성 시점의 변경과 일부 값을 보존합니다. 현재 비교 결과가
                  같다는 뜻은 아닙니다.
                </p>
              </>
            )}
            {item.anchor.kind === "git-line" && item.anchor.git && (
              <>
                <p>
                  기준 {item.anchor.git.base}
                  <br />
                  대상 {item.anchor.git.head}
                </p>
                <p>
                  {item.anchor.git.path} ·{" "}
                  {item.anchor.git.side === "before" ? "이전" : "이후"}{" "}
                  {item.anchor.git.line}행
                </p>
                <pre>{item.anchor.git.excerpt}</pre>
                <p className="fine-print">
                  고정한 commit의 행입니다. 현재 작업 파일의 같은 위치를 뜻하지
                  않습니다.
                </p>
              </>
            )}
          </details>
          {!compact ? (
            <label>
              의견 상태{" "}
              <select
                aria-label={`의견 상태 ${item.id}`}
                value={item.status ?? "open"}
                disabled={!editable || item.authorId !== session.auth.user.id}
                onChange={(event) =>
                  patchData(session, object.id, {
                    [`review.comments.${item.id}.status`]: event.target.value,
                  })
                }
              >
                <option value="open">열림</option>
                <option value="resolved">해결됨</option>
                <option value="needs-review">재검토 필요</option>
              </select>
            </label>
          ) : null}
          {editing === item.id ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (draft.trim())
                  patchData(session, object.id, {
                    [`review.comments.${item.id}.text`]: draft.trim(),
                  });
                setEditing("");
              }}
            >
              <textarea
                aria-label="의견 수정 내용"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
              />
              <button disabled={!editable || !draft.trim()}>수정 저장</button>
              <button type="button" onClick={() => setEditing("")}>
                취소
              </button>
            </form>
          ) : (
            <p>{item.text}</p>
          )}
          {!compact && editable && item.authorId === session.auth.user.id && (
            <div className="data-actions">
              <button
                onClick={() => {
                  setEditing(item.id);
                  setDraft(item.text);
                }}
              >
                내 의견 수정
              </button>
              <button
                onClick={() =>
                  patchData(session, object.id, {
                    [`review.comments.${item.id}`]: undefined,
                  })
                }
              >
                내 의견 삭제
              </button>
            </div>
          )}
        </article>
      ))}
      {legacy !== undefined && (
        <details>
          <summary>기존 기록 · 작성자 미검증</summary>
          <pre>{JSON.stringify(legacy, null, 2)}</pre>
        </details>
      )}
      {legacyReview && (
        <details>
          <summary>기존 review 데이터 · 읽기 전용</summary>
          <pre>{JSON.stringify(object.data.review, null, 2)}</pre>
        </details>
      )}
      {object.data.review != null &&
        typeof object.data.review === "object" &&
        "imported" in object.data.review && (
          <details>
            <summary>가져온 기록 · 작성자 미검증</summary>
            <pre>
              {JSON.stringify(
                (object.data.review as Record<string, unknown>).imported,
                null,
                2,
              )}
            </pre>
          </details>
        )}
      {!legacyReview && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!text.trim() || !editable || composeDisabled) return;
            try {
              addComment(session, object, text.trim(), anchor);
              setText("");
              setPostError("");
              if (compact)
                requestAnimationFrame(() => {
                  composeInput.current?.focus({ preventScroll: true });
                  composeInput.current?.scrollIntoView({ block: "nearest" });
                });
              onPosted?.();
            } catch (error) {
              setPostError(
                error instanceof Error
                  ? error.message
                  : "댓글을 저장하지 못했습니다. 작성 중인 내용은 유지됩니다.",
              );
            }
          }}
        >
          <textarea
            ref={composeInput}
            aria-label={compact ? "댓글 내용" : "의견 내용"}
            placeholder={compact ? "댓글 남기기…" : "이 오브젝트에 의견 남기기"}
            value={text}
            maxLength={4000}
            disabled={!editable}
            onChange={(e) => setText(e.target.value)}
            data-menu-autofocus={compact || undefined}
            autoFocus={compact}
            onKeyDown={(event) => {
              if (
                !event.nativeEvent.isComposing &&
                event.key === "Enter" &&
                (event.metaKey || event.ctrlKey)
              ) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
          />
          <button
            className="secondary"
            aria-label={compact ? "댓글 게시" : undefined}
            title={compact ? "댓글 게시 (Ctrl/⌘+Enter)" : undefined}
            disabled={!editable || !text.trim() || composeDisabled}
          >
            {compact ? <Send size={17} /> : "의견 남기기"}
          </button>
          {postError ? (
            <p role="alert" className="field-error">
              {postError}
            </p>
          ) : null}
        </form>
      )}
    </section>
  );
}
function useMembers(session: DocumentSession) {
  const [members, setMembers] = useState<Member[]>([]);
  useEffect(() => {
    let active = true;
    void api<{ projectId: string }>(
      `/canvases/${session.canvasId}`,
      session.auth.token,
    )
      .then((canvas) =>
        api<{ members: Member[] }>(
          `/projects/${canvas.projectId}/members`,
          session.auth.token,
        ),
      )
      .then((result) => {
        if (active) setMembers(result.members);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [session]);
  return members;
}
function MemberSelect({
  members,
  value,
  onChange,
  disabled,
  label,
}: {
  members: Member[];
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  label: string;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      disabled={disabled}
    >
      <option value="">담당자 없음</option>
      {members.map((member) => (
        <option
          key={member.id ?? member.userId}
          value={member.userId ?? member.id}
        >
          {member.name}
        </option>
      ))}
    </select>
  );
}
export function DecisionObject({ object, session }: DataProps) {
  const review = reviewData(object),
    members = useMembers(session),
    [option, setOption] = useState(""),
    [related, setRelated] = useState("");
  const options = orderedData(review.options),
    votes = review.votes ?? {},
    own = votes[session.auth.user.id];
  if (
    (object.data.review as { namespace?: string } | null)?.namespace !==
    "workanything.review.v1"
  )
    return (
      <div className="decision-object">
        <p>기존 검토 데이터는 원형을 보존하며 읽기 전용으로 표시합니다.</p>
        <ReviewComments object={object} session={session} />
      </div>
    );
  return (
    <div className="decision-object">
      <details>
        <summary>결정의 이유 · 공동 편집</summary>
        <CollaborativeText
          objectId={object.id}
          session={session}
          readOnly={!session.editable}
        />
      </details>
      <div className="data-actions">
        <label>
          상태{" "}
          <select
            aria-label="검토 상태"
            value={review.status ?? "proposed"}
            disabled={!session.editable}
            onChange={(e) =>
              patchData(session, object.id, {
                "review.status": e.target.value,
                "review.decidedBy": session.auth.user.id,
                "review.decidedAt": new Date().toISOString(),
              })
            }
          >
            <option value="proposed">검토 중</option>
            <option value="accepted">채택</option>
            <option value="superseded">대체됨</option>
          </select>
        </label>
        <MemberSelect
          members={members}
          value={review.assigneeId ?? ""}
          onChange={(value) =>
            patchData(session, object.id, {
              "review.assigneeId": value || undefined,
            })
          }
          disabled={!session.editable}
          label="검토 담당자"
        />
      </div>
      <p className="fine-print">
        검토한 문서 버전: {review.reviewedRevision ?? "기록 없음"}
      </p>
      <button
        disabled={!session.editable || !session.snapshot().revision}
        onClick={() =>
          patchData(session, object.id, {
            "review.reviewedRevision": session.snapshot().revision,
          })
        }
      >
        현재 버전을 검토 기준으로 기록
      </button>
      <div role="group" aria-label="의사결정 투표">
        {options.map((item) => (
          <div className="vote-row" key={item.id}>
            <button
              aria-pressed={own === item.id}
              aria-label={`${item.title} 투표 ${Object.values(votes).filter((value) => value === item.id).length}표`}
              disabled={!session.editable}
              onClick={() =>
                vote(session, object.id, own === item.id ? undefined : item.id)
              }
            >
              {item.title}
              <strong>
                {
                  Object.values(votes).filter((value) => value === item.id)
                    .length
                }
                표
              </strong>
            </button>
            {session.editable && !Object.values(votes).includes(item.id) && (
              <button
                aria-label={`${item.title} 선택지 삭제`}
                onClick={() =>
                  patchData(session, object.id, {
                    [`review.options.${item.id}`]: undefined,
                  })
                }
              >
                ×
              </button>
            )}
          </div>
        ))}
      </div>
      <form
        className="data-actions"
        onSubmit={(e) => {
          e.preventDefault();
          if (!option.trim()) return;
          const id = crypto.randomUUID();
          patchData(session, object.id, {
            [`review.options.${id}`]: {
              id,
              title: option.trim(),
              order: options.length,
            },
          });
          setOption("");
        }}
      >
        <input
          aria-label="새 투표 선택지"
          value={option}
          onChange={(e) => setOption(e.target.value)}
          disabled={!session.editable}
        />
        <button disabled={!session.editable || !option.trim()}>
          선택지 추가
        </button>
      </form>
      <ul>
        {Object.keys(review.relatedIds ?? {}).map((id) => (
          <li key={id}>
            {session.snapshot().objects.find((item) => item.id === id)?.title ??
              `삭제된 참조 ${id}`}{" "}
            <button
              disabled={!session.editable}
              onClick={() =>
                patchData(session, object.id, {
                  [`review.relatedIds.${id}`]: undefined,
                })
              }
            >
              연결 해제
            </button>
          </li>
        ))}
      </ul>
      <div className="data-actions">
        <select
          aria-label="관련 오브젝트"
          value={related}
          onChange={(e) => setRelated(e.target.value)}
        >
          <option value="">관련 오브젝트 선택</option>
          {session
            .snapshot()
            .objects.filter((item) => item.id !== object.id)
            .map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
        </select>
        <button
          disabled={!session.editable || !related}
          onClick={() => {
            patchData(session, object.id, {
              [`review.relatedIds.${related}`]: true,
            });
            setRelated("");
          }}
        >
          연결
        </button>
      </div>
      <ReviewComments object={object} session={session} />
    </div>
  );
}
export function BoardObject({ object, session }: DataProps) {
  const board = (object.data.board ?? { columns: {}, cards: {} }) as BoardData,
    members = useMembers(session),
    [title, setTitle] = useState(""),
    [column, setColumn] = useState(""),
    [newColumn, setNewColumn] = useState(""),
    columns = orderedData(board.columns),
    cards = orderedData(board.cards);
  return (
    <div className="board-object">
      <div className="board-columns">
        {columns.map((col) => (
          <section key={col.id}>
            <h4>
              {col.title}{" "}
              <span>
                {cards.filter((card) => card.columnId === col.id).length}
              </span>
            </h4>
            {cards
              .filter((card) => card.columnId === col.id)
              .map((card) => (
                <article key={card.id}>
                  <input
                    aria-label={`카드 제목 ${card.id}`}
                    value={card.title}
                    disabled={!session.editable}
                    onChange={(e) =>
                      patchData(session, object.id, {
                        [`board.cards.${card.id}.title`]: e.target.value,
                      })
                    }
                  />
                  <select
                    aria-label={`${card.title} 이동`}
                    value={card.columnId}
                    disabled={!session.editable}
                    onChange={(e) =>
                      patchData(session, object.id, {
                        [`board.cards.${card.id}.columnId`]: e.target.value,
                      })
                    }
                  >
                    {columns.map((col) => (
                      <option key={col.id} value={col.id}>
                        {col.title}
                      </option>
                    ))}
                  </select>
                  <MemberSelect
                    members={members}
                    value={card.assigneeId ?? ""}
                    onChange={(value) =>
                      patchData(session, object.id, {
                        [`board.cards.${card.id}.assigneeId`]:
                          value || undefined,
                      })
                    }
                    disabled={!session.editable}
                    label={`${card.title} 담당자`}
                  />
                  <select
                    aria-label={`${card.title} 참조`}
                    value={card.relatedId ?? ""}
                    disabled={!session.editable}
                    onChange={(e) =>
                      patchData(session, object.id, {
                        [`board.cards.${card.id}.relatedId`]:
                          e.target.value || undefined,
                      })
                    }
                  >
                    <option value="">참조 없음</option>
                    {session
                      .snapshot()
                      .objects.filter((item) => item.id !== object.id)
                      .map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.title}
                        </option>
                      ))}
                  </select>
                  <button
                    disabled={!session.editable}
                    onClick={() =>
                      patchData(session, object.id, {
                        [`board.cards.${card.id}`]: undefined,
                      })
                    }
                  >
                    카드 삭제
                  </button>
                </article>
              ))}
          </section>
        ))}
      </div>
      <form
        className="data-actions"
        onSubmit={(e) => {
          e.preventDefault();
          const id = crypto.randomUUID(),
            columnId = column || columns[0]?.id;
          if (!title.trim() || !columnId) return;
          patchData(session, object.id, {
            [`board.cards.${id}`]: {
              id,
              title: title.trim(),
              columnId,
              order: cards.length,
            },
          });
          setTitle("");
        }}
      >
        <input
          aria-label="새 카드 제목"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          disabled={!session.editable}
        />
        <select
          aria-label="새 카드 열"
          value={column || columns[0]?.id || ""}
          onChange={(e) => setColumn(e.target.value)}
        >
          {columns.map((col) => (
            <option key={col.id} value={col.id}>
              {col.title}
            </option>
          ))}
        </select>
        <button
          disabled={!session.editable || !title.trim() || !columns.length}
        >
          카드 추가
        </button>
      </form>
      <form
        className="data-actions"
        onSubmit={(e) => {
          e.preventDefault();
          if (!newColumn.trim()) return;
          const id = crypto.randomUUID();
          patchData(session, object.id, {
            [`board.columns.${id}`]: {
              id,
              title: newColumn.trim(),
              order: columns.length,
            },
          });
          setNewColumn("");
        }}
      >
        <input
          aria-label="새 보드 열 이름"
          value={newColumn}
          onChange={(e) => setNewColumn(e.target.value)}
          disabled={!session.editable}
        />
        <button disabled={!session.editable || !newColumn.trim()}>
          열 추가
        </button>
      </form>
    </div>
  );
}
