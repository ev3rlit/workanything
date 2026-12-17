import { createDataObject, tableFromCsv } from "../dataObjects";
import { block, link } from "./model";
import type { CanvasObject } from "../document";
import { exampleSource, gardenData } from "./game/entry";
import { initialTrialPlan } from "./game/trialPlan";

export const initialBalance =
  "id,hp,atk,def,speed\nkeeper,1200,150,80,3.2\necho,980,162,72,1.85";
export function gameProject(viewport?: {
  width: number;
  height: number;
}): CanvasObject[] {
  const plan: CanvasObject = {
    id: crypto.randomUUID(),
    kind: "markdown",
    title: "달빛 정원 · 기획서",
    x: 56,
    y: 68,
    z: 1,
    width: 396,
    height: 236,
    color: "#fff",
    contentVersion: 1,
    text: "# 달빛 정원\n\n별의 파편이 떨어진 공중 정원. 숲지기 루미가 빛을 모아 그림자 메아리를 정화한다.\n\n- 방향키 또는 WASD로 이동, Space로 파동\n- 빛 세 개를 모으고 메아리를 정화하면 성공\n- HP가 0이 되면 실패. 목표 자동 플레이 승률 65~80%",
    data: {},
  };
  const table = createDataObject("table", 56, 340, 2, "밸런스 · CSV");
  table.data.table = tableFromCsv(initialBalance);
  table.data.tablePreview = "values";
  table.width = 396;
  table.height = 264;
  const agent = block(
    "agent",
    504,
    68,
    3,
    {
      role: "Game Balance Designer",
      goal: "숲지기와 메아리의 밸런스를 검토해 주세요.",
      criteria: "승률과 조정 근거를 남깁니다.",
    },
    "게임 밸런스 디자이너",
  );
  const entry: CanvasObject = {
    id: crypto.randomUUID(),
    kind: "code",
    title: "src/main.ts",
    x: 504,
    y: 632,
    width: 450,
    height: 435,
    z: 6,
    contentVersion: 1,
    color: "#ffffff",
    text: exampleSource,
    data: {
      codeReference: {
        namespace: "workanything.code-reference.v1",
        language: "typescript",
        file: "src/main.ts",
        repository: "",
        startLine: 1,
        endLine: exampleSource.split("\n").length,
      },
    },
  };
  const game = block(
    "game",
    1020,
    68,
    4,
    gardenData(table.id, entry.id),
    "달빛 정원",
  );
  const sim = block(
    "simulation",
    1020,
    696,
    5,
    { sourceId: table.id, targetId: game.id, trialPlan: initialTrialPlan() },
    "전투 실험실",
  );
  // Arrange only newly authored items. Later viewport changes never move them.
  if (viewport) {
    const width = viewport.width - 49;
    // Keep references close to their contents. Full editors can expand
    // without rewriting the shared coordinates or covering other previews.
    Object.assign(agent, { height: 236, y: 182 });
    Object.assign(sim, { height: 208, width: 450 });
    if (width < 600) {
      const column = Math.min(404, Math.max(344, width - 38));
      plan.height = 276;
      agent.height = 204;
      table.height = 210;
      let y = 0;
      for (const item of [plan, table, agent, game, entry, sim]) {
        if (item === game) item.height = Math.round((column * 9) / 16);
        item.width = Math.min(item.width, column);
        item.x = (column - item.width) / 2;
        item.y = y;
        y += item.height + 42;
      }
    } else if (width < 990 && viewport.height > 620) {
      Object.assign(game, { x: 105, y: 660 });
      Object.assign(entry, { x: 56, y: 1170 });
      Object.assign(sim, { x: 558, y: 1170, width: 450 });
    } else {
      if (width < 990) {
        // Keep the running preview interactive on landscape phones.
        game.width = Math.min(
          800,
          Math.max(370, Math.floor((width - 88) / 0.44 - 964)),
        );
        game.height = Math.round((game.width * 9) / 16);
      }
      sim.x = game.x + (game.width - sim.width) / 2;
      sim.y = game.y + game.height + 106;
    }
  }
  return [
    plan,
    table,
    agent,
    game,
    sim,
    entry,
    link(plan, agent, "reference"),
    link(table, agent, "input"),
    link(table, game, "input"),
    link(entry, game, "depends"),
    link(game, sim, "validate"),
    link(table, sim, "input"),
  ];
}
