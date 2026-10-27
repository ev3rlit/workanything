import {
  Model,
  TabNode,
  TabSetNode,
  type IJsonModel,
  type IJsonTabNode,
} from "flexlayout-react";
import type { Canvas } from "./api";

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
const toolTab = (tool: DockTool): IJsonTabNode => ({
  type: "tab",
  id: tool,
  component: tool,
  name: DOCK_LABELS[tool],
});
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
      children: compact
        ? [
            {
              type: "tabset",
              id: "canvases",
              active: true,
              children: [...tabs, ...DOCK_TOOLS.map(toolTab)],
            },
          ]
        : [
            {
              type: "tabset",
              id: "navigation",
              weight: 18,
              children: [toolTab("explorer")],
            },
            {
              type: "tabset",
              id: "canvases",
              weight: 62,
              active: true,
              children: tabs,
            },
            {
              type: "tabset",
              id: "properties",
              weight: 20,
              children: [toolTab("inspector"), toolTab("layers")],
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
  header: HTMLElement;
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
