import { z } from "zod";
export { changedLines } from "../patch";
import { canonical } from "../model";
import type { FileProposal } from "../../projectFiles";
import { execute, compileEntry } from "../compute";

const samples = z
  .array(
    z
      .object({
        args: z.array(z.json()).max(32),
        want: z.json(),
      })
      .strict(),
  )
  .min(1)
  .max(16);
export type Sample = z.infer<typeof samples>[number];

export function parseTests(entry: string, source: string) {
  if (!/^[a-zA-Z_$][a-zA-Z_$0-9]{0,79}$/.test(entry))
    throw Error("함수 이름을 확인하세요.");
  if (new TextEncoder().encode(source).length > 32768)
    throw Error("입력은 32 KiB까지 가능합니다.");
  let rows;
  try {
    rows = samples.parse(JSON.parse(source));
  } catch {
    throw Error('테스트 1~16개를 입력하세요. 예시 [{"args":[2,3],"want":6}]');
  }
  return rows;
}
export function normalize(text: string, base: string) {
  const tail = base.includes("\r\n") ? "\r\n" : "\n";
  const prefix = base.startsWith("\uFEFF") ? "\uFEFF" : "";
  return prefix + text.replace(/^\uFEFF/, "").replace(/\r\n?|\n/g, tail);
}
export async function runTests(value: FileProposal, signal: AbortSignal) {
  const rows = parseTests(value.entry, value.tests);
  const { js, version } = await compileEntry(
    { localModule: value.text },
    signal,
  );
  const code = [
    "(inputs)=>{",
    "const exports = Object.create(null);",
    "const invoke = (()=>{",
    js,
    "return " + value.entry + ";",
    "})();",
    "const output = invoke(...JSON.parse(inputs.args));",
    "if (output && typeof output.then==='function') throw Error('동기 함수만 검사할 수 있습니다.');",
    "return [JSON.stringify(output, (_,v)=>{",
    "if(v===undefined || typeof v==='function'||typeof v==='symbol'||(typeof v==='number'&&!Number.isFinite(v))) throw Error('JSON 결과를 반환하세요.');",
    "return v;})];",
    "}",
  ].join("\n");
  const results = [];
  for (const row of rows) {
    signal.throwIfAborted();
    const [raw] = await execute(
      code,
      { args: JSON.stringify(row.args) },
      signal,
    );
    if (typeof raw !== "string") throw Error("함수 결과를 읽을 수 없습니다.");
    const actual: unknown = JSON.parse(raw);
    results.push({
      ...row,
      actual,
      passed: canonical(actual) === canonical(row.want),
    });
  }
  return { results, version };
}
