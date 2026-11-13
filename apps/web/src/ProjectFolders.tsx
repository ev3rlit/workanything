import { useEffect, useRef, useState } from "react";
import {
  FolderPlus,
  FilePlus,
  Unplug,
  Plus,
  Folder,
  FolderOpen,
  ChevronRight,
  RefreshCw,
  ChevronsDownUp,
  MoreHorizontal,
  FileText,
  Code2,
  Image,
} from "lucide-react";
import { FILE_DRAG, fileCall, hasProjectFiles } from "./projectFiles";
import { currentProjectSession } from "./personalStore";
import EditorMenu from "./EditorMenu";
import "./project-files.css";

type Root = {
  id: string;
  name: string;
  location: string;
  disconnected: boolean;
};
type Entry = { name: string; relative: string; directory: boolean };
type Directory = { folderId: string; relative: string };
const keyFor = (folderId: string, relative: string) =>
  JSON.stringify([folderId, relative]);
function FileIcon({ name }: { name: string }) {
  const Icon = /\.(png|jpe?g|webp|gif|svg)$/i.test(name)
    ? Image
    : /\.(tsx?|jsx?|rs|py|cs|cpp|h|css|html?|json|ya?ml|sh|php|sql)$/i.test(
          name,
        )
      ? Code2
      : FileText;
  return <Icon size={15} aria-hidden="true" />;
}
export default function ProjectFolders({
  project,
  onPlace,
}: {
  project: string;
  onPlace?: (id: string, kind: string) => void;
}) {
  const session = currentProjectSession();
  const storageKey = `workanything.project-folders.tree.v1.${session ? `${session}.` : ""}${project}`;
  const [folders, setFolders] = useState<Root[]>([]),
    [revision, setRevision] = useState(0),
    [error, setError] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(storageKey) ?? "{}");
      return Object.fromEntries(
        Object.entries(v).filter(
          (entry): entry is [string, boolean] => typeof entry[1] === "boolean",
        ),
      );
    } catch {
      return {};
    }
  });
  const [selected, setSelected] = useState(""),
    [directory, setDirectory] = useState<Directory | null>(null),
    [creating, setCreating] = useState<Directory | null>(null),
    [name, setName] = useState(""),
    [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(open));
    } catch {
      /* Optional view preferences. */
    }
  }, [storageKey, open]);
  const run = async (fn: () => Promise<void>) => {
    try {
      setError("");
      await fn();
    } catch (e) {
      if (mounted.current) setError(String(e));
    }
  };
  const reload = async () => {
    if (!hasProjectFiles()) return;
    const roots = await fileCall<Root[]>("folders", { project });
    if (mounted.current) {
      setFolders(roots);
      setRevision((v) => v + 1);
      setDirectory((current) =>
        current &&
        roots.some((f) => f.id === current.folderId && !f.disconnected)
          ? current
          : null,
      );
    }
  };
  useEffect(() => {
    void run(reload);
  }, [project]);
  const expanded = (id: string, path: string) =>
    open[keyFor(id, path)] ?? path === "";
  const toggle = (id: string, path: string) =>
    setOpen((v) => ({ ...v, [keyFor(id, path)]: !expanded(id, path) }));
  const place = async (folderId: string, relative: string) => {
    if (!onPlace) return;
    const value = await fileCall<{ id: string; kind: string }>("bind", {
      project,
      folderId,
      relative,
    });
    if (mounted.current) onPlace(value.id, value.kind);
  };
  const choose = (folderId: string, relative: string, isDirectory: boolean) => {
    setSelected(keyFor(folderId, relative));
    setDirectory({
      folderId,
      relative: isDirectory
        ? relative.split("/").filter(Boolean).join("/")
        : relative.split("/").slice(0, -1).join("/"),
    });
  };
  const target =
    directory ??
    (!selected && folders.find((f) => !f.disconnected)
      ? { folderId: folders.find((f) => !f.disconnected)!.id, relative: "" }
      : null);
  return (
    <section className="project-folders" aria-label="프로젝트 폴더">
      <header className="navigator-heading">
        <strong>탐색기</strong>
        <div className="navigator-actions">
          <button
            title="새 파일"
            aria-label="새 파일"
            disabled={!target}
            onClick={() => {
              setDirectory(target);
              setCreating((v) => (v ? null : target));
              setName("");
            }}
          >
            <FilePlus size={16} />
          </button>
          <button
            title="폴더 추가"
            aria-label="폴더 추가"
            disabled={!hasProjectFiles() || busy}
            onClick={() =>
              void run(async () => {
                setBusy(true);
                try {
                  await fileCall("attach", { project });
                  await reload();
                } finally {
                  setBusy(false);
                }
              })
            }
          >
            <FolderPlus size={16} />
          </button>
          <button
            title="새로고침"
            aria-label="파일 목록 새로고침"
            disabled={!hasProjectFiles()}
            onClick={() => void run(reload)}
          >
            <RefreshCw size={15} />
          </button>
          <button
            title="모두 접기"
            aria-label="폴더 모두 접기"
            onClick={() =>
              setOpen(
                Object.fromEntries(
                  [
                    ...Object.keys(open),
                    ...folders.map((f) => keyFor(f.id, "")),
                  ].map((k) => [k, false]),
                ),
              )
            }
          >
            <ChevronsDownUp size={15} />
          </button>
        </div>
      </header>
      {!hasProjectFiles() && (
        <p className="navigator-notice">
          파일 연결은 데스크톱 앱에서 사용할 수 있습니다.
        </p>
      )}
      {creating && (
        <form
          className="project-file-create"
          onSubmit={(e) => {
            e.preventDefault();
            if (busy) return;
            void run(async () => {
              setBusy(true);
              try {
                await fileCall("create", {
                  project,
                  ...creating,
                  relative: [creating.relative, name].filter(Boolean).join("/"),
                });
                setOpen((v) => ({
                  ...v,
                  [keyFor(creating.folderId, creating.relative)]: true,
                }));
                setCreating(null);
                setName("");
                await reload();
              } finally {
                setBusy(false);
              }
            });
          }}
        >
          <small
            title={`${folders.find((f) => f.id === creating.folderId)?.location}/${creating.relative}`}
          >
            {folders.find((f) => f.id === creating.folderId)?.name}/
            {creating.relative}
          </small>
          <input
            autoFocus
            aria-label="새 파일 이름"
            title={`${folders.find((f) => f.id === creating.folderId)?.name}/${creating.relative}`}
            placeholder="파일 이름"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                setCreating(null);
              }
            }}
          />
          <button
            type="submit"
            title="파일 생성"
            aria-label="파일 생성"
            disabled={!name.trim() || busy}
          >
            <Plus size={16} />
          </button>
        </form>
      )}
      <nav className="project-file-tree" aria-label="프로젝트 파일">
        {folders.map((root) => (
          <div key={root.id} className="project-root">
            <div
              className="project-file-row project-root-row"
              data-selected={selected === keyFor(root.id, "")}
            >
              <button
                className="project-tree-item"
                aria-expanded={!root.disconnected && expanded(root.id, "")}
                title={root.location}
                onClick={() => {
                  if (!root.disconnected) {
                    choose(root.id, "", true);
                    toggle(root.id, "");
                  } else {
                    setSelected(keyFor(root.id, ""));
                    setDirectory(null);
                  }
                }}
              >
                <ChevronRight
                  size={14}
                  className={
                    !root.disconnected && expanded(root.id, "")
                      ? "expanded"
                      : ""
                  }
                />
                <Folder size={15} />
                <span>{root.name}</span>
                {root.disconnected && (
                  <Unplug size={14} aria-label="연결 해제됨" />
                )}
              </button>
              <div className="project-root-menu">
                <EditorMenu
                  label={`${root.name} 폴더 관리`}
                  icon={<MoreHorizontal size={16} />}
                  compact
                  width={180}
                >
                  {(close) => (
                    <>
                      <button
                        onClick={() => {
                          close();
                          void run(async () => {
                            await fileCall("reconnect", {
                              project,
                              folderId: root.id,
                            });
                            await reload();
                          });
                        }}
                      >
                        <FolderPlus size={15} />
                        다시 연결
                      </button>
                      <button
                        disabled={root.disconnected}
                        onClick={() => {
                          close();
                          void run(async () => {
                            await fileCall("detach", {
                              project,
                              folderId: root.id,
                            });
                            await reload();
                          });
                        }}
                      >
                        <Unplug size={15} />
                        연결 해제
                      </button>
                    </>
                  )}
                </EditorMenu>
              </div>
            </div>
            {!root.disconnected && expanded(root.id, "") && (
              <DirectoryBranch
                key={`${project}:${root.id}`}
                project={project}
                folderId={root.id}
                relative=""
                depth={1}
                revision={revision}
                expanded={expanded}
                toggle={toggle}
                selected={selected}
                choose={choose}
                place={
                  onPlace
                    ? (folderId, relative) =>
                        void run(() => place(folderId, relative))
                    : undefined
                }
              />
            )}
          </div>
        ))}
      </nav>
      {error && (
        <div className="navigator-error" role="alert">
          {error}
          <button onClick={() => void run(reload)}>다시 읽기</button>
        </div>
      )}
    </section>
  );
}
function DirectoryBranch({
  project,
  folderId,
  relative,
  depth,
  revision,
  expanded,
  toggle,
  selected,
  choose,
  place,
}: {
  project: string;
  folderId: string;
  relative: string;
  depth: number;
  revision: number;
  expanded: (id: string, path: string) => boolean;
  toggle: (id: string, path: string) => void;
  selected: string;
  choose: (id: string, path: string, isDirectory: boolean) => void;
  place?: (id: string, path: string) => void;
}) {
  const [entries, setEntries] = useState<Entry[]>([]),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [retry, setRetry] = useState(0);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    void fileCall<Entry[]>("list", { project, folderId, relative })
      .then((value) => {
        if (alive) setEntries(value);
      })
      .catch((e) => {
        if (alive) setError(String(e));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [project, folderId, relative, revision, retry]);
  return (
    <ul className="project-tree-branch">
      {loading && (
        <li className="navigator-notice" role="status">
          불러오는 중…
        </li>
      )}
      {error && (
        <li role="alert" className="navigator-error">
          {error}
          <button onClick={() => setRetry((v) => v + 1)}>다시 읽기</button>
        </li>
      )}
      {!loading &&
        !error &&
        entries.map((entry) => (
          <li key={entry.relative}>
            <div
              className="project-file-row"
              data-selected={selected === keyFor(folderId, entry.relative)}
              style={{ paddingLeft: depth * 14 }}
              draggable={!entry.directory}
              onDragStart={(e) => {
                e.dataTransfer.setData(
                  FILE_DRAG,
                  JSON.stringify({
                    project,
                    folderId,
                    relative: entry.relative,
                  }),
                );
                e.dataTransfer.effectAllowed = "link";
              }}
            >
              <button
                className="project-tree-item"
                aria-expanded={
                  entry.directory
                    ? expanded(folderId, entry.relative)
                    : undefined
                }
                title={entry.relative}
                onClick={() => {
                  choose(folderId, entry.relative, entry.directory);
                  if (entry.directory) toggle(folderId, entry.relative);
                }}
                onDoubleClick={() => {
                  if (!entry.directory) place?.(folderId, entry.relative);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !entry.directory) {
                    e.preventDefault();
                    place?.(folderId, entry.relative);
                  }
                  if (
                    entry.directory &&
                    ["ArrowLeft", "ArrowRight"].includes(e.key)
                  ) {
                    e.preventDefault();
                    if (
                      expanded(folderId, entry.relative) !==
                      (e.key === "ArrowRight")
                    )
                      toggle(folderId, entry.relative);
                  }
                }}
              >
                {entry.directory ? (
                  <>
                    <ChevronRight
                      size={14}
                      className={
                        expanded(folderId, entry.relative) ? "expanded" : ""
                      }
                    />
                    {expanded(folderId, entry.relative) ? (
                      <FolderOpen size={15} />
                    ) : (
                      <Folder size={15} />
                    )}
                  </>
                ) : (
                  <>
                    <span className="project-tree-indent" />
                    <FileIcon name={entry.name} />
                  </>
                )}
                <span>{entry.name}</span>
              </button>
              {!entry.directory && place && (
                <button
                  className="project-place-file"
                  aria-label={`${entry.name} 캔버스에 배치`}
                  title="캔버스에 배치"
                  onClick={() => place(folderId, entry.relative)}
                >
                  <Plus size={14} />
                </button>
              )}
            </div>
            {entry.directory && expanded(folderId, entry.relative) && (
              <DirectoryBranch
                {...{
                  project,
                  folderId,
                  revision,
                  expanded,
                  toggle,
                  selected,
                  choose,
                  place,
                }}
                relative={entry.relative}
                depth={depth + 1}
              />
            )}
          </li>
        ))}
    </ul>
  );
}
