import { describe, it, expect } from "vitest";
import {
  CANVAS_TEMPLATES,
  loadCanvasTemplateObjects,
} from "../canvasTemplates";
import type { CanvasObject } from "../document";
import type { TableData } from "../dataObjects";
import { ade } from "../ade/model";
import { templateCamera } from "../ade/opening";
import { builtIn, channel, pairs } from "../ade/channels/contracts";
import { forecast } from "../ade/planning/schedule";
import { sourceFor } from "../ade/game/binding";
import { initialTrialPlan, trialPlan, variants } from "../ade/game/trialPlan";
import { defaultDesign } from "../ade/game/garden";
import { exampleSource } from "../ade/game/entry";
import {
  readUiDesign,
  resolveUiDesign,
  uiDesignDependencies,
  validateUiDesign,
} from "../uiDesign";
import { roleTemplates, type RoleId } from "./catalog";
import { roleWorkspace } from "./workspaces";
import { designWorkspace } from "./booking";

const counts: Record<RoleId, [cards: number, channels: number]> = {
  "game-playtest": [5, 4],
  "game-lighting": [7, 10],
  "plan-release": [5, 4],
  "plan-balance": [3, 0],
  "ui-responsive": [2, 0],
  "ui-booking": [3, 0],
};
const cards = (objects: CanvasObject[]) =>
  objects.filter((o) => o.kind !== "connector" && o.kind !== "canvas-info");

describe("직군별 캔버스", () => {
  it.each(["game-playtest", "plan-balance", "ade-game"] as const)(
    "%s · 저장한 게임 규칙과 장면만 사용하고 다른 사본은 보존한다",
    async (id) => {
      const items = await loadCanvasTemplateObjects(id);
      const game = items.find((o) => ade(o)?.tool === "game")!;
      const data = ade(game)!;
      const source = sourceFor(items, game);
      expect(data.design).toEqual(defaultDesign);
      expect(data.design).not.toBe(defaultDesign);
      expect(source.entry?.text ?? data.gameSource).toBe(exampleSource);
      const changed = exampleSource.replace('"power": 1,', '"power": 1.25,');
      if (source.entry) source.entry.text = changed;
      else data.gameSource = changed;
      (data.design as typeof defaultDesign).palette[0] = "#215ac9";
      const next = sourceFor(items, game);
      expect(next.source).toContain('"power": 1.25');
      expect(next.design.palette[0]).toBe("#215ac9");
      const second = await loadCanvasTemplateObjects(id);
      const original = sourceFor(
        second,
        second.find((o) => ade(o)?.tool === "game"),
      );
      expect(original.design.palette[0]).toBe("#62e3bb");
      expect(original.source).toBe(exampleSource);
    },
  );
  it("실험 횟수와 조정안은 문서에서 읽으며 표의 최신 값에서 계산한다", () => {
    const items = roleWorkspace("plan-balance");
    const base = sourceFor(
      items,
      items.find((o) => ade(o)?.tool === "game"),
    ).binding.balance;
    const data = items.map(ade).find((d) => d?.tool === "simulation")!;
    expect(data.trialPlan).toEqual(initialTrialPlan());
    const plan = trialPlan(data.trialPlan);
    plan.count = 50;
    plan.arms[0].delta.hp = 55;
    base.keeper.hp = 1320;
    expect(variants(base, trialPlan(plan))[0].balance.keeper.hp).toBe(1375);
    expect(variants(base)[0].balance.keeper.hp).toBe(1350);
    expect(trialPlan(undefined)).toEqual(initialTrialPlan());
    expect(() => trialPlan({ ...plan, count: 0 })).toThrow();
    expect(() => trialPlan({ ...plan, lower: 90 })).toThrow();
  });
  it("갤러리의 모든 선택지는 하나의 이름과 ID를 사용한다", async () => {
    for (const key of ["id", "title"] as const)
      expect(new Set(CANVAS_TEMPLATES.map((o) => o[key])).size).toBe(
        CANVAS_TEMPLATES.length,
      );
    expect(roleTemplates.map((o) => o.id).sort()).toEqual(
      Object.keys(counts).sort(),
    );
    expect(await loadCanvasTemplateObjects("blank")).toEqual([]);
  });
  it.each(roleTemplates)(
    "$title · 둘째 문서는 독립적이며 모든 연결이 같은 문서 안에 있다",
    async ({ id }) => {
      const first = await loadCanvasTemplateObjects(id);
      const second = await loadCanvasTemplateObjects(id);
      const ids = new Set(first.map((o) => o.id));
      expect(ids.size).toBe(first.length);
      expect(
        second.some((o) => o.kind !== "canvas-info" && ids.has(o.id)),
      ).toBe(false);
      expect(
        first
          .filter((o) => o.kind === "canvas-info")
          .map((o) => o.data.canvasTemplate),
      ).toEqual([{ id, version: 1 }]);
      expect(cards(first)).toHaveLength(counts[id][0]);
      expect(first.flatMap((o) => channel(o) ?? [])).toHaveLength(
        counts[id][1],
      );
      const byId = new Map(first.map((o) => [o.id, o]));
      for (const object of first) {
        const data = ade(object);
        const design = readUiDesign(object);
        const targets = [
          object.data.fromId,
          object.data.toId,
          data?.sourceId,
          data?.targetId,
          ...(design ? uiDesignDependencies(design) : []),
        ];
        for (const key of targets)
          if (key !== undefined) expect(byId.has(String(key))).toBe(true);
        const edge = channel(object);
        if (object.data.channel) expect(edge).toBeDefined();
        if (edge) {
          const endpoints = pairs(
            builtIn(byId.get(edge.source)!),
            builtIn(byId.get(edge.target)!),
          );
          const match = endpoints.find(
            (p) => p.output === edge.output && p.input === edge.input,
          );
          expect(match?.port).toMatchObject({
            mode: edge.mode,
            contract: edge.contract,
          });
        }
        for (const key of [
          "secret",
          "path",
          "executable",
          "handle",
          "deviceId",
          "token",
        ])
          expect(data ?? {}).not.toHaveProperty(key);
      }
    },
  );
  it.each(["game-playtest", "plan-balance"] as const)(
    "%s · 표의 실제 값으로 게임과 실험 입력이 바뀐다",
    (id) => {
      const objects = roleWorkspace(id);
      const game = objects.find((o) => ade(o)?.tool === "game")!;
      const { binding, table } = sourceFor(objects, game);
      const { row, column } = binding.cells.keeper.hp;
      (table.data.table as TableData).rows[row].cells[column] = "1480";
      expect(sourceFor(objects, game).binding.balance.keeper.hp).toBe(1480);
      if (id === "plan-balance") {
        const simulation = objects.find((o) => ade(o)?.tool === "simulation");
        expect(ade(simulation)).toMatchObject({
          sourceId: table.id,
          targetId: game.id,
        });
      }
      expect(() => sourceFor([game], game)).toThrow("표 연결");
    },
  );
  it("실제 선행 조건과 인력에 따라 일정과 비용이 바뀐다", () => {
    const plan = roleWorkspace("plan-release")
      .map(ade)
      .find((o) => o?.tool === "planning")!;
    const input = { requirements: plan.requirements, capacity: plan.capacity };
    expect(forecast(input)).toMatchObject({
      days: 16,
      effort: 25,
      cost: 8600000,
    });
    expect(forecast(input, { people: 1 })).toMatchObject({
      days: 25,
      cost: 8600000,
    });
    expect(forecast(input, { people: 1, buffer: 0 })).toMatchObject({
      days: 19,
      cost: 6680000,
    });
  });
  it.each(["ui-responsive", "ui-booking"] as const)(
    "%s · 각 변형은 한 원본을 참조하며 화면 이동은 해당 캔버스 안에서만 이뤄진다",
    (id) => {
      const screens = designWorkspace(id);
      const master = readUiDesign(screens[0])!;
      master.elements!.title.text = "새 공연";
      for (const [i, screen] of screens.entries()) {
        const design = readUiDesign(screen)!;
        if (i) {
          expect(design.baseId).toBe(screens[0].id);
          expect(design.elements).toBeUndefined();
        }
        const resolved = resolveUiDesign(screen, screens);
        expect(validateUiDesign(resolved)).toEqual([]);
        expect(resolved.elements!.title.text).toBe("새 공연");
        if (id === "ui-booking")
          expect(resolved.elements!.page.attrs?.["data-flow"]).toBe(
            ["select", "review", "issued"][i],
          );
      }
      expect(uiDesignDependencies(master).sort()).toEqual(
        id === "ui-booking" ? screens.map((o) => o.id).sort() : [],
      );
    },
  );
});

describe.each([
  [320, 568],
  [375, 812],
  [568, 320],
  [667, 375],
  [768, 1024],
  [820, 600],
  [1024, 768],
  [1440, 900],
])("%i × %i 첫 화면", (width, height) => {
  it.each(roleTemplates)(
    "$title · 겹침 없이 배치하고 개인 뷰에 맞춘다",
    async ({ id }) => {
      const view = { width, height };
      const objects =
        id === "ui-booking" || id === "ui-responsive"
          ? designWorkspace(id, view)
          : roleWorkspace(id, view);
      const nodes = cards(objects);
      expect(templateCamera(objects, width, height)).toBeUndefined();
      const info = (await loadCanvasTemplateObjects(id)).find(
        (o) => o.kind === "canvas-info",
      )!;
      const camera = templateCamera(
        [info, ...objects],
        width - 48,
        height - 56,
      )!;
      if (!id.startsWith("ui-"))
        expect(camera.zoom).toBeGreaterThanOrEqual(0.42);
      expect(camera.zoom).toBeLessThanOrEqual(1);
      for (const [i, a] of nodes.entries()) {
        for (const b of nodes.slice(i + 1)) {
          const x = Math.max(a.x - b.x - b.width, b.x - a.x - a.width);
          const y = Math.max(a.y - b.y - b.height, b.y - a.y - a.height);
          expect(Math.max(x, y)).toBeGreaterThanOrEqual(30);
        }
        if (width >= 1024 && height >= 768) {
          expect(camera.x + a.x * camera.zoom).toBeGreaterThanOrEqual(71);
          expect(camera.y + a.y * camera.zoom).toBeGreaterThanOrEqual(19);
          expect(camera.x + (a.x + a.width) * camera.zoom).toBeLessThanOrEqual(
            width - 63,
          );
          expect(camera.y + (a.y + a.height) * camera.zoom).toBeLessThanOrEqual(
            height - 113,
          );
        }
      }
    },
  );
});
