import { test, expect, type Page } from "@playwright/test";

async function preparedPage(page: Page) {
  // Exercise production persistence modules without the UI creating extra sessions.
  await page.route("**/src/main.tsx*", (route) =>
    route.fulfill({ contentType: "text/javascript", body: "" }),
  );
  await page.route("**/@vite/client", (route) =>
    route.fulfill({ contentType: "text/javascript", body: "" }),
  );
  await page.goto("/");
  await page.evaluate(async () => {
    const load = (path: string) => import(path);
    Object.assign(window, {
      personalTest: {
        store: await load("/src/personalStore.ts"),
        documents: await load("/src/document.ts"),
      },
    });
  });
}
const note = {
  id: "personal-note",
  kind: "sticky",
  title: "개인 메모",
  text: "서버 없이 저장한 한글",
  x: 40,
  y: 80,
  width: 220,
  height: 180,
  z: 1,
  color: "#fff1a8",
  data: {},
  contentVersion: 1,
};

test("개인 IndexedDB 문서·첨부·작업자·뷰포트를 재열기하고 준비된 앱에서 오프라인 편집한다", async ({
  page,
  context,
}) => {
  let serverRequests = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api")) serverRequests++;
  });
  await preparedPage(page);
  const original = await page.evaluate(async (value) => {
    const t = (window as any).personalTest;
    const workspace = await t.store.ensurePersonalWorkspace(),
      auth = await t.store.personalAuth();
    const session = new t.documents.DocumentSession(
      workspace.lastCanvasId,
      auth,
    );
    t.session = session;
    await new Promise<void>((resolve) => {
      const check = () => {
        if (session.snapshot().localReady) {
          stop();
          resolve();
        }
      };
      const stop = session.subscribe(check);
      check();
    });
    session.add(value);
    await session.flushLocal();
    const asset = await t.store.putPersonalAsset(
      new Blob(["첨부 원본 바이트"], { type: "text/plain" }),
      session.canvasId,
      "첨부.txt",
    );
    await t.store.setPersonalView(session.canvasId, {
      x: -340,
      y: 75,
      zoom: 0.75,
    });
    return { id: session.canvasId, worker: auth.user.id, asset: asset.url };
  }, note);
  await context.setOffline(true);
  const offline = await page.evaluate(async () => {
    const t = (window as any).personalTest;
    t.session.update("personal-note", { title: "오프라인에서도 편집" });
    await t.session.flushLocal();
    return {
      stored: t.session.snapshot().localStored,
      pending: t.session.snapshot().pending,
      count: (await t.store.ensurePersonalWorkspace()).canvases.length,
    };
  });
  expect(offline).toEqual({ stored: true, pending: 0, count: 1 });
  await context.setOffline(false);
  await page.evaluate(() => (window as any).personalTest.session.destroy());
  await preparedPage(page);
  const reopened = await page.evaluate(async (original) => {
    const t = (window as any).personalTest,
      workspace = await t.store.ensurePersonalWorkspace(),
      auth = await t.store.personalAuth();
    t.session = new t.documents.DocumentSession(workspace.lastCanvasId, auth);
    await new Promise<void>((resolve) => {
      const check = () => {
        if (t.session.snapshot().localReady) {
          stop();
          resolve();
        }
      };
      const stop = t.session.subscribe(check);
      check();
    });
    const result = {
      id: workspace.lastCanvasId,
      worker: auth.user.id,
      count: workspace.canvases.length,
      objects: t.session.snapshot().objects,
      attachment: await (
        await t.store.readPersonalAsset(original.asset)
      ).text(),
      view: await t.store.getPersonalView(original.id),
    };
    t.session.destroy();
    return result;
  }, original);
  expect(reopened).toMatchObject({
    id: original.id,
    worker: original.worker,
    count: 1,
    attachment: "첨부 원본 바이트",
    view: { x: -340, y: 75, zoom: 0.75 },
    objects: [
      expect.objectContaining({
        id: note.id,
        title: "오프라인에서도 편집",
        text: note.text,
      }),
    ],
  });
  expect(serverRequests).toBe(0);
});

test("최초 IndexedDB 거부에서 메모리 편집을 유지하고 저장소 복구 뒤 같은 ID로 저장한다", async ({
  page,
}) => {
  await preparedPage(page);
  const denied = await page.evaluate(async (value) => {
    const t = (window as any).personalTest;
    t.originalOpen = indexedDB.open.bind(indexedDB);
    indexedDB.open = () => {
      throw new DOMException("storage denied", "SecurityError");
    };
    const metadataRejected = await t.store.ensurePersonalWorkspace().then(
      () => false,
      () => true,
    );
    t.project = {
      id: crypto.randomUUID(),
      title: "복구 개인 작업",
      role: "admin",
    };
    t.canvas = {
      id: crypto.randomUUID(),
      title: "복구 캔버스",
      projectId: t.project.id,
    };
    t.auth = {
      scope: "personal",
      token: "",
      user: { id: "personal-recovery-worker", name: "나", email: "" },
    };
    t.session = new t.documents.DocumentSession(t.canvas.id, t.auth);
    t.session.add(value);
    await new Promise((resolve) => setTimeout(resolve, 50));
    return { metadataRejected, state: t.session.snapshot() };
  }, note);
  expect(denied.metadataRejected).toBe(true);
  expect(denied.state).toMatchObject({
    localStored: false,
    localReady: false,
    objects: [expect.objectContaining({ id: note.id })],
  });
  expect(denied.state.localError).toContain("저장 실패");
  const restored = await page.evaluate(async () => {
    const t = (window as any).personalTest;
    indexedDB.open = t.originalOpen;
    await t.store.savePersonalRecovery(t.project, t.canvas, t.auth.user.id);
    await t.session.retryStorage();
    const result = {
      saved: t.session.snapshot().localStored,
      error: t.session.snapshot().localError,
      workspace: await t.store.ensurePersonalWorkspace(),
      auth: await t.store.personalAuth(),
      id: t.canvas.id,
    };
    t.session.destroy();
    return result;
  });
  expect(restored).toMatchObject({
    saved: true,
    error: "",
    auth: { user: { id: "personal-recovery-worker" } },
    workspace: { lastCanvasId: restored.id },
  });
});

test("quota 초과 문서·첨부 실패에서 저장 성공을 표시하지 않고 재시도한다", async ({
  page,
}) => {
  await preparedPage(page);
  await page.evaluate(async () => {
    const t = (window as any).personalTest,
      workspace = await t.store.ensurePersonalWorkspace();
    t.session = new t.documents.DocumentSession(
      workspace.lastCanvasId,
      await t.store.personalAuth(),
    );
    await new Promise<void>((resolve) => {
      const check = () => {
        if (t.session.snapshot().localStored) {
          stop();
          resolve();
        }
      };
      const stop = t.session.subscribe(check);
      check();
    });
    t.originalAdd = IDBObjectStore.prototype.add;
    t.originalPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.add = function (
      ...args: Parameters<IDBObjectStore["add"]>
    ) {
      if (this.name === "updates")
        throw new DOMException("quota full", "QuotaExceededError");
      return t.originalAdd.apply(this, args);
    };
    IDBObjectStore.prototype.put = function (
      ...args: Parameters<IDBObjectStore["put"]>
    ) {
      if (this.name === "assets")
        throw new DOMException("quota full", "QuotaExceededError");
      return t.originalPut.apply(this, args);
    };
  });
  const failed = await page.evaluate(async (value) => {
    const t = (window as any).personalTest;
    t.session.add(value);
    const rejected = await t.session.flushLocal().then(
      () => false,
      () => true,
    );
    const attachmentRejected = await t.store
      .putPersonalAsset(
        new Blob(["失敗"], { type: "text/plain" }),
        t.session.canvasId,
      )
      .then(
        () => false,
        () => true,
      );
    return {
      rejected,
      attachmentRejected,
      state: t.session.snapshot(),
      assets: (await t.store.listPersonalAssets(t.session.canvasId)).length,
    };
  }, note);
  expect(failed).toMatchObject({
    rejected: true,
    attachmentRejected: true,
    assets: 0,
    state: {
      localStored: false,
      objects: [expect.objectContaining({ id: note.id })],
    },
  });
  expect(failed.state.localError).toContain("저장 실패");
  const recovered = await page.evaluate(async () => {
    const t = (window as any).personalTest;
    IDBObjectStore.prototype.add = t.originalAdd;
    IDBObjectStore.prototype.put = t.originalPut;
    await t.session.retryStorage();
    const result = t.session.snapshot();
    t.session.destroy();
    return result;
  });
  expect(recovered).toMatchObject({
    localStored: true,
    localError: "",
    objects: [expect.objectContaining({ id: note.id })],
  });
});

test("동일 ID의 팀 캐시를 endpoint로 격리하고 인증된 원래 origin에서만 legacy를 이행한다", async ({
  page,
}) => {
  await preparedPage(page);
  const result = await page.evaluate(async (value) => {
    const t = (window as any).personalTest,
      workspace = await t.store.ensurePersonalWorkspace();
    const source = new t.documents.DocumentSession(
      workspace.lastCanvasId,
      await t.store.personalAuth(),
    );
    await new Promise<void>((resolve) => {
      const check = () => {
        if (source.snapshot().localReady) {
          stop();
          resolve();
        }
      };
      const stop = source.subscribe(check);
      check();
    });
    source.add(value);
    await source.flushLocal();
    source.destroy();
    const updates = await new Promise<Uint8Array[]>((resolve, reject) => {
      const open = indexedDB.open(
        t.store.personalDocumentName(workspace.lastCanvasId),
      );
      open.onsuccess = () => {
        const db = open.result,
          tx = db.transaction("updates", "readonly"),
          get = tx.objectStore("updates").getAll();
        tx.oncomplete = () => {
          db.close();
          resolve(get.result);
        };
        tx.onerror = () => reject(tx.error);
      };
    });
    const legacyName = `workanything.v1.same-user.${workspace.lastCanvasId}`;
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open(legacyName, 1);
      open.onupgradeneeded = () => {
        open.result.createObjectStore("updates", { autoIncrement: true });
        open.result.createObjectStore("custom");
      };
      open.onsuccess = () => {
        const db = open.result,
          tx = db.transaction("updates", "readwrite");
        for (const update of updates) tx.objectStore("updates").add(update);
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
    });
    class Socket {
      static OPEN = 1;
      static CONNECTING = 0;
      readyState = 0;
      onopen?: () => void;
      onmessage?: (event: { data: string }) => void;
      onclose?: () => void;
      onerror?: () => void;
      constructor(_url: string) {
        queueMicrotask(() => {
          this.readyState = 1;
          this.onopen?.();
        });
      }
      send(raw: string) {
        const message = JSON.parse(raw);
        if (message.type === "auth")
          this.onmessage?.({
            data: JSON.stringify({
              type: "sync",
              state: "AAA=",
              role: "editor",
              revision: "1",
              clientId: "fixture",
            }),
          });
      }
      close() {
        this.readyState = 3;
        this.onclose?.();
      }
    }
    (window as any).WebSocket = Socket;
    const auth = {
      token: "fixture",
      user: { id: "same-user", name: "테스트", email: "" },
    };
    const external = new t.documents.DocumentSession(workspace.lastCanvasId, {
      ...auth,
      serverUrl: "https://other-server.example",
    });
    await new Promise<void>((resolve) => {
      const check = () => {
        if (external.snapshot().connection === "online") {
          stop();
          resolve();
        }
      };
      const stop = external.subscribe(check);
      check();
    });
    const externalObjects = external.snapshot().objects.length;
    const local = new t.documents.DocumentSession(workspace.lastCanvasId, {
      ...auth,
      token: "fixture-local",
      serverUrl: location.origin,
    });
    await new Promise<void>((resolve) => {
      const check = () => {
        if (local.snapshot().connection === "online") {
          stop();
          resolve();
        }
      };
      const stop = local.subscribe(check);
      check();
    });
    const output = {
      externalObjects,
      localObjects: local.snapshot().objects.length,
      storageDifferent: external.storageName !== local.storageName,
      legacyRetained: (await indexedDB.databases()).some(
        (database) => database.name === legacyName,
      ),
      workerPersonal: (await t.store.personalAuth()).user.id,
    };
    local.destroy();
    external.destroy();
    return output;
  }, note);
  expect(result).toMatchObject({
    externalObjects: 0,
    localObjects: 1,
    storageDifferent: true,
    legacyRetained: true,
  });
  expect(result.workerPersonal).not.toBe("same-user");
});

test("다른 탭의 개인 문서 삭제가 열린 메모리를 보존하고 문서·첨부·전송 이력을 되살리지 않는다", async ({
  page,
  context,
}) => {
  await preparedPage(page);
  const original = await page.evaluate(async (value) => {
    const t = (window as any).personalTest,
      workspace = await t.store.ensurePersonalWorkspace();
    t.session = new t.documents.DocumentSession(
      workspace.lastCanvasId,
      await t.store.personalAuth(),
    );
    await new Promise<void>((resolve) => {
      const check = () => {
        if (t.session.snapshot().localReady) {
          stop();
          resolve();
        }
      };
      const stop = t.session.subscribe(check);
      check();
    });
    t.session.add(value);
    await t.session.flushLocal();
    const asset = await t.store.putPersonalAsset(
      new Blob(["원본 첨부"]),
      workspace.lastCanvasId,
    );
    const key = `server:project:${workspace.lastCanvasId}`;
    await t.store.setPersonalTransfer(key, { objects: [value], asset });
    return { id: workspace.lastCanvasId, asset: asset.url, key };
  }, note);
  const other = await context.newPage();
  await preparedPage(other);
  await other.evaluate(
    async ({ id }) =>
      (window as any).personalTest.store.deletePersonalCanvas(id),
    original,
  );
  const result = await page.evaluate(async (original) => {
    const t = (window as any).personalTest;
    const retryRejected = await t.session.retryStorage().then(
      () => false,
      () => true,
    );
    const result = {
      retryRejected,
      state: t.session.snapshot(),
      canvases: await t.store.listPersonalCanvases(),
      assetMissing: await t.store.readPersonalAsset(original.asset).then(
        () => false,
        () => true,
      ),
      transfer: await t.store.getPersonalTransfer(original.key),
      databaseMissing: !(await indexedDB.databases()).some(
        (db) => db.name === t.store.personalDocumentName(original.id),
      ),
    };
    t.session.destroy();
    return result;
  }, original);
  expect(result).toMatchObject({
    retryRejected: true,
    canvases: [],
    assetMissing: true,
    transfer: null,
    databaseMissing: true,
    state: {
      localStored: false,
      objects: [expect.objectContaining({ id: note.id })],
    },
  });
  await other.close();
});

test("문서 설명은 본문 저장 뒤 500 Unicode 문자로 투영하며 metadata 실패도 저장 실패로 남긴다", async ({
  page,
}) => {
  await preparedPage(page);
  const failed = await page.evaluate(async (value) => {
    const t = (window as any).personalTest,
      workspace = await t.store.ensurePersonalWorkspace();
    t.session = new t.documents.DocumentSession(
      workspace.lastCanvasId,
      await t.store.personalAuth(),
    );
    await new Promise<void>((resolve) => {
      const check = () => {
        if (t.session.snapshot().localStored) {
          stop();
          resolve();
        }
      };
      const stop = t.session.subscribe(check);
      check();
    });
    t.originalPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (
      ...args: Parameters<IDBObjectStore["put"]>
    ) {
      if (this.name === "canvases")
        throw new DOMException("metadata quota full", "QuotaExceededError");
      return t.originalPut.apply(this, args);
    };
    const text = "😀가".repeat(400);
    t.session.add({
      ...value,
      id: "workanything-canvas-info",
      kind: "canvas-info",
      text,
      data: { canvasInfo: { namespace: "workanything.canvas-info.v1" } },
    });
    const rejected = await t.session.flushLocal().then(
      () => false,
      () => true,
    );
    return {
      rejected,
      state: t.session.snapshot(),
      metadata: (await t.store.listPersonalCanvases())[0],
      text,
    };
  }, note);
  expect(failed).toMatchObject({
    rejected: true,
    state: { localStored: false },
  });
  expect(failed.metadata.description ?? "").toBe("");
  const restored = await page.evaluate(async () => {
    const t = (window as any).personalTest;
    IDBObjectStore.prototype.put = t.originalPut;
    await t.session.retryStorage();
    const result = {
      state: t.session.snapshot(),
      metadata: (await t.store.listPersonalCanvases())[0],
    };
    t.session.destroy();
    return result;
  });
  expect(restored.state.localStored).toBe(true);
  expect(
    restored.state.objects.find(
      (object: { id: string; text: string }) =>
        object.id === "workanything-canvas-info",
    )?.text,
  ).toBe(failed.text);
  expect(restored.metadata.description).toBe(
    [...failed.text].slice(0, 500).join(""),
  );
});
