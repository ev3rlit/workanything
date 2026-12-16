import {
  parse,
  type FunctionNode,
  type SymbolNode,
  type OperatorNode,
  type ConstantNode,
} from "mathjs/number";

import { scalarFunctions, seriesVariables } from "./vocabulary";
const variables = new Set([...seriesVariables, "y", "z", "c", "t"]);
const functions = new Set<string>(scalarFunctions);
const operators = new Set(["+", "-", "*", "/", "^", "%"]);
export type Vars = Record<string, number>;
// Whitelist a scalar subtree. Assignment, property access, containers, units,
// function definitions, parser state and imports are not part of the language.
export function expression(source: string) {
  if (
    !source.trim() ||
    source.length > 500 ||
    !/^[a-zA-Z0-9+*/^%(),.\s-]+$/.test(source)
  )
    throw Error("스칼라 수식을 확인하세요.");
  const tree = parse(source);
  let size = 0;
  tree.traverse((node, _path, parent) => {
    if (++size > 160) throw Error("수식이 너무 복잡합니다.");
    switch (node.type) {
      case "ConstantNode":
        if (!Number.isFinite((node as ConstantNode).value))
          throw Error("유한한 상수만 지원합니다.");
        return;
      case "ParenthesisNode":
        return;
      case "OperatorNode":
        if (!operators.has((node as OperatorNode).op))
          throw Error("지원하지 않는 연산자입니다.");
        return;
      case "FunctionNode": {
        const fn = node as FunctionNode;
        if (
          !functions.has(fn.fn.name) ||
          fn.fn.type !== "SymbolNode" ||
          fn.args.length > 8
        )
          throw Error("허용되지 않은 함수입니다.");
        return;
      }
      case "SymbolNode": {
        const name = (node as SymbolNode).name;
        if (
          variables.has(name) ||
          (parent?.type === "FunctionNode" && functions.has(name))
        )
          return;
        throw Error("알 수 없는 기호 · " + name);
      }
      default:
        throw Error("수식에 허용되지 않은 구문입니다.");
    }
  });
  const compiled = tree.compile();
  function value(vars: Vars) {
    const scope = new Map<string, number>();
    for (const [k, v] of Object.entries(vars)) {
      if (!variables.has(k) || k === "pi" || k === "e" || !Number.isFinite(v))
        throw Error("변수의 이름과 범위를 확인하세요.");
      scope.set(k, v);
    }
    const out = compiled.evaluate(scope);
    if (typeof out !== "number" || !Number.isFinite(out))
      throw Error("실수 범위에서 정의되지 않은 값입니다.");
    return out;
  }
  return { value, latex: tree.toTex(), normalized: tree.toString() };
}
export function series(source: string, values: number[], vars: Vars = {}) {
  if (values.length < 1 || values.length > 12000)
    throw Error("입력 자료는 1~12,000개가 필요합니다.");
  const math = expression(source);
  return values.map((x, n) => math.value({ ...vars, x, n }));
}
