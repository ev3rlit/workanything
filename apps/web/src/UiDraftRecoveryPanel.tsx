import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Download, RotateCcw } from "lucide-react";
import { api, authScope } from "./api";
import type { CanvasObject, DocumentSession } from "./document";
import { hasDesktopPersonalStore } from "./personalStore";
import {
  createUiScreen,
  readScreen,
  validateScreen,
  type UiScreen,
} from "./progressiveUi";
import {
  exportUiDraftRecovery,
  archiveUiDraft,
  saveUiDraft,
  listCanvasUiDrafts,
  markUiDraftAdopted,
  requestUiTool,
  type CanvasUiDraftEntry,
  type UiAlternativeV1,
  type UiDraft,
} from "./progressiveSession";
import {
  copyUiDraftObject,
  sameUiContext,
  uiDraftCandidate,
} from "./uiDraftApplication";
import {
  requireSupportedUiDesignContext,
  validateObjectUiDesignContext,
} from "./uiDesignContext";
import "./ui-draft-recovery-panel.css";
import UiExternalResultInput from "./UiExternalResultInput";
import { exportedUiReviewedRequest } from "./uiExternalGeneration";

type Props = {
  session: DocumentSession;
  objects: readonly CanvasObject[];
  onSelectObject?: (id: string) => void;
};
type Candidate = {
  id: string;
  archiveId?: string;
  name: string;
  source: UiDraft["source"];
  status: UiDraft["status"];
  runId: string;
  screen: UiScreen;
  request?: UiDraft["request"] | UiAlternativeV1["request"];
  errors: readonly string[];
  adopted?: UiAlternativeV1["adopted"];
  manualInteractions?: true;
};
type ActionToken = { epoch: number; scope: string; session: DocumentSession };
type LoadedEntries = {
  scope: string;
  session: DocumentSession;
  entries: CanvasUiDraftEntry[];
};
const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
const sourceLabel = (source: UiDraft["source"]) =>
  source === "model"
    ? "실제 모델 연결"
    : source === "fixture"
      ? "고정 스트림 예제"
      : "파일 출력";
const statusLabel = (status: UiDraft["status"]) =>
  ({
    streaming: "수신 중",
    ready: "검토 가능",
    canceled: "중단·보존",
    error: "오류·보존",
  })[status];

function candidates(entry: CanvasUiDraftEntry): Candidate[] {
  const active = entry.active;
  return [
    ...(active
      ? [
          {
            id: `active:${active.runId}`,
            name: "현재 보존 초안",
            source: active.source,
            status: active.status,
            runId: active.runId,
            screen: active.screen,
            request: active.request,
            errors: active.errors,
            manualInteractions: active.manualInteractions,
          },
        ]
      : []),
    ...entry.archives.map((archive) => ({
      id: archive.alternativeId,
      archiveId: archive.alternativeId,
      name: archive.name || "보관한 시안",
      source: archive.source,
      status: archive.status,
      runId: archive.runId,
      screen: archive.screen,
      request: archive.request,
      errors: archive.errors,
      manualInteractions: archive.manualInteractions,
      adopted: archive.adopted,
    })),
  ];
}
function designContext(candidate: Candidate) {
  const request = candidate.request;
  return requireSupportedUiDesignContext(
    request?.format === "workanything.ui-generation-request.v1"
      ? (request.proposedDesignContext ??
          request.source?.designContext ??
          request.base.designContext)
      : undefined,
  );
}
function candidateProblems(
  entry: CanvasUiDraftEntry,
  candidate: Candidate,
  canvasId: string,
): string[] {
  try {
    const errors = validateScreen(candidate.screen);
    if (candidate.screen.screenId !== entry.screenId)
      errors.push("보존한 화면 ID와 원래 대상이 다릅니다.");
    if (
      candidate.request &&
      (candidate.request.target.canvasId !== canvasId ||
        candidate.request.target.objectId !== entry.objectId ||
        candidate.request.target.screenId !== entry.screenId)
    )
      errors.push("초안 요청의 문서·대상이 보존 목록과 다릅니다.");
    if (candidate.status === "streaming")
      errors.push("수신 중인 초안은 원래 화면에서 중단한 뒤 복구하세요.");
    designContext(candidate);
    return errors;
  } catch (error) {
    return [message(error)];
  }
}
function sameCandidate(left: Candidate, right: Candidate) {
  return sameUiContext(
    {
      screen: left.screen,
      request: left.request,
      runId: left.runId,
      status: left.status,
      source: left.source,
    },
    {
      screen: right.screen,
      request: right.request,
      runId: right.runId,
      status: right.status,
      source: right.source,
    },
  );
}
function downloadRaw(value: unknown, alternative = false, fileName?: string) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download =
    fileName ??
    (alternative
      ? "ui-draft-alternative-recovery.json"
      : "ui-draft-recovery.json");
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function UiDraftRecoveryPanel({
  session,
  objects,
  onSelectObject,
}: Props) {
  const state = useSyncExternalStore(session.subscribe, session.snapshot);
  const scope = `${authScope(session.auth)}.${session.canvasId}`;
  const current = useRef({ scope, session });
  current.current = { scope, session };
  const epoch = useRef(0);
  const live = useRef(true);
  const busyRef = useRef(false);
  const details = useRef<HTMLDetailsElement>(null);
  const [loaded, setLoaded] = useState<LoadedEntries | null>(null);
  const [stateOwner, setStateOwner] = useState({ scope, session });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [limit, setLimit] = useState(20);
  const [itemLimits, setItemLimits] = useState<Record<string, number>>({});
  const [recovered, setRecovered] = useState<Record<string, string>>({});
  const [query, setQuery] = useState("");
  const allowed = state.connection !== "denied";
  const stateCurrent =
    stateOwner.scope === scope && stateOwner.session === session;
  const entries =
    loaded?.scope === scope && loaded.session === session && allowed
      ? loaded.entries
      : [];
  useEffect(() => {
    live.current = true;
    epoch.current++;
    busyRef.current = false;
    setLoaded(null);
    setStateOwner({ scope, session });
    setBusy(false);
    setError("");
    setNotice("");
    setLimit(20);
    setItemLimits({});
    setRecovered({});
    setQuery("");
    if (details.current) details.current.open = false;
    return () => {
      live.current = false;
      epoch.current++;
      busyRef.current = false;
    };
  }, [scope, session]);
  const guard = (token: ActionToken, editable = false) => {
    if (
      !live.current ||
      token.epoch !== epoch.current ||
      current.current.scope !== token.scope ||
      current.current.session !== token.session ||
      `${authScope(token.session.auth)}.${token.session.canvasId}` !==
        token.scope
    )
      throw Error(
        "작업 문서·계정·서버가 바뀌어 동작을 중단했습니다. 원문은 이전 저장 범위에 보존됩니다.",
      );
    const snapshot = token.session.snapshot();
    if (snapshot.connection === "denied")
      throw Error(
        "현재 문서의 접근 권한이 회수되어 개인 초안 내용을 표시하거나 복구할 수 없습니다.",
      );
    if (editable && !token.session.editable)
      throw Error("화면을 복구하려면 현재 문서의 편집 권한이 필요합니다.");
    return snapshot;
  };
  const action = async (
    work: (token: ActionToken) => Promise<void>,
    rethrow = false,
  ) => {
    if (busyRef.current) {
      if (rethrow)
        throw Error(
          "다른 복구 동작이 진행 중입니다. 원본 파일을 보존하고 완료 후 다시 가져오세요.",
        );
      return;
    }
    busyRef.current = true;
    const token = { epoch: ++epoch.current, scope, session };
    setBusy(true);
    setError("");
    setNotice("");
    try {
      guard(token);
      await work(token);
    } catch (failure) {
      if (
        live.current &&
        current.current.scope === scope &&
        current.current.session === session &&
        token.epoch === epoch.current
      )
        setError(message(failure));
      if (rethrow) throw failure;
    } finally {
      if (
        live.current &&
        current.current.scope === scope &&
        current.current.session === session &&
        token.epoch === epoch.current
      ) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  };
  const freshEntry = async (
    token: ActionToken,
    selected: CanvasUiDraftEntry,
  ) => {
    guard(token);
    const list = await listCanvasUiDrafts(token.session);
    guard(token);
    const entry = list.find(
      (value) =>
        value.key === selected.key &&
        value.objectId === selected.objectId &&
        value.screenId === selected.screenId,
    );
    if (!entry)
      throw Error(
        "현재 저장 범위에서 이 초안을 찾지 못했습니다. 목록을 새로고침하세요.",
      );
    return entry;
  };
  const refresh = () =>
    action(async (token) => {
      const list = await listCanvasUiDrafts(token.session);
      guard(token);
      setLoaded({ scope, session, entries: list });
    });
  const exportEntry = (entry: CanvasUiDraftEntry, id?: string) =>
    action(async (token) => {
      const fresh = await freshEntry(token, entry);
      const raw = await exportUiDraftRecovery(fresh.key, id);
      guard(token);
      downloadRaw(raw, !!id);
      setNotice(
        raw.readErrors.length
          ? "일부 저장소를 읽지 못했습니다. 읽을 수 있는 원문과 오류 기록을 저장했으며, 기존 원문은 삭제하지 않았습니다."
          : "개인 초안·요청의 보존 원문을 저장했습니다. 공유 문서나 모델에 전송하지 않았습니다.",
      );
    });
  const selectTarget = (entry: CanvasUiDraftEntry, id = entry.objectId) =>
    action(async (token) => {
      await freshEntry(token, entry);
      const snapshot = guard(token);
      if (
        !snapshot.objects.some(
          (object) => object.id === id && object.kind === "ui-screen",
        )
      )
        throw Error("선택할 화면이 삭제되었거나 종류가 바뀌었습니다.");
      onSelectObject?.(id);
      requestUiTool(session, id, "generate");
    });
  const recover = (entry: CanvasUiDraftEntry, selected: Candidate) =>
    action(async (token) => {
      guard(token, true);
      await token.session.flushLocal();
      guard(token, true);
      const fresh = await freshEntry(token, entry);
      const candidate = candidates(fresh).find(
        (value) => value.id === selected.id,
      );
      if (!candidate || !sameCandidate(candidate, selected))
        throw Error(
          "보존 초안이 바뀌었습니다. 목록을 새로고침하고 현재 원문을 다시 검토하세요.",
        );
      const problems = candidateProblems(fresh, candidate, session.canvasId);
      if (problems.length) throw Error(problems.join("\n"));
      let snapshot = guard(token, true);
      if (
        snapshot.objects.some(
          (object) =>
            object.id === fresh.objectId && object.kind === "ui-screen",
        )
      )
        throw Error(
          "원래 화면이 다시 존재합니다. 기존 화면을 선택해 검토하세요.",
        );
      const source = createUiScreen(candidate.screen.screenId);
      if (
        candidate.request?.format === "workanything.ui-generation-request.v1" &&
        (candidate.request.source?.designRuleAssets ??
          candidate.request.base.designRuleAssets)
      )
        source.data.designRuleAssets = structuredClone(
          candidate.request.source?.designRuleAssets ??
            candidate.request.base.designRuleAssets,
        );
      source.title = fresh.title || candidate.name || "보존한 UI 화면";
      source.width = candidate.screen.viewport?.width ?? source.width;
      source.height = candidate.screen.viewport?.height ?? source.height;
      const restored = copyUiDraftObject(
        source,
        uiDraftCandidate(
          candidate.screen,
          candidate.request?.format === "workanything.ui-generation-request.v1"
            ? candidate.request
            : undefined,
          {
            manualInteractions: candidate.manualInteractions,
            allowScopedCopy: true,
          },
        ),
        designContext(candidate),
        Math.max(0, ...snapshot.objects.map((object) => object.z)) + 1,
      );
      const restoredScreen = readScreen(restored);
      const invalid = [
        ...(restoredScreen
          ? validateScreen(restoredScreen)
          : ["복구할 화면을 읽을 수 없습니다."]),
        ...validateObjectUiDesignContext(restored),
      ];
      if (invalid.length) throw Error(invalid.join("\n"));
      snapshot = guard(token, true);
      if (
        snapshot.objects.some(
          (object) =>
            object.id === fresh.objectId && object.kind === "ui-screen",
        )
      )
        throw Error(
          "원래 화면이 다시 존재합니다. 새 화면으로 복구하지 않고 기존 화면을 보존했습니다.",
        );
      if (
        !session.personal &&
        (snapshot.connection !== "online" || snapshot.pending)
      )
        throw Error(
          "팀 문서 동기화가 끝난 뒤 다시 복구하세요. 개인 원문은 보존했습니다.",
        );
      // Keep this identity even if persistence confirmation fails. If the
      // actual document already contains it, offer selection rather than
      // accidentally creating another copy when the user refreshes.
      setRecovered((previous) => ({
        ...previous,
        [`${fresh.key}:${candidate.id}`]: restored.id,
      }));
      let submitted = false;
      try {
        if (session.personal && !hasDesktopPersonalStore()) {
          session.add(restored);
          submitted = true;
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
              expectedRevision: snapshot.revision,
              operations: [{ type: "create", object: restored }],
            },
            session.auth.serverUrl,
          );
          submitted = true;
          guard(token);
          if (session.personal) await session.refreshPersonal();
        }
      } catch (failure) {
        if (
          submitted ||
          session.snapshot().objects.some((object) => object.id === restored.id)
        )
          throw Error(
            `복구 화면 생성 후 저장·갱신 완료를 확인하지 못했습니다. 새로고침과 상단 저장 상태를 확인한 뒤 복구한 화면을 선택하세요. 원문은 유지했습니다. ${message(failure)}`,
          );
        throw failure;
      }
      guard(token);
      const archiveId =
        candidate.archiveId ??
        fresh.archives.find(
          (archive) =>
            archive.runId === candidate.runId &&
            sameUiContext(archive.screen, candidate.screen),
        )?.alternativeId;
      let adoptionWarning = "";
      if (archiveId) {
        try {
          await markUiDraftAdopted(fresh.key, archiveId, {
            objectId: restored.id,
            submittedRevision: snapshot.revision || null,
            adoptedAt: new Date().toISOString(),
          });
        } catch (failure) {
          adoptionWarning = ` 화면은 복구했지만 채택 기록을 저장하지 못했습니다: ${message(failure)}`;
        }
      }
      guard(token);
      setNotice(
        `새 화면을 복구했습니다. 원래 요청과 보존 기록은 유지했습니다.${adoptionWarning}`,
      );
      onSelectObject?.(restored.id);
      requestUiTool(session, restored.id, "edit");
      const list = await listCanvasUiDrafts(session);
      guard(token);
      setLoaded({ scope, session, entries: list });
    });
  const importExternal = (entry: CanvasUiDraftEntry, draft: UiDraft) =>
    action(async (token) => {
      guard(token, true);
      const fresh = await freshEntry(token, entry);
      const review = fresh.reviews?.find(
        (value) => value.request.requestId === draft.request?.requestId,
      );
      if (
        !review ||
        !sameUiContext(review.request, draft.request) ||
        review.prompts[(draft.variantIndex ?? 1) - 1] !== draft.requestPrompt
      )
        throw Error(
          "검토한 요청이 바뀌었거나 삭제되었습니다. 원문 파일을 보존하고 목록을 다시 여세요.",
        );
      if (fresh.active?.status === "streaming")
        throw Error("현재 생성이 끝나거나 중단된 뒤 외부 결과를 가져오세요.");
      await archiveUiDraft(fresh.key, {
        target: {
          canvasId: session.canvasId,
          objectId: fresh.objectId,
          screenId: fresh.screenId,
        },
      });
      guard(token, true);
      const checked = await freshEntry(token, entry);
      if (
        checked.active?.status === "streaming" ||
        !sameUiContext(checked.active, fresh.active) ||
        !checked.reviews?.some((value) => sameUiContext(value, review))
      )
        throw Error(
          "활성 초안이 바뀌었습니다. 현재 결과를 확인한 뒤 가져오세요.",
        );
      await saveUiDraft(fresh.key, draft);
      guard(token);
      const list = await listCanvasUiDrafts(session);
      guard(token);
      setLoaded({ scope, session, entries: list });
      setNotice(
        "요청 당시 기준으로 외부 결과를 보존했습니다. 원본이 없으면 아래 새 화면으로 복구를 선택하세요.",
      );
    }, true);
  const filtered = entries.filter((entry) =>
    `${entry.title} ${entry.objectId} ${entry.archives.map((archive) => archive.name).join(" ")}`
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  return (
    <details
      ref={details}
      className="ui-draft-recovery"
      onToggle={(event) => {
        if (event.currentTarget.open && !loaded && allowed) void refresh();
      }}
    >
      <summary>이 문서의 개인 시안 초안</summary>
      {!allowed ? (
        <p className="field-error" role="alert">
          문서 접근 권한이 회수되었습니다. 원래 계정·서버의 권한을 확인한 뒤
          다시 여세요. 보존 원문은 삭제하지 않았습니다.
        </p>
      ) : !stateCurrent ? (
        <p className="fine-print" role="status">
          현재 문서의 개인 초안 저장 범위를 확인하는 중입니다.
        </p>
      ) : (
        <>
          <p className="fine-print">
            이 문서·계정·기기의 개인 보존본입니다. 목록을 여는 동작은 모델
            실행이나 정식 화면 적용을 시작하지 않습니다. 내보내기에는 요청·생성
            원문과 개인 자료가 포함될 수 있습니다.
          </p>
          {!session.editable ? (
            <p className="fine-print">
              현재 문서는 읽기 전용입니다. 개인 원문은 저장할 수 있으며 새 화면
              복구에는 편집 권한이 필요합니다.
            </p>
          ) : null}
          <div className="ui-draft-recovery-actions">
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => void refresh()}
            >
              <RotateCcw size={14} />
              초안 목록 새로고침
            </button>
            {busy ? <span role="status">개인 보존본 확인 중…</span> : null}
          </div>
          <label className="field-label">
            보존 대상 찾기
            <input
              aria-label="개인 시안 초안 검색"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setLimit(20);
              }}
              placeholder="화면 이름·ID·보관 이름"
            />
          </label>
          {loaded && !entries.length ? (
            <p className="fine-print">
              이 문서에 등록된 개인 초안 보존 대상이 없습니다. 기존 문서와
              원문을 삭제한 결과로 해석하지 마세요.
            </p>
          ) : null}
          {filtered.slice(0, limit).map((entry) => {
            const original = objects.find(
              (object) => object.id === entry.objectId,
            );
            const exists = original?.kind === "ui-screen";
            const list = candidates(entry);
            const visibleItems = list.slice(0, itemLimits[entry.key] ?? 10);
            return (
              <details
                className="ui-draft-recovery-target"
                key={entry.key}
                data-ui-recovery-target={entry.objectId}
              >
                <summary>
                  {entry.title || "이름 없는 UI 화면"} ·{" "}
                  {exists
                    ? "원본 화면 있음"
                    : original
                      ? "원본 종류 변경됨"
                      : "원본 화면 삭제됨"}
                </summary>
                <p className="fine-print">
                  활성 초안 {entry.active ? 1 : 0}개 · 보관본{" "}
                  {entry.archives.length}개 · 복구 경고 {entry.issues.length}개
                </p>
                <div className="ui-draft-recovery-actions">
                  {exists ? (
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy || !onSelectObject}
                      onClick={() => void selectTarget(entry)}
                    >
                      기존 화면 선택
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() => void exportEntry(entry)}
                  >
                    <Download size={14} />
                    대상 전체 원문 저장
                  </button>
                </div>
                {entry.reviews?.length ? (
                  <details>
                    <summary>검토한 외부 요청 {entry.reviews.length}개</summary>
                    {entry.reviews.map((review) => (
                      <section
                        className="ui-draft-recovery-candidate"
                        key={review.request.requestId}
                      >
                        <strong>{review.request.brief.prompt}</strong>
                        <p className="fine-print">
                          {new Date(review.reviewedAt).toLocaleString("ko-KR")}{" "}
                          · 요청 {review.request.requestId}
                        </p>
                        <button
                          className="secondary"
                          disabled={busy}
                          onClick={() =>
                            downloadRaw(
                              exportedUiReviewedRequest(review),
                              false,
                              "ui-generation-request.json",
                            )
                          }
                        >
                          검토한 전송문 저장
                        </button>
                        <UiExternalResultInput
                          key={review.request.requestId}
                          review={review}
                          fileLabel={`${entry.title || entry.objectId} 요청 ${review.request.requestId} 외부 결과 가져오기`}
                          disabled={
                            busy ||
                            !session.editable ||
                            entry.active?.status === "streaming"
                          }
                          onImport={(draft) => importExternal(entry, draft)}
                        />
                      </section>
                    ))}
                  </details>
                ) : null}
                {!list.length ? (
                  <p className="fine-print">
                    표시할 시안 결과가 없습니다. 남아 있는 요청·손상 원문은
                    내보내기로 보존할 수 있습니다.
                  </p>
                ) : null}
                {visibleItems.map((candidate) => {
                  const problems = candidateProblems(
                    entry,
                    candidate,
                    session.canvasId,
                  );
                  const restoredId =
                    recovered[`${entry.key}:${candidate.id}`] ??
                    candidate.adopted?.objectId;
                  const restoredExists =
                    restoredId &&
                    objects.some(
                      (object) =>
                        object.id === restoredId && object.kind === "ui-screen",
                    );
                  return (
                    <section
                      key={candidate.id}
                      className="ui-draft-recovery-candidate"
                      aria-label={`${candidate.name} 복구`}
                      data-ui-recovery-candidate={candidate.id}
                    >
                      <strong>{candidate.name}</strong>
                      <p>
                        {sourceLabel(candidate.source)} ·{" "}
                        {statusLabel(candidate.status)} ·{" "}
                        {Object.keys(candidate.screen.ui.elements).length}요소
                      </p>
                      <p className="fine-print">
                        {candidate.screen.viewport
                          ? `시연 기준 ${candidate.screen.viewport.width} × ${candidate.screen.viewport.height}px`
                          : "화면에 별도 viewport 없음"}
                        {candidate.adopted
                          ? " · 채택 기록 있음"
                          : " · 정식 적용 전 보존본"}
                      </p>
                      {problems.length ? (
                        <p className="field-error">
                          {problems.slice(0, 3).join("\n")}
                          <br />이 보존본은 원문 저장만 제공합니다.
                        </p>
                      ) : null}
                      {candidate.errors.length ? (
                        <details>
                          <summary>보존한 오류 기록</summary>
                          {candidate.errors.map((failure, index) => (
                            <p className="field-error" key={index}>
                              {failure}
                            </p>
                          ))}
                        </details>
                      ) : null}
                      <div className="ui-draft-recovery-actions">
                        {!exists && !problems.length && !restoredExists ? (
                          <button
                            type="button"
                            disabled={busy || !session.editable}
                            title={
                              !session.editable
                                ? "현재 문서의 편집 권한이 필요합니다"
                                : "원본과 보존 기록을 유지하고 새 UI 화면을 만듭니다"
                            }
                            onClick={() => void recover(entry, candidate)}
                          >
                            새 화면으로 복구
                          </button>
                        ) : null}
                        {restoredExists ? (
                          <button
                            type="button"
                            className="secondary"
                            disabled={busy || !onSelectObject}
                            onClick={() => void selectTarget(entry, restoredId)}
                          >
                            복구한 화면 선택
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className="secondary"
                          disabled={busy}
                          onClick={() =>
                            void exportEntry(entry, candidate.archiveId)
                          }
                        >
                          <Download size={14} />
                          초안·요청 원문 저장
                        </button>
                      </div>
                    </section>
                  );
                })}
                {list.length > visibleItems.length ? (
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      setItemLimits((previous) => ({
                        ...previous,
                        [entry.key]: (previous[entry.key] ?? 10) + 10,
                      }))
                    }
                  >
                    보관 목록 더 보기 ({visibleItems.length}/{list.length})
                  </button>
                ) : null}
                {entry.issues.map((issue, index) => (
                  <p className="field-error" key={index}>
                    {issue.message} · 호환되지 않거나 손상된 원문은 자동
                    복구하지 않습니다. 대상 전체 원문 저장을 사용하세요.
                  </p>
                ))}
              </details>
            );
          })}
          {filtered.length > limit ? (
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => setLimit((previous) => previous + 20)}
            >
              보존 대상 더 보기 ({limit}/{filtered.length})
            </button>
          ) : null}
          {loaded && entries.length && !filtered.length ? (
            <p className="fine-print">
              맞는 보존 대상이 없습니다. 화면 이름이나 ID로 다시 검색하세요.
            </p>
          ) : null}
        </>
      )}
      {error && allowed && stateCurrent ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
      {notice && allowed && stateCurrent ? (
        <p className="fine-print" role="status">
          {notice}
        </p>
      ) : null}
    </details>
  );
}
