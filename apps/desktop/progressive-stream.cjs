// Device-private generation. No profile path, endpoint, key or process handle crosses IPC.
const { spawn } = require("node:child_process");
const { readFile, writeFile, lstat, rm } = require("node:fs/promises");
const path = require("node:path");
const { randomBytes, createHash } = require("node:crypto");

const idPattern = /^[-a-zA-Z0-9_.:]{1,128}$/;
const capability = (profile) =>
  profile.transport === "stdio" &&
  (profile.responsePath || profile.args?.some((a) => a.includes("{output}")))
    ? "final-only"
    : "patch-stream";
const profileVersion = (profile) =>
  createHash("sha256").update(JSON.stringify(profile)).digest("hex");

function createProgressiveStreams(options) {
  const active = new Map();
  const used = new Set();
  const startProcess = options.spawn ?? spawn;
  const current = (record) =>
    active.get(record.id) === record && options.enabled();
  async function profiles() {
    let metadata;
    try {
      metadata = await lstat(options.config);
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw new Error("모델 프로필을 읽을 수 없습니다.");
    }
    if (
      !metadata.isFile() ||
      metadata.isSymbolicLink() ||
      metadata.size > 1024 * 1024 ||
      (process.platform !== "win32" && (metadata.mode & 0o077) !== 0)
    )
      throw new Error("개인 모델 프로필의 파일 형식·권한을 확인하세요.");
    let config;
    try {
      config = JSON.parse(await readFile(options.config, "utf8"));
    } catch {
      throw new Error("개인 모델 프로필 JSON을 확인하세요.");
    }
    return Object.entries(config.adapters ?? {})
      .filter(([key, profile]) => {
        try {
          const scope = JSON.parse(key);
          return (
            scope[0] === options.authority().replace(/\/$/, "") &&
            scope[1] === "agent" &&
            scope[2] === profile.id &&
            idPattern.test(profile.id) &&
            ["local-http", "remote-http", "stdio"].includes(profile.transport)
          );
        } catch {
          return false;
        }
      })
      .map(([, profile]) => profile);
  }
  async function list() {
    return (await profiles()).map((profile) => ({
      id: profile.id,
      label: String(profile.label).slice(0, 120),
      model: String(profile.model).slice(0, 200),
      transport: profile.transport,
      profileVersion: profileVersion(profile),
      capability: capability(profile),
    }));
  }
  function stop(runId) {
    const record = active.get(runId);
    if (record) {
      active.delete(runId);
      record.child?.stdin.end();
      // Rust's parent-pipe lease owns child process groups. Kill is a bounded
      // fallback if a broken CLI cannot observe its pipe closing.
      if (record.child) {
        const timer = setTimeout(() => record.child.kill(), 2000);
        timer.unref?.();
        record.child.once("exit", () => clearTimeout(timer));
      }
    }
    return { stopped: true };
  }
  function stopAll() {
    for (const id of active.keys()) stop(id);
  }
  async function start(payload) {
    if (!options.enabled())
      throw new Error("연결 설정에서 내 기기의 개인 실행을 승인하세요.");
    if (
      !payload ||
      !idPattern.test(payload.runId) ||
      !idPattern.test(payload.profileId) ||
      typeof payload.prompt !== "string" ||
      !payload.prompt.trim() ||
      Buffer.byteLength(payload.prompt) > 20000 ||
      (payload.outputFormat !== undefined &&
        !["ui-spec", "ui-scoped-patches"].includes(payload.outputFormat)) ||
      (payload.profileVersion !== undefined &&
        !/^[a-f0-9]{64}$/.test(payload.profileVersion))
    )
      throw new Error("UI 생성 요청과 실행 ID를 확인하세요.");
    if (used.has(payload.runId) || active.size >= 2 || used.size >= 4096)
      throw new Error("새 실행 ID를 사용하고 진행 중인 생성을 먼저 마치세요.");
    const record = {
      id: payload.runId,
      seq: 1,
      child: null,
      capability: "patch-stream",
    };
    active.set(record.id, record);
    used.add(record.id);
    let input, frozenConfig;
    try {
      const profile = (await profiles()).find(
        (p) => p.id === payload.profileId,
      );
      if (!profile) throw new Error("연결한 개인 모델 프로필을 선택하세요.");
      if (
        payload.profileVersion !== undefined &&
        payload.profileVersion !== profileVersion(profile)
      )
        throw new Error(
          "검토 후 모델 연결 설정이 변경되었습니다. 모델 목록을 새로고침하고 전송 내용을 다시 검토하세요.",
        );
      record.capability = capability(profile);
      if (!current(record)) throw new Error("UI 생성이 취소되었습니다.");
      input = path.join(
        options.directory,
        `ui-request-${randomBytes(12).toString("hex")}.json`,
      );
      await writeFile(
        input,
        JSON.stringify({
          prompt: payload.prompt,
          ...(payload.outputFormat
            ? { outputFormat: payload.outputFormat }
            : {}),
        }),
        {
          mode: 0o600,
          flag: "wx",
        },
      );
      // The CLI must use the same reviewed profile even if settings change
      // between this check and process startup. This file remains device-private.
      frozenConfig = path.join(
        options.directory,
        `ui-profile-${randomBytes(12).toString("hex")}.json`,
      );
      await writeFile(
        frozenConfig,
        JSON.stringify({
          adapters: {
            [JSON.stringify([
              options.authority().replace(/\/$/, ""),
              "agent",
              profile.id,
            ])]: profile,
          },
        }),
        { mode: 0o600, flag: "wx" },
      );
      if (!current(record)) throw new Error("UI 생성이 취소되었습니다.");
      const env = { ...process.env, WA_WORKER_PARENT_PIPE: "1" };
      delete env.WA_TOKEN;
      delete env.WA_SERVER;
      delete env.WA_DEVICE_DESCRIPTOR;
      const child = startProcess(
        options.cli,
        [
          "--server",
          options.authority(),
          "--config",
          frozenConfig,
          "agent",
          "ui-stream",
          "--adapter",
          payload.profileId,
          "--run-id",
          record.id,
          "--input",
          input,
        ],
        {
          cwd: options.directory,
          env,
          stdio: ["pipe", "pipe", "ignore"],
          windowsHide: true,
        },
      );
      record.child = child;
      let buffer = "",
        total = 0,
        terminal = false;
      const send = (data) => {
        if (!current(record) || terminal) return;
        terminal = data.done === true;
        options.send({
          runId: record.id,
          seq: record.seq++,
          receivedAt: Date.now(),
          capability: record.capability,
          text: data.text ?? "",
          ...(terminal ? { done: true } : {}),
          ...(data.error ? { error: data.error } : {}),
        });
      };
      const failed = () => {
        send({
          done: true,
          error:
            "선택한 모델의 UI 스트림이 중단되었습니다. 마지막 정상 초안을 보존합니다.",
        });
        stop(record.id);
      };
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk) => {
        if (!current(record) || terminal) return;
        total += Buffer.byteLength(chunk);
        buffer += chunk;
        if (total > 6 * 1024 * 1024 || buffer.length > 3 * 1024 * 1024)
          return failed();
        while (buffer.includes("\n")) {
          const end = buffer.indexOf("\n"),
            line = buffer.slice(0, end);
          buffer = buffer.slice(end + 1);
          if (!line.trim()) continue;
          let data;
          try {
            data = JSON.parse(line);
          } catch {
            return failed();
          }
          if (
            data.runId !== record.id ||
            data.seq !== record.seq ||
            !["patch-stream", "final-only"].includes(data.capability) ||
            typeof data.text !== "string" ||
            data.text.length > 2 * 1024 * 1024 ||
            (data.error !== undefined && typeof data.error !== "string")
          )
            return failed();
          record.capability = data.capability;
          send({
            text: data.text,
            done: data.done === true,
            error: data.error
              ? "선택한 모델이 생성을 끝내지 못했습니다. 마지막 정상 초안을 보존합니다."
              : undefined,
          });
        }
      });
      child.stdin.on("error", () => {});
      child.once("close", () => {
        if (current(record) && !terminal) failed();
        if (active.get(record.id) === record) active.delete(record.id);
        void rm(input, { force: true });
        void rm(frozenConfig, { force: true });
      });
      await new Promise((resolve, reject) => {
        child.once("spawn", resolve);
        child.once("error", () => {
          failed();
          reject(new Error("개인 UI 생성 CLI를 시작하지 못했습니다."));
        });
      });
      if (!current(record) && !terminal)
        throw new Error("UI 생성이 취소되었습니다.");
      return { runId: record.id, capability: record.capability };
    } catch (error) {
      stop(record.id);
      if (input) await rm(input, { force: true });
      if (frozenConfig) await rm(frozenConfig, { force: true });
      throw error;
    }
  }
  return { start, stop, stopAll, list };
}
module.exports = { createProgressiveStreams };
