// Explicit local test execution; the report remains private until a user selects a log range in the app.
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { StringDecoder } from "node:string_decoder";
const exec = promisify(execFile),
  args = process.argv.slice(2),
  separator = args.indexOf("--"),
  options = args.slice(0, separator),
  command = args.slice(separator + 1);
const get = (name) => {
  const i = options.indexOf(name);
  return i < 0 ? undefined : options[i + 1];
};
if (
  separator < 0 ||
  !command.length ||
  !options.includes("--allow-process") ||
  !get("--output")
)
  throw Error(
    "task ci:record -- --allow-process --output <private.json> --cwd <path> --workspace <logical-name> --scenario <name> -- <executable> <args>",
  );
const cwd = await fs.realpath(get("--cwd") ?? process.cwd()),
  output = path.resolve(get("--output")),
  timeoutSeconds = Number(get("--timeout") ?? 60),
  workspace = get("--workspace") ?? "local",
  scenario = get("--scenario") ?? "사용자 실행 테스트";
if (
  !/^[A-Za-z0-9._:-]{1,120}$/.test(workspace) ||
  scenario.length > 200 ||
  !Number.isFinite(timeoutSeconds) ||
  timeoutSeconds < 1 ||
  timeoutSeconds > 600
)
  throw Error("Invalid logical workspace/scenario/timeout");
let source = {
  workspaceId: workspace,
  revision: null,
  fingerprint: null,
  algorithm: "git-head-and-diff-sha256-v1",
  verifiedByServer: false,
};
try {
  const git = async (list) =>
      (
        await exec("git", list, {
          cwd,
          maxBuffer: 16 * 1024 * 1024,
          encoding: "buffer",
        })
      ).stdout,
    revision = (await git(["rev-parse", "HEAD"])).toString().trim(),
    diff = await git(["diff", "--binary", "HEAD"]),
    untracked = await git(["ls-files", "--others", "--exclude-standard", "-z"]),
    hash = crypto.createHash("sha256").update(revision).update(diff);
  const files = untracked.toString().split("\0").filter(Boolean).sort();
  let totalBytes = 0;
  if (files.length > 10000) throw Error("Too many untracked files");
  for (const name of files) {
    const file = path.resolve(cwd, name),
      real = await fs.realpath(file);
    if (!real.startsWith(cwd + path.sep))
      throw Error("Untracked path leaves workspace");
    const stat = await fs.stat(real);
    totalBytes += stat.size;
    if (totalBytes > 64 * 1024 * 1024)
      throw Error("Untracked source exceeds 64MiB");
    if (!stat.isFile() || stat.size > 8 * 1024 * 1024)
      throw Error("Untracked file too large");
    hash.update(name).update(await fs.readFile(real));
  }
  source = { ...source, revision, fingerprint: hash.digest("hex") };
} catch {
  source = {
    ...source,
    algorithm: "unavailable",
    notice:
      "Git revision/fingerprint could not be verified; do not claim current source freshness",
  };
}
const environment = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("WA_")),
  ),
  startedAt = new Date().toISOString(),
  child = spawn(command[0], command.slice(1), {
    cwd,
    env: environment,
    shell: false,
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "pipe"],
  });
const chunks = [];
let bytes = 0,
  truncated = false,
  timedOut = false;
const collect = (stream, chunk) => {
  if (!chunk) return;
  const text = `[${stream}] ${chunk}`,
    length = Buffer.byteLength(text);
  if (bytes + length > 1024 * 1024) {
    truncated = true;
    return;
  }
  bytes += length;
  chunks.push(text);
};
for (const [name, stream] of [
  ["stdout", child.stdout],
  ["stderr", child.stderr],
]) {
  const decoder = new StringDecoder("utf8");
  stream.on("data", (chunk) => collect(name, decoder.write(chunk)));
  stream.on("end", () => collect(name, decoder.end()));
}
const terminate = () => {
  try {
    if (process.platform === "win32") child.kill("SIGKILL");
    else process.kill(-child.pid, "SIGKILL");
  } catch {}
};
const timer = setTimeout(() => {
  timedOut = true;
  terminate();
}, timeoutSeconds * 1000);
const { code, signal } = await new Promise((resolve, reject) => {
  child.on("error", reject);
  child.on("close", (code, signal) => resolve({ code, signal }));
}).finally(() => clearTimeout(timer));
const log = chunks.join(""),
  report = {
    schemaVersion: 1,
    namespace: "workanything.test-report.v1",
    id: crypto.randomUUID(),
    scenario,
    startedAt,
    finishedAt: new Date().toISOString(),
    commandName: path.basename(command[0]),
    exitCode: code,
    signal,
    timedOut,
    truncated,
    source,
    log,
    logSha256: crypto.createHash("sha256").update(log).digest("hex"),
    attestation: "client-reported-local-execution",
    executionBoundary:
      process.platform === "win32"
        ? "Windows child-tree cancellation unverified"
        : "Unix process group timeout",
    published: false,
  };
await fs.mkdir(path.dirname(output), { recursive: true });
await fs.writeFile(output, JSON.stringify(report, null, 2) + "\n", {
  flag: "wx",
  mode: 0o600,
});
console.log(
  JSON.stringify({
    ok: true,
    output,
    exitCode: code,
    timedOut,
    bytes,
    logSha256: report.logSha256,
    published: false,
  }),
);
process.exitCode = timedOut || code !== 0 ? 1 : 0;
