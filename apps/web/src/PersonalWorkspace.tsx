import { useCallback, useEffect, useRef, useState } from "react";
import {
  CircleAlert,
  FileText,
  Folder,
  HardDrive,
  Plus,
  Settings,
  Share2,
  Trash2,
  Users,
  Pencil,
  Puzzle,
  ArrowUpRight,
  ChevronDown,
  LayoutGrid,
  Search,
  X,
  Menu,
} from "lucide-react";
import { Brand, Dialog, NameDialog, PluginDialog } from "./App";
import DockWorkspace from "./DockWorkspace";
import type { DocumentSession } from "./document";
import {
  CANVAS_TEMPLATES,
  loadCanvasTemplateObjects,
  type CanvasTemplateId,
} from "./canvasTemplates";
import CanvasTemplateThumbnail, {
  PersonalCanvasThumbnail,
} from "./CanvasTemplateThumbnail";
import type { PluginType } from "./content";
import {
  listPersonalPlugins,
  registerPersonalPluginSession,
} from "./personalPlugins";
import { authScope, type Auth, type Canvas, type Project } from "./api";
import { teamCanvasHash } from "./teamModel";
import {
  createPersonalCanvas,
  createPersonalProject,
  deletePersonalCanvas,
  deletePersonalProject,
  ensurePersonalWorkspace,
  personalAuth,
  personalStorageInfo,
  renamePersonalProject,
  setPersonalLastCanvas,
  savePersonalRecovery,
  hasDesktopPersonalStore,
} from "./personalStore";
import TeamCopyDialog from "./TeamCopyDialog";
import "./personal.css";

type NamePrompt = {
  type: "project" | "rename-project";
  title: string;
  value: string;
};
const download = (value: unknown, name: string) => {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }),
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
const noop = () => {};

export default function PersonalWorkspace({
  teamAuth,
  onAccount,
  onTeam,
  active,
}: {
  teamAuth: Auth | null;
  onAccount: () => void;
  onTeam: () => void;
  active: boolean;
}) {
  const [auth, setAuth] = useState<Auth | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [canvases, setCanvases] = useState<Canvas[]>([]);
  const [projectId, setProjectId] = useState("");
  const [canvas, setCanvas] = useState<Canvas | null>(null);
  const [dashboard, setDashboard] = useState(true);
  const [canvasQuery, setCanvasQuery] = useState("");
  const [homeNavigationOpen, setHomeNavigationOpen] = useState(false);
  const searchInput = useRef<HTMLInputElement | null>(null);
  const [prompt, setPrompt] = useState<NamePrompt | null>(null);
  const [error, setError] = useState("");
  const [share, setShare] = useState(false);
  const [creatingTemplate, setCreatingTemplate] =
    useState<CanvasTemplateId | null>(null);
  const [creationError, setCreationError] = useState("");
  const creating = useRef(false);
  const pendingCanvasFocus = useRef<string | null>(null);
  const [storageNote, setStorageNote] = useState(
    "문서와 첨부를 이 브라우저에 보관합니다.",
  );
  const [loading, setLoading] = useState(true);
  const [pluginOpen, setPluginOpen] = useState(false);
  const [plugins, setPlugins] = useState<PluginType[]>([]);
  const pluginSessionCleanup = useRef<(() => void) | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const loadPlugins = useCallback(() => {
    void listPersonalPlugins(true)
      .then((result) =>
        setPlugins(
          result.plugins.map((plugin) => ({
            kind: `plugin:${plugin.id}`,
            title: plugin.title,
            fields: plugin.fields
              .filter((field) =>
                ["string", "number", "integer", "boolean", "color"].includes(
                  field.type,
                ),
              )
              .map((field) => ({
                key: field.key,
                label: field.label ?? field.key,
                type: (field.type === "integer" ? "number" : field.type) as
                  "string" | "number" | "boolean" | "color",
              })),
            defaults: plugin.defaults,
            pluginId: plugin.id,
            pluginVersion: plugin.packageVersion,
            schemaVersion: plugin.schemaVersion,
            recommended: plugin.recommended,
          })),
        ),
      )
      .catch((failure) =>
        setError(
          `개인 확장 목록을 읽지 못했습니다. ${failure instanceof Error ? failure.message : "다시 시도하세요."}`,
        ),
      );
  }, []);
  useEffect(() => {
    loadPlugins();
    window.addEventListener("workanything:plugins-changed", loadPlugins);
    return () => {
      window.removeEventListener("workanything:plugins-changed", loadPlugins);
      pluginSessionCleanup.current?.();
    };
  }, [loadPlugins]);
  const [deleting, setDeleting] = useState(false);
  const [needsRecovery, setNeedsRecovery] = useState(false);
  const [offlineReady, setOfflineReady] = useState(false);
  const session = useRef<DocumentSession | null>(null);
  const sessions = useRef<DocumentSession[]>([]);
  const receiveSessions = useCallback((values: DocumentSession[]) => {
    sessions.current = values;
  }, []);
  const metadataRetries = useRef(new Map<string, () => Promise<void>>());
  const initStarted = useRef(false);
  const receiveSession = useCallback((value: DocumentSession) => {
    session.current = value;
    pluginSessionCleanup.current?.();
    pluginSessionCleanup.current = registerPersonalPluginSession(
      value,
      () => activeRef.current,
    );
  }, []);
  const initialize = useCallback(async () => {
    setLoading(true);
    let initializedWorker: Auth | undefined;
    try {
      const [workerResult, workspaceResult] = await Promise.allSettled([
        personalAuth(),
        ensurePersonalWorkspace(),
      ]);
      if (workerResult.status === "fulfilled")
        initializedWorker = workerResult.value;
      else throw workerResult.reason;
      if (workspaceResult.status === "rejected") throw workspaceResult.reason;
      const worker = initializedWorker,
        workspace = workspaceResult.value;
      setAuth(worker);
      setProjects(workspace.projects);
      setCanvases(workspace.canvases);
      const last =
        workspace.canvases.find((item) => item.id === workspace.lastCanvasId) ??
        workspace.canvases[0];
      setCanvas(last ?? null);
      setProjectId(last?.projectId ?? workspace.projects[0]?.id ?? "");
      setError("");
      setNeedsRecovery(false);
    } catch (failure) {
      // A refused storage must still leave a canvas that can be edited and exported.
      const project = {
        id: crypto.randomUUID(),
        title: "복구용 개인 작업",
        role: "admin" as const,
      };
      const fallback = {
        id: crypto.randomUUID(),
        projectId: project.id,
        title: "저장되지 않은 캔버스",
      };
      setAuth(
        initializedWorker ?? {
          scope: "personal",
          token: "",
          user: {
            id: `personal-recovery-${crypto.randomUUID()}`,
            name: "나",
            email: "",
          },
        },
      );
      setProjects([project]);
      setProjectId(project.id);
      setCanvases([fallback]);
      setCanvas(fallback);
      setNeedsRecovery(true);
      setDashboard(false);
      setError(
        `${failure instanceof Error ? failure.message : "개인 저장소를 열지 못했습니다."} 현재 캔버스는 메모리에만 있습니다. 문서 입출력에서 첨부와 함께 내보내세요.`,
      );
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    if (import.meta.env.PROD && "serviceWorker" in navigator)
      void navigator.serviceWorker.ready
        .then(() => setOfflineReady(true))
        .catch(() => undefined);
    if (!initStarted.current) {
      initStarted.current = true;
      void initialize();
    }
    if (hasDesktopPersonalStore())
      setStorageNote(
        "문서와 첨부를 앱의 개인 저장소에 보관합니다. 이 기기의 저장 owner가 저장과 복구를 처리합니다.",
      );
    else
      void personalStorageInfo()
        .then((info) =>
          setStorageNote(
            info.persisted
              ? "문서와 첨부를 이 기기의 지속 저장소에 보관합니다. 브라우저 데이터 삭제에 대비해 내보내세요."
              : "문서와 첨부를 이 브라우저에 보관합니다. 저장 공간 부족이나 브라우저 데이터 삭제에 대비해 내보내세요.",
          ),
        )
        .catch(() => undefined);
    const storageError = (event: Event) => {
      const detail = (
        event as CustomEvent<
          string | { key: string; message: string; retry: () => Promise<void> }
        >
      ).detail;
      const message = typeof detail === "string" ? detail : detail.message;
      if (typeof detail !== "string")
        metadataRetries.current.set(detail.key, detail.retry);
      session.current?.reportStorageFailure(new Error(message));
      setError((current) => current || message);
    };
    const metadata = (event: Event) => {
      const value = (event as CustomEvent<{ id: string; description: string }>)
        .detail;
      if (
        typeof value?.id !== "string" ||
        typeof value.description !== "string"
      )
        return;
      setCanvases((current) =>
        current.map((item) =>
          item.id === value.id
            ? { ...item, description: value.description }
            : item,
        ),
      );
      setCanvas((current) =>
        current?.id === value.id
          ? { ...current, description: value.description }
          : current,
      );
    };
    window.addEventListener(
      "workanything-personal-storage-error",
      storageError,
    );
    window.addEventListener("workanything-personal-canvas-metadata", metadata);
    return () => {
      window.removeEventListener(
        "workanything-personal-storage-error",
        storageError,
      );
      window.removeEventListener(
        "workanything-personal-canvas-metadata",
        metadata,
      );
    };
  }, [initialize]);
  const selectCanvas = useCallback((value: Canvas) => {
    setCanvas((current) =>
      current?.id === value.id
        ? {
            ...current,
            ...value,
            description: value.description ?? current.description,
          }
        : value,
    );
    setProjectId(value.projectId);
    setDashboard(false);
    setCanvases((current) =>
      current.map((item) =>
        item.id === value.id
          ? {
              ...item,
              ...value,
              description: value.description ?? item.description,
            }
          : item,
      ),
    );
    void setPersonalLastCanvas(value.id).catch((failure) => {
      metadataRetries.current.set("lastCanvas", () =>
        setPersonalLastCanvas(value.id),
      );
      session.current?.reportStorageFailure(failure);
      setError(failure.message);
    });
  }, []);
  const currentProject = projects.find((item) => item.id === projectId);
  const currentCanvases = canvases.filter(
    (item) => item.projectId === projectId,
  );
  const normalizedQuery = canvasQuery.trim().toLocaleLowerCase();
  const visibleCanvases = currentCanvases.filter((item) =>
    `${item.title} ${item.description ?? ""}`
      .toLocaleLowerCase()
      .includes(normalizedQuery),
  );
  const openHome = useCallback(async (nextProjectId?: string) => {
    try {
      await Promise.all(sessions.current.map((value) => value.flushLocal()));
      session.current = null;
      pluginSessionCleanup.current?.();
      pluginSessionCleanup.current = null;
      pendingCanvasFocus.current = null;
      if (nextProjectId !== undefined) setProjectId(nextProjectId);
      setCanvasQuery("");
      setCreationError("");
      setDashboard(true);
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "현재 문서를 저장한 뒤 개인 작업으로 돌아가세요.",
      );
    }
  }, []);
  const previouslyActive = useRef(active);
  useEffect(() => {
    const returning = active && !previouslyActive.current;
    previouslyActive.current = active;
    if (returning) void openHome();
  }, [active, openHome]);
  useEffect(() => {
    if (!active || dashboard || pendingCanvasFocus.current !== canvas?.id)
      return;
    const frame = requestAnimationFrame(() => {
      const surface = document.querySelector<HTMLElement>(
        `[data-canvas-id="${CSS.escape(canvas?.id ?? "")}"] .canvas-surface`,
      );
      surface?.focus({ preventScroll: true });
      pendingCanvasFocus.current = null;
    });
    return () => cancelAnimationFrame(frame);
  }, [active, dashboard, canvas?.id]);
  async function createFromTemplate(template: CanvasTemplateId) {
    if (creating.current || deleting || !auth || !currentProject) return;
    creating.current = true;
    setCreatingTemplate(template);
    setCreationError("");
    try {
      await Promise.all(sessions.current.map((value) => value.flushLocal()));
      const base =
        template === "blank"
          ? "새 캔버스"
          : CANVAS_TEMPLATES.find((item) => item.id === template)!.title;
      const names = new Set(currentCanvases.map((item) => item.title));
      let title = base,
        index = 2;
      while (names.has(title)) title = `${base} ${index++}`;
      const created = await createPersonalCanvas(
        projectId,
        title,
        await loadCanvasTemplateObjects(template),
      );
      setCanvases((current) => [
        ...current.filter((item) => item.id !== created.id),
        created,
      ]);
      pendingCanvasFocus.current = created.id;
      selectCanvas(created);
    } catch (failure) {
      setCreationError(
        failure instanceof Error
          ? failure.message
          : "캔버스를 만들지 못했습니다. 카드를 다시 선택해 주세요.",
      );
    } finally {
      creating.current = false;
      setCreatingTemplate(null);
    }
  }
  async function remove(kind: "project" | "canvas") {
    if (
      deleting ||
      creating.current ||
      !currentProject ||
      (kind === "canvas" && (!canvas || canvas.projectId !== projectId))
    )
      return;
    const target = kind === "project" ? currentProject : canvas!;
    if (
      !window.confirm(
        `「${target.title}」${kind === "project" ? "와 이 프로젝트의 모든 캔버스·첨부를" : " 캔버스와 첨부를"} 이 기기에서 삭제할까요? 문서 undo로 복구되지 않습니다.`,
      )
    )
      return;
    setDeleting(true);
    try {
      await Promise.all(sessions.current.map((value) => value.flushLocal()));
      // Let Editor's cleanup close its document database before deletion.
      setCanvas(null);
      setDashboard(true);
      session.current = null;
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      if (kind === "project") await deletePersonalProject(target.id);
      else await deletePersonalCanvas(target.id);
      const workspace = await ensurePersonalWorkspace();
      setProjects(workspace.projects);
      setCanvases(workspace.canvases);
      const last =
        workspace.canvases.find((item) => item.id === workspace.lastCanvasId) ??
        workspace.canvases[0];
      setProjectId(last?.projectId ?? workspace.projects[0]?.id ?? "");
      setCanvas(last ?? null);
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "삭제하지 못했습니다. 개인 문서를 다시 열고 확인하세요.",
      );
    } finally {
      setDeleting(false);
    }
  }
  const sidebar = (
    <div
      className="project-navigation personal-navigation"
      onClick={(event) => {
        if ((event.target as Element).closest("button"))
          setHomeNavigationOpen(false);
      }}
    >
      <button
        type="button"
        className="personal-navigation-heading personal-home-link"
        onClick={() => void openHome()}
        aria-current={dashboard ? "page" : undefined}
        disabled={creatingTemplate !== null}
      >
        <LayoutGrid size={17} />
        개인 작업
      </button>
      <div className="project-picker">
        <Folder size={17} />
        <label className="sr-only" htmlFor="personal-project-choice">
          개인 프로젝트
        </label>
        <select
          id="personal-project-choice"
          value={projectId}
          disabled={creatingTemplate !== null || deleting}
          onChange={(event) => {
            void openHome(event.target.value);
          }}
        >
          {projects.map((item) => (
            <option key={item.id} value={item.id}>
              {item.title}
            </option>
          ))}
        </select>
        <button
          className="icon-button"
          aria-label="새 개인 프로젝트"
          disabled={creatingTemplate !== null || deleting}
          onClick={() =>
            setPrompt({ type: "project", title: "새 개인 프로젝트", value: "" })
          }
        >
          <Plus size={16} />
        </button>
      </div>
      <div className="canvas-list-heading">
        <span>캔버스</span>
      </div>
      <nav aria-label="개인 캔버스">
        {currentCanvases.map((item) => (
          <button
            key={item.id}
            className={`canvas-nav-item ${!dashboard && item.id === canvas?.id ? "active" : ""}`}
            aria-current={
              !dashboard && item.id === canvas?.id ? "page" : undefined
            }
            onClick={() => selectCanvas(item)}
            disabled={creatingTemplate !== null || deleting}
          >
            <FileText size={15} />
            <span>{item.title}</span>
          </button>
        ))}
      </nav>
      <div className="project-utilities">
        <button onClick={() => setPluginOpen(true)}>
          <Puzzle size={15} />
          개인 확장
        </button>
        <button onClick={onAccount} aria-label="설정: 계정 및 협업">
          <Settings size={15} />
          설정 · 계정 및 협업
        </button>
        <button onClick={onTeam}>
          <Users size={15} />
          {teamAuth ? "팀 문서 열기" : "팀에 연결"}
        </button>
      </div>
      {currentProject ? (
        <details className="project-management">
          <summary>개인 작업 관리</summary>
          <button
            onClick={() =>
              setPrompt({
                type: "rename-project",
                title: "개인 프로젝트 이름 변경",
                value: currentProject.title,
              })
            }
          >
            <Pencil size={14} />
            프로젝트 이름 변경
          </button>
          <button
            onClick={() => void remove("canvas")}
            disabled={
              !canvas ||
              canvas.projectId !== projectId ||
              deleting ||
              creatingTemplate !== null
            }
          >
            <Trash2 size={14} />
            현재 캔버스 삭제
          </button>
          <button
            onClick={() => void remove("project")}
            disabled={deleting || creatingTemplate !== null}
          >
            <Trash2 size={14} />
            프로젝트 삭제
          </button>
        </details>
      ) : null}
      <details className="personal-storage-details">
        <summary>
          <HardDrive size={15} aria-hidden="true" />
          이 기기에 보관
          <ChevronDown size={14} aria-hidden="true" />
        </summary>
        <p className="personal-storage-note">{storageNote}</p>
        {!hasDesktopPersonalStore() ? (
          <p className="personal-storage-note" role="status">
            {offlineReady
              ? "앱의 오프라인 준비가 끝났습니다. 이 브라우저에서 다시 열어 개인 작업을 이어갈 수 있습니다."
              : "오프라인 재방문을 준비 중입니다. 지금 열린 캔버스의 개인 편집과 기기 저장은 사용할 수 있습니다."}
          </p>
        ) : null}
      </details>
    </div>
  );
  return (
    <>
      {pluginOpen && auth ? (
        <PluginDialog
          auth={auth}
          canvasId={canvas?.id}
          plugins={plugins}
          onClose={() => setPluginOpen(false)}
          onInstalled={loadPlugins}
        />
      ) : null}
      {loading ? (
        <main className="workspace-home">
          <p role="status">이 기기의 개인 작업을 여는 중…</p>
        </main>
      ) : auth && canvas && currentProject && !dashboard ? (
        <DockWorkspace
          key={authScope(auth)}
          auth={auth}
          canvas={canvas}
          canvases={canvases}
          projects={projects}
          project={currentProject}
          plugins={plugins}
          sidebar={sidebar}
          setSelectedCanvas={selectCanvas}
          onShare={() => (teamAuth ? setShare(true) : onAccount())}
          onExport={download}
          onDashboard={() => void openHome()}
          onRoleChange={noop}
          onSession={receiveSession}
          onSessions={receiveSessions}
          active={active}
        />
      ) : (
        <div className="workspace-home dashboard-home personal-dashboard">
          <header>
            <div className="personal-home-brand">
              <button
                type="button"
                className="personal-home-menu"
                aria-label="개인 작업 탐색 열기"
                aria-haspopup="dialog"
                aria-expanded={homeNavigationOpen}
                onClick={() => setHomeNavigationOpen(true)}
              >
                <Menu size={20} />
              </button>
              <Brand />
              <strong>WorkAnything</strong>
            </div>
            <button onClick={onAccount}>
              <Settings size={16} />
              계정 및 협업
            </button>
          </header>
          <div className="workspace-home-body">
            <aside>{homeNavigationOpen ? null : sidebar}</aside>
            <main
              className="personal-document-list personal-home"
              aria-label="개인 작업"
            >
              <div className="personal-home-header">
                <div>
                  <h1>개인 작업</h1>
                  <p>생각을 펼치고, 자료를 모으고, 하던 작업을 이어가세요.</p>
                </div>
                <label className="personal-home-project-picker">
                  프로젝트
                  <select
                    aria-label="작업할 개인 프로젝트"
                    value={projectId}
                    disabled={creatingTemplate !== null || deleting}
                    onChange={(event) => void openHome(event.target.value)}
                  >
                    {projects.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.title}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <section aria-labelledby="personal-create-heading">
                <div className="personal-home-section-heading">
                  <h2 id="personal-create-heading">새로 만들기</h2>
                </div>
                <div className="personal-create-grid">
                  {CANVAS_TEMPLATES.map((item) => (
                    <button
                      type="button"
                      key={item.id}
                      className={`personal-template-tile${item.id === "blank" ? " personal-template-blank" : ""}`}
                      disabled={
                        !auth ||
                        !currentProject ||
                        deleting ||
                        creatingTemplate !== null
                      }
                      aria-busy={creatingTemplate === item.id}
                      aria-label={
                        item.id === "blank"
                          ? "빈 캔버스로 시작"
                          : `${item.title}로 시작`
                      }
                      onClick={() => void createFromTemplate(item.id)}
                    >
                      <CanvasTemplateThumbnail template={item.id} />
                      <span className="personal-template-copy">
                        <strong className="personal-template-title">
                          {creatingTemplate === item.id
                            ? "캔버스 만드는 중…"
                            : item.id === "blank"
                              ? "새 캔버스"
                              : item.title}
                        </strong>
                        <span className="personal-template-description">
                          {item.description}
                        </span>
                      </span>
                      <ArrowUpRight
                        className="personal-template-arrow"
                        size={17}
                        aria-hidden="true"
                      />
                    </button>
                  ))}
                </div>
                <p
                  className="personal-create-status"
                  role={creationError ? "alert" : "status"}
                  aria-live="polite"
                >
                  {creationError ||
                    (creatingTemplate
                      ? "선택한 구성으로 새 캔버스를 만들고 있습니다."
                      : "")}
                </p>
              </section>
              <section aria-labelledby="personal-recent-heading">
                <div className="personal-home-section-heading">
                  <div className="personal-home-section-title">
                    <h2 id="personal-recent-heading">내 캔버스</h2>
                    <span aria-live="polite">
                      {normalizedQuery
                        ? `${visibleCanvases.length} / ${currentCanvases.length}`
                        : currentCanvases.length}
                      개
                    </span>
                  </div>
                  <div className="personal-canvas-search">
                    <Search size={16} aria-hidden="true" />
                    <input
                      ref={searchInput}
                      type="search"
                      aria-label="내 캔버스 검색"
                      placeholder="캔버스 검색"
                      value={canvasQuery}
                      onChange={(event) => setCanvasQuery(event.target.value)}
                    />
                    {canvasQuery ? (
                      <button
                        type="button"
                        aria-label="캔버스 검색 지우기"
                        onClick={() => {
                          setCanvasQuery("");
                          searchInput.current?.focus();
                        }}
                      >
                        <X size={15} aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                </div>
                <div className="personal-recent-grid">
                  {visibleCanvases.map((item) => (
                    <button
                      type="button"
                      key={item.id}
                      disabled={creatingTemplate !== null || deleting}
                      onClick={() => selectCanvas(item)}
                    >
                      <PersonalCanvasThumbnail
                        title={item.title}
                        description={item.description}
                      />
                      <span className="personal-document-name">
                        <FileText size={16} aria-hidden="true" />
                        <span>
                          <strong>{item.title}</strong>
                          {item.description ? (
                            <span className="personal-document-description">
                              {item.description}
                            </span>
                          ) : null}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
                {!currentCanvases.length ? (
                  <p className="personal-home-empty">
                    아직 캔버스가 없습니다. 위에서 시작할 카드를 선택하세요.
                  </p>
                ) : null}
                {currentCanvases.length > 0 && visibleCanvases.length === 0 ? (
                  <div className="personal-home-no-results" role="status">
                    <Search size={24} aria-hidden="true" />
                    <h3>일치하는 캔버스가 없습니다</h3>
                    <p>다른 이름이나 설명으로 검색해 보세요.</p>
                    <button
                      type="button"
                      onClick={() => {
                        setCanvasQuery("");
                        searchInput.current?.focus();
                      }}
                    >
                      모든 캔버스 보기
                    </button>
                  </div>
                ) : null}
              </section>
            </main>
          </div>
          {homeNavigationOpen ? (
            <Dialog
              title="개인 작업 탐색"
              onClose={() => setHomeNavigationOpen(false)}
            >
              {sidebar}
            </Dialog>
          ) : null}
        </div>
      )}
      {error ? (
        <div className="personal-error" role="alert">
          <CircleAlert size={18} />
          <span>{error}</span>
          <button
            onClick={() => {
              void (async () => {
                if (needsRecovery && currentProject && canvas) {
                  await savePersonalRecovery(
                    currentProject,
                    canvas,
                    auth?.user.id,
                  );
                  setNeedsRecovery(false);
                }
                for (const retry of metadataRetries.current.values())
                  await retry();
                metadataRetries.current.clear();
                if (session.current) await session.current.retryStorage();
                setError("");
              })().catch((failure) => setError(failure.message));
            }}
          >
            다시 시도
          </button>
          <button aria-label="알림 닫기" onClick={() => setError("")}>
            닫기
          </button>
        </div>
      ) : null}
      {prompt ? (
        <NameDialog
          prompt={prompt}
          onClose={() => setPrompt(null)}
          onSubmit={async (title) => {
            if (prompt.type === "project") {
              const project = await createPersonalProject(title);
              const created = await createPersonalCanvas(
                project.id,
                "새 캔버스",
              );
              setProjects((current) => [...current, project]);
              setCanvases((current) => [...current, created]);
              selectCanvas(created);
            } else {
              await renamePersonalProject(projectId, title);
              setProjects((current) =>
                current.map((item) =>
                  item.id === projectId ? { ...item, title } : item,
                ),
              );
            }
            setPrompt(null);
          }}
        />
      ) : null}
      {share && canvas && teamAuth && session.current ? (
        <TeamCopyDialog
          key={authScope(teamAuth)}
          auth={teamAuth}
          canvas={canvas}
          session={session.current}
          onClose={() => setShare(false)}
          onOpen={(value) => {
            setShare(false);
            history.replaceState(
              null,
              "",
              teamCanvasHash(value.id, teamAuth.serverUrl),
            );
            onTeam();
          }}
        />
      ) : null}
    </>
  );
}
