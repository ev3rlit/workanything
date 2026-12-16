import nerdamer from "nerdamer";
import { expression } from "./expression";
import { vars, type Calculator } from "./settings";
export function algebra(p: Calculator) {
  const source = expression(p.formula).normalized;
  if (
    source.length > 300 ||
    /[%,]|\b(min|max|floor|round|ceil)\b/.test(source) ||
    /\^\s*\d{3}/.test(source)
  )
    throw Error("기호 계산에는 간단한 한 변수 식을 사용하세요.");
  const raw = nerdamer("diff(" + source + ",x)");
  const derivative = raw.toString();
  const primitive = nerdamer("integrate(" + source + ",x)");
  if (
    !("toTeX" in primitive) ||
    !("toTeX" in raw) ||
    typeof primitive.toTeX !== "function" ||
    typeof raw.toTeX !== "function"
  )
    throw Error("스칼라 기호식만 표시할 수 있습니다.");
  const integral = primitive.toString();
  const solved = !integral.includes("integrate(");
  const residual = solved
    ? nerdamer("simplify(diff(" + integral + ",x)-(" + source + "))").toString()
    : null;
  const f = expression(source),
    df = expression(derivative);
  const probes = Array.from({ length: 9 }, (_, i) => {
    const x = p.from + ((p.to - p.from) * (i + 1)) / 10;
    const h = Math.cbrt(Number.EPSILON) * Math.max(1, Math.abs(x));
    const at = (x: number) => f.value({ ...vars(p), x });
    const sampled = (at(x + h) - at(x - h)) / (2 * h),
      symbolic = df.value({ ...vars(p), x });
    return {
      x,
      sampled,
      symbolic,
      error: Math.abs(sampled - symbolic) / Math.max(1, Math.abs(symbolic)),
    };
  });
  return {
    derivative,
    tex: raw.toTeX(),
    integral: solved ? integral : null,
    integralTex: solved ? primitive.toTeX() : null,
    residual,
    probes,
    worst: Math.max(...probes.map((s) => s.error)),
  };
}
