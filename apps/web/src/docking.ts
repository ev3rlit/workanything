import {
  Model,
  TabNode,
  TabSetNode,
  Actions,
  RowNode,
  type IJsonModel,
  type IJsonTabNode,
} from "flexlayout-react";
import type { Canvas } from "./api";
import type { ReactNode } from "react";

export const DOCK_TOOLS = ["explorer", "layers", "inspector"] as const;
export type DockTool = (typeof DOCK_TOOLS)[number];
export const DOCK_LABELS = {
  explorer: "탐색",
  layers: "레이어",
  inspector: "속성",
};
export const dockCanvasId = (id: string) => `canvas:${id}`;
export const dockStorageKey = (scope: string, compact = false) =>
  `workanything.docking.v1.${scope}.${compact ? "compact" : "wide"}`;

export function canvasTab(canvas: Canvas): IJsonTabNode {
  return {
    type: "tab",
    id: dockCanvasId(canvas.id),
    component: "canvas",
    name: canvas.title,
    config: { canvasId: canvas.id },
  };
}
export function defaultDock(canvases: Canvas[], compact = false): IJsonModel {
  const tabs = canvases.map(canvasTab);
  return {
    global: {
      tabEnableRename: false,
      tabEnablePopout: false,
      tabEnableFloat: false,
      tabEnablePin: false,
      tabEnableRenderOnDemand: false,
      tabSetMinWidth: compact ? 160 : 220,
      tabSetMinHeight: 160,
      tabSetEnableMaximize: true,
      tabSetEnableDeleteWhenEmpty: true,
    },
    layout: {
      type: "row",
      id: "root",
      children: [
        {
          type: "tabset",
          id: "canvases",
          active: true,
          enableTabStrip: tabs.length > 1,
          children: tabs,
        },
      ],
    },
  };
}

/** Only layout and scoped logical canvas IDs are persisted, never document or device state. */
export function readDock(
  raw: string | null,
  canvases: Canvas[],
  compact = false,
): { model: Model; recovered: boolean } {
  if (!raw)
    return {
      model: Model.fromJson(defaultDock(canvases.slice(0, 1), compact)),
      recovered: false,
    };
  try {
    if (raw.length > 262144) throw Error("layout size");
    const saved = JSON.parse(raw);
    if (
      saved.version !== 1 ||
      !saved.layout ||
      typeof saved.layout !== "object"
    )
      throw Error("layout version");
    const ids = new Set<string>();
    let count = 0;
    const visit = (
      node: Record<string, unknown>,
      depth: number,
      parent?: string,
    ): Record<string, unknown> => {
      if (++count > 160 || depth > 8 || !node || typeof node !== "object")
        throw Error("layout depth");
      if (!["row", "tabset", "tab"].includes(String(node.type)))
        throw Error("layout node");
      if (
        (parent === "row" && node.type === "tab") ||
        (parent === "tabset" && node.type !== "tab")
      )
        throw Error("layout nesting");
      if (node.id !== undefined) {
        if (
          typeof node.id !== "string" ||
          !node.id ||
          node.id.length > 256 ||
          ids.has(node.id)
        )
          throw Error("layout id");
        ids.add(node.id);
      }
      if (
        node.weight !== undefined &&
        (typeof node.weight !== "number" ||
          !Number.isFinite(node.weight) ||
          node.weight <= 0 ||
          node.weight > 10000)
      )
        throw Error("layout weight");
      if (node.type === "tab") {
        if (node.component === "canvas") {
          const config = node.config as { canvasId?: unknown } | undefined;
          if (
            typeof config?.canvasId !== "string" ||
            !/^[a-zA-Z0-9_-]{1,128}$/.test(config.canvasId) ||
            node.id !== dockCanvasId(config.canvasId)
          )
            throw Error("canvas reference");
        } else if (
          !DOCK_TOOLS.includes(node.component as DockTool) ||
          node.id !== node.component
        )
          throw Error("unknown panel");
        return {
          type: "tab",
          id: node.id,
          component: node.component,
          name:
            typeof node.name === "string"
              ? node.name.slice(0, 500)
              : "이름 없는 보기",
          ...(node.component === "canvas"
            ? {
                config: {
                  canvasId: (node.config as { canvasId: string }).canvasId,
                },
              }
            : {}),
        };
      }
      if (!Array.isArray(node.children) || node.children.length > 64)
        throw Error("layout children");
      if (
        node.selected !== undefined &&
        (!Number.isInteger(node.selected) ||
          Number(node.selected) < -1 ||
          Number(node.selected) >= node.children.length)
      )
        throw Error("selected tab");
      return {
        type: node.type,
        ...(node.id ? { id: node.id } : {}),
        ...(node.weight ? { weight: node.weight } : {}),
        ...(node.type === "tabset"
          ? {
              selected: node.selected ?? 0,
              active: node.active === true,
              maximized: node.maximized === true,
            }
          : {}),
        children: node.children.map((child) =>
          visit(child, depth + 1, String(node.type)),
        ),
      };
    };
    const layout = visit(saved.layout, 0);
    if (saved.layout.type !== "row") throw Error("layout root");
    const defaults = defaultDock([], compact);
    // Keep only supported UI attributes; deserialized config cannot create a process or a new provider.
    const model = Model.fromJson({ global: defaults.global, layout });
    syncDockTabBars(model);
    return { model, recovered: false };
  } catch {
    return {
      model: Model.fromJson(defaultDock(canvases.slice(0, 1), compact)),
      recovered: true,
    };
  }
}

export function dockCanvases(model: Model): string[] {
  const ids: string[] = [];
  model.visitNodes((node) => {
    if (node instanceof TabNode && node.getComponent() === "canvas")
      ids.push(String(node.getConfig()?.canvasId));
  });
  return ids;
}

/** A lone canvas already has a document title; keep tab controls for real switching. */
export function syncDockTabBars(model: Model): void {
  const singleCanvas = dockCanvases(model).length === 1;
  const updates: { id: string; enabled: boolean }[] = [];
  model.visitNodes((node) => {
    if (!(node instanceof TabSetNode)) return;
    const children = node.getChildren();
    const child = children[0];
    const enabled = !(
      singleCanvas &&
      children.length === 1 &&
      child instanceof TabNode &&
      child.getComponent() === "canvas"
    );
    if (node.isEnableTabStrip() !== enabled)
      updates.push({ id: node.getId(), enabled });
  });
  for (const { id, enabled } of updates)
    model.doAction(
      Actions.updateNodeAttributes(id, { enableTabStrip: enabled }),
    );
}

/** Only newly opened tool groups get a modest initial size; saved sizes stay intact. */
export function sizeNewDockTool(
  model: Model,
  tool: DockTool,
  availableWidth: number,
): void {
  const group = model.getNodeById(tool)?.getParent();
  const row = group?.getParent();
  if (!(group instanceof TabSetNode) || !(row instanceof RowNode)) return;
  const siblings = row.getChildren();
  if (siblings.length < 2) return;
  const widths = siblings.map((node) =>
    node instanceof TabSetNode || node instanceof RowNode
      ? node.getWeight()
      : 0,
  );
  const index = siblings.indexOf(group);
  const otherWeight = widths.reduce(
    (sum, weight, current) => (current === index ? sum : sum + weight),
    0,
  );
  const fraction = Math.min(
    0.32,
    (tool === "explorer" ? 240 : 300) / Math.max(1, availableWidth),
  );
  if (!otherWeight || index < 0) return;
  widths[index] = (otherWeight * fraction) / (1 - fraction);
  model.doAction(Actions.adjustWeights(row.getId(), widths));
}

/** Model selection is synchronous; TabNode.isVisible is updated later by Layout. */
export function dockTabVisible(model: Model, id: string): boolean {
  const tab = model.getNodeById(id);
  if (!(tab instanceof TabNode)) return false;
  let group = tab.getParent();
  while (group && !(group instanceof TabSetNode)) group = group.getParent();
  if (!(group instanceof TabSetNode) || group.getSelectedNode() !== tab)
    return false;
  const maximized = model.getMaximizedTabset();
  return !maximized || maximized === group;
}
export function serializeDock(model: Model): string {
  return JSON.stringify({ version: 1, layout: model.toJson().layout });
}

export type EditorDockTargets = {
  presentationRequest: number;
  viewMenu: ReactNode;
  restoreTools?: () => void;
  toolVisible: (tool: DockTool) => boolean;
  header: HTMLElement;
  navigator?: HTMLElement;
  explorer: HTMLElement;
  layers: HTMLElement;
  inspector: HTMLElement;
  canvas: HTMLElement;
  visible: boolean;
  contextActive: boolean;
  onActivate: () => void;
  toggleTool: (tool: DockTool) => void;
  openTool: (tool: DockTool) => void;
  showCanvas: () => void;
};
