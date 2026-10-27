import * as Y from "yjs";
import { api } from "./api";
import {
  insertObject,
  type CanvasObject,
  type DocumentSession,
} from "./document";
import { hasDesktopPersonalStore } from "./personalStore";
import {
  createUiScopedChange,
  assessUiScopedChange,
  type UiApplyOperation,
} from "./uiScopedChanges";
import { readScreen, screenData } from "./progressiveUi";
import { sameUiContext } from "./uiDraftApplication";
import { uiDataDiff } from "./uiDataDiff";
import {
  parseDesignFoundation,
  planDesignFoundationApplication,
  type DesignFoundationPlan,
} from "./designFoundation";
import { requireSupportedDesignFoundation } from "./designFoundationMetadata";
import { createFoundationBoard } from "./designFoundationBoard";
import { createDesignSystem, isDesignSource } from "./designSystem";
import {
  requireSupportedUiDesignContext,
  validateUiDesignContext,
  validateObjectUiDesignContext,
  type UiDesignContextV1,
} from "./uiDesignContext";

export type FoundationReview = {
  sourceId: string;
  sourceHash: string;
  sourceText: string;
  entries: {
    object: CanvasObject;
    plan: DesignFoundationPlan;
    operation: UiApplyOperation;
  }[];
};
function editable(session: DocumentSession) {
  if (!session.editable || session.snapshot().connection === "denied")
    throw Error("현재 문서의 편집 권한을 확인하세요.");
  const state = session.snapshot();
  if (!session.personal && (state.connection !== "online" || state.pending))
    throw Error(
      "팀 문서의 동기화가 끝난 뒤 적용하세요. 검토 내용은 유지합니다.",
    );
  return state;
}
async function submit(
  session: DocumentSession,
  revision: string,
  operations: unknown[],
  local: () => void,
) {
  editable(session);
  if (session.personal && !hasDesktopPersonalStore()) {
    session.undoManager.stopCapturing();
    session.transact(local);
    session.undoManager.stopCapturing();
    await session.flushLocal();
  } else {
    await api(
      `/canvases/${session.canvasId}/commands`,
      session.auth.token,
      "POST",
      {
        protocolVersion: 1,
        schemaVersion: 1,
        idempotencyKey: crypto.randomUUID(),
        expectedRevision: revision,
        operations,
      },
      session.auth.serverUrl,
    );
    if (session.personal) await session.refreshPersonal();
  }
}
function sourceAt(session: DocumentSession, id: string) {
  const source = session.snapshot().objects.find((value) => value.id === id);
  if (!source || !isDesignSource(source))
    throw Error(
      "연결된 DESIGN.md 문서가 없거나 종류가 바뀌었습니다. 원본과 기준표는 보존했습니다.",
    );
  return source;
}
function adoptedContext(
  object: CanvasObject,
  source: CanvasObject,
  hash: string,
  revision: string,
): UiDesignContextV1 {
  const before = requireSupportedUiDesignContext(object.data.designContext);
  const next: UiDesignContextV1 = {
    format: "workanything.ui-design-context.v1",
    rules: {
      ...before?.rules,
      [source.id]: {
        sourceRevision: revision || null,
        sha256: hash,
        text: source.text,
      },
    },
  };
  const errors = validateUiDesignContext(next);
  if (errors.length) throw Error(errors.join("\n"));
  return next;
}
export async function createDesignFoundation(
  session: DocumentSession,
  position?: { x: number; y: number },
) {
  await session.flushLocal();
  const state = editable(session),
    id = crypto.randomUUID();
  const source: CanvasObject = {
    ...createDesignSystem(),
    id,
    x: position?.x ?? 80,
    y: position?.y ?? 80,
    z: Math.max(0, ...state.objects.map((value) => value.z)) + 1,
  };
  await submit(
    session,
    state.revision,
    [{ type: "create", object: source }],
    () => {
      insertObject(session.doc, source);
    },
  );
  return { source };
}
export async function saveFoundationSource(
  session: DocumentSession,
  sourceId: string,
  before: string,
  next: string,
) {
  parseDesignFoundation(next);
  await session.flushLocal();
  const state = editable(session),
    source = sourceAt(session, sourceId);
  if (source.data.locked)
    throw Error("잠긴 디자인 원문은 수정할 수 없습니다. 입력은 유지합니다.");
  if (source.text !== before)
    throw Error(
      "DESIGN.md가 다른 곳에서 변경되었습니다. 입력은 보존했으니 최신 원문을 다시 확인하세요.",
    );
  if (before === next) return;
  let start = 0,
    suffix = 0;
  while (
    start < before.length &&
    start < next.length &&
    before[start] === next[start]
  )
    start++;
  if (start > 0 && /[\uD800-\uDBFF]/.test(before[start - 1])) start--;
  while (
    suffix < before.length - start &&
    suffix < next.length - start &&
    before[before.length - 1 - suffix] === next[next.length - 1 - suffix]
  )
    suffix++;
  if (suffix && /[\uDC00-\uDFFF]/.test(before[before.length - suffix]))
    suffix--;
  const removed = before.length - start - suffix,
    added = next.slice(start, next.length - suffix);
  const operations = [
    ...(removed
      ? [{ type: "textDelete", id: sourceId, index: start, length: removed }]
      : []),
    ...(added
      ? [{ type: "textInsert", id: sourceId, index: start, text: added }]
      : []),
  ];
  const text = session.objects.get(sourceId)?.get("text");
  if (!(text instanceof Y.Text))
    throw Error("문서 본문을 읽지 못했습니다. 원문을 다시 열어 주세요.");
  await submit(session, state.revision, operations, () => {
    if (text.toString() !== before)
      throw Error("문서가 변경되어 입력을 덮어쓰지 않았습니다.");
    if (removed) text.delete(start, removed);
    if (added) text.insert(start, added);
  });
}
export async function refreshFoundationBoard(
  session: DocumentSession,
  sourceId: string,
  boardId?: string,
) {
  await session.flushLocal();
  const state = editable(session),
    source = sourceAt(session, sourceId),
    parsed = parseDesignFoundation(source.text);
  const old = boardId
    ? state.objects.find((value) => value.id === boardId)
    : undefined;
  if (
    boardId &&
    (!old ||
      requireSupportedDesignFoundation(old.data.designFoundation)?.role !==
        "board")
  )
    throw Error("기준표가 변경되었거나 삭제되었습니다.");
  const board = createFoundationBoard(source, parsed, old);
  if (!old) {
    board.x = source.x + source.width + 48;
    board.y = source.y;
    board.z = Math.max(0, ...state.objects.map((value) => value.z)) + 1;
    await submit(
      session,
      state.revision,
      [{ type: "create", object: board }],
      () => insertObject(session.doc, board),
    );
  } else {
    const base = readScreen(old),
      next = readScreen(board);
    if (!base || !next) throw Error("기준표 화면의 원문을 확인하세요.");
    const proposal = createUiScopedChange(base, next, {
      requestId: crypto.randomUUID(),
      objectId: old.id,
      scope: "accumulated",
      elementIds: [],
    });
    if (proposal.violations.length) throw Error(proposal.violations.join("\n"));
    const operation: UiApplyOperation = {
      type: "uiApply",
      id: old.id,
      change: proposal.change,
      foundation: {
        before:
          requireSupportedDesignFoundation(old.data.designFoundation) ?? null,
        after: requireSupportedDesignFoundation(board.data.designFoundation)!,
      },
      sourceGuard: { id: source.id, sha256: parsed.hash },
      designContext: {
        before: requireSupportedUiDesignContext(old.data.designContext) ?? null,
        after: requireSupportedUiDesignContext(board.data.designContext)!,
      },
    };
    await submit(session, state.revision, [operation], () =>
      session.update(old.id, {
        data: {
          ...uiDataDiff(screenData(base), screenData(next)),
          designFoundation: board.data.designFoundation,
          designContext: board.data.designContext,
        },
      }),
    );
  }
  return board;
}
export function reviewFoundation(
  session: DocumentSession,
  sourceId: string,
  targetIds: readonly string[],
  replaceOverrides: boolean,
): FoundationReview {
  const state = editable(session),
    source = sourceAt(session, sourceId),
    parsed = parseDesignFoundation(source.text);
  if (!targetIds.length) throw Error("적용할 목업을 선택하세요.");
  const entries = [...new Set(targetIds)].map((id) => {
    const object = state.objects.find((value) => value.id === id),
      screen = object && readScreen(object);
    if (!object || !screen)
      throw Error("선택한 목업이 삭제되었거나 화면을 읽을 수 없습니다.");
    const previous = requireSupportedDesignFoundation(
      object.data.designFoundation,
    );
    if (previous?.role === "board")
      throw Error("기준표는 목업 적용 대상에 포함하지 않습니다.");
    if (previous && previous.sourceId !== sourceId && !replaceOverrides)
      throw Error(
        `${object.title}: 다른 기준 문서에 연결되어 있습니다. 명시적으로 기존 값을 바꿀 때만 전환할 수 있습니다.`,
      );
    const plan = planDesignFoundationApplication(screen, parsed, {
      sourceId,
      previous,
      replaceOverrides,
    });
    const proposal = createUiScopedChange(screen, plan.screen, {
      requestId: crypto.randomUUID(),
      objectId: id,
      scope: "accumulated",
      elementIds: [],
    });
    if (proposal.violations.length) throw Error(proposal.violations.join("\n"));
    const operation: UiApplyOperation = {
      type: "uiApply",
      id,
      change: proposal.change,
      sourceGuard: { id: sourceId, sha256: parsed.hash },
      foundation: { before: previous ?? null, after: plan.metadata },
      designContext: {
        before:
          requireSupportedUiDesignContext(object.data.designContext) ?? null,
        after: adoptedContext(object, source, parsed.hash, state.revision),
      },
    };
    const invalid = validateObjectUiDesignContext({
      ...object,
      data: {
        ...object.data,
        ...screenData(plan.screen),
        designFoundation: plan.metadata,
        designContext: operation.designContext!.after,
      },
    });
    if (invalid.length) throw Error(`${object.title}: ${invalid.join("\n")}`);
    return { object: structuredClone(object), plan, operation };
  });
  return {
    sourceId,
    sourceHash: parsed.hash,
    sourceText: source.text,
    entries,
  };
}
export async function applyFoundationReview(
  session: DocumentSession,
  review: FoundationReview,
) {
  await session.flushLocal();
  const state = editable(session),
    source = sourceAt(session, review.sourceId);
  if (source.text !== review.sourceText)
    throw Error(
      "DESIGN.md가 검토 후 변경되었습니다. 적용 대상을 다시 검토하세요.",
    );
  const updates = review.entries.map((entry) => {
    const current = state.objects.find((value) => value.id === entry.object.id),
      screen = current && readScreen(current);
    if (!current || !screen) throw Error("검토한 목업이 삭제되었습니다.");
    if (
      !sameUiContext(
        current.data.designFoundation ?? null,
        entry.operation.foundation?.before,
      )
    )
      throw Error(
        `${current.title}: 연결된 토큰 버전이 변경되었습니다. 다시 검토하세요.`,
      );
    if (
      !sameUiContext(
        current.data.designContext ?? null,
        entry.operation.designContext?.before,
      )
    )
      throw Error(
        `${current.title}: 디자인 규칙 채택이 변경되었습니다. 다시 검토하세요.`,
      );
    const result = assessUiScopedChange(screen, entry.operation.change);
    if (!result.screen || result.conflicts.length)
      throw Error(
        `${current.title}: ${result.conflicts.map((value) => `${value.path} ${value.reason}`).join("\n")}`,
      );
    const data = {
      ...current.data,
      ...screenData(result.screen),
      designFoundation: entry.plan.metadata,
      designContext: entry.operation.designContext!.after,
    };
    const invalid = validateObjectUiDesignContext({ ...current, data });
    if (invalid.length) throw Error(`${current.title}: ${invalid.join("\n")}`);
    return {
      current,
      before: screen,
      after: result.screen,
      metadata: entry.plan.metadata,
      context: entry.operation.designContext!.after,
    };
  });
  await submit(
    session,
    state.revision,
    review.entries.map((entry) => entry.operation),
    () => {
      for (const value of updates)
        session.update(value.current.id, {
          data: {
            ...uiDataDiff(screenData(value.before), screenData(value.after)),
            designFoundation: value.metadata,
            designContext: value.context,
          },
        });
    },
  );
}
