import {
  useCallback,
  useEffect,
  useRef,
  useMemo,
  useState,
  useSyncExternalStore,
  lazy,
  type FormEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import type { EditorDockTargets } from "./docking";
import DockWorkspace from "./DockWorkspace";
import { EditorActivity, ActiveEditorSurface } from "./EditorActivity";
import { useEditorPanels } from "./useEditorPanels";
import {
  ArrowLeft,
  Check,
  ChevronRight,
  CircleAlert,
  Cloud,
  CloudOff,
  Code2,
  Download,
  Eye,
  FileText,
  Folder,
  History as HistoryIcon,
  HardDrive,
  Layers,
  Loader2,
  LogOut,
  Menu,
  MoreHorizontal,
  Plus,
  Puzzle,
  RefreshCw,
  Search,
  Share2,
  Square,
  StickyNote,
  Terminal,
  Trash2,
  Pencil,
  Users,
  Settings,
  X,
  Palette,
} from "lucide-react";
import EditorMenu from "./EditorMenu";
import { ViewPreferences } from "./DeviceSettings";
import BrowserDesignLink from "./BrowserDesignLink";
import {
  api,
  ApiError,
  readAuth,
  readLocal,
  writeLocal,
  writeAuth,
  authScope,
  normalizeServerUrl,
  type Auth,
  type Canvas,
  type Member,
  type Project,
  type Role,
} from "./api";
import RecoveryNotice from "./RecoveryNotice";
import PersonalWorkspace from "./PersonalWorkspace";
import Suspense, { PanelBoundary } from "./PanelBoundary";
import AccountSettings from "./AccountSettings";
import { renamePersonalCanvas } from "./personalStore";
import { objectSearchText, revealObject } from "./objectSearch";
import { DocumentSession } from "./document";
import { frameNewWorkspace } from "./ade/opening";
import {
  CANVAS_TEMPLATES,
  loadCanvasTemplateObjects,
  type CanvasTemplateId,
} from "./canvasTemplates";
import "./canvas-templates.css";
import {
  documentSaveState,
  NO_CURRENT_DOCUMENT,
  quietSaveState,
} from "./saveState";
import CanvasComments, { type CommentRequest } from "./CanvasComments";
import CanvasView from "./CanvasView";
import Inspector, { InspectorDocumentTools } from "./Inspector";
import type { Plugin, PluginType } from "./content";
import { METADATA_KINDS, isLibraryDefinition } from "./design";
import {
  CANVAS_INFO_ID,
  CANVAS_INFO_NAMESPACE,
  readFrameLink,
  recoveryKey,
  landingKey,
  prefersDashboard,
  teamCanvasHash,
  teamLinkTarget,
  type Recovery,
} from "./teamModel";
const Dashboard = lazy(() => import("./Dashboard"));
const TeamPanel = lazy(() => import("./TeamPanel"));
const TransferPanel = lazy(() => import("./TransferPanel"));
const AgentPanel = lazy(() => import("./AgentPanel"));
const SnapshotView = lazy(() => import("./SnapshotView"));
const HistoryPanel = lazy(() =>
  import("./SnapshotView").then((module) => ({ default: module.HistoryPanel })),
);
const IdentityPanel = lazy(() => import("./IdentityPanel"));
const IdentityLogin = lazy(() =>
  import("./IdentityPanel").then((module) => ({
    default: module.IdentityLogin,
  })),
);
const ExtensionManager = lazy(() =>
  import("./ExtensionView").then((module) => ({
    default: module.ExtensionManager,
  })),
);
const DesignDocumentPanel = lazy(() =>
  import("./DesignPanel").then((module) => ({
    default: module.DesignDocumentPanel,
  })),
);

export function Dialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    const previous =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const update = () => {
      const node = ref.current;
      if (!node) return;
      if (node.closest("[hidden]")) {
        if (node.open) node.close();
      } else if (!node.open) node.showModal();
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, {
      subtree: true,
      attributes: true,
      attributeFilter: ["hidden"],
    });
    return () => {
      observer.disconnect();
      if (dialog?.open) dialog.close();
      queueMicrotask(() => {
        if (previous?.isConnected && !previous.closest("[hidden]"))
          previous.focus({ preventScroll: true });
      });
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={onClose}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
    >
      <div className="dialog-heading">
        <h2>{title}</h2>
        <button aria-label="닫기" onClick={onClose}>
          <X size={18} />
        </button>
      </div>
      {children}
    </dialog>
  );
}

function Login({ onAuth }: { onAuth: (auth: Auth) => void }) {
  const [register, setRegister] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [invitation, setInvitation] = useState(
      () => new URLSearchParams(location.search).get("invite") ?? "",
    );
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      const auth = await api<Auth>(
        register ? "/register" : "/login",
        null,
        "POST",
        {
          email: form.get("email"),
          password: form.get("password"),
          ...(register
            ? {
                name: form.get("name"),
                ...(invitation.trim() ? { invite: invitation.trim() } : {}),
              }
            : {}),
        },
      );
      onAuth(auth);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "서버에 연결할 수 없습니다. 서버 실행 상태를 확인하세요.",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="auth-page" data-wa-save-state={NO_CURRENT_DOCUMENT}>
      <div className="auth-brand">
        <Brand />
        <span>WorkAnything</span>
      </div>
      <div className="auth-layout">
        <div className="auth-intro">
          <h1>
            아이디어에서 실행까지,
            <br />
            같은 캔버스에서.
          </h1>
          <p>
            메모, 문서, 코드와 자료를 모으고
            <br />
            팀원과 실시간으로 함께 편집하세요.
          </p>
          <div className="auth-composition" aria-hidden="true">
            <div className="composition-note">
              어떤 문제를
              <br />
              함께 풀까요?
            </div>
            <div className="composition-doc">
              <FileText size={24} />
              <span>기획과 맥락</span>
              <i />
              <i />
              <i />
            </div>
            <div className="composition-code">
              <Code2 size={20} />
              <code>idea → build → share</code>
            </div>
          </div>
          <div className="auth-principles">
            <span>
              <Users size={15} />
              실시간 공동 편집
            </span>
            <span>
              <Cloud size={15} />내 서버에서 운영
            </span>
            <span>
              <Terminal size={15} />
              사용 중인 에이전트 연결
            </span>
          </div>
        </div>
        <div className="auth-form-area">
          <h2>{register ? "함께할 계정 만들기" : "작업 공간에 로그인"}</h2>
          <p>현재 연결된 WorkAnything 서버의 계정으로 시작합니다.</p>
          <form onSubmit={(event) => void submit(event)}>
            {register ? (
              <label>
                이름
                <input
                  name="name"
                  autoComplete="name"
                  required
                  maxLength={80}
                  autoFocus
                />
              </label>
            ) : null}
            <label>
              이메일
              <input
                type="email"
                name="email"
                autoComplete="email"
                required
                autoFocus={!register}
              />
            </label>
            <label>
              비밀번호
              <input
                type="password"
                name="password"
                autoComplete={register ? "new-password" : "current-password"}
                minLength={12}
                required
              />
            </label>
            <Suspense fallback={null}>
              <IdentityLogin
                onAuth={onAuth}
                register={register}
                invitation={invitation}
                onInvitationChange={setInvitation}
              />
            </Suspense>
            {error ? (
              <div className="error-banner" role="alert">
                <CircleAlert size={17} />
                {error}
              </div>
            ) : null}
            <button className="primary auth-submit" disabled={busy}>
              {busy ? <Loader2 size={16} className="spinning" /> : null}
              {register ? "계정 만들기" : "로그인"}
            </button>
          </form>
          <div className="auth-switch">
            {register ? "이미 계정이 있나요?" : "처음 사용하나요?"}
            <button
              onClick={() => {
                setRegister(!register);
                setError("");
              }}
            >
              {register ? "로그인" : "계정 만들기"}
            </button>
          </div>
          <p className="auth-footnote">
            AI 연결 없이도 사용할 수 있습니다.
            <br />
            개인 모델·계정은 공유 문서에 저장하지 않습니다.
          </p>
        </div>
      </div>
      <footer>WorkAnything · 팀이 소유하는 협업 작업 공간</footer>
    </main>
  );
}

export function Brand() {
  return (
    <svg
      className="brand-mark"
      width="28"
      height="28"
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
    >
      <rect x="1" y="1" width="26" height="26" rx="7" fill="#2559d6" />
      <path
        d="m6.5 9 3 11 4.5-8 4.5 8 3-11"
        stroke="white"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

type Prompt = {
  type: "project" | "canvas" | "rename-project" | "rename-canvas";
  title: string;
  value: string;
  category?: "board" | "design-system";
};
export function NameDialog({
  prompt,
  onClose,
  onSubmit,
}: {
  prompt: Prompt;
  onClose: () => void;
  onSubmit: (name: string, template: CanvasTemplateId) => Promise<void>;
}) {
  const [name, setName] = useState(prompt.value),
    [template, setTemplate] = useState<CanvasTemplateId>("blank"),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <Dialog title={prompt.title} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setBusy(true);
          void onSubmit(name.trim(), template)
            .catch((err) =>
              setError(
                err instanceof Error ? err.message : "요청에 실패했습니다",
              ),
            )
            .finally(() => setBusy(false));
        }}
      >
        <label>
          이름
          <input
            autoFocus
            aria-label="이름"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            maxLength={120}
          />
        </label>
        {prompt.type === "canvas" ? (
          <fieldset className="canvas-template-picker" disabled={busy}>
            <legend>템플릿</legend>
            {CANVAS_TEMPLATES.map((item) => (
              <label
                key={item.id}
                className={`canvas-template-choice ${template === item.id ? "selected" : ""}`}
              >
                <input
                  type="radio"
                  name="canvas-template"
                  value={item.id}
                  checked={template === item.id}
                  onChange={() => {
                    if (
                      !name.trim() ||
                      name ===
                        CANVAS_TEMPLATES.find(
                          (candidate) => candidate.id === template,
                        )?.title
                    )
                      setName(item.title);
                    setTemplate(item.id);
                  }}
                />
                <span>
                  <strong>{item.title}</strong>
                  <small>{item.description}</small>
                </span>
              </label>
            ))}
          </fieldset>
        ) : null}
        {error ? (
          <p className="field-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="dialog-actions">
          <button type="button" className="secondary" onClick={onClose}>
            취소
          </button>
          <button className="primary" disabled={busy || !name.trim()}>
            {busy ? "저장 중…" : "저장"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function ShareDialog({
  project,
  auth,
  onClose,
}: {
  project: Project;
  auth: Auth;
  onClose: () => void;
}) {
  const [members, setMembers] = useState<Member[]>([]),
    [email, setEmail] = useState(""),
    [role, setRole] = useState<Role>("editor"),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [copied, setCopied] = useState(false);
  const load = useCallback(
    () =>
      api<{ members: Member[] }>(`/projects/${project.id}/members`, auth.token)
        .then((value) => setMembers(value.members))
        .catch((err) => setError(err.message)),
    [project.id, auth.token],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const update = async (targetEmail: string, nextRole: Role) => {
    setBusy(true);
    setError("");
    try {
      await api(`/projects/${project.id}/members`, auth.token, "POST", {
        email: targetEmail,
        role: nextRole,
      });
      setEmail("");
      await load();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "공유 권한을 변경할 수 없습니다",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title="프로젝트 공유" onClose={onClose}>
      <p className="dialog-description">
        <strong>{project.title}</strong>의 모든 캔버스를 팀원과 공유합니다.
        팀원도 이 서버에 계정을 만들어야 합니다.
      </p>
      {project.role === "admin" ? (
        <form
          className="share-form"
          onSubmit={(event) => {
            event.preventDefault();
            void update(email, role);
          }}
        >
          <label>
            팀원 이메일
            <input
              type="email"
              aria-label="팀원 이메일"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              placeholder="team@example.com"
            />
          </label>
          <label>
            권한
            <select
              aria-label="초대 권한"
              value={role}
              onChange={(e) => setRole(e.target.value as Role)}
            >
              <option value="editor">편집 가능</option>
              <option value="viewer">보기 가능</option>
              <option value="admin">관리자</option>
            </select>
          </label>
          <button className="primary" disabled={busy}>
            추가
          </button>
        </form>
      ) : null}
      {error ? (
        <div className="error-banner" role="alert">
          {error}
        </div>
      ) : null}
      <div className="members-list">
        {members.map((member) => (
          <div
            className="member"
            key={member.id ?? member.userId ?? member.email}
          >
            <span className="avatar">{member.name?.slice(0, 1)}</span>
            <div>
              <strong>{member.name}</strong>
              <small>{member.email}</small>
            </div>
            {project.role === "admin" && member.email !== auth.user.email ? (
              <select
                aria-label={`${member.name} 권한`}
                value={member.role}
                disabled={busy}
                onChange={(e) =>
                  void update(member.email, e.target.value as Role)
                }
              >
                <option value="admin">관리자</option>
                <option value="editor">편집 가능</option>
                <option value="viewer">보기 가능</option>
                <option value="none">접근 회수</option>
              </select>
            ) : (
              <span className="member-role">
                {member.role === "admin"
                  ? "관리자"
                  : member.role === "editor"
                    ? "편집 가능"
                    : "보기 가능"}
              </span>
            )}
          </div>
        ))}
      </div>
      <div className="share-link">
        <p>링크를 받은 사람도 프로젝트 권한이 있어야 열 수 있습니다.</p>
        <button
          className="secondary"
          onClick={() =>
            void navigator.clipboard
              .writeText(
                (() => {
                  const url = new URL(location.href);
                  const hash = new URLSearchParams(url.hash.slice(1));
                  hash.set("server", normalizeServerUrl(auth.serverUrl));
                  url.hash = hash.toString();
                  return url.href;
                })(),
              )
              .then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              })
              .catch(() =>
                setError(
                  "링크를 복사할 수 없습니다. 주소 표시줄의 URL을 복사하세요.",
                ),
              )
          }
        >
          {copied ? <Check size={15} /> : <Share2 size={15} />}
          {copied ? "복사됨" : "현재 캔버스 링크 복사"}
        </button>
      </div>
    </Dialog>
  );
}

export function PluginDialog({
  auth,
  canvasId,
  onClose,
  onInstalled,
  plugins,
}: {
  auth: Auth;
  canvasId?: string;
  onClose: () => void;
  onInstalled: () => void;
  plugins: PluginType[];
}) {
  const [manifest, setManifest] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <Dialog title="오브젝트 확장" onClose={onClose}>
      <p className="dialog-description">
        {auth.scope === "personal"
          ? "이 기기에 확장을 명시적으로 설치합니다. 개인 패키지와 문서는 팀 서버로 전송하지 않습니다."
          : "버전을 고정한 오브젝트 확장을 등록하고 팀과 공유합니다."}{" "}
        렌더러는 제한된 화면에서 실행되며 문서 변경은 공통 권한과 변경 계약을
        따릅니다.
      </p>
      <Suspense
        fallback={
          <div className="dialog-loading">확장 버전을 확인하는 중…</div>
        }
      >
        <ExtensionManager
          auth={auth}
          canvasId={canvasId}
          onChanged={onInstalled}
        />
      </Suspense>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setError("");
          setBusy(true);
          try {
            const value: unknown = JSON.parse(manifest);
            void api("/plugins", auth.token, "POST", value)
              .then(() => {
                onInstalled();
                window.dispatchEvent(new Event("workanything:plugins-changed"));
                setManifest("");
              })
              .catch((err) => setError(err.message))
              .finally(() => setBusy(false));
          } catch {
            setError("유효한 manifest JSON을 입력하세요");
            setBusy(false);
          }
        }}
      >
        <label>
          확장 패키지 파일
          <input
            type="file"
            accept=".json,application/json"
            aria-label="확장 패키지 파일"
            disabled={busy}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              event.target.value = "";
              if (file.size > 12 * 1024 * 1024) {
                setError("확장 파일은 12MiB 이내로 선택하세요.");
                return;
              }
              setBusy(true);
              void file
                .text()
                .then(setManifest)
                .catch(() => setError("확장 파일을 읽지 못했습니다."))
                .finally(() => setBusy(false));
            }}
          />
        </label>
        <label>
          확장 manifest JSON
          <textarea
            aria-label="확장 manifest JSON"
            value={manifest}
            onChange={(e) => setManifest(e.target.value)}
            required
            rows={8}
            placeholder={
              '{"id":"team.counter","version":"1.0.0","title":"팀 카운터","schemaVersion":1,"fields":[{"key":"count","label":"횟수","type":"number"}],"permissions":[]}'
            }
          />
        </label>
        {error ? (
          <p className="field-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="dialog-actions">
          <button className="primary" disabled={busy || !manifest.trim()}>
            확장 등록
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function EditorPart({
  docked,
  target,
  show = true,
  children,
}: {
  docked: boolean;
  target?: HTMLElement;
  show?: boolean;
  children: ReactNode;
}) {
  if (!show) return null;
  return docked ? (target ? createPortal(children, target) : null) : children;
}

export function Editor({
  canvas,
  project,
  auth,
  plugins,
  setSelectedCanvas,
  onShare,
  sidebar,
  onExport,
  onDashboard,
  onRoleChange,
  onSession,
  active = true,
  dock,
  managedSession,
  accessAvailable = true,
  projectMenu,
}: {
  canvas: Canvas;
  project: Project;
  auth: Auth;
  plugins: PluginType[];
  setSelectedCanvas: (value: Canvas) => void;
  onShare: () => void;
  sidebar: ReactNode;
  onExport: (value: unknown, name: string) => void;
  onDashboard: () => void;
  onRoleChange: (projectId: string, role: Role) => void;
  onSession?: (session: DocumentSession) => void;
  active?: boolean;
  dock?: EditorDockTargets;
  managedSession?: DocumentSession;
  accessAvailable?: boolean;
  projectMenu?: (close: () => void) => ReactNode;
}) {
  const [session] = useState(() => {
    if (managedSession) return managedSession;
    const value = new DocumentSession(canvas.id, auth);
    value.setLocalViewOnly(readFrameLink(canvas.id)?.viewOnly ?? false);
    return value;
  });
  const state = useSyncExternalStore(session.subscribe, session.snapshot);
  const allowedView = accessAvailable && state.connection !== "denied";
  useEffect(() => {
    session.setLocalViewOnly(
      !accessAvailable || (readFrameLink(canvas.id)?.viewOnly ?? false),
    );
  }, [session, canvas.id, accessAvailable]);
  useEffect(() => onSession?.(session), [onSession, session]);
  useEffect(() => {
    if (session.personal) return;
    if (state.connection === "online" || state.connection === "denied")
      onRoleChange(project.id, state.role);
  }, [onRoleChange, project.id, project.role, state.connection, state.role]);
  const { leftOpen, rightOpen, setLeftOpen, setRightOpen } = useEditorPanels();
  const [selected, setSelected] = useState<string[]>([]),
    [query, setQuery] = useState(""),
    [focusedLayer, setFocusedLayer] = useState("");
  const layerList = useRef<HTMLDivElement>(null);
  const leftToggle = useRef<HTMLButtonElement>(null);
  const rightToggle = useRef<HTMLButtonElement>(null);
  const [commandHost, setCommandHost] = useState<HTMLDivElement | null>(null);
  const [presentationHost, setPresentationHost] =
    useState<HTMLDivElement | null>(null);
  const [presentationSelection, setPresentationSelection] = useState<
    string[] | null
  >(null);
  const [presentationRequest, setPresentationRequest] = useState(0);
  const [commentsHost, setCommentsHost] = useState<HTMLDivElement | null>(null);
  const [commentRequest, setCommentRequest] = useState<CommentRequest | null>(
    null,
  );
  const openComments = useCallback((objectId: string) => {
    setCommentRequest((current) => ({
      objectId,
      version: (current?.version ?? 0) + 1,
    }));
  }, []);
  const [editRequest, setEditRequest] = useState<{
    id: string;
    version: number;
  } | null>(null);
  const closePanel = useCallback(
    (side: "left" | "right") => {
      if (side === "left") {
        setLeftOpen(false);
        leftToggle.current?.focus();
      } else {
        setRightOpen(false);
        rightToggle.current?.focus();
      }
    },
    [setLeftOpen, setRightOpen],
  );
  useEffect(() => {
    if (!active && !dock?.contextActive) return;
    const escape = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.isComposing ||
        document.querySelector("dialog[open], [popover]:popover-open")
      )
        return;
      if (dock?.contextActive && !dock.visible) {
        event.preventDefault();
        dock.showCanvas();
        return;
      }
      if (window.innerWidth <= 960 && (leftOpen || rightOpen)) {
        event.preventDefault();
        closePanel(rightOpen ? "right" : "left");
      }
    };
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("keydown", escape);
    };
  }, [active, closePanel, leftOpen, rightOpen, dock]);
  const [rename, setRename] = useState(false),
    [transferOpen, setTransferOpen] = useState(false),
    [historyOpen, setHistoryOpen] = useState(false),
    [agentOpen, setAgentOpen] = useState(false),
    [teamOpen, setTeamOpen] = useState(false),
    [designDocumentOpen, setDesignDocumentOpen] = useState(false),
    [documentToolsOpen, setDocumentToolsOpen] = useState(false);
  useEffect(
    () => () => {
      if (!managedSession) session.destroy();
    },
    [session, managedSession],
  );
  useEffect(() => {
    if (!active) return;
    const update = () =>
      session.setLocalViewOnly(
        !accessAvailable || (readFrameLink(canvas.id)?.viewOnly ?? false),
      );
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, [active, canvas.id, session, accessAvailable]);
  useEffect(() => {
    if (session.personal) return;
    const records = readLocal<Record<string, Recovery>>(
      recoveryKey(authScope(auth)),
      {},
    );
    records[canvas.id] = {
      canvasId: canvas.id,
      title: canvas.title,
      projectId: project.id,
      checkedAt: Date.now(),
      visitedAt: Date.now(),
      revision: state.revision,
      pending: state.pending,
      connection: state.connection,
      localStored: state.localStored,
      localError: state.localError,
    };
    writeLocal(
      recoveryKey(authScope(auth)),
      Object.fromEntries(
        Object.entries(records)
          .sort((a, b) => b[1].visitedAt - a[1].visitedAt)
          .slice(0, 500),
      ),
    );
  }, [
    auth.user.id,
    session,
    canvas.id,
    canvas.title,
    project.id,
    state.revision,
    state.pending,
    state.connection,
    state.localStored,
    state.localError,
  ]);
  useEffect(() => {
    if (!active) return;
    const open = () => setDesignDocumentOpen(true);
    window.addEventListener("workanything-design-document", open);
    return () =>
      window.removeEventListener("workanything-design-document", open);
  }, [active]);
  const statusText = state.localError
    ? "저장 실패"
    : session.personal
      ? state.localStored && state.pending === 0
        ? "이 기기에 저장됨"
        : "저장 중"
      : state.connection === "denied"
        ? "접근 권한 변경됨"
        : state.connection === "offline"
          ? "오프라인 · 서버 연결 대기"
          : state.connection === "connecting"
            ? "연결 중"
            : state.pending
              ? `${state.pending}개 변경 저장 중`
              : !state.localStored
                ? "기기에 저장 중"
                : "팀 서버에 동기화됨";
  const quietSaved = quietSaveState(state, session.personal);
  const shareLabel = session.personal ? "팀에 공유" : "공유";
  const hasAde = useMemo(
    () =>
      allowedView &&
      state.objects.some((o) => o.kind === "ade" && !o.data.hidden),
    [allowedView, state.objects],
  );
  const appliedPeers = state.peers.filter(
    (peer) => peer.appliedRevision === state.revision && !!state.revision,
  ).length;
  const storageDetail = session.personal
    ? "개인 작업 · 팀에 공유하기 전까지 기기에 보관됩니다"
    : [
        state.localError
          ? "기기 저장 오류"
          : state.localStored
            ? "기기에 저장됨"
            : "기기 저장 중",
        state.connection !== "online" || state.pending
          ? "참여자 반영 대기"
          : state.peers.length
            ? `참여자 반영 ${appliedPeers}/${state.peers.length}`
            : "다른 참여자 없음",
      ].join(" · ");
  const exportDocument = () =>
    onExport(
      {
        schemaVersion: 1,
        canvasId: canvas.id,
        title: canvas.title,
        revision: state.revision,
        objects: state.objects,
      },
      `${canvas.title}.wa.json`,
    );
  const searchIndex = useMemo(
    () =>
      new Map(
        state.objects.map((object) => [object.id, objectSearchText(object)]),
      ),
    [state.objects],
  );
  const searchTerm = query.trim().toLowerCase();
  const layers = (allowedView ? state.objects : [])
    .filter(
      (o) =>
        !METADATA_KINDS.has(o.kind) &&
        !isLibraryDefinition(o) &&
        (!searchTerm || searchIndex.get(o.id)?.includes(searchTerm)),
    )
    .slice()
    .reverse();
  const tabbableLayer = layers.some((o) => o.id === focusedLayer)
    ? focusedLayer
    : (selected.find((id) => layers.some((o) => o.id === id)) ??
      layers[0]?.id ??
      "");
  return (
    <EditorActivity.Provider value={active}>
      <div
        className={
          dock
            ? "dock-editor-controller"
            : `editor-shell ${leftOpen ? "" : "left-collapsed"} ${rightOpen ? "" : "right-collapsed"}`
        }
      >
        <EditorPart
          docked={!!dock}
          target={dock?.header}
          show={!dock || dock.contextActive}
        >
          <header
            className="editor-header"
            data-ade-canvas={hasAde || undefined}
          >
            <div className="header-start">
              <button
                className="icon-button"
                aria-label="문서함으로"
                title="문서함으로"
                onClick={onDashboard}
              >
                <ArrowLeft size={17} />
              </button>
              <button
                ref={leftToggle}
                className="icon-button"
                aria-label="프로젝트 패널 열기/닫기"
                title="프로젝트 패널 열기/닫기"
                aria-expanded={dock ? dock.toolVisible("explorer") : leftOpen}
                onClick={() => {
                  if (dock) {
                    dock.toggleTool("explorer");
                    return;
                  }
                  setLeftOpen(!leftOpen);
                  if (window.innerWidth <= 960) setRightOpen(false);
                }}
              >
                <Menu size={18} />
              </button>
              <button
                className="canvas-title"
                onClick={() => setRename(true)}
                title="캔버스 이름 변경"
                disabled={!allowedView || !session.editable}
              >
                <span>{canvas.title}</span>
              </button>
              <span
                className={`save-status ${quietSaved ? "save-quiet" : ""} status-${session.personal ? (state.localError ? "denied" : state.localStored ? "personal" : "connecting") : state.connection}`}
                role="status"
                aria-live={quietSaved ? "off" : "polite"}
                data-quiet={quietSaved}
                data-wa-save-state={documentSaveState(state)}
                title={`${statusText} · ${storageDetail}`}
              >
                {session.personal ? (
                  state.localError ? (
                    <CircleAlert size={14} />
                  ) : state.localStored ? (
                    <HardDrive size={14} />
                  ) : (
                    <Loader2 size={14} className="spinning" />
                  )
                ) : state.connection === "offline" ? (
                  <CloudOff size={14} />
                ) : state.connection === "connecting" ? (
                  <Loader2 size={14} className="spinning" />
                ) : (
                  <Cloud size={14} />
                )}
                <span>
                  {statusText}
                  <small
                    className="save-detail"
                    title="기기 저장은 IndexedDB 완료, 서버 저장은 서버 ACK, 참여자 반영은 해당 문서를 적용한 클라이언트의 응답입니다."
                  >
                    {storageDetail}
                  </small>
                </span>
              </span>
            </div>
            <div className="header-end">
              <div className="editor-command-host" ref={setCommandHost} />
              {dock?.viewMenu}
              <div
                className="editor-presentation-host"
                ref={setPresentationHost}
              />
              <div className="editor-comments-host" ref={setCommentsHost} />
              {!session.personal || state.peers.length > 0 ? (
                <div className="presence-avatars" title="현재 참여자">
                  <span className="avatar">{auth.user.name.slice(0, 1)}</span>
                  {state.peers.map((peer) => (
                    <span
                      key={peer.clientId}
                      className="avatar peer"
                      title={peer.name}
                    >
                      {peer.name?.slice(0, 1)}
                    </span>
                  ))}
                </div>
              ) : null}
              {state.role === "viewer" ? (
                <span className="role-pill">보기 전용</span>
              ) : null}
              <button
                className="icon-button share-button"
                aria-label={shareLabel}
                title={shareLabel}
                disabled={!allowedView}
                onClick={onShare}
              >
                <Share2 size={17} />
              </button>
              <EditorMenu
                label="문서 메뉴"
                compact
                icon={<MoreHorizontal size={19} />}
              >
                {(close) => (
                  <>
                    <p className="document-context">
                      {project.title}
                      <br />
                      {session.personal ? "이 기기의 개인 문서" : "팀 문서"}
                      <br />
                      {statusText}
                    </p>
                    {hasAde ? (
                      <button
                        className="ade-compact-share"
                        onClick={() => {
                          close();
                          onShare();
                        }}
                      >
                        <Share2 size={16} />
                        {shareLabel}
                      </button>
                    ) : null}
                    {projectMenu?.(close)}
                    <button
                      disabled={!allowedView}
                      onClick={() => {
                        close();
                        setTransferOpen(true);
                      }}
                    >
                      <Download size={16} />
                      가져오기/내보내기
                    </button>
                    <button
                      disabled={!allowedView}
                      onClick={() => {
                        close();
                        exportDocument();
                      }}
                    >
                      <Download size={16} />
                      캔버스 JSON 내보내기
                    </button>
                    {!session.personal ? (
                      <button
                        disabled={!allowedView}
                        onClick={() => {
                          close();
                          setHistoryOpen(true);
                        }}
                      >
                        <HistoryIcon size={16} />
                        이력·고정 공유
                      </button>
                    ) : null}
                    <hr />
                    <button
                      disabled={!allowedView}
                      onClick={() => {
                        close();
                        setAgentOpen(true);
                      }}
                    >
                      <Code2 size={16} />내 에이전트 작업
                    </button>
                    <BrowserDesignLink
                      session={session}
                      title={canvas.title}
                      active={
                        allowedView && (dock ? dock.contextActive : active)
                      }
                    />
                    <button
                      disabled={!allowedView}
                      onClick={() => {
                        close();
                        setDocumentToolsOpen(true);
                      }}
                    >
                      <Palette size={16} />
                      디자인 기준·개인 초안
                    </button>
                    <button
                      disabled={!allowedView}
                      onClick={() => {
                        close();
                        setDesignDocumentOpen(true);
                      }}
                    >
                      <Palette size={16} />
                      변수와 테마 관리
                    </button>
                    <button
                      disabled={!allowedView}
                      onClick={() => {
                        close();
                        setTeamOpen(true);
                      }}
                    >
                      <Check size={16} />
                      실행·검증 비교
                    </button>
                    {!dock ? <ViewPreferences /> : null}
                    {!dock ? (
                      <button
                        disabled={!allowedView}
                        onClick={() => {
                          close();
                          setPresentationRequest((value) => value + 1);
                        }}
                      >
                        발표 구성
                      </button>
                    ) : null}
                    {!dock ? (
                      <button
                        ref={rightToggle}
                        aria-expanded={rightOpen}
                        onClick={() => {
                          close();
                          setRightOpen(!rightOpen);
                        }}
                      >
                        <Layers size={16} />
                        상세 속성
                      </button>
                    ) : null}
                  </>
                )}
              </EditorMenu>
            </div>
          </header>
        </EditorPart>
        <CanvasComments
          session={session}
          objects={state.objects}
          selected={selected}
          request={commentRequest}
          host={commentsHost}
          active={dock ? dock.contextActive : active}
          canView={allowedView}
          onReveal={(id) => {
            setSelected([id]);
            dock?.showCanvas();
            revealObject(id);
          }}
        />
        {dock || leftOpen ? (
          <EditorPart
            docked={!!dock}
            target={dock?.explorer}
            show={!dock || dock.contextActive}
          >
            <aside className="editor-sidebar">
              <button
                className="mobile-panel-close"
                aria-label="프로젝트 패널 닫기"
                onClick={() => closePanel("left")}
              >
                <X size={17} />
                프로젝트 패널 닫기
              </button>
              {sidebar}
              <EditorPart docked={!!dock} target={dock?.layers}>
                <div className="layers-panel">
                  <div className="panel-heading">
                    <h2>레이어</h2>
                    <span>
                      {
                        state.objects.filter(
                          (item) =>
                            !METADATA_KINDS.has(item.kind) &&
                            !isLibraryDefinition(item),
                        ).length
                      }
                    </span>
                  </div>
                  <label className="layer-search">
                    <Search size={14} />
                    <input
                      aria-label="오브젝트 검색"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="제목·본문·코드·의견 검색"
                    />
                  </label>
                  {searchTerm && (
                    <p className="fine-print" role="status">
                      현재 캔버스 {layers.length}개 결과 · 선택하면 대상 위치로
                      이동합니다.
                    </p>
                  )}
                  <div
                    className="layers-list"
                    ref={layerList}
                    role="listbox"
                    aria-label="캔버스 오브젝트"
                    aria-multiselectable="true"
                    tabIndex={layers.length ? undefined : 0}
                    onKeyDown={(event) => {
                      if (event.nativeEvent.isComposing) return;
                      const target = (
                        event.target as HTMLElement
                      ).closest<HTMLElement>('[role="option"]');
                      if (!target) return;
                      const index = layers.findIndex(
                        (o) => o.id === target.dataset.layerId,
                      );
                      if (index < 0) return;
                      if (
                        ["ArrowUp", "ArrowDown", "Home", "End"].includes(
                          event.key,
                        )
                      ) {
                        event.preventDefault();
                        event.stopPropagation();
                        const next =
                          event.key === "Home"
                            ? 0
                            : event.key === "End"
                              ? layers.length - 1
                              : Math.max(
                                  0,
                                  Math.min(
                                    layers.length - 1,
                                    index +
                                      (event.key === "ArrowDown" ? 1 : -1),
                                  ),
                                );
                        setFocusedLayer(layers[next].id);
                        layerList.current
                          ?.querySelectorAll<HTMLElement>('[role="option"]')
                          [next]?.focus();
                      } else if (event.key === " ") {
                        event.preventDefault();
                        event.stopPropagation();
                        const id = layers[index].id;
                        setSelected((current) =>
                          current.includes(id)
                            ? current.filter((value) => value !== id)
                            : [...current, id],
                        );
                      } else if (event.key === "Enter") {
                        event.preventDefault();
                        event.stopPropagation();
                        if (!selected.includes(layers[index].id))
                          setSelected([layers[index].id]);
                        if (searchTerm) revealObject(layers[index].id);
                        (dock?.canvas ?? document)
                          .querySelector<HTMLElement>(
                            '.canvas-surface[aria-label="편집 캔버스"]',
                          )
                          ?.focus();
                      }
                    }}
                  >
                    {layers.map((object) => (
                      <button
                        key={object.id}
                        role="option"
                        data-layer-id={object.id}
                        tabIndex={tabbableLayer === object.id ? 0 : -1}
                        onFocus={() => setFocusedLayer(object.id)}
                        aria-selected={selected.includes(object.id)}
                        className={`layer-row ${selected.includes(object.id) ? "active" : ""}`}
                        style={{ paddingLeft: object.parentId ? 28 : 12 }}
                        onClick={(event) => {
                          setFocusedLayer(object.id);
                          setSelected(
                            event.shiftKey
                              ? selected.includes(object.id)
                                ? selected.filter((id) => id !== object.id)
                                : [...selected, object.id]
                              : [object.id],
                          );
                          if (searchTerm) revealObject(object.id);
                        }}
                      >
                        {object.kind === "sticky" ? (
                          <StickyNote size={15} />
                        ) : object.kind === "code" ? (
                          <Code2 size={15} />
                        ) : object.kind === "section" ? (
                          <Folder size={15} />
                        ) : (
                          <Square size={15} />
                        )}
                        <span>{object.title}</span>
                        {object.data.hidden ? (
                          <Eye size={12} className="muted" />
                        ) : null}
                      </button>
                    ))}
                    {!state.objects.length ? (
                      <p className="empty-layers">
                        추가한 오브젝트가
                        <br />
                        이곳에 표시됩니다.
                      </p>
                    ) : null}
                  </div>
                </div>
              </EditorPart>
              {!session.personal ? (
                <div className="sidebar-footer">
                  <span className="avatar small">
                    {auth.user.name.slice(0, 1)}
                  </span>
                  <span>{auth.user.name}</span>
                  <small>내 계정</small>
                </div>
              ) : null}
            </aside>
          </EditorPart>
        ) : null}
        <EditorPart docked={!!dock} target={dock?.canvas}>
          <main className="editor-main">
            {readFrameLink(canvas.id)?.viewOnly ? (
              <div className="local-view-banner">
                보기 링크로 열었습니다. 이 기기에서 문서 입력을 차단합니다. 서버
                권한은 그대로입니다.
                <button
                  onClick={() => {
                    const p = new URLSearchParams(location.hash.slice(1));
                    p.delete("view");
                    location.hash = p.toString();
                  }}
                >
                  내 권한으로 편집 모드
                </button>
              </div>
            ) : null}
            {allowedView ? (
              <RecoveryNotice
                session={session}
                state={state}
                onExport={onExport}
              />
            ) : null}
            {state.error ||
            state.localError ||
            state.connection === "denied" ? (
              <div className="editor-error" role="alert">
                <CircleAlert size={16} />
                <span>
                  {state.error ||
                    state.localError ||
                    "권한이 변경되었습니다. 로컬 미동기화 변경은 이 기기에 보관됩니다."}
                </span>
                {state.connection !== "denied" ? (
                  <button onClick={exportDocument}>로컬 사본 내보내기</button>
                ) : null}
                <button
                  onClick={() =>
                    session.personal
                      ? void session.retryStorage()
                      : session.retryConnection()
                  }
                >
                  {session.personal ? "저장 다시 시도" : "다시 연결"}
                </button>
              </div>
            ) : null}
            {allowedView ? (
              <CanvasView
                session={session}
                state={state}
                selected={selected}
                setSelected={setSelected}
                plugins={plugins}
                projectId={project.id}
                title={canvas.title}
                active={active}
                commandHost={commandHost ?? undefined}
                presentationHost={presentationHost}
                presentationSelection={presentationSelection}
                setPresentationSelection={setPresentationSelection}
                presentationRequest={
                  dock?.presentationRequest ?? presentationRequest
                }
                editRequest={editRequest}
                onOpenComments={openComments}
                commandActive={!dock || dock.contextActive}
                restoreTools={dock?.restoreTools}
                navigatorHost={dock?.navigator}
                onOpenInspector={() => {
                  if (dock) dock.openTool("inspector");
                  else setRightOpen(true);
                }}
              />
            ) : (
              <div className="workspace-access-restricted" role="note">
                <h2>
                  {state.connection === "connecting"
                    ? "팀 문서 접근 권한을 확인하는 중입니다"
                    : "팀 문서 연결이 제한되었습니다"}
                </h2>
                <p>
                  현재 계정과 권한을 확인하기 전에는 문서와 첨부를 표시하거나
                  내보낼 수 없습니다.
                </p>
                <p>
                  미전송 변경 {state.pending}개는 원래 서버·계정의 복구 영역에
                  보관됩니다. 설정의 계정 및 협업에서 같은 계정으로 다시
                  로그인하세요.
                </p>
              </div>
            )}
          </main>
        </EditorPart>
        {(dock || rightOpen) && allowedView ? (
          <EditorPart
            docked={!!dock}
            target={dock?.inspector}
            show={!dock || dock.contextActive}
          >
            <>
              <button
                className={
                  dock && !dock.visible
                    ? "dock-inspector-return"
                    : "mobile-inspector-close"
                }
                aria-label="속성 패널 닫기"
                onClick={() => (dock ? dock.showCanvas() : closePanel("right"))}
              >
                <X size={17} />
                {dock && !dock.visible ? "캔버스로 돌아가기" : "닫기"}
              </button>
              <PanelBoundary className="inspector">
                <Inspector
                  onEditObject={(id) => {
                    setSelected([id]);
                    dock?.showCanvas();
                    setEditRequest((current) => ({
                      id,
                      version: (current?.version ?? 0) + 1,
                    }));
                  }}
                  session={session}
                  state={state}
                  selected={selected}
                  plugins={plugins}
                  userName={auth.user.name}
                  projectId={project.id}
                  readOnly={!session.editable}
                  onSelectObject={(id) => setSelected([id])}
                />
              </PanelBoundary>
            </>
          </EditorPart>
        ) : null}
        {rename ? (
          <NameDialog
            prompt={{
              type: "rename-canvas",
              title: "캔버스 이름 변경",
              value: canvas.title,
            }}
            onClose={() => setRename(false)}
            onSubmit={async (title) => {
              if (session.personal)
                await renamePersonalCanvas(canvas.id, title);
              else
                await api(`/canvases/${canvas.id}`, auth.token, "PATCH", {
                  title,
                });
              setSelectedCanvas({ ...canvas, title });
              setRename(false);
            }}
          />
        ) : null}
        {transferOpen && allowedView ? (
          <Dialog title="문서 입출력" onClose={() => setTransferOpen(false)}>
            <Suspense
              fallback={
                <div className="dialog-loading">문서 입출력을 준비하는 중…</div>
              }
            >
              <TransferPanel
                presentationSelection={presentationSelection}
                session={session}
                objects={state.objects}
                selected={selected}
                projectId={project.id}
                title={canvas.title}
              />
            </Suspense>
          </Dialog>
        ) : null}
        {historyOpen && allowedView ? (
          <Suspense
            fallback={
              <Dialog
                title="버전 이력과 고정 공유"
                onClose={() => setHistoryOpen(false)}
              >
                <p className="dialog-loading">이력을 불러오는 중…</p>
              </Dialog>
            }
          >
            <HistoryPanel
              session={session}
              title={canvas.title}
              onClose={() => setHistoryOpen(false)}
            />
          </Suspense>
        ) : null}
        {agentOpen && allowedView ? (
          <Suspense
            fallback={
              <Dialog
                title="내 에이전트 작업"
                onClose={() => setAgentOpen(false)}
              >
                <p className="dialog-loading">에이전트 설정을 불러오는 중…</p>
              </Dialog>
            }
          >
            <ActiveEditorSurface>
              <AgentPanel
                session={session}
                selected={selected}
                projectId={project.id}
                onClose={() => setAgentOpen(false)}
              />
            </ActiveEditorSurface>
          </Suspense>
        ) : null}
        {documentToolsOpen && allowedView ? (
          <Dialog
            title="디자인 기준·개인 초안"
            onClose={() => setDocumentToolsOpen(false)}
          >
            <InspectorDocumentTools
              session={session}
              state={state}
              selected={selected}
              readOnly={!session.editable}
              onSelectObject={(id) => {
                setSelected([id]);
                setDocumentToolsOpen(false);
                dock?.showCanvas();
                revealObject(id);
              }}
            />
          </Dialog>
        ) : null}
        {designDocumentOpen && allowedView ? (
          <Dialog
            title="디자인 변수와 테마"
            onClose={() => setDesignDocumentOpen(false)}
          >
            <Suspense
              fallback={
                <div className="dialog-loading">변수와 테마를 준비하는 중…</div>
              }
            >
              <DesignDocumentPanel
                session={session}
                objects={state.objects}
                projectId={project.id}
              />
            </Suspense>
          </Dialog>
        ) : null}
        {teamOpen && allowedView ? (
          <Dialog title="실행·검증 비교" onClose={() => setTeamOpen(false)}>
            <Suspense
              fallback={
                <p className="dialog-loading">검토 도구를 준비하는 중…</p>
              }
            >
              <ActiveEditorSurface>
                <TeamPanel
                  session={session}
                  objects={state.objects}
                  selected={selected}
                  projectId={project.id}
                />
              </ActiveEditorSurface>
            </Suspense>
          </Dialog>
        ) : null}
      </div>
    </EditorActivity.Provider>
  );
}

export default function App() {
  const [hash, setHash] = useState(() => location.hash);
  useEffect(() => {
    const update = () => setHash(location.hash);
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  if (new URLSearchParams(hash.slice(1)).has("snapshot"))
    return (
      <>
        <span hidden data-wa-save-state={NO_CURRENT_DOCUMENT} />
        <Suspense
          fallback={
            <main className="snapshot-view" aria-busy="true">
              <p role="status">고정 버전을 불러오는 중…</p>
            </main>
          }
        >
          <SnapshotView key={hash} />
        </Suspense>
      </>
    );
  return <WorkspaceShell />;
}

function WorkspaceShell() {
  const [auth, setAuth] = useState<Auth | null>(() => readAuth());
  const [accountOpen, setAccountOpen] = useState(() =>
    new URLSearchParams(location.search).has("oidc"),
  );
  const [requestedServer, setRequestedServer] = useState<string>();
  const [teamOpen, setTeamOpen] = useState(() =>
    new URLSearchParams(location.hash.slice(1)).has("canvas"),
  );
  const [linkTarget, setLinkTarget] = useState(() =>
    teamLinkTarget(location.hash),
  );
  const teamAllowed =
    !!auth &&
    !linkTarget.error &&
    (!linkTarget.server ||
      normalizeServerUrl(auth.serverUrl) === linkTarget.server);
  const openPersonal = useCallback(() => {
    setTeamOpen(false);
    setLinkTarget({ server: null, error: "" });
    history.replaceState(null, "", location.pathname + location.search);
  }, []);
  const openTeam = useCallback(() => {
    setLinkTarget(teamLinkTarget(location.hash));
    setTeamOpen(true);
  }, []);
  const openAccount = useCallback(() => {
    if (teamOpen && linkTarget.server) setRequestedServer(linkTarget.server);
    setAccountOpen(true);
  }, [linkTarget.server, teamOpen]);
  const authorize = useCallback((value: Auth | null) => {
    setLinkTarget(teamLinkTarget(location.hash));
    writeAuth(value);
    setAuth(value);
    if (!value) setTeamOpen(false);
  }, []);
  useEffect(() => {
    const bridge = (
      globalThis as typeof globalThis & {
        workanythingPersonal?: {
          onAccountSettings?: (
            callback: (endpoint: string) => void,
          ) => () => void;
        };
      }
    ).workanythingPersonal;
    return bridge?.onAccountSettings?.((endpoint) => {
      setRequestedServer(endpoint);
      setAccountOpen(true);
    });
  }, []);
  useEffect(() => {
    const navigate = () => {
      if (new URLSearchParams(location.hash.slice(1)).has("canvas")) openTeam();
    };
    window.addEventListener("hashchange", navigate);
    return () => window.removeEventListener("hashchange", navigate);
  }, [openTeam]);
  return (
    <>
      <div
        className="personal-workspace-surface"
        hidden={teamOpen && teamAllowed}
      >
        <PersonalWorkspace
          teamAuth={auth}
          active={!teamOpen || !teamAllowed}
          onAccount={openAccount}
          onTeam={() => (auth ? openTeam() : openAccount())}
        />
      </div>
      {teamOpen && auth && teamAllowed ? (
        <WorkspaceApp
          key={`${authScope(auth)}:${auth.token}`}
          initialAuth={auth}
          onAuth={authorize}
          onPersonal={openPersonal}
          onAccount={openAccount}
        />
      ) : null}
      {teamOpen && !teamAllowed ? (
        <div className="team-link-notice" role="status">
          <span>
            {linkTarget.error ||
              `이 팀 문서를 열려면 ${linkTarget.server || "해당 서버"}의 계정으로 로그인하세요. 개인 작업은 계속할 수 있습니다.`}
          </span>
          <button onClick={openAccount}>계정 및 협업</button>
          <button onClick={openPersonal}>개인 작업으로</button>
        </div>
      ) : null}
      {accountOpen ? (
        <AccountSettings
          auth={auth}
          initialServer={requestedServer}
          onAuth={authorize}
          onClose={() => {
            setAccountOpen(false);
            setRequestedServer(undefined);
          }}
          onTeam={() => {
            openTeam();
            setAccountOpen(false);
          }}
        />
      ) : null}
    </>
  );
}

function WorkspaceApp({
  initialAuth,
  onAuth,
  onPersonal,
  onAccount,
}: {
  initialAuth: Auth;
  onAuth: (value: Auth | null) => void;
  onPersonal: () => void;
  onAccount: () => void;
}) {
  const [auth, setAuth] = useState<Auth | null>(() => initialAuth);
  const localKey = `workanything.navigation.v1.${auth ? authScope(auth) : "none"}`;
  const [projects, setProjects] = useState<Project[]>(() =>
      readLocal(`${localKey}.projects`, []),
    ),
    [projectId, setProjectId] = useState<string>(() =>
      readLocal(`${localKey}.projectId`, ""),
    ),
    [canvases, setCanvases] = useState<Canvas[]>(() =>
      readLocal(
        `${localKey}.canvases.${readLocal(`${localKey}.projectId`, "")}`,
        [],
      ),
    ),
    [canvas, setCanvas] = useState<Canvas | null>(() =>
      readLocal(`${localKey}.canvas`, null),
    );
  const [loading, setLoading] = useState(false),
    [error, setError] = useState(""),
    [metadataErrors, setMetadataErrors] = useState<Record<string, string>>({}),
    [offlineMetadata, setOfflineMetadata] = useState<string[]>([]),
    [metadataRefresh, setMetadataRefresh] = useState(0),
    [prompt, setPrompt] = useState<Prompt | null>(null),
    [share, setShare] = useState(false),
    [pluginOpen, setPluginOpen] = useState(false),
    [identityOpen, setIdentityOpen] = useState(false),
    [dashboardOpen, setDashboardOpen] = useState(() =>
      prefersDashboard(
        location.hash,
        auth
          ? readLocal(landingKey(authScope(auth), location.origin), null)
          : null,
        !!canvas,
      ),
    ),
    [plugins, setPlugins] = useState<PluginType[]>(() =>
      readLocal(`${localKey}.plugins`, []),
    );
  const metadataRequests = useRef({ projects: 0, plugins: 0 });
  const metadataSucceeded = useCallback((name: string) => {
    setMetadataErrors((current) => {
      const next = { ...current };
      delete next[name];
      return next;
    });
    setOfflineMetadata((current) => current.filter((value) => value !== name));
  }, []);
  const metadataFailed = useCallback(
    (name: string, failure: unknown, hasCache: boolean) => {
      const fallback =
        hasCache &&
        !navigator.onLine &&
        failure instanceof ApiError &&
        failure.code === "NETWORK_UNAVAILABLE" &&
        failure.status === 0;
      if (fallback) {
        setMetadataErrors((current) => {
          const next = { ...current };
          delete next[name];
          return next;
        });
        setOfflineMetadata((current) =>
          current.includes(name) ? current : [...current, name],
        );
      } else {
        setMetadataErrors((current) => ({
          ...current,
          [name]:
            failure instanceof Error
              ? failure.message
              : "목록을 확인하지 못했습니다",
        }));
        setOfflineMetadata((current) =>
          current.filter((value) => value !== name),
        );
      }
      return fallback;
    },
    [],
  );
  const visibleError = error || Object.values(metadataErrors)[0] || "";
  const currentProject = projects.find((project) => project.id === projectId);
  const lastDockTarget = useRef<{ canvas: Canvas; project: Project } | null>(
    null,
  );
  if (canvas && currentProject)
    lastDockTarget.current = { canvas, project: currentProject };
  const updateProjectRole = useCallback((id: string, role: Role) => {
    setProjects((current) =>
      current.some((project) => project.id === id && project.role !== role)
        ? current.map((project) =>
            project.id === id ? { ...project, role } : project,
          )
        : current,
    );
  }, []);
  const authorize = (value: Auth | null) => {
    if (!value && auth)
      void api("/logout", auth.token, "POST").catch(() => undefined);
    writeAuth(value);
    setAuth(value);
    onAuth(value);
    metadataRequests.current.projects++;
    metadataRequests.current.plugins++;
    const key = `workanything.navigation.v1.${value ? authScope(value) : "none"}`;
    setProjects(value ? readLocal(`${key}.projects`, []) : []);
    setProjectId(value ? readLocal(`${key}.projectId`, "") : "");
    setCanvas(value ? readLocal(`${key}.canvas`, null) : null);
    setPlugins(value ? readLocal(`${key}.plugins`, []) : []);
    setMetadataErrors({});
    setOfflineMetadata([]);
    setDashboardOpen(
      prefersDashboard(
        location.hash,
        value
          ? readLocal(landingKey(authScope(value), location.origin), null)
          : null,
        !!(value && readLocal(`${key}.canvas`, null)),
      ),
    );
    setError("");
  };
  const loadProjects = useCallback(async () => {
    if (!auth) return;
    const generation = ++metadataRequests.current.projects;
    const hasCache =
      readLocal(
        `workanything.navigation.v1.${authScope(auth)}.projects`,
        null,
      ) !== null;
    setLoading(true);
    try {
      const value = await api<{ projects: Project[] }>("/projects", auth.token);
      if (generation !== metadataRequests.current.projects) return;
      metadataSucceeded("projects");
      setProjects(value.projects);
      writeLocal(
        `workanything.navigation.v1.${authScope(auth)}.projects`,
        value.projects,
      );
      const requested = new URLSearchParams(location.hash.slice(1)).get(
        "canvas",
      );
      if (!requested) metadataSucceeded("requested-canvas");
      if (requested) {
        try {
          const target = await api<Canvas>(
            `/canvases/${requested}`,
            auth.token,
          );
          if (generation !== metadataRequests.current.projects) return;
          metadataSucceeded("requested-canvas");
          if (
            value.projects.some((project) => project.id === target.projectId)
          ) {
            setProjectId(target.projectId);
            setCanvas(target);
            setDashboardOpen(false);
            writeLocal(landingKey(authScope(auth), location.origin), "canvas");
            return;
          }
        } catch (failure) {
          if (generation !== metadataRequests.current.projects) return;
          const cached = readLocal<Canvas | null>(
            `workanything.navigation.v1.${authScope(auth)}.canvas`,
            null,
          );
          if (
            !metadataFailed(
              "requested-canvas",
              failure,
              cached?.id === requested,
            )
          )
            setDashboardOpen(true);
          /* Keep project discovery usable when an old shared link is no longer accessible. */
        }
      }
      setProjectId((previous) =>
        value.projects.some((project) => project.id === previous)
          ? previous
          : (value.projects[0]?.id ?? ""),
      );
    } catch (err) {
      if (generation === metadataRequests.current.projects)
        metadataFailed("projects", err, hasCache);
    } finally {
      if (generation === metadataRequests.current.projects) setLoading(false);
    }
  }, [auth, metadataFailed, metadataSucceeded]);
  const loadPlugins = useCallback(() => {
    if (!auth) return;
    const generation = ++metadataRequests.current.plugins;
    const cacheKey = `workanything.navigation.v1.${authScope(auth)}.plugins`;
    void api<{
      plugins: (Plugin & {
        schemaVersion?: number;
        fields?: PluginType["fields"];
        defaults?: PluginType["defaults"];
        recommended?: boolean;
        packageVersion?: string;
      })[];
    }>("/plugins", auth.token)
      .then((result) => {
        if (generation !== metadataRequests.current.plugins) return;
        const types = result.plugins.flatMap(
          (plugin) =>
            plugin.objectTypes?.map((type) => ({
              ...type,
              pluginId: plugin.id,
              pluginVersion: plugin.packageVersion ?? plugin.version,
              schemaVersion: type.schemaVersion ?? plugin.schemaVersion ?? 1,
              recommended: plugin.recommended,
            })) ?? [
              {
                kind: `plugin:${plugin.id}`,
                title: plugin.title,
                fields: plugin.fields ?? [],
                defaults: plugin.defaults,
                pluginId: plugin.id,
                pluginVersion: plugin.packageVersion ?? plugin.version,
                schemaVersion: plugin.schemaVersion,
                recommended: plugin.recommended,
              },
            ],
        );
        setPlugins(types);
        writeLocal(cacheKey, types);
        metadataSucceeded("plugins");
      })
      .catch((err) => {
        if (generation === metadataRequests.current.plugins)
          metadataFailed("plugins", err, readLocal(cacheKey, null) !== null);
      });
  }, [auth, metadataFailed, metadataSucceeded]);
  useEffect(() => {
    void loadProjects();
    loadPlugins();
    window.addEventListener("workanything:plugins-changed", loadPlugins);
    return () =>
      window.removeEventListener("workanything:plugins-changed", loadPlugins);
  }, [loadProjects, loadPlugins]);
  useEffect(() => {
    const online = () => {
      void loadProjects();
      loadPlugins();
      setMetadataRefresh((value) => value + 1);
    };
    window.addEventListener("online", online);
    return () => window.removeEventListener("online", online);
  }, [loadProjects, loadPlugins]);
  useEffect(() => {
    if (!auth) return;
    const navigate = () => {
      const id = new URLSearchParams(location.hash.slice(1)).get("canvas");
      if (!id) {
        metadataRequests.current.projects++;
        setLoading(false);
        setDashboardOpen(true);
        writeLocal(landingKey(authScope(auth), location.origin), "dashboard");
        return;
      }
      // A newly shared project may not exist in the device's previous list.
      // Resolve links through the same ACL-checked project and canvas discovery.
      void loadProjects();
    };
    window.addEventListener("hashchange", navigate);
    return () => {
      window.removeEventListener("hashchange", navigate);
    };
  }, [auth, loadProjects]);
  useEffect(() => {
    if (!auth || !projectId) {
      setCanvases([]);
      return;
    }
    let active = true;
    setLoading(true);
    const key = `workanything.navigation.v1.${authScope(auth)}`;
    const cached = readLocal<Canvas[]>(`${key}.canvases.${projectId}`, []);
    if (cached.length) {
      setCanvases(cached);
      setCanvas(
        (current) =>
          (current?.projectId === projectId
            ? current
            : cached.find((item) => item.id === current?.id)) ?? cached[0],
      );
    }
    void api<{ canvases: Canvas[] }>(
      `/projects/${projectId}/canvases`,
      auth.token,
    )
      .then((value) => {
        if (!active) return;
        metadataSucceeded("canvases");
        setCanvases(value.canvases);
        writeLocal(`${key}.canvases.${projectId}`, value.canvases);
        const requested = new URLSearchParams(location.hash.slice(1)).get(
          "canvas",
        );
        setCanvas(
          (current) =>
            value.canvases.find(
              (item) => item.id === (current?.id ?? requested),
            ) ??
            value.canvases[0] ??
            null,
        );
      })
      .catch((err) => {
        if (active)
          metadataFailed(
            "canvases",
            err,
            readLocal(`${key}.canvases.${projectId}`, null) !== null,
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [auth, projectId, metadataRefresh, metadataFailed, metadataSucceeded]);
  useEffect(() => {
    if (!auth) return;
    writeLocal(`${localKey}.projectId`, projectId);
    writeLocal(`${localKey}.canvas`, canvas);
  }, [auth, localKey, projectId, canvas]);
  useEffect(() => {
    if (auth) writeLocal(`${localKey}.projects`, projects);
  }, [auth, localKey, projects]);
  useEffect(() => {
    if (
      auth &&
      projectId &&
      canvases.every((item) => item.projectId === projectId)
    )
      writeLocal(`${localKey}.canvases.${projectId}`, canvases);
  }, [auth, localKey, projectId, canvases]);
  const selectCanvas = (value: Canvas) => {
    metadataRequests.current.projects++;
    metadataSucceeded("requested-canvas");
    setDashboardOpen(false);
    if (auth)
      writeLocal(landingKey(authScope(auth), location.origin), "canvas");
    setProjectId(value.projectId);
    setCanvas(value);
    history.replaceState(null, "", teamCanvasHash(value.id, auth?.serverUrl));
    setCanvases((current) =>
      current.map((item) => (item.id === value.id ? value : item)),
    );
  };
  const openDashboard = () => {
    setDashboardOpen(true);
    if (auth)
      writeLocal(landingKey(authScope(auth), location.origin), "dashboard");
    history.replaceState(null, "", location.pathname + location.search);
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
  if (!auth) return null;
  const sidebar = (
    <div className="project-navigation">
      <button className="canvas-nav-item" onClick={onPersonal}>
        <ArrowLeft size={16} />
        개인 작업으로
      </button>
      <button
        className="canvas-nav-item"
        aria-label="문서함"
        onClick={openDashboard}
      >
        <Folder size={16} />
        문서함
      </button>
      <div className="project-picker">
        <label className="sr-only" htmlFor="project-choice">
          현재 프로젝트
        </label>
        <Folder size={17} />
        <select
          id="project-choice"
          value={projectId}
          onChange={(e) => {
            if (e.target.value === projectId) return;
            // Explicit project selection supersedes the previous document link.
            metadataRequests.current.projects++;
            history.replaceState(null, "", location.pathname + location.search);
            setProjectId(e.target.value);
            setCanvases([]);
            setCanvas(null);
          }}
        >
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.title}
            </option>
          ))}
        </select>
        <button
          className="icon-button"
          aria-label="새 프로젝트"
          title="새 프로젝트"
          onClick={() =>
            setPrompt({ type: "project", title: "새 프로젝트", value: "" })
          }
        >
          <Plus size={16} />
        </button>
      </div>
      <div className="canvas-list-heading">
        <span>캔버스</span>
        <button
          className="icon-button"
          aria-label="새 캔버스"
          title="새 캔버스"
          disabled={!currentProject || currentProject.role === "viewer"}
          onClick={() =>
            setPrompt({ type: "canvas", title: "새 캔버스", value: "" })
          }
        >
          <Plus size={15} />
        </button>
      </div>
      <nav aria-label="프로젝트 캔버스">
        {canvases.map((item) => (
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
          <Puzzle size={14} />
          확장
        </button>
        <button
          aria-label="계정·서버 관리"
          title="계정·서버 관리"
          onClick={onAccount}
        >
          <Settings size={14} />
          계정
        </button>
        <button onClick={() => authorize(null)}>
          <LogOut size={14} />
          로그아웃
        </button>
      </div>
      {currentProject?.role === "admin" ? (
        <details className="project-management">
          <summary>프로젝트 관리</summary>
          <button
            onClick={() =>
              setPrompt({
                type: "rename-project",
                title: "프로젝트 이름 변경",
                value: currentProject.title,
              })
            }
          >
            <Pencil size={13} />
            이름 변경
          </button>
          <button
            onClick={() => {
              if (
                !window.confirm(
                  `"${currentProject.title}" 프로젝트와 모든 캔버스를 삭제할까요? 이 작업은 문서 undo로 복구되지 않습니다.`,
                )
              )
                return;
              void api(`/projects/${currentProject.id}`, auth.token, "DELETE")
                .then(() => {
                  metadataRequests.current.projects++;
                  metadataSucceeded("requested-canvas");
                  history.replaceState(
                    null,
                    "",
                    location.pathname + location.search,
                  );
                  setProjects((current) =>
                    current.filter((item) => item.id !== currentProject.id),
                  );
                  setProjectId("");
                  setCanvases([]);
                  setCanvas(null);
                  setDashboardOpen(true);
                  void loadProjects();
                })
                .catch((error) => setError(error.message));
            }}
          >
            <Trash2 size={13} />
            프로젝트 삭제
          </button>
          {canvas ? (
            <button
              onClick={() => {
                if (
                  !window.confirm(
                    `"${canvas.title}" 캔버스를 삭제할까요? 이 작업은 문서 undo로 복구되지 않습니다.`,
                  )
                )
                  return;
                void api(`/canvases/${canvas.id}`, auth.token, "DELETE")
                  .then(() => {
                    const remaining = canvases.filter(
                      (item) => item.id !== canvas.id,
                    );
                    setCanvases(remaining);
                    setCanvas(remaining[0] ?? null);
                    writeLocal(`${localKey}.canvases.${projectId}`, remaining);
                    history.replaceState(
                      null,
                      "",
                      remaining[0]
                        ? teamCanvasHash(remaining[0].id, auth.serverUrl)
                        : location.pathname,
                    );
                  })
                  .catch((error) => setError(error.message));
              }}
            >
              <Trash2 size={13} />
              현재 캔버스 삭제
            </button>
          ) : null}
        </details>
      ) : null}
    </div>
  );
  return (
    <>
      {!dashboardOpen && lastDockTarget.current ? (
        <DockWorkspace
          key={authScope(auth)}
          canvas={canvas ?? lastDockTarget.current.canvas}
          project={currentProject ?? lastDockTarget.current.project}
          canvases={canvases}
          projects={projects}
          auth={auth}
          plugins={plugins}
          sidebar={sidebar}
          setSelectedCanvas={selectCanvas}
          onShare={() => setShare(true)}
          onExport={download}
          onDashboard={openDashboard}
          onRoleChange={updateProjectRole}
        />
      ) : (
        <div
          className="workspace-home dashboard-home"
          data-wa-save-state={NO_CURRENT_DOCUMENT}
        >
          <header>
            <div className="auth-brand">
              <Brand />
              <span>WorkAnything</span>
            </div>
            <button className="secondary" onClick={() => authorize(null)}>
              <LogOut size={15} />
              로그아웃
            </button>
          </header>
          <div className="workspace-home-body">
            <aside>{sidebar}</aside>
            <main>
              {projects.length ? (
                <Suspense
                  fallback={
                    <p className="dialog-loading">문서함을 불러오는 중…</p>
                  }
                >
                  <Dashboard
                    auth={auth}
                    projects={projects}
                    onOpen={selectCanvas}
                    onCreate={(category) => {
                      const editable =
                        projects.find(
                          (p) => p.id === projectId && p.role !== "viewer",
                        ) ?? projects.find((p) => p.role !== "viewer");
                      if (editable) setProjectId(editable.id);
                      setPrompt({
                        type: "canvas",
                        title:
                          category === "design-system"
                            ? "새 디자인 시스템"
                            : "새 초안",
                        value: "",
                        category,
                      });
                    }}
                  />
                </Suspense>
              ) : loading ? (
                <div className="loading-state">
                  <Loader2 size={24} className="spinning" />
                  <p>작업 공간을 불러오는 중입니다</p>
                </div>
              ) : (
                <div className="workspace-welcome">
                  <Folder size={40} />
                  <h1>
                    {currentProject
                      ? currentProject.title
                      : "우리 팀의 작업 공간"}
                  </h1>
                  <p>
                    {currentProject
                      ? "첫 캔버스를 만들고 생각과 자료를 모으세요."
                      : "프로젝트를 만들면 여러 캔버스를 한곳에서 관리하고 팀과 공유할 수 있습니다."}
                  </p>
                  <button
                    className="primary"
                    onClick={() =>
                      setPrompt({
                        type: currentProject ? "canvas" : "project",
                        title: currentProject ? "새 캔버스" : "새 프로젝트",
                        value: "",
                      })
                    }
                  >
                    <Plus size={17} />
                    {currentProject ? "첫 캔버스 만들기" : "프로젝트 만들기"}
                  </button>
                </div>
              )}
            </main>
          </div>
        </div>
      )}
      {visibleError ? (
        <div className="global-error" role="alert">
          <CircleAlert size={17} />
          <span>{visibleError}</span>
          <button
            onClick={() => void loadProjects()}
            aria-label="다시 불러오기"
          >
            <RefreshCw size={15} />
          </button>
          <button
            onClick={() => {
              if (error) setError("");
              else
                setMetadataErrors((current) => {
                  const next = { ...current };
                  delete next[Object.keys(next)[0]];
                  return next;
                });
            }}
            aria-label="알림 닫기"
          >
            <X size={15} />
          </button>
        </div>
      ) : null}
      {offlineMetadata.length > 0 && !navigator.onLine ? (
        <aside
          className="metadata-offline-notice"
          role="note"
          aria-label="오프라인 목록 안내"
        >
          <CloudOff size={15} />
          <span>
            오프라인 · 이 기기에 저장된 목록을 사용합니다. 연결되면 권한과
            목록을 다시 확인합니다.
          </span>
        </aside>
      ) : null}
      {prompt ? (
        <NameDialog
          prompt={prompt}
          onClose={() => setPrompt(null)}
          onSubmit={async (title, template) => {
            if (prompt.type === "project") {
              const result = await api<{ project: Project }>(
                "/projects",
                auth.token,
                "POST",
                { title },
              );
              setProjects((current) => [...current, result.project]);
              metadataRequests.current.projects++;
              metadataSucceeded("requested-canvas");
              history.replaceState(
                null,
                "",
                location.pathname + location.search,
              );
              setProjectId(result.project.id);
              setCanvases([]);
              setCanvas(null);
              setDashboardOpen(true);
            } else if (prompt.type === "canvas") {
              const initialObjects = await loadCanvasTemplateObjects(template, {
                project: projectId,
                personal: false,
              });
              if (prompt.category)
                initialObjects.push({
                  id: CANVAS_INFO_ID,
                  kind: "canvas-info",
                  title: "문서 분류",
                  x: 0,
                  y: 0,
                  width: 1,
                  height: 1,
                  z: 0,
                  color: "#ffffff",
                  text: "",
                  contentVersion: 1,
                  data: {
                    canvasInfo: {
                      namespace: CANVAS_INFO_NAMESPACE,
                      status: "draft",
                      category: prompt.category,
                    },
                  },
                });
              const result = await api<{ canvas: Canvas }>(
                `/projects/${projectId}/canvases`,
                auth.token,
                "POST",
                { title, ...(initialObjects.length ? { initialObjects } : {}) },
              );
              setCanvases((current) => [...current, result.canvas]);
              if (template === "ade-game")
                frameNewWorkspace(result.canvas.id, initialObjects);
              selectCanvas(result.canvas);
            } else if (prompt.type === "rename-project") {
              await api(`/projects/${projectId}`, auth.token, "PATCH", {
                title,
              });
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
      {share && currentProject ? (
        <ShareDialog
          project={currentProject}
          auth={auth}
          onClose={() => setShare(false)}
        />
      ) : null}
      {pluginOpen ? (
        <PluginDialog
          auth={auth}
          canvasId={canvas?.id}
          plugins={plugins}
          onClose={() => setPluginOpen(false)}
          onInstalled={loadPlugins}
        />
      ) : null}
      {identityOpen ? (
        <Suspense
          fallback={
            <div className="global-error" role="status">
              계정 관리 준비 중…
            </div>
          }
        >
          <IdentityPanel auth={auth} onClose={() => setIdentityOpen(false)} />
        </Suspense>
      ) : null}
    </>
  );
}
