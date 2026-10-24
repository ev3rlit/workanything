import { createSpecStreamCompiler } from "@json-render/core";
import {
  UI_LIMITS,
  validateScreen,
  type UiScreen,
  type UiSpec,
} from "./progressiveUi";

export type UiChunk = {
  runId: string;
  seq: number;
  receivedAt?: number;
  text: string;
  capability?: "patch-stream" | "final-only";
  done?: boolean;
  error?: string;
};
export type UiStreamEvent = {
  seq: number;
  receivedAt: number;
  appliedAt: number;
  elements: number;
  patches: number;
};

/** Framing/limits belong to the product; actual SpecStream compilation belongs to json-render. */
export class UiStreamRun {
  readonly events: UiStreamEvent[] = [];
  readonly errors: string[] = [];
  screen: UiScreen;
  status: "streaming" | "ready" | "canceled" | "error" = "streaming";
  capability: "patch-stream" | "final-only";
  private compiler = createSpecStreamCompiler<UiSpec>();
  private decoder = new TextDecoder("utf-8", { fatal: true });
  private buffer = "";
  private size = 0;
  private sequence = 0;
  private seen = new Map<number, string>();
  private byteChunks = new Map<number, Uint8Array>();
  constructor(
    readonly runId: string,
    baseline: UiScreen,
    capability: "patch-stream" | "final-only" = "patch-stream",
  ) {
    this.screen = {
      ...structuredClone(baseline),
      ui: { root: "", elements: {} },
      interactions: {},
    };
    this.capability = capability;
  }
  cancel() {
    if (this.status === "streaming") this.status = "canceled";
  }
  private fail(message: string) {
    this.errors.push(message);
    this.status = "error";
  }
  receiveBytes(
    runId: string,
    seq: number,
    bytes: Uint8Array,
    done = false,
    receivedAt = Date.now(),
  ) {
    // Reject obsolete/duplicate envelopes before touching the stateful UTF-8 decoder.
    if (runId !== this.runId || this.status !== "streaming") return false;
    const previous = this.byteChunks.get(seq);
    if (previous) {
      if (
        previous.length !== bytes.length ||
        previous.some((byte, index) => byte !== bytes[index])
      )
        this.fail("같은 순번의 스트림 내용이 바뀌었습니다.");
      return false;
    }
    if (seq !== this.sequence + 1 || !Number.isSafeInteger(seq)) {
      this.fail(
        "스트림 순번이 누락되거나 역순입니다. 새 실행으로 다시 시도하세요.",
      );
      return false;
    }
    this.byteChunks.set(seq, bytes.slice());
    try {
      return this.receive({
        runId,
        seq,
        text: this.decoder.decode(bytes, { stream: !done }),
        done,
        receivedAt,
      });
    } catch {
      this.fail(
        "UTF-8 문자를 읽을 수 없습니다. 마지막 정상 초안을 보존했습니다.",
      );
      return false;
    }
  }
  receive(chunk: UiChunk): boolean {
    if (chunk.runId !== this.runId || this.status !== "streaming") return false;
    if (!Number.isSafeInteger(chunk.seq) || chunk.seq < 1) {
      this.fail("스트림 순번이 유효하지 않습니다.");
      return false;
    }
    if (this.seen.has(chunk.seq)) {
      if (this.seen.get(chunk.seq) !== chunk.text)
        this.fail("같은 순번의 스트림 내용이 바뀌었습니다.");
      return false;
    }
    if (chunk.seq !== this.sequence + 1) {
      this.fail(
        "스트림 순번이 누락되거나 역순입니다. 새 실행으로 다시 시도하세요.",
      );
      return false;
    }
    this.seen.set(chunk.seq, chunk.text);
    this.sequence = chunk.seq;
    if (chunk.error) {
      this.fail(chunk.error);
      return false;
    }
    if (chunk.capability && chunk.capability !== this.capability) {
      if (chunk.seq === 1 && !chunk.text && chunk.capability === "final-only")
        this.capability = chunk.capability;
      else {
        this.fail("연결의 스트림 capability가 바뀌었습니다.");
        return false;
      }
    }
    this.size += new TextEncoder().encode(chunk.text).length;
    if (this.size > UI_LIMITS.bytes) {
      this.fail("스트림 크기 제한을 초과했습니다.");
      return false;
    }
    this.buffer += chunk.text;
    const receivedAt = chunk.receivedAt ?? Date.now();
    let patches = 0;
    try {
      if (this.capability === "final-only") {
        if (!chunk.done) return false;
        const candidate = JSON.parse(this.buffer);
        const ui = candidate.ui ?? candidate;
        const screen = { ...this.screen, ui };
        const errors = validateScreen(screen);
        if (errors.length) throw Error(errors.join("\n"));
        this.screen = screen;
        patches = 1;
        this.buffer = "";
      } else {
        let newline: number;
        while ((newline = this.buffer.indexOf("\n")) !== -1) {
          const line = this.buffer.slice(0, newline).trim();
          this.buffer = this.buffer.slice(newline + 1);
          if (line) {
            this.patch(line);
            patches++;
          }
        }
        if (chunk.done && this.buffer.trim()) {
          this.patch(this.buffer.trim());
          patches++;
          this.buffer = "";
        }
      }
      if (patches)
        this.events.push({
          seq: chunk.seq,
          receivedAt,
          appliedAt: Date.now(),
          elements: Object.keys(this.screen.ui.elements).length,
          patches,
        });
      if (chunk.done) {
        const errors = validateScreen(this.screen);
        if (errors.length) throw Error(errors.join("\n"));
        this.status = "ready";
      }
      return patches > 0;
    } catch (error) {
      this.fail(
        error instanceof Error ? error.message : "스트림을 해석할 수 없습니다.",
      );
      return false;
    }
  }
  private patch(line: string) {
    const operation = JSON.parse(line);
    if (!operation || typeof operation !== "object" || Array.isArray(operation))
      throw Error("JSONL 한 줄에는 패치 객체가 필요합니다.");
    if (
      !["add", "replace", "remove", "move", "copy", "test"].includes(
        operation.op,
      )
    )
      throw Error("지원하지 않는 패치 연산입니다.");
    const safePath = (value: unknown) =>
      typeof value === "string" &&
      /^\/(root|elements)(\/|$)/.test(value) &&
      !value
        .split("/")
        .some((part) =>
          ["__proto__", "prototype", "constructor"].includes(
            part.replace(/~1/g, "/").replace(/~0/g, "~"),
          ),
        );
    if (
      !safePath(operation.path) ||
      (operation.from !== undefined && !safePath(operation.from))
    )
      throw Error("UI Spec 밖의 패치는 허용하지 않습니다.");
    const inspect = (value: unknown, depth = 0): void => {
      if (depth > UI_LIMITS.depth)
        throw Error("패치 깊이 제한을 초과했습니다.");
      if (value && typeof value === "object")
        for (const [key, child] of Object.entries(value)) {
          if (["__proto__", "prototype", "constructor"].includes(key))
            throw Error("안전하지 않은 패치 필드입니다.");
          inspect(child, depth + 1);
        }
    };
    inspect(operation.value);
    const { result, newPatches } = this.compiler.push(line + "\n");
    if (newPatches.length !== 1)
      throw Error("SpecStream 패치를 적용할 수 없습니다.");
    const ui = structuredClone(result);
    if (!ui.elements) ui.elements = {};
    const candidate = { ...this.screen, ui } as UiScreen;
    // Missing refs and required props may arrive later; forbidden data never enters the draft.
    const errors = validateScreen(candidate, { partial: true });
    if (errors.length) throw Error(errors.join("\n"));
    this.screen = candidate;
  }
}

export const UI_STREAM_PROMPT = `출력은 설명과 코드펜스 없이 JSONL SpecStream 패치만 작성하세요. /root와 /elements/{안정적인ID}에 add/replace/remove를 사용하세요. 각 요소는 {type,props,children:[]}입니다. 부모를 먼저 쓰고 참조하는 자식을 이어서 작성하세요. 임의 HTML/JavaScript/CSS/URL/도구 호출은 금지합니다. 허용 컴포넌트: Stack(direction:vertical|horizontal,gap:0..96,padding:0..96), Grid(columns:1..12,gap,padding), Heading(text,level:1|2|3), Text(text,muted:boolean), Card(title,description), Separator, Button(label,variant:default|secondary|outline|destructive|ghost), Input/Textarea(name,label,placeholder,value), Select(name,label,options:string[],value), Checkbox(name,label,checked:boolean), Badge(text,variant), Table(columns:string[],rows:string[][]), Tabs(tabs:string[],value), Dialog(title,description), Skeleton(height), Image(assetId:기존 이미지 ID,fit:cover|contain,alt). 모든 요소는 props.style과 props.responsive를 선택적으로 지원합니다. style은 검증된 크기·정렬·간격·색상·타이포 속성만 사용하고, responsive는 xs(360), sm(480), md(768), lg(1024)에서 덮어쓸 style입니다. 예: style:{flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:12}, responsive:{md:{columns:3}}. CSS 원문·className·URL은 사용하지 마세요. Image는 이미 제공된 assetId만 참조합니다. props에는 제시한 필드만 사용하세요. text/label/name 등 필수 문구는 문자열입니다. root는 요소 ID 문자열입니다. 모든 참조를 마지막에 완성하세요. 예: {"op":"add","path":"/root","value":"layout"}\n{"op":"add","path":"/elements/layout","value":{"type":"Stack","props":{"direction":"vertical","gap":16,"padding":24},"children":["title"]}}\n{"op":"add","path":"/elements/title","value":{"type":"Heading","props":{"text":"작업 목록","level":1},"children":[]}}`;
