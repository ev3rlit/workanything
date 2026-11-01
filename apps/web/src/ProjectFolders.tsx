import { useEffect, useState } from "react";
import {
  FolderPlus,
  FilePlus,
  Unplug,
  Plus,
  Folder,
  ChevronLeft,
  RefreshCw,
} from "lucide-react";
import { FILE_DRAG, fileCall, hasProjectFiles } from "./projectFiles";
import "./project-files.css";
export default function ProjectFolders({
  project,
  onPlace,
}: {
  project: string;
  onPlace: (id: string, kind: string) => void;
}) {
  const [open, setOpen] = useState(false),
    [folders, setFolders] = useState<
      { id: string; name: string; location: string; disconnected: boolean }[]
    >([]),
    [folderId, setFolder] = useState(""),
    [relative, setRelative] = useState(""),
    [entries, setEntries] = useState<
      { name: string; relative: string; directory: boolean }[]
    >([]),
    [error, setError] = useState(""),
    [name, setName] = useState("");
  const reload = async () => {
    if (!hasProjectFiles()) return;
    setFolders(await fileCall("folders", { project }));
  };
  const list = async () => {
    if (!hasProjectFiles()) return;
    setEntries(
      folderId ? await fileCall("list", { project, folderId, relative }) : [],
    );
  };
  const run = async (fn: () => Promise<unknown>) => {
    try {
      setError("");
      await fn();
    } catch (e) {
      setError(String(e));
    }
  };
  useEffect(() => {
    void run(reload);
    setFolder("");
    setRelative("");
  }, [project]);
  useEffect(() => {
    setEntries([]);
    void run(list);
  }, [project, folderId, relative]);
  const place = async (file: string) => {
    const result = await fileCall<{ id: string; kind: string }>("bind", {
      project,
      folderId,
      relative: file,
    });
    onPlace(result.id, result.kind);
  };
  return (
    <aside
      className="project-folders"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <button
        title="프로젝트 폴더"
        aria-label="프로젝트 폴더"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Folder size={18} />
      </button>
      {open && (
        <div className="project-folder-panel">
          <header>
            <strong>프로젝트 폴더</strong>
            <button
              title="파일 목록 새로고침"
              aria-label="파일 목록 새로고침"
              disabled={!hasProjectFiles()}
              onClick={() =>
                void run(async () => {
                  await reload();
                  await list();
                })
              }
            >
              <RefreshCw size={17} />
            </button>
            <button
              disabled={!hasProjectFiles()}
              title="폴더 추가"
              aria-label="폴더 추가"
              onClick={() =>
                void run(async () => {
                  await fileCall("attach", { project });
                  await reload();
                })
              }
            >
              <FolderPlus size={17} />
            </button>
          </header>
          {!hasProjectFiles() && (
            <p>파일 연결은 데스크톱 앱에서 사용할 수 있습니다.</p>
          )}
          {folders.map((f) => (
            <div className="project-file-row" key={f.id}>
              <button
                aria-pressed={folderId === f.id}
                title={f.location}
                onClick={() => {
                  setFolder(f.id);
                  setRelative("");
                }}
              >
                <Folder size={15} />
                {f.name}
              </button>
              <button
                title="폴더 연결 해제"
                aria-label={`${f.name} 연결 해제`}
                onClick={() =>
                  void run(async () => {
                    await fileCall("detach", { project, folderId: f.id });
                    if (folderId === f.id) setFolder("");
                    await reload();
                  })
                }
              >
                <Unplug size={15} />
              </button>
              <button
                title="폴더 다시 연결"
                aria-label={`${f.name} 다시 연결`}
                onClick={() =>
                  void run(async () => {
                    await fileCall("reconnect", { project, folderId: f.id });
                    await reload();
                    await list();
                  })
                }
              >
                <FolderPlus size={15} />
              </button>
              {f.disconnected && <span>연결 해제됨</span>}
            </div>
          ))}
          {folderId && (
            <>
              <div className="project-file-row">
                <button
                  disabled={!relative}
                  title="상위 폴더"
                  aria-label="상위 폴더"
                  onClick={() =>
                    setRelative(relative.split("/").slice(0, -1).join("/"))
                  }
                >
                  <ChevronLeft size={16} />
                </button>
                <span title={relative}>{relative || "/"}</span>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(async () => {
                    await fileCall("create", {
                      project,
                      folderId,
                      relative: [relative, name].filter(Boolean).join("/"),
                    });
                    setName("");
                    await list();
                  });
                }}
              >
                <input
                  aria-label="새 파일 이름"
                  placeholder="파일 이름"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
                <button
                  disabled={!name.trim()}
                  title="파일 생성"
                  aria-label="파일 생성"
                >
                  <FilePlus size={16} />
                </button>
              </form>
              <div className="project-file-list">
                {entries.map((entry) => (
                  <div
                    className="project-file-row"
                    key={entry.relative}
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
                      title={entry.name}
                      onClick={() =>
                        entry.directory
                          ? setRelative(entry.relative)
                          : void run(() => place(entry.relative))
                      }
                    >
                      {entry.directory && <Folder size={15} />}
                      <span>{entry.name}</span>
                    </button>
                    {!entry.directory && (
                      <button
                        title="캔버스에 배치"
                        aria-label={`${entry.name} 캔버스에 배치`}
                        onClick={() => void run(() => place(entry.relative))}
                      >
                        <Plus size={15} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
          {error && (
            <p role="alert">
              {error}
              <button
                onClick={() =>
                  void run(async () => {
                    await reload();
                    await list();
                  })
                }
              >
                다시 읽기
              </button>
            </p>
          )}
        </div>
      )}
    </aside>
  );
}
