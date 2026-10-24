import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import {
  api,
  apiUrl,
  authScope,
  normalizeServerUrl,
  fetchApi,
  readScopedBinding,
  scopedLocalKey,
  registerAuth,
  writeAuth,
  type Auth,
} from "../src/api";
import {
  decode,
  DocumentSession,
  encode,
  insertObject,
  type CanvasObject,
} from "../src/document";
import {
  personalAuth,
  putPersonalAsset,
  readPersonalAsset,
} from "../src/personalStore";

const auth: Auth = {
  scope: "personal",
  token: "",
  user: { id: "personal-worker", name: "나", email: "" },
};
const note = (id = "note"): CanvasObject => ({
  id,
  kind: "sticky",
  title: "개인 메모",
  x: 10,
  y: 20,
  width: 220,
  height: 180,
  z: 1,
  text: "서버 없이 보존",
  color: "#fff1a8",
  data: {},
  contentVersion: 1,
});
let sessions: DocumentSession[] = [];

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  });
  vi.stubGlobal("location", {
    origin: "http://127.0.0.1:4780",
    protocol: "http:",
    host: "127.0.0.1:4780",
  });
  vi.stubGlobal("window", {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
});
afterEach(() => {
  for (const session of sessions) session.destroy();
  sessions = [];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("개인 저장 owner와 공통 문서 계약", () => {
  it("개인 IPC 프레임의 좌표·zoom·revision 헤더만 복원한다", async () => {
    vi.stubGlobal("workanythingPersonal", {
      call: vi.fn(async () => ({
        base64: btoa("jpeg-fixture"),
        mime: "image/jpeg",
        headers: {
          "x-wa-frame-width": "390",
          "x-wa-frame-height": "844",
          "x-wa-frame-zoom": "1.5",
          "x-wa-frame-revision": "7",
          "set-cookie": "must-not-pass",
          authorization: "must-not-pass",
        },
      })),
    });
    const response = await fetchApi(
      "/canvases/canvas/runtime/browsers/session/frame",
      "",
    );
    expect(response.headers.get("x-wa-frame-width")).toBe("390");
    expect(response.headers.get("x-wa-frame-height")).toBe("844");
    expect(response.headers.get("x-wa-frame-zoom")).toBe("1.5");
    expect(response.headers.get("x-wa-frame-revision")).toBe("7");
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(response.headers.get("authorization")).toBeNull();
    expect(await response.text()).toBe("jpeg-fixture");
  });
  it("로그인·계정·서버·토큰 변경은 비밀 없는 기기 수명 통지를 보내고 동일 인증은 반복하지 않는다", () => {
    const call = vi.fn(async () => ({ ok: true }));
    vi.stubGlobal("workanythingPersonal", { call });
    const team = {
      scope: "team" as const,
      token: "secret-a",
      serverUrl: "https://a.example.test",
      user: { id: "alice", name: "A", email: "a@example.test" },
    };
    writeAuth(team);
    writeAuth({ ...team });
    expect(call).toHaveBeenCalledTimes(1);
    writeAuth({
      ...team,
      token: "secret-b",
      serverUrl: "https://b.example.test",
    });
    writeAuth(null);
    writeAuth(null);
    expect(call).toHaveBeenCalledTimes(3);
    expect(call.mock.calls).toEqual([
      ["collaborationChanged", {}],
      ["collaborationChanged", {}],
      ["collaborationChanged", {}],
    ]);
    expect(JSON.stringify(call.mock.calls)).not.toContain("secret-");
  });
  it("개인 미설치 확장의 원문은 보존하고 공통 주석·geometry·삭제 undo만 허용한다", async () => {
    const owner = new Y.Doc();
    vi.stubGlobal("workanythingPersonal", {
      call: vi.fn(async () => ({
        state: encode(Y.encodeStateAsUpdate(owner)),
        revision: "plugin",
      })),
    });
    const session = new DocumentSession("canvas", auth);
    sessions.push(session);
    await vi.waitFor(() => expect(session.snapshot().localReady).toBe(true));
    const plugin = {
      ...note("extension"),
      kind: "plugin:example.unknown",
      data: {
        pluginVersion: "9",
        original: { nested: "보존" },
        review: { legacy: "확장 원본" },
      },
    };
    session.add(plugin);
    for (const patch of [
      { kind: "sticky" },
      { kind: undefined },
      { text: "덮어쓰기" },
      { contentVersion: 2 },
      { contentVersion: undefined },
      { data: undefined },
      { data: { original: { nested: "변조" } } },
      { data: { review: { namespace: "workanything.review.v1" } } },
    ])
      expect(() => session.update(plugin.id, patch)).toThrow("읽기 전용");
    expect(() =>
      session.replaceData(plugin.id, { pluginVersion: "9" }),
    ).toThrow("읽기 전용");
    session.update(plugin.id, { x: 250, title: "확장 카드" });
    expect(session.snapshot().objects[0].data).toEqual(plugin.data);
    session.remove([plugin.id]);
    session.undo();
    expect(session.snapshot().objects[0]).toMatchObject({
      ...plugin,
      x: 250,
      title: "확장 카드",
    });
    const reviewed = {
      ...note("reviewed"),
      kind: plugin.kind,
      data: { original: "보존" },
    };
    session.add(reviewed);
    session.update(reviewed.id, {
      data: {
        review: {
          namespace: "workanything.review.v1",
          comments: { a: { text: "공통 주석" } },
        },
      },
    });
    expect(
      session.snapshot().objects.find((object) => object.id === reviewed.id)
        ?.data.original,
    ).toBe("보존");
    expect(() =>
      session.replaceData(reviewed.id, {
        original: "보존",
        review: {
          namespace: "workanything.review.v1",
          comments: {},
          votes: {},
        },
      }),
    ).not.toThrow();
    owner.destroy();
  });
  it("데스크톱 canonical 설명은 owner ACK의 메타만 알리고 중복 writer를 만들지 않는다", async () => {
    const owner = new Y.Doc(),
      text = "😀가".repeat(400);
    insertObject(owner, {
      ...note("workanything-canvas-info"),
      kind: "canvas-info",
      text,
      data: { canvasInfo: { namespace: "workanything.canvas-info.v1" } },
    });
    const call = vi.fn(async (_action: string, _payload: unknown) => ({
      state: encode(Y.encodeStateAsUpdate(owner)),
      revision: "meta",
      objects: [...owner.getMap<Y.Map<unknown>>("objects").values()].map(
        (map) => map.toJSON(),
      ),
    }));
    vi.stubGlobal("workanythingPersonal", { call });
    const session = new DocumentSession("canvas", auth);
    sessions.push(session);
    await vi.waitFor(() => expect(session.snapshot().localStored).toBe(true));
    const events = vi
      .mocked(window.dispatchEvent)
      .mock.calls.map(([event]) => event as CustomEvent);
    expect(
      events.find(
        (event) => event.type === "workanything-personal-canvas-metadata",
      )?.detail,
    ).toEqual({ id: "canvas", description: [...text].slice(0, 500).join("") });
    expect(session.snapshot().objects[0].text).toBe(text);
    expect(
      call.mock.calls.flat().includes("updatePersonalCanvasDescription"),
    ).toBe(false);
    owner.destroy();
  });
  it("기기 저장과 실행 오류는 Electron 내부 경로 없이 원인 본문을 표시한다", async () => {
    vi.stubGlobal("workanythingPersonal", {
      call: vi.fn(async () => {
        throw new Error(
          "Error invoking remote method 'desktop:personal': Error: 연결 설정에서 내 기기의 개인 실행을 승인하세요.",
        );
      }),
    });
    const storageError = await personalAuth().catch((error: Error) => error);
    expect(storageError).toBeInstanceOf(Error);
    expect((storageError as Error).message).toBe(
      "연결 설정에서 내 기기의 개인 실행을 승인하세요.",
    );
    const executionError = await api("/runtime", "").catch(
      (error: Error) => error,
    );
    expect((executionError as Error).message).toBe(
      "연결 설정에서 내 기기의 개인 실행을 승인하세요.",
    );
  });
  it("기기 owner 식별과 첨부 바이트를 원격 계정 호출 없이 사용한다", async () => {
    const blob = new Blob(["한글 첨부"], { type: "text/plain" });
    let stored: { base64: string; mime: string } | undefined;
    const call = vi.fn(async (action: string, payload: unknown) => {
      if (action === "personalAuth") return auth;
      if (action === "putPersonalAsset") {
        stored = payload as typeof stored;
        return {
          id: "a",
          url: "personal-asset:a",
          mime: "text/plain",
          size: blob.size,
        };
      }
      if (action === "readPersonalAsset") return stored;
      throw new Error(action);
    });
    vi.stubGlobal("workanythingPersonal", { call });
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect(await personalAuth()).toEqual(auth);
    await putPersonalAsset(blob, "canvas", "내용.txt");
    expect(call).toHaveBeenCalledWith(
      "putPersonalAsset",
      expect.objectContaining({
        canvasId: "canvas",
        name: "내용.txt",
        mime: "text/plain",
      }),
    );
    expect(await (await readPersonalAsset("personal-asset:a")).text()).toBe(
      "한글 첨부",
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it("공통 Y 문서 명령과 undo로 편집하고 owner ACK 뒤 저장·재열기한다", async () => {
    const owner = new Y.Doc();
    vi.stubGlobal("workanythingPersonal", {
      call: vi.fn(async (action: string, payload: { state?: string }) => {
        if (action === "saveDocument")
          Y.applyUpdate(owner, decode(payload.state!));
        return { state: encode(Y.encodeStateAsUpdate(owner)), revision: "1" };
      }),
    });
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const session = new DocumentSession("canvas", auth);
    sessions.push(session);
    await vi.waitFor(() => expect(session.snapshot().localReady).toBe(true));
    session.add(note());
    expect(session.snapshot()).toMatchObject({
      mode: "personal",
      role: "admin",
      pending: 0,
      localStored: false,
    });
    await session.flushLocal();
    expect(session.snapshot().localStored).toBe(true);
    session.undo();
    expect(session.snapshot().objects).toHaveLength(0);
    session.redo();
    await session.flushLocal();
    session.destroy();
    sessions = [];
    const reopened = new DocumentSession("canvas", auth);
    sessions.push(reopened);
    await vi.waitFor(() => expect(reopened.snapshot().objects).toHaveLength(1));
    expect(reopened.snapshot().objects[0].text).toBe("서버 없이 보존");
    expect(fetch).not.toHaveBeenCalled();
    owner.destroy();
  });

  it("owner 저장 실패에서 편집을 유지하고 재시도 완료 전 성공을 표시하지 않는다", async () => {
    const owner = new Y.Doc();
    let fail = false;
    vi.stubGlobal("workanythingPersonal", {
      call: vi.fn(async (action: string, payload: { state?: string }) => {
        if (action === "saveDocument") {
          if (fail) throw new Error("disk full");
          Y.applyUpdate(owner, decode(payload.state!));
        }
        return { state: encode(Y.encodeStateAsUpdate(owner)), revision: "1" };
      }),
    });
    const session = new DocumentSession("canvas", auth);
    sessions.push(session);
    await vi.waitFor(() => expect(session.snapshot().localStored).toBe(true));
    fail = true;
    session.add(note());
    await expect(session.flushLocal()).rejects.toThrow("disk full");
    expect(session.snapshot()).toMatchObject({
      localStored: false,
      objects: [expect.objectContaining({ id: "note" })],
    });
    expect(session.snapshot().localError).toContain("저장 실패");
    fail = false;
    await session.retryStorage();
    expect(session.snapshot()).toMatchObject({
      localStored: true,
      localError: "",
    });
    expect(owner.getMap("objects").size).toBe(1);
    owner.destroy();
  });

  it("CLI가 저장한 변경을 다시 읽어 병합하며 개인 undo가 CLI 변경을 취소하지 않는다", async () => {
    const owner = new Y.Doc();
    vi.stubGlobal("workanythingPersonal", {
      call: vi.fn(async (action: string, payload: { state?: string }) => {
        if (action === "saveDocument")
          Y.applyUpdate(owner, decode(payload.state!));
        return { state: encode(Y.encodeStateAsUpdate(owner)), revision: "1" };
      }),
    });
    const session = new DocumentSession("canvas", auth);
    sessions.push(session);
    await vi.waitFor(() => expect(session.snapshot().localReady).toBe(true));
    session.add(note("ui"));
    await session.flushLocal();
    insertObject(owner, note("cli"));
    await vi.waitFor(() => expect(session.snapshot().objects).toHaveLength(2), {
      timeout: 2200,
    });
    session.undo();
    expect(session.snapshot().objects.map((object) => object.id)).toEqual([
      "cli",
    ]);
    owner.destroy();
  });
  it("본문 자동 저장 성공이 첨부·보기 위치 저장 오류를 숨기지 않는다", async () => {
    const owner = new Y.Doc();
    vi.stubGlobal("workanythingPersonal", {
      call: vi.fn(async (action: string, payload: { state?: string }) => {
        if (action === "saveDocument")
          Y.applyUpdate(owner, decode(payload.state!));
        return { state: encode(Y.encodeStateAsUpdate(owner)), revision: "2" };
      }),
    });
    const session = new DocumentSession("canvas", auth);
    sessions.push(session);
    await vi.waitFor(() => expect(session.snapshot().localStored).toBe(true));
    session.reportStorageFailure(new Error("보기 위치 저장 실패"));
    session.add(note());
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(session.snapshot()).toMatchObject({
      localStored: false,
      localError: "기기 저장 실패 · 보기 위치 저장 실패",
      revision: "2",
    });
    // The UI retries failed metadata before asking the session for this explicit retry.
    await session.retryStorage();
    expect(session.snapshot()).toMatchObject({
      localStored: true,
      localError: "",
    });
    owner.destroy();
  });
  it("저장 ACK를 기다리는 동안 새로 입력한 내용은 저장 완료로 표시하지 않는다", async () => {
    const owner = new Y.Doc();
    let delayed = false,
      release: (() => void) | undefined;
    vi.stubGlobal("workanythingPersonal", {
      call: vi.fn(async (action: string, payload: { state?: string }) => {
        if (action === "saveDocument") {
          const update = decode(payload.state!);
          if (delayed) {
            delayed = false;
            await new Promise<void>((resolve) => {
              release = resolve;
            });
          }
          Y.applyUpdate(owner, update);
        }
        return { state: encode(Y.encodeStateAsUpdate(owner)), revision: "2" };
      }),
    });
    const session = new DocumentSession("canvas", auth);
    sessions.push(session);
    await vi.waitFor(() => expect(session.snapshot().localStored).toBe(true));
    session.add(note());
    delayed = true;
    const saving = session.flushLocal();
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    session.update("note", { title: "ACK 대기 중 새 편집" });
    release!();
    await saving;
    expect(session.snapshot().localStored).toBe(false);
    await session.flushLocal();
    expect(session.snapshot().localStored).toBe(true);
    expect(
      (owner.getMap("objects").get("note") as Y.Map<unknown>).get("title"),
    ).toBe("ACK 대기 중 새 편집");
    owner.destroy();
  });
  it("한글 조합 중 owner의 CLI 변경을 대기하고 조합 종료 뒤 병합한다", async () => {
    const owner = new Y.Doc();
    let reads = 0;
    vi.stubGlobal("workanythingPersonal", {
      call: vi.fn(async (action: string, payload: { state?: string }) => {
        if (action === "saveDocument")
          Y.applyUpdate(owner, decode(payload.state!));
        if (action === "readDocument") reads++;
        return { state: encode(Y.encodeStateAsUpdate(owner)), revision: "2" };
      }),
    });
    const session = new DocumentSession("canvas", auth);
    sessions.push(session);
    await vi.waitFor(() => expect(session.snapshot().localStored).toBe(true));
    const composition = Symbol("한국어 입력");
    let composing = true;
    session.beginComposition(composition, () => composing);
    insertObject(owner, note("cli-during-ime"));
    await vi.waitFor(() => expect(reads).toBeGreaterThanOrEqual(2), {
      timeout: 2200,
    });
    expect(session.snapshot().objects).toHaveLength(0);
    composing = false;
    session.endComposition(composition);
    await vi.waitFor(() => expect(session.snapshot().objects).toHaveLength(1));
    expect(session.snapshot().objects[0].id).toBe("cli-during-ime");
    owner.destroy();
  });
  it("100개를 넘는 자신의 CLI 명령 delta를 전체 state보다 먼저 적용해 명령별 undo한다", async () => {
    const owner = new Y.Doc();
    insertObject(owner, note("before-session"));
    const commands: { cursor: number; actor: string; update: string }[] = [];
    vi.stubGlobal("workanythingPersonal", {
      call: vi.fn(
        async (
          action: string,
          payload: { state?: string; afterCommand?: number },
        ) => {
          if (action === "saveDocument")
            Y.applyUpdate(owner, decode(payload.state!));
          const pending =
            payload.afterCommand === undefined
              ? []
              : commands.filter(
                  (command) => command.cursor > payload.afterCommand!,
                );
          const page = pending.slice(0, 100);
          return {
            state: encode(Y.encodeStateAsUpdate(owner)),
            revision: "commands",
            commandUpdates: page,
            commandCursor:
              payload.afterCommand === undefined
                ? commands.length
                : (page.at(-1)?.cursor ?? payload.afterCommand),
            moreCommands: pending.length > page.length,
          };
        },
      ),
    });
    const session = new DocumentSession("canvas", auth);
    sessions.push(session);
    await vi.waitFor(() => expect(session.snapshot().localStored).toBe(true));
    expect(session.undoManager.canUndo()).toBe(false);
    for (let index = 0; index < 102; index++) {
      const before = Y.encodeStateVector(owner);
      insertObject(owner, note(`cli-${index}`));
      commands.push({
        cursor: index + 1,
        actor: auth.user.id,
        update: encode(Y.encodeStateAsUpdate(owner, before)),
      });
    }
    await vi.waitFor(
      () => expect(session.snapshot().objects).toHaveLength(103),
      { timeout: 2500 },
    );
    expect(session.undoManager.undoStack).toHaveLength(102);
    session.undo();
    expect(session.objects.has("cli-101")).toBe(false);
    expect(session.objects.has("before-session")).toBe(true);
    session.redo();
    expect(session.objects.has("cli-101")).toBe(true);
    owner.destroy();
  });
  it("개인 에이전트 적용 ACK 뒤 즉시 갱신하면 undo가 직전 명령만 되돌린다", async () => {
    const owner = new Y.Doc(),
      commands: { cursor: number; actor: string; update: string }[] = [];
    vi.stubGlobal("workanythingPersonal", {
      call: vi.fn(
        async (
          action: string,
          payload: { state?: string; afterCommand?: number },
        ) => {
          if (action === "saveDocument")
            Y.applyUpdate(owner, decode(payload.state!));
          return {
            state: encode(Y.encodeStateAsUpdate(owner)),
            revision: String(commands.length),
            commandCursor: commands.length,
            commandUpdates:
              payload.afterCommand === undefined
                ? []
                : commands.filter(
                    (command) => command.cursor > payload.afterCommand!,
                  ),
            moreCommands: false,
          };
        },
      ),
    });
    const session = new DocumentSession("canvas", auth);
    sessions.push(session);
    await vi.waitFor(() => expect(session.snapshot().localStored).toBe(true));
    const record = (change: () => void) => {
      const before = Y.encodeStateVector(owner);
      change();
      commands.push({
        cursor: commands.length + 1,
        actor: auth.user.id,
        update: encode(Y.encodeStateAsUpdate(owner, before)),
      });
    };
    record(() => insertObject(owner, note()));
    await session.refreshPersonal();
    record(() =>
      (owner.getMap("objects").get("note") as Y.Map<unknown>).set(
        "title",
        "에이전트 변경",
      ),
    );
    await session.refreshPersonal();
    expect(session.snapshot().objects[0].title).toBe("에이전트 변경");
    session.undo();
    expect(session.snapshot().objects).toHaveLength(1);
    expect(session.snapshot().objects[0].title).toBe("개인 메모");
    owner.destroy();
  });
});

describe("팀 endpoint와 캐시 영역", () => {
  it("개인 실행을 기기 bridge로만 요청하고 협업 API 자동 접근을 차단한다", async () => {
    const call = vi.fn(
      async (_action: string, request: { responseType: string }) =>
        request.responseType === "blob"
          ? { base64: btoa("frame"), mime: "image/png" }
          : { enabled: true },
    );
    vi.stubGlobal("workanythingPersonal", { call });
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect(await api("/runtime", "")).toEqual({ enabled: true });
    expect(call).toHaveBeenCalledWith("deviceRequest", {
      path: "/runtime",
      method: "GET",
      body: undefined,
      responseType: "json",
    });
    expect(
      await (
        await fetchApi("/canvases/canvas/runtime/browsers/id/frame", "")
      ).text(),
    ).toBe("frame");
    await expect(api("/projects", "")).rejects.toThrow("로그인");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("기존 기기 binding은 원래 origin의 인증 영역에만 복사하며 원본을 보존한다", () => {
    const user = { id: "binding-user", name: "이름", email: "" };
    const legacy = "workanything.runtime.v1.binding-user.canvas.object";
    localStorage.setItem(legacy, JSON.stringify({ terminalId: "original" }));
    const original = {
      token: "binding-original",
      user,
      serverUrl: location.origin,
    };
    const external = {
      token: "binding-external",
      user,
      serverUrl: "https://another.example",
    };
    expect(
      readScopedBinding("runtime", external, "canvas", "object", {}),
    ).toEqual({});
    expect(
      readScopedBinding(
        "runtime",
        { ...original, scope: "personal" },
        "canvas",
        "object",
        {},
      ),
    ).toEqual({});
    expect(
      readScopedBinding("runtime", original, "canvas", "object", {}),
    ).toEqual({ terminalId: "original" });
    expect(localStorage.getItem(legacy)).not.toBeNull();
    expect(
      localStorage.getItem(
        scopedLocalKey("runtime", original, "canvas", "object"),
      ),
    ).not.toBeNull();
  });
  it("인증 binary 요청의 다른 authority 전송과 동일 토큰의 endpoint 충돌을 차단한다", async () => {
    const user = { id: "collision-user", name: "이름", email: "" };
    registerAuth({
      token: "binary-scope",
      user,
      serverUrl: "https://selected.example",
    });
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await expect(
      fetchApi("https://unrelated.example/api/assets/id", "binary-scope"),
    ).rejects.toThrow("선택한 서버");
    registerAuth({
      token: "same-token-collision",
      user,
      serverUrl: "https://first.example",
    });
    registerAuth({
      token: "same-token-collision",
      user,
      serverUrl: "https://second.example",
    });
    expect(() => apiUrl("/projects", "same-token-collision")).toThrow(
      "대상 서버",
    );
    expect(
      apiUrl("/projects", "same-token-collision", "https://first.example"),
    ).toBe("https://first.example/api/projects");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("같은 계정·문서 ID도 서버가 다르면 캐시 영역을 구분한다", () => {
    const user = { id: "same-user", name: "이름", email: "" };
    const a = registerAuth({
      token: "a",
      user,
      serverUrl: "https://a.example",
    });
    const b = registerAuth({
      token: "b",
      user,
      serverUrl: "https://b.example",
    });
    expect(authScope(a)).not.toBe(authScope(b));
    expect(authScope(a)).not.toBe(authScope({ ...a, scope: "personal" }));
    expect(apiUrl("/projects", "a")).toBe("https://a.example/api/projects");
    expect(apiUrl("/projects", "b")).toBe("https://b.example/api/projects");
  });
  it("로그인은 지정한 endpoint만 호출하고 비밀정보를 포함한 서버 주소를 거부한다", async () => {
    const fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true }),
    }));
    vi.stubGlobal("fetch", fetch);
    await api(
      "/auth/login",
      null,
      "POST",
      { email: "a" },
      "https://team.example/",
    );
    expect(fetch).toHaveBeenCalledWith(
      "https://team.example/api/auth/login",
      expect.objectContaining({ method: "POST" }),
    );
    expect(() =>
      normalizeServerUrl("https://name:secret@team.example"),
    ).toThrow();
    expect(() => normalizeServerUrl("https://team.example/other")).toThrow();
  });
});
