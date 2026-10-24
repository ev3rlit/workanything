/** Outbound, owner-authenticated relay for explicitly shared live sessions. */
function relayPath(value, method) {
  if (
    typeof value !== "string" ||
    value.length > 4096 ||
    !["GET", "POST", "DELETE"].includes(method)
  )
    return false;
  const url = new URL(value, "http://localhost");
  if (
    url.origin !== "http://localhost" ||
    url.hash ||
    url.pathname.includes("%")
  )
    return false;
  return /^\/api\/canvases\/[^/]+\/runtime\/(?:terminals\/[^/]+(?:\/(?:input|resize|control|stop))?|databases\/[^/]+\/(?:schema|rows|query)|jobs\/[^/]+(?:\/cancel)?|browsers\/[^/]+(?:\/(?:frame|input|control|share|capture|navigate|viewport|pick))?|native-windows\/[^/]+(?:\/(?:frame|input|control|share|capture))?)$/.test(
    url.pathname,
  );
}
function createDeviceRelay(options) {
  let active,
    closed = false;
  const call = async (worker, suffix, method = "GET", body) => {
    const response = await fetch(
      options.authority() + `/api/devices/${suffix}`,
      {
        method,
        headers: {
          Authorization: worker.authorization,
          ...(worker.lease ? { "X-WA-Device-Lease": worker.lease } : {}),
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: worker.abort.signal,
      },
    );
    if (!response.ok) throw new Error(`device relay ${response.status}`);
    return response.status === 204 ? {} : response.json();
  };
  async function loop(worker) {
    try {
      const registration = await call(worker, "register", "POST", {
        deviceId: options.deviceId,
        label: options.label,
      });
      worker.lease = registration.lease;
      if (!worker.lease) throw new Error("device relay lease missing");
      while (!worker.abort.signal.aborted && !closed) {
        const { requests = [] } = await call(
          worker,
          `${options.deviceId}/poll`,
        );
        const responses = [];
        for (const request of requests.slice(0, 32)) {
          const device = options.device();
          if (
            !device ||
            !relayPath(request.path, request.method) ||
            typeof request.token !== "string"
          ) {
            responses.push({
              id: request.id,
              status: 403,
              body: Buffer.from(
                JSON.stringify({
                  ok: false,
                  code: "DEVICE_RELAY_FORBIDDEN",
                  message: "공유 실행 세션에서 허용하지 않는 요청입니다.",
                }),
              ).toString("base64"),
              contentType: "application/json",
            });
            continue;
          }
          try {
            const body = request.body
              ? Buffer.from(request.body, "base64")
              : undefined;
            if (body?.length > 2 * 1024 * 1024) throw new Error("body limit");
            const response = await fetch(device.endpoint + request.path, {
              method: request.method,
              headers: {
                Authorization: `Bearer ${request.token}`,
                "X-WA-Device-Key": device.key,
                "X-WA-Device-Relay": "1",
                ...(body?.length ? { "Content-Type": "application/json" } : {}),
              },
              body: body?.length ? body : undefined,
              signal: AbortSignal.any([
                worker.abort.signal,
                AbortSignal.timeout(30000),
              ]),
            });
            const bytes = Buffer.from(await response.arrayBuffer());
            if (bytes.length > 8 * 1024 * 1024) throw new Error("result limit");
            responses.push({
              id: request.id,
              status: response.status,
              body: bytes.toString("base64"),
              contentType:
                response.headers.get("content-type") ?? "application/json",
            });
          } catch {
            responses.push({
              id: request.id,
              status: 502,
              body: Buffer.from(
                JSON.stringify({
                  ok: false,
                  code: "DEVICE_UNAVAILABLE",
                  message: "소유자의 기기 연결을 확인하세요.",
                }),
              ).toString("base64"),
              contentType: "application/json",
            });
          }
        }
        if (responses.length)
          await call(worker, `${options.deviceId}/responses`, "POST", {
            responses,
          });
      }
    } catch {
      /* A later explicit runtime request may reconnect; no command is retried. */
    } finally {
      if (active === worker) active = undefined;
    }
  }
  return {
    observe(authorization) {
      if (closed || active || !options.device()) return;
      const worker = { authorization, abort: new AbortController() };
      active = worker;
      worker.task = loop(worker);
    },
    async close() {
      closed = true;
      const worker = active;
      active = undefined;
      if (!worker) return;
      worker.abort.abort();
      if (worker.lease)
        await fetch(options.authority() + `/api/devices/${options.deviceId}`, {
          method: "DELETE",
          headers: {
            Authorization: worker.authorization,
            "X-WA-Device-Lease": worker.lease,
          },
          signal: AbortSignal.timeout(2000),
        }).catch(() => {});
      await worker.task;
    },
  };
}
module.exports = { createDeviceRelay, relayPath };

/** Preserved Electron delegates execution AND outbound relay to wa-device.
 * The older createDeviceRelay above is retained as an unused draft; main never
 * instantiates a second JavaScript relay or execution engine.
 */
function createDeviceProcess(options) {
  const { spawn } = require("node:child_process");
  const { createHash } = require("node:crypto");
  const { readFile, lstat } = require("node:fs/promises");
  const path = require("node:path");
  let active,
    opening,
    epoch = 0;
  const hash = (value) => createHash("sha256").update(value).digest("hex");
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const publicError = () =>
    new Error(
      "기기 실행 연결이 종료되었습니다. 연결 설정에서 다시 승인하세요.",
    );
  async function stop(worker) {
    if (!worker) return;
    worker.closing = true;
    worker.child.stdin.end();
    for (
      let n = 0;
      n < 30 &&
      worker.child.exitCode === null &&
      worker.child.signalCode === null;
      n++
    )
      await wait(100);
    if (worker.child.exitCode === null && worker.child.signalCode === null)
      worker.child.kill("SIGTERM");
    for (
      let n = 0;
      n < 10 &&
      worker.child.exitCode === null &&
      worker.child.signalCode === null;
      n++
    )
      await wait(100);
    if (worker.child.exitCode === null && worker.child.signalCode === null)
      worker.child.kill("SIGKILL");
  }
  async function close() {
    epoch++;
    const workers = new Set([active, opening?.worker]);
    active = undefined;
    await Promise.all([...workers].map(stop));
  }
  async function ensure(authorization, authority = options.authority()) {
    if (
      !options.enabled(authority, authorization) ||
      typeof authorization !== "string" ||
      !/^Bearer [^\s]{16,512}$/.test(authorization)
    )
      throw publicError();
    const digest = hash(authority + "\0" + authorization);
    if (active) {
      if (active.digest === digest && active.descriptor)
        return active.descriptor;
      await close();
      options.stopped?.(
        "로그인 세션이 바뀌어 개인 실행을 종료했습니다. 다시 승인하세요.",
      );
      throw publicError();
    }
    if (opening) {
      if (opening.digest !== digest) {
        await close();
        options.stopped?.("로그인 세션이 바뀌었습니다. 다시 승인하세요.");
        throw publicError();
      }
      return opening.promise;
    }
    const generation = ++epoch;
    const child = spawn(
      options.cli,
      ["--server", authority, "device", "serve", "--profile", options.profile],
      {
        cwd: options.cwd,
        env: options.environment(),
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      },
    );
    const worker = { child, digest, closing: false, descriptor: undefined };
    child.stdin.on("error", () => {});
    child.stderr.on("data", () => {}); // Never forward private input/configuration to logs.
    const promise = new Promise((resolve, reject) => {
      let output = "",
        settled = false;
      const timer = setTimeout(() => {
        settled = true;
        reject(publicError());
        void stop(worker);
      }, 22000);
      const failed = () => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(publicError());
        }
      };
      child.once("error", failed);
      child.once("exit", () => {
        failed();
        if (active === worker) active = undefined;
        if (!worker.closing && generation === epoch)
          options.stopped?.(
            "기기 실행 연결이 종료되었습니다. 다시 승인하세요.",
          );
      });
      child.stdout.on("data", (bytes) => {
        if (settled) return;
        output += bytes.toString("utf8");
        if (output.length > 32768) {
          failed();
          void stop(worker);
          return;
        }
        const end = output.indexOf("\n");
        if (end < 0) return;
        let message;
        try {
          message = JSON.parse(output.slice(0, end));
        } catch {
          failed();
          void stop(worker);
          return;
        }
        settled = true;
        clearTimeout(timer);
        void (async () => {
          if (message.ok !== true || message.event !== "device-ready")
            throw publicError();
          const ready = message.result?.device;
          if (!ready || typeof ready.descriptorPath !== "string")
            throw publicError();
          const meta = await lstat(ready.descriptorPath);
          if (
            !meta.isFile() ||
            meta.isSymbolicLink() ||
            meta.size > 16384 ||
            (process.platform !== "win32" && meta.mode & 0o077)
          )
            throw publicError();
          if (
            path.basename(ready.descriptorPath) !== "device.json" ||
            !path
              .basename(path.dirname(ready.descriptorPath))
              .startsWith("wa-device-private-")
          )
            throw publicError();
          const descriptor = JSON.parse(
            await readFile(ready.descriptorPath, "utf8"),
          );
          const local = new URL(descriptor.endpoint);
          if (
            descriptor.schemaVersion !== 1 ||
            descriptor.authority !== authority ||
            local.protocol !== "http:" ||
            local.hostname !== "127.0.0.1" ||
            local.username ||
            local.password ||
            local.search ||
            local.hash ||
            !["", "/"].includes(local.pathname) ||
            typeof descriptor.key !== "string" ||
            descriptor.key.length < 32 ||
            descriptor.key.length > 256 ||
            generation !== epoch ||
            !options.enabled(authority, authorization) ||
            child.exitCode !== null ||
            child.signalCode !== null
          )
            throw publicError();
          worker.descriptor = descriptor;
          worker.descriptorPath = ready.descriptorPath;
          active = worker;
          options.ready?.();
          resolve(descriptor);
        })().catch((error) => {
          reject(error);
          void stop(worker);
        });
      });
    });
    const pending = { worker, digest, promise };
    opening = pending;
    child.stdin.write(
      JSON.stringify({
        token: authorization.slice(7),
        workspaceRoot: options.workspaceRoot() || null,
        label: "기존 Electron 데스크톱",
      }) + "\n",
    );
    try {
      return await promise;
    } catch (error) {
      if (generation === epoch)
        options.stopped?.(
          "기기 실행을 연결하지 못했습니다. 로그인 상태를 확인하고 다시 승인하세요.",
        );
      throw error;
    } finally {
      if (opening === pending) opening = undefined;
    }
  }
  return {
    ensure,
    close,
    descriptor: () => active?.descriptor,
    isBoundTo: (authorization, authority) => {
      const digest = hash(authority + "\0" + authorization);
      return active?.digest === digest || opening?.digest === digest;
    },
    descriptorPath: () => active?.descriptorPath,
    pid: () => active?.child.pid ?? null,
  };
}
module.exports.createDeviceProcess = createDeviceProcess;
