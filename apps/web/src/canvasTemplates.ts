import type { CanvasObject } from "./document";
import {
  isRoleTemplate,
  roleTemplates,
  type RoleId,
} from "./templates/catalog";
import { initialNavigator } from "./navigatorState";
import {
  CANVAS_INFO_ID,
  CANVAS_INFO_NAMESPACE,
  type CanvasInfo,
} from "./teamModel";
import {
  createUiScreen,
  demoUiScreens,
  readScreen,
  screenData,
  UI_COMPONENTS,
  type UiAction,
  type UiElement,
  type UiInteraction,
  type UiScreen,
} from "./progressiveUi";

export type CanvasTemplateId =
  | RoleId
  | "blank"
  | "shadcn-showcase"
  | "html-threejs"
  | "ade-game"
  | "ade-channels"
  | "ade-web";

export const CANVAS_TEMPLATES: {
  id: CanvasTemplateId;
  title: string;
  description: string;
}[] = [
  {
    id: "blank",
    title: "빈 캔버스",
    description: "아무것도 배치하지 않고 자유롭게 시작합니다.",
  },
  ...roleTemplates,
  {
    id: "ade-channels",
    title: "오브젝트 연결",
    description: "주파수를 바꿔 파형을 조절합니다.",
  },
  {
    id: "ade-web",
    title: "React · 반지름과 넓이",
    description: "슬라이더와 웹 화면, 메트릭을 연결합니다.",
  },
  {
    id: "ade-game",
    title: "달빛 정원 · 게임 개발",
    description:
      "기획서, 밸런스 표, 에이전트와 Three.js 게임을 한 캔버스에서 엽니다.",
  },
  {
    id: "html-threejs",
    title: "Three.js · 작은 블록 월드",
    description:
      "WASD·점프·블록 놓기와 부수기. 호스트 연결 없는 단일 HTML 게임입니다.",
  },
  {
    id: "shadcn-showcase",
    title: "shadcn/ui 쇼케이스",
    description: `json-render의 ${UI_COMPONENTS.length}개 컴포넌트와 입력·버튼·모달·화면 이동 예제를 배치합니다.`,
  },
];

type TemplateContext = {
  project: string;
  personal: boolean;
  category?: CanvasInfo["category"];
};

export async function loadCanvasTemplateObjects(
  id: CanvasTemplateId,
  context?: TemplateContext,
): Promise<CanvasObject[]> {
  const objects = await createObjects(id, context);
  // Store the origin on the existing document record. Camera coordinates
  // are device-local and never written into a template or sent to a peer.
  if (context?.category || isRoleTemplate(id))
    objects.push({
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
          category: context?.category ?? "board",
        },
        ...(isRoleTemplate(id) ? { canvasTemplate: { id, version: 1 } } : {}),
      },
    });
  return objects;
}

/** Load each workspace or the bundled HTML only after an explicit selection. */
async function createObjects(
  id: CanvasTemplateId,
  context?: TemplateContext,
): Promise<CanvasObject[]> {
  if (
    isRoleTemplate(id) ||
    id === "ade-channels" ||
    id === "ade-web" ||
    id === "ade-game"
  ) {
    const viewport =
      typeof window === "undefined"
        ? undefined
        : {
            width:
              window.innerWidth -
              (context
                ? initialNavigator(context.project, context.personal).inset
                : 0),
            height: window.innerHeight,
          };
    if (isRoleTemplate(id)) {
      if (id === "ui-booking" || id === "ui-responsive")
        return (await import("./templates/booking")).designWorkspace(
          id,
          viewport,
        );
      return (await import("./templates/workspaces")).roleWorkspace(
        id,
        viewport,
      );
    }
    if (id === "ade-game")
      return (await import("./ade/template")).gameProject(viewport);
    return id === "ade-channels"
      ? (await import("./ade/channels/contracts")).patchProject(viewport)
      : (await import("./ade/live/webTemplate")).webProject(viewport);
  }
  if (id !== "html-threejs") return createCanvasTemplateObjects(id);
  const root = new URL(
    `${import.meta.env.BASE_URL}html-templates/`,
    location.href,
  );
  const [source, metadata, module] = await Promise.all([
    fetch(new URL("threejs.html", root), { credentials: "omit" }),
    fetch(new URL("threejs.json", root), { credentials: "omit" }),
    import("./htmlPreview"),
  ]);
  if (!source.ok || !metadata.ok)
    throw Error("HTML 템플릿을 불러오지 못했습니다. 다시 선택하세요.");
  const bytes = new Uint8Array(await source.arrayBuffer()),
    manifest = await metadata.json();
  const digest = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
  if (
    manifest.version !== 1 ||
    bytes.length !== manifest.bytes ||
    bytes.length > 1_000_000 ||
    digest !== manifest.sha256
  )
    throw Error("HTML 템플릿 공급 파일이 일치하지 않습니다.");
  const object = module.createHtmlObject(
    new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    "Three.js · 작은 블록 월드",
  );
  object.width = 960;
  object.height = 800;
  return [object];
}

type Draft = { object: CanvasObject; screen: UiScreen };
type Component = (typeof UI_COMPONENTS)[number];
const element = (
  type: Component,
  props: Record<string, unknown> = {},
  children: string[] = [],
): UiElement => ({ type, props, children });

function makeScreen(
  title: string,
  elements: Record<string, UiElement>,
  children: string[],
  options: {
    theme?: UiScreen["theme"];
    dialog?: { title: string; description: string };
  } = {},
): Draft {
  const object = createUiScreen();
  const screen = readScreen(object)!;
  screen.theme = options.theme ?? "light";
  screen.start = false;
  const nodes: Record<string, UiElement> = {
    layout: options.dialog
      ? element("Dialog", options.dialog, children)
      : element("Stack", { direction: "vertical", gap: 12, padding: 0 }, [
          "title",
          ...children,
        ]),
    ...elements,
  };
  if (!options.dialog)
    nodes.title = element("Heading", { text: title, level: 1 });
  screen.ui = { root: "layout", elements: nodes };
  screen.interactions = {};
  return { object: { ...object, title }, screen };
}

function connect(
  draft: Draft,
  id: string,
  elementId: string,
  action: UiAction,
) {
  draft.screen.interactions[id] = { id, elementId, event: "press", action };
}

/** Fresh screen IDs namespace every element in this template creation. */
function namespaceElements(screen: UiScreen): UiScreen {
  const ids = new Map<string, string>(
    Object.keys(screen.ui.elements).map((id) => [
      id,
      `${id}:${screen.screenId}`,
    ]),
  );
  const idOf = (id: string) => ids.get(id) ?? id;
  return {
    ...screen,
    ui: {
      root: idOf(screen.ui.root),
      elements: Object.fromEntries(
        Object.entries(screen.ui.elements).map(([id, node]) => [
          idOf(id),
          { ...node, children: node.children.map(idOf) },
        ]),
      ),
    },
    interactions: Object.fromEntries(
      Object.entries(screen.interactions).map(([id, interaction]) => {
        const nextId = `${id}:${screen.screenId}`;
        const action =
          interaction.action.type === "setMockState"
            ? { ...interaction.action, key: idOf(interaction.action.key) }
            : interaction.action;
        const next: UiInteraction = {
          ...interaction,
          id: nextId,
          elementId: idOf(interaction.elementId),
          action,
        };
        return [nextId, next];
      }),
    ),
  };
}

function placed(
  draft: Draft,
  column: number,
  row: number,
  z: number,
): CanvasObject {
  const screen = namespaceElements(draft.screen);
  return {
    ...draft.object,
    x: 64 + column * 492,
    y: 80 + row * 640,
    width: 420,
    height: 560,
    z,
    color: screen.theme === "dark" ? "#151a24" : "#ffffff",
    data: screenData(screen),
  };
}

/** Creates ordinary document objects; selecting a template never calls a model. */
export function createCanvasTemplateObjects(
  id: CanvasTemplateId,
): CanvasObject[] {
  if (id === "blank") return [];
  if (id !== "shadcn-showcase")
    throw Error("지원하지 않는 캔버스 템플릿입니다.");

  const overview = makeScreen(
    "화면 조립 시작하기",
    {
      intro: element("Text", {
        text: "요소를 편집하고 Play에서 입력·이동·모달을 시연해 보세요.",
        muted: true,
      }),
      catalog: element("Text", {
        text: UI_COMPONENTS.join(" · "),
        muted: true,
      }),
      principles: element("Grid", { columns: 2, gap: 12 }, [
        "layout-card",
        "play-card",
      ]),
      "layout-card": element("Card", {
        title: "화면의 구조",
        description: "Stack과 Grid로 요소를 배치합니다.",
      }),
      "play-card": element("Card", {
        title: "설계와 시연",
        description: "편집·연결·Play 모드를 바꿔 보세요.",
      }),
      separator: element("Separator"),
      destinations: element("Grid", { columns: 2, gap: 8 }, [
        "open-buttons",
        "open-form",
        "open-data",
        "open-state",
        "open-flow",
      ]),
      "open-buttons": element("Button", {
        label: "버튼 비교",
        variant: "outline",
      }),
      "open-form": element("Button", {
        label: "입력 시연",
        variant: "outline",
      }),
      "open-data": element("Button", {
        label: "데이터 보기",
        variant: "outline",
      }),
      "open-state": element("Button", {
        label: "테마와 모달",
        variant: "outline",
      }),
      "open-flow": element("Button", { label: "사용 흐름 시연" }),
    },
    ["intro", "catalog", "principles", "separator", "destinations"],
  );
  overview.screen.start = true;

  const buttons = makeScreen(
    "버튼과 배지",
    {
      intro: element("Text", {
        text: "버튼의 표현과 상태를 비교하고 Play에서 눌러 보세요.",
        muted: true,
      }),
      buttons: element("Grid", { columns: 2, gap: 8 }, [
        "default",
        "secondary",
        "outline",
        "ghost",
        "destructive",
        "disabled",
      ]),
      default: element("Button", { label: "기본 버튼", variant: "default" }),
      secondary: element("Button", {
        label: "보조 버튼",
        variant: "secondary",
      }),
      outline: element("Button", { label: "윤곽 버튼", variant: "outline" }),
      ghost: element("Button", { label: "고스트 버튼", variant: "ghost" }),
      destructive: element("Button", {
        label: "시연 초기화",
        variant: "destructive",
      }),
      disabled: element("Button", { label: "비활성 버튼", disabled: true }),
      separator: element("Separator"),
      "badge-title": element("Heading", {
        text: "상태를 짧게 전달하기",
        level: 3,
      }),
      badges: element("Stack", { direction: "horizontal", gap: 8 }, [
        "badge-default",
        "badge-secondary",
        "badge-outline",
        "badge-error",
      ]),
      "badge-default": element("Badge", {
        text: "새 항목",
        variant: "default",
      }),
      "badge-secondary": element("Badge", {
        text: "진행 중",
        variant: "secondary",
      }),
      "badge-outline": element("Badge", {
        text: "검토 대기",
        variant: "outline",
      }),
      "badge-error": element("Badge", {
        text: "오류 예시",
        variant: "destructive",
      }),
    },
    ["intro", "buttons", "separator", "badge-title", "badges"],
  );

  const form = makeScreen(
    "입력과 가상 상태",
    {
      intro: element("Text", {
        text: "직접 입력한 뒤 예제값을 적용하고 다시 수정해 보세요.",
        muted: true,
      }),
      name: element("Input", {
        name: "showcase-name",
        label: "이름",
        placeholder: "이름을 입력하세요",
      }),
      notes: element("Textarea", {
        name: "showcase-notes",
        label: "메모",
        placeholder: "짧은 메모를 남겨 보세요",
      }),
      role: element("Select", {
        name: "showcase-role",
        label: "역할",
        options: ["기획", "디자인", "개발"],
        value: "디자인",
      }),
      notify: element("Checkbox", {
        name: "showcase-notify",
        label: "알림 받기",
        checked: false,
      }),
      actions: element("Stack", { direction: "horizontal", gap: 8 }, [
        "fill",
        "reset",
      ]),
      fill: element("Button", { label: "예제값 채우기" }),
      reset: element("Button", { label: "시연 초기화", variant: "outline" }),
    },
    ["intro", "name", "notes", "role", "notify", "actions"],
  );

  const data = makeScreen(
    "데이터와 탭",
    {
      intro: element("Text", {
        text: "탭의 선택 상태와 정적인 예시 표를 살펴보세요.",
        muted: true,
      }),
      tabs: element("Tabs", { tabs: ["요약", "일정", "메모"], value: "요약" }),
      table: element("Table", {
        columns: ["할 일", "담당", "상태"],
        rows: [
          ["화면 구조 정리", "기획", "완료"],
          ["입력 상태 확인", "개발", "검토 중"],
          ["문구 다듬기", "디자인", "예정"],
        ],
      }),
      caption: element("Badge", {
        text: "정적 예시 데이터",
        variant: "secondary",
      }),
      form: element("Button", { label: "입력 화면 열기", variant: "outline" }),
    },
    ["intro", "tabs", "table", "caption", "form"],
  );

  const states = makeScreen(
    "상태와 어두운 테마",
    {
      intro: element("Text", {
        text: "준비 중·빈 상태·오류를 다른 테마에서 비교해 보세요.",
        muted: true,
      }),
      loading: element("Stack", { direction: "vertical", gap: 8 }, [
        "skeleton-title",
        "skeleton-line",
        "skeleton-detail",
      ]),
      "skeleton-title": element("Skeleton", { height: 24 }),
      "skeleton-line": element("Skeleton", { height: 14 }),
      "skeleton-detail": element("Skeleton", { height: 14 }),
      empty: element("Card", {
        title: "아직 항목이 없어요",
        description: "첫 내용을 추가할 자리를 마련해 두세요.",
      }),
      error: element("Badge", {
        text: "오류 상태 예시",
        variant: "destructive",
      }),
      dialog: element("Button", { label: "확인 모달 열기" }),
      home: element("Button", {
        label: "밝은 시작 화면으로",
        variant: "outline",
      }),
    },
    ["intro", "loading", "empty", "error", "dialog", "home"],
    { theme: "dark" },
  );

  const dialog = makeScreen(
    "확인 모달",
    {
      body: element("Text", {
        text: "확인하면 상태 화면으로 돌아갑니다. 시연 중인 화면과 입력은 설계 원문을 바꾸지 않습니다.",
      }),
      actions: element("Stack", { direction: "horizontal", gap: 8 }, [
        "confirm",
        "cancel",
      ]),
      confirm: element("Button", { label: "확인" }),
      cancel: element("Button", { label: "취소", variant: "outline" }),
    },
    ["body", "actions"],
    {
      dialog: {
        title: "변경 내용을 확인할까요?",
        description: "화면 이동과 모달 닫기를 시연합니다.",
      },
    },
  );

  const flow = demoUiScreens().map((object): Draft => {
    const screen = readScreen(object)!;
    screen.start = false;
    return { object: { ...object, title: `흐름 · ${object.title}` }, screen };
  });
  connect(overview, "open-buttons", "open-buttons", {
    type: "navigate",
    screenId: buttons.object.id,
  });
  connect(overview, "open-form", "open-form", {
    type: "navigate",
    screenId: form.object.id,
  });
  connect(overview, "open-data", "open-data", {
    type: "navigate",
    screenId: data.object.id,
  });
  connect(overview, "open-state", "open-state", {
    type: "navigate",
    screenId: states.object.id,
  });
  connect(overview, "open-flow", "open-flow", {
    type: "navigate",
    screenId: flow[0].object.id,
  });
  connect(buttons, "default", "default", {
    type: "navigate",
    screenId: form.object.id,
  });
  connect(buttons, "secondary", "secondary", {
    type: "navigate",
    screenId: data.object.id,
  });
  connect(buttons, "outline", "outline", { type: "back" });
  connect(buttons, "ghost", "ghost", {
    type: "navigate",
    screenId: overview.object.id,
  });
  connect(buttons, "destructive", "destructive", { type: "resetFlow" });
  for (const [key, value] of [
    ["showcase-name", "김하늘"],
    ["showcase-notes", "입력한 값도 가상 상태 동작으로 바꿀 수 있습니다."],
    ["showcase-role", "개발"],
    ["showcase-notify", true],
  ] as const)
    connect(form, `fill-${key}`, "fill", { type: "setMockState", key, value });
  connect(form, "reset", "reset", { type: "resetFlow" });
  connect(data, "form", "form", { type: "navigate", screenId: form.object.id });
  connect(states, "dialog", "dialog", {
    type: "openOverlay",
    screenId: dialog.object.id,
  });
  connect(states, "home", "home", {
    type: "navigate",
    screenId: overview.object.id,
  });
  connect(dialog, "confirm", "confirm", {
    type: "navigate",
    screenId: states.object.id,
  });
  connect(dialog, "cancel", "cancel", { type: "closeOverlay" });

  const showcases = [overview, buttons, form, data, states, dialog];
  const objects = showcases.map((draft, index) =>
    placed(draft, index % 3, Math.floor(index / 3), index),
  );
  const flowPositions = [
    { column: 0, row: 2 },
    { column: 1, row: 2 },
    { column: 1, row: 3 },
    { column: 2, row: 2 },
  ];
  flow.forEach((draft, index) => {
    const { column, row } = flowPositions[index];
    objects.push(placed(draft, column, row, showcases.length + index));
  });
  return objects;
}
