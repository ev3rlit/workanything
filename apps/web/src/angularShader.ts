import type { Paint } from "./design";
import { stopsOf, type RGBA } from "./paint";

function floatLiteral(value: number): string {
  if (!Number.isFinite(value))
    throw new Error("Angular의 중심·반경·각도는 유한한 숫자여야 합니다.");
  const literal = String(value);
  // GLSL ES does not implicitly convert an int operand in float arithmetic.
  // Keep fractional/exponent precision; integer values still need a float token.
  return /[.eE]/.test(literal) ? literal : `${literal}.0`;
}

/** The same generated Angular source is compiled by the GPU worker. */
export function angularShaderBody(
  paint: Paint,
  colors: Record<string, RGBA>,
): string {
  const stops = stopsOf(paint);
  if (!stops.length) throw new Error("그라디언트 색상점이 없습니다.");
  const color = (id: string) => {
    const c = colors[id];
    return `vec4(${c.map((v) => Number(v).toFixed(6)).join(",")})`;
  };
  let code = `color=${color(stops[0].id)};`;
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1],
      b = stops[i];
    code += `color=mix(color,${color(b.id)},clamp((t-${a.offset.toFixed(6)})/${Math.max(0.000001, b.offset - a.offset).toFixed(6)},0.0,1.0));`;
  }
  return `void mainImage(out vec4 color, in vec2 coord){ vec2 p=(coord/u_resolution-vec2(${floatLiteral((paint.cx ?? 50) / 100)},${floatLiteral((paint.cy ?? 50) / 100)}))/vec2(${floatLiteral(Math.max(0.0001, (paint.rx ?? 50) / 100))},${floatLiteral(Math.max(0.0001, (paint.ry ?? 50) / 100))}); float t=fract(atan(p.y,p.x)/6.28318530718+0.25-(${floatLiteral((paint.angle ?? 0) / 360)})); ${code} }`;
}
