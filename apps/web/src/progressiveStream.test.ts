import { describe, expect, it } from "vitest";
import { createUiScreen, readScreen, UI_LIMITS } from "./progressiveUi";
import { UiStreamRun } from "./progressiveStream";
import { createUiScopedChange } from "./uiScopedChanges";

const baseline = () => readScreen(createUiScreen("test-screen"))!;

describe("scoped receiver", () => {
  it("keeps the reviewed baseline private without claiming a received event, then applies final patches", () => {
    const before = baseline();
    const run = new UiStreamRun("scoped", before, "final-only", {
      initialUi: true,
      validateComplete: (candidate) =>
        createUiScopedChange(before, candidate, {
          requestId: "request",
          objectId: "test-screen",
          scope: "text",
          elementIds: ["title"],
        }).violations,
    });
    expect(run.events).toEqual([]);
    expect(run.screen).toEqual(before);
    const output = JSON.stringify({
      patches: [
        { op: "replace", path: "/elements/title/props/text", value: "새 제목" },
      ],
    });
    run.receive({ runId: "scoped", seq: 1, text: output.slice(0, 20) });
    expect(run.events).toEqual([]);
    run.receive({
      runId: "scoped",
      seq: 2,
      text: output.slice(20),
      done: true,
    });
    expect(run.status).toBe("ready");
    expect(run.screen.ui.elements.title.props.text).toBe("새 제목");
    expect(run.screen.ui.elements.button).toEqual(before.ui.elements.button);
    expect(before.ui.elements.title.props.text).not.toBe("새 제목");
  });
  it("preserves an out-of-scope result as an error instead of making it applicable", () => {
    const before = baseline();
    const run = new UiStreamRun("scope-error", before, "patch-stream", {
      initialUi: true,
      validateComplete: (candidate) =>
        createUiScopedChange(before, candidate, {
          requestId: "request",
          objectId: "test-screen",
          scope: "text",
          elementIds: ["title"],
        }).violations,
    });
    run.receive({
      runId: "scope-error",
      seq: 1,
      text:
        JSON.stringify({
          op: "replace",
          path: "/elements/button/props/label",
          value: "범위 밖",
        }) + "\n",
      done: true,
    });
    expect(run.status).toBe("error");
    expect(run.errors.join(" ")).toContain("범위 밖");
    expect(run.screen.ui.elements.button.props.label).toBe("범위 밖");
  });
  it("accepts explicitly allowed screen metadata while keeping identity and flow from the baseline", () => {
    const before = baseline();
    const run = new UiStreamRun("metadata", before, "final-only", {
      allowScreenMetadata: true,
    });
    run.receive({
      runId: "metadata",
      seq: 1,
      text: JSON.stringify({
        ui: before.ui,
        viewport: { width: 768, height: 600 },
      }),
      done: true,
    });
    expect(run.status).toBe("ready");
    expect(run.screen.viewport).toEqual({ width: 768, height: 600 });
    expect(run.screen.interactions).toEqual(before.interactions);
    expect(run.screen.screenId).toBe(before.screenId);
  });
});
const line = (path: string, value: unknown, op = "add") =>
  JSON.stringify({ op, path, value }) + "\n";
const root = line("/root", "layout");
const layout = line("/elements/layout", {
  type: "Stack",
  props: { gap: 16 },
  children: ["title", "button"],
});

describe("One bounded optional model output fence", () => {
  const content = root + layout + title + button;
  it("recognizes split outer delimiters without counting them as model patch events or transport completion", () => {
    const run = new UiStreamRun("fenced", baseline());
    const opening = Object.freeze({
      runId: "fenced",
      seq: 1,
      text: "\uFEFF \r\n```j",
    });
    expect(run.receive(opening)).toBe(false);
    expect(run.envelope).toEqual({ kind: "undecided", closed: false });
    expect(run.receive({ runId: "fenced", seq: 2, text: "sonl \r\n" })).toBe(
      false,
    );
    expect(run.envelope).toEqual({ kind: "jsonl", closed: false });
    expect(run.events).toEqual([]);
    expect(
      run.receive({
        runId: "fenced",
        seq: 3,
        text: root + layout,
        receivedAt: 100,
      }),
    ).toBe(true);
    expect(
      run.receive({
        runId: "fenced",
        seq: 4,
        text: title + button,
        receivedAt: 200,
      }),
    ).toBe(true);
    expect(run.receive({ runId: "fenced", seq: 5, text: "``" })).toBe(false);
    expect(run.receive({ runId: "fenced", seq: 6, text: "`\r\n \t\r\n" })).toBe(
      false,
    );
    expect(run.envelope).toEqual({ kind: "jsonl", closed: true });
    expect(run.status).toBe("streaming");
    expect(
      run.events.map((event) => [event.seq, event.receivedAt, event.patches]),
    ).toEqual([
      [3, 100, 2],
      [4, 200, 2],
    ]);
    run.receive({ runId: "fenced", seq: 7, text: "", done: true });
    expect(run.status).toBe("ready");
    expect(Object.isFrozen(run.envelope)).toBe(true);
    expect(opening.text).toBe("\uFEFF \r\n```j");
  });
  it("accepts UTF-8/BOM/fence splits at every byte offset and keeps all incoming bytes unchanged", () => {
    const bytes = new TextEncoder().encode(
        "\uFEFF \r\n```json\r\n" + content + "```\r\n",
      ),
      original = bytes.slice();
    for (let split = 1; split < bytes.length; split++) {
      const run = new UiStreamRun("split-fence", baseline());
      run.receiveBytes(run.runId, 1, bytes.slice(0, split));
      run.receiveBytes(run.runId, 2, bytes.slice(split), true);
      expect(run.errors, `split=${split}`).toEqual([]);
      expect(run.status).toBe("ready");
      expect(run.events.reduce((sum, event) => sum + event.patches, 0)).toBe(4);
      expect(run.screen.ui.elements.title.props.text).toBe("한글 제목");
    }
    const bytewise = new UiStreamRun("bytewise-fence", baseline());
    for (let index = 0; index < bytes.length; index++)
      bytewise.receiveBytes(
        bytewise.runId,
        index + 1,
        bytes.slice(index, index + 1),
        index === bytes.length - 1,
      );
    expect(bytewise.status).toBe("ready");
    expect(bytes).toEqual(original);
  });
  it("rejects prose, wrong languages, absent language, nested/multiple blocks and missing closing delimiters", () => {
    for (const raw of [
      "Here is your UI:\n```json\n" + content + "```\n",
      "```javascript\n" + content + "```\n",
      "```JSON\n" + content + "```\n",
      "```\n" + content + "```\n",
      "````json\n" + content + "````\n",
      "```json\n" + content + "```json\n```\n",
      "```json\n" + content + "```\n```json\n```\n",
      "```json\n" + content + "```\nThank you\n",
      "```json\n" + content + "``` explanation\n",
      "```json\n" + content,
      "\uFEFF\uFEFF```json\n" + content + "```\n",
      " \uFEFF" + content,
    ]) {
      const run = new UiStreamRun("malformed-envelope", baseline());
      run.receive({ runId: run.runId, seq: 1, text: raw, done: true });
      expect(run.status, raw).toBe("error");
      expect(run.errors.length, raw).toBeGreaterThan(0);
    }
  });
  it("retains and counts only safe patches even when a later delimiter or line in the same chunk is invalid", () => {
    for (const suffix of [
      "```json\n",
      "```\nprose after the fence\n",
      "",
      line("/elements/title/props/onClick", "fetch('/api')"),
      "not JSON\n",
      line("/elements/unsafe", { type: "script", props: {}, children: [] }),
    ]) {
      const run = new UiStreamRun("last-safe-fence", baseline());
      run.receive({
        runId: run.runId,
        seq: 1,
        text: "```json\n" + content + suffix,
        done: true,
      });
      expect(run.status).toBe("error");
      expect(run.screen.ui.elements.title.props.text).toBe("한글 제목");
      expect(run.screen.ui.elements.title.props.onClick).toBeUndefined();
      expect(run.screen.ui.elements.unsafe).toBeUndefined();
      expect(run.events.reduce((sum, event) => sum + event.patches, 0)).toBe(4);
    }
    const plainThenFence = new UiStreamRun("plain-then-fence", baseline());
    plainThenFence.receive({
      runId: plainThenFence.runId,
      seq: 1,
      text: root + "```json\n" + layout,
      done: true,
    });
    expect(plainThenFence.status).toBe("error");
    expect(plainThenFence.events[0].patches).toBe(1);
  });
  it("cannot revive or close an in-progress envelope after cancellation, stale run or sequence errors", () => {
    const run = new UiStreamRun("cancel-envelope", baseline());
    run.receive({
      runId: run.runId,
      seq: 1,
      text: "```json\n" + root + layout,
    });
    const last = structuredClone(run.screen),
      events = structuredClone(run.events);
    run.cancel();
    expect(run.receiveBytes(run.runId, 2, Uint8Array.of(0xff), true)).toBe(
      false,
    );
    expect(
      run.receive({
        runId: run.runId,
        seq: 2,
        text: title + button + "```\n",
        done: true,
      }),
    ).toBe(false);
    expect(
      run.receive({ runId: "other-run", seq: 3, text: "```\n", done: true }),
    ).toBe(false);
    expect(run.status).toBe("canceled");
    expect(run.screen).toEqual(last);
    expect(run.events).toEqual(events);
    expect(run.envelope.closed).toBe(false);
    const duplicate = new UiStreamRun("duplicate-envelope", baseline());
    duplicate.receive({ runId: duplicate.runId, seq: 1, text: "```json\n" });
    duplicate.receive({ runId: duplicate.runId, seq: 1, text: "```json\n" });
    expect(duplicate.errors).toEqual([]);
    duplicate.receive({ runId: duplicate.runId, seq: 1, text: "```jsonl\n" });
    expect(duplicate.status).toBe("error");
    const gap = new UiStreamRun("gap-envelope", baseline());
    gap.receive({ runId: gap.runId, seq: 1, text: "```json\n" });
    gap.receive({
      runId: gap.runId,
      seq: 3,
      text: content + "```\n",
      done: true,
    });
    expect(gap.status).toBe("error");
    expect(gap.events).toEqual([]);
  });
  it("uses the same bounded wrapper for final-only without inventing partial display or repairing contents", () => {
    const source = baseline();
    source.ui.elements.title.props.text = "\uFEFF문구 안의 BOM은 보존";
    const json = JSON.stringify(source.ui, null, 2),
      bytes = new TextEncoder().encode("\uFEFF```json\n" + json + "\n```\n");
    for (let split = 1; split < bytes.length; split++) {
      const run = new UiStreamRun("final-envelope", source, "final-only");
      run.receiveBytes(run.runId, 1, bytes.slice(0, split));
      expect(run.screen.ui.elements).toEqual({});
      expect(run.events).toEqual([]);
      run.receiveBytes(run.runId, 2, bytes.slice(split), true);
      expect(run.status, `split=${split}`).toBe("ready");
      expect(run.events).toHaveLength(1);
      expect(run.events[0].patches).toBe(1);
      expect(run.screen.ui).toEqual(source.ui);
    }
    for (const raw of [
      "```json\n" + json,
      "prose\n```json\n" + json + "\n```",
      "```json\n" + json + "\n```\nprose",
      "```json\n" + json + "\n```\n```json\n{}\n```",
      "```jsonl\n" + content + "```\n",
      "```json\n" + json.replace('"Heading"', '"script"') + "\n```",
      "\uFEFF\uFEFF" + json,
    ]) {
      const run = new UiStreamRun(
        "invalid-final-envelope",
        source,
        "final-only",
      );
      run.receive({ runId: run.runId, seq: 1, text: raw, done: true });
      expect(run.status, raw).toBe("error");
      expect(run.events).toEqual([]);
      expect(run.screen.ui.elements).toEqual({});
    }
    const jsonlName = new UiStreamRun(
      "final-jsonl-wrapper",
      source,
      "final-only",
    );
    jsonlName.receive({
      runId: jsonlName.runId,
      seq: 1,
      text: "```jsonl\n" + json + "\n```",
      done: true,
    });
    expect(jsonlName.status).toBe("ready");
  });
  it("counts wrapper/BOM bytes against the unchanged input limit", () => {
    const run = new UiStreamRun("limit-envelope", baseline()),
      opening = "\uFEFF```json\n";
    run.receive({
      runId: run.runId,
      seq: 1,
      text:
        opening +
        " ".repeat(UI_LIMITS.bytes - new TextEncoder().encode(opening).length),
    });
    expect(run.status).toBe("streaming");
    expect(run.events).toEqual([]);
    run.receive({ runId: run.runId, seq: 2, text: "\n```\n", done: true });
    expect(run.status).toBe("error");
    expect(run.errors.join()).toContain("크기 제한");
    expect(run.events).toEqual([]);
  });
});
const title = line("/elements/title", {
  type: "Heading",
  props: { text: "한글 제목" },
  children: [],
});
const button = line("/elements/button", {
  type: "Button",
  props: { label: "다음 화면" },
  children: [],
});
describe("Actual incoming SpecStream boundary", () => {
  it("keeps read-only connections and accepts a UTF-8 BOM only as a JSON envelope marker", () => {
    const source = baseline();
    source.interactions.go = {
      id: "go",
      elementId: "button",
      event: "press",
      action: { type: "back" },
    };
    const run = new UiStreamRun("links", source);
    run.receive({
      runId: "links",
      seq: 1,
      text: root + layout + title + button,
      done: true,
    });
    expect(run.status).toBe("ready");
    expect(run.screen.interactions).toEqual(source.interactions);
    const missing = new UiStreamRun("missing", source, "final-only");
    missing.receive({
      runId: "missing",
      seq: 1,
      text: JSON.stringify({
        root: "title",
        elements: { title: source.ui.elements.title },
      }),
      done: true,
    });
    expect(missing.status).toBe("error");
    expect(missing.errors.join()).toContain("출발 요소");
    const final = new UiStreamRun("bom", source, "final-only");
    final.receive({
      runId: "bom",
      seq: 1,
      text: "\uFEFF" + JSON.stringify(source.ui),
      done: true,
    });
    expect(final.status).toBe("ready");
    expect(final.screen.interactions).toEqual(source.interactions);
  });
  it("adds useful structure more than once before the producer terminates", () => {
    const run = new UiStreamRun("run-1", baseline());
    expect(
      run.receive({
        runId: "run-1",
        seq: 1,
        text: root + layout,
        receivedAt: 100,
      }),
    ).toBe(true);
    expect(run.screen.ui.elements.layout.children).toEqual(["title", "button"]);
    expect(run.status).toBe("streaming");
    expect(
      run.receive({ runId: "run-1", seq: 2, text: title, receivedAt: 200 }),
    ).toBe(true);
    expect(run.screen.ui.elements.title.props.text).toBe("한글 제목");
    expect(run.screen.ui.elements.button).toBeUndefined();
    run.receive({ runId: "run-1", seq: 3, text: button, receivedAt: 300 });
    expect(run.status).toBe("streaming");
    expect(run.events.map((event) => event.elements)).toEqual([1, 2, 3]);
    run.receive({ runId: "run-1", seq: 4, text: "", done: true });
    expect(run.status).toBe("ready");
  });
  it("decodes split Korean UTF-8 and half JSONL lines at every byte offset", () => {
    const data = new TextEncoder().encode(
      root + layout + title + button.trimEnd(),
    );
    for (let split = 1; split < data.length; split++) {
      const run = new UiStreamRun("byte-run", baseline());
      run.receiveBytes("byte-run", 1, data.slice(0, split));
      run.receiveBytes("byte-run", 2, data.slice(split), true);
      expect(run.errors, `split=${split}`).toEqual([]);
      expect(run.status).toBe("ready");
      expect(run.screen.ui.elements.title.props.text).toBe("한글 제목");
    }
  });
  it("accepts parent-late references, rejects sequence gaps and mismatched duplicates", () => {
    const run = new UiStreamRun("seq", baseline());
    run.receive({ runId: "seq", seq: 1, text: title });
    expect(run.errors).toEqual([]);
    expect(run.receive({ runId: "seq", seq: 1, text: title })).toBe(false);
    expect(run.errors).toEqual([]);
    run.receive({ runId: "seq", seq: 3, text: root });
    expect(run.status).toBe("error");
    expect(run.screen.ui.elements.title.props.text).toBe("한글 제목");
    const duplicate = new UiStreamRun("dup", baseline());
    duplicate.receive({ runId: "dup", seq: 1, text: title });
    duplicate.receive({ runId: "dup", seq: 1, text: root });
    expect(duplicate.status).toBe("error");
  });
  it("keeps the last safe draft for invalid type, props, paths and malformed UTF-8", () => {
    for (const invalid of [
      line("/elements/unsafe", { type: "script", props: {}, children: [] }),
      line("/elements/title/props/onClick", "fetch('/api')"),
      line("/elements/__proto__/x", true),
      line("/interactions/run", { type: "shell" }),
      "not JSON\n",
    ]) {
      const run = new UiStreamRun("unsafe", baseline());
      run.receive({ runId: "unsafe", seq: 1, text: root + layout + title });
      const last = structuredClone(run.screen);
      run.receive({ runId: "unsafe", seq: 2, text: invalid });
      expect(run.status).toBe("error");
      expect(run.screen).toEqual(last);
    }
    const run = new UiStreamRun("utf8", baseline());
    run.receiveBytes("utf8", 1, Uint8Array.of(0xff), true);
    expect(run.status).toBe("error");
  });
  it("does not apply incomplete output and ignores old runs after cancel/manual takeover", () => {
    const run = new UiStreamRun("old", baseline());
    run.receive({ runId: "old", seq: 1, text: root + layout, done: true });
    expect(run.status).toBe("error");
    const canceled = new UiStreamRun("cancel", baseline());
    canceled.receive({ runId: "cancel", seq: 1, text: root + layout });
    canceled.cancel();
    const last = structuredClone(canceled.screen);
    expect(canceled.receive({ runId: "cancel", seq: 2, text: title })).toBe(
      false,
    );
    expect(canceled.receive({ runId: "another", seq: 3, text: button })).toBe(
      false,
    );
    expect(canceled.screen).toEqual(last);
    expect(canceled.receiveBytes("cancel", 2, Uint8Array.of(0xff))).toBe(false);
    expect(canceled.status).toBe("canceled");
    const bytes = new UiStreamRun("bytes", baseline());
    const prefix = new TextEncoder().encode(root + layout + title + button);
    bytes.receiveBytes("another-run", 1, Uint8Array.of(0xff));
    const first = prefix.slice(0, 5);
    bytes.receiveBytes("bytes", 1, first);
    bytes.receiveBytes("bytes", 1, first);
    bytes.receiveBytes("bytes", 2, prefix.slice(5), true);
    expect(bytes.status).toBe("ready");
  });
  it("labels and validates final-only responses without inventing intermediate patches", () => {
    const run = new UiStreamRun("final", baseline(), "final-only");
    const json = JSON.stringify(baseline().ui),
      split = Math.floor(json.length / 2);
    run.receive({ runId: "final", seq: 1, text: json.slice(0, split) });
    expect(run.events).toHaveLength(0);
    expect(run.screen.ui.elements).toEqual({});
    run.receive({
      runId: "final",
      seq: 2,
      text: json.slice(split),
      done: true,
    });
    expect(run.status).toBe("ready");
    expect(run.events).toHaveLength(1);
    const negotiated = new UiStreamRun("negotiated", baseline());
    negotiated.receive({
      runId: "negotiated",
      seq: 1,
      text: "",
      capability: "final-only",
    });
    expect(negotiated.capability).toBe("final-only");
    negotiated.receive({
      runId: "negotiated",
      seq: 2,
      text: json,
      done: true,
      capability: "final-only",
    });
    expect(negotiated.status).toBe("ready");
  });
});
