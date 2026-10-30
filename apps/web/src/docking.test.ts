import { describe, expect, it } from "vitest";
import { Actions, DockLocation, Model, TabSetNode } from "flexlayout-react";
import { authScope } from "./api";
import {
  defaultDock,
  dockCanvases,
  dockStorageKey,
  dockTabVisible,
  readDock,
  serializeDock,
  syncDockTabBars,
  sizeNewDockTool,
} from "./docking";

const canvases = [
  { id: "canvas-a", projectId: "project", title: "원본 A" },
  { id: "canvas-b", projectId: "project", title: "원본 B" },
];
describe("개인 도킹 배치 계약", () => {
  it("새 속성 패널은 전체 폭의 절반 대신 약 300px 비율로 시작한다", () => {
    const model = readDock(null, canvases).model;
    model.doAction(
      Actions.addTab(
        { type: "tab", id: "inspector", component: "inspector", name: "속성" },
        "canvases",
        DockLocation.RIGHT,
        -1,
      ),
    );
    sizeNewDockTool(model, "inspector", 1200);
    const group = model.getNodeById("inspector")!.getParent() as TabSetNode;
    const weights = group
      .getParent()!
      .getChildren()
      .map((node) => (node as TabSetNode).getWeight());
    expect(group.getWeight() / weights.reduce((a, b) => a + b, 0)).toBeCloseTo(
      0.25,
    );
    expect(dockCanvases(model)).toEqual(["canvas-a"]);
  });
  it.each([false, true])(
    "새 배치는 캔버스만 열고 단일 탭 줄을 생략한다 (compact=%s)",
    (compact) => {
      const model = readDock(null, canvases, compact).model;
      expect(dockCanvases(model)).toEqual(["canvas-a"]);
      for (const tool of ["explorer", "layers", "inspector"])
        expect(model.getNodeById(tool)).toBeUndefined();
      expect(
        (model.getNodeById("canvases") as TabSetNode).isEnableTabStrip(),
      ).toBe(false);
    },
  );
  it("이전 사용자가 저장한 패널과 분할 비율은 새 기본값으로 덮어쓰지 않는다", () => {
    const legacy = defaultDock(canvases);
    legacy.layout.children!.unshift({
      type: "tabset",
      id: "navigation",
      weight: 18,
      children: [
        { type: "tab", id: "explorer", component: "explorer", name: "탐색" },
      ],
    });
    legacy.layout.children!.push({
      type: "tabset",
      id: "properties",
      weight: 20,
      children: [
        { type: "tab", id: "inspector", component: "inspector", name: "속성" },
      ],
    });
    const raw = JSON.stringify({ version: 1, layout: legacy.layout });
    const restored = readDock(raw, canvases);
    expect(restored.recovered).toBe(false);
    expect(dockTabVisible(restored.model, "explorer")).toBe(true);
    expect(dockTabVisible(restored.model, "inspector")).toBe(true);
    expect(restored.model.toJson().layout.children![0].weight).toBe(18);
    expect(dockCanvases(restored.model)).toEqual(["canvas-a", "canvas-b"]);
  });
  it("두 번째 캔버스를 열면 탭 줄을 복원하고 닫으면 다시 생략한다", () => {
    const model = readDock(null, canvases).model;
    model.doAction(
      Actions.addTab(
        {
          type: "tab",
          id: "canvas:canvas-b",
          component: "canvas",
          name: "원본 B",
          config: { canvasId: "canvas-b" },
        },
        "canvases",
        DockLocation.CENTER,
        -1,
      ),
    );
    syncDockTabBars(model);
    expect(
      (model.getNodeById("canvases") as TabSetNode).isEnableTabStrip(),
    ).toBe(true);
    model.doAction(Actions.deleteTab("canvas:canvas-b"));
    syncDockTabBars(model);
    expect(
      (model.getNodeById("canvases") as TabSetNode).isEnableTabStrip(),
    ).toBe(false);
  });
  it("새 탭 선택·따뜻한 전환은 Layout의 늦은 visibility 캐시에 의존하지 않는다", () => {
    const model = Model.fromJson(defaultDock(canvases));
    expect(dockTabVisible(model, "canvas:canvas-a")).toBe(true);
    expect(dockTabVisible(model, "canvas:canvas-b")).toBe(false);
    model.doAction(Actions.selectTab("canvas:canvas-b"));
    expect(dockTabVisible(model, "canvas:canvas-b")).toBe(true);
    expect(dockTabVisible(model, "canvas:canvas-a")).toBe(false);
    model.doAction(
      Actions.moveNode("canvas:canvas-a", "canvases", DockLocation.RIGHT, -1),
    );
    expect(dockTabVisible(model, "canvas:canvas-a")).toBe(true);
    expect(dockTabVisible(model, "canvas:canvas-b")).toBe(true);
    const group = model.getNodeById("canvas:canvas-a")!.getParent()!.getId();
    model.doAction(Actions.maximizeToggle(group));
    expect(dockTabVisible(model, "canvas:canvas-a")).toBe(true);
    expect(dockTabVisible(model, "canvas:canvas-b")).toBe(false);
    model.doAction(Actions.maximizeToggle(group));
    expect(dockTabVisible(model, "canvas:canvas-b")).toBe(true);
  });
  it("문서 데이터 없이 탭 이동·분할·선택을 보존한다", () => {
    const model = Model.fromJson(defaultDock(canvases));
    model.doAction(
      Actions.moveNode("canvas:canvas-b", "canvases", DockLocation.RIGHT, -1),
    );
    const encoded = serializeDock(model);
    const restored = readDock(encoded, canvases);
    expect(restored.recovered).toBe(false);
    expect(dockCanvases(restored.model)).toEqual(["canvas-a", "canvas-b"]);
    expect(restored.model.getNodeById("canvas:canvas-a")?.getParent()).not.toBe(
      restored.model.getNodeById("canvas:canvas-b")?.getParent(),
    );
    expect(encoded).not.toContain("objects");
    expect(encoded).not.toContain("token");
  });
  it.each([
    "{",
    JSON.stringify({ version: 2, layout: {} }),
    JSON.stringify({
      version: 1,
      layout: {
        type: "row",
        children: [{ type: "tabset", weight: -1, children: [] }],
      },
    }),
    JSON.stringify({
      version: 1,
      layout: {
        type: "row",
        children: [
          {
            type: "tabset",
            children: [{ type: "tab", id: "shell", component: "shell" }],
          },
        ],
      },
    }),
  ])("손상과 알 수 없는 패널을 기본 배치로 복구한다", (raw) => {
    const restored = readDock(raw, canvases);
    expect(restored.recovered).toBe(true);
    expect(dockCanvases(restored.model)).toEqual(["canvas-a"]);
  });
  it("깊이 제한·중복 ID·0 비율을 거부한다", () => {
    const model = defaultDock(canvases);
    model.layout.children![0].weight = 0;
    expect(
      readDock(JSON.stringify({ version: 1, layout: model.layout }), canvases)
        .recovered,
    ).toBe(true);
    let nested: object = { type: "tabset", children: [] };
    for (let index = 0; index < 10; index++)
      nested = { type: "row", children: [nested] };
    expect(
      readDock(JSON.stringify({ version: 1, layout: nested }), canvases)
        .recovered,
    ).toBe(true);
  });
  it("접근 불가 캔버스 참조는 내용 없이 남기고 비밀·popup 설정은 읽지 않는다", () => {
    const saved = defaultDock(canvases);
    const tab = saved.layout.children![0].children![0];
    Object.assign(tab, {
      enablePopout: true,
      config: { canvasId: "canvas-a", token: "never-transfer" },
    });
    const restored = readDock(
      JSON.stringify({ version: 1, layout: saved.layout }),
      [],
    );
    expect(restored.recovered).toBe(false);
    expect(dockCanvases(restored.model)).toEqual(["canvas-a", "canvas-b"]);
    expect(serializeDock(restored.model)).not.toContain("never-transfer");
    expect(serializeDock(restored.model)).not.toContain("enablePopout");
  });
  it("서버·계정·개인 및 작은 창의 배치 저장 영역을 분리한다", () => {
    const user = { id: "same", name: "나", email: "a@example.test" };
    const keys = [
      dockStorageKey(authScope({ scope: "personal", token: "", user })),
      dockStorageKey(
        authScope({ token: "x", user, serverUrl: "https://one.example" }),
      ),
      dockStorageKey(
        authScope({ token: "x", user, serverUrl: "https://two.example" }),
      ),
      dockStorageKey(authScope({ scope: "personal", token: "", user }), true),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });
});
