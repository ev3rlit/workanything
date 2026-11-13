import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  ArrowLeft,
  ChevronDown,
  File,
  FolderOpen,
  MoreHorizontal,
  Plus,
  Search,
  Settings,
} from "lucide-react";
import type { Project } from "./api";
import { hasDesktopPersonalStore } from "./personalStore";
import "./local-project-home.css";

export type LocalProject = {
  session: string;
  path: string;
  title: string;
  projectId: string;
  openedAt: number;
  readOnly?: boolean;
  missing?: boolean;
  created?: boolean;
  folderError?: string;
  folderConnected?: boolean;
};
export type ProjectAction =
  "newProjectFile" | "chooseProjectFolder" | "chooseProjectFile";
export function ProjectMenu({
  label = "프로젝트 메뉴",
  children,
}: {
  label?: string;
  children: ReactNode;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  const dismiss = (restore = false) => {
    if (menu.current) {
      menu.current.open = false;
      if (restore) menu.current.querySelector("summary")?.focus();
    }
  };
  return (
    <details
      ref={menu}
      className="project-file-menu"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          dismiss(true);
        }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const buttons = [
              ...menu.current!.querySelectorAll<HTMLButtonElement>(
                "button:not(:disabled)",
              ),
            ],
            index = buttons.indexOf(
              document.activeElement as HTMLButtonElement,
            );
          buttons[
            (index +
              (event.key === "ArrowDown" ? 1 : buttons.length - 1) +
              buttons.length) %
              buttons.length
          ]?.focus();
        }
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) dismiss();
      }}
      onClick={(event) => {
        if ((event.target as Element).closest("button")) dismiss(true);
      }}
    >
      <summary aria-label={label} title={label}>
        <MoreHorizontal size={19} />
      </summary>
      <div>{children}</div>
    </details>
  );
}
export function ProjectAdd({
  busy,
  onAction,
}: {
  busy: boolean;
  onAction: (action: ProjectAction) => void;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  const close = () => {
    if (menu.current) menu.current.open = false;
  };
  const key = (event: KeyboardEvent) => {
    const buttons = [
      ...menu.current!.querySelectorAll<HTMLButtonElement>(
        "button:not(:disabled)",
      ),
    ];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      menu.current?.querySelector("summary")?.focus();
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      buttons[
        (index +
          (event.key === "ArrowDown" ? 1 : buttons.length - 1) +
          buttons.length) %
          buttons.length
      ]?.focus();
    }
  };
  return (
    <details
      className="project-add-menu"
      ref={menu}
      onKeyDown={key}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) close();
      }}
    >
      <summary
        aria-label="프로젝트 추가"
        aria-disabled={busy}
        onClick={(event) => {
          if (busy) event.preventDefault();
        }}
      >
        <Plus size={17} />
        프로젝트 추가
        <ChevronDown size={14} />
      </summary>
      <div className="project-add-options">
        <button
          disabled={busy}
          onClick={() => {
            close();
            onAction("newProjectFile");
          }}
        >
          <File size={17} />새 프로젝트 파일…
        </button>
        <button
          disabled={busy}
          onClick={() => {
            close();
            onAction("chooseProjectFolder");
          }}
          aria-label="기존 폴더에서 시작…"
        >
          <FolderOpen size={17} />
          <span>
            기존 폴더에서 시작…
            <small>폴더 안에 workanything.wa를 만들거나 엽니다.</small>
          </span>
        </button>
        <hr />
        <button
          disabled={busy}
          onClick={() => {
            close();
            onAction("chooseProjectFile");
          }}
        >
          <FolderOpen size={17} />
          프로젝트 파일 열기…
        </button>
      </div>
    </details>
  );
}
export default function LocalProjectHome({
  files,
  projects,
  busy,
  error,
  onFile,
  onProject,
  onAction,
  onRemove,
  onReveal,
  onAccount,
  onWebCreate,
}: {
  files: LocalProject[];
  projects: Project[];
  busy: boolean;
  error: string;
  onFile: (file: LocalProject) => void;
  onProject: (project: Project) => void;
  onAction: (action: ProjectAction) => void;
  onRemove: (file: LocalProject) => void;
  onReveal: (file: LocalProject) => void;
  onAccount: () => void;
  onWebCreate: () => void;
}) {
  const [query, setQuery] = useState("");
  const normalized = query.trim().toLocaleLowerCase();
  const visibleFiles = files.filter((file) =>
    `${file.title} ${file.path}`.toLocaleLowerCase().includes(normalized),
  );
  const visibleProjects = projects.filter((project) =>
    project.title.toLocaleLowerCase().includes(normalized),
  );
  return (
    <main
      className="local-project-home"
      data-wa-save-state={JSON.stringify({ version: 1, kind: "none" })}
    >
      <header>
        <h1>프로젝트</h1>
        <div>
          {hasDesktopPersonalStore() ? (
            <ProjectAdd busy={busy} onAction={onAction} />
          ) : (
            <button disabled={busy} onClick={onWebCreate}>
              <Plus size={17} />새 프로젝트
            </button>
          )}
          <button
            className="icon-button"
            onClick={onAccount}
            aria-label="설정: 계정 및 협업"
            title="설정: 계정 및 협업"
          >
            <Settings size={19} />
          </button>
        </div>
      </header>
      <label className="project-home-search">
        <Search size={17} />
        <input
          type="search"
          aria-label="프로젝트 검색"
          placeholder="프로젝트 검색"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      {error ? (
        <p className="project-home-error" role="alert">
          {error}
        </p>
      ) : null}
      <div
        className="project-file-list"
        aria-label="프로젝트 목록"
        aria-busy={busy}
      >
        {visibleFiles.map((file) => (
          <div
            key={file.session}
            className="project-file-row"
            data-project-search={`${file.title} ${file.path}`.toLocaleLowerCase()}
          >
            <button
              className="project-file-open"
              disabled={busy}
              onClick={() => onFile(file)}
            >
              <File size={21} />
              <span>
                <strong>{file.title}</strong>
                <small className="project-file-location" title={file.path}>
                  <span>
                    {file.path.split(/[\\/]/).slice(-3, -1).join("/")}/
                  </span>
                  <b>{file.path.split(/[\\/]/).at(-1)}</b>
                </small>
              </span>
              {file.missing ? (
                <em>위치 없음</em>
              ) : file.readOnly ? (
                <em>읽기 전용</em>
              ) : null}
              <time dateTime={new Date(file.openedAt * 1000).toISOString()}>
                {new Date(file.openedAt * 1000).toLocaleDateString("ko-KR")}
              </time>
            </button>
            <ProjectMenu label={`${file.title} 프로젝트 메뉴`}>
              <button onClick={() => onReveal(file)}>파일 위치 열기</button>
              <button disabled={busy} onClick={() => onRemove(file)}>
                목록에서 제거
              </button>
            </ProjectMenu>
          </div>
        ))}
        {visibleProjects.map((project) => (
          <div
            key={project.id}
            className="project-file-row"
            data-project-search={project.title.toLocaleLowerCase()}
          >
            <button
              className="project-file-open"
              disabled={busy}
              onClick={() => onProject(project)}
            >
              <FolderOpen size={21} />
              <span>
                <strong>{project.title}</strong>
                <small>이 기기</small>
              </span>
            </button>
          </div>
        ))}
      </div>
      {normalized && !visibleFiles.length && !visibleProjects.length ? (
        <p role="status">검색 결과가 없습니다.</p>
      ) : null}
    </main>
  );
}
export function ProjectBack({ onClick }: { onClick: () => void }) {
  return (
    <button className="project-home-back" onClick={onClick}>
      <ArrowLeft size={16} />
      프로젝트
    </button>
  );
}
