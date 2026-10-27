import type { CanvasObject } from "../../src/document";
import {
  UI_DESIGN_FORMAT,
  type DesignElement,
  type DesignAction,
  type UiDesign,
} from "../../src/uiDesign";

/** Model-authored acceptance work, not a template offered by the product. All games/people are fictional. */
export function indieArcade(): CanvasObject[] {
  const ids = {
    home: "indie-home",
    browse: "indie-browse",
    empty: "indie-browse-empty",
    detail: "indie-detail",
    list: "indie-list",
    saved: "indie-list-saved",
    interview: "indie-interview",
    launch: "indie-launch",
    menu: "indie-home-menu",
    modal: "indie-detail-modal",
  };
  const games = [
    {
      id: "tideline",
      title: "파도가 놓고 간 편지",
      genre: "잔잔한 탐험",
      copy: "섬의 우체부가 되어, 바다가 돌려준 편지의 주인을 찾습니다.",
      color: "bg-[#244e48]",
      detail: ids.detail,
    },
    {
      id: "lasttrain",
      title: "막차는 별을 지나",
      genre: "이야기 퍼즐",
      copy: "우주를 달리는 마지막 열차. 승객의 기억으로 다음 역을 엽니다.",
      color: "bg-[#703c45]",
      detail: ids.detail,
    },
    {
      id: "moss",
      title: "이끼 정원의 오후",
      genre: "느긋한 시뮬레이션",
      copy: "비가 오면 쉬어 가세요. 작은 정원에는 정해진 결말이 없습니다.",
      color: "bg-[#52613b]",
      detail: ids.detail,
    },
  ];
  const objects: CanvasObject[] = [];
  const nav = (target: string): DesignAction[] => [
    { type: "navigate", target },
  ];
  function screen(
    id: string,
    title: string,
    build: (
      add: (key: string, element: DesignElement) => string,
      elements: Record<string, DesignElement>,
    ) => string[],
  ) {
    const elements: Record<string, DesignElement> = {};
    const add = (key: string, element: DesignElement) => {
      elements[key] = element;
      return key;
    };
    const link = (key: string, text: string, target: string) =>
      add(key, {
        tag: "button",
        text,
        className: "text-sm py-3 hover:underline underline-offset-4",
        on: { click: nav(target) },
      });
    add("header", {
      tag: "header",
      className:
        "flex items-center justify-between gap-6 border-b border-[#213b33]/30 px-6 md:px-12 py-4",
      children: [
        add("brand", {
          tag: "button",
          text: "indie arcade",
          className: "font-serif text-3xl tracking-tight",
          on: { click: nav(ids.home) },
        }),
        add("nav", {
          tag: "nav",
          className: "hidden md:flex items-center gap-8",
          children: [
            link("nav-explore", "게임 탐색", ids.browse),
            link("nav-stories", "만드는 사람들", ids.interview),
            link("nav-list", "내 플레이 목록", ids.list),
          ],
        }),
        add("menu-button", {
          tag: "button",
          text: "메뉴",
          className: "md:hidden border border-current px-4 py-2",
          on: { click: [{ type: "toggle", key: "menu" }] },
        }),
      ],
    });
    add("menu", {
      tag: "nav",
      className: "p-6 border-b border-current flex flex-col gap-3",
      when: { key: "menu", equals: true },
      children: [
        link("menu-explore", "게임 탐색", ids.browse),
        link("menu-list", "내 플레이 목록", ids.list),
        link("menu-stories", "만드는 사람들", ids.interview),
      ],
    });
    const content = build(add, elements);
    add("footer", {
      tag: "footer",
      className:
        "mt-20 border-t border-[#213b33]/30 px-6 md:px-12 py-12 grid gap-8 md:grid-cols-2",
      children: [
        add("footer-title", {
          tag: "p",
          text: "작은 게임이 만드는\n넓은 세계.",
          className: "font-serif text-3xl whitespace-pre-line leading-snug",
        }),
        add("footer-note", {
          tag: "p",
          text: "인디 아케이드 · 가상의 게임과 개발자로 구성한 UI 시안입니다. 판매·다운로드·구독은 실행되지 않습니다.",
          className: "max-w-md text-sm leading-7 md:justify-self-end",
        }),
      ],
    });
    add("page", {
      tag: "main",
      className: "bg-[#f6efdf] text-[#213b33] min-h-screen font-sans",
      children: ["header", "menu", ...content, "footer"],
    });
    const index = objects.length;
    objects.push({
      id,
      kind: "ui-design",
      title,
      x: (index % 3) * 1580 + 60,
      y: Math.floor(index / 3) * 3200 + 150,
      width: 1440,
      height: 900,
      z: index,
      color: "#f6efdf",
      text: "",
      contentVersion: 1,
      data: {
        uiDesign: {
          format: UI_DESIGN_FORMAT,
          root: "page",
          elements,
          initialState: { menu: false, query: "", saved: [] },
          css: "::selection{background:#edbd57;color:#213b33}button,input{font:inherit}button{cursor:pointer}button:focus-visible,input:focus-visible{outline:3px solid #9b431f;outline-offset:4px}h1,h2,h3{word-break:keep-all;text-wrap:balance}p{text-wrap:pretty}",
        } satisfies UiDesign,
      },
    });
  }
  screen(ids.home, "인디 아케이드 · 홈 전체", (add) => {
    const cards = games.map((game) =>
      add(`game-${game.id}`, {
        tag: "article",
        className: `${game.color} text-[#fff6df] p-8 md:p-10 flex flex-col gap-8 min-h-[420px]`,
        children: [
          add(`genre-${game.id}`, {
            tag: "p",
            text: game.genre,
            className: "text-sm",
          }),
          add(`name-${game.id}`, {
            tag: "h3",
            text: game.title,
            className: "font-serif text-4xl leading-tight mt-auto max-w-xs",
          }),
          add(`copy-${game.id}`, {
            tag: "p",
            text: game.copy,
            className: "text-base leading-7",
          }),
          add(`open-${game.id}`, {
            tag: "button",
            text: "이 세계 살펴보기 →",
            className: "text-left underline underline-offset-4",
            on: { click: nav(game.detail) },
          }),
        ],
      }),
    );
    return [
      add("hero", {
        tag: "section",
        className:
          "px-6 md:px-12 pt-16 md:pt-24 pb-20 grid gap-12 md:grid-cols-[1.6fr_1fr] items-end",
        children: [
          add("hero-title", {
            tag: "h1",
            text: "오늘은 어떤\n세계에 머물까요?",
            className:
              "font-serif text-[40px] md:text-[88px] leading-[1.05] tracking-[-0.03em] whitespace-pre-line",
          }),
          add("hero-side", {
            tag: "div",
            className: "flex flex-col gap-8 max-w-md",
            children: [
              add("hero-copy", {
                tag: "p",
                text: "작은 팀이 오래 다듬은 게임, 아직 만나지 못한 이야기. 지금의 기분에 꼭 맞는 한 편을 찾아보세요.",
                className: "text-lg leading-8",
              }),
              add("hero-browse", {
                tag: "button",
                text: "내 기분에 맞는 게임 찾기 →",
                className: "bg-[#213b33] text-[#fff6df] px-6 py-4 text-left",
                on: { click: nav(ids.browse) },
              }),
            ],
          }),
        ],
      }),
      add("picks", {
        tag: "section",
        className: "px-6 md:px-12",
        children: [
          add("picks-title", {
            tag: "h2",
            text: "이번 주, 오래 남은 세 편",
            className: "font-serif text-4xl mb-8",
          }),
          add("picks-grid", {
            tag: "div",
            className: "grid gap-5 md:grid-cols-3",
            children: cards,
          }),
        ],
      }),
      add("story", {
        tag: "section",
        className:
          "mt-24 py-20 px-6 md:px-12 border-y border-[#213b33]/30 grid md:grid-cols-2 gap-12",
        children: [
          add("story-title", {
            tag: "h2",
            text: "게임을 만드는 건,\n자기만의 속도를 찾는 일.",
            className:
              "font-serif text-4xl md:text-5xl leading-tight whitespace-pre-line",
          }),
          add("story-body", {
            tag: "div",
            className: "space-y-6 text-lg leading-8",
            children: [
              add("story-copy", {
                tag: "p",
                text: "‘이끼 정원의 오후’를 만든 가상의 2인 개발팀, 느린숲을 만났습니다. 지우고 다시 만든 계절과, 끝내 남겨 둔 작은 실수에 관한 이야기입니다.",
              }),
              add("story-link", {
                tag: "button",
                text: "느린숲 인터뷰 읽기 →",
                className: "underline underline-offset-8",
                on: { click: nav(ids.interview) },
              }),
            ],
          }),
        ],
      }),
      add("soon", {
        tag: "section",
        className:
          "m-6 md:m-12 mt-20 bg-[#edbd57] p-8 md:p-16 grid md:grid-cols-2 gap-10",
        children: [
          add("soon-title", {
            tag: "h2",
            text: "다음 모험은\n아직 만드는 중.",
            className: "font-serif text-4xl md:text-6xl whitespace-pre-line",
          }),
          add("soon-body", {
            tag: "div",
            className: "space-y-6 text-lg leading-8",
            children: [
              add("soon-copy", {
                tag: "p",
                text: "출시를 기다리는 게임과 먼저 경험할 수 있는 무료 데모를 모았습니다. 완성 전의 세계에 첫 발자국을 남겨 보세요.",
              }),
              add("soon-link", {
                tag: "button",
                text: "출시 예정 · 무료 데모 보기 →",
                className: "underline underline-offset-8",
                on: { click: nav(ids.launch) },
              }),
            ],
          }),
        ],
      }),
    ];
  });
  screen(ids.browse, "인디 아케이드 · 탐색", (add) => [
    add("browse", {
      tag: "section",
      className: "px-6 md:px-12 py-16",
      children: [
        add("browse-title", {
          tag: "h1",
          text: "오늘의 기분으로 탐험하기",
          className: "font-serif text-4xl md:text-6xl mb-10",
        }),
        add("search-label", {
          tag: "label",
          text: "게임 이름이나 기분",
          className: "block text-sm mb-2",
          attrs: { for: "search" },
        }),
        add("search", {
          tag: "input",
          attrs: {
            type: "search",
            placeholder: "예: 잔잔한, 퍼즐, 정원",
            "aria-label": "게임 검색",
          },
          className:
            "w-full bg-transparent border-b-2 border-[#213b33] py-4 text-xl",
          bind: { value: "query" },
        }),
        add("filters", {
          tag: "div",
          className: "flex gap-3 flex-wrap my-8",
          children: ["전체", "잔잔한", "퍼즐", "느긋한"].map((label, index) =>
            add(`filter-${index}`, {
              tag: "button",
              text: label,
              className: "border border-[#213b33] px-4 py-2 hover:bg-[#edbd57]",
              on: {
                click: [
                  { type: "set", key: "query", value: index ? label : "" },
                ],
              },
            }),
          ),
        }),
        ...games.map((game) =>
          add(`result-${game.id}`, {
            tag: "article",
            className:
              "py-8 border-t border-[#213b33]/30 grid md:grid-cols-[1fr_2fr_auto] gap-5 items-center",
            when: { key: "query", search: `${game.title} ${game.genre}` },
            children: [
              add(`result-genre-${game.id}`, { tag: "span", text: game.genre }),
              add(`result-title-${game.id}`, {
                tag: "h2",
                text: game.title,
                className: "font-serif text-3xl",
              }),
              add(`result-link-${game.id}`, {
                tag: "button",
                text: "살펴보기 →",
                on: { click: nav(ids.detail) },
              }),
            ],
          }),
        ),
        add("empty", {
          tag: "section",
          className: "py-20 text-center",
          when: {
            key: "query",
            search: games
              .map((game) => `${game.title} ${game.genre}`)
              .join(" "),
            not: true,
          },
          children: [
            add("empty-title", {
              tag: "h2",
              text: "아직 찾지 못한 세계예요.",
              className: "font-serif text-3xl mb-6",
            }),
            add("empty-copy", {
              tag: "p",
              text: "다른 기분이나 짧은 단어로 다시 찾아보세요.",
            }),
            add("clear-search", {
              tag: "button",
              text: "전체 게임 보기",
              className: "mt-8 underline underline-offset-4",
              on: { click: [{ type: "set", key: "query", value: "" }] },
            }),
          ],
        }),
      ],
    }),
  ]);
  screen(ids.detail, "인디 아케이드 · 게임 상세", (add) => [
    add("detail", {
      tag: "section",
      className: "px-6 md:px-12 py-16 grid md:grid-cols-2 gap-16",
      children: [
        add("detail-poster", {
          tag: "div",
          className:
            "bg-[#244e48] text-[#fff6df] p-10 min-h-[520px] flex flex-col justify-between",
          children: [
            add("detail-type", {
              tag: "p",
              text: "잔잔한 탐험 · 파도우편 스튜디오",
            }),
            add("detail-title", {
              tag: "h1",
              text: "파도가\n놓고 간 편지",
              className:
                "font-serif text-5xl md:text-7xl whitespace-pre-line leading-tight",
            }),
            add("detail-duration", {
              tag: "p",
              text: "한 번의 여행, 약 3시간 · 가상 게임",
            }),
          ],
        }),
        add("detail-copy", {
          tag: "div",
          className: "space-y-8 py-6",
          children: [
            add("detail-heading", {
              tag: "h2",
              text: "도착하지 못한 마음을\n배달하는 시간.",
              className:
                "font-serif text-4xl whitespace-pre-line leading-tight",
            }),
            add("detail-description", {
              tag: "p",
              text: "낡은 자전거와 바닷바람, 그리고 주소가 지워진 편지 한 장. 섬을 천천히 돌며 사람들의 이야기를 모아 보세요. 빠르게 달릴 이유도, 모든 일을 해결할 의무도 없습니다.",
              className: "text-lg leading-8 max-w-xl",
            }),
            add("save-game", {
              tag: "button",
              text: "내 플레이 목록에 저장",
              className: "block w-full bg-[#213b33] text-white py-4 px-6",
              on: { click: [{ type: "add", key: "saved", value: "tideline" }] },
            }),
            add("saved-confirm", {
              tag: "p",
              text: "목록에 저장했어요.",
              when: { key: "saved", contains: "tideline" },
            }),
            add("go-list", {
              tag: "button",
              text: "내 목록으로 →",
              className: "underline underline-offset-4",
              on: { click: nav(ids.list) },
            }),
            add("open-demo", {
              tag: "button",
              text: "무료 데모 안내",
              className: "block border border-[#213b33] py-4 px-6",
              on: { click: [{ type: "set", key: "demo", value: true }] },
            }),
          ],
        }),
      ],
    }),
    add("demo-modal", {
      tag: "section",
      attrs: { role: "dialog", "aria-label": "무료 데모 안내" },
      className:
        "fixed inset-8 md:inset-24 bg-[#edbd57] p-10 border border-[#213b33] z-50",
      when: { key: "demo", equals: true },
      children: [
        add("demo-heading", {
          tag: "h2",
          text: "첫 번째 편지를 만나 보세요.",
          className: "font-serif text-4xl mb-6",
        }),
        add("demo-note", {
          tag: "p",
          text: "모의 안내 화면입니다. 실제 게임을 내려받거나 외부 서비스를 호출하지 않습니다.",
          className: "text-lg leading-8",
        }),
        add("demo-close", {
          tag: "button",
          text: "안내 닫기",
          className: "mt-10 underline underline-offset-4",
          on: { click: [{ type: "set", key: "demo", value: false }] },
        }),
      ],
    }),
  ]);
  screen(ids.list, "인디 아케이드 · 플레이 목록", (add) => [
    add("list", {
      tag: "section",
      className: "px-6 md:px-12 py-16 min-h-[650px]",
      children: [
        add("list-title", {
          tag: "h1",
          text: "다음에 머물 세계",
          className: "font-serif text-5xl md:text-7xl mb-12",
        }),
        add("list-empty", {
          tag: "div",
          className: "py-16 border-y border-[#213b33]/30",
          when: { key: "saved", empty: true },
          children: [
            add("list-empty-title", {
              tag: "h2",
              text: "아직 첫 게임을 고르지 않았어요.",
              className: "font-serif text-3xl mb-6",
            }),
            add("list-explore", {
              tag: "button",
              text: "취향에 맞는 게임 찾기 →",
              on: { click: nav(ids.browse) },
            }),
          ],
        }),
        add("list-saved", {
          tag: "article",
          className:
            "border-y border-[#213b33]/30 py-10 flex flex-wrap justify-between items-center gap-6",
          when: { key: "saved", contains: "tideline" },
          children: [
            add("list-game", {
              tag: "h2",
              text: "파도가 놓고 간 편지",
              className: "font-serif text-4xl",
            }),
            add("list-remove", {
              tag: "button",
              text: "목록에서 빼기",
              className: "underline underline-offset-4",
              on: {
                click: [{ type: "remove", key: "saved", value: "tideline" }],
              },
            }),
          ],
        }),
      ],
    }),
  ]);
  screen(ids.interview, "인디 아케이드 · 개발자 인터뷰", (add) => [
    add("interview", {
      tag: "article",
      className: "max-w-4xl mx-auto px-6 py-20",
      children: [
        add("interview-title", {
          tag: "h1",
          text: "서두르지 않는 세계를\n만드는 두 사람",
          className:
            "font-serif text-5xl md:text-7xl leading-tight whitespace-pre-line mb-10",
        }),
        add("interview-intro", {
          tag: "p",
          text: "가상의 개발팀 느린숲 · 윤해와 한솔. ‘이끼 정원의 오후’를 만들며 배운 기다림에 관해 이야기합니다.",
          className: "text-xl leading-9 mb-16",
        }),
        ...[
          [
            "정원은 왜 느리게 자라나요?",
            "해: 게임을 켜자마자 할 일 목록이 뜨는 순간이 싫었어요. 아무것도 하지 않아도 풍경이 조금씩 달라지는 공간을 만들고 싶었습니다.",
          ],
          [
            "둘이 작업하면 가장 어려운 점은요?",
            "한솔: 같은 단어를 다르게 이해한다는 거예요. ‘아늑하다’를 설명하는 대신 작은 장면을 만들어 서로 보여 줍니다. 그때부터 이야기가 시작돼요.",
          ],
          [
            "첫 플레이어에게 하고 싶은 말",
            "해: 정답을 찾지 않으셔도 돼요. 좋아하는 자리에 돌 하나를 놓아 주세요. 그게 여러분 정원의 시작입니다.",
          ],
        ].flatMap(([question, answer], index) => [
          add(`question-${index}`, {
            tag: "h2",
            text: question,
            className: "font-serif text-3xl mt-16 mb-6",
          }),
          add(`answer-${index}`, {
            tag: "p",
            text: answer,
            className: "text-lg leading-9 max-w-[65ch]",
          }),
        ]),
        add("interview-back", {
          tag: "button",
          text: "다른 세계도 살펴보기 →",
          className: "mt-16 underline underline-offset-4",
          on: { click: nav(ids.browse) },
        }),
      ],
    }),
  ]);
  screen(ids.launch, "인디 아케이드 · 출시 예정과 데모", (add) => [
    add("launch", {
      tag: "section",
      className: "px-6 md:px-12 py-16",
      children: [
        add("launch-title", {
          tag: "h1",
          text: "곧 만날 세계들",
          className: "font-serif text-5xl md:text-7xl mb-12",
        }),
        add("launch-feature", {
          tag: "div",
          className: "bg-[#703c45] text-[#fff6df] p-10 md:p-16 mb-16",
          children: [
            add("launch-game", {
              tag: "h2",
              text: "막차는 별을 지나",
              className: "font-serif text-4xl md:text-6xl mb-8",
            }),
            add("launch-copy", {
              tag: "p",
              text: "출시 예정 · 무료 데모 소개. 별과 별 사이에서 승객의 기억을 잇는 이야기 퍼즐입니다.",
              className: "text-xl leading-9 max-w-xl",
            }),
          ],
        }),
        add("notify-title", {
          tag: "h2",
          text: "다음 소식을 기다릴까요?",
          className: "font-serif text-3xl mb-6",
        }),
        add("notify-note", {
          tag: "p",
          text: "입력 검증을 체험하는 모의 폼입니다. 이메일을 전송하거나 저장하지 않습니다.",
          className: "mb-6",
        }),
        add("email", {
          tag: "input",
          attrs: {
            type: "email",
            placeholder: "이메일 주소",
            "aria-label": "출시 알림 이메일",
          },
          className:
            "border border-[#213b33] p-4 bg-transparent w-full max-w-md",
          bind: { value: "email" },
        }),
        add("notify", {
          tag: "button",
          text: "출시 소식 신청 체험",
          className: "block bg-[#213b33] text-white px-6 py-4 mt-4",
          on: {
            click: [
              { type: "validate", required: ["email"], errorKey: "formError" },
              {
                type: "set",
                key: "notice",
                value:
                  "모의 신청을 마쳤어요. 실제 이메일은 전송하지 않았습니다.",
              },
            ],
          },
        }),
        add("notify-error", {
          tag: "p",
          className: "mt-4 text-[#9b431f]",
          bind: { text: "formError" },
        }),
        add("notify-success", {
          tag: "p",
          className: "mt-4",
          bind: { text: "notice" },
        }),
      ],
    }),
  ]);
  const variant = (
    id: string,
    title: string,
    baseId: string,
    initialState: UiDesign["initialState"],
  ) => {
    const index = objects.length;
    objects.push({
      id,
      kind: "ui-design",
      title,
      x: (index % 3) * 1580 + 60,
      y: Math.floor(index / 3) * 3200 + 150,
      width: 1440,
      height: 900,
      z: index,
      color: "#f6efdf",
      text: "",
      contentVersion: 1,
      data: {
        uiDesign: {
          format: UI_DESIGN_FORMAT,
          baseId,
          initialState,
        } satisfies UiDesign,
      },
    });
  };
  variant(ids.empty, "탐색 · 빈 결과", ids.browse, { query: "없는게임" });
  variant(ids.saved, "플레이 목록 · 저장 상태", ids.list, {
    saved: ["tideline"],
  });
  variant(ids.menu, "홈 · 메뉴 열림", ids.home, { menu: true });
  variant(ids.modal, "게임 상세 · 데모 안내 열림", ids.detail, { demo: true });
  return objects;
}
