import type { CanvasObject } from "../document";
import { createDataObject, tableFromCsv } from "../dataObjects";
import { block, link } from "../ade/model";
import { initialLevelSource } from "../ade/levels/source";
import { lightingPlugin } from "../ade/levelPlugins";
import { initialBalance } from "../ade/template";
import { gardenData } from "../ade/game/entry";
import { initialTrialPlan } from "../ade/game/trialPlan";
import { cable } from "../ade/channels/contracts";
import { requirements } from "../ade/planning/schedule";
import type { RoleId } from "./catalog";

type View = { width: number; height: number };
type Workspace = Exclude<RoleId, "ui-responsive" | "ui-booking">;

function size(item: CanvasObject, width: number, height: number) {
  return Object.assign(item, { width, height });
}

// One-time layout, before building connectors. Keep a short path from
// inputs through the running object to its outputs, even on a portrait screen.
function arrange(columns: CanvasObject[][], view: View, stackEach = false) {
  const phone = view.width < 600;
  const vertical =
    (phone && view.height > view.width) ||
    view.width < Math.min(1060, view.height * 1.2);
  const gap = phone ? 40 : 68;
  const groups =
    phone && vertical && stackEach ? columns.flat().map((o) => [o]) : columns;
  const gutter = phone ? 32 : 40;
  const across = (item: CanvasObject) => (vertical ? item.width : item.height);
  const along = (item: CanvasObject) => (vertical ? item.height : item.width);
  const span = (items: CanvasObject[]) =>
    items.reduce((total, item) => total + across(item), 0) +
    (items.length - 1) * gutter;
  const full = Math.max(...groups.map(span));
  let position = 0;
  for (const group of groups) {
    const depth = Math.max(...group.map(along));
    let offset = (full - span(group)) / 2;
    for (const item of group) {
      const start = position + (depth - along(item)) / 2;
      item.x = Math.round(vertical ? offset : start);
      item.y = Math.round(vertical ? start : offset);
      offset += across(item) + gutter;
    }
    position += depth + gap;
  }
  return groups.flat();
}

function gameWorkspace(mode: "game-playtest" | "plan-balance", view: View) {
  const small = view.width < 600 || view.height < 520;
  const balance = mode === "plan-balance";
  const table = size(
    createDataObject("table", 0, 0, 1, "능력치 · CSV"),
    410,
    184,
  );
  table.data.table = tableFromCsv(initialBalance);
  table.data.tablePreview = "values";
  const width = small ? 416 : balance ? 672 : 800;
  const game = size(
    block("game", 0, 0, 2, gardenData(table.id), "달빛 정원"),
    width,
    (width * 9) / 16,
  );
  if (balance) {
    const sim = size(
      block(
        "simulation",
        0,
        0,
        3,
        {
          sourceId: table.id,
          targetId: game.id,
          trialPlan: initialTrialPlan(),
        },
        "승률 비교",
      ),
      390,
      252,
    );
    const items = arrange([[table], [game], [sim]], view);
    return [...items, link(table, game, "input"), link(game, sim, "validate")];
  }
  const speed = size(
    block(
      "parameter",
      0,
      0,
      3,
      { min: 1, max: 6, step: 0.1, value: 3.2, unit: "m/s" },
      "이동 속도",
    ),
    small ? 410 : 350,
    132,
  );
  const editor = size(
    block("gameEditor", 0, 0, 4, {}, "장면 편집기"),
    372,
    200,
  );
  const profiler = size(
    block("profiler", 0, 0, 5, { targetFps: 60 }, "프레임 분석"),
    372,
    282,
  );
  const items = arrange(
    [[table, speed], [game], [editor, profiler]],
    view,
    true,
  );
  return [
    ...items,
    link(table, game, "input"),
    cable(speed, game, "value", "speed"),
    cable(game, editor, "scene", "scene"),
    cable(game, editor, "control", "control"),
    cable(game, profiler, "profile", "profile"),
  ];
}

function lighting(view: View) {
  const { cameras, dials, layout } = lightingPlugin.template(view);
  const views = cameras.map(({ view, title, x, y, width, height }, i) =>
    size(
      block(
        "solstice",
        x,
        y,
        i + 1,
        {
          view,
          renderer: lightingPlugin.renderer,
          levelSource: initialLevelSource(),
        },
        title,
      ),
      width,
      height,
    ),
  );
  const parameters = dials.map(
    ({ key: _, title, x, y, width, height, ...range }, i) =>
      size(
        block("parameter", x, y, views.length + i + 1, range, title),
        width,
        height,
      ),
  );
  const links = parameters.flatMap((dial, i) =>
    views.map((target) => {
      const wire = cable(dial, target, "value", dials[i].key);
      wire.data.channelLayout = layout;
      return wire;
    }),
  );
  return [...views, ...parameters, ...links];
}

function release(view: View) {
  const narrow = view.width < 600;
  const people = size(
    block(
      "parameter",
      0,
      0,
      1,
      { min: 1, max: 4, step: 1, value: 2, unit: "명" },
      "투입 인원",
    ),
    narrow ? 198 : 268,
    132,
  );
  const buffer = size(
    block(
      "parameter",
      0,
      0,
      2,
      { min: 0, max: 50, step: 5, value: 10, unit: "%" },
      "예비 일수",
    ),
    narrow ? 198 : 268,
    132,
  );
  const rows = requirements([
    {
      id: "scope",
      title: "예약 정책",
      owner: "기획",
      lane: "done",
      priority: "high",
      effort: 2,
      story: "공연별로 예매 가능 시간과 예약 한도를 정한다.",
      criteria: "한 사람당 한 회차만 선택할 수 있다.",
      checks: "마감 직전과 직후에 각각 예약한다.",
    },
    {
      id: "times",
      title: "회차와 잔여석",
      owner: "서버",
      lane: "working",
      priority: "high",
      effort: 5,
      depends: ["scope"],
      story: "관람객이 남은 좌석을 보고 회차를 고른다.",
      criteria: "마지막 좌석에 두 명이 신청해도 한 명만 예약된다.",
      checks: "동시 요청 후 잔여석이 0인지 확인한다.",
    },
    {
      id: "screens",
      title: "모바일 예약",
      owner: "UI",
      lane: "review",
      effort: 4,
      depends: ["scope"],
      story: "작은 화면에서도 날짜와 시간을 확인하고 예약한다.",
      criteria:
        "매진 회차는 선택할 수 없고 선택한 시각이 확인 화면에 표시된다.",
      checks: "키보드와 터치로 각각 다른 회차를 선택한다.",
    },
    {
      id: "copy",
      title: "예약 안내",
      owner: "기획",
      effort: 3,
      depends: ["scope"],
      story: "공연장 위치와 입장 시간을 확인한다.",
      criteria: "예약 완료 화면에 공연명, 시각, 장소가 표시된다.",
    },
    {
      id: "ticket",
      title: "입장권 발급",
      owner: "서버",
      effort: 3,
      depends: ["times", "screens"],
      story: "예약한 공연의 입장권을 다시 열 수 있다.",
      criteria: "새로고침해도 같은 예약 번호가 보인다.",
      checks: "확인 버튼을 연속으로 눌러도 입장권이 한 번만 발급된다.",
    },
    {
      id: "release",
      title: "오픈 리허설",
      owner: "QA",
      effort: 2,
      depends: ["ticket", "copy"],
      story: "예매부터 입장까지 리허설한다.",
      criteria: "중복 예약이 없고 매진과 복구 경로를 모두 확인한다.",
    },
  ]);
  const today = new Date();
  const start = new Date(today.getTime() - today.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 10);
  const plan = size(
    block(
      "planning",
      0,
      0,
      3,
      {
        planningView: "schedule",
        brief:
          "회차 선택부터 입장권 발급까지, 매진과 중복 예약을 포함해 검토합니다.",
        requirements: rows,
        capacity: { start, people: 2, buffer: 10, rate: 320000, fixed: 600000 },
      },
      "공연 예약 서비스 출시",
    ),
    narrow ? 428 : 534,
    408,
  );
  const days = size(
    block("metric", 0, 0, 4, {}, "작업일"),
    narrow ? 142 : 286,
    152,
  );
  const cost = size(
    block("metric", 0, 0, 5, {}, "예상 비용"),
    narrow ? 254 : 286,
    152,
  );
  const items = arrange([[people, buffer], [plan], [days, cost]], view);
  return [
    ...items,
    cable(people, plan, "value", "people"),
    cable(buffer, plan, "value", "buffer"),
    cable(plan, days, "days", "value"),
    cable(plan, cost, "cost", "value"),
  ];
}

export function roleWorkspace(
  id: Workspace,
  view: View = { width: 1440, height: 900 },
): CanvasObject[] {
  switch (id) {
    case "game-playtest":
    case "plan-balance":
      return gameWorkspace(id, view);
    case "game-lighting":
      return lighting(view);
    case "plan-release":
      return release(view);
  }
}
