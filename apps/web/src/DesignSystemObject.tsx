import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import {
  ArrowRight,
  Check,
  Copy,
  Download,
  FileText,
  Heart,
  Home,
  Menu,
  Palette,
  Pencil,
  Search,
  Tag,
  Trash2,
  User,
  X,
} from "lucide-react";
import type { CanvasObject, DocumentSession, SessionStatus } from "./document";
import { authScope } from "./api";
import { CollaborativeText } from "./content";
import DesignFoundationPanel, { TokenField } from "./DesignFoundationPanel";
import {
  parseDesignFoundation,
  updateDesignMode,
  updateDesignToken,
  exportDesignFoundationTailwind,
  type DesignFoundationDefinition,
} from "./designFoundation";
import { saveFoundationSource } from "./designFoundationActions";
import {
  designTokenValue,
  designFontCss,
  designShadowCss,
} from "./designSystem";
import { downloadFile } from "./importExport";
import "./design-system.css";

const iconComponents = {
  home: Home,
  search: Search,
  user: User,
  pencil: Pencil,
  tag: Tag,
  check: Check,
  "arrow-right": ArrowRight,
  heart: Heart,
  menu: Menu,
  trash: Trash2,
};
const labels: Record<string, string> = {
  color: "색상",
  fontFamily: "글꼴",
  fontSize: "글자 크기",
  fontWeight: "굵기",
  lineHeight: "줄 높이",
  space: "간격",
  radius: "모서리",
  borderWidth: "테두리",
  shadow: "그림자",
  number: "숫자",
};
const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
const download = (name: string, content: string, mime: string) =>
  downloadFile(content, name, mime);
function parse(text: string) {
  try {
    return { value: parseDesignFoundation(text) };
  } catch (error) {
    return { error: message(error) };
  }
}

function Specimens({ definition }: { definition: DesignFoundationDefinition }) {
  const { tokens } = definition;
  const get = (ref?: string) => designTokenValue(definition, ref);
  const primary = String(
    get(definition.screen.colors?.primary) ?? tokens.color.primary ?? "#236346",
  );
  const foreground = String(
    get(definition.screen.colors?.foreground) ??
      tokens.color.foreground ??
      "#172033",
  );
  const background = String(
    get(definition.screen.colors?.background) ??
      tokens.color.background ??
      "#ffffff",
  );
  const buttonStyle: CSSProperties = {
    backgroundColor: primary,
    color: String(
      get(definition.screen.colors?.primaryForeground) ?? "#ffffff",
    ),
    borderRadius: Number(get(definition.screen.radius) ?? 6),
  };
  const supportedStyle: Record<string, string> = {
    backgroundColor: "backgroundColor",
    color: "color",
    borderColor: "borderColor",
    borderWidth: "borderWidth",
    borderRadius: "borderRadius",
    fontSize: "fontSize",
    fontWeight: "fontWeight",
    padding: "padding",
  };
  for (const [property, ref] of Object.entries(
    definition.components.Button?.style ?? {},
  )) {
    const value = get(ref);
    if (supportedStyle[property])
      Object.assign(buttonStyle, { [property]: value });
    if (property === "fontFamily")
      buttonStyle.fontFamily = designFontCss[String(value)];
    if (property === "shadow")
      buttonStyle.boxShadow = designShadowCss[String(value)];
  }
  return (
    <div
      className="design-system-specimens"
      style={
        {
          "--spec-primary": primary,
          "--spec-fg": foreground,
          "--spec-bg": background,
        } as CSSProperties
      }
    >
      <div className="design-system-colors" aria-label="색상 견본">
        {Object.entries(tokens.color).map(([name, value]) => (
          <div key={name} className="design-system-color">
            <div
              className="design-system-color-fill"
              style={{ backgroundColor: value }}
              aria-label={`${name} 색상 ${value}`}
            />
            <div>
              <span>{name}</span>
              <code>{value}</code>
            </div>
          </div>
        ))}
        {!Object.keys(tokens.color).length ? (
          <p>색상 토큰이 없습니다.</p>
        ) : null}
      </div>
      <div className="design-system-type" aria-label="글꼴 견본">
        {Object.entries(tokens.fontFamily).map(([name, value]) => (
          <div
            className="design-system-font"
            key={name}
            style={{ fontFamily: designFontCss[value] }}
          >
            <div>
              <span>{name}</span>
              <span>{value}</span>
            </div>
            <strong>가 Aa</strong>
            <p>디자인의 기준을 만듭니다.</p>
          </div>
        ))}
        <div className="design-system-size-samples">
          {Object.entries(tokens.fontSize).map(([name, value]) => (
            <div key={name}>
              <span>
                {name} · {value}px
              </span>
              <p style={{ fontSize: value }}>가나다 Aa</p>
            </div>
          ))}
        </div>
        <div className="design-system-type-details">
          {Object.entries(tokens.fontWeight).map(([name, value]) => (
            <p key={`weight-${name}`} style={{ fontWeight: value }}>
              {name} · {value} · 가 Aa
            </p>
          ))}
          {Object.entries(tokens.lineHeight).map(([name, value]) => (
            <p key={`line-${name}`} style={{ lineHeight: value }}>
              {name} · 줄 높이 {value}
              <br />
              문장 사이의 여백을 봅니다.
            </p>
          ))}
        </div>
      </div>
      <div className="design-system-controls" aria-label="스타일 견본">
        <div className="design-system-control-sample">
          <span>버튼</span>
          <div>
            <span className="design-system-button-sample" style={buttonStyle}>
              Primary <ArrowRight size={16} />
            </span>
            <span
              className="design-system-button-sample"
              style={{
                ...buttonStyle,
                backgroundColor: "transparent",
                color: foreground,
                border: `1px solid ${primary}`,
              }}
            >
              Outlined
            </span>
          </div>
        </div>
        <div
          className="design-system-input-sample"
          style={{ borderColor: tokens.color.border ?? primary }}
        >
          <Search size={18} />
          <span>Search</span>
        </div>
        <div className="design-system-icons" aria-label="아이콘 견본">
          {(definition.icons ?? ["home", "search", "user"]).map(
            (name, index) => {
              const Icon = iconComponents[name as keyof typeof iconComponents];
              return Icon ? (
                <span
                  key={`${name}-${index}`}
                  title={name}
                  style={{ color: primary }}
                >
                  <Icon size={24} aria-label={name} />
                </span>
              ) : null;
            },
          )}
        </div>
        <div className="design-system-space" aria-label="간격 견본">
          {Object.entries(tokens.space).map(([name, value]) => (
            <div key={name}>
              <span>
                {name} · {value}px
              </span>
              <div style={{ gap: value }}>
                <i />
                <i />
              </div>
            </div>
          ))}
        </div>
        <div className="design-system-shapes" aria-label="모서리와 그림자 견본">
          {Object.entries(tokens.radius).map(([name, value]) => (
            <div key={name}>
              <div
                style={{
                  borderRadius: value,
                  border: `1px solid ${primary}`,
                  boxShadow:
                    designShadowCss[Object.values(tokens.shadow)[0] ?? "none"],
                }}
              />
              <span>
                {name} · {value}px
              </span>
            </div>
          ))}
        </div>
        <div className="design-system-shapes" aria-label="테두리와 그림자 토큰">
          {Object.entries(tokens.borderWidth).map(([name, value]) => (
            <div key={`border-${name}`}>
              <div style={{ border: `${value}px solid ${primary}` }} />
              <span>
                {name} · {value}px
              </span>
            </div>
          ))}
          {Object.entries(tokens.shadow).map(([name, value]) => (
            <div key={`shadow-${name}`}>
              <div style={{ boxShadow: designShadowCss[value] }} />
              <span>
                {name} · {value}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function DesignSystemObject({
  object,
}: {
  object: CanvasObject;
}) {
  const parsed = useMemo(() => parse(object.text), [object.text]);
  return (
    <section
      className="design-system-preview"
      data-mode={parsed.value?.definition.mode ?? "light"}
      aria-label="디자인 시스템 미리보기"
    >
      <header>
        <Palette size={18} />
        <h3>{parsed.value?.definition.name ?? object.title}</h3>
        <span>DESIGN.md</span>
      </header>
      {parsed.value ? (
        <Specimens definition={parsed.value.definition} />
      ) : (
        <div className="design-system-invalid" role="status">
          <strong>디자인 정의를 확인하세요</strong>
          <p>{parsed.error}</p>
          <p>선택 도구의 DESIGN.md에서 원문을 수정할 수 있습니다.</p>
        </div>
      )}
    </section>
  );
}

type Tab = "theme" | "source" | "apply";
export function DesignSystemTools({
  session,
  object,
  state,
  surface,
  viewKey,
  readOnly = false,
}: {
  session: DocumentSession;
  object: CanvasObject;
  state: SessionStatus;
  surface: RefObject<HTMLDivElement | null>;
  viewKey: string;
  readOnly?: boolean;
}) {
  const [tab, setTab] = useState<Tab>();
  const [position, setPosition] = useState({ top: 120, left: 320 });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const opener = useRef<HTMLButtonElement | null>(null),
    panel = useRef<HTMLElement>(null),
    upload = useRef<HTMLInputElement>(null);
  const parsed = useMemo(() => parse(object.text), [object.text]),
    definition = parsed.value?.definition;
  const editable = session.editable && !readOnly && !object.data.locked;
  useLayoutEffect(() => {
    const place = () => {
      const anchor = [
        ...(surface.current?.querySelectorAll<HTMLElement>(
          "[data-object-id]",
        ) ?? []),
      ].find((node) => node.dataset.objectId === object.id);
      const rect = anchor?.getBoundingClientRect(),
        bounds = surface.current?.getBoundingClientRect();
      if (rect && bounds)
        setPosition({
          top: Math.max(
            bounds.top + 8,
            Math.min(rect.top - 48, bounds.bottom - 48),
          ),
          left: Math.max(
            bounds.left + 8,
            Math.min(rect.left, bounds.right - 340),
          ),
        });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [
    object.id,
    object.x,
    object.y,
    object.width,
    object.height,
    surface,
    viewKey,
  ]);
  useEffect(() => {
    if (!tab) return;
    panel.current?.querySelector<HTMLElement>("[aria-selected=true]")?.focus();
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing) {
        event.stopPropagation();
        setTab(undefined);
        opener.current?.focus();
      }
    };
    const node = panel.current;
    node?.addEventListener("keydown", escape);
    return () => node?.removeEventListener("keydown", escape);
  }, [!!tab]);
  const open = (next: Tab, button: HTMLButtonElement) => {
    opener.current = button;
    setTab(next);
    setError("");
  };
  const save = async (next: string, before = object.text) => {
    if (!editable)
      throw Error(
        "현재 편집 권한 또는 오브젝트 잠금을 확인하세요. 입력은 유지합니다.",
      );
    if (busy) throw Error("이전 변경을 저장 중입니다. 입력을 다시 확인하세요.");
    setBusy(true);
    setError("");
    try {
      await saveFoundationSource(session, object.id, before, next);
    } catch (error) {
      setError(message(error));
      throw error;
    } finally {
      setBusy(false);
    }
  };
  return createPortal(
    <>
      <div
        className="design-system-toolbar"
        role="toolbar"
        aria-label="디자인 시스템 선택 도구"
        style={position}
      >
        <button onClick={(event) => open("theme", event.currentTarget)}>
          <Palette size={15} /> 테마 편집
        </button>
        <button onClick={(event) => open("source", event.currentTarget)}>
          <FileText size={15} /> DESIGN.md
        </button>
        <button
          disabled={!editable}
          onClick={(event) => open("apply", event.currentTarget)}
        >
          목업에 적용
        </button>
      </div>
      {tab ? (
        <aside
          ref={panel}
          className="design-system-editor"
          role="dialog"
          aria-modal="false"
          aria-label="디자인 시스템 편집"
          aria-busy={busy}
        >
          <header>
            <div>
              <Palette size={17} />
              <h2>{definition?.name ?? "디자인 시스템"}</h2>
            </div>
            <button
              aria-label="디자인 시스템 편집 닫기"
              onClick={() => {
                setTab(undefined);
                opener.current?.focus();
              }}
            >
              <X size={18} />
            </button>
          </header>
          <div role="tablist" aria-label="디자인 시스템 편집 방식">
            {(
              [
                ["theme", "테마"],
                ["source", "DESIGN.md"],
                ["apply", "목업에 적용"],
              ] as const
            ).map(([id, label]) => (
              <button
                id={`design-system-tab-${object.id}-${id}`}
                key={id}
                role="tab"
                aria-controls={`design-system-page-${object.id}`}
                aria-selected={tab === id}
                tabIndex={tab === id ? 0 : -1}
                onClick={() => setTab(id)}
                onKeyDown={(event) => {
                  const tabs: Tab[] = ["theme", "source", "apply"];
                  const current = tabs.indexOf(tab);
                  const next =
                    event.key === "ArrowRight"
                      ? tabs[(current + 1) % 3]
                      : event.key === "ArrowLeft"
                        ? tabs[(current + 2) % 3]
                        : event.key === "Home"
                          ? "theme"
                          : event.key === "End"
                            ? "apply"
                            : undefined;
                  if (next) {
                    event.preventDefault();
                    setTab(next);
                    panel.current
                      ?.querySelector<HTMLElement>(
                        `[id="design-system-tab-${object.id}-${next}"]`,
                      )
                      ?.focus();
                  }
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <div
            className="design-system-editor-body"
            id={`design-system-page-${object.id}`}
            role="tabpanel"
            aria-labelledby={`design-system-tab-${object.id}-${tab}`}
          >
            {error ? (
              <p className="field-error" role="alert">
                {error}
              </p>
            ) : null}
            {tab === "theme" ? (
              <>
                <p className="fine-print">
                  값을 확정하면 DESIGN.md와 견본이 함께 바뀝니다. 연결된 목업은
                  적용할 때 변경됩니다.
                </p>
                {parsed.error ? (
                  <p className="field-error" role="alert">
                    {parsed.error}
                  </p>
                ) : null}
                {definition ? (
                  <>
                    <label className="field-label">
                      견본 바탕
                      <select
                        aria-label="디자인 견본 바탕"
                        value={definition.mode ?? "light"}
                        disabled={!editable || busy}
                        onChange={(event) =>
                          void save(
                            updateDesignMode(
                              object.text,
                              event.target.value as "light" | "dark",
                            ),
                          ).catch(() => {})
                        }
                      >
                        <option value="light">밝게</option>
                        <option value="dark">어둡게</option>
                      </select>
                    </label>
                    {Object.entries(definition.tokens).map(
                      ([group, values]) => (
                        <fieldset key={group} disabled={!editable || busy}>
                          <legend>{labels[group] ?? group}</legend>
                          {Object.entries(values ?? {}).map(([name, value]) => (
                            <TokenField
                              key={`${group}.${name}`}
                              cacheKey={`${authScope(session.auth)}.${session.canvasId}.${object.id}.${group}.${name}`}
                              token={`${group}.${name}`}
                              value={value as string | number}
                              disabled={!editable || busy}
                              onSave={async (value, before) => {
                                const current = session
                                  .snapshot()
                                  .objects.find(
                                    (source) =>
                                      source.id === object.id &&
                                      source.kind === "design-system",
                                  );
                                if (!current)
                                  throw Error(
                                    "원문이 삭제되거나 종류가 바뀌었습니다. 입력은 유지합니다.",
                                  );
                                const fresh = parseDesignFoundation(
                                  current.text,
                                );
                                if (
                                  designTokenValue(
                                    fresh.definition,
                                    `${group}.${name}`,
                                  ) !== before
                                )
                                  throw Error(
                                    "다른 곳에서 같은 토큰이 바뀌었습니다. 최신 값과 입력을 비교하세요.",
                                  );
                                await save(
                                  updateDesignToken(
                                    current.text,
                                    `${group}.${name}`,
                                    value,
                                  ),
                                  current.text,
                                );
                              }}
                            />
                          ))}
                        </fieldset>
                      ),
                    )}
                  </>
                ) : null}
              </>
            ) : tab === "source" ? (
              <>
                <p className="fine-print">
                  앞부분의 YAML은 토큰, 아래 Markdown은 디자인 의도를
                  정의합니다. 원문 변경은 자동 저장되고 유효한 토큰은 견본에
                  반영됩니다.
                </p>
                {parsed.error ? (
                  <p className="field-error" role="status">
                    {parsed.error}
                  </p>
                ) : null}
                <CollaborativeText
                  session={session}
                  objectId={object.id}
                  code
                  language="markdown"
                  readOnly={!editable}
                  label="디자인 시스템 DESIGN.md 원문"
                />
                <div className="foundation-actions">
                  <button
                    onClick={() =>
                      void navigator.clipboard
                        .writeText(object.text)
                        .catch((error) => setError(message(error)))
                    }
                  >
                    <Copy size={14} /> 원문 복사
                  </button>
                  <button
                    onClick={() =>
                      download(
                        "DESIGN.md",
                        object.text,
                        "text/markdown;charset=utf-8",
                      )
                    }
                  >
                    <Download size={14} /> 원문 저장
                  </button>
                  <button
                    disabled={!editable || busy}
                    onClick={() => upload.current?.click()}
                  >
                    가져오기
                  </button>
                  <input
                    ref={upload}
                    type="file"
                    hidden
                    accept=".md,text/markdown"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = "";
                      if (!file) return;
                      if (file.size > 65536) {
                        setError("DESIGN.md는 65536바이트 이내여야 합니다.");
                        return;
                      }
                      void file
                        .arrayBuffer()
                        .then((buffer) =>
                          save(
                            new TextDecoder("utf-8", {
                              fatal: true,
                              ignoreBOM: true,
                            }).decode(buffer),
                          ),
                        )
                        .catch((error) => setError(message(error)));
                    }}
                  />
                </div>
              </>
            ) : (
              <DesignFoundationPanel
                session={session}
                state={state}
                selected={[object.id]}
                readOnly={!editable}
                applicationOnly
              />
            )}
          </div>
          <footer>
            <span>{editable ? "이 캔버스에 자동 저장" : "읽기 전용"}</span>
            {definition ? (
              <button
                onClick={() =>
                  download(
                    "design-tokens.css",
                    exportDesignFoundationTailwind(definition),
                    "text/css;charset=utf-8",
                  )
                }
              >
                <Download size={14} /> CSS 내보내기
              </button>
            ) : null}
          </footer>
        </aside>
      ) : null}
    </>,
    document.body,
  );
}
