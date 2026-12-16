import { beforeEach, expect, test, vi } from "vitest";
import type { DocumentSession } from "./document";
const mocks = vi.hoisted(() => ({
  api: vi.fn(),
  read: vi.fn(),
  write: vi.fn(),
}));
vi.mock("./api", () => ({
  api: mocks.api,
  readScopedBinding: mocks.read,
  writeLocal: mocks.write,
  scopedLocalKey: (_: string, _auth: unknown, canvas: string, id: string) =>
    `${canvas}:${id}`,
}));
import {
  readRuntimeBinding,
  startCanvasTerminal,
  terminalLaunchState,
  writeRuntimeBinding,
  setTerminalCanvasActive,
} from "./terminalLaunch";
const caps = {
  enabled: true,
  deviceOwned: true,
  localOwner: true,
  shells: ["bash", "sh"],
};
function fixture(viewOnly = false) {
  let objects = ["one", "two"].map((id) => ({
    id,
    kind: "terminal",
    data: { workspaceRef: "main", command: "must never execute from document" },
  }));
  const original = objects;
  const observers = new Set<() => void>();
  const session = {
    viewOnly,
    canvasId: "canvas",
    auth: { token: "", user: { id: "owner" } },
    doc: { isDestroyed: false },
    objects: {
      get: (id: string) => objects.find((object) => object.id === id),
      observe: (fn: () => void) => observers.add(fn),
      unobserve: (fn: () => void) => observers.delete(fn),
    },
    snapshot: () => ({ objects }),
  } as unknown as DocumentSession;
  return {
    session,
    remove: () => {
      objects = [];
      observers.forEach((fn) => fn());
    },
    restore: () => {
      objects = original;
      observers.forEach((fn) => fn());
    },
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("window", new EventTarget());
  mocks.read.mockReturnValue({});
  mocks.api.mockImplementation(
    async (path: string, _token: string, method = "GET") => {
      if (path === "/runtime") return caps;
      if (path.endsWith("/workspaces"))
        return method === "GET" ? { workspaces: [] } : {};
      if (path.endsWith("/terminals"))
        return method === "GET"
          ? { sessions: [] }
          : { session: { id: crypto.randomUUID() } };
      return {};
    },
  );
});
test("a changed device binding invalidates a pending launch without overwriting the new choice", async () => {
  const { session } = fixture();
  let release!: (value: typeof caps) => void;
  mocks.api.mockImplementation(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const pending = startCanvasTerminal(session, "one");
  const next = { deviceId: "shared-device", terminalId: "shared-pty" };
  writeRuntimeBinding(session, "one", next);
  release(caps);
  await expect(pending).rejects.toThrow("대상");
  expect(readRuntimeBinding(session, "one")).toEqual(next);
  expect(mocks.api.mock.calls.some((call) => call[2] === "POST")).toBe(false);
});
test("undo then redo during capability lookup cannot revive the cancelled launch", async () => {
  const { session, remove, restore } = fixture();
  let release!: (value: typeof caps) => void;
  mocks.api.mockImplementation(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const pending = startCanvasTerminal(session, "one");
  remove();
  restore();
  release(caps);
  await expect(pending).rejects.toThrow("대상");
  expect(mocks.api.mock.calls.some((call) => call[2] === "POST")).toBe(false);
});
test("a binding change after PTY creation cleans up only the new PTY", async () => {
  const { session } = fixture();
  const next = { deviceId: "shared-device", terminalId: "keep-this" };
  mocks.api.mockImplementation(
    async (path: string, _token: string, method = "GET") => {
      if (path === "/runtime") return caps;
      if (path.endsWith("/workspaces"))
        return { workspaces: [{ workspaceId: "main" }] };
      if (path.endsWith("/terminals") && method === "POST") {
        writeRuntimeBinding(session, "one", next);
        return { session: { id: "new-cancelled" } };
      }
      return {};
    },
  );
  await expect(startCanvasTerminal(session, "one")).rejects.toThrow("대상");
  expect(mocks.api).toHaveBeenCalledWith(
    "/canvases/canvas/runtime/terminals/new-cancelled",
    "",
    "DELETE",
  );
  expect(readRuntimeBinding(session, "one")).toEqual(next);
});
test("hiding and returning to a canvas cannot resume its pending launch", async () => {
  const { session } = fixture();
  let release!: (value: typeof caps) => void;
  mocks.api.mockImplementation(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const pending = startCanvasTerminal(session, "one");
  setTerminalCanvasActive(session, false);
  setTerminalCanvasActive(session, true);
  release(caps);
  await expect(pending).rejects.toThrow("대상");
  expect(mocks.api.mock.calls.some((call) => call[2] === "POST")).toBe(false);
});
test("workspace lookup cannot issue a late attach after the canvas changes", async () => {
  const { session } = fixture();
  let release: ((value: { workspaces: never[] }) => void) | undefined;
  mocks.api.mockImplementation(async (path: string) => {
    if (path === "/runtime") return caps;
    return new Promise((resolve) => {
      release = resolve;
    });
  });
  const pending = startCanvasTerminal(session, "one");
  await vi.waitFor(() => expect(release).toBeDefined());
  setTerminalCanvasActive(session, false);
  release!({ workspaces: [] });
  await expect(pending).rejects.toThrow("대상");
  expect(mocks.api.mock.calls.some((call) => call[2] === "POST")).toBe(false);
});
test("late responses after canvas deactivation never ensure a different device for cleanup", async () => {
  const { session } = fixture();
  mocks.api.mockImplementation(
    async (path: string, _token: string, method = "GET") => {
      if (path === "/runtime") return caps;
      if (path.endsWith("/workspaces"))
        return { workspaces: [{ workspaceId: "main" }] };
      if (method === "POST") {
        setTerminalCanvasActive(session, false);
        return { session: { id: "already-created" } };
      }
      return { sessions: [{ id: "already-created", status: "running" }] };
    },
  );
  await expect(startCanvasTerminal(session, "one")).rejects.toThrow("대상");
  expect(mocks.api.mock.calls.some((call) => call[2] === "DELETE")).toBe(false);
  expect(readRuntimeBinding(session, "one")).toEqual({
    terminalId: "already-created",
    unconfirmedTerminal: true,
  });
  setTerminalCanvasActive(session, true);
  await startCanvasTerminal(session, "one");
  expect(
    mocks.api.mock.calls.filter((call) => call[2] === "POST"),
  ).toHaveLength(1);
  expect(
    readRuntimeBinding(session, "one").unconfirmedTerminal,
  ).toBeUndefined();
});
test("an uncertain create response cannot silently issue a second create on retry", async () => {
  const { session } = fixture();
  let created = 0;
  mocks.api.mockImplementation(
    async (path: string, _token: string, method = "GET") => {
      if (path === "/runtime") return caps;
      if (path.endsWith("/workspaces"))
        return { workspaces: [{ workspaceId: "main" }] };
      if (method === "POST") {
        created++;
        throw new Error("response lost after commit");
      }
      return { sessions: [] };
    },
  );
  await expect(startCanvasTerminal(session, "one")).rejects.toThrow(
    "기존 세션",
  );
  await expect(startCanvasTerminal(session, "one")).rejects.toThrow(
    "기존 세션",
  );
  expect(created).toBe(1);
  expect(readRuntimeBinding(session, "one").unconfirmedTerminal).toBe(true);
});
test("reading restored state does not start a process, and view-only rejects launch", async () => {
  const { session } = fixture(true);
  expect(terminalLaunchState(session, "one").busy).toBe(false);
  readRuntimeBinding(session, "one");
  expect(mocks.api).not.toHaveBeenCalled();
  await expect(startCanvasTerminal(session, "one")).rejects.toThrow(
    "편집 화면",
  );
  expect(mocks.api).not.toHaveBeenCalled();
});
test("duplicate clicks share one launch and concurrent objects attach main only once", async () => {
  const { session } = fixture();
  const first = startCanvasTerminal(session, "one");
  expect(startCanvasTerminal(session, "one")).toBe(first);
  await Promise.all([first, startCanvasTerminal(session, "two")]);
  const posts = mocks.api.mock.calls.filter((call) => call[2] === "POST");
  expect(posts.filter((call) => call[0].endsWith("/workspaces"))).toHaveLength(
    1,
  );
  const terminals = posts.filter((call) => call[0].endsWith("/terminals"));
  expect(terminals).toHaveLength(2);
  expect(terminals[0][3]).toEqual({
    workspaceId: "main",
    shell: "bash",
    cols: 80,
    rows: 24,
  });
  expect(readRuntimeBinding(session, "one").terminalId).not.toBe(
    readRuntimeBinding(session, "two").terminalId,
  );
});
test("disabled or non-device execution never falls back to the collaboration server", async () => {
  for (const capability of [
    { ...caps, enabled: false },
    { ...caps, deviceOwned: false },
  ]) {
    const { session } = fixture();
    mocks.api.mockResolvedValue(capability);
    await expect(startCanvasTerminal(session, "one")).rejects.toThrow();
    expect(terminalLaunchState(session, "one").busy).toBe(false);
    expect(mocks.api.mock.calls.some((call) => call[2] === "POST")).toBe(false);
  }
});
test("reconnecting a live binding does not create a second PTY or overwrite its workspace", async () => {
  const { session } = fixture();
  writeRuntimeBinding(session, "one", { terminalId: "existing" });
  mocks.api.mockImplementation(async (path: string) =>
    path === "/runtime"
      ? caps
      : { sessions: [{ id: "existing", status: "running" }] },
  );
  await startCanvasTerminal(session, "one");
  expect(mocks.api.mock.calls.some((call) => call[2] === "POST")).toBe(false);
  expect(readRuntimeBinding(session, "one").terminalId).toBe("existing");
});
test("a missing stored PTY can be explicitly restarted without losing a preconnected workspace", async () => {
  const { session } = fixture();
  writeRuntimeBinding(session, "one", { terminalId: "gone" });
  mocks.api.mockImplementation(
    async (path: string, _token: string, method = "GET") => {
      if (path === "/runtime") return caps;
      if (path.endsWith("/workspaces"))
        return { workspaces: [{ workspaceId: "main" }] };
      return method === "GET" ? { sessions: [] } : { session: { id: "new" } };
    },
  );
  await startCanvasTerminal(session, "one", "sh");
  expect(mocks.api.mock.calls.filter((call) => call[2] === "POST")).toEqual([
    [
      "/canvases/canvas/runtime/terminals",
      "",
      "POST",
      { workspaceId: "main", shell: "sh", cols: 80, rows: 24 },
    ],
  ]);
  expect(readRuntimeBinding(session, "one").terminalId).toBe("new");
});
test("deleted pending objects release the just-created PTY rather than leaving an orphan", async () => {
  const { session, remove } = fixture();
  mocks.api.mockImplementation(
    async (path: string, _token: string, method = "GET") => {
      if (path === "/runtime") return caps;
      if (path.endsWith("/workspaces"))
        return { workspaces: [{ workspaceId: "main" }] };
      if (path.endsWith("/terminals") && method === "POST") {
        remove();
        return { session: { id: "cancelled" } };
      }
      return {};
    },
  );
  await expect(startCanvasTerminal(session, "one")).rejects.toThrow();
  expect(mocks.api).toHaveBeenCalledWith(
    "/canvases/canvas/runtime/terminals/cancelled",
    "",
    "DELETE",
  );
  expect(readRuntimeBinding(session, "one").terminalId).toBeUndefined();
});

test("personal PTY ownership is scoped to the same project session as the device", async () => {
  const { terminalActor } = await import("./terminalLaunch");
  const user = { id: "user", name: "Me", email: "" };
  expect(
    terminalActor({ user, scope: "personal", projectSession: "file-a" }),
  ).toBe("user:file-a");
  expect(
    terminalActor({ user, scope: "personal", projectSession: "file-b" }),
  ).not.toBe("user:file-a");
  expect(terminalActor({ user, scope: "personal" })).toBe("user");
  expect(terminalActor({ user, scope: "team", projectSession: "ignore" })).toBe(
    "user",
  );
});
