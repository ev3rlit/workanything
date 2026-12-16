import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  DraftingCompass,
  CircuitBoard,
  ChartScatter,
  ArrowLeft,
  Clapperboard,
  Server,
  Images,
  Split,
  Gauge,
  ListChecks,
  Sigma,
  Package,
  Box,
  AppWindow,
  BookOpenText,
  Network,
  WandSparkles,
  ClipboardCheck,
  Activity,
  Bot,
  Blocks,
  ChevronRight,
  Gamepad2,
  Sunset,
  GitBranch,
  Orbit,
  SlidersHorizontal,
  SquareFunction,
  Settings2,
  Workflow,
} from "lucide-react";
import { tools, type Tool } from "./model";
import { normalizeName, searchEntries } from "./search";

const icons = {
  architecture: DraftingCompass,
  scenario: CircuitBoard,
  laboratory: ChartScatter,
  timeline: Clapperboard,
  devices: Server,
  art: Images,
  planning: ListChecks,
  math: Sigma,
  marketplace: Package,
  model: Box,
  application: AppWindow,
  intelligence: Network,
  document: BookOpenText,
  parameter: SlidersHorizontal,
  formula: SquareFunction,
  metric: Activity,
  decision: Split,
  profiler: Gauge,
  agent: Bot,
  workflow: Workflow,
  generator: WandSparkles,
  verification: ClipboardCheck,
  history: GitBranch,
  simulation: Orbit,
  game: Gamepad2,
  solstice: Sunset,
  gameEditor: Settings2,
};
const keywords: Partial<Record<Tool, string>> = {
  architecture:
    "건축 설계 치수 평면 공간 모델 도면 3D 방 면적 체적 인테리어 CAD plan floor architecture",
  scenario:
    "회로 전자공학 RC 시정수 파형 저항 커패시터 SPICE 낙하 중력 물리 경제 이자 확률 분포 simulation circuit electronics",
  laboratory:
    "통계 표 열 기록 재현 실험 변환 데이터과학 data science statistics CSV 분석 보고서",
  timeline:
    "음악 오디오 영상 타임라인 파형 장면 쇼트 편곡 스토리보드 audio sound video timeline storyboard music wav",
  devices:
    "컴퓨팅 기기 렌더 큐 분산 작업 원격 렌더링 Blender ComfyUI simulation render nodes cluster",
  art: "그림 이미지 생성 편집 벡터 레이어 마스크 픽셀 색상 팔레트 참조 보드 드로잉 시트 art paint png",
  planning:
    "PRD 요구사항 여정 마인드맵 칸반 간트 일정 비용 의사결정 아키텍처 기획",
  math: "함수 그래프 3D 노트북 수학 미분 적분 기하 행렬 매개변수 확률 실험 수식 LaTeX notebook matrix calculus",
  marketplace: "설치 게시 팩 배포 스킬 확장하기 플러그인 marketplace pack",
  model: "애니메이션 리그 재질 glTF GLB OBJ USD FBX model 3D mesh",
  application: "대시보드 교육 자료 내보내기 앱 export dashboard html",
  document: "API 요청 논문 플레이 문서 그래프 living documentation",
  intelligence:
    "지식 그래프 근거 설계 이유 영향 가정 원본 갱신 이력 intelligence",
  parameter: "슬라이더 변수 조절 입력 parameter slider",
  formula: "수식 공식 fx",
  decision:
    "조건 임계값 비교 분기 이벤트 상태 전이 규칙 threshold condition switch",
  profiler: "성능 프레임 메모리 CPU GPU 병목 p95 profiler",
  metric: "차트 그래프 모니터 측정값 plot chart monitor",
  generator: "생성 팔레트 경험치 곡선 데이터 변환 sprite",
  verification: "테스트 검사 검토 test check",
  workflow: "자동화 파이프라인",
  agent: "AI",
  history: "변경 이력 실험",
  game: "렌더링 플레이어 Three.js TypeScript Babylon.js Excalibur",
  gameEditor: "씬 인스펙터",
  solstice: "Metal C++ macOS native 3D 항구 바다 섬 천문대 스카이박스 렌더링",
};
export const palette = (Object.keys(icons) as (keyof typeof icons)[]).map(
  (tool) => ({
    tool,
    Icon: icons[tool],
    label: tools[tool],
    keywords: ["ADE", tools[tool], tool, keywords[tool]].join(" "),
  }),
);
type Entry = keyof typeof icons;
const first: Entry[] = ["parameter", "formula", "metric", "decision"];
const groups = [
  {
    title: "에이전트 · 검토",
    Icon: Bot,
    tools: ["agent", "workflow", "history", "verification", "intelligence"],
  },
  {
    title: "그래픽 · 미디어",
    Icon: Images,
    tools: ["art", "model", "timeline", "game", "gameEditor", "solstice"],
  },
  {
    title: "기획 · 연구",
    Icon: Sigma,
    tools: [
      "planning",
      "math",
      "laboratory",
      "scenario",
      "architecture",
      "simulation",
      "document",
    ],
  },
  {
    title: "실행 · 확장",
    Icon: Package,
    tools: ["devices", "profiler", "generator", "application", "marketplace"],
  },
] satisfies { title: string; Icon: typeof Bot; tools: Entry[] }[];

export function moveMenuFocus(event: KeyboardEvent<HTMLElement>) {
  if (
    event.nativeEvent.isComposing ||
    event.defaultPrevented ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    !["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)
  )
    return;
  const element = event.target as HTMLElement;
  const menu = element.closest(".editor-menu-panel");
  if (!menu || element.matches("input,textarea,select")) return;
  const rows = [
    ...menu.querySelectorAll<HTMLElement>(
      "[data-menu-autofocus],button:enabled,summary",
    ),
  ].filter((el) => el.getClientRects().length);
  const index = rows.indexOf(element);
  if (index < 0) return;
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? rows.length - 1
        : (index + (event.key === "ArrowUp" ? -1 : 1) + rows.length) %
          rows.length;
  event.preventDefault();
  rows[next]?.focus();
}
export function Palette({
  disabled,
  query,
  add,
}: {
  disabled: boolean;
  query: string;
  add: (tool: Tool) => void;
}) {
  const search = normalizeName(query);
  if (search && search !== "ade") {
    const items = searchEntries(palette, search);
    return (
      <>
        {items.map(({ tool, Icon, label }) => (
          <button
            key={tool}
            type="button"
            disabled={disabled}
            onClick={() => add(tool)}
          >
            <Icon size={16} />
            {label}
          </button>
        ))}
      </>
    );
  }
  return (
    <Folders key={search} expanded={!!search} disabled={disabled} add={add} />
  );
}
function Folders({
  expanded,
  disabled,
  add,
}: {
  expanded: boolean;
  disabled: boolean;
  add: (tool: Tool) => void;
}) {
  const [category, choose] = useState<number>();
  const current = category === undefined ? undefined : groups[category];
  const root = useRef<HTMLDetailsElement>(null);
  const returnTo = useRef<string | undefined>(undefined);
  function open(i?: number) {
    returnTo.current =
      i === undefined
        ? 'button[data-group="' + category + '"]'
        : "button[data-entry]:enabled";
    choose(i);
  }
  useLayoutEffect(() => {
    const selector = returnTo.current;
    if (selector) {
      const parent = root.current;
      (
        parent?.querySelector<HTMLElement>(selector) ??
        parent?.querySelector<HTMLElement>(".ade-fold-back")
      )?.focus();
      returnTo.current = undefined;
    }
  }, [category]);
  return (
    <details
      className="ade-palette"
      data-reset-folder=""
      ref={root}
      open={expanded}
      onToggle={(e) => {
        if (!e.currentTarget.open) choose(undefined);
      }}
      onKeyDown={(e) => {
        if (current && (e.key === "ArrowLeft" || e.key === "Escape")) {
          e.preventDefault();
          e.stopPropagation();
          open();
        } else if (e.key === "ArrowLeft" && !current && root.current?.open) {
          e.preventDefault();
          root.current.open = false;
          root.current.querySelector("summary")?.focus();
        } else if (
          e.key === "ArrowRight" &&
          (e.target as HTMLElement).tagName === "SUMMARY" &&
          root.current
        ) {
          e.preventDefault();
          root.current.open = true;
          root.current.querySelector<HTMLElement>("button:enabled")?.focus();
        }
      }}
    >
      <summary>
        <Blocks size={17} />
        ADE
        <ChevronRight size={15} />
      </summary>
      <div key={category ?? "start"} className="ade-tool-directory">
        {current ? (
          <button
            type="button"
            className="ade-fold-back"
            aria-label="ADE로 돌아가기"
            onClick={() => open()}
          >
            <ArrowLeft size={15} />
            {current.title}
          </button>
        ) : null}
        {(current?.tools ?? first).map((tool) => {
          const Icon = icons[tool];
          return (
            <button
              key={tool}
              type="button"
              disabled={disabled}
              data-entry={tool}
              onClick={() => add(tool)}
            >
              <Icon size={16} />
              {tools[tool]}
            </button>
          );
        })}
        {!current
          ? groups.map(({ title, Icon }, i) => (
              <button
                key={title}
                type="button"
                data-group={i}
                onClick={() => open(i)}
                onKeyDown={(e) => {
                  if (e.key === "ArrowRight") {
                    e.preventDefault();
                    open(i);
                  }
                }}
              >
                <Icon size={16} />
                {title}
                <ChevronRight size={14} />
              </button>
            ))
          : null}
      </div>
    </details>
  );
}
