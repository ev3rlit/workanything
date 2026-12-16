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
  Layers,
  PanelLeftClose,
} from "lucide-react";
import ProjectFolders from "./ProjectFolders";
import { hasProjectFiles } from "./projectFiles";
import LocalProjectHome, {
  ProjectAdd,
  ProjectMenu,
  ProjectBack,
  type LocalProject,
  type ProjectAction,
} from "./LocalProjectHome";
import { frameNewWorkspace } from "./ade/opening";
import { flushLinkedFiles } from "./projectFileController";
import "./canvas-navigator.css";
import { Brand, Dialog, NameDialog, PluginDialog } from "./App";
import DockWorkspace from "./DockWorkspace";
import { encode, type DocumentSession } from "./document";
import * as Y from "yjs";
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
  desktopPersonalCall,
  selectProjectSession,
  currentProjectSession,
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
  const [legacyProjects, setLegacyProjects] = useState<Project[]>([]);
  const [projectFiles, setProjectFiles] = useState<LocalProject[]>([]);
  const [activeFile, setActiveFile] = useState<LocalProject | null>(null);
  const [projectsHome, setProjectsHome] = useState(true);
  const [projectBusy, setProjectBusy] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [canvases, setCanvases] = useState<Canvas[]>([]);
  const [projectId, setProjectId] = useState("");
  const [canvas, setCanvas] = useState<Canvas | null>(null);
  const [dashboard, setDashboard] = useState(true);
  const [canvasQuery, setCanvasQuery] = useState("");
  const [homeNavigationOpen, setHomeNavigationOpen] = useState(false);
  const folders = hasProjectFiles();
  const [homePane, setHomePane] = useState<"files" | "hierarchy" | null>(() =>
    folders && window.innerWidth > 700 ? "files" : null,
  );
  useEffect(() => {
    const small = matchMedia("(max-width: 700px)");
    const fold = () => {
      if (small.matches) setHomePane(null);
    };
    small.addEventListener("change", fold);
    return () => small.removeEventListener("change", fold);
  }, []);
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
        hasDesktopPersonalStore()
          ? desktopPersonalCall<{
              projects: Project[];
              canvases: Canvas[];
              lastCanvasId: string;
            }>("readPersonalWorkspace")
          : ensurePersonalWorkspace(),
      ]);
      if (workerResult.status === "fulfilled")
        initializedWorker = workerResult.value;
      else throw workerResult.reason;
      if (workspaceResult.status === "rejected") throw workspaceResult.reason;
      const worker = initializedWorker,
        workspace = workspaceResult.value;
      setAuth(worker);
      setProjects(workspace.projects);
      if (!currentProjectSession()) setLegacyProjects(workspace.projects);
      if (hasDesktopPersonalStore())
        setProjectFiles(
          await desktopPersonalCall<LocalProject[]>(
            "listProjectFiles",
            {},
            null,
          ),
        );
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
    const selectedSession = currentProjectSession();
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
    void setPersonalLastCanvas(value.id, selectedSession).catch((failure) => {
      metadataRetries.current.set("lastCanvas", () =>
        setPersonalLastCanvas(value.id, selectedSession),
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
      await flushLinkedFiles();
      await Promise.all(sessions.current.map((value) => value.flushLocal()));
      session.current = null;
      pluginSessionCleanup.current?.();
      pluginSessionCleanup.current = null;
      pendingCanvasFocus.current = null;
      if (nextProjectId !== undefined) setProjectId(nextProjectId);
      setCanvasQuery("");
      setCreationError("");
      setTemplatesOpen(false);
      if (window.innerWidth <= 700) setHomePane(null);
      setDashboard(true);
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "현재 문서를 저장한 뒤 개인 작업으로 돌아가세요.",
      );
    }
  }, []);
  async function flushProject() {
    await flushLinkedFiles();
    await Promise.all(sessions.current.map((value) => value.flushLocal()));
  }
  const flushHandler = useRef(flushProject);
  flushHandler.current = flushProject;
  useEffect(() => {
    if (!active) return;
    const save = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === "s" &&
        !event.shiftKey
      ) {
        event.preventDefault();
        if (event.isComposing) return;
        void flushHandler
          .current()
          .catch((failure) => setError(failure.message));
      }
    };
    window.addEventListener("keydown", save, true);
    return () => window.removeEventListener("keydown", save, true);
  }, [active]);
  async function openProjectList() {
    try {
      await flushProject();
      if (hasDesktopPersonalStore())
        setProjectFiles(
          await desktopPersonalCall<LocalProject[]>(
            "listProjectFiles",
            {},
            null,
          ),
        );
      setDashboard(true);
      setProjectsHome(true);
      setError("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  }
  async function enterFile(file: LocalProject, recovered = false) {
    if (!recovered) await flushProject();
    const previous = currentProjectSession();
    session.current = null;
    pluginSessionCleanup.current?.();
    pluginSessionCleanup.current = null;
    setDashboard(true);
    setCanvas(null);
    sessions.current = [];
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    if (previous && previous !== file.session)
      await desktopPersonalCall(
        "closeProjectFile",
        { session: previous },
        null,
      );
    await selectProjectSession(file.session, Boolean(file.readOnly));
    if (file.folderConnected) {
      try {
        const key = `workanything.navigator.v1.${file.session}.${file.projectId}`;
        if (!localStorage.getItem(key))
          localStorage.setItem(
            key,
            JSON.stringify({ mode: "files", width: 260 }),
          );
      } catch {
        /* Optional view state. */
      }
    }
    setActiveFile(file);
    setTemplatesOpen(false);
    await initialize();
    setProjectsHome(false);
    setHomePane(
      file.folderConnected && folders && window.innerWidth > 700
        ? "files"
        : null,
    );
    setDashboard(!file.created);
    setError(
      file.folderError
        ? `프로젝트는 저장했습니다. 폴더 연결을 다시 시도하세요. ${file.folderError}`
        : recovered
          ? "원본 저장에 실패해 현재 캔버스를 새 사본에 보존했습니다. 연결 파일의 초안은 원래 프로젝트에 남아 있습니다."
          : "",
    );
  }
  const projectOpenHandler = useRef<() => Promise<void>>(async () => {});
  projectOpenHandler.current = async () => {
    if (projectBusy) return;
    try {
      await flushProject();
      const file = await desktopPersonalCall<LocalProject | null>(
        "takeProjectOpen",
        {},
        null,
      );
      if (file) await enterFile(file);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  };
  useEffect(() => {
    if (loading || !hasDesktopPersonalStore()) return;
    const bridge = (
      window as typeof window & {
        workanythingPersonal?: {
          onProjectOpen?: (callback: () => void) => () => void;
        };
      }
    ).workanythingPersonal;
    const check = () => void projectOpenHandler.current();
    const cleanup = bridge?.onProjectOpen?.(check);
    check();
    return cleanup;
  }, [loading]);
  async function projectAction(
    action:
      | ProjectAction
      | "openRecentProject"
      | "saveProjectAs"
      | "exportPersonalProject",
    file?: LocalProject,
  ) {
    if (projectBusy) return;
    setProjectBusy(true);
    setError("");
    try {
      let recovering = false;
      try {
        await flushProject();
      } catch (failure) {
        if (action !== "saveProjectAs") throw failure;
        recovering = true;
      }
      const result = await desktopPersonalCall<LocalProject | null>(
        action,
        {
          session: file?.session ?? activeFile?.session,
          projectId,
          recover: recovering,
          snapshots:
            action === "saveProjectAs"
              ? sessions.current.map((value) => ({
                  id: value.canvasId,
                  state: encode(Y.encodeStateAsUpdate(value.doc)),
                }))
              : [],
        },
        null,
      );
      if (result) await enterFile(result, recovering);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setProjectBusy(false);
    }
  }
  async function enterLegacy(project: Project) {
    if (projectBusy) return;
    setProjectBusy(true);
    try {
      await flushProject();
      setDashboard(true);
      setCanvas(null);
      sessions.current = [];
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      const previous = currentProjectSession();
      if (previous)
        await desktopPersonalCall(
          "closeProjectFile",
          { session: previous },
          null,
        );
      await selectProjectSession(null);
      setActiveFile(null);
      setTemplatesOpen(false);
      await initialize();
      setProjectId(project.id);
      setProjectsHome(false);
      setError("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setProjectBusy(false);
    }
  }
  async function closeFile() {
    try {
      await flushProject();
      setDashboard(true);
      setCanvas(null);
      sessions.current = [];
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      if (activeFile)
        await desktopPersonalCall(
          "closeProjectFile",
          { session: activeFile.session },
          null,
        );
      await selectProjectSession(null);
      setActiveFile(null);
      await initialize();
      setProjectsHome(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  }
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
    if (
      creating.current ||
      deleting ||
      !auth ||
      auth.readOnly ||
      !currentProject
    )
      return;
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
      const initialObjects = await loadCanvasTemplateObjects(template, {
        project: projectId,
        personal: true,
      });
      const created = await createPersonalCanvas(
        projectId,
        title,
        initialObjects,
      );
      if (template === "ade-game")
        frameNewWorkspace(created.id, initialObjects);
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
        {hasDesktopPersonalStore() ? (
          <ProjectAdd
            busy={projectBusy}
            onAction={(action) => void projectAction(action)}
          />
        ) : (
          <button
            className="icon-button"
            aria-label="새 개인 프로젝트"
            disabled={creatingTemplate !== null || deleting}
            onClick={() =>
              setPrompt({
                type: "project",
                title: "새 개인 프로젝트",
                value: "",
              })
            }
          >
            <Plus size={16} />
          </button>
        )}
      </div>
      <button onClick={() => void openProjectList()}>프로젝트 목록</button>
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
          {activeFile ? (
            <button
              disabled={projectBusy}
              onClick={() => void projectAction("saveProjectAs")}
            >
              다른 이름으로 저장…
            </button>
          ) : hasDesktopPersonalStore() ? (
            <button
              disabled={projectBusy}
              onClick={() => void projectAction("exportPersonalProject")}
            >
              프로젝트 파일로 저장…
            </button>
          ) : null}
          {!activeFile ? (
            <button
              onClick={() => void remove("project")}
              disabled={deleting || creatingTemplate !== null}
            >
              <Trash2 size={14} />
              프로젝트 삭제
            </button>
          ) : null}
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
      ) : projectsHome ? (
        <LocalProjectHome
          files={projectFiles}
          projects={legacyProjects}
          busy={projectBusy}
          error={error}
          onAction={(action) => void projectAction(action)}
          onFile={(file) =>
            void projectAction(
              file.missing ? "chooseProjectFile" : "openRecentProject",
              file,
            )
          }
          onProject={(project) => void enterLegacy(project)}
          onAccount={onAccount}
          onWebCreate={() =>
            setPrompt({ type: "project", title: "새 프로젝트", value: "" })
          }
          onReveal={(file) => {
            void desktopPersonalCall(
              "showProjectFile",
              { session: file.session },
              null,
            ).catch((failure) => setError(failure.message));
          }}
          onRemove={(file) => {
            void desktopPersonalCall(
              "forgetProjectFile",
              { session: file.session },
              null,
            )
              .then(async () => {
                setProjectFiles(
                  await desktopPersonalCall<LocalProject[]>(
                    "listProjectFiles",
                    {},
                    null,
                  ),
                );
                if (activeFile?.session === file.session) {
                  await selectProjectSession(null);
                  setActiveFile(null);
                  await initialize();
                }
              })
              .catch((failure) => setError(failure.message));
          }}
        />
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
          projectMenu={
            hasDesktopPersonalStore()
              ? (close) => (
                  <details className="editor-project-menu">
                    <summary>프로젝트</summary>
                    <button
                      onClick={() => {
                        close();
                        void openProjectList();
                      }}
                    >
                      프로젝트 목록
                    </button>
                    <button
                      onClick={() => {
                        close();
                        void projectAction(
                          activeFile
                            ? "saveProjectAs"
                            : "exportPersonalProject",
                        );
                      }}
                    >
                      {activeFile
                        ? "다른 이름으로 저장…"
                        : "프로젝트 파일로 저장…"}
                    </button>
                    <button
                      onClick={() => {
                        close();
                        void projectAction("newProjectFile");
                      }}
                    >
                      새 프로젝트 파일…
                    </button>
                    <button
                      onClick={() => {
                        close();
                        void projectAction("chooseProjectFolder");
                      }}
                    >
                      기존 폴더에서 시작…
                    </button>
                    <button
                      onClick={() => {
                        close();
                        void projectAction("chooseProjectFile");
                      }}
                    >
                      프로젝트 파일 열기…
                    </button>
                    {activeFile ? (
                      <button
                        onClick={() => {
                          close();
                          void closeFile();
                        }}
                      >
                        프로젝트 닫기
                      </button>
                    ) : null}
                  </details>
                )
              : undefined
          }
          onRoleChange={noop}
          onSession={receiveSession}
          onSessions={receiveSessions}
          active={active}
        />
      ) : (
        <div
          className="workspace-home dashboard-home personal-dashboard"
          data-wa-save-state={JSON.stringify({ version: 1, kind: "none" })}
        >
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
            <aside
              className="canvas-navigator home-project-navigator"
              data-folders={folders || undefined}
              data-open={homePane !== null}
              onKeyDown={(e) => {
                if (e.key === "Escape" && !e.nativeEvent.isComposing) {
                  e.stopPropagation();
                  setHomePane(null);
                }
              }}
            >
              <nav className="canvas-activity-bar" aria-label="개인 작업 탐색">
                {folders && (
                  <button
                    title="프로젝트 폴더"
                    aria-label="프로젝트 폴더"
                    aria-expanded={homePane === "files"}
                    aria-pressed={homePane === "files"}
                    onClick={() =>
                      setHomePane((value) =>
                        value === "files" ? null : "files",
                      )
                    }
                  >
                    <Folder size={21} />
                  </button>
                )}
                <button
                  title="캔버스 검색"
                  aria-label="캔버스 검색"
                  onClick={() => {
                    if (window.innerWidth <= 700) setHomePane(null);
                    searchInput.current?.focus();
                  }}
                >
                  <Search size={21} />
                </button>
                <button
                  title="프로젝트·캔버스"
                  aria-label="프로젝트·캔버스"
                  aria-expanded={homePane === "hierarchy"}
                  aria-pressed={homePane === "hierarchy"}
                  onClick={() =>
                    setHomePane((value) =>
                      value === "hierarchy" ? null : "hierarchy",
                    )
                  }
                >
                  <Layers size={21} />
                </button>
              </nav>
              <div
                className="canvas-navigator-panel"
                hidden={homePane === null}
              >
                <div className="navigator-view" hidden={homePane !== "files"}>
                  {folders && currentProject && (
                    <ProjectFolders
                      key={currentProject.id}
                      project={currentProject.id}
                    />
                  )}
                </div>
                <div
                  className="navigator-view"
                  hidden={homePane !== "hierarchy"}
                >
                  {homeNavigationOpen ? null : sidebar}
                </div>
                <button
                  className="navigator-collapse"
                  title="사이드바 접기"
                  aria-label="사이드바 접기"
                  onClick={() => setHomePane(null)}
                >
                  <PanelLeftClose size={16} />
                </button>
              </div>
            </aside>
            <main
              className="personal-document-list personal-home"
              aria-label="개인 작업"
            >
              <ProjectBack onClick={() => void openProjectList()} />
              <div className="personal-home-header">
                <div>
                  <h1>{currentProject?.title ?? "캔버스"}</h1>
                  {activeFile?.readOnly ? <p>읽기 전용</p> : null}
                </div>
                <div className="project-home-actions">
                  {hasDesktopPersonalStore() ? (
                    <ProjectAdd
                      busy={projectBusy}
                      onAction={(action) => void projectAction(action)}
                    />
                  ) : null}
                  {hasDesktopPersonalStore() ? (
                    <ProjectMenu>
                      {activeFile ? (
                        <button
                          disabled={projectBusy}
                          onClick={() => void closeFile()}
                        >
                          프로젝트 닫기
                        </button>
                      ) : null}
                      {hasDesktopPersonalStore() ? (
                        <button
                          disabled={projectBusy}
                          onClick={() =>
                            void projectAction(
                              activeFile
                                ? "saveProjectAs"
                                : "exportPersonalProject",
                            )
                          }
                        >
                          {activeFile
                            ? "다른 이름으로 저장…"
                            : "프로젝트 파일로 저장…"}
                        </button>
                      ) : null}
                    </ProjectMenu>
                  ) : null}
                </div>
              </div>
              <section aria-labelledby="personal-create-heading">
                <div className="personal-home-section-heading">
                  <h2 id="personal-create-heading" className="sr-only">
                    새 캔버스
                  </h2>
                  <div className="project-home-actions">
                    <button
                      disabled={
                        !auth ||
                        !currentProject ||
                        auth.readOnly ||
                        creatingTemplate !== null
                      }
                      onClick={() => void createFromTemplate("blank")}
                    >
                      <Plus size={16} />새 캔버스
                    </button>
                    <button
                      disabled={auth?.readOnly}
                      aria-expanded={templatesOpen}
                      onClick={() => setTemplatesOpen((value) => !value)}
                    >
                      템플릿…
                    </button>
                  </div>
                </div>
                <div className="personal-create-grid" hidden={!templatesOpen}>
                  {CANVAS_TEMPLATES.filter((item) => item.id !== "blank").map(
                    (item) => (
                      <button
                        type="button"
                        key={item.id}
                        className={`personal-template-tile${item.id === "blank" ? " personal-template-blank" : ""}`}
                        disabled={
                          !auth ||
                          !currentProject ||
                          Boolean(auth?.readOnly) ||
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
                    ),
                  )}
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
      {error && !projectsHome ? (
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
              setLegacyProjects((current) => [...current, project]);
              setCanvases((current) => [...current, created]);
              setProjectsHome(false);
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
