import { describe, expect, it } from "vitest";
import { ade, block } from "./model";
import {
  createValue,
  recognize,
  fromClipboard,
  normalizeExpression,
} from "./quickInput";
import { frameNewWorkspace, openingCamera } from "./opening";
import { gameProject } from "./template";

const factory = (kind: string, x: number, y: number, z: number) => ({
  ...block("agent", x, y, z),
  kind,
  data: {},
});
const read = (s: string) => createValue(recognize(s)!, factory, 7);
describe("값으로 만드는 오브젝트", () => {
  it.each([
    ["-2.25", -2.25, 0.01],
    [".002", 0.002, 0.001],
    ["+3e-2", 0.03, 0.01],
    ["4.20", 4.2, 0.01],
    ["−23", -23, 1],
  ] as const)("숫자와 눈금 %s", async (text, value, step) => {
    const item = await read(text);
    expect(ade(item)).toMatchObject({
      display: "number",
      tool: "parameter",
      value,
      step,
    });
    expect(item.z).toBe(7);
  });
  it.each(["0..1", "-2..0", "-10.2 .. -3.6", "1e-5..2e-5", "−50..50"])(
    "범위 %s",
    async (text) => {
      const cfg = ade(await read(text))!;
      expect(Number(cfg.min)).toBeLessThan(Number(cfg.value));
      expect(Number(cfg.value)).toBeLessThan(Number(cfg.max));
      expect(Number(cfg.step)).toBeGreaterThan(0);
    },
  );
  it.each(["1..0", "0..0", "1e400", "1e-390", "-1e310 .. 1e310", "1..1e400"])(
    "유효하지 않은 입력 %s",
    async (s) => {
      await expect(read(s)).rejects.toThrow();
    },
  );
  it.each([
    "x²",
    "π × x",
    "2*x+1",
    "(x + a) / 2",
    "-x",
    "n % 10",
    "y=sin(2*pi*x)",
    "f(x)= x³ - x",
    "a + b",
    "cos(x)",
  ])("스칼라 식 %s", async (s) => {
    const data = ade(await read(s))!;
    expect(data.tool).toBe("formula");
    expect(data.plot).toBe(s.startsWith("y="));
    expect(data.formula).toEqual(
      normalizeExpression(s.split("=").at(-1)!.trim()),
    );
  });
  it.each([
    "y=x=1",
    "y=cos(",
    "y=1/(x-x)",
    "f(x)=import('no')",
    "y=window.location",
  ])("실행하거나 저장할 수 없는 식 %s", async (s) => {
    await expect(read(s)).rejects.toThrow(/수식/);
  });
  it("3자리 색상도 불투명한 원형 색으로 만든다", async () => {
    expect(await read(" #1bF ")).toMatchObject({
      kind: "shape",
      color: "#11bbFF",
      data: { shape: "ellipse" },
    });
  });
  it("주소는 계정, 쿼리, 프래그먼트 없이 저장한다", async () => {
    expect((await read("https://example.org/guide")).data).toEqual({
      browser: { publicUrl: "https://example.org/guide" },
    });
    for (const s of [
      "https://u:p@example.org",
      "https://a.co/?token=local",
      "https://x.co/#access",
      "https://",
    ])
      await expect(read(s)).rejects.toThrow();
    expect(recognize("javascript:alert(1)")).toBeUndefined();
  });
});
describe("붙여넣기", () => {
  it.each([
    "a note",
    "a short task,\n한 줄 추가",
    "Hello, world!\nNo columns",
    "a + note",
    "x axis",
    "x-ray",
    "a file name.ts",
    "x\nhello",
    "https://example.org/\n한 줄 더",
  ])("자연어와 원문 유지 %s", (text) => {
    expect(fromClipboard(text)).toEqual({ kind: "text", source: text });
  });
  it.each([
    "name,hp\r\nA,120",
    '"공격,방어",n\n1,2',
    "\ufeffx\ty\n 3\t 7",
    "x;y\n1;2",
  ])("인용 부호와 구분자 %s", async (s) => {
    const input = fromClipboard(s)!;
    expect(input.kind).toBe("table");
    const item = await createValue(input, factory, 3);
    expect(item.data.tablePreview).toBe("values");
  });
  it.each([
    "export const n: number=1;",
    "// note\nclass A {}",
    "function x(a:number,b:number){\nreturn a+b;\n}",
    "interface Vector { x:number; y:number }",
    "import {a,b} from 'local';\nconsole.log(a,b)",
  ])("코드는 그대로 둔다 %s", async (text) => {
    const item = await createValue(fromClipboard(text)!, factory, 1);
    expect(item).toMatchObject({
      kind: "code",
      text,
      data: {
        codeReference: {
          language: "typescript",
          endLine: text.split("\n").length,
        },
      },
    });
  });
});
describe("새 작업의 카메라", () => {
  it("레이아웃이 준비된 해당 문서에 한 번만 적용한다", () => {
    frameNewWorkspace("first", gameProject({ width: 800, height: 970 }));
    expect(openingCamera("another", 800, 900)).toBeUndefined();
    expect(openingCamera("first", 0, 0)).toBeUndefined();
    expect(openingCamera("first", 800, 900)!.zoom).toBeGreaterThan(0.42);
    expect(openingCamera("first", 800, 900)).toBeUndefined();
  });
  it("두 번째 요청이 비어 있으면 이전 요청을 재사용하지 않는다", () => {
    frameNewWorkspace("old", gameProject());
    frameNewWorkspace("empty", []);
    expect(openingCamera("old", 1440, 900)).toBeUndefined();
  });
});
