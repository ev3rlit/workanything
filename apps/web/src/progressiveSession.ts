import type { DocumentSession } from "./document";
import { authScope } from "./api";
import {
  setPersonalTransfer,
  getPersonalTransfer,
  deletePersonalTransfer,
} from "./personalStore";
import { UI_LIMITS, validateScreen, type UiScreen } from "./progressiveUi";
import type { UiStreamEvent } from "./progressiveStream";
import { sameUiContext } from "./uiDraftApplication";
import {
  uiGenerationScreenHash,
  validateUiGenerationRequestSnapshot,
  type UiGenerationBrief,
  type UiGenerationReferenceSelection,
  type UiGenerationRequestSnapshot,
  type UiGenerationScope,
} from "./uiGenerationContext";

export type UiGenerationInput = {
  scope: UiGenerationScope;
  brief: Omit<UiGenerationBrief, "assumptions"> & { assumptions?: string[] };
  ruleObjectIds?: string[];
  references: UiGenerationReferenceSelection[];
  requestedCount?: number;
  targetElementIds?: string[];
};
export function createUiGenerationInput(): UiGenerationInput {
  return {
    scope: "screen",
    brief: {
      prompt: "프로젝트 이름 입력과 만들기 버튼이 있는 새 프로젝트 화면",
    },
    references: [],
    requestedCount: 1,
  };
}
export type UiRecoveredRequestV1 = {
  format: "workanything.ui-recovered-request.v1";
  requestId: string;
  recoveredAt: string;
  target: { canvasId: string; objectId: string; screenId: string };
  base: { revision: string | null; screen: UiScreen; screenSha256: string };
};
export type UiDraftAdoption = {
  objectId: string;
  submittedRevision: string | null;
  adoptedAt: string;
};
export type UiDraftRawOutput = {
  text: string;
  fileName?: string;
  truncated?: boolean;
};
export type UiDraftTarget = {
  canvasId: string;
  objectId: string;
  screenId: string;
};
export type UiAlternativeV1 = {
  format: "workanything.ui-alternative.v1";
  alternativeId: string;
  request: UiGenerationRequestSnapshot | UiRecoveredRequestV1;
  name: string;
  runId: string;
  source: UiDraft["source"];
  capability: UiDraft["capability"];
  status: UiDraft["status"];
  screen: UiScreen;
  errors: string[];
  events: UiStreamEvent[];
  adopted?: UiDraftAdoption;
  rawOutput?: UiDraftRawOutput;
  manualInteractions?: true;
  requestPrompt?: string;
  variantIndex?: number;
};
export type UiDraftRecoveryIssue = {
  source:
    | "active"
    | "archive-index"
    | "archive"
    | "request"
    | "input"
    | "directory"
    | "comparison"
    | "reviewed-index"
    | "reviewed-request";
  alternativeId?: string;
  requestId?: string;
  message: string;
};
export type UiReviewedRequest = {
  request: UiGenerationRequestSnapshot;
  prompts: string[];
  reviewedAt: string;
};

export type UiDraft = {
  runId: string;
  baseRevision: string;
  baseScreen: string;
  screen: UiScreen;
  status: "streaming" | "ready" | "canceled" | "error";
  source: "fixture" | "model" | "file";
  capability: "patch-stream" | "final-only";
  errors: string[];
  events: UiStreamEvent[];
  request?: UiGenerationRequestSnapshot;
  rawOutput?: UiDraftRawOutput;
  manualInteractions?: true;
  requestPrompt?: string;
  variantIndex?: number;
};
export type UiLocalState = {
  mode: "canvas" | "edit" | "connect";
  toolRequest?: { tool: UiTool; id: string };
  selected?: string;
  draft?: UiDraft;
  previewDraft?: boolean;
  storageError?: string;
  inputStorageError?: string;
  generationInput?: UiGenerationInput;
  recoveryIssues?: UiDraftRecoveryIssue[];
  comparisonId?: string;
};
export type UiTool =
  | "edit"
  | "style"
  | "generate"
  | "connect"
  | "play"
  | "foundation-source"
  | "foundation-tokens"
  | "foundation-compare"
  | "foundation-apply";
/** UI-only intent: opening a tool never starts a model or changes a document. */
export function requestUiTool(
  session: DocumentSession,
  objectId: string,
  tool: UiTool,
) {
  const key = uiLocalKey(session, objectId);
  updateUiLocal(key, {
    ...(tool === "edit" || tool === "connect"
      ? { mode: tool }
      : tool === "style" && uiLocalSnapshot(key).selected
        ? { mode: "edit" as const }
        : {}),
    toolRequest: { tool, id: crypto.randomUUID() },
  });
}
const empty: UiLocalState = { mode: "canvas" };
const entries = new Map<string, UiLocalState>();
const listeners = new Map<string, Set<() => void>>();
const writes = new Map<string, Promise<void>>();
const versions = new Map<string, number>();
const retiredRuns = new Map<string, Set<string>>();
const cleared = new Set<string>();
const archivedRuns = new Map<
  string,
  { runId: string; fingerprint: string; alternativeId: string }
>();
const formWrites = new Map<string, Promise<void>>();
const formVersions = new Map<string, number>();
const comparisonWrites = new Map<string, Promise<void>>();
const comparisonVersions = new Map<string, number>();
const directoryWrites = new Map<string, Promise<void>>();
const reviewedWrites = new Map<string, Promise<unknown>>();
const REVIEWED_LIMIT = 100;
type ReviewedRequestIndex = {
  format: "workanything.ui-reviewed-request-index.v1";
  scopeKey: string;
  order: string[];
};
const reviewedIndexKey = (key: string) => `${key}.reviewed-requests.v1`;
const reviewedKey = (key: string, id: string) =>
  `${key}.reviewed-request.v1.${encodeURIComponent(id)}`;
type UiDraftTargetAssociation = {
  directoryKey: string;
  scope: string;
  canvasId: string;
  objectId: string;
  screenId: string;
  title: string;
};
const targetAssociations = new Map<string, UiDraftTargetAssociation>();
type UiDraftDirectory = {
  format: "workanything.ui-draft-target-directory.v1";
  scope: string;
  canvasId: string;
  entries: Record<
    string,
    { objectId: string; screenId: string; title: string }
  >;
};
const ARCHIVE_LIMIT = 1000;
type AlternativeIndex = {
  format: "workanything.ui-alternative-index.v1";
  scopeKey: string;
  order: string[];
};
type AlternativeRecord = {
  format: "workanything.ui-private-alternative.v1";
  scopeKey: string;
  alternative: UiAlternativeV1;
  /** Exact pre-migration record, including fields a newer reader may not know. */
  legacyRaw?: unknown;
};
const indexKey = (key: string) => `${key}.alternatives.v1`;
const alternativeKey = (key: string, id: string) =>
  `${key}.alternative.v1.${encodeURIComponent(id)}`;
const requestKey = (key: string, id: string) =>
  `${key}.request.v1.${encodeURIComponent(id)}`;
const inputKey = (key: string) => `${key}.generation-input.v1`;
const comparisonKey = (key: string) => `${key}.comparison-selection.v1`;
/** JSON map order is not provenance: Rust owner and IndexedDB serialize it differently. */
const fingerprint = (value: unknown) =>
  JSON.stringify(value, (_key, current: unknown) =>
    record(current)
      ? Object.fromEntries(
          Object.entries(current).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        )
      : current,
  );
/** Only the known serialized baseline is parsed; raw output/rule text remain exact strings. */
const draftFingerprint = (value: UiDraft | undefined) =>
  fingerprint(
    value ? { ...value, baseScreen: JSON.parse(value.baseScreen) } : value,
  );
export const uiLocalKey = (session: DocumentSession, objectId: string) =>
  `pui.${authScope(session.auth)}.${objectId}.${session.canvasId}`;
export const uiLocalSnapshot = (key: string) => entries.get(key) ?? empty;
export function uiLocalSubscribe(key: string, callback: () => void) {
  const group = listeners.get(key) ?? new Set();
  group.add(callback);
  listeners.set(key, group);
  return () => {
    group.delete(callback);
    if (!group.size) listeners.delete(key);
  };
}
export function updateUiLocal(key: string, patch: Partial<UiLocalState>) {
  entries.set(key, { ...uiLocalSnapshot(key), ...patch });
  for (const callback of listeners.get(key) ?? []) callback();
}
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const finite = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value);
const validId = (value: unknown): value is string =>
  typeof value === "string" &&
  !!value &&
  new TextEncoder().encode(value).length <= 128 &&
  !/[\u0000-\u001f\u007f]/.test(value) &&
  !["__proto__", "constructor", "prototype"].includes(value);
const validTime = (value: unknown): value is string =>
  typeof value === "string" && Number.isFinite(Date.parse(value));
const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
function issue(key: string, value: UiDraftRecoveryIssue) {
  const previous = uiLocalSnapshot(key).recoveryIssues ?? [];
  updateUiLocal(key, {
    recoveryIssues: [
      ...previous.filter(
        (item) =>
          item.source !== value.source ||
          item.alternativeId !== value.alternativeId ||
          item.requestId !== value.requestId,
      ),
      value,
    ],
  });
}
function clearIssue(
  key: string,
  source: UiDraftRecoveryIssue["source"],
  id?: string,
) {
  const remaining = (uiLocalSnapshot(key).recoveryIssues ?? []).filter(
    (item) =>
      item.source !== source ||
      (source === "reviewed-request" ? item.requestId : item.alternativeId) !==
        id,
  );
  updateUiLocal(key, {
    recoveryIssues: remaining.length ? remaining : undefined,
  });
}
function checkedScope(
  key: string,
  target: { canvasId: string; objectId: string },
) {
  if (
    !key.startsWith("pui.") ||
    !key.endsWith(`.${target.objectId}.${target.canvasId}`)
  )
    throw Error(
      "초안의 계정·서버·캔버스·오브젝트 저장 범위가 다릅니다. 원문을 보존했습니다.",
    );
}
function recoveredTarget(
  key: string,
  screenId: string,
  target?: UiDraftTarget,
) {
  if (
    !target ||
    !validId(target.canvasId) ||
    !validId(target.objectId) ||
    !validId(target.screenId) ||
    target.screenId !== screenId
  )
    throw Error(
      "기존 초안의 정확한 캔버스·오브젝트 대상을 확인하세요. 저장 key에서 대상을 추정하지 않고 원문을 보존했습니다.",
    );
  checkedScope(key, target);
  return structuredClone(target);
}
function checkedIndex(key: string, value: unknown): AlternativeIndex {
  if (value === null)
    return {
      format: "workanything.ui-alternative-index.v1",
      scopeKey: key,
      order: [],
    };
  if (
    !record(value) ||
    value.format !== "workanything.ui-alternative-index.v1" ||
    value.scopeKey !== key ||
    Object.keys(value).some(
      (name) => !["format", "scopeKey", "order"].includes(name),
    ) ||
    !Array.isArray(value.order) ||
    value.order.length > ARCHIVE_LIMIT ||
    value.order.some((id) => !validId(id)) ||
    new Set(value.order).size !== value.order.length
  )
    throw Error(
      "개인 대안 목록의 버전 또는 저장 범위가 다릅니다. 목록 원문을 보존했습니다.",
    );
  return value as AlternativeIndex;
}
function checkedAdoption(value: unknown): UiDraftAdoption {
  if (
    !record(value) ||
    Object.keys(value).some(
      (name) => !["objectId", "submittedRevision", "adoptedAt"].includes(name),
    ) ||
    !validId(value.objectId) ||
    !(
      value.submittedRevision === null ||
      (typeof value.submittedRevision === "string" &&
        value.submittedRevision.length <= 1024)
    ) ||
    !validTime(value.adoptedAt)
  )
    throw Error("대안 채택 기록의 대상·revision·시각을 확인하세요.");
  return {
    objectId: value.objectId,
    submittedRevision: value.submittedRevision,
    adoptedAt: value.adoptedAt,
  } as UiDraftAdoption;
}
function checkedInput(value: unknown): UiGenerationInput {
  const allowed = new Set([
      "scope",
      "brief",
      "ruleObjectIds",
      "references",
      "requestedCount",
      "targetElementIds",
    ]),
    briefFields = new Set([
      "prompt",
      "audience",
      "task",
      "platform",
      "mood",
      "screensAndStates",
      "assumptions",
    ]);
  if (
    !record(value) ||
    Object.keys(value).some((key) => !allowed.has(key)) ||
    !["new-screen", "screen", "text", "layout", "style", "elements"].includes(
      String(value.scope),
    ) ||
    !record(value.brief) ||
    typeof value.brief.prompt !== "string" ||
    Object.keys(value.brief).some((key) => !briefFields.has(key)) ||
    !Array.isArray(value.references)
  )
    throw Error(
      "개인 생성 입력의 형식 또는 버전을 확인하세요. 원문은 보존했습니다.",
    );
  for (const [name, item] of Object.entries(value.brief))
    if (
      name === "assumptions"
        ? !Array.isArray(item) ||
          item.some((entry) => typeof entry !== "string")
        : typeof item !== "string"
    )
      throw Error("개인 생성 입력의 문구 형식을 확인하세요.");
  if (
    value.requestedCount !== undefined &&
    (!Number.isSafeInteger(value.requestedCount) ||
      Number(value.requestedCount) < 1 ||
      Number(value.requestedCount) > 3)
  )
    throw Error(
      "대안 요청 수는 1~3개의 정수로 선택하세요. 기존 입력은 유지했습니다.",
    );
  if (
    value.targetElementIds !== undefined &&
    (!Array.isArray(value.targetElementIds) ||
      value.targetElementIds.some((id) => !validId(id)) ||
      new Set(value.targetElementIds).size !== value.targetElementIds.length)
  )
    throw Error(
      "수정 대상 요소 ID 목록을 확인하세요. 선택을 자동으로 바꾸지 않았습니다.",
    );
  if (
    value.ruleObjectIds !== undefined &&
    (!Array.isArray(value.ruleObjectIds) ||
      value.ruleObjectIds.some((id) => !validId(id)) ||
      new Set(value.ruleObjectIds).size !== value.ruleObjectIds.length)
  )
    throw Error("선택한 규칙 문서 ID를 확인하세요.");
  const selected = new Set<string>();
  for (const ref of value.references) {
    if (
      !record(ref) ||
      !validId(ref.id) ||
      selected.has(ref.id) ||
      (ref.included !== undefined && typeof ref.included !== "boolean") ||
      (ref.kind === "markdown"
        ? !validId(ref.objectId) ||
          Object.keys(ref).some(
            (key) => !["id", "kind", "objectId", "included"].includes(key),
          )
        : ref.kind === "image"
          ? !validId(ref.imageId) ||
            Object.keys(ref).some(
              (key) => !["id", "kind", "imageId", "included"].includes(key),
            )
          : true)
    )
      throw Error("선택한 참조 자료의 ID·종류·포함 범위를 확인하세요.");
    selected.add(ref.id);
  }
  return structuredClone(value) as UiGenerationInput;
}
function checkedInputRecord(key: string, raw: unknown): UiGenerationInput {
  if (
    !record(raw) ||
    raw.format !== "workanything.ui-generation-input.v1" ||
    raw.scopeKey !== key ||
    Object.keys(raw).some(
      (name) => !["format", "scopeKey", "input"].includes(name),
    )
  )
    throw Error(
      "개인 생성 입력의 저장 범위 또는 버전이 다릅니다. 원문을 보존했습니다.",
    );
  return checkedInput(raw.input);
}
function directoryIdentity(session: DocumentSession) {
  const scope = authScope(session.auth);
  if (!validId(session.canvasId))
    throw Error("개인 초안 목록의 캔버스 ID를 확인하세요.");
  return {
    scope,
    canvasId: session.canvasId,
    directoryKey: `pui-targets.v1.${scope}.${session.canvasId}`,
  };
}
function checkedDirectory(
  identity: ReturnType<typeof directoryIdentity>,
  raw: unknown,
): UiDraftDirectory {
  if (raw === null)
    return {
      format: "workanything.ui-draft-target-directory.v1",
      scope: identity.scope,
      canvasId: identity.canvasId,
      entries: {},
    };
  if (
    !record(raw) ||
    raw.format !== "workanything.ui-draft-target-directory.v1" ||
    raw.scope !== identity.scope ||
    raw.canvasId !== identity.canvasId ||
    !record(raw.entries)
  )
    throw Error(
      "캔버스 개인 초안 목록의 버전·계정·서버·캔버스가 다릅니다. 원문 목록은 유지했습니다.",
    );
  for (const [id, item] of Object.entries(raw.entries))
    if (
      !validId(id) ||
      !record(item) ||
      item.objectId !== id ||
      !validId(item.screenId) ||
      typeof item.title !== "string"
    )
      throw Error(
        "캔버스 개인 초안 목록에 유효하지 않은 대상 ID가 있습니다. 원문 목록은 유지했습니다.",
      );
  return structuredClone(raw) as UiDraftDirectory;
}
function persistTarget(
  key: string,
  association: UiDraftTargetAssociation,
): Promise<void> {
  const next = (
    directoryWrites.get(association.directoryKey) ?? Promise.resolve()
  )
    .catch(() => {})
    .then(async () => {
      const directory = checkedDirectory(
        association,
        await getPersonalTransfer<unknown>(association.directoryKey),
      );
      directory.entries = {
        ...directory.entries,
        [association.objectId]: {
          objectId: association.objectId,
          screenId: association.screenId,
          title: association.title,
        },
      };
      await setPersonalTransfer(association.directoryKey, directory);
      clearIssue(key, "directory");
    });
  directoryWrites.set(association.directoryKey, next);
  void next
    .catch((error) =>
      issue(key, { source: "directory", message: message(error) }),
    )
    .finally(() => {
      if (directoryWrites.get(association.directoryKey) === next)
        directoryWrites.delete(association.directoryKey);
    });
  return next;
}
/** Preserve explicit target identity before its object may disappear. No opaque key parsing. */
export async function registerUiDraftTarget(
  session: DocumentSession,
  object: { id: string; title: string },
  screenId: string,
): Promise<void> {
  if (
    !validId(object.id) ||
    !validId(screenId) ||
    typeof object.title !== "string"
  )
    return Promise.reject(Error("개인 초안 대상의 ID·이름을 확인하세요."));
  const key = uiLocalKey(session, object.id),
    association = {
      ...directoryIdentity(session),
      objectId: object.id,
      screenId,
      title: object.title,
    };
  targetAssociations.set(key, association);
  return persistTarget(key, association);
}
function checkedReviewedIndex(key: string, raw: unknown): ReviewedRequestIndex {
  if (raw === null)
    return {
      format: "workanything.ui-reviewed-request-index.v1",
      scopeKey: key,
      order: [],
    };
  if (
    !record(raw) ||
    raw.format !== "workanything.ui-reviewed-request-index.v1" ||
    raw.scopeKey !== key ||
    Object.keys(raw).some(
      (name) => !["format", "scopeKey", "order"].includes(name),
    ) ||
    !Array.isArray(raw.order) ||
    raw.order.length > REVIEWED_LIMIT ||
    raw.order.some((id) => !validId(id)) ||
    new Set(raw.order).size !== raw.order.length
  )
    throw Error(
      "검토한 외부 요청 목록의 버전·저장 범위를 확인하세요. 목록 원문은 유지했습니다.",
    );
  return structuredClone(raw) as ReviewedRequestIndex;
}
function checkedReviewedRequest(
  key: string,
  value: unknown,
): UiReviewedRequest {
  if (
    !record(value) ||
    Object.keys(value).some(
      (name) => !["request", "prompts", "reviewedAt"].includes(name),
    ) ||
    !validTime(value.reviewedAt)
  )
    throw Error(
      "검토한 외부 요청의 필드·시각을 확인하세요. 원문은 유지했습니다.",
    );
  const request = validateUiGenerationRequestSnapshot(value.request);
  checkedScope(key, request.target);
  if (
    request.connection.source !== "file" ||
    request.connection.capability !== "final-only"
  )
    throw Error(
      "외부 완성본을 기다리는 파일·final-only 요청만 별도로 보존할 수 있습니다.",
    );
  const encoder = new TextEncoder(),
    decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  if (
    !Array.isArray(value.prompts) ||
    value.prompts.length < 1 ||
    value.prompts.length > 3 ||
    value.prompts.length !== request.resultCount ||
    value.prompts.some(
      (prompt) =>
        typeof prompt !== "string" ||
        !prompt ||
        encoder.encode(prompt).length > 20_000 ||
        decoder.decode(encoder.encode(prompt)) !== prompt,
    )
  )
    throw Error(
      "검토한 전송 원문은 요청한 시안 수와 같은 1~3개이며 각각 UTF-8 20000바이트 이내여야 합니다.",
    );
  return {
    request,
    prompts: [...value.prompts] as string[],
    reviewedAt: value.reviewedAt,
  };
}
function checkedReviewedRecord(
  key: string,
  id: string,
  raw: unknown,
): UiReviewedRequest {
  if (
    !record(raw) ||
    raw.format !== "workanything.ui-private-reviewed-request.v1" ||
    raw.scopeKey !== key ||
    Object.keys(raw).some(
      (name) => !["format", "scopeKey", "review"].includes(name),
    )
  )
    throw Error(
      "검토한 외부 요청의 버전·저장 범위가 다릅니다. 원문은 유지했습니다.",
    );
  const review = checkedReviewedRequest(key, raw.review);
  if (review.request.requestId !== id)
    throw Error(
      "검토한 외부 요청의 ID와 보관 위치가 다릅니다. 원문은 유지했습니다.",
    );
  return review;
}
function queueReviewed<T>(key: string, action: () => Promise<T>): Promise<T> {
  const next = (reviewedWrites.get(key) ?? Promise.resolve())
    .catch(() => {})
    .then(action);
  reviewedWrites.set(key, next);
  void next
    .finally(() => {
      if (reviewedWrites.get(key) === next) reviewedWrites.delete(key);
    })
    .catch(() => {});
  return next;
}
/** Separate from archive request refcounts: exporting a reviewed baseline never adopts a draft. */
export async function saveUiReviewedRequest(
  key: string,
  request: UiGenerationRequestSnapshot,
  prompts: string[],
): Promise<UiReviewedRequest> {
  const immutable = checkedReviewedRequest(key, {
    request,
    prompts,
    reviewedAt: new Date().toISOString(),
  });
  const id = immutable.request.requestId;
  return queueReviewed(key, async () => {
    try {
      const association = targetAssociations.get(key);
      if (
        !association ||
        association.canvasId !== immutable.request.target.canvasId ||
        association.objectId !== immutable.request.target.objectId ||
        association.screenId !== immutable.request.target.screenId
      )
        throw Error("검토한 요청의 대상을 먼저 개인 초안 목록에 등록하세요.");
      const index = checkedReviewedIndex(
        key,
        await getPersonalTransfer<unknown>(reviewedIndexKey(key)),
      );
      const raw = await getPersonalTransfer<unknown>(reviewedKey(key, id));
      let result = immutable;
      if (raw !== null) {
        result = checkedReviewedRecord(key, id, raw);
        if (
          fingerprint({ request: result.request, prompts: result.prompts }) !==
          fingerprint({
            request: immutable.request,
            prompts: immutable.prompts,
          })
        )
          throw Error(
            "같은 요청 ID로 검토한 기준 또는 전송 원문을 바꿀 수 없습니다. 새 요청을 검토하세요.",
          );
      } else if (index.order.includes(id)) {
        throw Error(
          "검토한 요청 원문이 누락되었습니다. 복구 자료를 보존한 뒤 명시적으로 삭제하세요.",
        );
      }
      if (!index.order.includes(id) && index.order.length >= REVIEWED_LIMIT)
        throw Error(
          "검토한 외부 요청은 최대 100개입니다. 보존 자료를 내보내고 필요 없는 요청을 명시적으로 삭제하세요.",
        );
      if (raw === null)
        await setPersonalTransfer(reviewedKey(key, id), {
          format: "workanything.ui-private-reviewed-request.v1",
          scopeKey: key,
          review: immutable,
        });
      if (!index.order.includes(id)) {
        index.order.push(id);
        await setPersonalTransfer(reviewedIndexKey(key), index);
      }
      await persistTarget(key, association);
      clearIssue(key, "reviewed-index");
      clearIssue(key, "reviewed-request", id);
      return structuredClone(result);
    } catch (error) {
      issue(key, {
        source: "reviewed-request",
        requestId: id,
        message: message(error),
      });
      throw error;
    }
  });
}
/** Malformed/unknown records remain available to raw recovery export, never activated. */
export async function listUiReviewedRequests(
  key: string,
): Promise<UiReviewedRequest[]> {
  await reviewedWrites.get(key)?.catch(() => {});
  let index: ReviewedRequestIndex;
  try {
    index = checkedReviewedIndex(
      key,
      await getPersonalTransfer<unknown>(reviewedIndexKey(key)),
    );
    clearIssue(key, "reviewed-index");
  } catch (error) {
    issue(key, { source: "reviewed-index", message: message(error) });
    return [];
  }
  const reviews: UiReviewedRequest[] = [];
  for (const id of index.order) {
    try {
      reviews.push(
        checkedReviewedRecord(
          key,
          id,
          await getPersonalTransfer<unknown>(reviewedKey(key, id)),
        ),
      );
      clearIssue(key, "reviewed-request", id);
    } catch (error) {
      issue(key, {
        source: "reviewed-request",
        requestId: id,
        message: message(error),
      });
    }
  }
  return reviews;
}
/** Explicit deletion affects neither adopted/active drafts nor archived request records. */
export async function deleteUiReviewedRequest(
  key: string,
  requestId: string,
): Promise<void> {
  if (!validId(requestId)) throw Error("검토한 요청 ID를 확인하세요.");
  return queueReviewed(key, async () => {
    try {
      const index = checkedReviewedIndex(
        key,
        await getPersonalTransfer<unknown>(reviewedIndexKey(key)),
      );
      await setPersonalTransfer(reviewedIndexKey(key), {
        ...index,
        order: index.order.filter((id) => id !== requestId),
      });
      await deletePersonalTransfer(reviewedKey(key, requestId));
      clearIssue(key, "reviewed-request", requestId);
    } catch (error) {
      issue(key, {
        source: "reviewed-request",
        requestId,
        message: message(error),
      });
      throw error;
    }
  });
}
export type CanvasUiDraftEntry = {
  key: string;
  objectId: string;
  screenId: string;
  title: string;
  active?: UiDraft;
  archives: UiAlternativeV1[];
  reviews?: UiReviewedRequest[];
  issues: UiDraftRecoveryIssue[];
};
/** Read-only recovery listing also includes deleted targets. Stored arbitrary keys are never followed. */
export async function listCanvasUiDrafts(
  session: DocumentSession,
): Promise<CanvasUiDraftEntry[]> {
  const identity = directoryIdentity(session);
  await directoryWrites.get(identity.directoryKey)?.catch(() => {});
  const directory = checkedDirectory(
      identity,
      await getPersonalTransfer<unknown>(identity.directoryKey),
    ),
    result: CanvasUiDraftEntry[] = [];
  for (const entry of Object.values(directory.entries)) {
    const key = uiLocalKey(session, entry.objectId);
    targetAssociations.set(key, { ...identity, ...entry });
    let active = uiLocalSnapshot(key).draft;
    const errors: UiDraftRecoveryIssue[] = [];
    if (!active && !cleared.has(key)) {
      try {
        const raw = await getPersonalTransfer<unknown>(key);
        if (raw !== null) {
          const value = checkedDraft(key, raw, entry.screenId);
          active = {
            ...value,
            status: value.status === "streaming" ? "canceled" : value.status,
          };
        }
      } catch (error) {
        errors.push({ source: "active", message: message(error) });
      }
    }
    const archives = await listUiDrafts(key);
    const reviews = await listUiReviewedRequests(key);
    try {
      const raw = await getPersonalTransfer<unknown>(inputKey(key));
      if (raw !== null) checkedInputRecord(key, raw);
    } catch (error) {
      errors.push({ source: "input", message: message(error) });
    }
    const local = uiLocalSnapshot(key);
    if (local.storageError)
      errors.push({ source: "active", message: local.storageError });
    result.push({
      key,
      objectId: entry.objectId,
      screenId: entry.screenId,
      title: entry.title,
      ...(active ? { active: structuredClone(active) } : {}),
      archives,
      reviews,
      issues: [...(local.recoveryIssues ?? []), ...errors],
    });
  }
  return result;
}
/** Stored private data is still input: never hand malformed recovery records to the renderer. */
function validSavedDraft(value: unknown, screenId?: string): value is UiDraft {
  if (
    !record(value) ||
    value.format !== undefined ||
    typeof value.runId !== "string" ||
    !/^[-a-zA-Z0-9_.:]{1,128}$/.test(value.runId) ||
    typeof value.baseRevision !== "string" ||
    value.baseRevision.length > 1024 ||
    typeof value.baseScreen !== "string" ||
    value.baseScreen.length > UI_LIMITS.bytes ||
    !["streaming", "ready", "canceled", "error"].includes(
      String(value.status),
    ) ||
    !["fixture", "model", "file"].includes(String(value.source)) ||
    !["patch-stream", "final-only"].includes(String(value.capability)) ||
    !Array.isArray(value.errors) ||
    value.errors.length > 100 ||
    value.errors.some((e) => typeof e !== "string" || e.length > 20000) ||
    !Array.isArray(value.events) ||
    value.events.length > 20000 ||
    value.events.some(
      (e) =>
        !record(e) ||
        !Number.isSafeInteger(e.seq) ||
        Number(e.seq) < 1 ||
        !finite(e.receivedAt) ||
        !finite(e.appliedAt) ||
        !Number.isSafeInteger(e.elements) ||
        Number(e.elements) < 0 ||
        Number(e.elements) > UI_LIMITS.elements ||
        !Number.isSafeInteger(e.patches) ||
        Number(e.patches) < 0,
    ) ||
    !record(value.screen) ||
    !record(value.screen.ui) ||
    (screenId && value.screen.screenId !== screenId)
  )
    return false;
  try {
    if (validateScreen(JSON.parse(value.baseScreen)).length) return false;
    const screen = value.screen;
    const ui = value.screen.ui;
    // Before the first root patch, the last safe draft may be an empty shell.
    const partial = {
      ...screen,
      ui: {
        ...ui,
        root: ui.root === "" ? undefined : ui.root,
      },
    };
    return !validateScreen(partial, { partial: true }).length;
  } catch {
    return false;
  }
}
function checkedDraft(key: string, value: unknown, screenId?: string): UiDraft {
  if (!validSavedDraft(value, screenId))
    throw Error(
      "보존 초안의 형식 또는 화면 ID가 유효하지 않습니다. 저장 원문은 삭제하지 않았습니다.",
    );
  const draft: UiDraft = {
    runId: value.runId,
    baseRevision: value.baseRevision,
    baseScreen: value.baseScreen,
    screen: structuredClone(value.screen),
    status: value.status,
    source: value.source,
    capability: value.capability,
    errors: [...value.errors],
    events: structuredClone(value.events),
  };
  if (value.manualInteractions !== undefined) {
    if (value.manualInteractions !== true)
      throw Error(
        "수동 연결 수정 표식의 형식을 확인하세요. 저장 원문은 유지했습니다.",
      );
    draft.manualInteractions = true;
  }
  if (value.requestPrompt !== undefined) {
    if (
      typeof value.requestPrompt !== "string" ||
      new TextEncoder().encode(value.requestPrompt).length > 20_000
    )
      throw Error(
        "보존할 검토 전송문은 20000 UTF-8 바이트 이내여야 합니다. 원문은 잘라내지 않았습니다.",
      );
    draft.requestPrompt = value.requestPrompt;
  }
  if (value.rawOutput !== undefined) {
    const raw = value.rawOutput;
    if (
      !record(raw) ||
      typeof raw.text !== "string" ||
      new TextEncoder().encode(raw.text).length > UI_LIMITS.bytes ||
      (raw.fileName !== undefined &&
        (typeof raw.fileName !== "string" ||
          raw.fileName.length > 255 ||
          /[\\/\u0000-\u001f\u007f]/.test(raw.fileName))) ||
      (raw.truncated !== undefined && typeof raw.truncated !== "boolean") ||
      Object.keys(raw).some(
        (key) => !["text", "fileName", "truncated"].includes(key),
      )
    )
      throw Error(
        "보존 출력 원문의 형식 또는 900000바이트 한도를 확인하세요. 저장 원문은 보존했습니다.",
      );
    draft.rawOutput = structuredClone(raw) as UiDraftRawOutput;
  }
  if (value.request !== undefined) {
    const request = validateUiGenerationRequestSnapshot(value.request);
    checkedScope(key, request.target);
    if (
      request.target.screenId !== draft.screen.screenId ||
      request.base.screenSha256 !==
        uiGenerationScreenHash(JSON.parse(draft.baseScreen)) ||
      (request.base.revision ?? "") !== draft.baseRevision ||
      request.connection.source !== draft.source ||
      (request.connection.capability !== draft.capability &&
        !httpFinalNegotiation(request, draft))
    )
      throw Error(
        "보존 초안의 요청 기준·대상·출력 출처가 결과와 다릅니다. 원문을 보존했습니다.",
      );
    draft.request = request;
  }
  if (value.variantIndex !== undefined) {
    if (
      !draft.request ||
      !Number.isSafeInteger(value.variantIndex) ||
      Number(value.variantIndex) < 1 ||
      Number(value.variantIndex) > draft.request.resultCount
    )
      throw Error(
        "대안 순번은 이 요청의 결과 수 안에 있어야 합니다. 요청 기록은 유지했습니다.",
      );
    draft.variantIndex = value.variantIndex;
  }
  return draft;
}
/** Reviewed capability is immutable provenance; an HTTP header may observe final-only once. */
function httpFinalNegotiation(
  request: UiGenerationRequestSnapshot,
  draft: Pick<UiDraft, "source" | "capability">,
): boolean {
  return (
    request.connection.source === "model" &&
    draft.source === "model" &&
    request.connection.capability === "patch-stream" &&
    draft.capability === "final-only" &&
    (request.connection.transport === undefined ||
      request.connection.transport === "local-http" ||
      request.connection.transport === "remote-http")
  );
}
function checkedRequest(
  key: string,
  value: unknown,
): UiAlternativeV1["request"] {
  if (
    record(value) &&
    value.format === "workanything.ui-recovered-request.v1"
  ) {
    if (
      Object.keys(value).some(
        (name) =>
          !["format", "requestId", "recoveredAt", "target", "base"].includes(
            name,
          ),
      ) ||
      !validId(value.requestId) ||
      !validTime(value.recoveredAt) ||
      !record(value.target) ||
      Object.keys(value.target).some(
        (name) => !["canvasId", "objectId", "screenId"].includes(name),
      ) ||
      !validId(value.target.canvasId) ||
      !validId(value.target.objectId) ||
      !validId(value.target.screenId) ||
      !record(value.base) ||
      Object.keys(value.base).some(
        (name) => !["revision", "screen", "screenSha256"].includes(name),
      ) ||
      !(
        value.base.revision === null ||
        (typeof value.base.revision === "string" &&
          value.base.revision.length <= 1024)
      ) ||
      validateScreen(value.base.screen).length ||
      value.target.screenId !== (value.base.screen as UiScreen).screenId ||
      value.base.screenSha256 !==
        uiGenerationScreenHash(value.base.screen as UiScreen)
    )
      throw Error(
        "기존 초안 복구 기록의 기준 또는 hash가 다릅니다. 원문을 보존했습니다.",
      );
    checkedScope(key, value.target as UiRecoveredRequestV1["target"]);
    return structuredClone(value) as UiRecoveredRequestV1;
  }
  const request = validateUiGenerationRequestSnapshot(value);
  checkedScope(key, request.target);
  return request;
}
function draftFromAlternative(value: UiAlternativeV1): UiDraft {
  return {
    runId: value.runId,
    baseRevision: value.request.base.revision ?? "",
    baseScreen: JSON.stringify(value.request.base.screen),
    screen: structuredClone(value.screen),
    status: value.status === "streaming" ? "canceled" : value.status,
    source: value.source,
    capability: value.capability,
    errors: [...value.errors],
    events: structuredClone(value.events),
    ...(value.request.format === "workanything.ui-generation-request.v1"
      ? { request: value.request }
      : {}),
    ...(value.rawOutput === undefined
      ? {}
      : { rawOutput: structuredClone(value.rawOutput) }),
    ...(value.manualInteractions ? { manualInteractions: true as const } : {}),
    ...(value.requestPrompt === undefined
      ? {}
      : { requestPrompt: value.requestPrompt }),
    ...(value.variantIndex === undefined
      ? {}
      : { variantIndex: value.variantIndex }),
  };
}
function checkedAlternative(
  key: string,
  raw: unknown,
  id: string,
): AlternativeRecord {
  if (
    !record(raw) ||
    raw.format !== "workanything.ui-private-alternative.v1" ||
    raw.scopeKey !== key ||
    Object.keys(raw).some(
      (name) =>
        !["format", "scopeKey", "alternative", "legacyRaw"].includes(name),
    ) ||
    !record(raw.alternative) ||
    Object.keys(raw.alternative).some(
      (name) =>
        ![
          "format",
          "alternativeId",
          "request",
          "name",
          "runId",
          "source",
          "capability",
          "status",
          "screen",
          "errors",
          "events",
          "adopted",
          "rawOutput",
          "manualInteractions",
          "requestPrompt",
          "variantIndex",
        ].includes(name),
    ) ||
    raw.alternative.format !== "workanything.ui-alternative.v1" ||
    raw.alternative.alternativeId !== id ||
    !validId(id) ||
    typeof raw.alternative.name !== "string" ||
    raw.alternative.name.length > 2000
  )
    throw Error("대안의 버전·ID·저장 범위가 다릅니다. 원문을 보존했습니다.");
  const value = raw.alternative as unknown as UiAlternativeV1;
  const request = checkedRequest(key, value.request);
  const normalized = {
    ...structuredClone(value),
    request,
    ...(value.adopted === undefined
      ? {}
      : { adopted: checkedAdoption(value.adopted) }),
  };
  checkedDraft(key, draftFromAlternative(normalized), request.target.screenId);
  return {
    ...structuredClone(raw),
    alternative: normalized,
  } as AlternativeRecord;
}
async function readAlternative(
  key: string,
  id: string,
): Promise<AlternativeRecord> {
  if (!validId(id)) throw Error("대안 ID를 확인하세요.");
  const value = checkedAlternative(
      key,
      await getPersonalTransfer<unknown>(alternativeKey(key, id)),
      id,
    ),
    storedRequest = await getPersonalTransfer<unknown>(
      requestKey(key, value.alternative.request.requestId),
    );
  if (
    !record(storedRequest) ||
    storedRequest.format !== "workanything.ui-private-request.v1" ||
    storedRequest.scopeKey !== key ||
    fingerprint(checkedRequest(key, storedRequest.request)) !==
      fingerprint(value.alternative.request)
  )
    throw Error(
      "보존한 대안과 요청 기록이 다르거나 요청 원문이 없습니다. 자동 복구하지 않고 원문을 보존했습니다.",
    );
  return value;
}
async function writeArchive(
  key: string,
  draft: UiDraft,
  options: {
    name?: string;
    adopted?: UiDraftAdoption;
    legacyRaw?: unknown;
    target?: UiDraftTarget;
  } = {},
): Promise<UiAlternativeV1> {
  const index = checkedIndex(
      key,
      await getPersonalTransfer<unknown>(indexKey(key)),
    ),
    previous = archivedRuns.get(key),
    same =
      previous?.runId === draft.runId &&
      previous.fingerprint === draftFingerprint(draft),
    cached = same ? await readAlternative(key, previous.alternativeId) : null;
  let existing = cached;
  if (!existing)
    for (const id of [...index.order].reverse()) {
      try {
        const candidate = await readAlternative(key, id);
        if (
          candidate.alternative.runId === draft.runId &&
          draftFingerprint(draftFromAlternative(candidate.alternative)) ===
            draftFingerprint(draft)
        ) {
          existing = candidate;
          break;
        }
      } catch (error) {
        issue(key, {
          source: "archive",
          alternativeId: id,
          message: message(error),
        });
      }
    }
  if (!existing && index.order.length >= ARCHIVE_LIMIT)
    throw Error(
      "개인 대안은 1000개까지 보관합니다. 필요한 원문을 내보낸 뒤 사용하지 않는 대안을 명시적으로 삭제하세요.",
    );
  const base = JSON.parse(draft.baseScreen) as UiScreen,
    request = existing?.alternative.request ??
      draft.request ?? {
        format: "workanything.ui-recovered-request.v1" as const,
        requestId: `recovered-${crypto.randomUUID()}`,
        recoveredAt: new Date().toISOString(),
        target: recoveredTarget(key, draft.screen.screenId, options.target),
        base: {
          revision: draft.baseRevision || null,
          screen: base,
          screenSha256: uiGenerationScreenHash(base),
        },
      },
    alternative: UiAlternativeV1 = {
      format: "workanything.ui-alternative.v1",
      alternativeId: existing?.alternative.alternativeId ?? crypto.randomUUID(),
      request,
      name: options.name ?? existing?.alternative.name ?? "보존한 개인 초안",
      runId: draft.runId,
      source: draft.source,
      capability: draft.capability,
      status: draft.status === "streaming" ? "canceled" : draft.status,
      screen: structuredClone(draft.screen),
      errors: [...draft.errors],
      events: structuredClone(draft.events),
      ...(draft.rawOutput === undefined
        ? {}
        : { rawOutput: structuredClone(draft.rawOutput) }),
      ...(draft.manualInteractions
        ? { manualInteractions: true as const }
        : {}),
      ...(draft.requestPrompt === undefined
        ? {}
        : { requestPrompt: draft.requestPrompt }),
      ...(draft.variantIndex === undefined
        ? {}
        : { variantIndex: draft.variantIndex }),
      ...((options.adopted ?? existing?.alternative.adopted)
        ? {
            adopted: checkedAdoption(
              options.adopted ?? existing!.alternative.adopted,
            ),
          }
        : {}),
    },
    envelope: AlternativeRecord = {
      format: "workanything.ui-private-alternative.v1",
      scopeKey: key,
      alternative,
      ...(options.legacyRaw === undefined
        ? existing && "legacyRaw" in existing
          ? { legacyRaw: existing.legacyRaw }
          : {}
        : { legacyRaw: structuredClone(options.legacyRaw) }),
    };
  checkedAlternative(key, envelope, alternative.alternativeId);
  const requestStorageKey = requestKey(key, request.requestId),
    oldRequest = await getPersonalTransfer<unknown>(requestStorageKey);
  if (
    oldRequest !== null &&
    (!record(oldRequest) ||
      oldRequest.scopeKey !== key ||
      oldRequest.format !== "workanything.ui-private-request.v1" ||
      fingerprint(oldRequest.request) !== fingerprint(request))
  )
    throw Error(
      "같은 ID의 다른 요청 원문이 있습니다. 기존 기록을 덮어쓰지 않았습니다.",
    );
  try {
    await setPersonalTransfer(requestStorageKey, {
      format: "workanything.ui-private-request.v1",
      scopeKey: key,
      request,
    });
    await setPersonalTransfer(
      alternativeKey(key, alternative.alternativeId),
      envelope,
    );
    // Publish the index last. Never replace/delete the active legacy original
    // before all new records commit successfully.
    if (!index.order.includes(alternative.alternativeId)) {
      index.order.push(alternative.alternativeId);
      await setPersonalTransfer(indexKey(key), index);
    }
  } catch (error) {
    if (!existing) {
      try {
        await deletePersonalTransfer(
          alternativeKey(key, alternative.alternativeId),
        );
        if (oldRequest === null)
          await deletePersonalTransfer(requestStorageKey);
      } catch (cleanup) {
        issue(key, {
          source: "archive",
          alternativeId: alternative.alternativeId,
          requestId: request.requestId,
          message: `보관 실패 뒤 일부 새 기록이 남았습니다. 원문 내보내기와 명시 삭제로 복구하세요. ${message(cleanup)}`,
        });
      }
    }
    throw error;
  }
  archivedRuns.set(key, {
    runId: draft.runId,
    fingerprint: draftFingerprint(draft),
    alternativeId: alternative.alternativeId,
  });
  clearIssue(key, "archive-index");
  clearIssue(key, "archive", alternative.alternativeId);
  return structuredClone(alternative);
}
/** Call explicitly after stopping a run, before replacing it or clearing an applied draft. */
export async function archiveUiDraft(
  key: string,
  options: {
    name?: string;
    adopted?: UiDraftAdoption;
    target?: UiDraftTarget;
  } = {},
): Promise<UiAlternativeV1 | null> {
  const active = uiLocalSnapshot(key).draft;
  let raw: unknown = active;
  if (!active) {
    await writes.get(key)?.catch(() => {});
    raw = await getPersonalTransfer<unknown>(key);
  }
  if (raw === null || raw === undefined) return null;
  let draft: UiDraft;
  try {
    draft = checkedDraft(key, raw);
  } catch (error) {
    issue(key, { source: "active", message: message(error) });
    throw error;
  }
  let result: UiAlternativeV1 | null = null;
  await queueWrite(
    key,
    async () => {
      result = await writeArchive(key, draft, {
        ...options,
        ...(!active && !draft.request ? { legacyRaw: raw } : {}),
      });
      clearIssue(key, "active");
    },
    versions.get(key) ?? 0,
  );
  return result;
}
/** Invalid records remain in storage and are reported separately in recoveryIssues. */
export async function listUiDrafts(key: string): Promise<UiAlternativeV1[]> {
  await writes.get(key)?.catch(() => {});
  let index: AlternativeIndex;
  try {
    index = checkedIndex(
      key,
      await getPersonalTransfer<unknown>(indexKey(key)),
    );
    clearIssue(key, "archive-index");
  } catch (error) {
    issue(key, { source: "archive-index", message: message(error) });
    return [];
  }
  const result: UiAlternativeV1[] = [];
  for (const id of index.order) {
    try {
      result.push((await readAlternative(key, id)).alternative);
      clearIssue(key, "archive", id);
    } catch (error) {
      issue(key, {
        source: "archive",
        alternativeId: id,
        message: message(error),
      });
    }
  }
  return result;
}
/** Restoring a result is an explicit private selection, never a resumed run or document write. */
export async function restoreArchivedUiDraft(
  key: string,
  id: string,
  screenId?: string,
): Promise<UiDraft> {
  const epoch = versions.get(key) ?? 0,
    basis = draftFingerprint(uiLocalSnapshot(key).draft);
  const index = checkedIndex(
    key,
    await getPersonalTransfer<unknown>(indexKey(key)),
  );
  if (!index.order.includes(id))
    throw Error("이 저장 범위에 보존한 대안이 없습니다.");
  const alternative = (await readAlternative(key, id)).alternative,
    draft = checkedDraft(key, draftFromAlternative(alternative), screenId);
  if (uiLocalSnapshot(key).draft?.runId !== draft.runId)
    await archiveUiDraft(key, { target: alternative.request.target });
  if (
    (versions.get(key) ?? 0) !== epoch ||
    draftFingerprint(uiLocalSnapshot(key).draft) !== basis
  )
    throw Error(
      "복구하는 동안 개인 초안이 바뀌었습니다. 현재 초안을 유지하고 다시 선택하세요.",
    );
  const current = uiLocalSnapshot(key).draft;
  if (current && current.runId !== draft.runId) {
    const retired = retiredRuns.get(key) ?? new Set<string>();
    retired.add(current.runId);
    retiredRuns.set(key, retired);
  }
  const version = epoch + 1;
  versions.set(key, version);
  cleared.delete(key);
  await queueWrite(
    key,
    async () => {
      if ((versions.get(key) ?? 0) !== version || cleared.has(key)) return;
      await setPersonalTransfer(key, draft);
      if ((versions.get(key) ?? 0) === version && !cleared.has(key)) {
        updateUiLocal(key, { draft, previewDraft: true });
        archivedRuns.set(key, {
          runId: draft.runId,
          fingerprint: draftFingerprint(draft),
          alternativeId: id,
        });
      }
    },
    version,
  );
  return structuredClone(draft);
}
export async function markUiDraftAdopted(
  key: string,
  id: string,
  adopted: UiDraftAdoption,
): Promise<void> {
  const marker = checkedAdoption(adopted);
  await queueWrite(
    key,
    async () => {
      const index = checkedIndex(
        key,
        await getPersonalTransfer<unknown>(indexKey(key)),
      );
      if (!index.order.includes(id))
        throw Error("채택 기록을 남길 대안이 없습니다.");
      const envelope = await readAlternative(key, id);
      envelope.alternative.adopted = marker;
      await setPersonalTransfer(alternativeKey(key, id), envelope);
    },
    versions.get(key) ?? 0,
  );
}
/** A private label edit never changes result identity, request/raw provenance or adoption history. */
export async function renameUiDraftArchive(
  key: string,
  id: string,
  name: string,
): Promise<void> {
  if (typeof name !== "string" || !name.trim() || name.length > 2000)
    throw Error("대안 이름은 1~2000자로 입력하세요. 기존 이름은 유지했습니다.");
  await queueWrite(
    key,
    async () => {
      const index = checkedIndex(
        key,
        await getPersonalTransfer<unknown>(indexKey(key)),
      );
      if (!index.order.includes(id))
        throw Error("이름을 바꿀 보존 대안이 없습니다.");
      const envelope = await readAlternative(key, id);
      envelope.alternative.name = name;
      await setPersonalTransfer(alternativeKey(key, id), envelope);
    },
    versions.get(key) ?? 0,
  );
}
/** Caller must describe this explicit permanent deletion; clearUiDraft never deletes history. */
export async function deleteUiDraftArchive(
  key: string,
  id: string,
): Promise<void> {
  if (!validId(id)) throw Error("대안 ID를 확인하세요.");
  await queueWrite(
    key,
    async () => {
      const index = checkedIndex(
        key,
        await getPersonalTransfer<unknown>(indexKey(key)),
      );
      const previousIssue = uiLocalSnapshot(key).recoveryIssues?.find(
        (item) => item.source === "archive" && item.alternativeId === id,
      );
      if (!index.order.includes(id) && !previousIssue) return;
      const raw = await getPersonalTransfer<unknown>(alternativeKey(key, id));
      const requestId =
        record(raw) &&
        record(raw.alternative) &&
        record(raw.alternative.request)
          ? raw.alternative.request.requestId
          : previousIssue?.requestId;
      index.order = index.order.filter((entry) => entry !== id);
      await setPersonalTransfer(indexKey(key), index);
      try {
        await deletePersonalTransfer(alternativeKey(key, id));
        if (validId(requestId)) {
          const others = await Promise.all(
            index.order.map((entry) =>
              getPersonalTransfer<unknown>(alternativeKey(key, entry)),
            ),
          );
          if (
            !others.some(
              (value) =>
                !record(value) ||
                !record(value.alternative) ||
                !record(value.alternative.request) ||
                value.alternative.request.requestId === requestId,
            )
          )
            await deletePersonalTransfer(requestKey(key, requestId));
        }
        if (archivedRuns.get(key)?.alternativeId === id)
          archivedRuns.delete(key);
        clearIssue(key, "archive", id);
      } catch (error) {
        issue(key, {
          source: "archive",
          alternativeId: id,
          ...(validId(requestId) ? { requestId } : {}),
          message: `대안 삭제가 일부 실패했습니다. 남은 원문을 내보낼 수 있습니다. ${message(error)}`,
        });
        throw error;
      }
    },
    versions.get(key) ?? 0,
  );
}
export async function saveUiGenerationInput(
  key: string,
  input: UiGenerationInput,
): Promise<void> {
  let immutable: UiGenerationInput;
  try {
    immutable = checkedInput(input);
  } catch (error) {
    issue(key, { source: "input", message: message(error) });
    throw error;
  }
  const version = (formVersions.get(key) ?? 0) + 1;
  formVersions.set(key, version);
  updateUiLocal(key, { generationInput: immutable });
  const next = (formWrites.get(key) ?? Promise.resolve())
    .catch(() => {})
    .then(async () => {
      if ((formVersions.get(key) ?? 0) !== version) return;
      if (
        uiLocalSnapshot(key).recoveryIssues?.some(
          (value) => value.source === "input",
        )
      ) {
        const existing = await getPersonalTransfer<unknown>(inputKey(key));
        if (existing !== null) checkedInputRecord(key, existing);
      }
      await setPersonalTransfer(inputKey(key), {
        format: "workanything.ui-generation-input.v1",
        scopeKey: key,
        input: immutable,
      });
      if ((formVersions.get(key) ?? 0) === version) {
        clearIssue(key, "input");
        updateUiLocal(key, { inputStorageError: undefined });
      }
    });
  formWrites.set(key, next);
  try {
    await next;
  } catch (error) {
    if ((formVersions.get(key) ?? 0) === version)
      updateUiLocal(key, {
        inputStorageError:
          "생성 입력을 개인 저장소에 보관하지 못했습니다. 현재 입력은 유지됩니다.",
      });
    throw error;
  } finally {
    if (formWrites.get(key) === next) formWrites.delete(key);
  }
}
export async function restoreUiGenerationInput(key: string): Promise<void> {
  if (uiLocalSnapshot(key).generationInput) return;
  const version = formVersions.get(key) ?? 0;
  await formWrites.get(key)?.catch(() => {});
  const raw = await getPersonalTransfer<unknown>(inputKey(key));
  if (
    (formVersions.get(key) ?? 0) !== version ||
    uiLocalSnapshot(key).generationInput ||
    raw === null
  )
    return;
  try {
    updateUiLocal(key, { generationInput: checkedInputRecord(key, raw) });
    clearIssue(key, "input");
  } catch (error) {
    issue(key, { source: "input", message: message(error) });
    throw error;
  }
}
/** Discard only the persisted form original after an explicit recovery/export decision. */
export async function clearUiGenerationInput(key: string): Promise<void> {
  const version = (formVersions.get(key) ?? 0) + 1;
  formVersions.set(key, version);
  const next = (formWrites.get(key) ?? Promise.resolve())
    .catch(() => {})
    .then(async () => {
      await deletePersonalTransfer(inputKey(key));
      if ((formVersions.get(key) ?? 0) === version) {
        clearIssue(key, "input");
        updateUiLocal(key, { inputStorageError: undefined });
      }
    });
  formWrites.set(key, next);
  try {
    await next;
  } finally {
    if (formWrites.get(key) === next) formWrites.delete(key);
  }
}
const validComparisonId = (id: unknown): id is string =>
  typeof id === "string" &&
  (id.startsWith("active:") ? validId(id.slice(7)) : validId(id));
/** Personal viewing preference only; selecting an alternative does not restore/apply it. */
export async function saveUiCompareSelection(
  key: string,
  id?: string,
): Promise<void> {
  if (id !== undefined && !validComparisonId(id))
    throw Error("비교할 대안 ID를 확인하세요.");
  const version = (comparisonVersions.get(key) ?? 0) + 1;
  comparisonVersions.set(key, version);
  updateUiLocal(key, { comparisonId: id });
  const next = (comparisonWrites.get(key) ?? Promise.resolve())
    .catch(() => {})
    .then(async () => {
      if ((comparisonVersions.get(key) ?? 0) !== version) return;
      if (id === undefined) await deletePersonalTransfer(comparisonKey(key));
      else
        await setPersonalTransfer(comparisonKey(key), {
          format: "workanything.ui-compare-selection.v1",
          scopeKey: key,
          id,
        });
      clearIssue(key, "comparison");
    });
  comparisonWrites.set(key, next);
  try {
    await next;
  } catch (error) {
    issue(key, {
      source: "comparison",
      message: `비교 선택을 개인 저장소에 보관하지 못했습니다. ${message(error)}`,
    });
    throw error;
  } finally {
    if (comparisonWrites.get(key) === next) comparisonWrites.delete(key);
  }
}
export async function restoreUiCompareSelection(key: string): Promise<void> {
  if (uiLocalSnapshot(key).comparisonId !== undefined) return;
  const version = comparisonVersions.get(key) ?? 0;
  await comparisonWrites.get(key)?.catch(() => {});
  const raw = await getPersonalTransfer<unknown>(comparisonKey(key));
  if (
    raw === null ||
    (comparisonVersions.get(key) ?? 0) !== version ||
    uiLocalSnapshot(key).comparisonId !== undefined
  )
    return;
  if (
    !record(raw) ||
    raw.format !== "workanything.ui-compare-selection.v1" ||
    raw.scopeKey !== key ||
    !validComparisonId(raw.id)
  ) {
    const error = Error(
      "비교 선택의 버전 또는 저장 범위가 다릅니다. 원문을 보존했습니다.",
    );
    issue(key, { source: "comparison", message: error.message });
    throw error;
  }
  updateUiLocal(key, { comparisonId: raw.id });
  clearIssue(key, "comparison");
}
/** Explicit recovery export includes unvalidated originals; never feed it to the renderer. */
export async function exportUiDraftRecovery(key: string, id?: string) {
  const errors: { storageKey: string; message: string }[] = [];
  const raw = async (storageKey: string) => {
    try {
      return await getPersonalTransfer<unknown>(storageKey);
    } catch (error) {
      errors.push({ storageKey, message: message(error) });
      return null;
    }
  };
  await Promise.all([
    writes.get(key)?.catch(() => {}),
    formWrites.get(key)?.catch(() => {}),
    comparisonWrites.get(key)?.catch(() => {}),
    reviewedWrites.get(key)?.catch(() => {}),
  ]);
  const active = await raw(key),
    index = await raw(indexKey(key)),
    input = await raw(inputKey(key)),
    comparison = await raw(comparisonKey(key)),
    reviewedIndex = await raw(reviewedIndexKey(key)),
    ids = new Set<string>(id && validId(id) ? [id] : []);
  if (!id && record(index) && Array.isArray(index.order))
    for (const entry of index.order.slice(0, ARCHIVE_LIMIT))
      if (validId(entry)) ids.add(entry);
  if (!id)
    for (const item of uiLocalSnapshot(key).recoveryIssues ?? [])
      if (validId(item.alternativeId)) ids.add(item.alternativeId);
  const alternatives: Record<string, unknown> = {},
    requests: Record<string, unknown> = {},
    reviewedRequests: Record<string, unknown> = {};
  const reviewedIds = new Set<string>();
  if (record(reviewedIndex) && Array.isArray(reviewedIndex.order))
    for (const entry of reviewedIndex.order.slice(0, REVIEWED_LIMIT))
      if (validId(entry)) reviewedIds.add(entry);
  for (const item of uiLocalSnapshot(key).recoveryIssues ?? [])
    if (item.source === "reviewed-request" && validId(item.requestId))
      reviewedIds.add(item.requestId);
  for (const entry of reviewedIds)
    reviewedRequests[entry] = await raw(reviewedKey(key, entry));
  for (const entry of ids) {
    const value = await raw(alternativeKey(key, entry));
    alternatives[entry] = value;
    if (
      record(value) &&
      record(value.alternative) &&
      record(value.alternative.request) &&
      validId(value.alternative.request.requestId)
    )
      requests[value.alternative.request.requestId] = await raw(
        requestKey(key, value.alternative.request.requestId),
      );
  }
  if (
    record(active) &&
    record(active.request) &&
    validId(active.request.requestId)
  )
    requests[active.request.requestId] = await raw(
      requestKey(key, active.request.requestId),
    );
  for (const item of uiLocalSnapshot(key).recoveryIssues ?? [])
    if (validId(item.requestId))
      requests[item.requestId] = await raw(requestKey(key, item.requestId));
  return {
    format: "workanything.ui-draft-recovery-export.v1" as const,
    exportedAt: new Date().toISOString(),
    scopeKey: key,
    active,
    index,
    input,
    comparison,
    alternatives,
    requests,
    reviewedIndex,
    reviewedRequests,
    memoryDraft: structuredClone(uiLocalSnapshot(key).draft ?? null),
    memoryGenerationInput: structuredClone(
      uiLocalSnapshot(key).generationInput ?? null,
    ),
    memoryComparisonId: uiLocalSnapshot(key).comparisonId ?? null,
    recoveryIssues: structuredClone(uiLocalSnapshot(key).recoveryIssues ?? []),
    readErrors: errors,
  };
}
export async function restoreUiDraft(
  key: string,
  screenId?: string,
  target?: UiDraftTarget,
) {
  if (uiLocalSnapshot(key).draft || cleared.has(key)) return;
  const version = versions.get(key) ?? 0;
  await writes.get(key)?.catch(() => {});
  if ((versions.get(key) ?? 0) !== version || cleared.has(key)) return;
  const saved = await getPersonalTransfer<unknown>(key);
  if (
    (versions.get(key) ?? 0) !== version ||
    cleared.has(key) ||
    uiLocalSnapshot(key).draft
  )
    return;
  if (saved === null) return;
  try {
    const valid = checkedDraft(key, saved, screenId),
      draft = {
        ...valid,
        status:
          valid.status === "streaming" ? ("canceled" as const) : valid.status,
      };
    if (retiredRuns.get(key)?.has(draft.runId)) return;
    updateUiLocal(key, { draft });
    clearIssue(key, "active");
    if (!draft.request && target)
      await queueWrite(
        key,
        async () => {
          await writeArchive(key, draft, { legacyRaw: saved, target });
        },
        version,
      );
  } catch (error) {
    issue(key, { source: "active", message: message(error) });
    throw error;
  }
}
function queueWrite(
  key: string,
  operation: () => Promise<void>,
  version: number,
) {
  const next = (writes.get(key) ?? Promise.resolve())
    .catch(() => {})
    .then(operation);
  writes.set(key, next);
  void next
    .then(() => {
      if (writes.get(key) === next) {
        writes.delete(key);
        updateUiLocal(key, { storageError: undefined });
      }
    })
    .catch(() => {
      if (versions.get(key) === version)
        updateUiLocal(key, {
          storageError:
            "개인 초안 저장소를 갱신하지 못했습니다. 재시도하거나 JSON을 내려받아 보존하세요.",
        });
    });
  return next;
}
export function saveUiDraft(key: string, draft: UiDraft) {
  if (retiredRuns.get(key)?.has(draft.runId)) return Promise.resolve();
  if (draft.manualInteractions !== undefined)
    return Promise.reject(
      Error(
        "생성 출력은 수동 연결 수정 표식을 만들 수 없습니다. 명시적 수동 편집을 사용하세요.",
      ),
    );
  let immutable: UiDraft;
  try {
    immutable = checkedDraft(key, draft);
  } catch (error) {
    issue(key, { source: "active", message: message(error) });
    return Promise.reject(error);
  }
  const current = uiLocalSnapshot(key).draft;
  if (current?.runId === immutable.runId) {
    if (!sameUiContext(current.request, immutable.request))
      return Promise.reject(
        Error(
          "같은 실행의 검토 요청 snapshot은 바꿀 수 없습니다. 새 요청으로 다시 검토하세요.",
        ),
      );
    if (
      current.requestPrompt !== immutable.requestPrompt ||
      current.variantIndex !== immutable.variantIndex
    )
      return Promise.reject(
        Error("같은 실행의 대안 순번과 검토한 전송 원문은 바꿀 수 없습니다."),
      );
    if (
      current.capability !== immutable.capability &&
      !(
        current.capability === "patch-stream" &&
        current.events.length === 0 &&
        !current.screen.ui.root &&
        Object.keys(current.screen.ui.elements).length === 0 &&
        !current.rawOutput?.text.length &&
        immutable.request &&
        httpFinalNegotiation(immutable.request, immutable)
      )
    )
      return Promise.reject(
        Error("이미 확인한 실행 capability를 역방향으로 바꿀 수 없습니다."),
      );
  }
  if (
    !current &&
    uiLocalSnapshot(key).recoveryIssues?.some(
      (value) => value.source === "active",
    )
  )
    return Promise.reject(
      Error(
        "복구할 개인 초안 원문이 있습니다. 내보내거나 명시적으로 폐기한 뒤 새 생성을 시작하세요.",
      ),
    );
  if (current && current.runId !== draft.runId) {
    const archived = archivedRuns.get(key);
    if (
      archived?.runId !== current.runId ||
      archived.fingerprint !== draftFingerprint(current)
    )
      return Promise.reject(
        Error(
          "현재 개인 초안을 먼저 보관한 뒤 새 생성을 시작하세요. 기존 초안은 유지했습니다.",
        ),
      );
    const retired = retiredRuns.get(key) ?? new Set<string>();
    retired.add(current.runId);
    retiredRuns.set(key, retired);
  }
  const version = (versions.get(key) ?? 0) + 1;
  versions.set(key, version);
  cleared.delete(key);
  updateUiLocal(key, { draft: immutable });
  if (immutable.status === "canceled" || immutable.status === "error") {
    const retired = retiredRuns.get(key) ?? new Set<string>();
    retired.add(immutable.runId);
    retiredRuns.set(key, retired);
  }
  return persistActiveDraft(key, immutable, version);
}
function persistActiveDraft(key: string, immutable: UiDraft, version: number) {
  return queueWrite(
    key,
    async () => {
      if ((versions.get(key) ?? 0) !== version) return;
      await setPersonalTransfer(key, immutable);
      clearIssue(key, "active");
      const association = targetAssociations.get(key);
      if (association) await persistTarget(key, association);
    },
    version,
  );
}
/** Explicit manual takeover bypasses only the producer retirement check, never validation or scope. */
export function saveEditedUiDraft(
  key: string,
  nextScreen: UiScreen,
  expectedRunId?: string,
): Promise<void> {
  const current = uiLocalSnapshot(key).draft;
  if (
    !current ||
    current.status === "streaming" ||
    (expectedRunId !== undefined && current.runId !== expectedRunId) ||
    nextScreen.screenId !== current.screen.screenId
  )
    return Promise.reject(
      Error(
        "수동으로 수정할 개인 초안이 없거나 실행·대상이 바뀌었습니다. 현재 초안을 다시 확인하세요.",
      ),
    );
  let draft: UiDraft;
  try {
    draft = checkedDraft(key, {
      ...current,
      screen: structuredClone(nextScreen),
      status: "ready",
      errors: [],
      ...(!sameUiContext(current.screen.interactions, nextScreen.interactions)
        ? { manualInteractions: true as const }
        : {}),
    });
  } catch (error) {
    return Promise.reject(error);
  }
  const retired = retiredRuns.get(key) ?? new Set<string>();
  retired.add(current.runId);
  retiredRuns.set(key, retired);
  const version = (versions.get(key) ?? 0) + 1;
  versions.set(key, version);
  cleared.delete(key);
  updateUiLocal(key, { draft, previewDraft: true });
  return persistActiveDraft(key, draft, version);
}
/** Deletes after all earlier writes; stale scheduled publications cannot revive this run. */
export function clearUiDraft(key: string, expectedRunId?: string) {
  const current = uiLocalSnapshot(key).draft;
  if (expectedRunId && current && current.runId !== expectedRunId)
    return Promise.resolve();
  const retired = retiredRuns.get(key) ?? new Set<string>();
  const runId = expectedRunId ?? current?.runId;
  if (runId) retired.add(runId);
  retiredRuns.set(key, retired);
  const version = (versions.get(key) ?? 0) + 1;
  versions.set(key, version);
  cleared.add(key);
  updateUiLocal(key, { draft: undefined, previewDraft: true });
  return queueWrite(
    key,
    async () => {
      await deletePersonalTransfer(key);
      clearIssue(key, "active");
    },
    version,
  );
}

/** A labeled test producer. These are incoming JSONL patches, never a finished UI split for display. */
export function fixedUiStream(signal: AbortSignal): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const lines = [
    { op: "add", path: "/root", value: "layout" },
    {
      op: "add",
      path: "/elements/layout",
      value: {
        type: "Stack",
        props: { direction: "vertical", gap: 16, padding: 24 },
        children: ["title", "description", "name", "button"],
      },
    },
    {
      op: "add",
      path: "/elements/title",
      value: {
        type: "Heading",
        props: { text: "함께 만드는 다음 화면", level: 1 },
        children: [],
      },
    },
    {
      op: "add",
      path: "/elements/description",
      value: {
        type: "Text",
        props: {
          text: "이 화면은 고정 JSONL 송신원의 패치를 받는 즉시 조립됩니다.",
          muted: true,
        },
        children: [],
      },
    },
    {
      op: "add",
      path: "/elements/name",
      value: {
        type: "Input",
        props: {
          name: "name",
          label: "프로젝트 이름",
          placeholder: "새 프로젝트",
        },
        children: [],
      },
    },
    {
      op: "add",
      path: "/elements/button",
      value: {
        type: "Button",
        props: { label: "프로젝트 만들기" },
        children: [],
      },
    },
  ];
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new ReadableStream({
    start(controller) {
      let index = 0;
      const send = () => {
        if (signal.aborted) {
          controller.close();
          return;
        }
        if (index === lines.length) {
          controller.close();
          return;
        }
        controller.enqueue(
          encoder.encode(JSON.stringify(lines[index++]) + "\n"),
        );
        timer = setTimeout(send, 420);
      };
      signal.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          try {
            controller.close();
          } catch {
            /* already closed */
          }
        },
        { once: true },
      );
      send();
    },
    cancel() {
      clearTimeout(timer);
    },
  });
}
