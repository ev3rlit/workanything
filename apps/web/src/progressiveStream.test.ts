import { describe, expect, it } from "vitest";
import { createUiScreen, readScreen } from "./progressiveUi";
import { UiStreamRun } from "./progressiveStream";

const baseline = () => readScreen(createUiScreen("test-screen"))!;
const line = (path: string, value: unknown, op = "add") =>
  JSON.stringify({ op, path, value }) + "\n";
const root = line("/root", "layout");
const layout = line("/elements/layout", {
  type: "Stack",
  props: { gap: 16 },
  children: ["title", "button"],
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
