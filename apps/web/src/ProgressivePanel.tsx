import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import {
  Play,
  Square,
  Plus,
  Download,
  ArrowLeft,
  RotateCcw,
  X,
} from "lucide-react";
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
  demoUiScreens,
  readScreen,
  prepareUiCatalogMigration,
  screenData,
  stepPlayer,
  UI_COMPONENTS,
  UI_CATALOG,
  supportedUiCatalog,
  validateScreen,
  type UiAction,
  type UiElement,
  type UiPlayer,
  type UiScreen,
  type UiCatalogMigration,
} from "./progressiveUi";
import {
  UiStreamRun,
  UI_STREAM_PROMPT,
  type UiChunk,
} from "./progressiveStream";
import {
  fixedUiStream,
  restoreUiDraft,
  saveUiDraft,
  clearUiDraft,
  uiLocalKey,
  uiLocalSnapshot,
  uiLocalSubscribe,
  updateUiLocal,
  type UiDraft,
} from "./progressiveSession";
import "./progressive-panel.css";
import { updateMockInputs } from "./progressiveMockInputs";
import { validDesign } from "./progressivePresentation";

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
/** A field patch retains independent shared maps, including concurrent child insertions. */
export function uiDataDiff(
  before: Record<string, unknown>,
  next: Record<string, unknown>,
): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(next)])) {
    const a = before[key],
      b = next[key];
    if (JSON.stringify(a) === JSON.stringify(b)) continue;
    patch[key] =
      a &&
      b &&
      typeof a === "object" &&
      typeof b === "object" &&
      !Array.isArray(a) &&
      !Array.isArray(b)
        ? uiDataDiff(a as Record<string, unknown>, b as Record<string, unknown>)
        : b;
  }
  return patch;
}

export function ProgressiveContent({
  object,
  session,
  selected,
  onSelectObject,
}: {
  object: CanvasObject;
  session: DocumentSession;
  selected: boolean;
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
      <div className="object-error" role="alert">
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
  const preview = showingDraft ? local.draft!.screen : screen;
  return (
    <div
      className="pui-canvas-content"
      data-ui-mode={selected ? local.mode : "canvas"}
    >
      <ProgressiveFrame
        screen={preview}
        mode={selected ? local.mode : "canvas"}
        runId={showingDraft ? local.draft?.runId : undefined}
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

function Player({
  player: initial,
  onClose,
  viewports,
}: {
  player: UiPlayer;
  onClose: () => void;
  viewports: Record<string, { width: number; height: number }>;
}) {
  const [player, setPlayer] = useState(initial);
  const [inputs, setInputs] = useState<Record<string, Record<string, unknown>>>(
    {},
  );
  const ref = useRef<HTMLDialogElement>(null),
    opener = useRef(document.activeElement);
  const [previewWidth, setPreviewWidth] = useState<number | "fluid" | null>(
    null,
  );
  const current = player.screens.find((s) => s.screenId === player.current)!;
  const viewport = current.viewport ??
    viewports[current.screenId] ?? { width: 420, height: 560 };
  const overlayId = player.overlays.at(-1),
    overlay = player.screens.find((s) => s.screenId === overlayId);
  const send = (action: UiAction) => {
    setInputs((previous) => updateMockInputs(previous, player.screens, action));
    setPlayer((state) => stepPlayer(state, action));
  };
  const input = (screenId: string, id: string, value: unknown) => {
    if (
      value === null ||
      ["string", "number", "boolean"].includes(typeof value)
    )
      setInputs((previous) => ({
        ...previous,
        [screenId]: { ...previous[screenId], [id]: value },
      }));
  };
  const press = (screen: UiScreen, id: string) => {
    for (const interaction of Object.values(screen.interactions))
      if (interaction.elementId === id) send(interaction.action);
  };
  useEffect(() => {
    ref.current?.showModal();
    return () => {
      ref.current?.close();
      if (opener.current instanceof HTMLElement && opener.current.isConnected)
        opener.current.focus();
    };
  }, []);
  return createPortal(
    <dialog
      className="pui-player"
      ref={ref}
      aria-label="UI 프로토타입 Play"
      onCancel={(event) => {
        event.preventDefault();
        if (overlay) send({ type: "closeOverlay" });
        else onClose();
      }}
    >
      <header className="pui-player-toolbar">
        <strong>프로토타입</strong>
        <label className="pui-preview-width">
          시안 너비
          <select
            aria-label="시안 너비"
            value={previewWidth ?? "original"}
            onChange={(e) =>
              setPreviewWidth(
                e.target.value === "original"
                  ? null
                  : e.target.value === "fluid"
                    ? "fluid"
                    : Number(e.target.value),
              )
            }
          >
            <option value="original">원본 · {viewport.width}px</option>
            <option value="fluid">창 너비에 맞춤</option>
            {[320, 390, 768, 1200].map((width) => (
              <option key={width} value={width}>
                {width}px
              </option>
            ))}
          </select>
        </label>
        <button
          aria-label="시연 뒤로 가기"
          onClick={() => send({ type: "back" })}
        >
          <ArrowLeft size={16} />
        </button>
        <button
          aria-label="시연 초기화"
          onClick={() => send({ type: "resetFlow" })}
        >
          <RotateCcw size={16} />
        </button>
        <button aria-label="Play 종료" onClick={onClose}>
          <X size={18} />
        </button>
      </header>
      <div className="pui-player-scroll">
        <div
          className="pui-player-stage"
          style={{
            width:
              previewWidth === "fluid"
                ? "100%"
                : (previewWidth ?? viewport.width),
            height: viewport.height,
          }}
          inert={overlay ? true : undefined}
        >
          <ProgressiveFrame
            screen={current}
            mode="play"
            values={{ ...player.mockState, ...inputs[current.screenId] }}
            onEscape={() => {
              if (overlay) send({ type: "closeOverlay" });
              else onClose();
            }}
            onPress={(id) => press(current, id)}
            onInput={(id, value) => input(current.screenId, id, value)}
          />
        </div>
      </div>
      {overlay ? (
        <OverlayView
          screen={overlay}
          values={{ ...player.mockState, ...inputs[overlay.screenId] }}
          onClose={() => send({ type: "closeOverlay" })}
          onPress={(id) => press(overlay, id)}
          onInput={(id, value) => input(overlay.screenId, id, value)}
        />
      ) : null}
      {player.error ? <p role="alert">{player.error}</p> : null}
    </dialog>,
    document.body,
  );
}

function OverlayView({
  screen,
  values,
  onClose,
  onPress,
  onInput,
}: {
  screen: UiScreen;
  values: Record<string, unknown>;
  onClose: () => void;
  onPress: (id: string) => void;
  onInput: (id: string, value: unknown) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    ref.current?.showModal();
    return () => {
      ref.current?.close();
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="pui-overlay"
      aria-label="확인 모달"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <button
        className="pui-overlay-close"
        aria-label="모달 닫기"
        autoFocus
        onClick={onClose}
      >
        <X size={16} />
      </button>
      <ProgressiveFrame
        screen={screen}
        mode="play"
        values={values}
        onEscape={onClose}
        onPress={onPress}
        onInput={onInput}
      />
    </dialog>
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

export default function ProgressivePanel({
  object,
  session,
}: {
  object: CanvasObject;
  session: DocumentSession;
}) {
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
  const [action, setAction] = useState<UiAction["type"]>("navigate"),
    [target, setTarget] = useState(""),
    [mockKey, setMockKey] = useState("status"),
    [mockValue, setMockValue] = useState("done");
  const [prompt, setPrompt] = useState(
      "프로젝트 이름 입력과 만들기 버튼이 있는 새 프로젝트 화면",
    ),
    [profiles, setProfiles] = useState<
      { id: string; label: string; model: string; capability: string }[]
    >([]),
    [profile, setProfile] = useState("");
  const runRef = useRef<UiStreamRun | null>(null),
    abortRef = useRef<AbortController | null>(null),
    unsubscribe = useRef<(() => void) | null>(null),
    draftRef = useRef<UiDraft | null>(null);
  const frameTask = useRef<number>(0),
    live = useRef(true);
  const screens = state.objects
    .map(readScreen)
    .filter((s): s is UiScreen => !!s);
  const selectedElement = screen?.ui.elements[local.selected ?? ""];
  const running = local.draft?.status === "streaming",
    editable = session.editable && !running;
  const errors = screen
    ? validateScreen(screen)
    : ["UI Spec을 읽을 수 없습니다."];
  const migrationStale =
    !!migration &&
    (!canonical || JSON.stringify(canonical) !== migration.plan.baseCanonical);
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
  };
  useEffect(() => {
    live.current = true;
    void restoreUiDraft(key, object.id).catch((e) => {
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
      }[];
    }>("progressiveProfiles");
    setProfiles(value.profiles);
    setProfile((old) =>
      value.profiles.some((p) => p.id === old)
        ? old
        : (value.profiles[0]?.id ?? ""),
    );
  }
  const edit = (next: UiScreen) => {
    if (!screen || !session.editable || running) return;
    const invalid = validateScreen(next);
    if (invalid.length) throw Error(invalid.join("\n"));
    if (local.draft && local.previewDraft !== false) {
      const draft = {
        ...local.draft,
        screen: next,
        status: "ready" as const,
        errors: [],
      };
      draftRef.current = draft;
      void saveUiDraft(key, draft).catch(() => {});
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
  async function generate(source: "fixture" | "model") {
    if (!canonical || !session.editable) return;
    stop();
    const capability =
      source === "fixture"
        ? "patch-stream"
        : profiles.find((p) => p.id === profile)?.capability === "final-only"
          ? "final-only"
          : "patch-stream";
    const run = new UiStreamRun(crypto.randomUUID(), canonical, capability),
      abort = new AbortController();
    runRef.current = run;
    abortRef.current = abort;
    draftRef.current = {
      runId: run.runId,
      screen: run.screen,
      baseRevision: state.revision,
      baseScreen: JSON.stringify(canonical),
      source,
      capability,
      status: "streaming",
      errors: [],
      events: [],
    };
    publish(true);
    updateUiLocal(key, { mode: "canvas", previewDraft: true });
    if (source === "fixture") {
      const reader = fixedUiStream(abort.signal).getReader();
      let seq = 0;
      while (!abort.signal.aborted) {
        const value = await reader.read();
        if (runRef.current !== run) break;
        run.receiveBytes(
          run.runId,
          ++seq,
          value.value ?? new Uint8Array(),
          value.done,
        );
        publish(value.done || run.status !== "streaming");
        if (value.done || run.status !== "streaming") break;
      }
      if (runRef.current === run && run.status !== "streaming")
        runRef.current = null;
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
      if (!bridge?.onProgressiveChunk) {
        stop();
        throw Error(
          "실제 모델 스트림은 Electron에서 연결하세요. 웹에서는 JSON 파일과 수동 편집을 사용할 수 있습니다.",
        );
      }
      unsubscribe.current = bridge.onProgressiveChunk((chunk) => {
        if (runRef.current !== run || chunk.runId !== run.runId) return;
        run.receive(chunk);
        publish(chunk.done || run.status !== "streaming");
        if (run.status !== "streaming") {
          if (run.status === "error")
            void desktopPersonalCall("progressiveStop", {
              runId: run.runId,
            }).catch(() => {});
          unsubscribe.current?.();
          unsubscribe.current = null;
          runRef.current = null;
        }
      });
      try {
        await desktopPersonalCall("progressiveStart", {
          runId: run.runId,
          profileId: profile,
          prompt: UI_STREAM_PROMPT + "\n사용자 요청: " + prompt,
        });
      } catch (e) {
        if (runRef.current !== run || abort.signal.aborted || !live.current) {
          void desktopPersonalCall("progressiveStop", {
            runId: run.runId,
          }).catch(() => {});
          return;
        }
        run.receive({
          runId: run.runId,
          seq: 1,
          text: "",
          error: failureText(e),
        });
        publish(true);
        unsubscribe.current?.();
        unsubscribe.current = null;
        runRef.current = null;
        throw e;
      }
    }
  }
  async function applyDraft() {
    const draft = uiLocalSnapshot(key).draft;
    if (!draft || !screen || !session.editable || draft.status === "streaming")
      return;
    const invalid = validateScreen(draft.screen);
    if (invalid.length) throw Error(invalid.join("\n"));
    await session.flushLocal();
    if (
      !live.current ||
      !session.editable ||
      uiLocalSnapshot(key).draft !== draft
    )
      throw Error(
        "초안 또는 편집 권한이 변경되었습니다. 현재 초안을 보존했습니다.",
      );
    const current = session.snapshot(),
      objectNow = current.objects.find((o) => o.id === object.id),
      currentScreen = objectNow && readScreen(objectNow);
    if (
      !objectNow ||
      !currentScreen ||
      JSON.stringify(currentScreen) !== draft.baseScreen
    )
      throw Error(
        "대상 화면이 변경되거나 삭제되었습니다. 초안을 보존했습니다. 최신 화면과 비교해 수동으로 반영하세요.",
      );
    if (!session.personal && current.pending)
      throw Error("미전송 편집이 있습니다. 동기화 후 다시 적용하세요.");
    if (!hasDesktopPersonalStore() && session.personal) {
      // Browser personal mode has no server; its owner is this local DocumentSession.
      session.undoManager.stopCapturing();
      session.update(object.id, {
        data: uiDataDiff(screenData(currentScreen), screenData(draft.screen)),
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
                data: { ...objectNow.data, ...screenData(draft.screen) },
              },
            },
          ],
        },
      );
      if (session.personal) await session.refreshPersonal();
    }
    await clearUiDraft(key, draft.runId);
    if (!live.current) return;
    setNotice(
      "초안을 한 번의 변경으로 적용했습니다. 내 실행 취소로 되돌릴 수 있습니다.",
    );
  }
  if (!screen)
    return (
      <section className="inspector-section">
        <p role="alert">UI Spec 원문을 복구하세요.</p>
      </section>
    );
  const connect = () => {
    if (!local.selected) throw Error("연결 모드에서 출발 요소를 선택하세요.");
    const next = structuredClone(screen),
      id = `press:${local.selected}`;
    const definition: UiAction =
      action === "navigate" || action === "openOverlay"
        ? { type: action, screenId: target }
        : action === "setMockState"
          ? { type: action, key: mockKey, value: mockValue }
          : { type: action };
    for (const [existingId, interaction] of Object.entries(next.interactions))
      if (
        interaction.elementId === local.selected &&
        interaction.event === "press"
      )
        delete next.interactions[existingId];
    next.interactions[id] = {
      id,
      elementId: local.selected,
      event: "press",
      action: definition,
    };
    edit(next);
  };
  return (
    <section className="inspector-section pui-panel" aria-label="UI 화면 편집">
      <h3>화면 조립과 시연</h3>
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
          disabled={running || !!errors.length}
          onClick={() =>
            void withError(() =>
              setPlayer(createPlayer(screens, screen.screenId)),
            )
          }
        >
          <Play size={14} /> Play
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
      <details className="pui-json">
        <summary>시안 스타일·반응형·이미지</summary>
        <p className="fine-print">
          앱 테마와 별개로 이 화면에 저장합니다. 요소 속성의 style과
          responsive(xs 360 / sm 480 / md 768 / lg 1024)로 배치를 지정합니다.
        </p>
        <ElementProperties
          element={{
            type: "시안 디자인",
            props: { ...screen.design },
            children: [],
          }}
          label="시안 디자인 토큰"
          disabled={!editable}
          onChange={(design) => {
            if (!validDesign(design))
              throw Error("시안 디자인 토큰 형식을 확인하세요");
            edit({ ...screen, catalog: { ...UI_CATALOG }, design });
          }}
        />
        <label className="field-label">
          기준 화면 너비
          <input
            aria-label="기준 화면 너비"
            type="number"
            min={240}
            max={2560}
            value={screen.viewport?.width ?? Math.round(object.width)}
            disabled={!editable}
            onChange={(e) =>
              void withError(() =>
                edit({
                  ...screen,
                  catalog: { ...UI_CATALOG },
                  viewport: {
                    width: Number(e.target.value),
                    height:
                      screen.viewport?.height ?? Math.round(object.height),
                  },
                }),
              )
            }
          />
        </label>
        <label className="field-label">
          기준 화면 높이
          <input
            aria-label="기준 화면 높이"
            type="number"
            min={240}
            max={4096}
            value={screen.viewport?.height ?? Math.round(object.height)}
            disabled={!editable}
            onChange={(e) =>
              void withError(() =>
                edit({
                  ...screen,
                  catalog: { ...UI_CATALOG },
                  viewport: {
                    width: screen.viewport?.width ?? Math.round(object.width),
                    height: Number(e.target.value),
                  },
                }),
              )
            }
          />
        </label>
        <label className="field-label">
          시안 이미지 추가
          <input
            aria-label="시안 이미지 추가"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            disabled={!editable}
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
                  catalog: { ...UI_CATALOG },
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
          등록한 이미지 ID를 Image 요소의 assetId로 지정하세요. 이미지와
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
        <div className="pui-connect">
          <strong>출발: {local.selected ?? "선택 전"}</strong>
          <label className="field-label">
            클릭 동작
            <select
              aria-label="UI 연결 동작"
              value={action}
              onChange={(e) => setAction(e.target.value as UiAction["type"])}
            >
              <option value="navigate">화면으로 이동</option>
              <option value="back">뒤로 가기</option>
              <option value="openOverlay">모달 열기</option>
              <option value="closeOverlay">모달 닫기</option>
              <option value="setMockState">가상 상태 설정</option>
              <option value="resetFlow">흐름 초기화</option>
            </select>
          </label>
          {action === "navigate" || action === "openOverlay" ? (
            <label className="field-label">
              목적 화면
              <select
                aria-label="UI 연결 목적 화면"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
              >
                <option value="">선택하세요</option>
                {screens.map((s) => (
                  <option key={s.screenId} value={s.screenId}>
                    {state.objects.find((o) => o.id === s.screenId)?.title ??
                      s.screenId}
                  </option>
                ))}
              </select>
            </label>
          ) : action === "setMockState" ? (
            <>
              <label>
                상태 이름
                <input
                  value={mockKey}
                  onChange={(e) => setMockKey(e.target.value)}
                />
              </label>
              <label>
                가상 값
                <input
                  value={mockValue}
                  onChange={(e) => setMockValue(e.target.value)}
                />
              </label>
            </>
          ) : null}
          <button
            disabled={!editable || !local.selected}
            onClick={() => void withError(connect)}
          >
            연결 저장
          </button>
          {Object.values(screen.interactions).map((interaction) => (
            <div className="pui-link" key={interaction.id}>
              <span>
                {interaction.elementId} → {interaction.action.type}
              </span>
              <button
                className="secondary"
                disabled={!editable}
                aria-label={`${interaction.elementId} 연결 삭제`}
                onClick={() =>
                  void withError(() => {
                    const next = structuredClone(screen);
                    delete next.interactions[interaction.id];
                    edit(next);
                  })
                }
              >
                삭제
              </button>
            </div>
          ))}
        </div>
      ) : null}
      {brokenConnections(screens).map((warning) => (
        <p key={warning} className="field-error">
          {warning}
        </p>
      ))}
      <details>
        <summary>점진 생성 · 개인 초안</summary>
        <p className="fine-print">
          생성 중 변경은 나에게만 보입니다. 중단 후 수동 인수하거나 검토해
          적용하세요.
        </p>
        <label className="field-label">
          화면 설명
          <textarea
            aria-label="UI 생성 요청"
            value={prompt}
            disabled={running}
            onChange={(e) => setPrompt(e.target.value)}
          />
        </label>
        {hasDesktopPersonalStore() ? (
          <>
            <div className="pui-actions">
              <button
                className="secondary"
                disabled={running}
                onClick={() => void withError(loadProfiles)}
              >
                모델 목록 새로고침
              </button>
              <button
                className="secondary"
                disabled={running}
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
                disabled={running}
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
              disabled={!editable || !profile || !!errors.length}
              onClick={() => void withError(() => generate("model"))}
            >
              선택한 모델로 생성
            </button>
          </>
        ) : (
          <p className="fine-print">
            실제 모델·CLI 연결은 Electron에서 선택합니다.
          </p>
        )}
        <div className="pui-actions">
          <button
            className="secondary"
            disabled={!editable || !!errors.length}
            onClick={() => void withError(() => generate("fixture"))}
          >
            고정 스트림 예제
          </button>
          {running ? (
            <button className="secondary" onClick={stop}>
              <Square size={13} /> 중단·수동 인수
            </button>
          ) : null}
        </div>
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
              {local.draft.status} ·{" "}
              {Object.keys(local.draft.screen.ui.elements).length}요소 ·{" "}
              {local.draft.events.length}회 수신 반영
            </p>
            {local.draft.errors.map((message, i) => (
              <p className="field-error" key={i}>
                {message}
              </p>
            ))}
            <p className="fine-print">
              {Object.keys(canonical?.ui.elements ?? {}).length} →{" "}
              {Object.keys(local.draft.screen.ui.elements).length}요소. 원본
              revision: {local.draft.baseRevision || "개인 문서"}
            </p>
            <div className="pui-actions">
              <button
                disabled={
                  running ||
                  !session.editable ||
                  !!validateScreen(local.draft.screen).length
                }
                onClick={() => void withError(applyDraft)}
              >
                검토한 초안 적용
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
      </details>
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
                await createReplayHtml(screens, screen.screenId),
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
        <Player
          player={player}
          viewports={Object.fromEntries(
            state.objects
              .filter((item) => item.kind === "ui-screen")
              .map((item) => [
                item.id,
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
    [baseline, setBaseline] = useState(JSON.stringify(props)),
    [error, setError] = useState("");
  const current = JSON.stringify(props),
    stale = baseline !== current;
  useEffect(() => {
    if (!stale) setText(JSON.stringify(props, null, 2));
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
        disabled={disabled || stale}
        onClick={() => {
          try {
            const value = JSON.parse(text);
            onChange(value);
            setBaseline(JSON.stringify(value));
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
          }}
        >
          다른 변경 불러오기
        </button>
      ) : null}
      {error ? <p className="field-error">{error}</p> : null}
    </div>
  );
}
