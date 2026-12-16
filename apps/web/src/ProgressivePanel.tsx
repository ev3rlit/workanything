import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Play, Square, Plus, Download } from "lucide-react";
import { uiDataDiff } from "./uiDataDiff";
import { api, authScope } from "./api";
import {
  insertObject,
  type CanvasObject,
  type DocumentSession,
} from "./document";
import {
  desktopPersonalCall,
  hasDesktopPersonalStore,
  getPersonalTransfer,
  setPersonalTransfer,
} from "./personalStore";
import { ProgressiveFrame, createReplayHtml } from "./progressiveRenderer";
import {
  brokenConnections,
  createPlayer,
  prototypeFlowScreens,
  demoUiScreens,
  readScreen,
  prepareUiCatalogMigration,
  screenData,
  UI_COMPONENTS,
  UI_CATALOG,
  supportedUiCatalog,
  validateScreen,
  type UiElement,
  type UiPlayer,
  type UiScreen,
  type UiCatalogMigration,
} from "./progressiveUi";
import { UiStreamRun, type UiChunk } from "./progressiveStream";
import {
  fixedUiStream,
  restoreUiDraft,
  saveUiDraft,
  saveEditedUiDraft,
  clearUiDraft,
  clearUiGenerationInput,
  uiLocalKey,
  uiLocalSnapshot,
  uiLocalSubscribe,
  updateUiLocal,
  requestUiTool,
  type UiDraft,
  createUiGenerationInput,
  saveUiGenerationInput,
  restoreUiGenerationInput,
  archiveUiDraft,
  listUiDrafts,
  restoreArchivedUiDraft,
  markUiDraftAdopted,
  deleteUiDraftArchive,
  exportUiDraftRecovery,
  registerUiDraftTarget,
  renameUiDraftArchive,
  saveUiCompareSelection,
  restoreUiCompareSelection,
  saveUiReviewedRequest,
  listUiReviewedRequests,
  deleteUiReviewedRequest,
  type UiReviewedRequest,
  type UiAlternativeV1,
  type UiGenerationInput,
} from "./progressiveSession";
import "./progressive-panel.css";
import { validDesign } from "./progressivePresentation";
import { ScreenStyleControls, ElementStyleControls } from "./UiStyleControls";
import UiGenerationComposer, {
  type UiGenerationPrepared,
} from "./UiGenerationComposer";
import {
  buildUiGenerationRequest,
  serializeUiGenerationPrompt,
  uiGenerationSourceScreen,
  uiGenerationScreenHash,
  type UiGenerationConnection,
  type UiGenerationRequestSnapshot,
} from "./uiGenerationContext";
import {
  requireSupportedUiDesignContext,
  readUiDesignContext,
} from "./uiDesignContext";
import {
  copyUiDraftObject,
  sameUiContext,
  uiDraftCandidate,
  uiRequestContextProblems,
  uiDraftDesignContextProposal,
} from "./uiDraftApplication";
import {
  createUiScopedChange,
  assessUiScopedChange,
  type UiApplyOperation,
} from "./uiScopedChanges";
import UiAlternativeCompare from "./UiAlternativeCompare";
import UiQualityReview from "./UiQualityReview";
import UiScopedChangeReview from "./UiScopedChangeReview";
import UiFlowEditor from "./UiFlowEditor";
import UiPrototypePlayer from "./UiPrototypePlayer";
import UiExternalResultInput from "./UiExternalResultInput";
import {
  uiGenerationRunOptions as streamOptions,
  exportedUiReviewedRequest,
} from "./uiExternalGeneration";

const failureText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
function useUiLocal(key: string) {
  return useSyncExternalStore(
    (cb) => uiLocalSubscribe(key, cb),
    () => uiLocalSnapshot(key),
  );
}
function download(name: string, value: string, type = "application/json") {
  const url = URL.createObjectURL(new Blob([value], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export { uiDataDiff } from "./uiDataDiff";

export function ProgressiveContent({
  object,
  session,
  editing,
  selected,
  onSelectObject,
}: {
  object: CanvasObject;
  session: DocumentSession;
  selected: boolean;
  editing: boolean;
  onSelectObject?: () => void;
}) {
  const key = uiLocalKey(session, object.id),
    local = useUiLocal(key);
  const screen = readScreen(object);
  if (!screen)
    return (
      <div className="object-error">
        UI Spec을 읽을 수 없습니다. 속성에서 원문을 복구하세요.
      </div>
    );
  const errors = validateScreen(screen);
  if (errors.length)
    return (
      <div className="object-error" role="alert" inert={!editing}>
        <strong>UI 화면을 복구하세요</strong>
        <p>{errors[0]}</p>
        <button
          onClick={() =>
            download(
              "ui-screen-original.json",
              JSON.stringify(object.data, null, 2),
            )
          }
        >
          원문 보존
        </button>
      </div>
    );
  const showingDraft =
    local.previewDraft !== false && !!local.draft?.screen.ui.root;
  const receivedDraft =
    showingDraft && local.draft!.events.some((event) => event.patches > 0);
  const preview = showingDraft ? local.draft!.screen : screen;
  return (
    <div
      className="pui-canvas-content"
      data-ui-mode={selected ? local.mode : "canvas"}
    >
      <ProgressiveFrame
        screen={preview}
        mode={selected ? local.mode : "canvas"}
        runId={receivedDraft ? local.draft?.runId : undefined}
        selectedElement={local.selected}
        onSelect={(id) => {
          if (!selected) onSelectObject?.();
          updateUiLocal(key, { selected: id });
        }}
        onRendered={(info) => {
          const state = uiLocalSnapshot(key),
            draft = state.draft;
          if (
            state.previewDraft !== false &&
            draft?.screen.ui.root &&
            draft.events.some((event) => event.patches > 0) &&
            info?.runId === draft.runId
          )
            window.dispatchEvent(
              new CustomEvent("workanything:ui-rendered", {
                detail: { ...info, runId: draft.runId, objectId: object.id },
              }),
            );
        }}
      />
      {!selected || local.mode === "canvas" ? (
        <div
          className="pui-canvas-hit-area"
          aria-label="UI 화면 선택 및 배치"
        />
      ) : null}
      {local.draft ? (
        <span className="pui-draft-mark">
          개인 초안 ·{" "}
          {local.draft.status === "streaming"
            ? "수신 중"
            : local.draft.status === "ready"
              ? "적용 전"
              : "보존됨"}
        </span>
      ) : null}
    </div>
  );
}

function JsonEditor({
  screen,
  readOnly,
  onApply,
}: {
  screen: UiScreen;
  readOnly: boolean;
  onApply: (next: UiScreen) => void;
}) {
  const current = JSON.stringify(screen, null, 2);
  const [base, setBase] = useState(current),
    [text, setText] = useState(current),
    [error, setError] = useState("");
  const stale = base !== current && text !== current;
  useEffect(() => {
    if (text === base) {
      setText(current);
      setBase(current);
    }
  }, [current]);
  return (
    <details className="pui-json">
      <summary>UI Spec JSON 편집</summary>
      <textarea
        aria-label="UI Spec JSON"
        value={text}
        onChange={(e) => setText(e.target.value)}
        readOnly={readOnly}
        spellCheck={false}
      />
      <div className="pui-actions">
        <button
          disabled={readOnly || stale}
          onClick={() => {
            try {
              const value = JSON.parse(text);
              const errors = validateScreen(value);
              if (value.screenId !== screen.screenId)
                errors.push("화면 ID는 유지하세요.");
              if (errors.length) throw Error(errors.join("\n"));
              onApply(value);
              setBase(text);
              setError("");
            } catch (e) {
              setError(failureText(e));
            }
          }}
        >
          JSON 적용
        </button>
        <button
          className="secondary"
          onClick={() => {
            setText(current);
            setBase(current);
            setError("");
          }}
        >
          최신 값 불러오기
        </button>
      </div>
      {stale ? (
        <p className="field-error">
          다른 변경이 있습니다. 초안을 복사한 뒤 최신 값을 불러오세요.
        </p>
      ) : null}
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
    </details>
  );
}

const defaultProps: Record<string, Record<string, unknown>> = {
  Stack: { direction: "vertical", gap: 16 },
  Grid: { columns: 2, gap: 16 },
  Heading: { text: "제목", level: 2 },
  Text: { text: "내용을 입력하세요" },
  Card: { title: "새 카드", description: "설명을 입력하세요" },
  Separator: {},
  Button: { label: "새 버튼" },
  Input: { name: "input", label: "입력" },
  Textarea: { name: "message", label: "메모" },
  Select: { name: "choice", label: "선택", options: ["첫 번째", "두 번째"] },
  Checkbox: { name: "agree", label: "동의합니다" },
  Badge: { text: "새 항목" },
  Table: { columns: ["이름", "상태"], rows: [["새 작업", "진행 중"]] },
  Tabs: { tabs: ["개요", "상세"] },
  Dialog: { title: "확인" },
  Image: { assetId: "image" },
  Skeleton: { height: 32 },
};

type CatalogBackup = {
  format: "workanything.progressive-ui.catalog-backup.v1";
  objectId: string;
  canvasId: string;
  savedAt: string;
  data: CanvasObject["data"];
};

type ProgressivePanelProps = {
  object: CanvasObject;
  session: DocumentSession;
  onSelectObject?: (id: string) => void;
};
export default function ProgressivePanel(props: ProgressivePanelProps) {
  return (
    <ProgressivePanelBody
      key={uiLocalKey(props.session, props.object.id)}
      {...props}
    />
  );
}
function ProgressivePanelBody({
  object,
  session,
  onSelectObject,
}: ProgressivePanelProps) {
  const state = useSyncExternalStore(session.subscribe, session.snapshot);
  const key = uiLocalKey(session, object.id),
    local = useUiLocal(key),
    canonical = readScreen(object);
  const screen =
    local.draft &&
    local.previewDraft !== false &&
    local.draft.status !== "streaming" &&
    local.draft.screen.ui.root
      ? local.draft.screen
      : canonical;
  const [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const styleSection = useRef<HTMLDetailsElement>(null),
    generationSection = useRef<HTMLDetailsElement>(null),
    changeReviewSection = useRef<HTMLDivElement>(null),
    elementSection = useRef<HTMLDivElement>(null),
    panelSection = useRef<HTMLElement>(null),
    handledTool = useRef("");
  const [player, setPlayer] = useState<UiPlayer | null>(null),
    [component, setComponent] = useState("Text");
  const [migration, setMigration] = useState<{
      plan: UiCatalogMigration;
      originalData: CanvasObject["data"];
    } | null>(null),
    [catalogBackup, setCatalogBackup] = useState<CatalogBackup | null>(null),
    [migrationSaving, setMigrationSaving] = useState(false);
  const migrationApplying = useRef(false);
  const catalogBackupKey = `pui-migration.${authScope(session.auth)}.${object.id}.${session.canvasId}`;
  const activeCatalogKey = useRef(catalogBackupKey);
  activeCatalogKey.current = catalogBackupKey;
  const [defaultInput] = useState(createUiGenerationInput),
    [prepared, setPrepared] = useState<
      | (Omit<UiGenerationPrepared, "stale"> & { input: UiGenerationInput })
      | undefined
    >(),
    [archives, setArchives] = useState<UiAlternativeV1[]>([]),
    [starting, setStarting] = useState(false),
    [restoring, setRestoring] = useState(false),
    [applying, setApplying] = useState(false),
    [lastCreated, setLastCreated] = useState<CanvasObject | undefined>(),
    [adoptionPending, setAdoptionPending] = useState<
      | {
          runId: string;
          alternativeId: string;
          marker: {
            objectId: string;
            submittedRevision: string | null;
            adoptedAt: string;
          };
        }
      | undefined
    >(),
    [externalRequests, setExternalRequests] = useState<UiReviewedRequest[]>([]),
    [externalRequestId, setExternalRequestId] = useState(""),
    [profiles, setProfiles] = useState<
      {
        id: string;
        label: string;
        model: string;
        capability: string;
        transport?: UiGenerationConnection["transport"];
        profileVersion?: string;
      }[]
    >([]),
    [profile, setProfile] = useState("");
  const generationInput = local.generationInput ?? defaultInput;
  const viewingDifferentDraft =
    !!local.draft?.screen.ui.root &&
    local.previewDraft !== false &&
    local.draft.status !== "streaming" &&
    !sameUiContext(local.draft.screen, canonical);
  const availableDraftSource =
    local.draft?.request &&
    local.draft.status !== "streaming" &&
    local.draft.screen.ui.root
      ? local.draft
      : undefined;
  const generationDraft =
    local.previewDraft !== false ? availableDraftSource : undefined;
  const generationScreen = generationDraft?.screen ?? canonical;
  const sourceDesignContext =
    generationDraft?.request?.proposedDesignContext ??
    generationDraft?.request?.source?.designContext ??
    generationDraft?.request?.base.designContext;
  const generationObject: CanvasObject = generationDraft
    ? {
        ...object,
        data: {
          ...object.data,
          ...screenData(generationDraft.screen),
          designContext: sourceDesignContext,
        },
      }
    : object;
  const selectedExternalRequest = externalRequests.find(
    (value) => value.request.requestId === externalRequestId,
  );
  const startingRef = useRef(false),
    startEpoch = useRef(0);
  const applyingRef = useRef(false);
  const restoringRef = useRef(false);
  const selectedProfile = profiles.find((value) => value.id === profile);
  const connection: UiGenerationConnection =
    selectedProfile && hasDesktopPersonalStore()
      ? {
          source: "model",
          profileId: selectedProfile.id,
          label: selectedProfile.label,
          model: selectedProfile.model,
          capability:
            selectedProfile.capability === "final-only"
              ? "final-only"
              : "patch-stream",
          transport: selectedProfile.transport,
          profileVersion: selectedProfile.profileVersion,
        }
      : { source: "file", capability: "final-only" };
  const runRef = useRef<UiStreamRun | null>(null),
    abortRef = useRef<AbortController | null>(null),
    unsubscribe = useRef<(() => void) | null>(null),
    draftRef = useRef<UiDraft | null>(null),
    finishRun = useRef<(() => void) | null>(null);
  const frameTask = useRef<number>(0),
    live = useRef(true);
  const screens = state.objects
    .map((value) =>
      value.id === object.id && screen ? screen : readScreen(value),
    )
    .filter((s): s is UiScreen => !!s);
  const flowScreens = useMemo(() => {
    if (!screen) return [];
    const ids = new Set([screen.screenId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const item of screens)
        for (const link of Object.values(item.interactions)) {
          if (
            link.action.type !== "navigate" &&
            link.action.type !== "openOverlay"
          )
            continue;
          const target = link.action.screenId;
          if (
            (ids.has(item.screenId) || ids.has(target)) &&
            (!ids.has(item.screenId) || !ids.has(target))
          ) {
            ids.add(item.screenId);
            ids.add(target);
            changed = true;
          }
        }
    }
    return screens.filter((item) => ids.has(item.screenId));
  }, [state.objects, screen]);
  const selectedElement = screen?.ui.elements[local.selected ?? ""];
  const running = local.draft?.status === "streaming",
    editable =
      session.editable && !running && !starting && !applying && !restoring;
  const errors = screen
    ? validateScreen(screen)
    : ["UI Spec을 읽을 수 없습니다."];
  const generationErrors = generationScreen
    ? validateScreen(generationScreen)
    : ["생성의 기준 화면을 읽을 수 없습니다."];
  const requestTarget = {
    canvasId: session.canvasId,
    objectId: object.id,
    screenId: canonical?.screenId ?? object.id,
  };
  const inputElementIds =
    generationInput.targetElementIds ??
    (local.selected ? [local.selected] : []);
  const requestElementIds =
    generationInput.scope === "elements" &&
    !inputElementIds.length &&
    generationScreen
      ? [generationScreen.ui.root]
      : inputElementIds;
  const preparedProblems = prepared
    ? [
        ...uiRequestContextProblems(
          prepared.request,
          state.objects,
          session.canvasId,
          object.id,
          prepared.request.source
            ? {
                compareScreen: false,
                compareContext: false,
                sourceScreen: generationDraft?.screen,
              }
            : {},
        ),
        ...((prepared.request.source?.runId ?? null) !==
          (generationDraft?.runId ?? null) ||
        (prepared.request.source &&
          generationDraft &&
          uiGenerationScreenHash(generationDraft.screen) !==
            prepared.request.source.screenSha256)
          ? ["생성 기준 초안이 바뀌었습니다."]
          : []),
        ...(!sameUiContext(prepared.input, generationInput)
          ? ["요청 입력이 변경되었습니다."]
          : []),
        ...(!sameUiContext(
          prepared.request.target.elementIds,
          requestElementIds,
        )
          ? ["선택한 요소가 변경되었습니다."]
          : []),
        ...(prepared.request.connection.source === "model" &&
        !sameUiContext(prepared.request.connection, connection)
          ? ["선택한 모델 연결이 변경되었습니다."]
          : []),
      ]
    : [];
  const preparedStale = preparedProblems.length > 0;
  const draftProblems = local.draft?.request
    ? uiRequestContextProblems(
        local.draft.request,
        state.objects,
        session.canvasId,
        object.id,
        local.draft.manualInteractions && !local.draft.request.source
          ? {}
          : {
              compareScreen:
                !local.draft.request.source &&
                ["screen", "new-screen"].includes(
                  local.draft.request.target.scope,
                ),
              compareContext:
                uiDraftDesignContextProposal(local.draft.request) !== undefined,
            },
      )
    : [];
  const contextStatus = readUiDesignContext(object.data.designContext);
  const captureRequest = (source: UiGenerationConnection["source"]) => {
    if (viewingDifferentDraft && !generationDraft)
      throw Error(
        "현재 개인 초안을 보고 있습니다. 이 초안을 적용하거나 새 사본으로 보존해 선택한 뒤 요청하세요. 정식 화면에서 다시 시작하려면 생성 기준을 정식 화면으로 전환하세요.",
      );
    const snapshot = session.snapshot();
    return buildUiGenerationRequest({
      requestId: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      objects: snapshot.objects,
      target: {
        canvasId: session.canvasId,
        objectId: object.id,
        scope: generationInput.scope,
        elementIds: requestElementIds,
      },
      revision: snapshot.revision || null,
      ...(generationDraft?.request
        ? {
            draftSource: {
              runId: generationDraft.runId,
              screen: generationDraft.screen,
              base: generationDraft.request.base,
              designContext: sourceDesignContext,
              designRuleAssets:
                generationDraft.request.source?.designRuleAssets ??
                generationDraft.request.base.designRuleAssets,
              ...(generationDraft.request.target.scope === "new-screen" ||
              generationDraft.request.source?.applyAsCopy
                ? { applyAsCopy: true as const }
                : {}),
            },
          }
        : {}),
      brief: generationInput.brief,
      ruleObjectIds: generationInput.ruleObjectIds,
      references: generationInput.references,
      connection:
        source === "model"
          ? connection
          : {
              source,
              capability: source === "fixture" ? "patch-stream" : "final-only",
            },
      resultCount: generationInput.requestedCount ?? 1,
    });
  };
  const reviewRequest = async (source = connection.source) => {
    if (!session.editable || running || starting || restoring || applying)
      throw Error("현재 화면의 편집 권한과 실행 상태를 확인하세요.");
    const epoch = startEpoch.current;
    const request = captureRequest(source),
      serializedCalls = Array.from(
        { length: request.resultCount },
        (_, index) => serializeUiGenerationPrompt(request, index + 1),
      ),
      serialized = serializedCalls[0];
    if (source === "file") {
      await registerUiDraftTarget(session, object, request.target.screenId);
      if (!live.current || epoch !== startEpoch.current || !session.editable)
        throw Error("요청을 검토하는 동안 문서·권한이 바뀌었습니다.");
      await saveUiReviewedRequest(
        key,
        request,
        serializedCalls.map((call) => call.prompt),
      );
      if (!live.current || epoch !== startEpoch.current) return;
      await refreshExternalRequests();
      if (!live.current || epoch !== startEpoch.current) return;
      setExternalRequestId(request.requestId);
    }
    setPrepared({
      request,
      serialized,
      serializedCalls,
      input: structuredClone(generationInput),
    });
  };
  const refreshArchives = async () => {
    const value = await listUiDrafts(key);
    if (live.current) setArchives(value);
  };
  const refreshExternalRequests = async () => {
    const value = await listUiReviewedRequests(key);
    if (live.current) setExternalRequests(value);
  };
  const migrationStale =
    !!migration &&
    (!canonical || JSON.stringify(canonical) !== migration.plan.baseCanonical);
  useEffect(() => {
    const request = local.toolRequest;
    if (request?.tool.startsWith("foundation-")) return;
    if (!request || request.id === handledTool.current || !screen) return;
    handledTool.current = request.id;
    updateUiLocal(key, { toolRequest: undefined });
    if (request.tool === "play") {
      if (running || starting || restoring || applying) {
        setError("현재 생성·복구·적용 처리를 마친 뒤 시연하세요.");
        return;
      }
      try {
        setPlayer(
          createPlayer(
            prototypeFlowScreens(screens, screen.screenId),
            screen.screenId,
          ),
        );
      } catch (e) {
        setError(failureText(e));
      }
      return;
    }
    if (request.tool === "style" && styleSection.current)
      styleSection.current.open = true;
    const section =
      request.tool === "generate"
        ? generationSection.current
        : request.tool === "style"
          ? selectedElement
            ? elementSection.current
            : styleSection.current
          : panelSection.current;
    if (section instanceof HTMLDetailsElement) section.open = true;
    section?.scrollIntoView({ block: "nearest" });
    section?.focus({ preventScroll: true });
  }, [local.toolRequest?.id, screen?.screenId]);
  useEffect(() => {
    let active = true;
    setMigration(null);
    setCatalogBackup(null);
    setMigrationSaving(false);
    void getPersonalTransfer<CatalogBackup>(catalogBackupKey)
      .then((saved) => {
        if (
          active &&
          saved?.format === "workanything.progressive-ui.catalog-backup.v1" &&
          saved.objectId === object.id &&
          saved.canvasId === session.canvasId &&
          saved.data &&
          typeof saved.data === "object" &&
          !Array.isArray(saved.data)
        )
          setCatalogBackup((current) => current ?? saved);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [catalogBackupKey]);
  const withError = async (work: () => void | Promise<void>) => {
    setError("");
    try {
      await work();
    } catch (e) {
      if (live.current) setError(failureText(e));
    }
  };
  const stop = () => {
    startEpoch.current++;
    const run = runRef.current;
    abortRef.current?.abort();
    unsubscribe.current?.();
    unsubscribe.current = null;
    if (run) {
      cancelAnimationFrame(frameTask.current);
      run.cancel();
      if (draftRef.current) {
        const draft = {
          ...draftRef.current,
          status: run.status,
          screen: run.screen,
          capability: run.capability,
          errors: [...run.errors],
          events: [...run.events],
        };
        draftRef.current = draft;
        void saveUiDraft(key, draft).catch(() => {});
      }
      if (hasDesktopPersonalStore())
        void desktopPersonalCall("progressiveStop", { runId: run.runId }).catch(
          () => {},
        );
    }
    runRef.current = null;
    finishRun.current?.();
    finishRun.current = null;
  };
  useEffect(() => {
    live.current = true;
    void Promise.all([
      registerUiDraftTarget(session, object, canonical?.screenId ?? object.id),
      restoreUiDraft(key, canonical?.screenId ?? object.id, requestTarget),
      restoreUiGenerationInput(key),
      restoreUiCompareSelection(key),
      refreshExternalRequests(),
    ])
      .then(refreshArchives)
      .catch((e) => {
        if (live.current) setError(failureText(e));
      });
    return () => {
      live.current = false;
      cancelAnimationFrame(frameTask.current);
      stop();
      updateUiLocal(key, { mode: "canvas" });
    };
  }, [key]);
  useEffect(() => {
    if (!session.editable || !state.objects.some((o) => o.id === object.id))
      stop();
  }, [
    state.role,
    state.connection,
    state.objects.some((o) => o.id === object.id),
  ]);
  async function loadProfiles() {
    const value = await desktopPersonalCall<{
      profiles: {
        id: string;
        label: string;
        model: string;
        capability: string;
        transport?: UiGenerationConnection["transport"];
        profileVersion?: string;
      }[];
    }>("progressiveProfiles");
    setProfiles(value.profiles);
    setProfile((old) => (value.profiles.some((p) => p.id === old) ? old : ""));
  }
  const edit = (next: UiScreen) => {
    if (
      !screen ||
      !session.editable ||
      restoringRef.current ||
      uiLocalSnapshot(key).draft?.status === "streaming"
    )
      throw Error(
        "대상 화면·편집 권한·생성 상태가 바뀌어 반영하지 못했습니다. 입력을 보존했습니다.",
      );
    const invalid = validateScreen(next);
    if (invalid.length) throw Error(invalid.join("\n"));
    if (local.draft && local.previewDraft !== false) {
      if (
        uiLocalSnapshot(key).draft !== local.draft ||
        adoptionPending?.runId === local.draft.runId
      )
        throw Error(
          "초안 또는 채택 기록이 변경되었습니다. 현재 초안을 다시 확인하세요. 입력은 보존했습니다.",
        );
      const draft = {
        ...local.draft,
        screen: next,
        status: "ready" as const,
        errors: [],
      };
      draftRef.current = draft;
      void saveEditedUiDraft(key, next, local.draft.runId).catch((e) => {
        if (live.current) setError(failureText(e));
      });
      return;
    }
    session.undoManager.stopCapturing();
    session.update(object.id, {
      data: uiDataDiff(screenData(screen), screenData(next)),
    });
    session.undoManager.stopCapturing();
  };
  const reviewCatalog = () => {
    if (!canonical || !session.editable || running || screen !== canonical)
      throw Error(
        "원본 화면으로 돌아온 뒤 편집 권한으로 카탈로그를 검토하세요.",
      );
    setMigration({
      plan: prepareUiCatalogMigration(canonical),
      originalData: structuredClone(object.data),
    });
  };
  const applyCatalog = async () => {
    if (!migration || migrationApplying.current) return;
    migrationApplying.current = true;
    setMigrationSaving(true);
    try {
      await session.flushLocal();
      const currentTarget = () => {
        if (!live.current || activeCatalogKey.current !== catalogBackupKey)
          throw Error(
            "검토 창이나 대상 문서가 변경되어 적용을 중단했습니다. 원문은 보존됩니다.",
          );
        const localNow = uiLocalSnapshot(key);
        if (
          !session.editable ||
          localNow.draft?.status === "streaming" ||
          (localNow.draft && localNow.previewDraft !== false)
        )
          throw Error(
            "편집 권한과 원본 화면을 확인한 뒤 다시 검토하세요. 보존 원문은 유지됩니다.",
          );
        const current = session.snapshot(),
          target = current.objects.find((o) => o.id === object.id),
          nextCanonical = target && readScreen(target);
        if (
          !target ||
          !nextCanonical ||
          JSON.stringify(nextCanonical) !== migration.plan.baseCanonical
        )
          throw Error(
            "검토 중 대상 화면이 변경되거나 삭제되었습니다. 최신 원문으로 다시 검토하세요.",
          );
        if (
          !session.personal &&
          (current.connection !== "online" || current.pending)
        )
          throw Error("팀 문서 동기화가 끝난 뒤 카탈로그를 다시 적용하세요.");
        return { current, target, nextCanonical };
      };
      currentTarget();
      const backup: CatalogBackup = {
        format: "workanything.progressive-ui.catalog-backup.v1",
        objectId: object.id,
        canvasId: session.canvasId,
        savedAt: new Date().toISOString(),
        data: structuredClone(migration.originalData),
      };
      // Back up before committing, and check again after the asynchronous private write.
      await setPersonalTransfer(catalogBackupKey, backup);
      const { current, target, nextCanonical } = currentTarget();
      setCatalogBackup(backup);
      prepareUiCatalogMigration(nextCanonical);
      if (session.personal && !hasDesktopPersonalStore()) {
        session.undoManager.stopCapturing();
        session.update(object.id, {
          data: { progressiveUi: { catalog: { version: UI_CATALOG.version } } },
        });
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
            expectedRevision: current.revision,
            operations: [
              {
                type: "patch",
                id: object.id,
                changes: {
                  data: {
                    ...target.data,
                    progressiveUi: {
                      ...(target.data.progressiveUi as Record<string, unknown>),
                      catalog: {
                        ...nextCanonical.catalog,
                        version: UI_CATALOG.version,
                      },
                    },
                  },
                },
              },
            ],
          },
        );
        if (session.personal) await session.refreshPersonal();
      }
      setMigration(null);
      setNotice(
        "검토한 카탈로그 버전을 적용했습니다. 실행 취소로 이전 원문을 복구할 수 있고, 적용 전 원문은 이 기기에 보존했습니다.",
      );
    } finally {
      migrationApplying.current = false;
      if (live.current && activeCatalogKey.current === catalogBackupKey)
        setMigrationSaving(false);
    }
  };
  const publish = (immediate = false) => {
    const run = runRef.current,
      previous = draftRef.current;
    if (!run || !previous) return;
    const commit = () => {
      frameTask.current = 0;
      if (!live.current || runRef.current !== run) return;
      const draft = {
        ...previous,
        screen: structuredClone(run.screen),
        status: run.status,
        capability: run.capability,
        events: [...run.events],
        errors: [...run.errors],
      };
      draftRef.current = draft;
      void saveUiDraft(key, draft).catch(() => {});
    };
    cancelAnimationFrame(frameTask.current);
    if (immediate) commit();
    else frameTask.current = requestAnimationFrame(commit);
  };
  const appendOutput = (text: string, fileName?: string) => {
    const draft = draftRef.current;
    if (!draft || !text) return;
    const next = (draft.rawOutput?.text ?? "") + text;
    const overflow = new TextEncoder().encode(next).length > 900_000;
    draftRef.current = {
      ...draft,
      rawOutput: {
        text: overflow ? (draft.rawOutput?.text ?? "") : next,
        ...(fileName ? { fileName } : {}),
        ...(overflow || draft.rawOutput?.truncated ? { truncated: true } : {}),
      },
    };
  };
  const requireActiveRequest = (
    request: UiGenerationRequestSnapshot,
    epoch: number,
    checkSource = true,
  ) => {
    if (!live.current || epoch !== startEpoch.current || !session.editable)
      throw Error(
        "문서·권한·실행 상태가 바뀌어 시작하지 않았습니다. 보존 초안을 확인하세요.",
      );
    const problems = uiRequestContextProblems(
      request,
      session.snapshot().objects,
      session.canvasId,
      object.id,
      request.source ? { compareScreen: false, compareContext: false } : {},
    );
    if (request.source && checkSource) {
      const currentDraft = uiLocalSnapshot(key).draft;
      if (
        !currentDraft ||
        currentDraft.runId !== request.source.runId ||
        uiGenerationScreenHash(currentDraft.screen) !==
          request.source.screenSha256
      )
        problems.push("검토한 생성 기준 초안이 변경되었습니다.");
    }
    if (problems.length)
      throw Error(
        problems.join("\n") + " 새 기준으로 전송 내용을 다시 검토하세요.",
      );
  };
  async function generate(source: "fixture" | "model") {
    if (
      !canonical ||
      !session.editable ||
      startingRef.current ||
      restoringRef.current ||
      applyingRef.current ||
      running ||
      adoptionPending
    )
      return;
    if (generationErrors.length) throw Error(generationErrors.join("\n"));
    if (
      source === "model" &&
      (!prepared ||
        preparedStale ||
        prepared.request.connection.source !== "model")
    )
      throw Error("모델과 보낼 자료를 선택한 뒤 전송 내용을 먼저 검토하세요.");
    const request =
      source === "model" ? prepared!.request : captureRequest("fixture");
    const calls =
      source === "model"
        ? (prepared!.serializedCalls ?? [prepared!.serialized])
        : [serializeUiGenerationPrompt(request)];
    if (source === "model" && calls.length !== request.resultCount)
      throw Error("시안별 전송 내용을 모두 다시 검토하세요.");
    stop();
    const epoch = startEpoch.current;
    startingRef.current = true;
    setStarting(true);
    try {
      for (let variantIndex = 1; variantIndex <= calls.length; variantIndex++) {
        if (!live.current || epoch !== startEpoch.current) break;
        setStarting(true);
        const serialized = calls[variantIndex - 1];
        await archiveUiDraft(key, { target: requestTarget });
        requireActiveRequest(request, epoch, variantIndex === 1);
        await refreshArchives();
        requireActiveRequest(request, epoch, variantIndex === 1);
        const run = new UiStreamRun(
          crypto.randomUUID(),
          uiGenerationSourceScreen(request),
          request.connection.capability,
          streamOptions(request),
        );
        const abort = new AbortController();
        runRef.current = run;
        abortRef.current = abort;
        draftRef.current = {
          runId: run.runId,
          screen: run.screen,
          baseRevision: request.base.revision ?? "",
          baseScreen: JSON.stringify(request.base.screen),
          request,
          requestPrompt: serialized.prompt,
          variantIndex,
          source,
          capability: run.capability,
          status: "streaming",
          errors: [],
          events: [],
          rawOutput: { text: "" },
        };
        updateUiLocal(key, { mode: "canvas", previewDraft: true });
        // Recoverability is established before any external process or request starts.
        await saveUiDraft(key, draftRef.current);
        requireActiveRequest(request, epoch, false);
        if (runRef.current !== run || abort.signal.aborted) return;
        setStarting(false);
        if (source === "fixture") {
          const reader = fixedUiStream(abort.signal).getReader();
          const decoder = new TextDecoder("utf-8", { fatal: true });
          let seq = 0;
          while (!abort.signal.aborted) {
            const value = await reader.read();
            if (runRef.current !== run) break;
            appendOutput(
              decoder.decode(value.value ?? new Uint8Array(), {
                stream: !value.done,
              }),
            );
            run.receiveBytes(
              run.runId,
              ++seq,
              value.value ?? new Uint8Array(),
              value.done,
            );
            publish(value.done || run.status !== "streaming");
            if (value.done || run.status !== "streaming") break;
          }
        } else {
          const bridge = (
            window as unknown as {
              workanythingPersonal?: {
                onProgressiveChunk?: (
                  callback: (chunk: UiChunk) => void,
                ) => () => void;
              };
            }
          ).workanythingPersonal;
          if (!bridge?.onProgressiveChunk)
            throw Error(
              "실제 모델은 Electron에서 연결하세요. 웹에서는 요청을 내보내고 외부 완성본을 가져올 수 있습니다.",
            );
          const completion = new Promise<void>((resolve) => {
            finishRun.current = resolve;
          });
          unsubscribe.current = bridge.onProgressiveChunk((chunk) => {
            if (runRef.current !== run || chunk.runId !== run.runId) return;
            appendOutput(chunk.text);
            run.receive(chunk);
            publish(chunk.done || run.status !== "streaming");
            if (run.status !== "streaming") {
              if (run.status === "error")
                void desktopPersonalCall("progressiveStop", {
                  runId: run.runId,
                }).catch(() => {});
              unsubscribe.current?.();
              unsubscribe.current = null;
              finishRun.current?.();
              finishRun.current = null;
            }
          });
          try {
            await desktopPersonalCall("progressiveStart", {
              runId: run.runId,
              profileId: request.connection.profileId,
              profileVersion: request.connection.profileVersion,
              prompt: serialized!.prompt,
              outputFormat:
                !request.source &&
                ["screen", "new-screen"].includes(request.target.scope)
                  ? "ui-spec"
                  : "ui-scoped-patches",
            });
            await completion;
          } catch (e) {
            if (
              runRef.current !== run ||
              abort.signal.aborted ||
              !live.current
            ) {
              void desktopPersonalCall("progressiveStop", {
                runId: run.runId,
              }).catch(() => {});
              return;
            }
            run.stopWithError(failureText(e));
            publish(true);
            unsubscribe.current?.();
            unsubscribe.current = null;
            finishRun.current?.();
            finishRun.current = null;
            runRef.current = null;
            throw e;
          }
        }
        if (runRef.current === run && draftRef.current) {
          publish(true);
          await saveUiDraft(key, draftRef.current);
          runRef.current = null;
        }
        if (
          run.status !== "ready" ||
          abort.signal.aborted ||
          epoch !== startEpoch.current
        )
          break;
        if (variantIndex < calls.length)
          setNotice(
            `시안 ${variantIndex}/${calls.length}을 보존하고 다음 검토한 요청을 실행합니다.`,
          );
      }
      if (live.current && epoch === startEpoch.current) await refreshArchives();
    } catch (e) {
      const run = runRef.current;
      if (run && epoch === startEpoch.current) {
        run.stopWithError(failureText(e));
        publish(true);
        if (draftRef.current)
          await saveUiDraft(key, draftRef.current).catch(() => {});
        unsubscribe.current?.();
        unsubscribe.current = null;
        finishRun.current?.();
        finishRun.current = null;
        if (source === "model")
          void desktopPersonalCall("progressiveStop", {
            runId: run.runId,
          }).catch(() => {});
        runRef.current = null;
      }
      throw e;
    } finally {
      startingRef.current = false;
      if (live.current) setStarting(false);
    }
  }
  async function importGeneratedDraft(draft: UiDraft) {
    if (
      startingRef.current ||
      restoringRef.current ||
      applyingRef.current ||
      running ||
      !session.editable ||
      adoptionPending
    )
      throw Error("현재 실행·적용 처리를 마친 뒤 완성본을 가져오세요.");
    const epoch = startEpoch.current;
    const requireScope = () => {
      if (
        !live.current ||
        epoch !== startEpoch.current ||
        !session.editable ||
        draft.request?.target.canvasId !== session.canvasId ||
        draft.request.target.objectId !== object.id
      )
        throw Error(
          "문서·대상·권한이 바뀌었습니다. 결과를 원래 검토 요청에서 다시 가져오세요.",
        );
    };
    startingRef.current = true;
    setStarting(true);
    try {
      requireScope();
      const reviews = await listUiReviewedRequests(key);
      const review = reviews.find(
        (value) => value.request.requestId === draft.request?.requestId,
      );
      if (
        !review ||
        !sameUiContext(review.request, draft.request) ||
        review.prompts[(draft.variantIndex ?? 1) - 1] !== draft.requestPrompt
      )
        throw Error(
          "검토한 외부 요청이 없거나 바뀌었습니다. 파일 원문을 보존하고 해당 요청을 선택하세요.",
        );
      requireScope();
      await archiveUiDraft(key, { target: requestTarget });
      requireScope();
      await saveUiDraft(key, draft);
      if (!live.current) return;
      draftRef.current = draft;
      updateUiLocal(key, { previewDraft: true });
      await refreshArchives();
      setNotice(
        "검토 당시 기준으로 외부 결과를 보존했습니다. 현재 문서와의 차이·충돌을 확인한 뒤 적용하세요.",
      );
    } finally {
      startingRef.current = false;
      if (live.current) setStarting(false);
    }
  }
  async function applyDraft(forceCopy = false) {
    const draft = uiLocalSnapshot(key).draft;
    if (
      !draft ||
      !session.editable ||
      draft.status === "streaming" ||
      startingRef.current ||
      restoringRef.current ||
      applyingRef.current ||
      adoptionPending?.runId === draft.runId
    )
      return;
    const asCopy =
      forceCopy ||
      draft.request?.target.scope === "new-screen" ||
      !!draft.request?.source?.applyAsCopy;
    if (!forceCopy && draft.request?.source) {
      const violations = createUiScopedChange(
        uiGenerationSourceScreen(draft.request),
        draft.screen,
        {
          requestId: draft.request.requestId,
          objectId: object.id,
          scope:
            draft.request.target.scope === "new-screen"
              ? "screen"
              : draft.request.target.scope,
          elementIds: draft.request.target.elementIds,
        },
      ).violations;
      if (violations.length) throw Error(violations.join("\n"));
    }
    const candidate = uiDraftCandidate(draft.screen, draft.request, {
      manualInteractions: draft.manualInteractions,
      allowScopedCopy: asCopy,
    });
    applyingRef.current = true;
    setApplying(true);
    try {
      const archived = await archiveUiDraft(key, { target: requestTarget });
      if (!archived)
        throw Error(
          "적용 전 초안을 보존하지 못했습니다. 원문 저장 후 다시 확인하세요.",
        );
      await session.flushLocal();
      if (
        !live.current ||
        !session.editable ||
        uiLocalSnapshot(key).draft !== draft
      )
        throw Error(
          "초안·문서·편집 권한이 바뀌어 적용하지 않았습니다. 초안을 보존했습니다.",
        );
      const current = session.snapshot(),
        objectNow = current.objects.find((o) => o.id === object.id),
        currentScreen = objectNow && readScreen(objectNow);
      if (!objectNow || !currentScreen)
        throw Error(
          "대상 화면이 삭제되었습니다. 이 문서의 개인 시안 초안에서 원문을 복구하세요.",
        );
      let operation: UiApplyOperation | undefined;
      let appliedScreen = candidate;
      const scoped =
        !!draft.request &&
        !(
          draft.manualInteractions &&
          !draft.request.source &&
          ["screen", "new-screen"].includes(draft.request.target.scope)
        );
      if (!asCopy) {
        const conflicts = draft.request
          ? uiRequestContextProblems(
              draft.request,
              current.objects,
              session.canvasId,
              object.id,
              scoped
                ? {
                    compareScreen:
                      !draft.request.source &&
                      ["screen", "new-screen"].includes(
                        draft.request.target.scope,
                      ),
                    compareContext:
                      uiDraftDesignContextProposal(draft.request) !== undefined,
                  }
                : {},
            )
          : !sameUiContext(currentScreen, JSON.parse(draft.baseScreen))
            ? ["대상 화면이 변경되었습니다."]
            : [];
        if (conflicts.length)
          throw Error(
            conflicts.join("\n") +
              " 초안을 보존했습니다. 새 화면 사본으로 보존하거나 최신 기준으로 다시 생성하세요.",
          );
      }
      if (
        !session.personal &&
        (current.pending || current.connection !== "online")
      )
        throw Error(
          "팀 문서의 동기화가 끝난 뒤 적용하세요. 초안은 개인 저장소에 보존됩니다.",
        );
      if (!asCopy && scoped && draft.request) {
        const proposal = createUiScopedChange(
          draft.request.base.screen as UiScreen,
          candidate,
          {
            requestId: draft.request.requestId,
            objectId: object.id,
            scope: draft.request.source
              ? "accumulated"
              : draft.request.target.scope === "new-screen"
                ? "screen"
                : draft.request.target.scope,
            elementIds: draft.request.source
              ? []
              : draft.request.target.elementIds,
          },
        );
        if (proposal.violations.length)
          throw Error(proposal.violations.join("\n"));
        const result = assessUiScopedChange(currentScreen, proposal.change);
        if (!result.screen || result.conflicts.length)
          throw Error(
            result.conflicts
              .map((value) => value.path + ": " + value.reason)
              .join("\n"),
          );
        appliedScreen = result.screen;
        operation = {
          type: "uiApply",
          id: object.id,
          change: proposal.change,
          ...(uiDraftDesignContextProposal(draft.request) !== undefined
            ? {
                designContext: {
                  before: structuredClone(
                    draft.request.base.designContext ?? null,
                  ),
                  after: structuredClone(
                    uiDraftDesignContextProposal(draft.request)!,
                  ),
                },
              }
            : {}),
        };
      }
      const metadata = requireSupportedUiDesignContext(
        uiDraftDesignContextProposal(draft.request) ??
          (asCopy && draft.request
            ? (draft.request.source?.designContext ??
              draft.request.base.designContext)
            : objectNow.data.designContext),
      );
      const nextData = {
        ...objectNow.data,
        ...screenData(appliedScreen),
        ...(metadata ? { designContext: metadata } : {}),
      };
      const copy = asCopy
        ? copyUiDraftObject(
            objectNow,
            candidate,
            metadata,
            Math.max(0, ...current.objects.map((o) => o.z)) + 1,
          )
        : undefined;
      if (session.personal && !hasDesktopPersonalStore()) {
        session.undoManager.stopCapturing();
        if (copy) session.add(copy);
        else
          session.update(object.id, {
            data: uiDataDiff(objectNow.data, nextData),
          });
        session.undoManager.stopCapturing();
        await session.flushLocal();
      } else {
        await api(
          "/canvases/" + session.canvasId + "/commands",
          session.auth.token,
          "POST",
          {
            protocolVersion: 1,
            schemaVersion: 1,
            idempotencyKey: crypto.randomUUID(),
            expectedRevision: current.revision,
            operations: copy
              ? [{ type: "create", object: copy }]
              : operation
                ? [operation]
                : [
                    {
                      type: "patch",
                      id: object.id,
                      changes: { data: nextData },
                    },
                  ],
          },
          session.auth.serverUrl,
        );
        if (session.personal) await session.refreshPersonal();
      }
      const marker = {
        objectId: copy?.id ?? object.id,
        submittedRevision: current.revision || null,
        adoptedAt: new Date().toISOString(),
      };
      if (live.current) {
        setAdoptionPending({
          runId: draft.runId,
          alternativeId: archived.alternativeId,
          marker,
        });
        setLastCreated(copy);
      }
      try {
        await markUiDraftAdopted(key, archived.alternativeId, marker);
        await clearUiDraft(key, draft.runId);
      } catch (e) {
        if (live.current) {
          setNotice(
            "정식 문서에 반영했지만 개인 채택 기록을 갱신하지 못했습니다. 같은 변경을 다시 적용하지 말고 저장 상태와 초안 원문을 확인하세요.",
          );
          setError(failureText(e));
        }
        return;
      }
      if (!live.current) return;
      setAdoptionPending(undefined);
      setLastCreated(copy);
      await refreshArchives();
      setNotice(
        copy
          ? "새 시안을 원본 오른쪽에 추가했습니다. 원본과 개인 초안을 보존했습니다."
          : "한 번의 변경으로 적용했습니다. 내 실행 취소로 되돌릴 수 있고 이전 초안은 보존 목록에 남았습니다.",
      );
    } finally {
      applyingRef.current = false;
      if (live.current) setApplying(false);
    }
  }
  async function importMarkdown({
    name,
    text,
  }: {
    name: string;
    text: string;
  }) {
    if (!live.current || !session.editable || startingRef.current || running)
      throw Error(
        "현재 문서의 편집 상태를 확인하세요. 선택한 원문은 보존했습니다.",
      );
    if (new TextEncoder().encode(text).length > 65_536)
      throw Error("디자인 문서는 65536바이트 이내로 가져오세요.");
    const current = session.snapshot(),
      id = crypto.randomUUID();
    const document: CanvasObject = {
      id,
      kind: "markdown",
      title: Array.from(name).slice(0, 1000).join(""),
      text,
      x: object.x - object.width - 48,
      y: object.y,
      width: 360,
      height: 280,
      z: Math.max(0, ...current.objects.map((o) => o.z)) + 1,
      color: "#ffffff",
      contentVersion: 1,
      data: {},
    };
    session.undoManager.stopCapturing();
    session.add(document);
    session.undoManager.stopCapturing();
    await session.flushLocal();
    return { objectId: id };
  }
  async function retryAdoptionRecord() {
    const pending = adoptionPending;
    if (!pending) return;
    await markUiDraftAdopted(key, pending.alternativeId, pending.marker);
    await clearUiDraft(key, pending.runId);
    if (!live.current) return;
    setAdoptionPending(undefined);
    await refreshArchives();
    setNotice("정식 문서를 다시 변경하지 않고 개인 채택 기록을 보존했습니다.");
  }
  async function restoreSavedDraft(id: string) {
    if (!editable || restoringRef.current) return;
    restoringRef.current = true;
    setRestoring(true);
    try {
      await restoreArchivedUiDraft(key, id, canonical?.screenId ?? object.id);
      if (live.current) {
        updateUiLocal(key, { previewDraft: true });
        await refreshArchives();
        setNotice(
          "보존한 초안을 다시 열었습니다. 기준과 변경 내용을 검토한 뒤 적용하세요.",
        );
      }
    } finally {
      restoringRef.current = false;
      if (live.current) setRestoring(false);
    }
  }
  async function reuseDraftRequest(request: UiGenerationRequestSnapshot) {
    const next: UiGenerationInput = {
      scope: request.target.scope,
      requestedCount: request.resultCount,
      targetElementIds: [...request.target.elementIds],
      brief: {
        ...structuredClone(request.brief),
        assumptions: [...request.brief.assumptions],
      },
      ...(request.proposedDesignContext !== undefined
        ? { ruleObjectIds: Object.keys(request.proposedDesignContext.rules) }
        : {}),
      references: Object.entries(request.references).map(([id, reference]) =>
        reference.kind === "markdown"
          ? {
              id,
              kind: "markdown",
              objectId: reference.objectId!,
              included: reference.included,
            }
          : {
              id,
              kind: "image",
              imageId: reference.imageId!,
              included: reference.included,
            },
      ),
    };
    await saveUiGenerationInput(key, next);
    if (live.current) {
      setPrepared(undefined);
      setNotice(
        "요청 입력을 복구했습니다. 모델 연결과 최신 자료를 확인한 뒤 전송 내용을 다시 검토하세요.",
      );
    }
  }
  if (!screen)
    return (
      <section className="inspector-section">
        <p role="alert">UI Spec 원문을 복구하세요.</p>
      </section>
    );

  return (
    <section
      ref={panelSection}
      tabIndex={-1}
      className="inspector-section pui-panel"
      aria-label="UI 화면 편집"
    >
      <h3>선택 화면 수정</h3>
      <p className="pui-target" title={object.title}>
        <strong>{object.title || "UI 화면"}</strong>
        {selectedElement ? (
          <span>
            {" "}
            / {selectedElement.type} ·{" "}
            {String(
              selectedElement.props.text ??
                selectedElement.props.label ??
                local.selected,
            )}
          </span>
        ) : null}
      </p>
      <p className="fine-print" role="status">
        {!session.editable ? "읽기 전용 · 화면을 수정할 권한이 없습니다. " : ""}
        {local.draft && local.previewDraft !== false
          ? "개인 초안 · 아직 정식 화면에 적용하지 않았습니다."
          : "정식 화면 · 저장 상태는 상단에서 확인하세요."}
      </p>
      <div className="pui-modes" aria-label="UI 편집 모드">
        {(
          [
            ["canvas", "배치"],
            ["edit", "편집"],
            ["connect", "연결"],
          ] as const
        ).map(([mode, label]) => (
          <button
            key={mode}
            className={local.mode === mode ? "active" : "secondary"}
            aria-pressed={local.mode === mode}
            disabled={running}
            onClick={() => updateUiLocal(key, { mode })}
          >
            {label}
          </button>
        ))}
        <button
          disabled={
            running || starting || restoring || applying || !!errors.length
          }
          onClick={() =>
            void withError(() =>
              setPlayer(
                createPlayer(
                  prototypeFlowScreens(screens, screen.screenId),
                  screen.screenId,
                ),
              ),
            )
          }
        >
          <Play size={14} /> Play
        </button>
      </div>
      <div className="pui-actions">
        <button
          className="secondary"
          onClick={() => requestUiTool(session, object.id, "style")}
        >
          시안 스타일
        </button>
        <button
          className="secondary"
          onClick={() => requestUiTool(session, object.id, "generate")}
        >
          생성·개인 초안
        </button>
      </div>
      <p className="fine-print">
        {local.mode === "canvas"
          ? "본문을 눌러 화면 전체를 선택·배치합니다."
          : local.mode === "edit"
            ? "화면 안 요소를 눌러 선택하세요. 실제 입력은 Play에서 합니다."
            : "출발 요소를 누르고 목적 화면과 동작을 연결하세요."}
      </p>
      <label className="field-label">
        화면 테마
        <select
          value={screen.theme}
          disabled={!editable || !!errors.length}
          onChange={(e) =>
            void withError(() =>
              edit({ ...screen, theme: e.target.value as "light" | "dark" }),
            )
          }
        >
          <option value="light">밝게</option>
          <option value="dark">어둡게</option>
        </select>
      </label>
      <details className="pui-json" ref={styleSection} tabIndex={-1}>
        <summary>시안 스타일·반응형·이미지</summary>
        <p className="fine-print">
          화면 전체의 기본값입니다. 앱 테마·캔버스 크기·편집기 줌과 별개로
          저장합니다.
        </p>
        <ScreenStyleControls
          key={screen.screenId}
          screen={screen}
          viewportFallback={{
            width: Math.round(object.width),
            height: Math.round(object.height),
          }}
          onChange={edit}
          disabled={!editable}
        />
        <details>
          <summary>고급 디자인 토큰 JSON</summary>
          <ElementProperties
            element={{
              type: "시안 디자인",
              props: { ...screen.design },
              children: [],
            }}
            label="시안 디자인 토큰"
            disabled={
              !editable || screen.catalog.version !== UI_CATALOG.version
            }
            onChange={(design) => {
              if (!validDesign(design))
                throw Error("시안 디자인 토큰 형식을 확인하세요");
              edit({ ...screen, design });
            }}
          />
        </details>
        <label className="field-label">
          시안 이미지 추가
          <input
            aria-label="시안 이미지 추가"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            disabled={
              !editable || screen.catalog.version !== UI_CATALOG.version
            }
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              void withError(async () => {
                if (file.size > 175_000)
                  throw Error(
                    "이미지는 175KB 이하의 PNG·JPEG·WebP를 사용하세요.",
                  );
                const src = await new Promise<string>((resolve, reject) => {
                  const reader = new FileReader();
                  reader.onload = () => resolve(String(reader.result));
                  reader.onerror = () =>
                    reject(Error("이미지를 읽지 못했습니다"));
                  reader.readAsDataURL(file);
                });
                const target = session
                  .snapshot()
                  .objects.find((item) => item.id === object.id);
                const latest = target ? readScreen(target) : null;
                if (!latest) throw Error("대상 화면이 없습니다");
                edit({
                  ...latest,
                  images: {
                    ...latest.images,
                    [`image-${crypto.randomUUID()}`]: { src, alt: file.name },
                  },
                });
              });
            }}
          />
        </label>
        <p className="fine-print">
          이미지를 등록한 뒤 Image 요소의 일반 입력에서 선택하세요. 이미지와
          스타일은 Spec·문서·독립 재생 HTML에 함께 보관됩니다.
        </p>
        {Object.entries(screen.images ?? {}).map(([id, asset]) => (
          <p className="fine-print" key={id}>
            {id} · {asset.alt}
          </p>
        ))}
      </details>
      <label>
        <input
          type="checkbox"
          checked={!!screen.start}
          disabled={!editable}
          onChange={(e) =>
            void withError(() => edit({ ...screen, start: e.target.checked }))
          }
        />{" "}
        흐름의 시작 화면
      </label>
      {local.mode === "edit" ? (
        <>
          <label className="field-label">
            선택 요소
            <select
              aria-label="UI 요소 선택"
              value={local.selected ?? ""}
              onChange={(e) => updateUiLocal(key, { selected: e.target.value })}
            >
              <option value="">요소를 선택하세요</option>
              {Object.entries(screen.ui.elements).map(([id, element]) => (
                <option key={id} value={id}>
                  {element.type} · {id}
                </option>
              ))}
            </select>
          </label>
          {selectedElement ? (
            <>
              <div ref={elementSection} tabIndex={-1}>
                <ElementStyleControls
                  key={`${screen.screenId}:${local.selected}`}
                  screen={screen}
                  elementId={local.selected!}
                  onChange={edit}
                  disabled={!editable}
                />
              </div>
              <details>
                <summary>고급 요소 JSON</summary>
                <ElementProperties
                  key={local.selected}
                  element={selectedElement}
                  disabled={!editable}
                  onChange={(props) => {
                    const next = structuredClone(screen);
                    next.ui.elements[local.selected!].props = props;
                    edit(next);
                  }}
                />
              </details>
            </>
          ) : null}
          <div className="pui-actions">
            <select
              aria-label="추가할 UI 컴포넌트"
              value={component}
              onChange={(e) => setComponent(e.target.value)}
            >
              {UI_COMPONENTS.map((type) => (
                <option key={type}>{type}</option>
              ))}
            </select>
            <button
              disabled={!editable}
              onClick={() =>
                void withError(() => {
                  const next = structuredClone(screen),
                    id = `element-${crypto.randomUUID()}`,
                    parent = next.ui.elements[local.selected ?? ""];
                  if (
                    component === "Image" &&
                    !Object.keys(screen.images ?? {}).length
                  )
                    throw Error("시안 이미지를 먼저 추가하세요.");
                  next.ui.elements[id] = {
                    type: component,
                    props:
                      component === "Image"
                        ? {
                            assetId: Object.keys(screen.images ?? {})[0],
                            fit: "cover",
                          }
                        : { ...defaultProps[component] },
                    children: [],
                  };
                  const container =
                    parent &&
                    ["Stack", "Grid", "Card", "Dialog", "Tabs"].includes(
                      parent.type,
                    )
                      ? parent
                      : next.ui.elements[next.ui.root];
                  if (
                    !container ||
                    !["Stack", "Grid", "Card", "Dialog", "Tabs"].includes(
                      container.type,
                    )
                  )
                    throw Error("먼저 컨테이너 요소를 선택하세요.");
                  container.children.push(id);
                  edit(next);
                  updateUiLocal(key, { selected: id });
                })
              }
            >
              <Plus size={14} /> 추가
            </button>
          </div>
        </>
      ) : null}
      {local.mode === "connect" ? (
        <UiFlowEditor
          key={
            local.previewDraft !== false
              ? (local.draft?.runId ?? "canonical")
              : "canonical"
          }
          screen={screen}
          screens={state.objects.flatMap((value) => {
            const valueScreen =
              value.id === object.id ? screen : readScreen(value);
            return valueScreen
              ? [
                  {
                    objectId: value.id,
                    title: value.title,
                    screen: valueScreen,
                  },
                ]
              : [];
          })}
          selectedElementId={local.selected}
          onSelectElement={(id) => updateUiLocal(key, { selected: id })}
          onSelectScreen={(id, elementId) => {
            updateUiLocal(uiLocalKey(session, id), {
              selected: elementId,
              mode: "connect",
            });
            onSelectObject?.(id);
          }}
          onChange={edit}
          disabled={!editable}
          privatePreview={!!local.draft && local.previewDraft !== false}
        />
      ) : null}
      {brokenConnections(screens).map((warning) => (
        <p key={warning} className="field-error">
          {warning}
        </p>
      ))}
      <details ref={generationSection} tabIndex={-1}>
        <summary>점진 생성 · 개인 초안</summary>
        <p className="fine-print">
          생성 중 변경은 나에게만 보입니다. 중단 후 수동 인수하거나 검토해
          적용하세요.
        </p>
        <label className="field-label">
          새 요청의 생성 기준
          <select
            aria-label="UI 생성 기준"
            value={generationDraft ? "draft" : "canonical"}
            disabled={!editable}
            onChange={(event) => {
              const draft = event.target.value === "draft";
              const basis = draft ? availableDraftSource?.screen : canonical;
              updateUiLocal(key, {
                previewDraft: draft,
                selected:
                  local.selected && basis?.ui.elements[local.selected]
                    ? local.selected
                    : undefined,
              });
              setPrepared(undefined);
            }}
          >
            <option value="canonical">정식 문서의 선택 화면</option>
            <option value="draft" disabled={!availableDraftSource}>
              현재 보이는 개인 초안
            </option>
          </select>
        </label>
        {generationDraft && generationErrors.length > 0 ? (
          <p role="status" className="field-error">
            미완성 초안은 생성 기준으로 쓸 수 없습니다. 초안을 보완하거나 위에서
            정식 문서의 선택 화면을 고르세요.
          </p>
        ) : generationDraft ? (
          <p className="fine-print">
            개인 초안의 수동 수정과 연결을 유지하며 이번 요청 범위만 바꿉니다.
            적용 전에는 원래 정식 화면부터 누적된 변경 전체를 따로 검토합니다.{" "}
            {generationDraft.request?.target.scope === "new-screen" ||
            generationDraft.request?.source?.applyAsCopy
              ? "이 초안은 새 화면 사본으로 추가합니다."
              : "동료의 무관한 변경은 보존하고 같은 값의 충돌은 적용을 멈춥니다."}
          </p>
        ) : (
          <p className="fine-print">
            정식 문서의 {object.title || "선택 화면"}을 생성 기준으로
            사용합니다.
          </p>
        )}
        {viewingDifferentDraft && !generationDraft ? (
          <div role="status">
            <p className="fine-print">
              이전 버전의 초안은 원래 요청 기준이 없어 직접 반복 생성할 수
              없습니다. 사본으로 보존해 선택하거나 정식 화면을 기준으로
              시작하세요.
            </p>
            <button
              className="secondary"
              disabled={!editable}
              onClick={() => {
                updateUiLocal(key, {
                  previewDraft: false,
                  selected: undefined,
                });
                setPrepared(undefined);
              }}
            >
              정식 화면을 생성 기준으로 보기
            </button>
          </div>
        ) : null}
        <UiGenerationComposer
          objects={state.objects}
          object={generationObject}
          revision={
            generationDraft?.request?.base.revision ?? state.revision ?? null
          }
          selectedElementId={local.selected}
          value={generationInput}
          onChange={(next) => {
            void saveUiGenerationInput(key, next).catch((e) => {
              if (live.current) setError(failureText(e));
            });
          }}
          disabled={!editable}
          connection={connection}
          prepared={
            prepared ? { ...prepared, stale: preparedStale } : undefined
          }
          onReview={() => reviewRequest()}
          onImportMarkdown={importMarkdown}
        />
        {prepared ? (
          <button
            className="secondary"
            disabled={preparedStale}
            onClick={() =>
              download(
                "ui-generation-request.json",
                JSON.stringify(
                  {
                    format: "workanything.ui-generation-export.v1",
                    prompts: prepared.serializedCalls?.map((call) => ({
                      prompt: call.prompt,
                      bytes: call.bytes,
                      payload: call.payload,
                    })),
                    prompt: prepared.serialized.prompt,
                    bytes: prepared.serialized.bytes,
                    payload: prepared.serialized.payload,
                  },
                  null,
                  2,
                ),
              )
            }
          >
            검토한 요청 저장
          </button>
        ) : null}
        {contextStatus.status === "unsupported" ||
        contextStatus.status === "invalid" ? (
          <p className="field-error" role="alert">
            디자인 규칙 참조를 해석할 수 없습니다. 원문을 보존하고 호환 버전을
            확인한 뒤 생성·적용하세요.
          </p>
        ) : null}
        {local.inputStorageError ? (
          <div role="alert">
            <p className="field-error">{local.inputStorageError}</p>
            <button
              className="secondary"
              onClick={() =>
                void withError(async () =>
                  download(
                    "ui-input-recovery.json",
                    JSON.stringify(await exportUiDraftRecovery(key), null, 2),
                  ),
                )
              }
            >
              개인 입력 원문 저장
            </button>
            <button
              className="secondary"
              disabled={running || starting || applying}
              onClick={() =>
                void withError(async () => {
                  await clearUiGenerationInput(key);
                  if (live.current) setPrepared(undefined);
                })
              }
            >
              보존한 입력 초기화
            </button>
            <p className="fine-print">
              초기화 전에 원문을 저장하세요. 이 화면의 개인 요청 입력만 삭제하며
              정식 문서는 유지합니다.
            </p>
          </div>
        ) : null}
        {hasDesktopPersonalStore() ? (
          <>
            <div className="pui-actions">
              <button
                className="secondary"
                disabled={!editable}
                onClick={() => void withError(loadProfiles)}
              >
                모델 목록 새로고침
              </button>
              <button
                className="secondary"
                disabled={!editable}
                onClick={() =>
                  void withError(async () => {
                    await desktopPersonalCall("registerAgentProfile");
                    await loadProfiles();
                  })
                }
              >
                모델 프로필 연결
              </button>
            </div>
            <label className="field-label">
              내 모델
              <select
                aria-label="UI 생성 모델"
                value={profile}
                disabled={!editable}
                onChange={(e) => setProfile(e.target.value)}
              >
                <option value="">모델을 선택하세요</option>
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label} ·{" "}
                    {p.capability === "final-only"
                      ? "완성본 수신"
                      : "패치 스트림"}
                  </option>
                ))}
              </select>
            </label>
            <button
              disabled={
                !editable ||
                !!adoptionPending ||
                !profile ||
                !!generationErrors.length ||
                !prepared ||
                preparedStale ||
                prepared.request.connection.source !== "model"
              }
              onClick={() => void withError(() => generate("model"))}
            >
              선택한 모델로 생성
            </button>
          </>
        ) : (
          <p className="fine-print">
            이 브라우저에서는 모델을 호출하지 않습니다. 검토한 요청을 외부
            CLI·플러그인에서 실행하고 완성본을 개인 초안으로 가져올 수 있습니다.
          </p>
        )}
        <div className="pui-actions">
          <button
            className="secondary"
            disabled={
              !editable || !!adoptionPending || !!generationErrors.length
            }
            onClick={() => void withError(() => generate("fixture"))}
          >
            고정 스트림 예제
          </button>
          {running || starting ? (
            <button
              className="secondary"
              onClick={() => {
                stop();
                setNotice(
                  "생성을 중단했습니다. 마지막 정상 초안과 이전 보존본을 확인하세요.",
                );
              }}
            >
              <Square size={13} /> 중단·수동 인수
            </button>
          ) : null}
        </div>
        <p className="fine-print">
          고정 예제는 송신원 동작 확인용이며 입력한 요구로 모델을 호출하지
          않습니다. 새 생성을 시작하면 이전 초안을 보존 목록에 남깁니다.
        </p>
        {starting ? (
          <p role="status">
            이전 초안과 검토한 요청을 개인 저장소에 보존하고 있습니다.
          </p>
        ) : null}
        <details>
          <summary>외부 도구의 요청·결과</summary>
          <p className="fine-print">
            외부 도구에 보낼 요청을 먼저 검토하세요. 요청 당시 기준은 이 기기에
            보존되며 재열기 후에도 같은 요청으로 결과를 가져올 수 있습니다.
          </p>
          <button
            className="secondary"
            disabled={!editable}
            onClick={() => void withError(() => reviewRequest("file"))}
          >
            외부 도구용 요청 검토
          </button>
          <label className="field-label">
            결과를 가져올 검토 요청
            <select
              aria-label="외부 결과의 검토 요청"
              value={externalRequestId}
              disabled={!editable}
              onChange={(event) => setExternalRequestId(event.target.value)}
            >
              <option value="">파일을 만든 요청을 선택하세요</option>
              {externalRequests.map((value) => (
                <option
                  key={value.request.requestId}
                  value={value.request.requestId}
                >
                  {new Date(value.reviewedAt).toLocaleString("ko-KR")} ·{" "}
                  {value.request.brief.prompt.slice(0, 60)} ·{" "}
                  {value.request.requestId.slice(0, 8)}
                </option>
              ))}
            </select>
          </label>
          {selectedExternalRequest ? (
            <>
              <p className="fine-print">
                기준 revision:{" "}
                {selectedExternalRequest.request.base.revision ?? "개인 저장"} ·
                요청 {selectedExternalRequest.request.requestId}
              </p>
              <button
                className="secondary"
                onClick={() =>
                  download(
                    "ui-generation-request.json",
                    JSON.stringify(
                      exportedUiReviewedRequest(selectedExternalRequest),
                      null,
                      2,
                    ),
                  )
                }
              >
                이 요청의 전송문 저장
              </button>
              <UiExternalResultInput
                key={selectedExternalRequest.request.requestId}
                review={selectedExternalRequest}
                disabled={!editable}
                onImport={importGeneratedDraft}
              />
              <details>
                <summary>선택 요청 관리</summary>
                <button
                  className="secondary"
                  onClick={() =>
                    download(
                      "ui-reviewed-request-private.json",
                      JSON.stringify(selectedExternalRequest, null, 2),
                    )
                  }
                >
                  개인 요청 원문 저장
                </button>
                <p className="fine-print">
                  개인 요청 원문에는 제외한 자료와 복구용 이미지가 포함될 수
                  있습니다. 모델에는 위의 검토한 전송 요청만 전달하세요.
                </p>
                <button
                  className="secondary"
                  disabled={!editable}
                  onClick={() =>
                    void withError(async () => {
                      await deleteUiReviewedRequest(
                        key,
                        selectedExternalRequest.request.requestId,
                      );
                      if (live.current) {
                        setExternalRequestId("");
                        await refreshExternalRequests();
                      }
                    })
                  }
                >
                  이 검토 요청 삭제
                </button>
                <p className="fine-print">
                  삭제 전 필요한 원문을 저장하세요. 이미 보존한 결과·정식 화면은
                  유지합니다.
                </p>
              </details>
            </>
          ) : null}
        </details>
        {local.draft ? (
          <div className="pui-draft" role="status">
            <strong>
              {local.draft.source === "fixture"
                ? "고정 스트림 fixture"
                : local.draft.source === "model"
                  ? "실제 모델 연결"
                  : "파일"}{" "}
              ·{" "}
              {local.draft.capability === "final-only"
                ? "완성본 수신"
                : "JSONL 패치 수신"}
            </strong>
            <p>
              {adoptionPending?.runId === local.draft.runId
                ? "정식 문서에 반영했습니다. 개인 채택 기록을 보존하는 중이거나 다시 저장해야 합니다."
                : draftProblems.length
                  ? "기준 화면·자료가 바뀌었습니다. 원문을 보존한 채 새 기준을 검토하세요."
                  : local.draft.status === "streaming"
                    ? local.draft.events.length || local.draft.rawOutput?.text
                      ? "실제 응답을 받아 화면을 조립하고 있습니다."
                      : "선택한 연결의 응답을 기다리고 있습니다."
                    : local.draft.status === "ready"
                      ? "검토할 준비가 됐습니다. 아직 정식 화면에 적용하지 않았습니다."
                      : local.draft.status === "canceled"
                        ? "생성을 중단했습니다. 마지막 정상 초안을 보존했습니다."
                        : "생성을 마치지 못했습니다. 마지막 정상 초안과 원문을 확인하세요."}
            </p>
            <details>
              <summary>수신 상세 기록</summary>
              <p>
                {local.draft.status} ·{" "}
                {Object.keys(local.draft.screen.ui.elements).length}요소 ·{" "}
                {local.draft.events.length}회 수신 반영
              </p>
              <p>기준 revision: {local.draft.baseRevision || "개인 문서"}</p>
              {local.draft.request ? (
                <p>
                  요청 {local.draft.request.requestId} ·{" "}
                  {local.draft.request.connection.label || local.draft.source}
                </p>
              ) : (
                <p>
                  기존 초안 · 원래 요청 자료와 연결 정보는 확인할 수 없습니다.
                </p>
              )}
              {local.draft.rawOutput ? (
                <>
                  {/^(?:\uFEFF)?[ \t\r\n]*```jsonl?[ \t]*\r?\n/.test(
                    local.draft.rawOutput.text,
                  ) ? (
                    <p>
                      외곽 JSON 코드펜스만 구분해 내부 내용을 검증합니다. 내부
                      JSON은 자동 복구하지 않으며 받은 원문은 그대로 보존합니다.
                    </p>
                  ) : null}
                  <button
                    className="secondary"
                    onClick={() =>
                      download(
                        local.draft!.rawOutput!.fileName ||
                          "ui-model-output.txt",
                        local.draft!.rawOutput!.text,
                        "text/plain;charset=utf-8",
                      )
                    }
                  >
                    수신 원문 저장
                  </button>
                  {local.draft.rawOutput.truncated ? (
                    <p>
                      출력 한도를 넘은 부분은 보존하지 못했습니다. 마지막 정상
                      초안과 한도 안의 수신 원문만 저장했습니다.
                    </p>
                  ) : null}
                </>
              ) : null}
            </details>
            {local.draft.errors.map((message, i) => (
              <p className="field-error" key={i}>
                {message}
              </p>
            ))}
            <p className="fine-print">
              {Object.keys(canonical?.ui.elements ?? {}).length} →{" "}
              {Object.keys(local.draft.screen.ui.elements).length}요소.{" "}
              {local.draft.request?.target.scope === "new-screen" ||
              local.draft.request?.source?.applyAsCopy
                ? "새 화면으로 추가하며 원본은 유지합니다."
                : local.draft.manualInteractions
                  ? "수동으로 수정한 연결을 포함합니다. 전체 기준이 같을 때 적용합니다."
                  : "선택한 수정 범위의 변경만 적용합니다. 기존 연결은 유지합니다."}
            </p>
            {draftProblems.map((problem, index) => (
              <p className="field-error" key={index}>
                {problem}
              </p>
            ))}
            {canonical ? (
              <div ref={changeReviewSection} tabIndex={-1}>
                <UiScopedChangeReview
                  draft={local.draft}
                  current={canonical}
                  objectId={object.id}
                  currentDesignContext={object.data.designContext}
                />
              </div>
            ) : null}
            <div className="pui-actions">
              <button
                disabled={
                  running ||
                  !session.editable ||
                  applying ||
                  starting ||
                  adoptionPending?.runId === local.draft.runId ||
                  !!validateScreen(local.draft.screen).length
                }
                onClick={() => void withError(applyDraft)}
              >
                검토한 초안 적용
              </button>
              <button
                className="secondary"
                disabled={
                  !editable ||
                  !!adoptionPending ||
                  !!validateScreen(local.draft.screen).length
                }
                onClick={() => void withError(() => applyDraft(true))}
              >
                새 화면 사본으로 보존
              </button>
              <button
                className="secondary"
                onClick={() =>
                  download(
                    "ui-draft.json",
                    JSON.stringify(local.draft, null, 2),
                  )
                }
              >
                초안·수신 기록 저장
              </button>
            </div>
            {adoptionPending?.runId === local.draft.runId ? (
              <button onClick={() => void withError(retryAdoptionRecord)}>
                채택 기록 다시 저장
              </button>
            ) : null}
            {local.draft.request ? (
              <button
                className="secondary"
                disabled={!editable || !!adoptionPending}
                onClick={() =>
                  void withError(() => reuseDraftRequest(local.draft!.request!))
                }
              >
                이 요청 다시 편집
              </button>
            ) : null}
            <button
              className="secondary"
              disabled={running}
              onClick={() =>
                updateUiLocal(key, {
                  previewDraft: local.previewDraft === false,
                })
              }
            >
              {local.previewDraft === false
                ? "보존 초안 다시 보기"
                : "원본 화면 보기"}
            </button>
          </div>
        ) : null}
        {lastCreated ? (
          <p role="status">
            {lastCreated.title}을 추가했습니다.{" "}
            {onSelectObject ? (
              <button
                className="secondary"
                onClick={() => onSelectObject(lastCreated.id)}
              >
                새 시안 선택
              </button>
            ) : null}
          </p>
        ) : null}
        {canonical ? (
          <UiAlternativeCompare
            scopeKey={key}
            original={canonical}
            originalName={object.title}
            originalRevision={state.revision || null}
            originalContext={
              contextStatus.status === "supported"
                ? contextStatus.context
                : undefined
            }
            viewportFallback={{ width: object.width, height: object.height }}
            active={local.draft}
            alternatives={archives}
            selectedId={local.comparisonId}
            onSelectedIdChange={(id) =>
              void withError(() => saveUiCompareSelection(key, id))
            }
            requestedCount={generationInput.requestedCount ?? 1}
            onRequestedCountChange={(count) =>
              void withError(() =>
                saveUiGenerationInput(key, {
                  ...generationInput,
                  requestedCount: count,
                }),
              )
            }
            disabled={!session.editable}
            busy={!editable || !!adoptionPending}
            onPreserveActive={async (name) => {
              await archiveUiDraft(key, { name, target: requestTarget });
              await refreshArchives();
            }}
            onRename={async (id, name) => {
              await renameUiDraftArchive(key, id, name);
              await refreshArchives();
            }}
            onRestore={restoreSavedDraft}
            onDiscard={async (id) => {
              await deleteUiDraftArchive(key, id);
              await refreshArchives();
            }}
            onExport={async (id) =>
              download(
                "ui-private-draft.json",
                JSON.stringify(await exportUiDraftRecovery(key, id), null, 2),
              )
            }
            onReview={async (id) => {
              if (!id.startsWith("active:")) await restoreSavedDraft(id);
              updateUiLocal(key, { previewDraft: true });
              requestAnimationFrame(() => {
                if (!live.current) return;
                const details =
                  changeReviewSection.current?.querySelector("details");
                if (details) details.open = true;
                changeReviewSection.current?.scrollIntoView({
                  block: "nearest",
                });
                changeReviewSection.current?.focus({ preventScroll: true });
              });
              setNotice(
                "변경 경로와 현재 값·제안 값을 확인한 뒤 초안 적용을 선택하세요.",
              );
            }}
          />
        ) : null}
        {local.recoveryIssues?.length ? (
          <div role="alert">
            <p>
              일부 개인 기록을 읽지 못했습니다. 저장 원문은 삭제하지 않았습니다.
            </p>
            {local.recoveryIssues.map((issue, i) => (
              <p key={i}>{issue.message}</p>
            ))}
            <button
              className="secondary"
              onClick={() =>
                void withError(async () =>
                  download(
                    "ui-draft-recovery.json",
                    JSON.stringify(await exportUiDraftRecovery(key), null, 2),
                  ),
                )
              }
            >
              개인 초안 복구 원문 저장
            </button>
          </div>
        ) : null}
      </details>
      <UiQualityReview
        scopeKey={`${key}.quality.${local.draft && local.previewDraft !== false ? (local.draft.request?.requestId ?? local.draft.runId) : "canonical"}`}
        screen={screen}
        flowScreens={flowScreens}
        brief={
          local.previewDraft !== false && local.draft?.request
            ? {
                ...local.draft.request.brief,
                assumptions: [...local.draft.request.brief.assumptions],
              }
            : undefined
        }
        disabled={!editable}
        onSelectElement={(screenId, elementId) => {
          const target = state.objects.find(
            (value) => readScreen(value)?.screenId === screenId,
          );
          if (!target) return;
          updateUiLocal(uiLocalKey(session, target.id), {
            selected: elementId,
            mode: "edit",
            ...(target.id !== object.id ? { previewDraft: false } : {}),
          });
          if (target.id !== object.id) onSelectObject?.(target.id);
          else elementSection.current?.scrollIntoView({ block: "nearest" });
        }}
      />
      <JsonEditor
        screen={screen}
        readOnly={!editable || !supportedUiCatalog(screen.catalog)}
        onApply={edit}
      />
      <div className="pui-actions">
        <button
          className="secondary"
          disabled={!editable}
          onClick={() =>
            void withError(() => {
              const demos = demoUiScreens().map((o) => ({
                ...o,
                x: o.x + object.x,
                y: object.y + object.height + 80,
              }));
              session.undoManager.stopCapturing();
              session.transact(() =>
                demos.forEach((o) => insertObject(session.doc, o)),
              );
              session.undoManager.stopCapturing();
              setNotice(
                "목록·상세·완료·모달 4개 화면을 아래에 배치했습니다. 목록 화면에서 Play를 시작하세요.",
              );
            })
          }
        >
          3화면·모달 예제 추가
        </button>
        <button
          className="secondary"
          onClick={() =>
            download("ui-screen.json", JSON.stringify(screen, null, 2))
          }
        >
          <Download size={14} /> Spec 저장
        </button>
        <button
          className="secondary"
          disabled={!!errors.length}
          onClick={() =>
            void withError(async () =>
              download(
                "prototype.html",
                await createReplayHtml(
                  prototypeFlowScreens(screens, screen.screenId),
                  screen.screenId,
                ),
                "text/html",
              ),
            )
          }
        >
          재생 HTML 내보내기
        </button>
      </div>
      <label className="field-label">
        Spec 파일 가져오기
        <input
          type="file"
          accept="application/json,.json"
          disabled={!editable}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file)
              void withError(async () => {
                if (file.size > 900_000)
                  throw Error("Spec 파일이 너무 큽니다.");
                const value = JSON.parse(await file.text());
                const next = { ...value, screenId: screen.screenId };
                edit(next);
              });
            event.target.value = "";
          }}
        />
      </label>
      {errors.length ? (
        <>
          <p className="field-error" role="alert">
            {errors.join("\n")}
          </p>
          <button
            className="secondary"
            onClick={() =>
              download("ui-original.json", JSON.stringify(object.data, null, 2))
            }
          >
            호환되지 않는 원문 저장
          </button>
          {screen.catalog?.id === UI_CATALOG.id &&
          screen.catalog?.version !== UI_CATALOG.version ? (
            <button
              disabled={!editable || screen !== canonical || migrationSaving}
              onClick={() => void withError(reviewCatalog)}
            >
              현재 카탈로그로 검토
            </button>
          ) : null}
        </>
      ) : null}
      {migration ? (
        <section
          className="pui-draft"
          aria-label="카탈로그 변경 검토"
          aria-busy={migrationSaving}
        >
          <strong>카탈로그 변경 미리보기</strong>
          <p>
            <code>{migration.plan.diff.path}</code>:{" "}
            {migration.plan.diff.before} → {migration.plan.diff.after}
          </p>
          <p className="fine-print">
            UI Spec·연결·테마는 유지하고 카탈로그 버전만 변경합니다. 이 기기에
            설치된 카탈로그로 아래 화면을 확인하세요.
          </p>
          <div
            style={{
              height: 360,
              width: "100%",
              overflow: "hidden",
              border: "1px solid var(--line, #e1e5eb)",
            }}
          >
            <ProgressiveFrame screen={migration.plan.candidate} mode="canvas" />
          </div>
          {migrationStale ? (
            <p className="field-error" role="alert">
              검토 중 원본 화면이 변경되었습니다. 취소한 뒤 최신 화면을 다시
              검토하세요.
            </p>
          ) : null}
          <p className="fine-print">
            적용 전 원문을 개인 저장소에 보존합니다. 적용은 한 번의 실행 취소로
            되돌릴 수 있습니다.
          </p>
          <div className="pui-actions">
            <button
              className="secondary"
              onClick={() =>
                download(
                  "ui-catalog-before.json",
                  JSON.stringify(migration.originalData, null, 2),
                )
              }
            >
              적용 전 원문 저장
            </button>
            <button
              disabled={
                !editable ||
                migrationSaving ||
                migrationStale ||
                screen !== canonical
              }
              onClick={() => void withError(applyCatalog)}
            >
              검토한 카탈로그 적용
            </button>
            <button
              className="secondary"
              disabled={migrationSaving}
              onClick={() => setMigration(null)}
            >
              취소
            </button>
          </div>
        </section>
      ) : null}
      {catalogBackup ? (
        <div className="pui-actions">
          <button
            className="secondary"
            onClick={() =>
              download(
                "ui-catalog-preserved-original.json",
                JSON.stringify(catalogBackup.data, null, 2),
              )
            }
          >
            보존한 카탈로그 원문 저장
          </button>
          <span className="fine-print">
            이 기기의 적용 전 원문 · {catalogBackup.savedAt}
          </span>
        </div>
      ) : null}
      {error || local.storageError ? (
        <p className="field-error" role="alert">
          {error || local.storageError}
        </p>
      ) : null}
      {notice ? (
        <p className="fine-print" role="status">
          {notice}
        </p>
      ) : null}
      {player ? (
        <UiPrototypePlayer
          initial={player}
          currentScreens={screens}
          privatePreview={!!local.draft && local.previewDraft !== false}
          fallbackFocus={panelSection.current}
          onRestart={(startId) => {
            const currentLocal = uiLocalSnapshot(key);
            const preview =
              currentLocal.previewDraft !== false &&
              currentLocal.draft?.status !== "streaming"
                ? currentLocal.draft?.screen
                : undefined;
            const latest = session
              .snapshot()
              .objects.map((value) =>
                value.id === object.id && preview ? preview : readScreen(value),
              )
              .filter((value): value is UiScreen => !!value);
            return createPlayer(prototypeFlowScreens(latest, startId), startId);
          }}
          viewports={Object.fromEntries(
            state.objects
              .filter((item) => item.kind === "ui-screen")
              .map((item) => [
                readScreen(item)?.screenId ?? item.id,
                { width: item.width, height: item.height },
              ]),
          )}
          onClose={() => setPlayer(null)}
        />
      ) : null}
    </section>
  );
}

function ElementProperties({
  element,
  onChange,
  disabled,
  label = "선택 UI 요소 속성",
}: {
  element: UiElement;
  onChange: (props: Record<string, unknown>) => void;
  disabled: boolean;
  label?: string;
}) {
  const props = element.props ?? {};
  const [text, setText] = useState(JSON.stringify(props, null, 2)),
    [baseline, setBaseline] = useState(JSON.stringify(props, null, 2)),
    [error, setError] = useState("");
  const current = JSON.stringify(props, null, 2),
    dirty = text !== baseline,
    stale = dirty && baseline !== current;
  useEffect(() => {
    if (!dirty) {
      setText(current);
      setBaseline(current);
    }
  }, [current]);
  return (
    <div className="pui-properties">
      <label className="field-label">
        {element.type} 속성
        <textarea
          aria-label={label}
          value={text}
          onChange={(e) => setText(e.target.value)}
          disabled={disabled}
          spellCheck={false}
        />
      </label>
      <button
        disabled={disabled || stale || !dirty}
        onClick={() => {
          try {
            const value = JSON.parse(text);
            onChange(value);
            const formatted = JSON.stringify(value, null, 2);
            setText(formatted);
            setBaseline(formatted);
            setError("");
          } catch (e) {
            setError(failureText(e));
          }
        }}
      >
        요소 속성 적용
      </button>
      {stale ? (
        <button
          className="secondary"
          onClick={() => {
            setText(JSON.stringify(props, null, 2));
            setBaseline(current);
            setError("");
          }}
        >
          다른 변경 불러오기
        </button>
      ) : null}
      {error ? <p className="field-error">{error}</p> : null}
    </div>
  );
}
