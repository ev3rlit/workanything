const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID, createHash } = require("node:crypto");
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const LIMIT = 8 * 1024 * 1024;
const images = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
};
function kind(name) {
  const ext = path.extname(name).toLowerCase();
  return images[ext]
    ? "image"
    : ext === ".md"
      ? "markdown"
      : ext === ".mmd"
        ? "mermaid"
        : [".html", ".htm"].includes(ext)
          ? "html"
          : ext === ".txt"
            ? "text"
            : "code";
}
// Local capabilities and drafts never enter a canvas document or team transfer.
class ProjectFiles {
  constructor(directory) {
    this.file = path.join(directory, "project-files.json");
    this.queue = Promise.resolve();
  }
  async load() {
    try {
      return JSON.parse(await fs.readFile(this.file, "utf8"));
    } catch (error) {
      if (error.code === "ENOENT")
        return { folders: {}, bindings: {}, drafts: {} };
      throw error;
    }
  }
  async persist(state) {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const temp = `${this.file}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(temp, JSON.stringify(state), { mode: 0o600 });
      await fs.rename(temp, this.file);
    } finally {
      await fs.rm(temp, { force: true });
    }
  }
  run(action, input = {}) {
    const result = this.queue.then(() => this.perform(action, input));
    this.queue = result.catch(() => {});
    return result;
  }
  async target(folder, relative, create = false) {
    if (
      !folder ||
      typeof relative !== "string" ||
      relative.includes("\0") ||
      path.isAbsolute(relative) ||
      relative.split(/[\\/]/).some((part) => part === "..")
    )
      throw Error("연결된 폴더 안의 경로만 사용할 수 있습니다.");
    const root = await fs.realpath(folder.path);
    if (root !== folder.path)
      throw Error("폴더 위치가 변경되었습니다. 다시 연결하세요.");
    const target = path.resolve(root, relative);
    const resolved = await fs.realpath(create ? path.dirname(target) : target);
    const rel = path.relative(root, resolved);
    if (rel.startsWith(`..${path.sep}`) || rel === ".." || path.isAbsolute(rel))
      throw Error("연결한 폴더 밖의 파일에는 접근할 수 없습니다.");
    // Do not follow symlinks, including intermediate directory links.
    let cursor = root;
    for (const segment of path
      .relative(root, target)
      .split(path.sep)
      .filter(Boolean)) {
      cursor = path.join(cursor, segment);
      try {
        if ((await fs.lstat(cursor)).isSymbolicLink())
          throw Error("심볼릭 링크는 연결할 수 없습니다.");
      } catch (error) {
        if (!(create && cursor === target && error.code === "ENOENT"))
          throw error;
      }
    }
    return target;
  }
  async bytes(target) {
    const handle = await fs.open(
      target,
      require("node:fs").constants.O_RDONLY |
        require("node:fs").constants.O_NOFOLLOW,
    );
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > LIMIT)
        throw Error("8 MB 이하의 일반 파일만 열 수 있습니다.");
      const bytes = await handle.readFile();
      if (bytes.length > LIMIT) throw Error("파일 크기 제한을 초과했습니다.");
      return bytes;
    } finally {
      await handle.close();
    }
  }
  async perform(action, input) {
    const state = await this.load();
    const { project, folderId, relative = "", id } = input;
    if (typeof project !== "string" || !project || project.length > 200)
      throw Error("프로젝트가 필요합니다.");
    if (action === "folders")
      return Object.values(state.folders)
        .filter((f) => f.project === project)
        .map(({ id, name, path: location, disconnected }) => ({
          id,
          name,
          location,
          disconnected: Boolean(disconnected),
        }));
    if (action === "attach") {
      const root = await fs.realpath(input.path);
      if (!(await fs.stat(root)).isDirectory())
        throw Error("폴더를 선택하세요.");
      const existing = Object.values(state.folders).find(
        (f) => f.project === project && f.path === root,
      );
      if (existing) {
        existing.disconnected = false;
        await this.persist(state);
        return { id: existing.id, name: existing.name };
      }
      const folder = {
        id: randomUUID(),
        project,
        path: root,
        name: path.basename(root),
      };
      state.folders[folder.id] = folder;
      await this.persist(state);
      return { id: folder.id, name: folder.name };
    }
    const binding = state.bindings[id];
    const folder = state.folders[folderId ?? binding?.folderId];
    if (
      !folder ||
      folder.project !== project ||
      (id && (binding?.project !== project || folder.id !== binding.folderId))
    )
      throw Error("로컬 파일 연결이 없습니다. 원본 폴더를 확인하세요.");
    if (action === "reconnect") {
      const root = await fs.realpath(input.path);
      if (!(await fs.stat(root)).isDirectory())
        throw Error("폴더를 선택하세요.");
      folder.path = root;
      folder.name = path.basename(root);
      folder.disconnected = false;
      await this.persist(state);
      return {};
    }
    if (action === "detach") {
      folder.disconnected = true;
      await this.persist(state);
      return {};
    }
    if (action === "recovery")
      return {
        draft: state.drafts[id],
        name: `${folder.name}/${binding?.relative ?? ""}`,
        kind: kind(binding?.relative ?? ""),
      };
    if (folder.disconnected && action !== "draft")
      throw Error(
        "폴더 연결이 해제되었습니다. 프로젝트 폴더에서 다시 연결하세요.",
      );
    if (action === "list") {
      const entries = await fs.readdir(await this.target(folder, relative), {
        withFileTypes: true,
      });
      return entries
        .filter((e) => !e.isSymbolicLink() && (e.isDirectory() || e.isFile()))
        .map((e) => ({
          name: e.name,
          directory: e.isDirectory(),
          relative: path.posix.join(relative, e.name),
        }))
        .sort(
          (a, b) =>
            Number(b.directory) - Number(a.directory) ||
            a.name.localeCompare(b.name),
        );
    }
    if (action === "create") {
      if (!relative) throw Error("파일 이름이 필요합니다.");
      await fs.writeFile(await this.target(folder, relative, true), "", {
        flag: "wx",
      });
      return {};
    }
    if (action === "bind") {
      await this.bytes(await this.target(folder, relative));
      const existing = Object.values(state.bindings).find(
        (b) =>
          b.project === project &&
          b.folderId === folderId &&
          b.relative === relative,
      );
      const next = existing ?? {
        id: randomUUID(),
        project,
        folderId,
        relative,
      };
      state.bindings[next.id] = next;
      await this.persist(state);
      return { id: next.id, kind: kind(relative) };
    }
    if (!binding) throw Error("파일 연결을 찾을 수 없습니다.");
    if (action === "resource") {
      if (typeof input.relative !== "string")
        throw Error("자원 경로가 필요합니다.");
      const resource = await this.target(folder, input.relative);
      const data = await this.bytes(resource);
      const ext = path.extname(resource).toLowerCase();
      const mime =
        images[ext] ??
        {
          ".css": "text/css",
          ".js": "text/javascript",
          ".mjs": "text/javascript",
          ".woff": "font/woff",
          ".woff2": "font/woff2",
        }[ext];
      if (!mime) throw Error("지원하지 않는 미리보기 자원입니다.");
      return {
        url: `data:${mime};base64,${data.toString("base64")}`,
        text: mime.startsWith("text/")
          ? new TextDecoder("utf-8", { fatal: true }).decode(data)
          : undefined,
      };
    }
    if (action === "draft") {
      if (
        typeof input.text !== "string" ||
        Buffer.byteLength(input.text) > LIMIT ||
        typeof input.version !== "string"
      )
        throw Error("편집 내용이 올바르지 않습니다.");
      state.drafts[id] = { text: input.text, version: input.version };
      await this.persist(state);
      return {};
    }
    const target = await this.target(folder, binding.relative);
    const bytes = await this.bytes(target);
    const version = hash(bytes);
    const mime = images[path.extname(target).toLowerCase()];
    if (action === "history") {
      return require("./project-history.cjs").history(
        folder.path,
        target,
        input.at,
      );
    }
    if (action === "proposal") {
      if (!/\.ts$/i.test(target))
        throw Error("연결한 TypeScript 파일만 검토할 수 있습니다.");
      state.proposals ??= {};
      const current = state.proposals[id];
      if ((current?.revision ?? null) !== input.revision)
        throw Error(
          "다른 창에서 변경안을 수정했습니다. 기존 변경안을 다시 여세요.",
        );
      if (input.value === null) delete state.proposals[id];
      else {
        const { text, version: base, entry, tests } = input.value ?? {};
        if (
          typeof text !== "string" ||
          Buffer.byteLength(text) > 65536 ||
          typeof tests !== "string" ||
          Buffer.byteLength(tests) > 32768 ||
          typeof entry !== "string" ||
          entry.length > 80 ||
          typeof base !== "string" ||
          !/^[a-f0-9]{64}$/.test(base)
        )
          throw Error("변경안 64 KiB와 테스트 32 KiB 이내로 작성하세요.");
        state.proposals[id] = {
          text,
          version: base,
          entry,
          tests,
          revision: randomUUID(),
        };
      }
      await this.persist(state);
      return { proposal: state.proposals[id] };
    }
    if (action === "read") {
      let text;
      if (!mime) {
        text = new TextDecoder("utf-8", {
          fatal: true,
          ignoreBOM: true,
        }).decode(bytes);
        if (text.includes("\0"))
          throw Error("바이너리 파일은 편집할 수 없습니다.");
        if (
          /\r(?!\n)/.test(text) ||
          (/\r\n/.test(text) && /(?<!\r)\n/.test(text))
        )
          throw Error(
            "혼합 개행 또는 CR 개행 파일입니다. 외부 편집기에서 개행을 정리한 뒤 다시 읽으세요.",
          );
      }
      return {
        name: `${folder.name}/${binding.relative}`,
        relative: binding.relative,
        kind: kind(target),
        version,
        text,
        url: mime
          ? `data:${mime};base64,${bytes.toString("base64")}`
          : undefined,
        draft: state.drafts[id],
        proposal: state.proposals?.[id],
      };
    }
    if (action === "save") {
      const adopting = Object.hasOwn(input, "proposalRevision");
      if (adopting) {
        const proposal = state.proposals?.[id];
        if (
          !proposal ||
          proposal.revision !== input.proposalRevision ||
          proposal.text !== input.text ||
          proposal.version !== input.version ||
          state.drafts[id]
        )
          throw Error("다른 편집이 있습니다. 원본과 변경안을 다시 확인하세요.");
      }
      if (
        mime ||
        typeof input.text !== "string" ||
        Buffer.byteLength(input.text) > LIMIT
      )
        throw Error("이 파일은 텍스트로 저장할 수 없습니다.");
      if (input.version !== version)
        throw Error(
          "외부에서 파일이 변경되었습니다. 원본과 초안을 비교한 뒤 다시 저장하세요.",
        );
      // Stage complete bytes before replacement. A failed write must never
      // truncate the source; keep the previous version outside the document.
      await fs.access(target, require("node:fs").constants.W_OK);
      const original = await fs.stat(target);
      state.previous ??= {};
      state.previous[id] = { version, base64: bytes.toString("base64") };
      if (!adopting)
        state.drafts[id] = { text: input.text, version: input.version };
      await this.persist(state);
      const temp = path.join(path.dirname(target), `.wa-${randomUUID()}.tmp`);
      try {
        const handle = await fs.open(temp, "wx", original.mode & 0o777);
        try {
          await handle.writeFile(input.text, "utf8");
          await handle.sync();
        } finally {
          await handle.close();
        }
        const currentTarget = await this.target(folder, binding.relative);
        const current = await fs.stat(currentTarget);
        if (
          current.ino !== original.ino ||
          current.dev !== original.dev ||
          hash(await this.bytes(currentTarget)) !== version
        )
          throw Error("저장 중 원본이 변경되었습니다.");
        await fs.rename(temp, currentTarget);
      } finally {
        await fs.rm(temp, { force: true });
      }
      delete state.drafts[id];
      if (adopting) delete state.proposals[id];
      await this.persist(state);
      return { version: hash(Buffer.from(input.text)) };
    }
    throw Error("지원하지 않는 파일 동작입니다.");
  }
}
module.exports = { ProjectFiles, kind };
