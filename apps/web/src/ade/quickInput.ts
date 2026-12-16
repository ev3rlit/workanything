import Papa from "papaparse";
import { scalarFunctions, seriesVariables } from "./math/vocabulary";
import type { CanvasObject } from "../document";
import { tableFromCsv } from "../dataObjects";
import { parameters, formulaSettings } from "./channels/contracts";
import { block, checkSize } from "./model";
import { IMAGE_INPUT_MAX_BYTES } from "../imageInput";

export type ValueKind =
  | "number"
  | "range"
  | "formula"
  | "plot"
  | "color"
  | "url"
  | "table"
  | "code"
  | "text"
  | "circle";
export type ValueInput = { kind: ValueKind; source: string };
const decimal = "[+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:[eE][+-]?\\d+)?";
const single = new RegExp("^" + decimal + "$");
const range = new RegExp("^(" + decimal + ")\\s*\\.\\.\\s*(" + decimal + ")$");
const mathWords = new Set<string>([...scalarFunctions, ...seriesVariables]);
export function recognize(source: string): ValueInput | undefined {
  const text = source.trim();
  if (!text || /[\r\n]/.test(text)) return;
  if (/^https?:\/\//i.test(text)) return { kind: "url", source: text };
  if (/^#[\da-f]{3}(?:[\da-f]{3})?$/i.test(text))
    return { kind: "color", source: text };
  const s = text.replaceAll("−", "-");
  if (single.test(s)) return { kind: "number", source: s };
  if (range.test(s)) return { kind: "range", source: s };
  if (/^y\s*=/i.test(s))
    return { kind: "plot", source: s.replace(/^y\s*=\s*/i, "") };
  if (/^f\s*\(\s*x\s*\)\s*=/i.test(s))
    return {
      kind: "formula",
      source: s.replace(/^f\s*\(\s*x\s*\)\s*=\s*/i, ""),
    };
  if (s.length > 500) return;
  const normalized = normalizeExpression(s);
  if (!/^[a-z0-9+*/^%(),.\s-]+$/.test(normalized)) return;
  const words = normalized.match(/[a-z]+/g);
  if (
    words?.length &&
    words.every((w) => mathWords.has(w)) &&
    (seriesVariables.some((v) => words.includes(v)) || normalized.includes("("))
  )
    return { kind: "formula", source: s };
}

function looksLikeTable(text: string) {
  if (!/[\r\n]/.test(text) || !/[,\t;]/.test(text.split(/[\r\n]/, 1)[0]))
    return false;
  // The same delimiter detector and quoted-field rules as tableFromCsv.
  // Preview a few rows before committing to a structured import.
  const { data, errors } = Papa.parse<string[]>(text, {
    preview: 6,
    skipEmptyLines: "greedy",
  });
  return (
    !errors.length &&
    data.length > 1 &&
    data[0].length > 1 &&
    data.every((row) => row.length === data[0].length)
  );
}
export function fromClipboard(source: string): ValueInput | undefined {
  const text = source.trim();
  if (!text) return;
  if (source.length > 990_000) return { kind: "text", source };
  if (
    /^(?:export\s+(?:default\s+)?)?(?:(?:async\s+)?function\s|(?:const|let|var|type|enum|interface|class|import|namespace|declare)\s)|^import\(|^(?:async\s+)?\([^)]*\)\s*=>|^console\.\w+\(/m.test(
      text,
    )
  )
    return { kind: "code", source };
  if (looksLikeTable(text)) return { kind: "table", source };
  return recognize(text) ?? { kind: "text", source };
}

function slider(input: ValueInput) {
  const parts = input.source.match(range);
  if (!parts) throw Error("0..100처럼 범위를 입력하세요.");
  const [min, max] = parts.slice(1).map(Number);
  const span = max - min;
  const integer =
    Number.isInteger(min) &&
    Number.isInteger(max) &&
    span >= 2 &&
    span <= 10000;
  const step = integer ? 1 : span / 100;
  const value = integer ? min + Math.round(span / 2) : min + span / 2;
  const p = parameters.safeParse({ min, max, step, value });
  if (!p.success) throw Error("왼쪽 값이 더 작은 범위를 입력하세요.");
  return p.data;
}
function numeric(text: string) {
  const value = Number(text);
  const [whole, exponent = "0"] = text.toLowerCase().split("e");
  const decimals = whole.split(".")[1]?.length ?? 0;
  const step = 10 ** (Number(exponent) - decimals);
  const min = value - 100 * step,
    max = value + 100 * step;
  const p = parameters.safeParse({ min, max, step, value });
  if (
    !p.success ||
    !Number.isFinite(step) ||
    (value === 0 && /[1-9]/.test(whole))
  )
    throw Error("표현할 수 있는 숫자 범위를 벗어났습니다.");
  return p.data;
}
const superscripts = "⁰¹²³⁴⁵⁶⁷⁸⁹";
export function normalizeExpression(s: string) {
  return s
    .replace(
      /[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g,
      (digits) =>
        "^" + Array.from(digits, (d) => superscripts.indexOf(d)).join(""),
    )
    .replaceAll("π", "pi")
    .replaceAll("×", "*")
    .replaceAll("÷", "/")
    .replaceAll("−", "-");
}
type Factory = (kind: string, x: number, y: number, z: number) => CanvasObject;
export async function createValue(
  input: ValueInput,
  create: Factory,
  z: number,
): Promise<CanvasObject> {
  const { kind, source } = input;
  checkSize(source);
  switch (kind) {
    case "number":
      return Object.assign(
        block(
          "parameter",
          0,
          0,
          z,
          { ...numeric(source), display: "number" },
          "숫자",
        ),
        { width: 178, height: 104 },
      );
    case "range":
      return block("parameter", 0, 0, z, slider(input), "슬라이더");
    case "plot":
    case "formula": {
      const formula = normalizeExpression(source);
      const plot = kind === "plot";
      try {
        const settings = formulaSettings.parse({
          formula,
          from: plot ? -5 : 0,
          to: plot ? 5 : 2,
        });
        const { series } = await import("./math/expression");
        series(
          formula,
          Array.from(
            { length: settings.count },
            (_, i) =>
              settings.from +
              ((settings.to - settings.from) * i) / (settings.count - 1),
          ),
          { a: 1, b: 0 },
        );
        const item = block(
          "formula",
          0,
          0,
          z,
          { ...settings, plot },
          plot ? "그래프" : "함수",
        );
        if (plot) Object.assign(item, { width: 392, height: 280 });
        return item;
      } catch {
        throw Error(
          "수식과 x 구간을 확인하세요. " + (plot ? "−5 ≤ x ≤ 5" : "0 ≤ x ≤ 2"),
        );
      }
    }
    case "circle":
    case "color": {
      const color =
        kind === "color"
          ? source.length === 4
            ? "#" +
              source
                .slice(1)
                .split("")
                .map((c) => c + c)
                .join("")
            : source
          : "#4575ea";
      const size = kind === "circle" ? 152 : 84;
      const object = create("shape", 0, 0, z);
      return {
        ...object,
        title: kind === "circle" ? "원" : color.toUpperCase(),
        color,
        width: size,
        height: size,
        data: { ...object.data, shape: "ellipse" },
      };
    }
    case "url": {
      let url: URL;
      try {
        url = new URL(source);
      } catch {
        throw Error("웹 주소를 확인하세요.");
      }
      if (
        !["https:", "http:"].includes(url.protocol) ||
        url.href.length > 8192 ||
        /\s/.test(source) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
      )
        throw Error(
          "계정 정보·쿼리·프래그먼트를 뺀 공개 웹 주소를 입력하세요.",
        );
      const item = create("browser", 0, 0, z);
      return {
        ...item,
        title: url.host,
        data: { ...item.data, browser: { publicUrl: url.href } },
      };
    }
    case "table": {
      const item = create("table", 0, 0, z);
      return {
        ...item,
        title: "표",
        data: {
          ...item.data,
          table: tableFromCsv(source),
          tablePreview: "values",
        },
      };
    }
    case "code": {
      const item = create("code", 0, 0, z);
      return {
        ...item,
        text: source,
        width: 504,
        height: 320,
        title: "index.ts",
        data: {
          ...item.data,
          codeReference: {
            namespace: "workanything.code-reference.v1",
            language: "typescript",
            file: "index.ts",
            repository: "",
            startLine: 1,
            endLine: source.split("\n").length,
          },
        },
      };
    }
    case "text":
      return { ...create("text", 0, 0, z), text: source };
  }
}

export async function clipboardImage(file: File, create: Factory, z: number) {
  if (
    !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
    file.size > IMAGE_INPUT_MAX_BYTES
  )
    throw Error("8MiB 이하 PNG·JPEG·WebP를 붙여넣으세요.");
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(Error("이미지를 읽지 못했습니다."));
    reader.readAsDataURL(file);
  });
  const item = create("image", 0, 0, z);
  return { ...item, data: { ...item.data, url: data } };
}
