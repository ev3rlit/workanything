const { randomUUID } = require("node:crypto");
class HostError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}
const fail = (code, message, status) => {
  throw new HostError(code, message, status);
};
function id(value) {
  if (typeof value !== "string" || !/^[\w.-]{1,128}$/.test(value))
    fail("NATIVE_INPUT", "ID 형식 오류");
  return value;
}
function actor(value) {
  if (!value || typeof value !== "object")
    fail("NATIVE_ACTOR", "인증한 서버가 필요합니다", 403);
  return {
    id: id(value.id),
    name: String(value.name ?? "참여자").slice(0, 100),
    editor: value.editor === true,
    operator: value.operator === true,
  };
}
function readable(s, who, canvas) {
  if (!s || s.scopeClosing || s.canvasId !== canvas)
    fail(
      "NATIVE_GONE",
      "창 세션이 없습니다. 호스트 재시작 후에는 다시 등록하세요.",
      404,
    );
  if (s.owner !== who.id && !s.shared)
    fail("NATIVE_PRIVATE", "공유하지 않은 개인 창입니다", 403);
}
function owned(s, who, canvas) {
  readable(s, who, canvas);
  if (s.owner !== who.id || !who.operator || !who.editor)
    fail("NATIVE_OWNER", "창을 연결한 운영자만 관리할 수 있습니다", 403);
}
function controlled(s, who, canvas) {
  readable(s, who, canvas);
  if (!who.editor || who.id !== s.controller)
    fail("NATIVE_CONTROL", "현재 입력 담당자만 조작할 수 있습니다", 403);
}
function state(s, who) {
  return {
    id: s.id,
    objectId: s.objectId,
    owner: s.owner,
    ownerName: s.ownerName,
    controller: s.controller,
    shared: s.shared,
    canManage: who.id === s.owner && who.operator && who.editor,
    canControl: who.id === s.controller && who.editor && s.status === "live",
    label: s.label,
    width: s.width,
    height: s.height,
    revision: s.revision,
    status: s.status,
    notice:
      s.status === "live"
        ? ""
        : "선택한 창이 종료되었습니다. 저장한 스냅샷은 문서에 남습니다.",
    runtimeOnly: true,
  };
}
// Electron 44.9.2 reports display-media permission as mediaTypes: [].
// Camera/microphone requests carry video/audio and remain denied.
function captureRequestAllowed(context, permission, details) {
  return (
    context.pending &&
    context.ownContents &&
    context.currentURL === context.expectedURL &&
    details.isMainFrame === true &&
    details.requestingUrl === context.expectedURL &&
    permission === "media" &&
    Array.isArray(details.mediaTypes) &&
    details.mediaTypes.length === 0
  );
}
class NativeHost {
  constructor(adapter) {
    this.adapter = adapter;
    this.registrations = new Map();
    this.sessions = new Map();
    this.pendingTargets = new Set();
    this.pendingScopes = new Map();
  }
  async register(input) {
    const target = await this.adapter.validate(input);
    if (
      [...this.registrations.values()].some(
        (item) => JSON.stringify(item.target) === JSON.stringify(target),
      )
    )
      fail("NATIVE_REGISTERED", "이미 등록한 창입니다");
    const registration = {
      id: randomUUID(),
      label: String(input.label ?? input.title).slice(0, 100),
      target,
    };
    if (!registration.label.trim())
      fail("NATIVE_INPUT", "등록 이름이 필요합니다");
    if (this.registrations.size >= 16)
      fail("NATIVE_LIMIT", "현재 미사용 등록은 최대 16개입니다");
    this.registrations.set(registration.id, registration);
    return { id: registration.id, label: registration.label };
  }
  async live(s) {
    if (s.status !== "live") return false;
    try {
      await this.adapter.alive(s.target);
      if (this.adapter.captureAlive) await this.adapter.captureAlive(s.capture);
      return true;
    } catch {
      s.status = "ended";
      s.controller = s.owner;
      await this.adapter.close(s.capture);
      return false;
    }
  }
  async rpc(input) {
    const namespace =
      input.namespace === undefined ? "legacy" : id(input.namespace);
    // These maintenance messages are accepted only behind main.cjs's server-token RPC.
    // They never pass through a public canvas API and never return private session data.
    if (["scope-inventory", "scope-close"].includes(input.action)) {
      if (input.namespace === undefined)
        fail("NATIVE_SCOPE", "설치 namespace가 필요합니다");
      if (input.action === "scope-inventory") {
        const scopes = new Map();
        const add = (canvasId, projectId, pending) => {
          const scope = scopes.get(canvasId) ?? {
            canvasId,
            projectId,
            sessions: 0,
            pending: 0,
          };
          scope[pending ? "pending" : "sessions"]++;
          scopes.set(canvasId, scope);
        };
        for (const s of this.sessions.values())
          if (s.namespace === namespace) add(s.canvasId, s.projectId, false);
        for (const p of this.pendingScopes.values())
          if (p.namespace === namespace) add(p.canvasId, p.projectId, true);
        return { scopes: [...scopes.values()] };
      }
      if (
        !Array.isArray(input.canvasIds) ||
        input.canvasIds.length > 4 ||
        !input.canvasIds.length
      )
        fail("NATIVE_SCOPE", "정리할 캔버스는 1~4개입니다");
      const canvases = new Set(input.canvasIds.map(id));
      let cancelledPending = 0,
        closed = 0,
        failed = 0;
      for (const p of this.pendingScopes.values()) {
        if (p.namespace === namespace && canvases.has(p.canvasId)) {
          p.cancelled = true;
          cancelledPending++;
        }
      }
      for (const s of [...this.sessions.values()]) {
        if (s.namespace !== namespace || !canvases.has(s.canvasId)) continue;
        s.scopeClosing = true;
        s.status = "ended";
        try {
          await this.adapter.close(s.capture);
          this.sessions.delete(s.id);
          closed++;
        } catch {
          // Keep failed cleanup visible to the next bounded reconciliation.
          failed++;
        }
      }
      if (failed)
        fail(
          "NATIVE_SCOPE_CLEANUP",
          "창 캡처 정리를 다시 시도해야 합니다",
          503,
        );
      return { closed, cancelledPending };
    }
    const who = actor(input.actor),
      canvas = id(input.canvasId);
    if (input.action === "registrations") {
      if (!who.operator || !who.editor)
        fail("NATIVE_OWNER", "운영자만 등록 창을 선택합니다", 403);
      return {
        registrations: [...this.registrations.values()].map(
          ({ id, label }) => ({
            id,
            label,
          }),
        ),
      };
    }
    if (input.action === "list") {
      const sessions = [];
      for (const s of this.sessions.values())
        if (
          s.namespace === namespace &&
          !s.scopeClosing &&
          s.canvasId === canvas &&
          (s.owner === who.id || s.shared)
        ) {
          await this.live(s);
          if (this.sessions.get(s.id) === s && (s.owner === who.id || s.shared))
            sessions.push(state(s, who));
        }
      return { sessions };
    }
    if (input.action === "create") {
      if (!who.operator || !who.editor)
        fail("NATIVE_OWNER", "서버와 프로젝트 관리자만 창을 연결합니다", 403);
      const objectId = id(input.objectId),
        projectId =
          input.projectId === undefined ? canvas : id(input.projectId),
        registrationId = id(input.registrationId);
      const registration = this.registrations.get(registrationId);
      if (!registration)
        fail(
          "NATIVE_REGISTRATION",
          "이번 호스트 실행에서 등록한 창을 선택하세요",
          404,
        );
      if (this.sessions.size + this.pendingTargets.size >= 4)
        fail("NATIVE_LIMIT", "동시 연결은 최대 4개입니다");
      const key = JSON.stringify(registration.target);
      if (
        this.pendingTargets.has(key) ||
        [...this.sessions.values()].some(
          (item) =>
            item.status === "live" && JSON.stringify(item.target) === key,
        )
      )
        fail(
          "NATIVE_IN_USE",
          "선택한 OS 창은 이미 하나의 입력 세션에 연결되어 있습니다",
        );
      // The map holds only outstanding one-shot registrations, never history.
      // Consume before the first await so failed opens cannot replay this ID or
      // exhaust the 16-slot budget. A new explicit registration gets a new UUID.
      this.registrations.delete(registrationId);
      this.pendingTargets.add(key);
      const pending = {
        namespace,
        canvasId: canvas,
        projectId,
        cancelled: false,
      };
      this.pendingScopes.set(key, pending);
      const checkScope = () => {
        if (pending.cancelled)
          fail(
            "NATIVE_SCOPE_GONE",
            "삭제된 캔버스의 창 연결을 취소했습니다",
            410,
          );
      };
      let capture;
      try {
        await this.adapter.alive(registration.target);
        checkScope();
        capture = await this.adapter.open(registration.target);
        checkScope();
        const s = {
          id: randomUUID(),
          canvasId: canvas,
          projectId,
          namespace,
          objectId,
          owner: who.id,
          ownerName: who.name,
          controller: who.id,
          shared: false,
          label: registration.label,
          target: registration.target,
          capture,
          width: capture.width,
          height: capture.height,
          revision: 0,
          status: "live",
          frame: null,
          frameAt: 0,
          queue: Promise.resolve(),
          pending: 0,
        };
        this.sessions.set(s.id, s);
        return { session: state(s, who) };
      } catch (error) {
        if (capture) await this.adapter.close(capture);
        throw error;
      } finally {
        this.pendingTargets.delete(key);
        this.pendingScopes.delete(key);
      }
    }
    const s = this.sessions.get(id(input.sessionId));
    if (s?.namespace !== namespace)
      fail("NATIVE_GONE", "창 세션이 없습니다", 404);
    readable(s, who, canvas);
    // Permission changes take effect immediately, including requests already queued.
    // An X11 command that has begun dispatch cannot be rolled back.
    if (
      input.action === "action" &&
      ["share", "control"].includes(input.operation?.type)
    ) {
      owned(s, who, canvas);
      const op = input.operation;
      if (op.type === "share") {
        if (typeof op.shared !== "boolean")
          fail("NATIVE_INPUT", "공유 여부가 필요합니다");
        s.shared = op.shared;
        if (!s.shared) s.controller = s.owner;
      } else {
        if (!s.shared && op.userId !== s.owner)
          fail(
            "NATIVE_PRIVATE",
            "공유한 창만 입력 담당자를 넘길 수 있습니다",
            403,
          );
        s.controller = id(op.userId);
      }
      s.revision++;
      return { state: state(s, who) };
    }
    if (s.pending >= 8)
      fail(
        "NATIVE_BUSY",
        "대기 중인 창 요청이 많습니다. 잠시 후 다시 시도하세요",
        429,
      );
    s.pending++;
    const expires = Date.now() + 5000;
    const operation = async () => {
      if (this.sessions.get(s.id) !== s)
        fail("NATIVE_GONE", "창 연결이 해제되었습니다", 404);
      readable(s, who, canvas);
      if (Date.now() > expires)
        fail("NATIVE_EXPIRED", "대기 중인 창 요청이 만료되었습니다", 408);
      if (input.action === "delete") {
        owned(s, who, canvas);
        await this.adapter.close(s.capture);
        this.sessions.delete(s.id);
        return { ok: true, deleted: true };
      }
      await this.live(s);
      if (input.action === "state") return { session: state(s, who) };
      if (input.action === "frame") {
        if (s.status !== "live")
          fail("NATIVE_ENDED", "선택한 창이 종료되었습니다", 410);
        if (!s.frame || Date.now() - s.frameAt >= 500) {
          s.frame = await this.adapter.frame(s.capture, "image/jpeg");
          s.width = s.frame.width;
          s.height = s.frame.height;
          s.frameAt = Date.now();
        }
        if (this.sessions.get(s.id) !== s)
          fail("NATIVE_GONE", "창 연결이 해제되었습니다", 404);
        readable(s, who, canvas);
        return { frame: { ...s.frame, revision: s.revision } };
      }
      if (input.action !== "action") fail("NATIVE_INPUT", "지원하지 않는 요청");
      const op = input.operation ?? {},
        type = op.type;
      if (["share", "control"].includes(type)) owned(s, who, canvas);
      else controlled(s, who, canvas);
      if (type === "share") {
        if (typeof op.shared !== "boolean")
          fail("NATIVE_INPUT", "공유 여부가 필요합니다");
        s.shared = op.shared;
        if (!s.shared) s.controller = s.owner;
      } else if (type === "control") {
        if (!s.shared && op.userId !== s.owner)
          fail(
            "NATIVE_PRIVATE",
            "공유한 창만 입력 담당자를 넘길 수 있습니다",
            403,
          );
        s.controller = id(op.userId);
      } else {
        if (s.status !== "live")
          fail("NATIVE_ENDED", "선택한 창이 종료되었습니다", 410);
        const authorize = () => {
          if (this.sessions.get(s.id) !== s)
            fail("NATIVE_GONE", "창 연결이 해제되었습니다", 404);
          controlled(s, who, canvas);
        };
        if (type === "snapshot") {
          const frame = await this.adapter.frame(s.capture, "image/png");
          authorize();
          return {
            state: state(s, who),
            capture: {
              ...frame,
              mime: "image/png",
              revision: s.revision,
              capturedAt: new Date().toISOString(),
            },
          };
        }
        await this.adapter.input(s.target, op, s, authorize);
      }
      s.revision++;
      s.frameAt = 0;
      return { state: state(s, who) };
    };
    const result = s.queue.then(operation).finally(() => s.pending--);
    s.queue = result.catch(() => {});
    return result;
  }
  async close() {
    for (const pending of this.pendingScopes.values()) pending.cancelled = true;
    for (const s of this.sessions.values()) await this.adapter.close(s.capture);
    this.sessions.clear();
    this.registrations.clear();
  }
}
module.exports = { NativeHost, HostError, fail, captureRequestAllowed };
