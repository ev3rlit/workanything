import { beforeAll, describe, expect, it } from "vitest";
import {
  newQuickJSWASMModuleFromVariant,
  type QuickJSWASMModule,
} from "quickjs-emscripten-core";
import release from "@jitl/quickjs-wasmfile-release-sync";
import {
  runScript,
  scriptInputs,
  scriptObjects,
  type ScriptRequest,
} from "../src/scriptRuntime";
import type { CanvasObject } from "../src/document";

let module: QuickJSWASMModule;
beforeAll(async () => {
  module = await newQuickJSWASMModuleFromVariant(release);
});
const request = (source: string): ScriptRequest => ({
  source,
  inputs: { count: 3, label: "한글😀" },
  width: 500,
  height: 300,
});
const root: CanvasObject = {
  id: "root",
  kind: "script",
  title: "Script",
  text: "",
  x: 10,
  y: 20,
  width: 500,
  height: 300,
  z: 1,
  color: "#ffffff",
  data: {},
  contentVersion: 1,
};
describe("실제 QuickJS WASM 생성기", () => {
  it("같은 명시적 입력에서 같은 결과를 만들고 원문과 생성 결과를 분리한다", () => {
    const source =
      '(input,canvas)=>Array.from({length:input.count},(_,i)=>({id:"n"+i,kind:"text",x:i*10,y:0,width:100,height:30,text:input.label+canvas.width,color:"#ffffff"}))';
    const first = runScript(module, request(source)),
      second = runScript(module, request(source));
    expect(first).toEqual(second);
    expect(first).toHaveLength(3);
    const nodes = scriptObjects(root, first);
    expect(nodes[2].x).toBe(30);
    expect(nodes[0].text).toBe("한글😀500");
    expect(root.text).toBe("");
    expect(nodes[0].id).toBe("root/n0");
  });
  it("DOM·네트워크·파일·시각·랜덤·비동기 결과와 중간 실패를 허용하지 않는다", () => {
    expect(
      runScript(
        module,
        request(
          '()=>[{text:[typeof document,typeof fetch,typeof process,typeof Date].join(",")}]',
        ),
      ),
    ).toEqual([{ text: "undefined,undefined,undefined,undefined" }]);
    expect(() =>
      runScript(module, request("()=>[{text:Math.random()}]")),
    ).toThrow();
    expect(() => runScript(module, request("async()=>[]"))).toThrow(/비동기/);
    expect(() =>
      runScript(
        module,
        request(
          '()=>{const result=[{id:"partial"}];throw Error("failed");return result;}',
        ),
      ),
    ).toThrow("failed");
    expect(() =>
      runScript(module, request("()=>new Array(251).fill({})")),
    ).toThrow(/250/);
  });
  it("실제 무한 루프·메모리 과다·재귀를 제한하고 다음 실행은 복구된다", () => {
    expect(() => runScript(module, request("()=>{while(true){} }"))).toThrow(
      /interrupted/i,
    );
    expect(() =>
      runScript(module, request('()=>[{text:"x".repeat(64*1024*1024)}]')),
    ).toThrow(/memory|alloc/i);
    expect(() =>
      runScript(
        module,
        request(
          "()=>{function recurse(){return recurse()+1;} return [{text:recurse()}];}",
        ),
      ),
    ).toThrow(/stack/i);
    expect(runScript(module, request("()=>[]"))).toEqual([]);
  });
  it("typed 입력과 생성물의 실행종류·외부CSS·부모순환을 검증한다", () => {
    expect(
      scriptInputs({
        namespace: "workanything.script.v1",
        inputs: {
          show: { id: "show", label: "표시", type: "boolean", default: true },
        },
        values: {},
      }),
    ).toEqual({ show: true });
    expect(() =>
      scriptInputs({
        namespace: "workanything.script.v1",
        inputs: {
          n: {
            id: "n",
            label: "수",
            type: "number",
            default: 1,
            min: 0,
            max: 4,
          },
        },
        values: { n: 5 },
      }),
    ).toThrow(/범위/);
    expect(() => scriptObjects(root, [{ kind: "terminal" }])).toThrow(/종류/);
    expect(() =>
      scriptObjects(root, [{ color: "url(https://example.invalid)" }]),
    ).toThrow(/HEX/);
    expect(() =>
      scriptObjects(root, [
        {
          data: {
            design: {
              fills: { x: { type: "image", url: "/api/assets/private" } },
            },
          },
        },
      ]),
    ).toThrow(/스타일/);
    expect(() =>
      scriptObjects(root, [
        { id: "a", parentId: "b" },
        { id: "b", parentId: "a" },
      ]),
    ).toThrow(/순환/);
  });
});
