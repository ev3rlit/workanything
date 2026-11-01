import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { FileController, FILE_AUTOSAVE_DELAY } from "./projectFileController";
import { fileCall, type FileSnapshot } from "./projectFiles";
vi.mock("./projectFiles", () => ({ fileCall: vi.fn() }));
let disk: FileSnapshot, saves: { text: string; version: string }[];
const call = vi.mocked(fileCall);
beforeEach(() => {
  vi.useFakeTimers();
  call.mockReset();
  saves = [];
  disk = {
    name: "files/note.md",
    relative: "note.md",
    kind: "markdown",
    text: "original",
    version: "v1",
  };
  call.mockImplementation(async (action, payload) => {
    const input = payload as { text: string; version: string };
    if (action === "read") return { ...disk };
    if (action === "draft") return {};
    if (action === "save") {
      saves.push(input);
      if (input.version !== disk.version) throw Error("외부 변경 충돌");
      disk = { ...disk, text: input.text, version: `v${saves.length + 1}` };
      return { version: disk.version };
    }
    return {};
  });
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});
const open = async () => {
  const store = new FileController("project", "file");
  await store.read();
  return store;
};
test("autosave debounces input, preserves the editor generation and immediate save flushes", async () => {
  const store = await open(),
    generation = store.state.generation;
  store.edit("first");
  await vi.advanceTimersByTimeAsync(500);
  store.edit("한글\r\nlatest");
  await vi.advanceTimersByTimeAsync(FILE_AUTOSAVE_DELAY - 1);
  expect(saves).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(1);
  expect(disk.text).toBe("한글\r\nlatest");
  expect(saves).toHaveLength(1);
  expect(store.state.draft).toBeUndefined();
  expect(store.state.generation).toBe(generation);
  store.edit("manual");
  await store.save();
  await vi.advanceTimersByTimeAsync(1000);
  expect(saves).toHaveLength(2);
  expect(disk.text).toBe("manual");
});
test("a detected external conflict prevents autosave and keeps the draft", async () => {
  const store = await open();
  store.edit("draft");
  disk = { ...disk, text: "external", version: "external-v2" };
  await store.read();
  await vi.advanceTimersByTimeAsync(2000);
  expect(saves).toHaveLength(0);
  expect(disk.text).toBe("external");
  expect(store.state.draft).toBe("draft");
});
test("a save-time conflict preserves source and draft without retrying forever", async () => {
  const store = await open();
  store.edit("draft");
  disk = { ...disk, text: "external", version: "external-v2" };
  await vi.advanceTimersByTimeAsync(5000);
  expect(saves).toHaveLength(1);
  expect(store.state.error).toContain("충돌");
  expect(store.state.draft).toBe("draft");
  expect(disk.text).toBe("external");
});
test("edits during a pending save survive and use the resulting source version", async () => {
  const store = await open();
  store.edit("first");
  const normal = call.getMockImplementation()!;
  let finish!: () => void;
  call.mockImplementation((action, payload) =>
    action === "save"
      ? new Promise((resolve) => {
          finish = () => {
            const input = payload as { text: string; version: string };
            saves.push(input);
            disk = { ...disk, text: input.text, version: "v2" };
            resolve({ version: "v2" });
          };
        })
      : normal(action, payload),
  );
  await vi.advanceTimersByTimeAsync(FILE_AUTOSAVE_DELAY);
  expect(store.state.busy).toBe(true);
  store.edit("second");
  finish();
  await vi.advanceTimersByTimeAsync(0);
  expect(store.state.draft).toBe("second");
  expect(store.state.version).toBe("v2");
  call.mockImplementation(normal);
  await vi.advanceTimersByTimeAsync(FILE_AUTOSAVE_DELAY);
  expect(disk.text).toBe("second");
  expect(saves[1].version).toBe("v2");
});
test("IME composition waits until completion and recovered drafts never auto-write on open", async () => {
  disk = { ...disk, draft: { text: "recovered", version: "v1" } };
  const store = await open();
  await vi.advanceTimersByTimeAsync(2000);
  expect(saves).toHaveLength(0);
  const owner = Symbol();
  store.setComposing(owner, true);
  store.edit("조합 중");
  await vi.advanceTimersByTimeAsync(2000);
  expect(saves).toHaveLength(0);
  store.setComposing(owner, false);
  await vi.advanceTimersByTimeAsync(FILE_AUTOSAVE_DELAY);
  expect(disk.text).toBe("조합 중");
});
