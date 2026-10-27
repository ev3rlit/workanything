import { beforeEach, describe, expect, it, vi } from "vitest";
import { createUiScreen, readScreen } from "./progressiveUi";
const storage = vi.hoisted(() => ({
  records: new Map<string, unknown>(),
  get: vi.fn(),
  set: vi.fn(),
  remove: vi.fn(),
}));
vi.mock("./personalStore", () => ({
  getPersonalTransfer: storage.get,
  setPersonalTransfer: storage.set,
  deletePersonalTransfer: storage.remove,
}));
import {
  archiveUiDraft,
  clearUiDraft,
  clearUiGenerationInput,
  createUiGenerationInput,
  deleteUiDraftArchive,
  exportUiDraftRecovery,
  listUiDrafts,
  listCanvasUiDrafts,
  markUiDraftAdopted,
  restoreArchivedUiDraft,
  restoreUiGenerationInput,
  restoreUiDraft,
  registerUiDraftTarget,
  saveEditedUiDraft,
  saveUiGenerationInput,
  saveUiDraft,
  saveUiReviewedRequest,
  listUiReviewedRequests,
  uiLocalSnapshot,
  uiLocalKey,
  updateUiLocal,
  type UiDraft,
} from "./progressiveSession";
import type { DocumentSession } from "./document";
import { createHash } from "node:crypto";
import {
  buildUiGenerationRequest,
  serializeUiGenerationPrompt,
  type UiGenerationRequestV1,
} from "./uiGenerationContext";

let nextKey = 0;
const key = () => `private-draft-test-${++nextKey}`;
function draft(runId = "run-1"): UiDraft {
  const screen = readScreen(createUiScreen("screen-one"))!;
  return {
    runId,
    baseRevision: "1",
    baseScreen: JSON.stringify(screen),
    screen,
    status: "ready",
    source: "fixture",
    capability: "patch-stream",
    errors: [],
    events: [],
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
beforeEach(() => {
  storage.records.clear();
  storage.get
    .mockReset()
    .mockImplementation(async (k: string) =>
      structuredClone(storage.records.get(k) ?? null),
    );
  storage.set
    .mockReset()
    .mockImplementation(async (k: string, value: unknown) => {
      storage.records.set(k, structuredClone(value));
    });
  storage.remove.mockReset().mockImplementation(async (k: string) => {
    storage.records.delete(k);
  });
});

describe("Private UI draft persistence lifecycle", () => {
  it("serializes clear after pending writes and rejects a retired run's late publication", async () => {
    const k = key(),
      pending = deferred<void>(),
      first = draft();
    storage.set.mockImplementationOnce(async (name: string, value: unknown) => {
      await pending.promise;
      storage.records.set(name, structuredClone(value));
    });
    const write = saveUiDraft(k, first);
    await Promise.resolve();
    const clear = clearUiDraft(k, first.runId);
    expect(uiLocalSnapshot(k).draft).toBeUndefined();
    await saveUiDraft(k, { ...first, status: "canceled" });
    expect(uiLocalSnapshot(k).draft).toBeUndefined();
    pending.resolve();
    await Promise.all([write, clear]);
    expect(storage.records.has(k)).toBe(false);
    expect(storage.remove).toHaveBeenCalledTimes(1);
    await restoreUiDraft(k, first.screen.screenId);
    expect(uiLocalSnapshot(k).draft).toBeUndefined();
  });
  it("cannot restore a stale in-flight read after clear or a new run", async () => {
    const k = key(),
      pending = deferred<unknown>(),
      old = draft();
    storage.get.mockImplementationOnce(() => pending.promise);
    const restoring = restoreUiDraft(k, old.screen.screenId);
    await Promise.resolve();
    await clearUiDraft(k, old.runId);
    const replacement = draft("new-run");
    await saveUiDraft(k, replacement);
    pending.resolve(old);
    await restoring;
    expect(uiLocalSnapshot(k).draft?.runId).toBe("new-run");
    await clearUiDraft(k, old.runId);
    expect(uiLocalSnapshot(k).draft?.runId).toBe("new-run");
    expect((storage.records.get(k) as UiDraft).runId).toBe("new-run");
  });
  it("shows the original without deleting or re-restoring the preserved draft", async () => {
    const k = key(),
      value = draft();
    await saveUiDraft(k, value);
    updateUiLocal(k, { previewDraft: false });
    await restoreUiDraft(k, value.screen.screenId);
    expect(uiLocalSnapshot(k).draft?.runId).toBe(value.runId);
    expect(uiLocalSnapshot(k).previewDraft).toBe(false);
    expect(storage.remove).not.toHaveBeenCalled();
    updateUiLocal(k, { previewDraft: true });
    expect(uiLocalSnapshot(k).draft?.screen).toEqual(value.screen);
  });
  it("restores an interrupted empty or partial safe draft as canceled", async () => {
    for (const root of ["", "layout"]) {
      const k = key(),
        value = draft();
      value.status = "streaming";
      value.screen.ui = {
        root,
        elements: root
          ? {
              layout: {
                type: "Stack",
                props: {},
                children: ["not-received-yet"],
              },
            }
          : {},
      };
      storage.records.set(k, value);
      await restoreUiDraft(k, "screen-one");
      expect(uiLocalSnapshot(k).draft?.status).toBe("canceled");
      expect(uiLocalSnapshot(k).draft?.screen.ui).toEqual(value.screen.ui);
    }
  });
  it("rejects malformed, unsafe, foreign-screen and oversized recovery records without deleting them", async () => {
    const unsafe = draft();
    unsafe.screen.ui.elements.button.props.onClick = "fetch('/api')";
    for (const value of [
      "wrong",
      { screen: null },
      { ...draft(), events: [{}] },
      { ...draft(), errors: [4] },
      { ...draft(), baseScreen: "not JSON" },
      unsafe,
      { ...draft(), screen: { ...draft().screen, screenId: "another-screen" } },
      { ...draft(), baseScreen: "x".repeat(900001) },
    ]) {
      const k = key();
      storage.records.set(k, value);
      await expect(restoreUiDraft(k, "screen-one")).rejects.toThrow(
        /보존 초안/,
      );
      expect(uiLocalSnapshot(k).draft).toBeUndefined();
      expect(storage.records.get(k)).toEqual(value);
    }
    expect(storage.remove).not.toHaveBeenCalled();
  });
  it("reports a failed deletion and does not revive the applied draft in the active session", async () => {
    const k = key(),
      value = draft();
    await saveUiDraft(k, value);
    storage.remove.mockRejectedValueOnce(new Error("offline owner"));
    await expect(clearUiDraft(k, value.runId)).rejects.toThrow("offline owner");
    await Promise.resolve();
    await restoreUiDraft(k, value.screen.screenId);
    expect(uiLocalSnapshot(k).draft).toBeUndefined();
    expect(uiLocalSnapshot(k).storageError).toContain("갱신하지 못했습니다");
    expect(storage.records.has(k)).toBe(true);
  });
});

const target = {
  canvasId: "canvas-one",
  objectId: "screen-one",
  screenId: "screen-one",
};
const scopedKey = (scope = "personal.user") =>
  `pui.${scope}-${++nextKey}.${target.objectId}.${target.canvasId}`;
function requestedDraft(runId = "request-run"): UiDraft {
  const object = createUiScreen(target.objectId),
    screen = readScreen(object)!;
  const request = buildUiGenerationRequest({
    requestId: `request-${runId}`,
    createdAt: "2026-10-25T06:00:00.000Z",
    objects: [object],
    target: { ...target, scope: "screen" },
    revision: "1",
    brief: { prompt: "문화센터 예약 화면을 수정하세요." },
    connection: { source: "fixture", capability: "patch-stream" },
  });
  return {
    ...draft(runId),
    screen,
    baseScreen: JSON.stringify(screen),
    request,
  };
}
describe("Scoped request snapshots and versioned private alternatives", () => {
  it("archives/restores/deduplicates Rust-sorted JSON maps while preserving exact strings and array order", async () => {
    const sortMaps = (value: unknown): unknown =>
      Array.isArray(value)
        ? value.map(sortMaps)
        : value && typeof value === "object"
          ? Object.fromEntries(
              Object.entries(value)
                .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
                .map(([key, entry]) => [key, sortMaps(entry)]),
            )
          : value;
    storage.set.mockImplementation(async (name: string, value: unknown) =>
      storage.records.set(name, sortMaps(JSON.parse(JSON.stringify(value)))),
    );
    const k = scopedKey(),
      first = requestedDraft("rust-order-first"),
      second = requestedDraft("rust-order-second"),
      request = structuredClone(first.request!) as UiGenerationRequestV1,
      ruleText = '# 규칙\r\n{"z":2,"a":1}\r\n',
      rawText = '```jsonl\r\n{"z":2,"a":1}\r\n```\r\n';
    request.brief.assumptions = ["둘째", "첫째"];
    request.proposedDesignContext = {
      format: "workanything.ui-design-context.v1",
      rules: {
        "rule-order": {
          sourceRevision: "1",
          text: ruleText,
          sha256: createHash("sha256").update(ruleText).digest("hex"),
        },
      },
    };
    first.request = request;
    first.rawOutput = { text: rawText, fileName: "원문.jsonl" };
    await saveUiDraft(k, first);
    const originalBase = first.baseScreen,
      a = (await archiveUiDraft(k))!;
    await saveUiDraft(k, second);
    const b = (await archiveUiDraft(k))!;
    const restored = await restoreArchivedUiDraft(k, a.alternativeId);
    expect(restored.baseScreen).not.toBe(originalBase);
    expect(JSON.parse(restored.baseScreen)).toEqual(JSON.parse(originalBase));
    expect((await archiveUiDraft(k))?.alternativeId).toBe(a.alternativeId);
    expect((await listUiDrafts(k)).map((value) => value.alternativeId)).toEqual(
      [a.alternativeId, b.alternativeId],
    );
    vi.resetModules();
    const restarted = await import("./progressiveSession");
    await restarted.restoreUiDraft(k, target.screenId, target);
    expect((await restarted.archiveUiDraft(k))?.alternativeId).toBe(
      a.alternativeId,
    );
    const archives = await restarted.listUiDrafts(k),
      saved = archives.find(
        (value) => value.alternativeId === a.alternativeId,
      )!;
    expect(saved.rawOutput?.text).toBe(rawText);
    expect(saved.request).toMatchObject({
      brief: { assumptions: ["둘째", "첫째"] },
      proposedDesignContext: { rules: { "rule-order": { text: ruleText } } },
    });
    expect((await restarted.exportUiDraftRecovery(k)).active).toEqual(
      storage.records.get(k),
    );
    // JSON-looking model text is still an exact string, never parsed to compare.
    const rawKey = scopedKey(),
      rawDraft = requestedDraft("raw-order");
    rawDraft.rawOutput = { text: '{"z":2,"a":1}\r\n' };
    await saveUiDraft(rawKey, rawDraft);
    const rawA = (await archiveUiDraft(rawKey))!;
    await saveUiDraft(rawKey, {
      ...rawDraft,
      rawOutput: { text: '{"a":1,"z":2}\r\n' },
    });
    const rawB = (await archiveUiDraft(rawKey))!;
    expect(rawB.alternativeId).not.toBe(rawA.alternativeId);
    expect(
      (await listUiDrafts(rawKey)).map((value) => value.rawOutput?.text),
    ).toEqual(['{"z":2,"a":1}\r\n', '{"a":1,"z":2}\r\n']);
  });
  it("still rejects changed text or reordered arrays under an existing request ID after Rust sorting", async () => {
    const sortMaps = (value: unknown): unknown =>
      Array.isArray(value)
        ? value.map(sortMaps)
        : value && typeof value === "object"
          ? Object.fromEntries(
              Object.entries(value)
                .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
                .map(([key, entry]) => [key, sortMaps(entry)]),
            )
          : value;
    storage.set.mockImplementation(async (name: string, value: unknown) =>
      storage.records.set(name, sortMaps(JSON.parse(JSON.stringify(value)))),
    );
    for (const change of ["text", "array"] as const) {
      const k = scopedKey(),
        first = requestedDraft(`same-request-${change}`),
        original = structuredClone(first.request!) as UiGenerationRequestV1;
      original.brief.prompt = "원문\r\n유지";
      original.brief.assumptions = ["첫째", "둘째"];
      first.request = original;
      await saveUiDraft(k, first);
      await archiveUiDraft(k);
      const changed = structuredClone(original);
      if (change === "text") changed.brief.prompt = "원문\n유지";
      else changed.brief.assumptions.reverse();
      const next = {
        ...first,
        runId: `different-run-${change}`,
        request: changed,
      };
      await saveUiDraft(k, next);
      await expect(archiveUiDraft(k)).rejects.toThrow(
        /같은 ID의 다른 요청 원문/,
      );
      expect(await listUiDrafts(k)).toHaveLength(1);
      const exported = await exportUiDraftRecovery(k);
      expect(
        (
          Object.values(exported.requests)[0] as {
            request: UiGenerationRequestV1;
          }
        ).request.brief,
      ).toEqual(original.brief);
    }
  });
  it("preserves declared request provenance while HTTP negotiation observes final-only and survives archive/restore", async () => {
    for (const transport of [undefined, "local-http", "remote-http"] as const) {
      const k = scopedKey(),
        value = requestedDraft(`negotiation-${transport ?? "legacy"}`),
        request = structuredClone(value.request!) as UiGenerationRequestV1;
      request.connection = {
        source: "model",
        profileId: "own-http",
        capability: "patch-stream",
        ...(transport ? { transport } : {}),
      };
      value.request = request;
      value.source = "model";
      const starting = {
        ...value,
        status: "streaming" as const,
        screen: { ...value.screen, ui: { root: "", elements: {} } },
        rawOutput: { text: "" },
      };
      await saveUiDraft(k, starting);
      await saveUiDraft(k, { ...starting, capability: "final-only" });
      await saveUiDraft(k, { ...value, capability: "final-only" });
      expect(uiLocalSnapshot(k).draft?.capability).toBe("final-only");
      expect(uiLocalSnapshot(k).draft?.request?.connection.capability).toBe(
        "patch-stream",
      );
      await expect(saveUiDraft(k, value)).rejects.toThrow(/역방향/);
      const changed = structuredClone(request);
      changed.brief.prompt = "같은 실행의 요청을 몰래 교체";
      await expect(
        saveUiDraft(k, {
          ...value,
          capability: "final-only",
          request: changed,
        }),
      ).rejects.toThrow(/snapshot/);
      const saved = (await archiveUiDraft(k))!;
      expect(saved.capability).toBe("final-only");
      expect(
        saved.request.format === "workanything.ui-generation-request.v1" &&
          saved.request.connection.capability,
      ).toBe("patch-stream");
      await clearUiDraft(k, value.runId);
      await restoreArchivedUiDraft(k, saved.alternativeId, target.screenId);
      expect(uiLocalSnapshot(k).draft?.capability).toBe("final-only");
      expect(uiLocalSnapshot(k).draft?.request?.connection).toEqual(
        request.connection,
      );
    }
  });
  it("rejects reverse, non-HTTP and non-model capability mismatches without overwriting raw recovery", async () => {
    for (const settings of [
      {
        source: "model",
        transport: "stdio",
        declared: "patch-stream",
        observed: "final-only",
      },
      {
        source: "model",
        transport: "local-http",
        declared: "final-only",
        observed: "patch-stream",
      },
      { source: "fixture", declared: "patch-stream", observed: "final-only" },
      { source: "file", declared: "patch-stream", observed: "final-only" },
    ] as const) {
      const k = scopedKey(),
        value = requestedDraft(`invalid-negotiation-${nextKey}`),
        request = structuredClone(value.request!) as UiGenerationRequestV1;
      request.connection = {
        source: settings.source,
        capability: settings.declared,
        ...(settings.source === "model"
          ? { profileId: "own-model", transport: settings.transport }
          : {}),
      };
      value.request = request;
      value.source = settings.source;
      value.capability = settings.observed;
      storage.records.set(k, value);
      await expect(restoreUiDraft(k, target.screenId, target)).rejects.toThrow(
        /출력 출처/,
      );
      expect(uiLocalSnapshot(k).draft).toBeUndefined();
      expect((await exportUiDraftRecovery(k)).active).toEqual(value);
    }
    const k = scopedKey(),
      value = requestedDraft("late-negotiation"),
      request = structuredClone(value.request!) as UiGenerationRequestV1;
    request.connection = {
      source: "model",
      profileId: "own-http",
      transport: "local-http",
      capability: "patch-stream",
    };
    value.request = request;
    value.source = "model";
    await saveUiDraft(k, { ...value, status: "streaming" });
    await expect(
      saveUiDraft(k, { ...value, capability: "final-only" }),
    ).rejects.toThrow(/역방향/);
    expect(uiLocalSnapshot(k).draft?.capability).toBe("patch-stream");
  });
  it("creates a trusted manual interaction flag only through explicit editing and preserves it through recovery", async () => {
    const k = scopedKey(),
      value = requestedDraft("manual-interactions");
    await expect(
      saveUiDraft(k, { ...value, manualInteractions: true }),
    ).rejects.toThrow(/수동 연결 수정 표식/);
    value.screen.interactions.go = {
      id: "go",
      elementId: "button",
      event: "press",
      action: { type: "back" },
    };
    value.rawOutput = { text: "original model bytes" };
    await saveUiDraft(k, value);
    const edited = structuredClone(value.screen);
    edited.interactions = {};
    await saveEditedUiDraft(k, edited, value.runId);
    expect(uiLocalSnapshot(k).draft?.manualInteractions).toBe(true);
    expect(uiLocalSnapshot(k).draft?.request).toEqual(value.request);
    expect(uiLocalSnapshot(k).draft?.rawOutput).toEqual(value.rawOutput);
    const archived = (await archiveUiDraft(k))!;
    expect(archived.manualInteractions).toBe(true);
    await clearUiDraft(k, value.runId);
    await restoreArchivedUiDraft(k, archived.alternativeId);
    await saveUiDraft(k, value);
    expect(uiLocalSnapshot(k).draft?.screen.interactions).toEqual({});
    expect(uiLocalSnapshot(k).draft?.manualInteractions).toBe(true);
    const unrelated = structuredClone(edited);
    unrelated.ui.elements.title.props.text = "한글 문구만 수정";
    await saveEditedUiDraft(k, unrelated);
    expect(uiLocalSnapshot(k).draft?.manualInteractions).toBe(true);
    const plainKey = scopedKey(),
      plain = requestedDraft("plain-edit"),
      plainScreen = structuredClone(plain.screen);
    await saveUiDraft(plainKey, plain);
    plainScreen.ui.elements.title.props.text = "연결을 건드리지 않음";
    await saveEditedUiDraft(plainKey, plainScreen);
    expect(uiLocalSnapshot(plainKey).draft?.manualInteractions).toBeUndefined();
  });
  it("explicitly edits canceled/error or restored drafts while retired producer output stays rejected", async () => {
    for (const status of ["canceled", "error"] as const) {
      const k = scopedKey(),
        value = {
          ...requestedDraft(`manual-${status}`),
          status,
          errors: ["원래 실행 중단 이유"],
          rawOutput: { text: "원래 모델 출력\r\n", truncated: false },
        };
      await saveUiDraft(k, value);
      const archived = (await archiveUiDraft(k))!;
      await clearUiDraft(k, value.runId);
      await restoreArchivedUiDraft(k, archived.alternativeId, target.screenId);
      const candidate = structuredClone(value.screen);
      candidate.ui.elements.title.props.text = "사용자가 직접 수정한 문구";
      await expect(
        saveEditedUiDraft(k, candidate, "changed-run"),
      ).rejects.toThrow(/바뀌었습니다/);
      await saveEditedUiDraft(k, candidate, value.runId);
      await saveUiDraft(k, { ...value, status: "ready" });
      expect(uiLocalSnapshot(k).draft).toMatchObject({
        runId: value.runId,
        status: "ready",
        errors: [],
        rawOutput: value.rawOutput,
        request: value.request,
      });
      expect(
        uiLocalSnapshot(k).draft?.screen.ui.elements.title.props.text,
      ).toBe("사용자가 직접 수정한 문구");
      expect((storage.records.get(k) as UiDraft).screen).toEqual(candidate);
      expect((await listUiDrafts(k))[0].screen).toEqual(value.screen);
    }
    const k = scopedKey(),
      streaming = {
        ...requestedDraft("manual-stream"),
        status: "streaming" as const,
      };
    await saveUiDraft(k, streaming);
    await expect(saveEditedUiDraft(k, streaming.screen)).rejects.toThrow(
      /실행|바뀌었습니다/,
    );
  });
  it("requires explicit discard of unsupported stored originals before replacement or form overwrite", async () => {
    const k = scopedKey(),
      original = {
        ...requestedDraft("unsupported"),
        format: "future-active-v9",
      };
    storage.records.set(k, original);
    await expect(restoreUiDraft(k, target.screenId, target)).rejects.toThrow();
    await expect(archiveUiDraft(k, { target })).rejects.toThrow();
    await expect(saveUiDraft(k, requestedDraft("next-valid"))).rejects.toThrow(
      /원문/,
    );
    expect((await exportUiDraftRecovery(k)).active).toEqual(original);
    await clearUiDraft(k);
    await saveUiDraft(k, requestedDraft("next-valid"));
    const form = {
      format: "future-form-v9",
      scopeKey: k,
      input: createUiGenerationInput(),
    };
    storage.records.set(`${k}.generation-input.v1`, form);
    await expect(restoreUiGenerationInput(k)).rejects.toThrow();
    const typed = createUiGenerationInput();
    typed.brief.prompt = "원문을 보존하며 새로 입력";
    await expect(saveUiGenerationInput(k, typed)).rejects.toThrow();
    const exported = await exportUiDraftRecovery(k);
    expect(exported.input).toEqual(form);
    expect(exported.memoryGenerationInput).toEqual(typed);
    await clearUiGenerationInput(k);
    await saveUiGenerationInput(k, typed);
    expect(uiLocalSnapshot(k).inputStorageError).toBeUndefined();
  });
  it("exports unsupported archive fields without silently stripping them during adoption or recovery", async () => {
    const k = scopedKey(),
      value = requestedDraft("future-archive");
    await saveUiDraft(k, value);
    const saved = (await archiveUiDraft(k))!,
      name = `${k}.alternative.v1.${encodeURIComponent(saved.alternativeId)}`,
      original = structuredClone(storage.records.get(name)) as {
        alternative: Record<string, unknown>;
      };
    original.alternative.change = {
      format: "future-scoped-change.v9",
      raw: "keep this unsupported proposal",
    };
    storage.records.set(name, original);
    expect(await listUiDrafts(k)).toEqual([]);
    expect(
      uiLocalSnapshot(k).recoveryIssues?.some(
        (issue) => issue.alternativeId === saved.alternativeId,
      ),
    ).toBe(true);
    await expect(
      markUiDraftAdopted(k, saved.alternativeId, {
        objectId: target.objectId,
        submittedRevision: null,
        adoptedAt: "2026-10-25T07:00:00Z",
      }),
    ).rejects.toThrow(/원문/);
    expect(
      (await exportUiDraftRecovery(k)).alternatives[saved.alternativeId],
    ).toEqual(original);
    expect(storage.records.get(name)).toEqual(original);
  });
  it("keeps a failed archive/request deletion exportable and allows an explicit retry without resurrection", async () => {
    const k = scopedKey(),
      value = requestedDraft("delete-retry");
    await saveUiDraft(k, value);
    const saved = (await archiveUiDraft(k))!;
    const name = `${k}.alternative.v1.${encodeURIComponent(saved.alternativeId)}`;
    storage.remove.mockRejectedValueOnce(Error("owner unavailable"));
    await expect(deleteUiDraftArchive(k, saved.alternativeId)).rejects.toThrow(
      "owner unavailable",
    );
    expect(await listUiDrafts(k)).toEqual([]);
    expect(
      (await exportUiDraftRecovery(k)).alternatives[saved.alternativeId],
    ).toEqual(storage.records.get(name));
    await deleteUiDraftArchive(k, saved.alternativeId);
    expect(storage.records.has(name)).toBe(false);
    expect(
      storage.records.has(
        `${k}.request.v1.${encodeURIComponent(saved.request.requestId)}`,
      ),
    ).toBe(false);
    expect(
      uiLocalSnapshot(k).recoveryIssues?.some(
        (issue) => issue.alternativeId === saved.alternativeId,
      ),
    ).not.toBe(true);
    expect(uiLocalSnapshot(k).draft?.runId).toBe(value.runId);
  });
  it("preserves a validated oversized request and raw UTF-8 output without authorizing a model call", async () => {
    const k = scopedKey(),
      value = requestedDraft();
    const request = structuredClone(value.request!) as UiGenerationRequestV1;
    request.brief.prompt = "긴 한글 디자인 요청 ".repeat(2000);
    value.request = request;
    value.rawOutput = {
      text: "한".repeat(300000),
      fileName: "모델-원문.jsonl",
      truncated: true,
    };
    expect(() => serializeUiGenerationPrompt(request)).toThrow(/20000/);
    await saveUiDraft(k, value);
    updateUiLocal(k, { draft: undefined });
    await restoreUiDraft(k, target.screenId, target);
    expect(uiLocalSnapshot(k).draft?.request?.brief.prompt).toBe(
      request.brief.prompt,
    );
    expect(
      Object.isFrozen(uiLocalSnapshot(k).draft?.request?.base.screen),
    ).toBe(true);
    const archived = await archiveUiDraft(k);
    expect(archived?.rawOutput).toEqual(value.rawOutput);
    expect((await exportUiDraftRecovery(k)).active).toEqual(
      storage.records.get(k),
    );
  });
  it("blocks replacement until the exact current draft is archived and rejects the old run's late writes", async () => {
    const k = scopedKey(),
      first = requestedDraft("first"),
      second = requestedDraft("second");
    await saveUiDraft(k, first);
    await expect(saveUiDraft(k, second)).rejects.toThrow(/먼저 보관/);
    expect(uiLocalSnapshot(k).draft?.runId).toBe(first.runId);
    const archived = await archiveUiDraft(k, { name: "원본 보존" });
    await saveUiDraft(k, second);
    await saveUiDraft(k, {
      ...first,
      screen: { ...first.screen, theme: "dark" },
    });
    expect(uiLocalSnapshot(k).draft?.runId).toBe(second.runId);
    const history = await listUiDrafts(k);
    expect(history).toHaveLength(1);
    expect(history[0].alternativeId).toBe(archived!.alternativeId);
    expect(history[0].request).toEqual(first.request);
    await markUiDraftAdopted(k, history[0].alternativeId, {
      objectId: "new-adopted-screen",
      submittedRevision: "revision-2",
      adoptedAt: "2026-10-25T07:00:00.000Z",
    });
    expect((await listUiDrafts(k))[0].adopted?.objectId).toBe(
      "new-adopted-screen",
    );
    expect(uiLocalSnapshot(k).draft?.runId).toBe(second.runId);
  });
  it("migrates legacy data only with an explicit dotted-ID target and preserves exact raw unknown fields", async () => {
    const dotted = {
        canvasId: "canvas.with.dots",
        objectId: "screen.with.dots",
        screenId: "screen-one",
      },
      k = `pui.team.https%3A%2F%2Fserver.example.user.${dotted.objectId}.${dotted.canvasId}`,
      original = {
        ...draft("legacy"),
        status: "streaming",
        unknownLegacy: { bytes: "\r\n원문\r\n" },
      };
    storage.records.set(k, original);
    await restoreUiDraft(k, dotted.screenId);
    expect(await listUiDrafts(k)).toEqual([]);
    await expect(archiveUiDraft(k)).rejects.toThrow(/정확한 캔버스/);
    updateUiLocal(k, { draft: undefined });
    await restoreUiDraft(k, dotted.screenId, dotted);
    const history = await listUiDrafts(k);
    expect(history).toHaveLength(1);
    expect(history[0].request).toMatchObject({
      format: "workanything.ui-recovered-request.v1",
      target: dotted,
    });
    expect(history[0].request).not.toHaveProperty("connection");
    expect(history[0].status).toBe("canceled");
    const recovery = await exportUiDraftRecovery(k),
      record = recovery.alternatives[history[0].alternativeId] as {
        legacyRaw: unknown;
      };
    expect(recovery.active).toEqual(original);
    expect(record.legacyRaw).toEqual(original);
    updateUiLocal(k, { draft: undefined });
    await restoreUiDraft(k, dotted.screenId, dotted);
    expect(await listUiDrafts(k)).toHaveLength(1);
  });
  it("keeps legacy raw and the last safe memory screen when migration or archive index write fails", async () => {
    const k = scopedKey(),
      original = draft("quota-legacy");
    storage.records.set(k, original);
    storage.set.mockImplementation(async (name: string, value: unknown) => {
      if (name.endsWith(".alternatives.v1")) throw Error("quota");
      storage.records.set(name, structuredClone(value));
    });
    await expect(restoreUiDraft(k, target.screenId, target)).rejects.toThrow(
      "quota",
    );
    expect(storage.records.get(k)).toEqual(original);
    expect(uiLocalSnapshot(k).draft?.screen).toEqual(original.screen);
    expect(
      [...storage.records.keys()].filter(
        (name) =>
          name.startsWith(`${k}.alternative.v1.`) ||
          name.startsWith(`${k}.request.v1.`),
      ),
    ).toEqual([]);
    await expect(saveUiDraft(k, requestedDraft("replacement"))).rejects.toThrow(
      /먼저 보관/,
    );
    expect((await exportUiDraftRecovery(k)).active).toEqual(original);
  });
  it("retains malformed and unsupported request records with validation provenance and raw export", async () => {
    for (const mutate of [
      (value: UiDraft) => {
        (value as UiDraft & { format: string }).format =
          "workanything.ui-active-draft.future-v9";
      },
      (value: UiDraft) => {
        (
          value.request as UiGenerationRequestV1
        ).base.screen.ui.elements.title.props.text = "변조";
      },
      (value: UiDraft) => {
        (value.request as unknown as { format: string }).format = "future-v99";
      },
      (value: UiDraft) => {
        value.rawOutput = { text: "한".repeat(300001) };
      },
    ]) {
      const k = scopedKey(),
        original = structuredClone(requestedDraft());
      mutate(original);
      storage.records.set(k, original);
      await expect(
        restoreUiDraft(k, target.screenId, target),
      ).rejects.toThrow();
      expect(uiLocalSnapshot(k).draft).toBeUndefined();
      expect(uiLocalSnapshot(k).recoveryIssues?.[0].source).toBe("active");
      expect((await exportUiDraftRecovery(k)).active).toEqual(original);
    }
  });
  it("does not mix authorities or restore a pending archive read after caller cancellation", async () => {
    const k = scopedKey("team.server-a.user"),
      other = scopedKey("team.server-b.user"),
      first = requestedDraft("authority-one"),
      second = requestedDraft("authority-two");
    await saveUiDraft(k, first);
    const archived = (await archiveUiDraft(k))!;
    const index = storage.records.get(`${k}.alternatives.v1`);
    storage.records.set(`${other}.alternatives.v1`, structuredClone(index));
    expect(await listUiDrafts(other)).toEqual([]);
    expect(uiLocalSnapshot(other).recoveryIssues?.[0].source).toBe(
      "archive-index",
    );
    await expect(
      restoreArchivedUiDraft(other, archived.alternativeId),
    ).rejects.toThrow(/저장 범위/);
    await saveUiDraft(k, second);
    const waiting = deferred<unknown>(),
      started = deferred<void>(),
      recordKey = `${k}.alternative.v1.${encodeURIComponent(archived.alternativeId)}`,
      saved = structuredClone(storage.records.get(recordKey));
    storage.get.mockImplementation(async (name: string) => {
      if (name === recordKey) {
        started.resolve();
        return waiting.promise;
      }
      return structuredClone(storage.records.get(name) ?? null);
    });
    const restoring = restoreArchivedUiDraft(k, archived.alternativeId);
    await started.promise;
    await clearUiDraft(k, second.runId);
    waiting.resolve(saved);
    await expect(restoring).rejects.toThrow(/바뀌었습니다/);
    expect(uiLocalSnapshot(k).draft).toBeUndefined();
    expect(storage.records.has(k)).toBe(false);
    expect(uiLocalSnapshot(other).draft).toBeUndefined();
  });
  it("keeps cancellation/permission-recall output private and rejects later ready publications", async () => {
    const k = scopedKey(),
      value = requestedDraft("canceled-permission");
    await saveUiDraft(k, { ...value, status: "streaming" });
    await saveUiDraft(k, {
      ...value,
      status: "canceled",
      errors: ["호출자가 편집 권한 회수로 실행을 중단했습니다."],
    });
    await saveUiDraft(k, { ...value, status: "ready" });
    expect(uiLocalSnapshot(k).draft?.status).toBe("canceled");
    expect((storage.records.get(k) as UiDraft).status).toBe("canceled");
    const archived = (await archiveUiDraft(k))!;
    await clearUiDraft(k, value.runId);
    await restoreArchivedUiDraft(k, archived.alternativeId, target.screenId);
    expect(uiLocalSnapshot(k).draft?.status).toBe("canceled");
    await clearUiDraft(k, value.runId);
    await deleteUiDraftArchive(k, archived.alternativeId);
    await saveUiDraft(k, value);
    expect(uiLocalSnapshot(k).draft).toBeUndefined();
    expect(await listUiDrafts(k)).toEqual([]);
    // This is the storage consumer's cancellation boundary, not an auth/server integration test.
  });
  it("stores fresh scoped form inputs, retains invalid raw, and cannot overwrite newer typing with a late restore", async () => {
    const k = scopedKey(),
      first = createUiGenerationInput(),
      independent = createUiGenerationInput();
    first.references.push({
      id: "ref",
      kind: "markdown",
      objectId: "rule.with.dots",
      included: false,
    });
    expect(independent.references).toEqual([]);
    first.brief.prompt = "";
    await saveUiGenerationInput(k, first);
    updateUiLocal(k, { generationInput: undefined });
    await restoreUiGenerationInput(k);
    expect(uiLocalSnapshot(k).generationInput).toEqual(first);
    const raw = structuredClone(
      storage.records.get(`${k}.generation-input.v1`),
    );
    const badKey = scopedKey();
    storage.records.set(`${badKey}.generation-input.v1`, raw);
    await expect(restoreUiGenerationInput(badKey)).rejects.toThrow(/저장 범위/);
    expect((await exportUiDraftRecovery(badKey)).input).toEqual(raw);
    const pending = deferred<unknown>();
    updateUiLocal(k, { generationInput: undefined });
    storage.get.mockImplementationOnce(() => pending.promise);
    const restoring = restoreUiGenerationInput(k),
      next = { ...first, brief: { prompt: "복구 대기 중 새로 쓴 요청" } };
    await saveUiGenerationInput(k, next);
    pending.resolve(raw);
    await restoring;
    expect(uiLocalSnapshot(k).generationInput).toEqual(next);
  });
});

function directorySession(server?: string): DocumentSession {
  return {
    canvasId: target.canvasId,
    auth: {
      scope: server ? "team" : "personal",
      serverUrl: server,
      token: "not-exported",
      user: {
        id: `directory-user-${nextKey++}`,
        name: "사용자",
        email: "fixture@example.test",
      },
    },
    snapshot: () => ({ objects: [] }),
  } as unknown as DocumentSession;
}

describe("Durable reviewed external requests", () => {
  it("reopens the immutable reviewed baseline without a draft and preserves scoped/corrupt originals", async () => {
    const session = directorySession(),
      k = uiLocalKey(session, target.objectId);
    await registerUiDraftTarget(
      session,
      { id: target.objectId, title: "외부 출력 대기" },
      target.screenId,
    );
    const request = structuredClone(
      requestedDraft("external-reviewed").request!,
    ) as UiGenerationRequestV1;
    request.connection = { source: "file", capability: "final-only" };
    const original = structuredClone(request),
      prompts = ["\ufeff검토한 정확한 전송 원문\r\n끝  \r\n"];
    const saved = await saveUiReviewedRequest(k, request, prompts);
    expect(
      (await saveUiReviewedRequest(k, original, [...prompts])).reviewedAt,
    ).toBe(saved.reviewedAt);
    request.brief.prompt = "검토 뒤 사용자가 변경한 요청";
    prompts[0] = "검토 뒤 바뀐 전송 원문";
    expect((await listUiReviewedRequests(k))[0]).toEqual(saved);
    await expect(saveUiReviewedRequest(k, request, prompts)).rejects.toThrow(
      /같은 요청 ID/,
    );
    const wrongScope = structuredClone(original);
    wrongScope.target.canvasId = "another-canvas";
    await expect(
      saveUiReviewedRequest(k, wrongScope, saved.prompts),
    ).rejects.toThrow(/저장 범위/);
    await expect(
      saveUiReviewedRequest(k, { ...original, requestId: "too-large" }, [
        "한".repeat(6667),
      ]),
    ).rejects.toThrow(/20000/);
    await expect(
      saveUiReviewedRequest(
        k,
        {
          ...original,
          requestId: "not-file",
          connection: { source: "fixture", capability: "patch-stream" },
        },
        saved.prompts,
      ),
    ).rejects.toThrow(/final-only/);

    vi.resetModules();
    const restarted = await import("./progressiveSession");
    const rows = await restarted.listCanvasUiDrafts(session);
    expect(rows).toHaveLength(1);
    expect(rows[0].active).toBeUndefined();
    expect(rows[0].archives).toEqual([]);
    expect(rows[0].reviews).toEqual([saved]);
    expect(rows[0].reviews![0].request.base).toEqual(original.base);
    const recordKey = `${k}.reviewed-request.v1.${encodeURIComponent(original.requestId)}`;
    const corrupt = {
      ...(storage.records.get(recordKey) as Record<string, unknown>),
      format: "future-reviewed-v2",
      unknown: "정확한 복구 원문\r\n",
    };
    storage.records.set(recordKey, corrupt);
    expect(await restarted.listUiReviewedRequests(k)).toEqual([]);
    expect(restarted.uiLocalSnapshot(k).recoveryIssues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: "reviewed-request",
          requestId: original.requestId,
        }),
      ]),
    );
    await expect(
      restarted.saveUiReviewedRequest(k, original, saved.prompts),
    ).rejects.toThrow(/버전·저장 범위/);
    expect(
      (await restarted.exportUiDraftRecovery(k)).reviewedRequests[
        original.requestId
      ],
    ).toEqual(corrupt);
    expect(storage.records.get(recordKey)).toEqual(corrupt);
    await restarted.deleteUiReviewedRequest(k, original.requestId);
    expect(await restarted.listUiReviewedRequests(k)).toEqual([]);
    expect(storage.records.has(recordKey)).toBe(false);
    const indexKey = `${k}.reviewed-requests.v1`,
      badIndex = {
        format: "future-index",
        order: [original.requestId],
        scopeKey: k,
      };
    storage.records.set(indexKey, badIndex);
    expect(await restarted.listUiReviewedRequests(k)).toEqual([]);
    expect((await restarted.exportUiDraftRecovery(k)).reviewedIndex).toEqual(
      badIndex,
    );
    await expect(
      restarted.saveUiReviewedRequest(k, original, saved.prompts),
    ).rejects.toThrow(/목록/);
    expect(storage.records.get(indexKey)).toEqual(badIndex);
  });
});
describe("Private canvas draft target directory", () => {
  it("retains a deleted target across module restart without inventing a model request or restarting a stream", async () => {
    const session = directorySession(),
      k = uiLocalKey(session, target.objectId),
      value = { ...draft("deleted-target"), status: "streaming" as const };
    await registerUiDraftTarget(
      session,
      { id: target.objectId, title: "삭제 전 예약 화면" },
      target.screenId,
    );
    await saveUiDraft(k, value);
    expect((await listCanvasUiDrafts(session))[0].active?.status).toBe(
      "streaming",
    );
    vi.resetModules();
    const restarted = await import("./progressiveSession");
    const rows = await restarted.listCanvasUiDrafts(session);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      key: k,
      objectId: target.objectId,
      screenId: target.screenId,
      title: "삭제 전 예약 화면",
      active: { runId: value.runId, status: "canceled" },
      archives: [],
      issues: [],
    });
    expect(rows[0].active?.request).toBeUndefined();
    expect(restarted.uiLocalSnapshot(k).draft).toBeUndefined();
    expect(storage.records.get(k)).toEqual(value);
    expect((await restarted.exportUiDraftRecovery(k)).active).toEqual(value);
  });
  it("reconstructs keys under the current authority and never follows a forged directory key", async () => {
    const a = directorySession("https://server-a.example"),
      b = directorySession("https://server-b.example"),
      aKey = uiLocalKey(a, target.objectId);
    await registerUiDraftTarget(
      a,
      { id: target.objectId, title: "서버 A 개인 초안" },
      target.screenId,
    );
    await saveUiDraft(aKey, requestedDraft("directory-a"));
    await registerUiDraftTarget(
      b,
      { id: target.objectId, title: "서버 B 대상" },
      target.screenId,
    );
    const bDirectoryKey = [...storage.records.keys()].find(
        (key) =>
          key.startsWith("pui-targets.v1.") && key.includes("server-b.example"),
      )!,
      poisoned = structuredClone(storage.records.get(bDirectoryKey)) as {
        entries: Record<string, Record<string, unknown>>;
      };
    poisoned.entries[target.objectId].key = aKey;
    storage.records.set(bDirectoryKey, poisoned);
    storage.get.mockClear();
    const rows = await listCanvasUiDrafts(b);
    expect(rows[0].key).toBe(uiLocalKey(b, target.objectId));
    expect(rows[0].active).toBeUndefined();
    expect(rows[0].archives).toEqual([]);
    expect(storage.get.mock.calls.some(([key]) => key === aKey)).toBe(false);
    const aDirectory = [...storage.records.entries()].find(
      ([key]) =>
        key.startsWith("pui-targets.v1.") && key.includes("server-a.example"),
    )![1];
    storage.records.set(bDirectoryKey, structuredClone(aDirectory));
    await expect(listCanvasUiDrafts(b)).rejects.toThrow(/계정·서버·캔버스/);
    expect(storage.records.get(bDirectoryKey)).toEqual(aDirectory);
  });
  it("serializes directory registration and retries a failed cached association after a successful active save", async () => {
    const session = directorySession(),
      k = uiLocalKey(session, target.objectId);
    let rejectDirectory = true;
    storage.set.mockImplementation(async (name: string, value: unknown) => {
      if (name.startsWith("pui-targets.v1.") && rejectDirectory) {
        rejectDirectory = false;
        throw Error("directory quota");
      }
      storage.records.set(name, structuredClone(value));
    });
    await expect(
      registerUiDraftTarget(
        session,
        { id: target.objectId, title: "다시 보관할 대상" },
        target.screenId,
      ),
    ).rejects.toThrow("directory quota");
    await saveUiDraft(k, requestedDraft("directory-retry"));
    await Promise.all([
      registerUiDraftTarget(
        session,
        { id: "second.with.dots", title: "두 번째" },
        "second.with.dots",
      ),
      registerUiDraftTarget(
        session,
        { id: "세번째", title: "세 번째" },
        "세번째",
      ),
    ]);
    const rows = await listCanvasUiDrafts(session);
    expect(rows.map((row) => row.objectId).sort()).toEqual(
      [target.objectId, "second.with.dots", "세번째"].sort(),
    );
    expect(rows.find((row) => row.key === k)?.active?.runId).toBe(
      "directory-retry",
    );
    expect(
      uiLocalSnapshot(k).recoveryIssues?.some(
        (issue) => issue.source === "directory",
      ),
    ).not.toBe(true);
  });
});
