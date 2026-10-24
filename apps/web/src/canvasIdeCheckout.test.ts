import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { ApiError, authScope } from "./api";
import {
  createIdeProject,
  createIdeFile,
  ideDigest,
  replaceIdeText,
} from "./canvasIde";
import {
  insertObject,
  LOCAL_ORIGIN,
  objectFromMap,
  type DocumentSession,
} from "./document";
import {
  base64Bytes,
  bytesBase64,
  checkoutBytes,
  checkoutPrivateKey,
  decodeCheckoutSaved,
  utf8Checkout,
  type CheckoutReview,
} from "./canvasIdeCheckout";
import {
  CanvasIdeCheckoutStore,
  type CheckoutStorage,
  type CheckoutTransport,
} from "./canvasIdeCheckoutStore";

function fixture() {
  const project = createIdeProject(),
    a = createIdeFile(project.id, "a.txt", "managed A\r\n"),
    b = createIdeFile(project.id, "b.txt", "managed B\n"),
    doc = new Y.Doc(),
    objects = doc.getMap<Y.Map<unknown>>("objects");
  [project, a, b].forEach((object) => insertObject(doc, object));
  const undoManager = new Y.UndoManager(objects, {
    trackedOrigins: new Set([LOCAL_ORIGIN]),
  });
  const session = {
    doc,
    objects,
    undoManager,
    auth: {
      scope: "personal",
      token: "not-persisted-secret",
      user: { id: "fixture-user", name: "나", email: "" },
    },
    personal: true,
    canvasId: "fixture-canvas",
    editable: true,
    snapshot: () => ({
      objects: [...objects.values()].map(objectFromMap),
      pending: 0,
      localStored: true,
    }),
    flushLocal: async () => {},
    transact: (action: () => void) => doc.transact(action, LOCAL_ORIGIN),
  } as unknown as DocumentSession & { editable: boolean };
  const encoder = new TextEncoder(),
    disk = new Map<string, Uint8Array>([
      ["a.txt", encoder.encode("disk A\r\n")],
      ["b.txt", encoder.encode("disk B\n")],
      ["unselected.txt", encoder.encode("user dirty remains\n")],
    ]),
    saved = new Map<string, unknown>(),
    calls: { path: string; method: string; body?: any }[] = [];
  let hostId = "host-one",
    bindingId = "c".repeat(64),
    branch = "## main",
    head = "a".repeat(40),
    putHook: ((path: string) => void) | undefined;
  const storage: CheckoutStorage = {
    get: async (key) => saved.get(key) ?? null,
    put: async (key, value) => {
      saved.set(key, structuredClone(value));
    },
    remove: async (key) => {
      saved.delete(key);
    },
  };
  const transport: CheckoutTransport = async <T>(
    path: string,
    method = "GET",
    body?: unknown,
  ) => {
    calls.push({ path, method, body });
    const url = new URL(path, "http://fixture"),
      value = body as any;
    if (url.pathname === "/runtime")
      return {
        enabled: true,
        deviceOwned: true,
        localOwner: true,
        hostId,
      } as T;
    if (url.pathname.endsWith("/workspaces"))
      return {
        hostId,
        workspaces: [
          { workspaceId: "repo", bindingId },
          { workspaceId: "worktree", bindingId },
        ],
      } as T;
    if (url.pathname.endsWith("/files"))
      return {
        bindingId,
        entries: [...disk.keys()].map((name) => ({
          name,
          directory: false,
          symlink: false,
        })),
      } as T;
    if (url.pathname.endsWith("/file") && method === "GET") {
      const name = url.searchParams.get("path")!,
        bytes = disk.get(name);
      if (!bytes) throw new ApiError("NOT_FOUND", "파일 없음", 404);
      return {
        bindingId,
        encoding: "base64",
        content: bytesBase64(bytes),
        sha256: await ideDigest(bytes),
      } as T;
    }
    if (url.pathname.endsWith("/file") && method === "PUT") {
      putHook?.(value.path);
      const old = disk.get(value.path);
      if (
        !value.confirm ||
        value.expectedBindingId !== bindingId ||
        (old && value.expectedSha256 !== (await ideDigest(old))) ||
        (!old && value.expectedSha256 !== undefined)
      )
        throw new ApiError("FILE_CHANGED", "원본 SHA가 바뀌었습니다.", 409);
      const bytes = base64Bytes(value.content);
      disk.set(value.path, bytes);
      return { ok: true, sha256: await ideDigest(bytes), bindingId } as T;
    }
    if (url.pathname.includes("/git/"))
      return {
        view: url.searchParams.get("view"),
        target: "worktree",
        output: branch + "\n M unselected.txt\n",
        base: null,
        head,
        observedHead: head,
        capturedAtUnixSeconds: 1,
        truncated: false,
        runtimeOnly: true,
      } as T;
    throw Error("fixture endpoint missing: " + path);
  };
  const client = new CanvasIdeCheckoutStore(
    session,
    project.id,
    transport,
    storage,
  );
  const connect = async () => {
    await client.connect();
    await client.selectWorkspace("repo");
  };
  return {
    project,
    a,
    b,
    session,
    client,
    disk,
    calls,
    saved,
    storage,
    transport,
    connect,
    changeHost: () => {
      hostId = "host-two";
    },
    changeBinding: () => {
      bindingId = "d".repeat(64);
    },
    changeBranch: () => {
      branch = "## feature";
      head = "b".repeat(40);
    },
    onPut: (hook: (path: string) => void) => {
      putHook = hook;
    },
    close: () => {
      undoManager.destroy();
      doc.destroy();
    },
  };
}
describe("managed-root checkout review boundaries", () => {
  it("keeps one shared review mutation active across multiple project views", async () => {
    const f = fixture();
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      await f.connect();
      const original = await f.client.prepare(f.a.id, "a.txt");
      const put = f.storage.put;
      f.storage.put = async (key, value) => {
        await hold;
        await put(key, value);
      };
      const pending = f.client.prepare(f.b.id, "b.txt");
      try {
        expect(f.client.snapshot().busy).toBe(true);
        await expect(f.client.prepare(f.a.id, "a.txt")).rejects.toThrow(
          "진행 중",
        );
        await expect(f.client.removeReview(original.id)).rejects.toThrow(
          "진행 중",
        );
        await expect(f.client.clearPrivate()).rejects.toThrow("진행 중");
        await expect(f.client.retryStorage()).rejects.toThrow("진행 중");
      } finally {
        release();
        await pending;
      }
      expect(
        f.client.snapshot().reviews.map((review) => review.source.fileId),
      ).toEqual([f.a.id, f.b.id]);
      const saved = await decodeCheckoutSaved(
        f.saved.get(f.client.key),
        f.session,
        f.project.id,
      );
      expect(saved.reviews.map((review) => review.source.fileId)).toEqual([
        f.a.id,
        f.b.id,
      ]);
    } finally {
      release();
      f.close();
    }
  });
  it("preserves UTF-8 BOM/CRLF and binary bytes without coercion", async () => {
    const raw = new TextEncoder().encode("\ufeff한글,1\r\n");
    expect(utf8Checkout(base64Bytes(bytesBase64(raw)))).toBe(
      "\ufeff한글,1\r\n",
    );
    const binary = new Uint8Array([0, 1, 128, 255]);
    expect(utf8Checkout(binary)).toBeUndefined();
    expect(base64Bytes(bytesBase64(binary))).toEqual(binary);
    expect((await checkoutBytes(raw)).sha256).toBe(await ideDigest(raw));
    expect(() => base64Bytes("a=aa")).toThrow();
  });
  it("never reconnects or reads files when restoring private hints", async () => {
    const f = fixture();
    try {
      await f.connect();
      const review = await f.client.prepare(f.a.id, "a.txt");
      const before = f.calls.length,
        newClient = new CanvasIdeCheckoutStore(
          f.session,
          f.project.id,
          f.transport,
          f.storage,
        );
      await newClient.restore();
      expect(f.calls).toHaveLength(before);
      expect(newClient.snapshot().connected).toBe(false);
      expect(newClient.snapshot().reviews[0].source.base64).toBe(
        review.source.base64,
      );
      const record = JSON.stringify(
        f.saved.get(checkoutPrivateKey(f.session, f.project.id)),
      );
      expect(record).not.toContain("not-persisted-secret");
      expect(record).not.toContain("/Users/");
      expect(record).toContain(authScope(f.session.auth));
    } finally {
      f.close();
    }
  });
  it("applies only selected approved bytes and preserves an unselected dirty file", async () => {
    const f = fixture();
    try {
      await f.connect();
      const a = await f.client.prepare(f.a.id, "a.txt"),
        b = await f.client.prepare(f.b.id, "b.txt");
      await expect(f.client.apply([a.id], false)).rejects.toThrow("검토");
      await f.client.apply([a.id], true);
      expect(new TextDecoder().decode(f.disk.get("a.txt"))).toBe(f.a.text);
      expect(new TextDecoder().decode(f.disk.get("b.txt"))).toBe("disk B\n");
      expect(new TextDecoder().decode(f.disk.get("unselected.txt"))).toBe(
        "user dirty remains\n",
      );
      expect(f.client.snapshot().receipts[0]).toMatchObject({
        reviewId: a.id,
        state: "applied",
        writtenSha256: a.source.sha256,
      });
      expect(
        f.client.snapshot().reviews.find((review) => review.id === b.id)!.disk!
          .text,
      ).toBe("disk B\n");
    } finally {
      f.close();
    }
  });
  it("separates private account/server/canvas/project records and never connects a misplaced binding", async () => {
    const f = fixture();
    try {
      await f.connect();
      await f.client.prepare(f.a.id, "a.txt");
      const original = structuredClone(f.saved.get(f.client.key));
      const variants = [
        {
          ...f.session,
          auth: {
            ...f.session.auth,
            user: { ...f.session.auth.user, id: "other-user" },
          },
        },
        ...["https://team-a.example.test", "https://team-b.example.test"].map(
          (serverUrl) => ({
            ...f.session,
            auth: { ...f.session.auth, scope: "team", serverUrl },
          }),
        ),
        { ...f.session, canvasId: "other-canvas" },
      ] as DocumentSession[];
      const keys = variants.map((session) =>
        checkoutPrivateKey(session, f.project.id),
      );
      keys.push(checkoutPrivateKey(f.session, "other-project"));
      expect(new Set([f.client.key, ...keys]).size).toBe(6);
      const before = f.calls.length;
      for (const session of variants) {
        let written = false;
        const client = new CanvasIdeCheckoutStore(
          session,
          f.project.id,
          f.transport,
          {
            get: async () => original,
            put: async () => {
              written = true;
            },
            remove: async () => {},
          },
        );
        await client.restore();
        expect(client.snapshot().storageBlocked).toBe(true);
        expect(client.snapshot().connected).toBe(false);
        expect(written).toBe(false);
      }
      expect(f.calls).toHaveLength(before);
      expect(f.saved.get(f.client.key)).toEqual(original);
    } finally {
      f.close();
    }
  });
  it("rejects changed managed source or Git branch before any PUT", async () => {
    const f = fixture();
    try {
      await f.connect();
      const review = await f.client.prepare(f.a.id, "a.txt");
      replaceIdeText(f.session, f.a.id, f.a.text, "local unsaved newer\n");
      await f.client.apply([review.id], true);
      expect(f.calls.filter((call) => call.method === "PUT")).toHaveLength(0);
      expect(f.client.snapshot().receipts[0].state).toBe("refused");
      const next = await f.client.prepare(f.b.id, "b.txt");
      f.changeBranch();
      await f.client.apply([next.id], true);
      expect(f.calls.filter((call) => call.method === "PUT")).toHaveLength(0);
      expect(f.client.snapshot().receipts.at(-1)!.message).toContain("브랜치");
    } finally {
      f.close();
    }
  });
  it("retains each successful receipt and both snapshots after a later external disk conflict", async () => {
    const f = fixture();
    try {
      await f.connect();
      const a = await f.client.prepare(f.a.id, "a.txt"),
        b = await f.client.prepare(f.b.id, "b.txt");
      f.onPut((path) => {
        if (path === "b.txt")
          f.disk.set(path, new TextEncoder().encode("external after review\n"));
      });
      await f.client.apply([a.id, b.id], true);
      expect(
        f.client.snapshot().receipts.map((receipt) => receipt.state),
      ).toEqual(["applied", "refused"]);
      expect(new TextDecoder().decode(f.disk.get("a.txt"))).toBe(f.a.text);
      expect(new TextDecoder().decode(f.disk.get("b.txt"))).toBe(
        "external after review\n",
      );
      expect(f.client.snapshot().reviews[1].disk!.text).toBe("disk B\n");
      expect(f.client.snapshot().reviews[1].source.canonicalText).toBe(
        f.b.text,
      );
      const restored = await decodeCheckoutSaved(
        f.saved.get(f.client.key),
        f.session,
        f.project.id,
      );
      expect(restored.receipts.map((receipt) => receipt.state)).toEqual([
        "applied",
        "refused",
      ]);
    } finally {
      f.close();
    }
  });
  it("uses create-only noclobber and stops queued files after permission withdrawal", async () => {
    const f = fixture();
    try {
      await f.connect();
      const create = await f.client.prepare(f.a.id, "new.txt", true);
      f.disk.set(
        "new.txt",
        new TextEncoder().encode("other application created it"),
      );
      await f.client.apply([create.id], true);
      expect(f.client.snapshot().receipts.at(-1)!.state).toBe("refused");
      expect(new TextDecoder().decode(f.disk.get("new.txt"))).toBe(
        "other application created it",
      );
      const a = await f.client.prepare(f.a.id, "a.txt"),
        b = await f.client.prepare(f.b.id, "b.txt");
      f.onPut((path) => {
        if (path === "a.txt") f.session.editable = false;
      });
      await f.client.apply([a.id, b.id], true);
      expect(
        f.client
          .snapshot()
          .receipts.slice(-2)
          .map((receipt) => receipt.state),
      ).toEqual(["applied", "skipped"]);
      expect(new TextDecoder().decode(f.disk.get("b.txt"))).toBe("disk B\n");
    } finally {
      f.close();
    }
  });
  it("does not follow a new runtime host or overwrite corrupted private recovery", async () => {
    const f = fixture();
    try {
      await f.connect();
      f.changeHost();
      const before = f.calls.filter((call) =>
        call.path.includes("/file?"),
      ).length;
      await expect(f.client.readDisk("a.txt")).rejects.toThrow("기기 식별");
      expect(
        f.calls.filter((call) => call.path.includes("/file?")),
      ).toHaveLength(before);
      expect(f.client.snapshot().connected).toBe(false);
      const corrupt = {
        namespace: "future-record",
        token: "private original remains",
      };
      f.saved.set(f.client.key, corrupt);
      const fresh = new CanvasIdeCheckoutStore(
        f.session,
        f.project.id,
        f.transport,
        f.storage,
      );
      await fresh.restore();
      expect(fresh.snapshot().storageBlocked).toBe(true);
      await fresh.retryStorage();
      expect(f.saved.get(f.client.key)).toEqual(corrupt);
      await expect(fresh.prepare(f.a.id, "a.txt")).rejects.toThrow("복구");
    } finally {
      f.close();
    }
  });
  it("refuses an alias rebound to identical bytes and HEAD before requesting a file PUT", async () => {
    const f = fixture();
    try {
      await f.connect();
      const review = await f.client.prepare(f.a.id, "a.txt");
      const original = f.disk.get("a.txt")!.slice();
      f.changeBinding();
      await f.client.apply([review.id], true);
      expect(f.calls.filter((call) => call.method === "PUT")).toHaveLength(0);
      expect(f.disk.get("a.txt")).toEqual(original);
      expect(f.client.snapshot().receipts.at(-1)?.state).toBe("refused");
      expect(f.client.snapshot().reviews[0].source.base64).toBe(
        review.source.base64,
      );
    } finally {
      f.close();
    }
  });
});
