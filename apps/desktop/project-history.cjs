// Local file history never enters an HTTP endpoint or a team document.
// Both the folder and the file come from the existing device-side binding.
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const run = promisify(execFile);
const revision = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

async function history(root, target, at) {
  const relative = path.relative(root, target).split(path.sep).join("/");
  if (
    !/\.ts$/i.test(relative) ||
    relative.includes("\\") ||
    relative.startsWith(".git/") ||
    relative.startsWith("../") ||
    path.isAbsolute(relative)
  ) {
    throw Error("연결한 TypeScript 파일의 이력만 볼 수 있습니다.");
  }
  const dir = path.join(root, ".git");
  // Do not walk up into an enclosing repository or follow metadata into a
  // separate worktree. Those need a separate device-level checkout grant.
  const metadata = await fs.lstat(dir).catch(() => null);
  if (!metadata?.isDirectory())
    throw Error("Git 저장소의 루트 폴더를 연결하세요.");
  for (const name of [
    "commondir",
    "objects",
    "objects/info",
    "objects/info/alternates",
    "refs",
    "HEAD",
    "config",
  ]) {
    const item = await fs.lstat(path.join(dir, name)).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (
      item &&
      (item.isSymbolicLink() ||
        name === "commondir" ||
        name.endsWith("/alternates"))
    )
      throw Error("외부 저장소를 참조하는 이력은 이 연결에서 열 수 없습니다.");
  }
  async function git(args, maxBuffer) {
    try {
      const { stdout } = await run(
        "git",
        [
          "--literal-pathspecs",
          "--no-pager",
          "--no-replace-objects",
          "--no-lazy-fetch",
          "-c",
          "core.fsmonitor=false",
          "-c",
          "core.hooksPath=",
          "-c",
          "log.showSignature=false",
          "--git-dir",
          dir,
          "--work-tree",
          root,
          ...args,
        ],
        {
          cwd: root,
          timeout: 4500,
          maxBuffer,
          windowsHide: true,
          encoding: "buffer",
          env: {
            PATH: process.env.PATH,
            SystemRoot: process.env.SystemRoot,
            WINDIR: process.env.WINDIR,
            GIT_CONFIG_NOSYSTEM: "1",
            GIT_CONFIG_GLOBAL: require("node:os").devNull,
            GIT_OPTIONAL_LOCKS: "0",
            GIT_TERMINAL_PROMPT: "0",
            GIT_ALLOW_PROTOCOL: "",
          },
        },
      );
      return stdout;
    } catch (error) {
      if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER")
        throw Error("이력이나 원문이 검사할 수 있는 크기를 넘습니다.");
      throw Error("Git과 로컬 커밋을 확인하세요. 파일을 내려받지 않았습니다.");
    }
  }
  // Re-resolve the allowed revisions before reading. Renderer input cannot
  // select an arbitrary tree, ref, object, option, repository or filename.
  const rows = (
    await git(
      [
        "log",
        "-24",
        "--no-patch",
        "--no-renames",
        "--diff-filter=AMT",
        "--format=%H%x00%ct%x00%s",
        "-z",
        "HEAD",
        "--",
        relative,
      ],
      131072,
    )
  )
    .toString("utf8")
    .split("\0");
  const entries = [];
  for (let i = 0; i + 2 < rows.length; i += 3) {
    if (!revision.test(rows[i]) || !/^\d+$/.test(rows[i + 1]))
      throw Error("Git 이력을 읽을 수 없습니다.");
    entries.push({
      hash: rows[i],
      time: Number(rows[i + 1]) * 1000,
      subject: rows[i + 2].slice(0, 140),
    });
  }
  if (at === undefined) return { entries };
  if (!entries.some((row) => row.hash === at))
    throw Error("선택한 커밋이 파일 이력에 없습니다.");
  const bytes = await git(["cat-file", "blob", at + ":" + relative], 65536);
  const text = new TextDecoder("utf-8", {
    fatal: true,
    ignoreBOM: true,
  }).decode(bytes);
  if (text.includes("\0")) throw Error("텍스트 원본만 비교할 수 있습니다.");
  return { text, hash: at };
}
module.exports = { history };
