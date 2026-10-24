import PaintEditor from "./PaintEditor";
import { uploadSessionAsset } from "./api";
import { readAsset } from "./assetSource";
import { useEffect, useMemo, useState } from "react";
import {
  ChevronRight,
  Component,
  Copy,
  Droplets,
  Link2,
  Plus,
  Search,
  Trash2,
  Unlink,
  Variable as VariableIcon,
} from "lucide-react";
import { ICON_CATALOG } from "./DesignContent";
import TokenPanel from "./TokenPanel";
import LibraryPanel from "./LibraryPanel";
import { CollaborativeText } from "./content";
import { CANVAS_INFO_ID, CANVAS_INFO_NAMESPACE, canvasInfo } from "./teamModel";
import {
  addDesignObject,
  createDesignObject,
  createInstance,
  decodeOverridePaths,
  designOf,
  designProblems,
  instanceProblems,
  detachInstance,
  duplicateVariable,
  documentTheme,
  flattenDesignTree,
  makeComponent,
  isLibraryDefinition,
  ordered,
  patchDesign,
  resolveDesignTree,
  resolveVariable,
  setInstanceOverride,
  setSharedPath,
  type Design,
  type Instance,
  type Paint,
  type PathPoint,
  type ThemeValues,
  type Variable,
  type VariableType,
  type VariableValue,
} from "./design";
import type { CanvasObject, DocumentSession } from "./document";

function CommitInput({
  value,
  onCommit,
  label,
  type = "text",
  min,
  max,
  placeholder,
}: {
  value: unknown;
  onCommit: (value: string) => void;
  label: string;
  type?: string;
  min?: number;
  max?: number;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState(String(value ?? ""));
  useEffect(() => setDraft(String(value ?? "")), [value]);
  return (
    <input
      aria-label={label}
      type={type}
      min={min}
      max={max}
      placeholder={placeholder}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        if (draft !== String(value ?? "")) onCommit(draft);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") {
          setDraft(String(value ?? ""));
          event.currentTarget.blur();
        }
      }}
    />
  );
}
function Field({
  label,
  value,
  onChange,
  min,
  max,
}: {
  label: string;
  value: unknown;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
}) {
  return (
    <label className="field-label">
      {label}
      <CommitInput
        label={label}
        type="number"
        value={value ?? 0}
        min={min}
        max={max}
        onCommit={(value) => {
          const parsed = Number(value);
          if (
            Number.isFinite(parsed) &&
            (min === undefined || parsed >= min) &&
            (max === undefined || parsed <= max)
          )
            onChange(parsed);
        }}
      />
    </label>
  );
}
const selectObject = (id: string, sourcePath?: string) =>
  window.dispatchEvent(
    new CustomEvent("workanything-design-select", {
      detail: { id, sourcePath },
    }),
  );
function metadata(
  session: DocumentSession,
  id: string,
  path: string,
  value: unknown,
) {
  session.undoManager.stopCapturing();
  session.transact(() => {
    const object = session.objects.get(id);
    if (object) setSharedPath(object, `data.${path}`, value);
  });
  session.undoManager.stopCapturing();
}
function TypedValue({
  type,
  value,
  onChange,
  label,
}: {
  type: VariableType;
  value: VariableValue;
  onChange: (value: VariableValue) => void;
  label: string;
}) {
  if (typeof value === "object") return null;
  if (type === "boolean")
    return (
      <label className="checkbox-field">
        <input
          aria-label={label}
          type="checkbox"
          checked={Boolean(value)}
          onChange={(event) => onChange(event.target.checked)}
        />
        {label}
      </label>
    );
  return (
    <CommitInput
      label={label}
      type={type === "number" ? "number" : "text"}
      value={value}
      placeholder={type === "color" ? "#2559d6" : undefined}
      onCommit={(text) =>
        onChange(
          type === "number"
            ? Number.isFinite(Number(text))
              ? Number(text)
              : 0
            : text,
        )
      }
    />
  );
}
function VariableEditor({
  object,
  objects,
  session,
}: {
  object: CanvasObject;
  objects: CanvasObject[];
  session: DocumentSession;
}) {
  const variable = object.data.variable as Variable,
    theme = documentTheme(objects),
    resolved = resolveVariable(objects, object.id, theme),
    alias = typeof variable.value === "object" ? variable.value.alias : "";
  const update = (path: string, value: unknown) =>
    metadata(session, object.id, `variable.${path}`, value);
  const variants = ordered(variable.values);
  return (
    <details className="variable-entry">
      <summary>
        <span
          className="variable-swatch"
          style={{
            background:
              variable.type === "color" ? String(resolved.value) : "#e8edf6",
          }}
        />
        <strong>{variable.name}</strong>
        <small>
          {variable.type} · {String(resolved.value)}
        </small>
      </summary>
      <div className="design-form-grid">
        <label className="field-label">
          변수 이름
          <CommitInput
            label={`변수 ${variable.name} 이름`}
            value={variable.name}
            onCommit={(name) => {
              session.undoManager.stopCapturing();
              session.transact(() => {
                const map = session.objects.get(object.id);
                if (map) {
                  setSharedPath(map, "data.variable.name", name);
                  map.set("title", name);
                }
              });
              session.undoManager.stopCapturing();
            }}
          />
        </label>
        <label className="field-label">
          타입
          <select
            aria-label={`변수 ${variable.name} 타입`}
            value={variable.type}
            onChange={(event) => {
              const type = event.target.value as VariableType;
              session.undoManager.stopCapturing();
              session.transact(() => {
                const map = session.objects.get(object.id);
                if (!map) return;
                setSharedPath(map, "data.variable.type", type);
                setSharedPath(
                  map,
                  "data.variable.value",
                  type === "number"
                    ? 0
                    : type === "boolean"
                      ? false
                      : type === "color"
                        ? "#2559d6"
                        : "",
                );
                setSharedPath(map, "data.variable.values", {});
              });
              session.undoManager.stopCapturing();
            }}
          >
            {["color", "number", "string", "boolean"].map((type) => (
              <option key={type}>{type}</option>
            ))}
          </select>
        </label>
      </div>
      <label className="field-label">
        별칭
        <select
          aria-label={`변수 ${variable.name} 별칭`}
          value={alias}
          onChange={(event) =>
            update(
              "value",
              event.target.value
                ? { alias: event.target.value }
                : variable.type === "number"
                  ? 0
                  : variable.type === "boolean"
                    ? false
                    : "",
            )
          }
        >
          <option value="">직접 값</option>
          {alias &&
          !objects.some(
            (item) =>
              item.id === alias &&
              item.kind === "variable" &&
              (item.data.variable as Variable).type === variable.type,
          ) ? (
            <option value={alias} disabled>
              사용할 수 없는 참조 ·{" "}
              {String(
                (
                  objects.find((item) => item.id === alias)?.data.variable as
                    Variable | undefined
                )?.name ?? alias,
              )}
            </option>
          ) : null}
          {objects
            .filter(
              (item) =>
                item.kind === "variable" &&
                item.id !== object.id &&
                (item.data.variable as Variable).type === variable.type,
            )
            .map((item) => (
              <option key={item.id} value={item.id}>
                {(item.data.variable as Variable).name}
              </option>
            ))}
        </select>
      </label>
      {!alias ? (
        <label className="field-label">
          기본 값
          <TypedValue
            type={variable.type}
            value={variable.value}
            label={`변수 ${variable.name} 기본 값`}
            onChange={(value) => update("value", value)}
          />
        </label>
      ) : null}
      {variants.map((variant) => (
        <div className="variable-variant" key={variant.id}>
          <span>
            {Object.entries(variant.when)
              .map(([axis, value]) => `${axis}=${value}`)
              .join(", ") || "전체 테마"}
          </span>
          <TypedValue
            type={variable.type}
            value={variant.value}
            label={`변수 ${variable.name} ${variant.id} 값`}
            onChange={(value) => update(`values.${variant.id}.value`, value)}
          />
          <button
            aria-label="테마 값 삭제"
            onClick={() => update(`values.${variant.id}`, undefined)}
          >
            <Trash2 size={12} />
          </button>
        </div>
      ))}
      <div className="button-row">
        <button
          className="secondary"
          onClick={() => {
            const id = crypto.randomUUID();
            update(`values.${id}`, {
              id,
              order: variants.length + 1,
              when: { mode: "light" },
              value:
                variable.type === "number"
                  ? 0
                  : variable.type === "boolean"
                    ? false
                    : variable.type === "color"
                      ? "#ffffff"
                      : "",
            });
          }}
        >
          light 값 추가
        </button>
        <button
          className="secondary"
          onClick={() => {
            const id = crypto.randomUUID();
            update(`values.${id}`, {
              id,
              order: variants.length + 1,
              when: { mode: "dark" },
              value:
                variable.type === "number"
                  ? 0
                  : variable.type === "boolean"
                    ? false
                    : variable.type === "color"
                      ? "#172033"
                      : "",
            });
          }}
        >
          dark 값 추가
        </button>
      </div>
      <details className="design-subdetails">
        <summary>다축 조건 값 추가</summary>
        <label className="field-label">
          조건 JSON
          <CommitInput
            label={`변수 ${variable.name} 다축 조건`}
            value=""
            placeholder={'{"mode":"dark","density":"compact"}'}
            onCommit={(value) => {
              try {
                const when: unknown = JSON.parse(value);
                if (
                  !when ||
                  typeof when !== "object" ||
                  Array.isArray(when) ||
                  !Object.values(when).every((item) => typeof item === "string")
                )
                  return;
                const id = crypto.randomUUID();
                update(`values.${id}`, {
                  id,
                  order: variants.length + 1,
                  when,
                  value: variable.value,
                });
              } catch {
                /* Validation leaves the original token untouched. */
              }
            }}
          />
        </label>
      </details>
      {resolved.issues.length ? (
        <p className="field-error" role="alert">
          {resolved.issues.join(" · ")}
        </p>
      ) : null}
      <button
        className="secondary"
        onClick={() => duplicateVariable(session, object)}
      >
        <Copy size={12} />
        변수 복제
      </button>
      <button className="secondary" onClick={() => session.remove([object.id])}>
        <Trash2 size={12} />
        변수 삭제
      </button>
      <p className="fine-print">
        이름 변경은 ID 참조를 유지합니다. 삭제된 참조는 타입 기본값과 오류를
        표시하며 undo로 복원할 수 있습니다.
      </p>
    </details>
  );
}

function CanvasInfoEditor({
  session,
  objects,
}: {
  session: DocumentSession;
  objects: CanvasObject[];
}) {
  const info = canvasInfo(objects),
    object = objects.find((item) => item.id === CANVAS_INFO_ID),
    [focusDescription, setFocusDescription] = useState(false);
  const ensure = () => {
    if (object) return object.id;
    addDesignObject(session, {
      ...createDesignObject("canvas-info", 0, 0, 0, "문서 정보"),
      id: CANVAS_INFO_ID,
      width: 1,
      height: 1,
      text: "",
      data: {
        canvasInfo: {
          namespace: CANVAS_INFO_NAMESPACE,
          status: "active",
          category: "board",
        },
      },
    });
    return CANVAS_INFO_ID;
  };
  const write = (field: "status" | "category", value: string) =>
    metadata(session, ensure(), `canvasInfo.${field}`, value);
  return (
    <section
      className="design-document-section canvas-description-panel"
      aria-label="캔버스 정보"
    >
      <h3>문서 정보</h3>
      {info.conflict ? (
        <p className="field-error" role="alert">
          문서 정보의 기존 형식이 다릅니다. 원문을 보존했으며 설명을 덮어쓰지
          않습니다.
        </p>
      ) : (
        <>
          <div className="design-form-grid">
            <label className="field-label">
              문서 상태
              <select
                aria-label="문서 상태"
                value={info.value.status}
                onChange={(event) => write("status", event.target.value)}
              >
                <option value="draft">초안</option>
                <option value="active">작업 중</option>
                <option value="archived">보관됨</option>
              </select>
            </label>
            <label className="field-label">
              문서 분류
              <select
                aria-label="문서 분류"
                value={info.value.category}
                onChange={(event) => write("category", event.target.value)}
              >
                <option value="board">캔버스</option>
                <option value="design-system">디자인 시스템</option>
              </select>
            </label>
          </div>
          <label className="field-label">캔버스 설명</label>
          {object ? (
            <div className="canvas-description-editor">
              <CollaborativeText
                session={session}
                objectId={CANVAS_INFO_ID}
                label="캔버스 설명"
                readOnly={!session.editable}
                autoFocus={focusDescription}
              />
            </div>
          ) : (
            <button
              className="secondary"
              onClick={() => {
                ensure();
                setFocusDescription(true);
              }}
            >
              설명 작성
            </button>
          )}
          <p className="fine-print">
            캔버스의 목적과 검토할 내용을 함께 적으세요. 문서함에는 앞부분을
            표시합니다.{" "}
            {object
              ? [...object.text].length.toLocaleString("ko-KR") + "자"
              : ""}
          </p>
        </>
      )}
    </section>
  );
}

export function DesignDocumentPanel({
  session,
  objects,
  projectId,
}: {
  session: DocumentSession;
  objects: CanvasObject[];
  projectId: string;
}) {
  const [name, setName] = useState(""),
    [type, setType] = useState<VariableType>("color"),
    [query, setQuery] = useState(""),
    [axis, setAxis] = useState(""),
    [axisValues, setAxisValues] = useState(""),
    [fontFamily, setFontFamily] = useState(""),
    [fontError, setFontError] = useState(""),
    [uploading, setUploading] = useState(false);
  const themeObject = objects.find(
      (item) => item.kind === "theme" && !isLibraryDefinition(item),
    ),
    config = themeObject?.data.theme as
      { axes?: Record<string, string[]>; selected?: ThemeValues } | undefined;
  const axes = config?.axes ?? { mode: ["light", "dark"] };
  const selected = documentTheme(objects);
  function ensureTheme() {
    if (themeObject) return themeObject.id;
    const object = {
      ...createDesignObject("theme", 0, 0, 0, "문서 테마"),
      data: {
        theme: {
          axes: { mode: ["light", "dark"] },
          selected: { mode: "light" },
        },
      },
    };
    addDesignObject(session, object);
    return object.id;
  }
  return (
    <div className="design-document-panel">
      <fieldset disabled={!session.editable}>
        <CanvasInfoEditor session={session} objects={objects} />
        <section className="design-document-section">
          <h3>문서 테마</h3>
          <p className="fine-print">
            부모의 테마를 상속하며 개별 오브젝트에서 축을 덮어쓸 수 있습니다.
          </p>
          {Object.entries(axes).map(([key, values]) => (
            <label className="field-label" key={key}>
              {key}
              <select
                aria-label={`문서 테마 ${key}`}
                value={selected[key] ?? values[0]}
                onChange={(event) =>
                  metadata(
                    session,
                    ensureTheme(),
                    `theme.selected.${key}`,
                    event.target.value,
                  )
                }
              >
                {values.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
          ))}
          <details className="design-subdetails">
            <summary>테마 축 추가</summary>
            <label className="field-label">
              축 이름
              <input
                aria-label="테마 축 이름"
                value={axis}
                onChange={(event) => setAxis(event.target.value)}
                placeholder="density"
              />
            </label>
            <label className="field-label">
              값 · 쉼표로 구분
              <input
                aria-label="테마 축 값"
                value={axisValues}
                onChange={(event) => setAxisValues(event.target.value)}
                placeholder="comfortable,compact"
              />
            </label>
            <button
              className="secondary"
              disabled={!/^[a-zA-Z][\w-]*$/.test(axis) || !axisValues.trim()}
              onClick={() => {
                const values = axisValues
                    .split(",")
                    .map((value) => value.trim())
                    .filter(Boolean),
                  id = ensureTheme();
                metadata(session, id, `theme.axes.${axis}`, values);
                metadata(session, id, `theme.selected.${axis}`, values[0]);
                setAxis("");
                setAxisValues("");
              }}
            >
              축 추가
            </button>
          </details>
        </section>
        <section className="design-document-section">
          <h3>
            <VariableIcon size={14} />
            디자인 변수
          </h3>
          <label className="layer-search">
            <Search size={13} />
            <input
              aria-label="변수 검색"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="변수 이름 찾기"
            />
          </label>
          {objects
            .filter(
              (item) =>
                item.kind === "variable" &&
                String((item.data.variable as Variable).name)
                  .toLowerCase()
                  .includes(query.toLowerCase()),
            )
            .map((item) => (
              <VariableEditor
                key={item.id}
                object={item}
                objects={objects}
                session={session}
              />
            ))}
          <div className="design-form-grid">
            <label className="field-label">
              새 변수 이름
              <input
                aria-label="새 변수 이름"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label className="field-label">
              타입
              <select
                aria-label="새 변수 타입"
                value={type}
                onChange={(event) =>
                  setType(event.target.value as VariableType)
                }
              >
                {["color", "number", "string", "boolean"].map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
          </div>
          <button
            className="secondary"
            disabled={!name.trim()}
            onClick={() => {
              addDesignObject(session, {
                ...createDesignObject("variable", 0, 0, 0, name.trim()),
                data: {
                  variable: {
                    type,
                    name: name.trim(),
                    value:
                      type === "number"
                        ? 0
                        : type === "boolean"
                          ? false
                          : type === "color"
                            ? "#2559d6"
                            : "",
                    values: {},
                  },
                },
              });
              setName("");
            }}
          >
            <Plus size={13} />
            변수 추가
          </button>
        </section>
        <section className="design-document-section">
          <h3>팀 폰트 첨부</h3>
          <p className="fine-print">
            사용 권한이 있는 WOFF·WOFF2·TTF·OTF 파일을 자체 서버에 첨부합니다.
            원본 자산은 백업에 포함됩니다.
          </p>
          <label className="field-label">
            CSS 폰트 이름
            <input
              aria-label="첨부 폰트 이름"
              value={fontFamily}
              onChange={(event) => setFontFamily(event.target.value)}
              placeholder="Team Sans"
            />
          </label>
          <label className="field-label">
            폰트 파일
            <input
              aria-label="팀 폰트 파일"
              type="file"
              accept=".woff,.woff2,.ttf,.otf"
              disabled={uploading || !fontFamily.trim()}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (!file) return;
                setUploading(true);
                setFontError("");
                void uploadSessionAsset(file, file.name, session, projectId)
                  .then(async (asset) => {
                    const font = new FontFace(
                      fontFamily,
                      await (
                        await readAsset(asset.url, session.auth.token)
                      ).arrayBuffer(),
                    );
                    await font.load();
                    addDesignObject(session, {
                      ...createDesignObject("font", 0, 0, 0, fontFamily),
                      data: {
                        font: {
                          family: fontFamily,
                          url: asset.url,
                          assetId: asset.id,
                          name: file.name,
                        },
                      },
                    });
                    setFontFamily("");
                  })
                  .catch((error) => setFontError(error.message))
                  .finally(() => setUploading(false));
              }}
            />
          </label>
          {uploading ? <p className="fine-print">폰트 파일 검증 중…</p> : null}
          {fontError ? (
            <p className="field-error" role="alert">
              {fontError}
            </p>
          ) : null}
          {objects
            .filter((item) => item.kind === "font")
            .map((font) => (
              <div className="font-entry" key={font.id}>
                <strong>
                  {String((font.data.font as { family: string }).family)}
                </strong>
                <button
                  aria-label="폰트 등록 제거"
                  onClick={() => session.remove([font.id])}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
        </section>
      </fieldset>
      <TokenPanel session={session} objects={objects} />
      <LibraryPanel session={session} objects={objects} projectId={projectId} />
    </div>
  );
}

function regularPath(
  sides: number,
  width: number,
  height: number,
): Record<string, PathPoint> {
  return Object.fromEntries(
    Array.from({ length: sides }, (_, order) => {
      const id = crypto.randomUUID(),
        angle = -Math.PI / 2 + (order * 2 * Math.PI) / sides;
      return [
        id,
        {
          id,
          order,
          x: Math.round(width / 2 + Math.cos(angle) * (width / 2 - 12)),
          y: Math.round(height / 2 + Math.sin(angle) * (height / 2 - 12)),
        },
      ];
    }),
  );
}

export default function DesignPanel({
  object,
  objects,
  selected,
  session,
  projectId,
}: {
  object: CanvasObject;
  objects: CanvasObject[];
  selected: string[];
  session: DocumentSession;
  projectId: string;
}) {
  const [targetPath, setTargetPath] = useState("$root"),
    [fontQuery, setFontQuery] = useState(""),
    [iconQuery, setIconQuery] = useState(""),
    [sides, setSides] = useState(5),
    [bindField, setBindField] = useState("color"),
    [bindVariable, setBindVariable] = useState("");
  useEffect(() => {
    setTargetPath("$root");
    setBindVariable("");
  }, [object.id]);
  useEffect(() => {
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<{ id: string; sourcePath?: string }>)
        .detail;
      if (detail.id === object.id && detail.sourcePath)
        setTargetPath(detail.sourcePath);
    };
    window.addEventListener("workanything-design-select", listener);
    return () =>
      window.removeEventListener("workanything-design-select", listener);
  }, [object.id]);
  const tree = useMemo(
    () => resolveDesignTree(objects, object.id),
    [objects, object.id],
  );
  const flattened = flattenDesignTree(tree),
    target = flattened.find((item) => item.sourcePath === targetPath) ?? tree,
    design = designOf(target),
    layout = design.layout ?? { direction: "none" },
    paints = ordered(design.fills),
    path = design.path;
  const write = (field: string, value: unknown) =>
    object.kind === "instance"
      ? setInstanceOverride(
          session,
          object.id,
          target.sourcePath,
          `design.${field}`,
          value,
        )
      : patchDesign(session, object.id, { [field]: value });
  const source = object.data.instance as Instance | undefined;
  const sources = objects.filter((item) => item.kind === "component");
  const show = () => selectObject(object.id);
  const fontOptions = [
    ...new Set([
      "system-ui",
      "Arial",
      "Georgia",
      "monospace",
      ...objects
        .filter((item) => item.kind === "font")
        .map((item) =>
          String(
            (item.data.font as { family?: string } | undefined)?.family ?? "",
          ),
        ),
    ]),
  ].filter((family) => family.toLowerCase().includes(fontQuery.toLowerCase()));
  const problems = [...designProblems(object), ...instanceProblems(object)];
  if (problems.length)
    return (
      <section
        className="inspector-section design-panel"
        aria-label="디자인 데이터 복구"
      >
        <h3>디자인 데이터 확인</h3>
        <div className="design-recovery-issue" role="alert">
          <p>
            디자인 값을 표시할 수 없어 기본 모양을 사용합니다. 원문은
            보존했습니다.
          </p>
          <ul>
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
          <p>
            위의 ‘오브젝트 JSON 데이터’에서 해당 값을 고친 뒤 적용하세요.
            위치·본문·다른 오브젝트는 계속 편집할 수 있습니다.
          </p>
        </div>
      </section>
    );
  return (
    <section className="inspector-section design-panel">
      <h3>
        <Component size={14} />
        디자인 편집
      </h3>
      <fieldset disabled={!session.editable}>
        <details
          className="design-details"
          open={["component", "instance"].includes(object.kind)}
        >
          <summary>컴포넌트와 슬롯</summary>
          {object.kind !== "component" && object.kind !== "instance" ? (
            <button
              className="secondary"
              onClick={() => {
                const id = makeComponent(session, selected);
                if (id) selectObject(id);
              }}
            >
              <Component size={13} />
              선택을 컴포넌트로 만들기
            </button>
          ) : null}
          {object.kind === "component" ? (
            <>
              <button
                className="secondary"
                onClick={() => selectObject(createInstance(session, object.id))}
              >
                <Copy size={13} />
                인스턴스 만들기
              </button>
              <label className="field-label">
                중첩할 컴포넌트
                <select
                  aria-label="중첩 컴포넌트 선택"
                  defaultValue=""
                  onChange={(event) => {
                    if (!event.target.value) return;
                    const id = createInstance(
                      session,
                      event.target.value,
                      object.x + 16,
                      object.y + 16,
                    );
                    session.update(id, { parentId: object.id });
                    event.target.value = "";
                  }}
                >
                  <option value="">원본 선택</option>
                  {sources
                    .filter((item) => item.id !== object.id)
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.title}
                      </option>
                    ))}
                </select>
              </label>
              <button
                className="secondary"
                onClick={() => {
                  const slot = {
                    ...createDesignObject(
                      "slot",
                      object.x + 16,
                      object.y + object.height - 96,
                      object.z + objects.length + 1,
                      "콘텐츠 슬롯",
                    ),
                    parentId: object.id,
                    width: Math.max(48, object.width - 32),
                    height: 80,
                    data: {
                      design: {
                        slot: { name: "content" },
                        layout: { direction: "none" },
                      },
                    },
                  };
                  addDesignObject(session, slot);
                }}
              >
                <Plus size={13} />
                슬롯 추가
              </button>
            </>
          ) : null}
          {object.kind === "instance" && source ? (
            <>
              <p className="fine-print">
                원본:{" "}
                {objects.find((item) => item.id === source.sourceId)?.title ??
                  source.sourceId}
              </p>
              <button
                className="secondary"
                onClick={() => selectObject(source.sourceId)}
              >
                <Link2 size={13} />
                원본 선택
              </button>
              <label className="field-label">
                인스턴스 편집 대상
                <select
                  aria-label="인스턴스 하위 대상"
                  value={targetPath}
                  onChange={(event) => setTargetPath(event.target.value)}
                >
                  {flattened.map((node) => (
                    <option key={node.id} value={node.sourcePath}>
                      {node.sourcePath === "$root" ? "전체" : node.title} ·{" "}
                      {node.sourcePath}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field-label">
                이 인스턴스의 문구
                <CommitInput
                  label="인스턴스 문구 override"
                  value={target.text}
                  onCommit={(value) =>
                    setInstanceOverride(
                      session,
                      object.id,
                      target.sourcePath,
                      "text",
                      value,
                    )
                  }
                />
              </label>
              <button
                className="secondary"
                onClick={() =>
                  setInstanceOverride(
                    session,
                    object.id,
                    target.sourcePath,
                    "text",
                    undefined,
                  )
                }
              >
                문구 override 해제
              </button>
              {flattened
                .filter((node) => node.kind === "slot" || designOf(node).slot)
                .map((slot) => (
                  <button
                    className="secondary"
                    key={slot.id}
                    onClick={() => {
                      const text = {
                        ...createDesignObject(
                          "text",
                          object.x + 8,
                          object.y + 8,
                          objects.length + 1,
                          "슬롯 텍스트",
                        ),
                        parentId: object.id,
                        width: Math.max(40, slot.width - 16),
                        height: Math.max(30, slot.height - 16),
                        text: "슬롯 콘텐츠",
                        data: {
                          slotPath: slot.sourcePath,
                          design: { typography: { size: 16 } },
                        },
                      };
                      addDesignObject(session, text);
                    }}
                  >
                    {designOf(slot).slot?.name ?? slot.title} 슬롯에 텍스트 추가
                  </button>
                ))}
              <details className="design-subdetails">
                <summary>저장된 override</summary>
                {Object.entries(
                  decodeOverridePaths(source).overrides ?? {},
                ).flatMap(([path, fields]) =>
                  Object.entries(fields).map(([field, value]) => (
                    <div className="override-entry" key={`${path}:${field}`}>
                      <code>
                        {path} · {field}
                      </code>
                      <span>{String(value)}</span>
                      <button
                        aria-label="override 제거"
                        onClick={() =>
                          setInstanceOverride(
                            session,
                            object.id,
                            path,
                            field,
                            undefined,
                          )
                        }
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  )),
                )}
              </details>
              <button
                className="secondary"
                onClick={() => {
                  detachInstance(session, object.id);
                  show();
                }}
              >
                <Unlink size={13} />
                원본 연결 해제
              </button>
              <p className="fine-print">
                이동은 배치만 바꾸며 원본 연결을 유지합니다. 해제는 현재 파생
                트리를 독립 오브젝트로 확정합니다.
              </p>
            </>
          ) : null}
          {tree.issues.length ? (
            <p className="field-error" role="alert">
              {tree.issues.join(" · ")}
            </p>
          ) : null}
        </details>
        <details className="design-details">
          <summary>레이아웃 · 크기·정렬</summary>
          <label className="field-label">
            방향
            <select
              aria-label="디자인 레이아웃 방향"
              value={layout.direction}
              onChange={(event) =>
                write("layout.direction", event.target.value)
              }
            >
              <option value="none">자유 배치</option>
              <option value="horizontal">가로 Flex</option>
              <option value="vertical">세로 Flex</option>
            </select>
          </label>
          <div className="design-form-grid">
            <Field
              label="Flex 간격"
              value={layout.gap ?? 0}
              min={0}
              onChange={(value) => write("layout.gap", value)}
            />
            <Field
              label="안쪽 여백"
              value={
                Array.isArray(layout.padding)
                  ? layout.padding[0]
                  : (layout.padding ?? 0)
              }
              min={0}
              onChange={(value) =>
                write("layout.padding", [value, value, value, value])
              }
            />
            <label className="field-label">
              너비 방식
              <select
                aria-label="너비 크기 방식"
                value={layout.widthMode ?? "fixed"}
                onChange={(event) =>
                  write("layout.widthMode", event.target.value)
                }
              >
                <option value="fixed">Fixed</option>
                <option value="hug">Hug</option>
                <option value="fill">Fill</option>
              </select>
            </label>
            <label className="field-label">
              높이 방식
              <select
                aria-label="높이 크기 방식"
                value={layout.heightMode ?? "fixed"}
                onChange={(event) =>
                  write("layout.heightMode", event.target.value)
                }
              >
                <option value="fixed">Fixed</option>
                <option value="hug">Hug</option>
                <option value="fill">Fill</option>
              </select>
            </label>
            <label className="field-label">
              주축 정렬
              <select
                aria-label="Flex 주축 정렬"
                value={layout.justify ?? "start"}
                onChange={(event) =>
                  write("layout.justify", event.target.value)
                }
              >
                {[
                  "start",
                  "center",
                  "end",
                  "space-between",
                  "space-around",
                ].map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
            <label className="field-label">
              교차축 정렬
              <select
                aria-label="Flex 교차축 정렬"
                value={layout.align ?? "start"}
                onChange={(event) => write("layout.align", event.target.value)}
              >
                {["start", "center", "end", "stretch"].map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
          </div>
          <label className="checkbox-field">
            <input
              type="checkbox"
              aria-label="절대 배치"
              checked={Boolean(layout.absolute)}
              onChange={(event) =>
                write("layout.absolute", event.target.checked)
              }
            />
            부모 Flex에서 제외 · 절대 배치
          </label>
          <label className="checkbox-field">
            <input
              type="checkbox"
              aria-label="콘텐츠 클립"
              checked={Boolean(layout.clip)}
              onChange={(event) => write("layout.clip", event.target.checked)}
            />
            영역 밖 콘텐츠 자르기
          </label>
          <p className="fine-print">
            파생 위치와 Hug·Fill 치수는 렌더 시 계산하며 문서에 다시 쓰지
            않습니다.
          </p>
        </details>
        <PaintEditor
          paints={paints}
          write={write}
          objects={objects}
          object={object}
          session={session}
          projectId={projectId}
        />
        <details className="design-details">
          <summary>선 · 효과 · 혼합</summary>
          <div className="design-form-grid">
            <Field
              label="모서리 반경"
              value={design.radius ?? 0}
              min={0}
              onChange={(value) => write("radius", value)}
            />
            <Field
              label="디자인 불투명도"
              value={design.opacity ?? 1}
              min={0}
              max={1}
              onChange={(value) => write("opacity", value)}
            />
            <Field
              label="선 두께"
              value={design.stroke?.width ?? 0}
              min={0}
              onChange={(value) =>
                write("stroke", {
                  color: design.stroke?.color ?? "#2559d6",
                  align: design.stroke?.align ?? "inside",
                  width: value,
                })
              }
            />
            <label className="field-label">
              선 위치
              <select
                aria-label="선 위치"
                value={design.stroke?.align ?? "inside"}
                onChange={(event) =>
                  write("stroke", {
                    width: design.stroke?.width ?? 1,
                    color: design.stroke?.color ?? "#2559d6",
                    align: event.target.value,
                  })
                }
              >
                {["inside", "center", "outside"].map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
          </div>
          <label className="field-label">
            선 색
            <CommitInput
              label="선 색"
              value={design.stroke?.color ?? "#2559d6"}
              onCommit={(value) =>
                write("stroke", {
                  width: design.stroke?.width ?? 1,
                  align: design.stroke?.align ?? "inside",
                  color: value,
                })
              }
            />
          </label>
          <label className="field-label">
            오브젝트 혼합
            <select
              aria-label="오브젝트 혼합"
              value={design.blend ?? "normal"}
              onChange={(event) => write("blend", event.target.value)}
            >
              {[
                "normal",
                "multiply",
                "screen",
                "overlay",
                "difference",
                "darken",
                "lighten",
              ].map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
          </label>
          <Field
            label="블러"
            value={design.blur ?? 0}
            min={0}
            max={100}
            onChange={(value) => write("blur", value)}
          />
          {ordered(design.shadows).map((shadow) => (
            <div className="paint-entry" key={shadow.id}>
              <div className="design-form-grid">
                <Field
                  label="그림자 X"
                  value={shadow.x}
                  onChange={(value) => write(`shadows.${shadow.id}.x`, value)}
                />
                <Field
                  label="그림자 Y"
                  value={shadow.y}
                  onChange={(value) => write(`shadows.${shadow.id}.y`, value)}
                />
                <Field
                  label="그림자 블러"
                  value={shadow.blur}
                  min={0}
                  onChange={(value) =>
                    write(`shadows.${shadow.id}.blur`, value)
                  }
                />
                <Field
                  label="그림자 확장"
                  value={shadow.spread}
                  onChange={(value) =>
                    write(`shadows.${shadow.id}.spread`, value)
                  }
                />
              </div>
              <CommitInput
                label="그림자 색"
                value={shadow.color}
                onCommit={(value) => write(`shadows.${shadow.id}.color`, value)}
              />
              <label className="checkbox-field">
                <input
                  type="checkbox"
                  checked={Boolean(shadow.inset)}
                  onChange={(event) =>
                    write(`shadows.${shadow.id}.inset`, event.target.checked)
                  }
                />
                안쪽 그림자
              </label>
              <button
                className="secondary"
                onClick={() => write(`shadows.${shadow.id}`, undefined)}
              >
                그림자 삭제
              </button>
            </div>
          ))}
          <button
            className="secondary"
            onClick={() => {
              const id = crypto.randomUUID();
              write(`shadows.${id}`, {
                id,
                order: ordered(design.shadows).length,
                x: 0,
                y: 4,
                blur: 12,
                spread: 0,
                color: "#20304a33",
              });
            }}
          >
            그림자 추가
          </button>
        </details>
        <details className="design-details">
          <summary>텍스트 · 폰트·아이콘</summary>
          <label className="field-label">
            폰트 검색
            <input
              aria-label="폰트 검색"
              value={fontQuery}
              onChange={(event) => setFontQuery(event.target.value)}
              placeholder="이름으로 찾기"
            />
          </label>
          <label className="field-label">
            폰트
            <select
              aria-label="디자인 폰트"
              value={design.typography?.family ?? "system-ui"}
              onChange={(event) =>
                write("typography.family", event.target.value)
              }
            >
              {fontOptions.map((family) => (
                <option key={family}>{family}</option>
              ))}
            </select>
          </label>
          <div className="design-form-grid">
            <Field
              label="글자 크기"
              value={design.typography?.size ?? 14}
              min={1}
              onChange={(value) => write("typography.size", value)}
            />
            <Field
              label="글자 굵기"
              value={design.typography?.weight ?? 400}
              min={100}
              max={1000}
              onChange={(value) => write("typography.weight", value)}
            />
            <Field
              label="줄 높이"
              value={design.typography?.lineHeight ?? 1.5}
              min={0.5}
              onChange={(value) => write("typography.lineHeight", value)}
            />
            <label className="field-label">
              정렬
              <select
                aria-label="텍스트 정렬"
                value={design.typography?.align ?? "left"}
                onChange={(event) =>
                  write("typography.align", event.target.value)
                }
              >
                {["left", "center", "right"].map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
          </div>
          <label className="field-label">
            글자·아이콘 색
            <CommitInput
              label="글자 색"
              value={design.foreground ?? "#202631"}
              onCommit={(value) => write("foreground", value)}
            />
          </label>
          <label className="field-label">
            아이콘 검색
            <input
              aria-label="아이콘 검색"
              value={iconQuery}
              onChange={(event) => setIconQuery(event.target.value)}
              placeholder="이름으로 찾기"
            />
          </label>
          {object.kind === "icon" || design.icon ? (
            <Field
              label="아이콘 선 두께"
              value={design.iconStrokeWidth ?? 1.8}
              min={0.5}
              max={8}
              onChange={(value) => write("iconStrokeWidth", value)}
            />
          ) : null}
          <div className="design-icon-picker">
            {ICON_CATALOG.filter((item) =>
              item.name.toLowerCase().includes(iconQuery.toLowerCase()),
            ).map(({ id, name, icon: Icon }) => (
              <button
                key={id}
                title={name}
                aria-label={`${name} 아이콘`}
                onClick={() => {
                  if (object.kind === "icon") write("icon", id);
                  else {
                    const icon = {
                      ...createDesignObject(
                        "icon",
                        object.x + object.width + 32,
                        object.y,
                        objects.length + 1,
                        name,
                      ),
                      data: { design: { icon: id, foreground: "#2559d6" } },
                    };
                    addDesignObject(session, icon);
                    selectObject(icon.id);
                  }
                }}
              >
                <Icon size={18} />
              </button>
            ))}
          </div>
        </details>
        <details className="design-details">
          <summary>다각형 · Bezier 경로</summary>
          <Field
            label="다각형 꼭짓점"
            value={sides}
            min={3}
            max={24}
            onChange={setSides}
          />
          <button
            className="secondary"
            onClick={() => {
              const objectPath = {
                ...createDesignObject(
                  "path",
                  object.x + object.width + 40,
                  object.y,
                  objects.length + 1,
                  "다각형 경로",
                ),
                width: 240,
                height: 200,
                data: {
                  design: {
                    path: {
                      closed: true,
                      points: regularPath(sides, 240, 200),
                    },
                    fills: {
                      fill: {
                        id: "fill",
                        order: 0,
                        type: "solid",
                        color: "#d5e3ff",
                      },
                    },
                  },
                },
              };
              addDesignObject(session, objectPath);
              selectObject(objectPath.id);
            }}
          >
            다각형 경로 만들기
          </button>
          {path ? (
            <>
              <label className="checkbox-field">
                <input
                  type="checkbox"
                  aria-label="닫힌 경로"
                  checked={Boolean(path.closed)}
                  onChange={(event) =>
                    write("path.closed", event.target.checked)
                  }
                />
                닫힌 경로
              </label>
              {ordered(path.points).map((point) => (
                <details className="design-subdetails" key={point.id}>
                  <summary>
                    점 {point.order + 1} · {point.x}, {point.y}
                  </summary>
                  <div className="design-form-grid">
                    {(["x", "y", "inX", "inY", "outX", "outY"] as const).map(
                      (field) => (
                        <Field
                          key={field}
                          label={`점 ${point.order + 1} ${field}`}
                          value={point[field] ?? 0}
                          onChange={(value) => {
                            write(`path.points.${point.id}.${field}`, value);
                            write("path.pathD", undefined);
                          }}
                        />
                      ),
                    )}
                  </div>
                  <button
                    className="secondary"
                    disabled={ordered(path.points).length <= 2}
                    onClick={() => write(`path.points.${point.id}`, undefined)}
                  >
                    점 삭제
                  </button>
                </details>
              ))}
              <button
                className="secondary"
                onClick={() => {
                  const id = crypto.randomUUID();
                  write(`path.points.${id}`, {
                    id,
                    order: ordered(path.points).length,
                    x: object.width / 2,
                    y: object.height / 2,
                  });
                  write("path.pathD", undefined);
                }}
              >
                점 추가
              </button>
              <p className="fine-print">
                두 번 클릭한 뒤 기준점·제어점을 드래그하세요. 초점이 있는 점은
                방향키로 1px, Shift와 함께 10px 이동합니다. in/out 값은 해당
                기준점에서의 Bezier 제어점 오프셋입니다.
              </p>
              {path.pathD ? (
                <p className="fine-print">
                  가져온 SVG pathD가 보존되어 있습니다. 새 점을 편집하면 point
                  기반 경로로 전환합니다.
                </p>
              ) : null}
            </>
          ) : null}
        </details>
        <details className="design-details">
          <summary>변수 바인딩 · 테마 상속</summary>
          <label className="field-label">
            바인딩할 속성
            <select
              aria-label="변수 바인딩 속성"
              value={bindField}
              onChange={(event) => setBindField(event.target.value)}
            >
              {[
                "color",
                "text",
                "width",
                "height",
                "visible",
                "design.foreground",
                "design.opacity",
                "design.radius",
                "design.typography.size",
                "design.typography.family",
                "design.layout.gap",
                "design.layout.padding",
              ].map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
          </label>
          <label className="field-label">
            변수
            <select
              aria-label="바인딩 변수"
              value={bindVariable}
              onChange={(event) => setBindVariable(event.target.value)}
            >
              <option value="">변수 선택</option>
              {objects
                .filter((item) => item.kind === "variable")
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {(item.data.variable as Variable).name} ·{" "}
                    {(item.data.variable as Variable).type}
                  </option>
                ))}
            </select>
          </label>
          <button
            className="secondary"
            disabled={!bindVariable}
            onClick={() =>
              write(
                `bindings.${bindField.replaceAll(".", "%2E")}`,
                bindVariable,
              )
            }
          >
            바인딩 적용
          </button>
          {Object.entries(design.bindings ?? {}).map(([field, id]) => (
            <div className="override-entry" key={field}>
              <code>
                {field.replaceAll("%2E", ".")} →{" "}
                {objects.find((item) => item.id === id)?.title ?? id}
              </code>
              <button
                aria-label="바인딩 해제"
                onClick={() => write(`bindings.${field}`, undefined)}
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))}
          {Object.entries(
            (
              objects.find(
                (item) => item.kind === "theme" && !isLibraryDefinition(item),
              )?.data.theme as {
                axes?: Record<string, string[]>;
              }
            )?.axes ?? { mode: ["light", "dark"] },
          ).map(([axis, values]) => (
            <label className="field-label" key={axis}>
              {axis} 테마
              <select
                aria-label={`오브젝트 테마 ${axis}`}
                value={design.theme?.[axis] ?? ""}
                onChange={(event) =>
                  write(`theme.${axis}`, event.target.value || undefined)
                }
              >
                <option value="">부모에서 상속</option>
                {values.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
          ))}
        </details>
      </fieldset>
    </section>
  );
}
