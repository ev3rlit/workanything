import type { CanvasObject } from "../document";
import {
  createUiDesign,
  UI_DESIGN_FORMAT,
  type DesignAction,
  type DesignElement,
  type UiDesign,
} from "../uiDesign";
import { scorePath } from "./score";
import css from "./booking.css?raw";

type Step = "select" | "review" | "issued";

function concertDesign(targets?: Record<Step, string>): UiDesign {
  // The flow navigates between separate design objects. Its history belongs
  // to the viewer. A single responsive screen instead changes local state.
  const go = (step: Step): DesignAction[] =>
    targets
      ? [{ type: "navigate", target: targets[step] }]
      : [{ type: "set", key: "step", value: step }];
  const phase = (step: Step) => ({
    className: step,
    ...(targets
      ? { attrs: { "data-panel": step } }
      : { when: { key: "step", equals: step } }),
  });
  const time = (value: string): DesignElement => ({
    tag: "button",
    text: value,
    className: "show-time",
    on: { click: [{ type: "set", key: "time", value }, ...go("review")] },
  });
  const elements: Record<string, DesignElement> = {
    page: {
      tag: "main",
      className: "stage bg-white text-slate-950",
      ...(targets ? { attrs: { "data-flow": "select" } } : {}),
      children: ["poster", "booking"],
    },
    poster: {
      tag: "figure",
      className: "poster relative overflow-hidden",
      children: ["score", "nameplate", "edition"],
    },
    score: {
      tag: "svg",
      name: "파형 포스터",
      attrs: {
        viewBox: "0 0 512 384",
        preserveAspectRatio: "none",
        "aria-hidden": "true",
      },
      children: ["waves"],
    },
    waves: {
      tag: "path",
      attrs: {
        d: scorePath(),
        fill: "none",
        stroke: "#cfff81",
        "stroke-width": "1.65",
      },
    },
    nameplate: { tag: "div", className: "mark", text: "Echoes" },
    edition: {
      tag: "figcaption",
      className: "edition flex justify-between",
      children: ["series", "number"],
    },
    series: { tag: "span", text: "STUDIO ONDA" },
    number: { tag: "span", text: "LIVE  /  07" },
    booking: {
      tag: "section",
      className: "booking flex flex-col",
      children: ["title", "genre", "info", "choose", "review", "ticket"],
    },
    title: {
      tag: "h1",
      text: "잔향",
      className: "tracking-tight font-semibold",
    },
    genre: {
      tag: "p",
      text: "현악 사중주와 전자음악이 만나는 저녁",
      className: "muted",
    },
    info: {
      tag: "dl",
      className: "info grid",
      children: [
        "dateLabel",
        "date",
        "placeLabel",
        "place",
        "priceLabel",
        "price",
      ],
    },
    dateLabel: { tag: "dt", text: "일시" },
    date: { tag: "dd", text: "12월 18일 (금)" },
    placeLabel: { tag: "dt", text: "장소" },
    place: { tag: "dd", text: "온다 스튜디오 · 홀 A" },
    priceLabel: { tag: "dt", text: "관람료" },
    price: { tag: "dd", text: "32,000원" },
    choose: {
      tag: "section",
      ...phase("select"),
      children: ["chooseTitle", "times"],
    },
    chooseTitle: { tag: "h2", text: "회차 선택" },
    times: {
      tag: "div",
      className: "times grid grid-cols-3 gap-2",
      children: ["matinee", "evening", "late"],
    },
    matinee: time("15:00"),
    evening: time("18:00"),
    late: {
      tag: "button",
      text: "20:00",
      attrs: { disabled: "", "aria-label": "20:00 매진" },
      children: ["sold"],
    },
    sold: { tag: "small", text: "매진" },
    review: {
      tag: "section",
      ...phase("review"),
      children: ["summary", "actions"],
    },
    summary: {
      tag: "h2",
      className: "flex justify-between",
      children: ["reviewTitle", "selected"],
    },
    reviewTitle: { tag: "span", text: "예약 확인 · 1인" },
    selected: { tag: "strong", bind: { text: "time" } },
    actions: {
      tag: "div",
      className: "flex gap-2",
      children: ["change", "confirm"],
    },
    change: { tag: "button", text: "회차 변경", on: { click: go("select") } },
    confirm: {
      tag: "button",
      text: "예약 확정",
      className: "primary flex-1",
      on: { click: go("issued") },
    },
    ticket: {
      tag: "section",
      ...phase("issued"),
      children: ["receipt", "again"],
    },
    receipt: {
      tag: "h2",
      className: "receipt flex items-center justify-between",
      children: ["issuedTitle", "reservedTime"],
    },
    issuedTitle: {
      tag: "span",
      className: "flex items-center gap-2",
      children: ["check", "issuedLabel"],
    },
    check: {
      tag: "svg",
      attrs: {
        width: "24",
        height: "24",
        viewBox: "0 0 24 24",
        "aria-hidden": "true",
      },
      children: ["disc", "tick"],
    },
    disc: {
      tag: "circle",
      attrs: { cx: "12", cy: "12", r: "12", fill: "#12644f" },
    },
    tick: {
      tag: "path",
      attrs: {
        d: "M6.5 12L10.5 16L17.5 8",
        fill: "none",
        stroke: "white",
        "stroke-width": "2",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      },
    },
    issuedLabel: { tag: "span", text: "예약 완료 · 1인" },
    reservedTime: { tag: "strong", bind: { text: "time" } },
    again: {
      tag: "button",
      text: "다른 회차 보기",
      className: "w-full",
      on: { click: go("select") },
    },
  };
  return {
    format: UI_DESIGN_FORMAT,
    root: "page",
    elements,
    initialState: { ...(targets ? {} : { step: "select" }), time: "18:00" },
    css,
  };
}

function screen(title: string, width: number, z: number) {
  return {
    ...createUiDesign(),
    title,
    width,
    height: 900,
    z,
  };
}

// A variant references the canonical design, so changing one source updates
// every width and state. Only user actions inside the test viewer navigate.
export function designWorkspace(
  id: "ui-responsive" | "ui-booking",
  view = { width: 1440, height: 900 },
): CanvasObject[] {
  const flow = id === "ui-booking";
  const main = screen(
    flow ? "회차 선택" : "잔향 · 데스크톱",
    flow ? 390 : 1040,
    1,
  );
  const second = screen(flow ? "예약 확인" : "잔향 · 모바일", 390, 2);
  const screens = [main, second];
  if (flow) screens.push(screen("예약 완료", 390, 3));
  main.data.uiDesign = concertDesign(
    flow
      ? { select: main.id, review: second.id, issued: screens[2].id }
      : undefined,
  );
  const vertical =
    view.width < 700 || (!flow && view.height > view.width * 1.18);
  let x = 0,
    y = 0;
  for (const [i, item] of screens.entries()) {
    if (i > 0)
      item.data.uiDesign = {
        format: UI_DESIGN_FORMAT,
        baseId: main.id,
        ...(flow
          ? {
              overrides: {
                page: { attrs: { "data-flow": i === 1 ? "review" : "issued" } },
              },
            }
          : {}),
      } satisfies UiDesign;
    item.x = x;
    item.y = y;
    if (vertical) y += item.height + 64;
    else x += item.width + 64;
  }
  // A portrait workspace starts on the phone-sized variant. Keep the
  // wide master below it, clear of the first viewport and the tool rail.
  if (vertical && !flow) {
    main.y = second.height + 64;
    second.y = 0;
    second.x = (main.width - second.width) / 2;
  }
  return screens;
}
