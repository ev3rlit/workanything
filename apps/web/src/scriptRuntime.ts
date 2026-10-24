import type { QuickJSWASMModule } from "quickjs-emscripten-core";
import type { CanvasObject } from "./document";

export const SCRIPT_LIMITS = {
  sourceBytes: 64 * 1024,
  inputBytes: 64 * 1024,
  outputBytes: 512 * 1024,
  nodes: 250,
  memoryBytes: 8 * 1024 * 1024,
  stackBytes: 128 * 1024,
  executionMs: 250,
  workerMs: 3000,
} as const;
export type ScriptInput = {
  id: string;
  label: string;
  type: "number" | "string" | "boolean" | "color" | "select";
  default: string | number | boolean;
  min?: number;
  max?: number;
  options?: string[];
};
export type ScriptSpec = {
  namespace: "workanything.script.v1";
  inputs: Record<string, ScriptInput>;
  values: Record<string, string | number | boolean>;
};
export type ScriptRequest = {
  source: string;
  inputs: Record<string, string | number | boolean>;
  width: number;
  height: number;
};
const bytes = (value: string) => new TextEncoder().encode(value).byteLength;
export function scriptInputs(
  spec: ScriptSpec,
): Record<string, string | number | boolean> {
  if (spec.namespace !== "workanything.script.v1")
    throw new Error("지원하지 않는 Script 형식입니다.");
  if (Object.keys(spec.inputs).length > 32)
    throw new Error("Script 입력은 최대 32개입니다.");
  const values: Record<string, string | number | boolean> = Object.create(null);
  for (const [id, input] of Object.entries(spec.inputs)) {
    if (
      !/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(id) ||
      ["prototype", "constructor", "__proto__"].includes(id) ||
      input.id !== id
    )
      throw new Error("입력 ID 형식을 확인하세요.");
    const value = Object.prototype.hasOwnProperty.call(spec.values, id)
      ? spec.values[id]
      : input.default;
    if (input.type === "number") {
      if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        (input.min !== undefined && value < input.min) ||
        (input.max !== undefined && value > input.max)
      )
        throw new Error(`${input.label}: 숫자 범위를 확인하세요.`);
    } else if (input.type === "boolean") {
      if (typeof value !== "boolean")
        throw new Error(`${input.label}: 불리언을 입력하세요.`);
    } else {
      if (typeof value !== "string" || value.length > 8192)
        throw new Error(`${input.label}: 문자열 길이를 확인하세요.`);
      if (
        input.type === "color" &&
        !/^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(value)
      )
        throw new Error(`${input.label}: HEX 색상을 입력하세요.`);
      if (input.type === "select" && !input.options?.includes(value))
        throw new Error(`${input.label}: 선택지에 없는 값입니다.`);
      if (!["string", "color", "select"].includes(input.type))
        throw new Error("지원하지 않는 입력 타입입니다.");
    }
    values[id] = value;
  }
  if (bytes(JSON.stringify(values)) > SCRIPT_LIMITS.inputBytes)
    throw new Error("Script 입력 크기 제한을 초과했습니다.");
  return values;
}

/** The interpreter has no host callbacks: no DOM, network, filesystem or credentials. */
export function runScript(
  module: QuickJSWASMModule,
  request: ScriptRequest,
): unknown[] {
  if (bytes(request.source) > SCRIPT_LIMITS.sourceBytes)
    throw new Error("Script 원문은 최대 64KiB입니다.");
  const context = JSON.stringify({
    inputs: request.inputs,
    canvas: { width: request.width, height: request.height },
  });
  if (bytes(context) > SCRIPT_LIMITS.inputBytes)
    throw new Error("Script 입력 크기 제한을 초과했습니다.");
  const runtime = module.newRuntime();
  runtime.setMemoryLimit(SCRIPT_LIMITS.memoryBytes);
  runtime.setMaxStackSize(SCRIPT_LIMITS.stackBytes);
  const deadline = performance.now() + SCRIPT_LIMITS.executionMs;
  runtime.setInterruptHandler(() => performance.now() > deadline);
  const vm = runtime.newContext();
  try {
    const result = vm.evalCode(
      `"use strict";
      delete globalThis.Date;
      Math.random = () => { throw new Error("비결정적 난수 대신 명시적 입력을 사용하세요."); };
      Object.freeze(Math);
      const context = JSON.parse(${JSON.stringify(context)});
      const generate = (${request.source});
      if (typeof generate !== "function") throw new Error("입력으로부터 노드 배열을 반환하는 함수를 작성하세요.");
      const output = generate(context.inputs, context.canvas);
      if (!Array.isArray(output)) throw new Error("반환값은 노드 배열이어야 합니다. 비동기 함수는 지원하지 않습니다.");
      if (output.length > ${SCRIPT_LIMITS.nodes}) throw new Error("생성 결과는 최대 ${SCRIPT_LIMITS.nodes}개입니다.");
      JSON.stringify(output);
    `,
      "canvas-script.js",
    );
    if (result.error) {
      const error = vm.dump(result.error) as {
        message?: string;
        name?: string;
      };
      result.error.dispose();
      throw new Error(error.message ?? error.name ?? "Script 실행 실패");
    }
    const serialized = vm.getString(result.value);
    result.value.dispose();
    if (bytes(serialized) > SCRIPT_LIMITS.outputBytes)
      throw new Error("Script 결과는 최대 512KiB입니다.");
    return JSON.parse(serialized) as unknown[];
  } finally {
    vm.dispose();
    runtime.dispose();
  }
}

/** Only drawable data is admitted. Generated nodes cannot start sessions or plugins. */
export function scriptObjects(
  root: CanvasObject,
  output: unknown[],
): CanvasObject[] {
  if (output.length > SCRIPT_LIMITS.nodes)
    throw new Error("생성 노드 수 제한을 초과했습니다.");
  const ids = new Set<string>();
  const nodes = output.map((value, index) => {
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error("생성 노드 형식을 확인하세요.");
    const item = value as Record<string, unknown>,
      id = String(item.id ?? index);
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id) || ids.has(id))
      throw new Error("생성 노드 ID가 중복되거나 유효하지 않습니다.");
    ids.add(id);
    const kind = String(item.kind ?? "shape");
    if (!["frame", "text", "shape", "path", "sticky", "emoji"].includes(kind))
      throw new Error(`Script에서 생성할 수 없는 종류: ${kind}`);
    const finite = (key: string, fallback: number) => {
      const n = item[key] ?? fallback;
      if (typeof n !== "number" || !Number.isFinite(n) || Math.abs(n) > 100000)
        throw new Error(`생성 노드 ${key} 범위 오류`);
      return n;
    };
    const width = finite("width", 120),
      height = finite("height", 80);
    if (width < 1 || height < 1)
      throw new Error("생성 노드 크기는 1 이상이어야 합니다.");
    const text = String(item.text ?? ""),
      title = String(item.title ?? kind);
    if (text.length > 16384 || title.length > 256)
      throw new Error("생성 노드 문자열 제한을 초과했습니다.");
    // The renderer accepts style/path data only, not imported CSS, assets,
    // hidden runtime references, components or recursively generated scripts.
    const raw =
      item.data && typeof item.data === "object" && !Array.isArray(item.data)
        ? (item.data as Record<string, unknown>)
        : {};
    const design =
      raw.design && typeof raw.design === "object" && !Array.isArray(raw.design)
        ? (raw.design as Record<string, unknown>)
        : {};
    const safeDesign: Record<string, unknown> = {};
    const color = (value: unknown) => {
      if (
        typeof value !== "string" ||
        !/^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(value)
      )
        throw new Error("생성 노드 색상은 HEX 형식이어야 합니다.");
      return value;
    };
    const number = (value: unknown, low: number, high: number) => {
      if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        value < low ||
        value > high
      )
        throw new Error("생성 스타일 숫자 범위를 확인하세요.");
      return value;
    };
    const allowed = new Set([
      "opacity",
      "radius",
      "foreground",
      "typography",
      "path",
    ]);
    if (Object.keys(design).some((key) => !allowed.has(key)))
      throw new Error(
        "Script 스타일은 opacity·radius·foreground·typography·path를 지원합니다. 이미지·효과·실행 참조는 생성할 수 없습니다.",
      );
    if (design.opacity !== undefined)
      safeDesign.opacity = number(design.opacity, 0, 1);
    if (design.radius !== undefined)
      safeDesign.radius = number(design.radius, 0, 10000);
    if (design.foreground !== undefined)
      safeDesign.foreground = color(design.foreground);
    if (design.typography) {
      const type = design.typography as Record<string, unknown>,
        font: Record<string, unknown> = {};
      if (type.size !== undefined) font.size = number(type.size, 1, 512);
      if (type.weight !== undefined)
        font.weight = number(type.weight, 100, 900);
      if (type.lineHeight !== undefined)
        font.lineHeight = number(type.lineHeight, 0.1, 10);
      if (type.align !== undefined) {
        if (!["left", "center", "right"].includes(String(type.align)))
          throw new Error("텍스트 정렬을 확인하세요.");
        font.align = type.align;
      }
      if (type.family !== undefined) {
        if (
          !["sans-serif", "serif", "monospace", "system-ui"].includes(
            String(type.family),
          )
        )
          throw new Error("Script 폰트는 기본 글꼴 계열을 사용하세요.");
        font.family = type.family;
      }
      safeDesign.typography = font;
    }
    if (design.path) {
      const pathD = (design.path as Record<string, unknown>).pathD;
      if (
        typeof pathD !== "string" ||
        pathD.length > 65536 ||
        !/^[MmZzLlHhVvCcSsQqTtAaEe0-9+.,\s-]*$/.test(pathD)
      )
        throw new Error("Script 경로 형식을 확인하세요.");
      safeDesign.path = { pathD };
    }
    const node: CanvasObject = {
      id: `${root.id}/${id}`,
      kind,
      title,
      text,
      x: root.x + finite("x", 0),
      y: root.y + finite("y", 0),
      width,
      height,
      z: finite("z", index),
      color: color(item.color ?? "#e8efff"),
      contentVersion: 1,
      data: {
        design: safeDesign,
        ...(raw.shape === "ellipse" ? { shape: "ellipse" } : {}),
      },
      parentId: item.parentId ? `${root.id}/${String(item.parentId)}` : root.id,
    };
    return node;
  });
  const lookup = new Map(nodes.map((node) => [node.id, node]));
  for (const node of nodes) {
    let parent = node.parentId;
    const visited = new Set([node.id]);
    while (parent && parent !== root.id) {
      if (visited.has(parent) || !lookup.has(parent) || visited.size > 32)
        throw new Error(
          "생성 노드 부모가 누락·순환하거나 깊이 32를 초과합니다.",
        );
      visited.add(parent);
      parent = lookup.get(parent)?.parentId;
    }
  }
  return nodes;
}
