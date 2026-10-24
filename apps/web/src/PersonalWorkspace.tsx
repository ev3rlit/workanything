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
} from "lucide-react";
import { Editor, NameDialog, PluginDialog } from "./App";
import type { DocumentSession } from "./document";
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
  type: "project" | "canvas" | "rename-project";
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
  const [dashboard, setDashboard] = useState(false);
  const [prompt, setPrompt] = useState<NamePrompt | null>(null);
  const [error, setError] = useState("");
  const [share, setShare] = useState(false);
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
  async function remove(kind: "project" | "canvas") {
    if (deleting || !currentProject || (kind === "canvas" && !canvas)) return;
    const target = kind === "project" ? currentProject : canvas!;
    if (
      !window.confirm(
        `「${target.title}」${kind === "project" ? "와 이 프로젝트의 모든 캔버스·첨부를" : " 캔버스와 첨부를"} 이 기기에서 삭제할까요? 문서 undo로 복구되지 않습니다.`,
      )
    )
      return;
    setDeleting(true);
    try {
      await session.current?.flushLocal();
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
    <div className="project-navigation personal-navigation">
      <div className="personal-navigation-heading">
        <HardDrive size={16} />
        개인 작업
      </div>
      <p className="personal-storage-note">{storageNote}</p>
      {!hasDesktopPersonalStore() ? (
        <p className="personal-storage-note" role="status">
          {offlineReady
            ? "앱의 오프라인 준비가 끝났습니다. 이 브라우저에서 다시 열어 개인 작업을 이어갈 수 있습니다."
            : "오프라인 재방문을 준비 중입니다. 지금 열린 캔버스의 개인 편집과 기기 저장은 사용할 수 있습니다."}
        </p>
      ) : null}
      <button className="canvas-nav-item" onClick={() => setDashboard(true)}>
        <Folder size={16} />
        개인 문서함
      </button>
      <div className="project-picker">
        <Folder size={17} />
        <label className="sr-only" htmlFor="personal-project-choice">
          개인 프로젝트
        </label>
        <select
          id="personal-project-choice"
          value={projectId}
          onChange={(event) => {
            setProjectId(event.target.value);
            setDashboard(true);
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
          onClick={() =>
            setPrompt({ type: "project", title: "새 개인 프로젝트", value: "" })
          }
        >
          <Plus size={16} />
        </button>
      </div>
      <div className="canvas-list-heading">
        <span>캔버스</span>
        <button
          className="icon-button"
          aria-label="새 개인 캔버스"
          onClick={() =>
            setPrompt({ type: "canvas", title: "새 개인 캔버스", value: "" })
          }
          disabled={!currentProject || deleting}
        >
          <Plus size={16} />
        </button>
      </div>
      <nav aria-label="개인 캔버스">
        {currentCanvases.map((item) => (
          <button
            key={item.id}
            className={`canvas-nav-item ${item.id === canvas?.id ? "active" : ""}`}
            onClick={() => selectCanvas(item)}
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
            disabled={!canvas || deleting}
          >
            <Trash2 size={14} />
            현재 캔버스 삭제
          </button>
          <button onClick={() => void remove("project")} disabled={deleting}>
            <Trash2 size={14} />
            프로젝트 삭제
          </button>
        </details>
      ) : null}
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
        <Editor
          key={canvas.id}
          auth={auth}
          canvas={canvas}
          project={currentProject}
          plugins={plugins}
          sidebar={sidebar}
          setSelectedCanvas={selectCanvas}
          onShare={() => (teamAuth ? setShare(true) : onAccount())}
          onExport={download}
          onDashboard={() => setDashboard(true)}
          onRoleChange={noop}
          onSession={receiveSession}
          active={active}
        />
      ) : (
        <div className="workspace-home dashboard-home">
          <header>
            <strong>WorkAnything · 개인 작업</strong>
            <button onClick={onAccount}>
              <Settings size={16} />
              계정 및 협업
            </button>
          </header>
          <div className="workspace-home-body">
            <aside>{sidebar}</aside>
            <main className="personal-document-list">
              <h1>{currentProject?.title ?? "개인 문서함"}</h1>
              <p>
                이 기기에 저장한 개인 캔버스입니다. 팀에 사본을 만들기 전까지
                계정이나 서버로 전송하지 않습니다.
              </p>
              <div className="personal-documents">
                {currentCanvases.map((item) => (
                  <button key={item.id} onClick={() => selectCanvas(item)}>
                    <FileText size={20} />
                    <span className="personal-document-name">
                      <strong>{item.title}</strong>
                      {item.description ? (
                        <span className="personal-document-description">
                          {item.description}
                        </span>
                      ) : null}
                    </span>
                    <small>개인 캔버스</small>
                  </button>
                ))}
              </div>
              <button
                className="primary"
                onClick={() =>
                  setPrompt({
                    type: "canvas",
                    title: "새 개인 캔버스",
                    value: "",
                  })
                }
                disabled={!currentProject}
              >
                <Plus size={16} />새 개인 캔버스
              </button>
            </main>
          </div>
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
            } else if (prompt.type === "canvas") {
              const created = await createPersonalCanvas(projectId, title);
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
