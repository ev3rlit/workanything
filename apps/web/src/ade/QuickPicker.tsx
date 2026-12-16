import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
} from "react";
import {
  Activity,
  ArrowDownLeft,
  ChartSpline,
  Circle,
  CircleDot,
  Code2,
  FileText,
  Globe,
  Hash,
  Puzzle,
  Search,
  SlidersHorizontal,
  SquareFunction,
  Table2,
  type LucideIcon,
} from "lucide-react";
import { palette } from "./Palette";
import { normalizeName, searchEntries } from "./search";
import {
  fromClipboard,
  recognize,
  type ValueInput,
  type ValueKind,
} from "./quickInput";
import { errorText, type Tool } from "./model";
import "./quickPicker.css";

export type Pick =
  { tool: Tool } | { object: string } | { value: ValueInput } | { file: File };
type Option = { label: string; keywords: string; Icon: LucideIcon; pick: Pick };
const recipes: Record<ValueKind, [string, LucideIcon]> = {
  number: ["숫자", Hash],
  range: ["슬라이더", SlidersHorizontal],
  formula: ["함수", SquareFunction],
  plot: ["그래프", ChartSpline],
  color: ["색상", CircleDot],
  circle: ["원", Circle],
  url: ["웹 브라우저", Globe],
  table: ["표", Table2],
  code: ["TypeScript", Code2],
  text: ["텍스트", FileText],
};
function literal(value: ValueInput): Option {
  const [label, Icon] = recipes[value.kind];
  return { label, Icon, keywords: "", pick: { value } };
}
const defaults: Option[] = [
  {
    label: "슬라이더",
    keywords: "범위 range slider",
    Icon: SlidersHorizontal,
    pick: { value: { kind: "range", source: "0..100" } },
  },
  literal({ kind: "formula", source: "sin(x)" }),
  {
    label: "메트릭",
    keywords: "그래프 측정",
    Icon: Activity,
    pick: { tool: "metric" },
  },
  literal({ kind: "circle", source: "" }),
  { label: "텍스트", keywords: "", Icon: FileText, pick: { object: "text" } },
  { label: "표", keywords: "", Icon: Table2, pick: { object: "table" } },
];
const shortcuts: Option[] = [
  defaults[0],
  defaults[3],
  literal({ kind: "number", source: "0" }),
  literal({ kind: "plot", source: "sin(x)" }),
  literal({ kind: "color", source: "#4575ea" }),
  ...palette.map(({ tool, label, keywords, Icon }) => ({
    label,
    keywords,
    Icon,
    pick: { tool },
  })),
];
export function pasteInput(e: ClipboardEvent): Pick | undefined {
  const file = Array.from(e.clipboardData.files).find((f) =>
    f.type.startsWith("image/"),
  );
  if (file) return { file };
  const value = fromClipboard(e.clipboardData.getData("text/plain"));
  if (value) return { value };
}
export type Location = {
  screen: { x: number; y: number };
  world: { x: number; y: number };
  initial?: Pick;
};
type Props = {
  place: Location;
  kinds: readonly { kind: string; title: string; icon: LucideIcon }[];
  plugins: readonly { kind: string; title: string }[];
  close: (returnFocus: boolean) => void;
  apply: (pick: Pick, signal: AbortSignal) => Promise<void>;
};
export function QuickPicker({ place, kinds, plugins, close, apply }: Props) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [index, select] = useState(0);
  const [error, fail] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const literalValue = recognize(query);
  const candidates: Option[] = literalValue
    ? [literal(literalValue)]
    : query.trim()
      ? searchEntries<Option>(
          [
            ...shortcuts,
            ...kinds
              .filter((k) => k.kind !== "ade")
              .map((k) => ({
                label: k.title,
                keywords: k.kind,
                Icon: k.icon,
                pick: { object: k.kind },
              })),
            ...plugins.map((k) => ({
              label: k.title,
              keywords: k.kind,
              Icon: Puzzle,
              pick: { object: k.kind },
            })),
          ],
          query,
        )
      : defaults;
  // A one-character label such as 원 should not suggest every tool
  // whose help text happens to contain 원본.
  const word = normalizeName(query);
  const matches =
    word.length === 1 && candidates.some((o) => normalizeName(o.label) === word)
      ? candidates.filter((o) => normalizeName(o.label).includes(word))
      : candidates;
  const current = Math.min(index, Math.max(0, matches.length - 1));
  function cancel(focus: boolean) {
    pending.current?.abort();
    close(focus);
  }
  async function choose(pick?: Pick) {
    if (!pick || pending.current) return;
    const run = new AbortController();
    pending.current = run;
    setBusy(true);
    try {
      await apply(pick, run.signal);
      if (!run.signal.aborted) close(false);
    } catch (e) {
      if (!run.signal.aborted) {
        setBusy(false);
        pending.current = null;
        fail(errorText(e));
        input.current?.focus({ preventScroll: true });
      }
    }
  }
  useLayoutEffect(() => {
    const panel = ref.current!;
    panel.showPopover();
    const move = () => {
      const { width, height } = panel.getBoundingClientRect();
      const { x, y } = place.screen;
      panel.style.left =
        Math.max(10, Math.min(innerWidth - width - 10, x - 20)) + "px";
      panel.style.top =
        Math.max(10, Math.min(innerHeight - height - 10, y - 20)) + "px";
    };
    const observer = new ResizeObserver(move);
    observer.observe(panel);
    window.addEventListener("resize", move);
    move();
    input.current?.focus({ preventScroll: true });
    if (place.initial) void choose(place.initial);
    return () => {
      pending.current?.abort();
      pending.current = null;
      observer.disconnect();
      window.removeEventListener("resize", move);
    };
  }, [place]);
  useLayoutEffect(() => {
    ref.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [current, query]);
  return (
    <div
      className="ade-quick-picker"
      ref={ref}
      popover="auto"
      role="dialog"
      aria-label="빠른 생성"
      onBeforeToggle={(e) => {
        if (e.newState === "closed") pending.current?.abort();
      }}
      onToggle={(e) => {
        if (!e.currentTarget.matches(":popover-open")) cancel(false);
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === "Escape" || e.key === "Tab") {
          e.preventDefault();
          cancel(true);
          return;
        }
        if (busy) return;
        if (e.key === "Enter") {
          e.preventDefault();
          void choose(matches[current]?.pick);
        }
        if ((e.key === "ArrowUp" || e.key === "ArrowDown") && matches.length) {
          e.preventDefault();
          select(
            (current + (e.key === "ArrowUp" ? -1 : 1) + matches.length) %
              matches.length,
          );
        }
      }}
    >
      <label>
        <Search size={16} aria-hidden="true" />
        <input
          aria-label="오브젝트 만들기"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={!!matches.length}
          aria-controls={id}
          aria-activedescendant={
            matches.length ? id + "-" + current : undefined
          }
          ref={input}
          value={query}
          readOnly={busy}
          placeholder="검색 또는 값 입력"
          autoComplete="off"
          maxLength={2048}
          onChange={(e) => {
            select(0);
            fail("");
            setQuery(e.target.value);
          }}
          onPaste={(e) => {
            e.stopPropagation();
            const pick = pasteInput(e);
            if (!pick || busy) return;
            if (
              "file" in pick ||
              ("value" in pick && ["table", "code"].includes(pick.value.kind))
            ) {
              e.preventDefault();
              void choose(pick);
            }
          }}
        />
        {busy && <progress aria-label="만드는 중" />}
      </label>
      {error ? <p role="alert">{error}</p> : null}
      <div id={id} role="listbox" aria-label="오브젝트">
        {matches.map(({ label, Icon, pick }, i) => (
          <button
            role="option"
            id={id + "-" + i}
            key={label + i}
            type="button"
            aria-selected={i === current}
            tabIndex={-1}
            onPointerMove={(e) => {
              if (e.pointerType === "mouse" && current !== i) select(i);
            }}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void choose(pick)}
          >
            {"value" in pick && pick.value.kind === "color" ? (
              <i style={{ background: pick.value.source }} />
            ) : (
              <Icon size={17} aria-hidden="true" />
            )}
            <span>{label}</span>
            {i === current ? (
              <ArrowDownLeft aria-hidden="true" size={14} />
            ) : null}
          </button>
        ))}
      </div>
      {!matches.length && !error ? (
        <p role="status">일치하는 오브젝트가 없습니다.</p>
      ) : null}
    </div>
  );
}
