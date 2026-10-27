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
export type UiOutputEnvelope = Readonly<{
  kind: "undecided" | "plain" | "json" | "jsonl";
  /** Only an actual closing delimiter sets this; it does not mark the run ready. */
  closed: boolean;
}>;
export type UiStreamOptions = {
  /** Partial requests start from the reviewed UI; this does not create received events. */
  initialUi?: boolean;
  allowScreenMetadata?: boolean;
  validateComplete?: (screen: UiScreen) => string[];
};
type UiTransportSpec = UiSpec &
  Pick<UiScreen, "theme" | "design" | "viewport" | "images">;
const metadataKeys = ["theme", "design", "viewport", "images"] as const;
const trimEnvelopeWhitespace = (value: string) =>
  value.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "");

/** Framing/limits belong to the product; actual SpecStream compilation belongs to json-render. */
export class UiStreamRun {
  readonly events: UiStreamEvent[] = [];
  readonly errors: string[] = [];
  screen: UiScreen;
  status: "streaming" | "ready" | "canceled" | "error" = "streaming";
  capability: "patch-stream" | "final-only";
  private compiler = createSpecStreamCompiler<UiTransportSpec>();
  // Keep a BOM in the decoder output so exactly one boundary BOM is handled
  // in the same way for string chunks and arbitrarily split byte chunks.
  private decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  private buffer = "";
  private finalContent = "";
  private firstText = true;
  private envelopeKind: UiOutputEnvelope["kind"] = "undecided";
  private fenceClosed = false;
  private size = 0;
  private sequence = 0;
  private seen = new Map<number, string>();
  private byteChunks = new Map<number, Uint8Array>();
  constructor(
    readonly runId: string,
    baseline: UiScreen,
    capability: "patch-stream" | "final-only" = "patch-stream",
    private readonly options: UiStreamOptions = {},
  ) {
    this.screen = {
      ...structuredClone(baseline),
      ui: options.initialUi
        ? structuredClone(baseline.ui)
        : { root: "", elements: {} },
      interactions: structuredClone(baseline.interactions),
    };
    this.capability = capability;
    this.compiler.reset({
      ...(options.initialUi ? structuredClone(baseline.ui) : {}),
      ...(options.allowScreenMetadata
        ? Object.fromEntries(
            metadataKeys
              .filter((key) => baseline[key] !== undefined)
              .map((key) => [key, structuredClone(baseline[key])]),
          )
        : {}),
    });
  }
  get envelope(): UiOutputEnvelope {
    return Object.freeze({ kind: this.envelopeKind, closed: this.fenceClosed });
  }
  /** Recognizes only one optional outer JSON/JSONL fence; content stays untouched. */
  private contentLine(raw: string): string | null {
    const line = trimEnvelopeWhitespace(raw);
    if (!line)
      return this.fenceClosed || this.envelopeKind === "undecided" ? null : raw;
    if (this.fenceClosed)
      throw Error("출력 코드 펜스 뒤의 설명·추가 블록은 허용하지 않습니다.");
    if (this.envelopeKind === "undecided") {
      if (line === "```json" || line === "```jsonl") {
        this.envelopeKind = line === "```json" ? "json" : "jsonl";
        return null;
      }
      if (line.startsWith("```"))
        throw Error(
          "출력은 JSON/JSONL 또는 바깥쪽 json·jsonl 코드 펜스 하나만 허용합니다.",
        );
      this.envelopeKind = "plain";
    }
    if (
      line === "```" &&
      (this.envelopeKind === "json" || this.envelopeKind === "jsonl")
    ) {
      this.fenceClosed = true;
      return null;
    }
    if (line.startsWith("```"))
      throw Error(
        "중첩·다중 코드 펜스 또는 지원하지 않는 출력 언어는 허용하지 않습니다.",
      );
    return raw;
  }
  cancel() {
    if (this.status === "streaming") this.status = "canceled";
  }
  /** A local transport/start error is not a fabricated incoming patch event. */
  stopWithError(message: string) {
    if (this.status === "streaming") this.fail(message);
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
    let text = chunk.text;
    if (this.firstText && text.length) {
      this.firstText = false;
      if (text.startsWith("\uFEFF")) text = text.slice(1);
    }
    this.buffer += text;
    const receivedAt = chunk.receivedAt ?? Date.now();
    let patches = 0;
    let recorded = false;
    const recordPatches = () => {
      if (!patches || recorded) return;
      this.events.push({
        seq: chunk.seq,
        receivedAt,
        appliedAt: Date.now(),
        elements: Object.keys(this.screen.ui.elements).length,
        patches,
      });
      recorded = true;
    };
    try {
      const consume = (raw: string, newline: boolean) => {
        const content = this.contentLine(raw);
        if (content === null) return;
        if (this.capability === "final-only")
          this.finalContent += content + (newline ? "\n" : "");
        else if (trimEnvelopeWhitespace(content)) {
          this.patch(trimEnvelopeWhitespace(content));
          patches++;
        }
      };
      let newline: number;
      while ((newline = this.buffer.indexOf("\n")) !== -1) {
        const line = this.buffer.slice(0, newline);
        this.buffer = this.buffer.slice(newline + 1);
        consume(line, true);
      }
      if (chunk.done) {
        consume(this.buffer, false);
        this.buffer = "";
        if (
          (this.envelopeKind === "json" || this.envelopeKind === "jsonl") &&
          !this.fenceClosed
        )
          throw Error(
            "출력 코드 펜스가 닫히지 않았습니다. 마지막 정상 초안과 원문을 보존했습니다.",
          );
      }
      if (this.capability === "final-only" && chunk.done) {
        const candidate = JSON.parse(this.finalContent);
        if (candidate && Array.isArray(candidate.patches)) {
          if (
            Object.keys(candidate).some((key) => key !== "patches") ||
            !candidate.patches.length ||
            candidate.patches.length > 20000
          )
            throw Error("완성본 패치 목록의 형식·한도를 확인하세요.");
          for (const patch of candidate.patches) {
            this.patch(JSON.stringify(patch));
            patches++;
          }
        } else {
          const ui = candidate.ui ?? candidate;
          const screen = { ...this.screen, ui };
          if (this.options.allowScreenMetadata && candidate.ui)
            for (const key of metadataKeys)
              if (Object.hasOwn(candidate, key))
                (screen as unknown as Record<string, unknown>)[key] =
                  structuredClone(candidate[key]);
          const errors = validateScreen(screen);
          if (errors.length) throw Error(errors.join("\n"));
          this.screen = screen;
          patches = 1;
        }
        this.finalContent = "";
      }
      recordPatches();
      if (chunk.done) {
        const errors = validateScreen(this.screen);
        if (!errors.length)
          errors.push(...(this.options.validateComplete?.(this.screen) ?? []));
        if (errors.length) throw Error(errors.join("\n"));
        this.status = "ready";
      }
      return patches > 0;
    } catch (error) {
      // Validated patches from earlier lines in this same received chunk are
      // still the last safe draft, even if later content/envelope validation fails.
      recordPatches();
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
      (this.options.allowScreenMetadata
        ? /^\/(root|elements|theme|design|viewport|images)(\/|$)/
        : /^\/(root|elements)(\/|$)/
      ).test(value) &&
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
    const flat = structuredClone(result);
    const ui = { root: flat.root, elements: flat.elements ?? {} };
    const candidate = { ...this.screen, ui } as UiScreen;
    if (this.options.allowScreenMetadata)
      for (const key of metadataKeys) {
        if (Object.hasOwn(flat, key))
          (candidate as unknown as Record<string, unknown>)[key] = flat[key];
        else delete (candidate as unknown as Record<string, unknown>)[key];
      }
    // Missing refs and required props may arrive later; forbidden data never enters the draft.
    const errors = validateScreen(candidate, { partial: true });
    if (errors.length) throw Error(errors.join("\n"));
    this.screen = candidate;
  }
}

export { UI_STREAM_PROMPT, UI_FINAL_PROMPT } from "./uiGenerationPrompts";
