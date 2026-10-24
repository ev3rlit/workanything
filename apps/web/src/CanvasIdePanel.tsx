import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  FileCode,
  FilePlus2,
  Files,
  Play,
  RefreshCw,
  Save,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import { api } from "./api";
import { CollaborativeText } from "./content";
import { downloadFile, uploadAsset } from "./importExport";
import { readIdeRunArchive } from "./canvasIdeRunArchive";
import IdeLanguageTools, { type IdeLanguageNavigate } from "./ideLanguageTools";
import CanvasIdeReferences from "./CanvasIdeReferences";
import type { CanvasObject, DocumentSession } from "./document";
import {
  addIdeFiles,
  createIdeFile,
  createIdeView,
  ideFiles,
  ideFileTextIssue,
  ideDigest,
  parseIdeCsv,
  parseIdeJsonTable,
  patchIdeCsv,
  patchIdeJsonTable,
  readIdeFile,
  readIdeProject,
  readIdeView,
  renameIdeFile,
  replaceIdeText,
  searchIdeFiles,
  setIdeFileDeleted,
  validIdeId,
  type IdeSearchHit,
  type IdeViewKind,
} from "./canvasIde";
import "./canvas-ide.css";
import {
  clearIdeCellDraft,
  ideDraftKey,
  ideDraftSnapshot,
  restoreIdeDrafts,
  retryIdeDraftSave,
  saveIdeCellDraft,
  subscribeIdeDrafts,
} from "./canvasIdeDrafts";

const CanvasIdeRuntime = lazy(() => import("./CanvasIdeRuntime"));
const CanvasIdeCheckoutPanel = lazy(() => import("./CanvasIdeCheckoutPanel"));
const message = (failure: unknown) =>
  failure instanceof Error
    ? failure.message
    : "작업을 완료하지 못했습니다. 다시 시도하세요.";
function languageFor(path: string) {
  return /\.[cm]?js$/.test(path)
    ? "javascript"
    : /\.tsx?$/.test(path)
      ? "typescript"
      : "plain";
}
function FileRevision({ file }: { file: CanvasObject }) {
  const [revision, setRevision] = useState<{
    source: string;
    digest: string;
  }>();
  useEffect(() => {
    let current = true;
    void ideDigest(file.text).then((digest) => {
      if (current) setRevision({ source: file.text, digest });
    });
    return () => {
      current = false;
    };
  }, [file.text]);
  return (
    <span title={revision?.source === file.text ? revision.digest : undefined}>
      rev{" "}
      {revision?.source === file.text
        ? revision.digest.slice(0, 12)
        : "계산 중…"}
    </span>
  );
}
function SaveStatus({ session }: { session: DocumentSession }) {
  const state = useSyncExternalStore(session.subscribe, session.snapshot),
    [error, setError] = useState("");
  return (
    <div className="ide-save-state" role="status">
      <span>
        {state.localError
          ? "기기 저장 실패 · 변경 보존 중"
          : !state.localStored
            ? "기기에 저장 중…"
            : session.personal
              ? "이 기기에 저장됨"
              : state.pending
                ? "서버 반영 대기"
                : state.connection === "online"
                  ? "기기·서버에 저장됨"
                  : "기기에 저장됨 · 연결 대기"}
      </span>
      <button
        className="secondary"
        onClick={() =>
          void session.flushLocal().then(
            () => setError(""),
            (failure) => setError(message(failure)),
          )
        }
      >
        <Save size={14} />
        지금 저장
      </button>
      {error ? <span role="alert">{error}</span> : null}
    </div>
  );
}
function FileTable({
  session,
  file,
  viewId,
}: {
  session: DocumentSession;
  file: CanvasObject;
  viewId: string;
}) {
  const [error, setError] = useState(""),
    [reset, setReset] = useState(0);
  const draftKey = ideDraftKey(session, viewId, file.id);
  const draftState = useSyncExternalStore(
    (callback) => subscribeIdeDrafts(draftKey, callback),
    () => ideDraftSnapshot(draftKey),
  );
  useEffect(() => {
    void restoreIdeDrafts(draftKey);
  }, [draftKey]);
  const metadata = readIdeFile(file)!;
  const parsed = useMemo(() => {
    try {
      if (/\.json$/i.test(metadata.path)) {
        const table = parseIdeJsonTable(file.text);
        return {
          headers: table.headers,
          rows: table.rows.map((row) =>
            table.headers.map((key) =>
              typeof row[key] === "string"
                ? (row[key] as string)
                : row[key] === undefined
                  ? ""
                  : JSON.stringify(row[key]),
            ),
          ),
          patch: (row: number, column: number, value: string) =>
            patchIdeJsonTable(table, row, column, value),
          json: true,
        };
      }
      const table = parseIdeCsv(file.text);
      return {
        headers: table.headers,
        rows: table.rows,
        patch: (row: number, column: number, value: string) =>
          patchIdeCsv(table, row, column, value),
        json: false,
      };
    } catch (failure) {
      return { error: message(failure) };
    }
  }, [file.text, metadata.path]);
  if ("error" in parsed)
    return (
      <div className="ide-file-diagnostic" role="alert">
        <strong>표를 해석할 수 없습니다</strong>
        <p>{parsed.error}</p>
        <p>원문은 그대로 보존되어 있습니다. 코드 보기에서 수정하세요.</p>
      </div>
    );
  return (
    <div className="ide-table-view">
      <p className="fine-print">
        같은 파일의 표 보기 ·{" "}
        {parsed.json
          ? "단순 값 객체 배열. 적용 시 JSON 들여쓰기 정리"
          : "셀의 원문 구간만 변경. 인용·구분자·줄바꿈 유지"}
      </p>
      {!draftState.loaded ? (
        <p role="status">이 보기의 셀 복구 초안을 불러오는 중…</p>
      ) : null}
      {draftState.error ? (
        <div role="alert" className="ide-file-diagnostic">
          <p>{draftState.error}</p>
          <button
            className="secondary"
            onClick={() =>
              draftState.blocked
                ? void restoreIdeDrafts(draftKey, true)
                : retryIdeDraftSave(draftKey)
            }
          >
            {draftState.blocked
              ? "초안 저장소 다시 불러오기"
              : "복구 초안 다시 저장"}
          </button>
        </div>
      ) : null}
      {draftState.pending ? (
        <p role="status" className="fine-print">
          셀 복구 초안을 이 기기에 저장 중…
        </p>
      ) : null}
      {error ? (
        <div role="alert" className="ide-file-diagnostic">
          <p>{error}</p>
          <button
            className="secondary"
            onClick={() => {
              setReset((value) => value + 1);
              setError("");
            }}
          >
            <RefreshCw size={14} />
            최신 표 불러오기
          </button>
          <p className="fine-print">
            작성한 셀 값은 이 보기의 복구 초안에 남습니다.
          </p>
        </div>
      ) : null}
      <div className="ide-table-scroll">
        <table aria-label={`${metadata.path} 파일 표`}>
          <thead>
            <tr>
              {parsed.headers!.map((header, column) => (
                <th key={column} scope="col">
                  {header || `열 ${column + 1}`}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {draftState.loaded
              ? parsed.rows!.map((row, index) => (
                  <tr key={index}>
                    {row.map((value, column) => (
                      <td key={column}>
                        <CellInput
                          resetVersion={reset}
                          value={value}
                          source={file.text}
                          session={session}
                          draftKey={draftKey}
                          cellId={`${index}:${column}`}
                          blocked={draftState.blocked}
                          label={`${metadata.path} 행 ${index + 1} ${parsed.headers![column]}`}
                          onApply={(base, next) => {
                            try {
                              replaceIdeText(
                                session,
                                file.id,
                                base,
                                parsed.patch!(index, column, next),
                              );
                              setError("");
                            } catch (failure) {
                              setError(message(failure));
                              throw failure;
                            }
                          }}
                        />
                      </td>
                    ))}
                  </tr>
                ))
              : null}
          </tbody>
        </table>
      </div>
      {!parsed.rows!.length ? (
        <p>표에 데이터 행이 없습니다. 코드 보기에서 행을 추가하세요.</p>
      ) : null}
    </div>
  );
}
function CellInput({
  value,
  source,
  session,
  draftKey,
  cellId,
  blocked,
  resetVersion,
  label,
  onApply,
}: {
  value: string;
  source: string;
  session: DocumentSession;
  draftKey: string;
  cellId: string;
  blocked: boolean;
  resetVersion: number;
  label: string;
  onApply: (base: string, next: string) => void;
}) {
  const saved = ideDraftSnapshot(draftKey).drafts[cellId];
  const [draft, setDraft] = useState(saved?.value ?? value),
    [base, setBase] = useState(saved?.source ?? source),
    [recovery, setRecovery] = useState(saved?.value ?? ""),
    [edited, setEdited] = useState(Boolean(saved));
  const dirty = edited && draft !== value;
  useEffect(() => {
    if (!edited) {
      setDraft(value);
      setBase(source);
    } else if (draft === value) {
      setEdited(false);
      clearIdeCellDraft(draftKey, cellId);
    }
  }, [source, value, edited, draft, draftKey, cellId]);
  useEffect(() => {
    if (!resetVersion) return;
    if (saved) setRecovery(saved.value);
    setDraft(value);
    setBase(source);
    setEdited(false);
    clearIdeCellDraft(draftKey, cellId);
  }, [resetVersion]);
  const apply = () => {
    if (!dirty) return;
    try {
      onApply(base, draft);
      clearIdeCellDraft(draftKey, cellId);
      setBase(source);
      setEdited(false);
    } catch {
      setRecovery(draft);
    }
  };
  return (
    <div className="ide-cell">
      <input
        aria-label={label}
        value={draft}
        readOnly={!session.editable || blocked}
        maxLength={65536}
        data-stale={(dirty && base !== source) || undefined}
        onFocus={() => {
          if (!dirty) setBase(source);
        }}
        onChange={(event) => {
          setDraft(event.target.value);
          setEdited(true);
          saveIdeCellDraft(draftKey, cellId, base, event.target.value);
        }}
        onBlur={apply}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}
      />
      {dirty && base !== source ? (
        <span className="ide-cell-state">미반영 초안 · 원문이 변경됨</span>
      ) : null}
      {recovery ? (
        <details>
          <summary>보존된 셀 초안</summary>
          <textarea
            aria-label={`${label} 보존된 초안`}
            readOnly
            value={recovery}
          />
          <button
            className="secondary"
            onClick={() => {
              setDraft(value);
              setBase(source);
              setEdited(false);
              clearIdeCellDraft(draftKey, cellId);
            }}
          >
            최신 값으로 돌아가기
          </button>
        </details>
      ) : null}
    </div>
  );
}
function SourceFile({
  session,
  file,
  viewId,
  mode,
  reveal,
  onNavigate,
}: {
  session: DocumentSession;
  file: CanvasObject;
  viewId: string;
  mode: IdeViewKind;
  reveal?: { line: number; column: number; requestId: number };
  onNavigate?: IdeLanguageNavigate;
}) {
  const metadata = readIdeFile(file);
  if (!metadata)
    return (
      <p className="ide-file-diagnostic">
        파일 형식이나 버전을 읽을 수 없습니다. 원본 데이터는 보존했습니다.
      </p>
    );
  if (metadata.deleted)
    return (
      <div className="ide-file-diagnostic">
        <strong>삭제한 파일 · {metadata.path}</strong>
        <p>연결과 원문은 휴지통에 보존되어 있습니다.</p>
        <button
          className="secondary"
          disabled={!session.editable}
          onClick={() => setIdeFileDeleted(session, file.id, false)}
        >
          파일 복원
        </button>
      </div>
    );
  if (metadata.encoding === "binary")
    return (
      <div className="ide-file-diagnostic">
        <strong>{metadata.path}</strong>
        <p>바이너리 자산 · {metadata.mediaType}</p>
        <p>
          본문 편집은 지원하지 않습니다. 실행 snapshot은 이 자산 참조를
          사용합니다.
        </p>
      </div>
    );
  const issue = ideFileTextIssue(file);
  return mode === "table" && !issue ? (
    <FileTable session={session} file={file} viewId={viewId} />
  ) : (
    <div className="ide-code-workbench">
      <div className="ide-source-editor">
        {issue ? (
          <div className="ide-file-diagnostic" role="alert">
            <strong>한도를 넘은 복구 원문</strong>
            <p>{issue}</p>
            <p>
              원문을 내려받은 뒤 전체 본문을 한도 이내로 줄여 복구하세요.
              저장·실행 입력으로 자동 적용하지 않습니다.
            </p>
            <button
              className="secondary"
              onClick={() =>
                downloadFile(
                  file.text,
                  metadata.path.split("/").pop()!,
                  metadata.mediaType,
                )
              }
            >
              복구 원문 내려받기
            </button>
          </div>
        ) : null}
        <CollaborativeText
          session={session}
          objectId={file.id}
          code={mode !== "document"}
          markdown={mode === "document"}
          language={languageFor(metadata.path)}
          readOnly={!session.editable}
          label={`${metadata.path} 파일 원문`}
          reveal={reveal}
          ideViewId={
            mode === "code" && /\.[cm]?[jt]s$/.test(metadata.path)
              ? viewId
              : undefined
          }
        />
      </div>
      {mode === "code" && !issue && /\.[cm]?[jt]s$/.test(metadata.path) ? (
        <IdeLanguageTools
          session={session}
          file={file}
          viewId={viewId}
          onNavigate={onNavigate}
        />
      ) : null}
    </div>
  );
}
function addView(
  session: DocumentSession,
  project: CanvasObject,
  targetId: string,
  view: IdeViewKind,
  title: string,
) {
  const object = createIdeView(project.id, targetId, view, title),
    count = session
      .snapshot()
      .objects.filter((item) => item.kind === "ide-view").length;
  object.x = project.x + project.width + 40 + (count % 2) * 640;
  object.y = project.y + Math.floor(count / 2) * 460;
  object.z =
    Math.max(0, ...session.snapshot().objects.map((item) => item.z)) + 1;
  session.add(object);
}
export default function CanvasIdePanel({
  session,
  object,
}: {
  session: DocumentSession;
  object: CanvasObject;
}) {
  const state = useSyncExternalStore(session.subscribe, session.snapshot),
    project = readIdeProject(object);
  const files = ideFiles(state.objects, object.id, true);
  const [selected, setSelected] = useState(""),
    [path, setPath] = useState(""),
    [error, setError] = useState(""),
    [query, setQuery] = useState(""),
    [hits, setHits] = useState<IdeSearchHit[]>([]),
    [reveal, setReveal] = useState<{
      line: number;
      column: number;
      requestId: number;
    }>(),
    [mode, setMode] = useState<IdeViewKind>("code"),
    [busy, setBusy] = useState(false),
    [entryName, setEntryName] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const archiveInput = useRef<HTMLInputElement>(null);
  const [restoredSnapshot, setRestoredSnapshot] = useState("");
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const selectedFile =
      files.find((file) => file.id === selected) ??
      files.find((file) => !readIdeFile(file)!.deleted),
    metadata = readIdeFile(selectedFile);
  if (!project)
    return (
      <div className="ide-file-diagnostic" role="alert">
        지원하지 않는 프로젝트 형식입니다. 오브젝트 JSON에서 원본을 확인하세요.
      </div>
    );
  const attempt = (action: () => void) => {
    try {
      action();
      setError("");
    } catch (failure) {
      setError(message(failure));
    }
  };
  const select = (file: CanvasObject) => {
    setSelected(file.id);
    setPath(readIdeFile(file)!.path);
    setReveal(undefined);
  };
  const addFile = () =>
    attempt(() => {
      const file = createIdeFile(object.id, path.trim());
      addIdeFiles(session, object.id, [file]);
      select(file);
    });
  const restoreRunSource = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      if (file.size > 64 * 1024 * 1024)
        throw Error("실행 원본 ZIP은 최대 64MiB입니다.");
      const archive = await readIdeRunArchive(
        new Uint8Array(await file.arrayBuffer()),
      );
      if (
        !session.editable ||
        ideFiles(session.snapshot().objects, object.id).length
      )
        throw Error(
          "파일이 없는 편집 가능한 프로젝트에 복원하세요. 기존 파일은 덮어쓰지 않았습니다.",
        );
      const owner = session.personal
        ? object.id
        : (
            await api<{ projectId: string }>(
              `/canvases/${session.canvasId}`,
              session.auth.token,
            )
          ).projectId;
      const imported: CanvasObject[] = [],
        assets = new Map<string, string>();
      for (const source of archive.snapshot.files) {
        if (source.encoding === "utf-8")
          imported.push(createIdeFile(object.id, source.path, source.text!));
        else {
          const bytes = archive.binaries.get(source.assetRef!);
          if (!bytes)
            throw Error(`${source.path}: 실행 원본의 자산이 없습니다.`);
          let assetRef = assets.get(source.assetRef!);
          if (!assetRef) {
            assetRef = await uploadAsset(
              new Blob([new Uint8Array(bytes)], { type: source.mediaType }),
              source.path,
              { session, projectId: owner, title: object.title },
            );
            assets.set(source.assetRef!, assetRef);
          }
          imported.push(
            createIdeFile(object.id, source.path, "", {
              assetRef,
              mediaType: source.mediaType,
            }),
          );
        }
      }
      const current = readIdeProject(
        session.snapshot().objects.find((item) => item.id === object.id),
      );
      if (
        !current ||
        !session.editable ||
        ideFiles(session.snapshot().objects, object.id).length
      )
        throw Error(
          "복원하는 동안 파일이나 권한이 변경되었습니다. 기존 작업은 보존했습니다.",
        );
      if (
        Object.keys(current.profiles).length >= 32 ||
        Object.keys(current.entries).length >= 128
      )
        throw Error("실행 profile 또는 entry 수 제한을 초과합니다.");
      const mapped = new Map(
        archive.snapshot.files.map((source, index) => [
          source.id,
          imported[index].id,
        ]),
      );
      const entryFile = imported.find(
        (value) => readIdeFile(value)?.path === archive.snapshot.entryPath,
      );
      if (!entryFile) throw Error("실행 원본의 HTML entry가 없습니다.");
      const profileId = `archive-${crypto.randomUUID()}`,
        entryId = current.entries[archive.snapshot.entryId]
          ? `archive-${crypto.randomUUID()}`
          : archive.snapshot.entryId;
      const lockFileId = archive.snapshot.lockFileId
        ? mapped.get(archive.snapshot.lockFileId)
        : undefined;
      addIdeFiles(session, object.id, imported);
      session.update(object.id, {
        data: {
          ide: {
            ...current,
            profiles: {
              ...current.profiles,
              [profileId]: {
                id: profileId,
                kind: "web-static",
                version: 1,
                ...(lockFileId ? { lockFileId } : {}),
              },
            },
            entries: {
              ...current.entries,
              [entryId]: { id: entryId, fileId: entryFile.id, profileId },
            },
          },
        },
      });
      addView(
        session,
        object,
        entryId,
        "runtime",
        `복원 실행 · ${archive.snapshot.entryId}`,
      );
      select(entryFile);
      setRestoredSnapshot(archive.snapshot.id);
    } catch (failure) {
      setError(message(failure));
    } finally {
      setBusy(false);
      if (archiveInput.current) archiveInput.current.value = "";
    }
  };
  const installExample = async (kind: "threejs" | "web") => {
    setBusy(true);
    setError("");
    try {
      if (ideFiles(session.snapshot().objects, object.id).length)
        throw new Error(
          "예제는 파일이 없는 프로젝트에 만듭니다. 새 프로젝트를 추가한 뒤 다시 선택하세요.",
        );
      const { ideExampleFiles } = await import("./canvasIdeExamples");
      const sources = await ideExampleFiles(kind);
      const imported = sources.map((file) =>
        createIdeFile(object.id, file.path, file.text),
      );
      const find = (path: string) =>
        imported.find((file) => readIdeFile(file)!.path === path);
      const current = readIdeProject(
        session.snapshot().objects.find((item) => item.id === object.id),
      );
      if (
        !current ||
        !session.editable ||
        ideFiles(session.snapshot().objects, object.id).length
      )
        throw new Error(
          "예제를 준비하는 동안 프로젝트나 권한이 바뀌었습니다. 기존 파일은 보존했습니다.",
        );
      const main = find("index.html"),
        secondary = find(
          kind === "threejs" ? "ui-preview.html" : "pages/catalog.html",
        ),
        lock = find("dependencies.lock.json");
      if (!main || !secondary || !lock)
        throw new Error("예제의 entry나 의존성 lock이 누락되었습니다.");
      addIdeFiles(session, object.id, imported);
      session.update(object.id, {
        data: {
          ide: {
            ...current,
            profiles: {
              ...current.profiles,
              static: {
                id: "static",
                kind: "web-static",
                version: 1,
                lockFileId: lock.id,
              },
            },
            entries: {
              ...current.entries,
              main: { id: "main", fileId: main.id, profileId: "static" },
              [kind === "threejs" ? "ui" : "catalog"]: {
                id: kind === "threejs" ? "ui" : "catalog",
                fileId: secondary.id,
                profileId: "static",
              },
            },
          },
        },
      });
      const views: {
        target: string;
        mode: IdeViewKind;
        title: string;
        x: number;
        y: number;
        width?: number;
        height?: number;
      }[] = [
        {
          target: "main",
          mode: "runtime",
          title: kind === "threejs" ? "Three.js 실행" : "일반 웹 실행",
          x: object.x + object.width + 40,
          y: object.y,
          width: 780,
          height: 560,
        },
        {
          target: kind === "threejs" ? "ui" : "catalog",
          mode: "runtime",
          title:
            kind === "threejs"
              ? "HUD · 독립 UI entry"
              : "상품 목록 · 독립 entry",
          x: object.x + object.width + 860,
          y: object.y,
          width: 390,
          height: 560,
        },
      ];
      const csv = find(
          kind === "threejs" ? "data/enemies.csv" : "data/products.csv",
        ),
        design = find("docs/design.md"),
        code = find(kind === "threejs" ? "src/main.js" : "src/catalog.js");
      if (csv) {
        views.push({
          target: csv.id,
          mode: "table",
          title: `${readIdeFile(csv)!.path} · 같은 파일 표`,
          x: object.x,
          y: object.y + object.height + 40,
          width: 620,
          height: 320,
        });
        views.push({
          target: csv.id,
          mode: "code",
          title: `${readIdeFile(csv)!.path} · 원문`,
          x: object.x + 660,
          y: object.y + object.height + 40,
          width: 540,
          height: 320,
        });
      }
      if (design)
        views.push({
          target: design.id,
          mode: "document",
          title: "기획·관찰 문서",
          x: object.x,
          y: object.y + object.height + 400,
          width: 620,
          height: 400,
        });
      if (code)
        views.push({
          target: code.id,
          mode: "code",
          title: "실제 JavaScript 파일",
          x: object.x + 660,
          y: object.y + object.height + 400,
          width: 540,
          height: 400,
        });
      for (const view of views) {
        const target = createIdeView(
          object.id,
          view.target,
          view.mode,
          view.title,
        );
        Object.assign(target, {
          x: view.x,
          y: view.y,
          width: view.width,
          height: view.height,
        });
        session.add(target);
      }
      select(code ?? main);
    } catch (failure) {
      setError(message(failure));
    } finally {
      setBusy(false);
    }
  };
  const importFiles = async (values: FileList | null) => {
    if (!values?.length) return;
    setBusy(true);
    setError("");
    try {
      if (values.length > 32)
        throw new Error("한 번에 최대 32개 파일을 가져오세요.");
      const existing = new Set(
        files
          .filter((file) => !readIdeFile(file)!.deleted)
          .map((file) => readIdeFile(file)!.path),
      );
      const incoming = [...values];
      for (const file of incoming) {
        const relative = file.webkitRelativePath || file.name;
        if (existing.has(relative))
          throw new Error(
            `${relative}: 같은 경로의 파일이 있습니다. 가져오기를 중단했습니다.`,
          );
        existing.add(relative);
      }
      const teamProject = session.personal
        ? object.id
        : (
            await api<{ projectId: string }>(
              `/canvases/${session.canvasId}`,
              session.auth.token,
            )
          ).projectId;
      const imported: CanvasObject[] = [];
      for (const file of incoming) {
        const relative = file.webkitRelativePath || file.name;
        if (file.size > 16 * 1024 * 1024)
          throw new Error(`${relative}: 자산은 최대 16MiB입니다.`);
        const buffer = new Uint8Array(await file.arrayBuffer());
        let text: string | undefined;
        if (
          /\.(html?|css|[cm]?js|tsx?|json|csv|md|txt|svg|ya?ml|lock)$/i.test(
            relative,
          )
        ) {
          try {
            text = new TextDecoder("utf-8", {
              fatal: true,
              ignoreBOM: true,
            }).decode(buffer);
          } catch {
            throw new Error(
              `${relative}: UTF-8 텍스트가 아닙니다. 원본 인코딩을 UTF-8로 변환한 뒤 가져오세요.`,
            );
          }
        }
        if (text !== undefined)
          imported.push(createIdeFile(object.id, relative, text));
        else {
          const assetRef = await uploadAsset(file, relative, {
            session,
            projectId: teamProject,
            title: object.title,
          });
          imported.push(
            createIdeFile(object.id, relative, "", {
              assetRef,
              mediaType: file.type || undefined,
            }),
          );
        }
      }
      addIdeFiles(session, object.id, imported);
      if (imported[0]) select(imported[0]);
    } catch (failure) {
      setError(message(failure));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };
  return (
    <div
      className="canvas-ide-panel"
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div className="ide-project-heading">
        <Files size={16} />
        <strong>{object.title}</strong>
        <span>
          관리형 파일 · {session.personal ? "개인 저장" : "팀 서버 저장"}
        </span>
      </div>
      <SaveStatus session={session} />
      <button
        className="secondary"
        aria-expanded={checkoutOpen}
        onClick={() => setCheckoutOpen((value) => !value)}
      >
        {checkoutOpen
          ? "개인 checkout 비교 닫기"
          : "개인 Git checkout 연결·비교"}
      </button>
      {checkoutOpen ? (
        <Suspense fallback={<p>개인 checkout 도구 준비 중…</p>}>
          <CanvasIdeCheckoutPanel session={session} object={object} />
        </Suspense>
      ) : null}
      {!files.some((file) => !readIdeFile(file)!.deleted) ? (
        <div className="ide-example-actions">
          <span>파일과 연결된 보기로 시작</span>
          <button
            className="secondary"
            disabled={!session.editable || busy}
            onClick={() => void installExample("threejs")}
          >
            Three.js 예제 파일 만들기
          </button>
          <button
            className="secondary"
            disabled={!session.editable || busy}
            onClick={() => void installExample("web")}
          >
            일반 웹 예제 파일 만들기
          </button>
          <button
            className="secondary"
            disabled={!session.editable || busy}
            onClick={() => archiveInput.current?.click()}
          >
            실행 원본 ZIP에서 복원
          </button>
        </div>
      ) : null}
      <input
        hidden
        ref={archiveInput}
        type="file"
        accept=".zip,application/zip"
        aria-label="실행 원본 ZIP 가져오기"
        onChange={(event) => void restoreRunSource(event.target.files?.[0])}
      />
      {restoredSnapshot ? (
        <p role="status" className="fine-print">
          과거 snapshot {restoredSnapshot.slice(0, 16)}의 파일을 새 ID로
          복원했습니다. 실행은 시작 버튼으로 켜며 새 snapshot으로 식별합니다.
        </p>
      ) : null}
      <div className="ide-file-actions">
        <input
          aria-label="프로젝트 파일 경로"
          value={path}
          placeholder="src/main.js"
          onChange={(event) => setPath(event.target.value)}
          disabled={!session.editable}
        />
        <button
          className="secondary"
          disabled={!session.editable || busy || !path}
          onClick={addFile}
        >
          <FilePlus2 size={14} />새 파일
        </button>
        <button
          className="secondary"
          disabled={!session.editable || busy}
          onClick={() => input.current?.click()}
        >
          <Upload size={14} />
          {busy ? "가져오는 중…" : "가져오기"}
        </button>
        <input
          ref={input}
          hidden
          type="file"
          multiple
          aria-label="프로젝트 파일 가져오기"
          onChange={(event) => void importFiles(event.target.files)}
        />
      </div>
      {error ? (
        <p role="alert" className="ide-file-diagnostic">
          {error}
        </p>
      ) : null}
      <div className="ide-workbench">
        <nav className="ide-file-list" aria-label="프로젝트 파일">
          {!files.length ? (
            <p>
              HTML·CSS·JS 파일을 만들거나 가져오세요. 실행은 시작 버튼으로만
              켭니다.
            </p>
          ) : null}
          {files
            .filter((file) => !readIdeFile(file)!.deleted)
            .map((file) => (
              <button
                key={file.id}
                className={
                  selectedFile?.id === file.id ? "ide-file-selected" : ""
                }
                onClick={() => select(file)}
                title={readIdeFile(file)!.path}
              >
                <FileCode size={13} />
                <span>{readIdeFile(file)!.path}</span>
              </button>
            ))}
          {files.some((file) => readIdeFile(file)!.deleted) ? (
            <details>
              <summary>삭제한 파일</summary>
              {files
                .filter((file) => readIdeFile(file)!.deleted)
                .map((file) => (
                  <button key={file.id} onClick={() => select(file)}>
                    {readIdeFile(file)!.path}
                  </button>
                ))}
            </details>
          ) : null}
        </nav>
        <div className="ide-file-main">
          {selectedFile && metadata ? (
            <>
              <div className="ide-file-heading">
                <strong title={metadata.path}>{metadata.path}</strong>
                {metadata.encoding === "utf-8" ? (
                  <FileRevision file={selectedFile} />
                ) : (
                  <span>바이너리 자산</span>
                )}
              </div>
              <div className="ide-file-toolbar">
                <select
                  aria-label="파일 보기 종류"
                  value={mode}
                  onChange={(event) =>
                    setMode(event.target.value as IdeViewKind)
                  }
                >
                  <option value="code">코드</option>
                  <option value="table">CSV / JSON 표</option>
                  <option value="document">문서</option>
                </select>
                <button
                  className="secondary"
                  disabled={!session.editable}
                  onClick={() =>
                    attempt(() =>
                      addView(
                        session,
                        object,
                        selectedFile.id,
                        mode,
                        metadata.path,
                      ),
                    )
                  }
                >
                  캔버스에 같은 파일 보기
                </button>
                <button
                  className="secondary"
                  disabled={
                    !session.editable || !path || metadata.path === path
                  }
                  onClick={() =>
                    attempt(() =>
                      renameIdeFile(
                        session,
                        selectedFile.id,
                        path,
                        metadata.path,
                      ),
                    )
                  }
                >
                  경로 변경
                </button>
                <button
                  className="secondary"
                  disabled={!session.editable}
                  onClick={() =>
                    attempt(() =>
                      setIdeFileDeleted(
                        session,
                        selectedFile.id,
                        !metadata.deleted,
                      ),
                    )
                  }
                >
                  <Trash2 size={13} />
                  {metadata.deleted ? "복원" : "삭제"}
                </button>
              </div>
              <SourceFile
                key={selectedFile.id}
                session={session}
                file={selectedFile}
                viewId={object.id}
                onNavigate={(location) => {
                  const target = state.objects.find(
                    (item) => item.id === location.fileId,
                  );
                  if (!target) return;
                  select(target);
                  setMode("code");
                  setReveal({
                    line: location.line,
                    column: location.column,
                    requestId: Date.now(),
                  });
                }}
                mode={mode}
                reveal={reveal}
              />
              {metadata.path !== path && path ? (
                <p className="fine-print">
                  경로 변경은 파일 ID와 보기를 유지합니다. 소스 안의 import
                  경로는 직접 수정하세요.
                </p>
              ) : null}
              {!metadata.deleted && metadata.mediaType === "text/html" ? (
                <div className="ide-entry-actions">
                  <input
                    aria-label="실행 entry 이름"
                    value={entryName}
                    onChange={(event) => setEntryName(event.target.value)}
                    placeholder="main"
                  />
                  <button
                    className="secondary"
                    disabled={!session.editable}
                    onClick={() =>
                      attempt(() => {
                        const id = entryName.trim() || "main";
                        if (!validIdeId(id))
                          throw new Error(
                            "entry 이름은 영문·숫자·밑줄·대시로 입력하세요.",
                          );
                        session.update(object.id, {
                          data: {
                            ide: {
                              ...project,
                              entries: {
                                ...project.entries,
                                [id]: {
                                  id,
                                  fileId: selectedFile.id,
                                  profileId: "static",
                                },
                              },
                            },
                          },
                        });
                        addView(
                          session,
                          object,
                          id,
                          "runtime",
                          `${object.title} · ${id}`,
                        );
                      })
                    }
                  >
                    <Play size={13} />
                    실행 보기 만들기
                  </button>
                </div>
              ) : null}
            </>
          ) : (
            <div className="ide-file-empty">
              <FileCode size={24} />
              <p>실제 파일을 선택하면 원문을 편집합니다.</p>
              <p className="fine-print">
                캔버스의 독립 코드 블록과 파일 정본은 서로 다른 대상입니다.
              </p>
            </div>
          )}
        </div>
      </div>
      <form
        className="ide-search"
        onSubmit={(event) => {
          event.preventDefault();
          setHits(searchIdeFiles(state.objects, object.id, query));
        }}
      >
        <Search size={14} />
        <input
          aria-label="프로젝트 파일과 본문 검색"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="파일·본문 검색"
        />
        <button className="secondary">검색</button>
      </form>
      {hits.length ? (
        <ol className="ide-search-results">
          {hits.map((hit, index) => {
            const current = state.objects.find(
                (file) => file.id === hit.fileId,
              ),
              stale =
                !current ||
                current.text !== hit.source ||
                readIdeFile(current)?.deleted ||
                readIdeFile(current)?.path !== hit.path;
            return (
              <li key={index}>
                <button
                  disabled={Boolean(stale)}
                  onClick={() => {
                    if (!current) return;
                    select(current);
                    setMode("code");
                    setReveal({
                      line: hit.line,
                      column: hit.column,
                      requestId: Date.now(),
                    });
                  }}
                >
                  <span>
                    {hit.path}:{hit.line}:{hit.column}
                    {stale ? " · 오래된 결과 · 다시 검색하세요" : ""}
                  </span>
                  <code>{hit.excerpt}</code>
                </button>
              </li>
            );
          })}
        </ol>
      ) : null}
    </div>
  );
}
export function CanvasIdeContent({
  session,
  object,
}: {
  session: DocumentSession;
  object: CanvasObject;
}) {
  const state = useSyncExternalStore(session.subscribe, session.snapshot),
    view = readIdeView(object);
  const [reveal, setReveal] = useState<{
      line: number;
      column: number;
      requestId: number;
    }>(),
    [locationError, setLocationError] = useState("");
  useEffect(() => {
    const listener = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          fileId: string;
          line: number;
          column: number;
          sourceText?: string;
          viewId?: string;
        }>
      ).detail;
      if (
        !detail ||
        detail.fileId !== view?.targetId ||
        (detail.viewId && detail.viewId !== object.id)
      )
        return;
      const current = session
        .snapshot()
        .objects.find((file) => file.id === detail.fileId);
      if (!current || readIdeFile(current)?.deleted) return;
      if (
        detail.sourceText !== undefined &&
        detail.sourceText !== current.text
      ) {
        setLocationError(
          "이 진단은 이전 snapshot의 위치입니다. 현재 소스는 변경되었으므로 위치 이동을 멈췄습니다.",
        );
        return;
      }
      setLocationError("");
      setReveal({
        line: detail.line,
        column: detail.column,
        requestId: Date.now(),
      });
    };
    window.addEventListener("workanything:ide-location", listener);
    return () =>
      window.removeEventListener("workanything:ide-location", listener);
  }, [session, object.id, view?.targetId]);
  if (object.kind === "ide-project")
    return <CanvasIdePanel session={session} object={object} />;
  if (!view)
    return (
      <div className="ide-file-diagnostic">
        지원하지 않는 파일 보기입니다. 원본 데이터는 보존했습니다.
      </div>
    );
  if (view.view === "runtime")
    return (
      <Suspense fallback={<p>웹 실행 준비 중…</p>}>
        <CanvasIdeRuntime session={session} object={object} />
      </Suspense>
    );
  const file = state.objects.find((item) => item.id === view.targetId),
    metadata = readIdeFile(file);
  if (!file || !metadata || metadata.projectId !== view.projectId)
    return (
      <div className="ide-file-diagnostic">
        <strong>연결한 파일을 찾을 수 없습니다</strong>
        <p>보기 참조는 보존되어 있습니다. 파일이나 프로젝트를 복원하세요.</p>
      </div>
    );
  return (
    <div
      className="canvas-ide-file-view"
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div className="ide-file-heading">
        <strong>{metadata.path}</strong>
        <span>
          같은 파일 ·{" "}
          {view.view === "table"
            ? "표"
            : view.view === "document"
              ? "문서"
              : "코드"}
        </span>
        {metadata.encoding === "utf-8" ? <FileRevision file={file} /> : null}
      </div>
      <SaveStatus session={session} />
      {locationError ? (
        <p role="alert" className="ide-file-diagnostic">
          {locationError}
        </p>
      ) : null}
      {view.view === "document" ? (
        <CanvasIdeReferences session={session} file={file} />
      ) : null}
      <SourceFile
        session={session}
        file={file}
        viewId={object.id}
        mode={view.view}
        reveal={reveal}
      />
    </div>
  );
}
