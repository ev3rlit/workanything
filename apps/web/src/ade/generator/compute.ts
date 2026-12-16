import {
  experienceCurve,
  readTool,
  type ToolSpec,
} from "@workanything/ade-sdk/tool";
import { Color, SRGBColorSpace } from "three";
import { series } from "../math/expression";
import {
  validateSheet,
  values as numbers,
  type Sheet,
} from "../workflow/sheet";

export type Output = {
  sheet: Sheet;
  samples?: number[];
  last?: number;
  colors?: string[];
  description?: string;
};
export function binomial(n: number, p: number) {
  if (
    !Number.isInteger(n) ||
    n < 1 ||
    n > 500 ||
    p < 0 ||
    p > 1 ||
    !Number.isFinite(p)
  )
    throw Error("잘못된 확률");
  let coefficients = 0;
  return Array.from({ length: n + 1 }, (_, i) => {
    if (i) coefficients += Math.log(n - i + 1) - Math.log(i);
    if (p === 1 || p === 0) return Number(i === n * p);
    return Math.exp(coefficients + i * Math.log(p) + (n - i) * Math.log1p(-p));
  });
}
export function harmonies(
  color: string,
  lightness: number,
  count: number,
  spread: number,
) {
  const rgb = new Color(color);
  const hsl = rgb.getHSL({ h: 0, s: 0, l: 0 }, SRGBColorSpace);
  return Array.from({ length: count }, (_, i) => {
    const ratio = i / (count - 1);
    if (i === 0) return color.toLowerCase();
    const hue = hsl.h + (spread / 360) * (spread === 360 ? i / count : ratio);
    return (
      "#" +
      new Color()
        .setHSL(
          hue,
          hsl.s,
          Math.min(0.94, Math.max(0.06, lightness + (ratio - 0.5) * 0.42)),
          SRGBColorSpace,
        )
        .getHexString(SRGBColorSpace)
    );
  });
}
export function compute(
  value: ToolSpec,
  source?: { x?: number[]; sheet?: Sheet; column?: string },
): Output {
  const spec = readTool(value),
    n = spec.values as Record<string, number>;
  function build(
    columns: string[],
    rows: Sheet["rows"],
    index?: number,
  ): Output {
    const sheet = validateSheet({ columns, rows });
    if (index === undefined) return { sheet };
    const samples = numbers(sheet, columns[index]);
    return { sheet, samples, last: samples.at(-1) };
  }
  switch (spec.kind) {
    case "experience": {
      const curve = experienceCurve(spec as ToolSpec<"experience">);
      return build(
        ["level", "required", "total"],
        curve.map((row) => [row.level, row.required, row.total]),
        1,
      );
    }
    case "easing": {
      const count = Math.max(1, Math.round(n.fps * n.seconds));
      const rows = Array.from({ length: count + 1 }, (_, i) => {
        const t = i / count;
        const position =
          t * t * (3 - 2 * t) +
          t * (t - 1) * ((t - 1) * n.startSlope + t * n.endSlope);
        return [i, n.seconds * t, position];
      });
      return build(["frame", "time", "position"], rows, 2);
    }
    case "probability": {
      const mass = binomial(n.attempts, n.chance);
      const last = Math.min(
        1,
        mass.slice(n.minimum).reduce((a, b) => a + b, 0),
      );
      return {
        ...build(
          ["successes", "probability"],
          mass.map((p, i) => [i, p]),
          1,
        ),
        last,
      };
    }
    case "items": {
      let state = n.seed;
      const random = () => {
        state = (state * 16807) % 2147483647;
        return state / 2147483647;
      };
      const names = ["이슬", "은하", "반딧불", "별", "바람", "눈꽃"];
      const rows = Array.from({ length: n.count }, (_, i) => {
        const roll = random(),
          grade = roll < 0.04 ? 3 : roll < 0.24 ? 2 : 1;
        const name =
          names[Math.floor(random() * names.length)] +
          " " +
          ["꽃잎", "구슬", "열매"][Math.floor(random() * 3)];
        const power = Math.round(n.level * grade * (8 + 4 * random()));
        return [n.seed + "-" + (i + 1), name, n.level, grade, power];
      });
      return build(["id", "name", "level", "grade", "power"], rows, 4);
    }
    case "formula": {
      const x = Array.from(
        { length: n.count },
        (_, i) => n.from + ((n.to - n.from) * i) / (n.count - 1),
      );
      const y = series(spec.expression ?? "a*sin(x)+b", x, { a: n.a, b: n.b });
      return build(
        ["x", "y"],
        x.map((v, i) => [v, y[i]]),
        1,
      );
    }
    case "conversion": {
      const arr =
        source?.x ??
        (source?.sheet
          ? numbers(source.sheet, source.column || source.sheet.columns[0])
          : undefined);
      if (!arr) throw Error("숫자 열이나 수열을 연결하세요.");
      if (arr.length > 1000)
        throw Error("표로 변환할 수 있는 입력은 1,000행까지입니다.");
      return build(
        ["input", "value"],
        arr.map((x) => [x, x * n.scale + n.offset]),
        1,
      );
    }
    case "palette": {
      const colors = harmonies(
        spec.color ?? "#2559d6",
        n.lightness,
        n.count,
        n.spread,
      );
      return {
        ...build(
          ["index", "hex"],
          colors.map((color, i) => [i, color]),
        ),
        colors,
      };
    }
    case "sprites": {
      const rows = Array.from({ length: n.columns * n.rows }, (_, i) => [
        i,
        Math.floor(i / n.columns),
        i % n.columns,
        i / n.fps,
      ]);
      return build(["frame", "row", "column", "time"], rows);
    }
    case "manager": {
      if (!source?.sheet) throw Error("관리할 표를 선택하세요.");
      return { sheet: validateSheet(source.sheet) };
    }
  }
}
