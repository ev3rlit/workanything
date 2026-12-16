const path = require("node:path");
const fs = require("node:fs/promises");
const { ProjectFiles } = require("./project-files.cjs");

const actions = new Set([
  "listProjectFiles",
  "chooseProjectFile",
  "chooseProjectFolder",
  "newProjectFile",
  "openRecentProject",
  "forgetProjectFile",
  "saveProjectAs",
  "exportPersonalProject",
  "selectProjectSession",
  "showProjectFile",
  "takeProjectOpen",
  "closeProjectFile",
]);
function portable(state, project) {
  const folders = Object.fromEntries(
    Object.entries(state.folders)
      .filter(([, f]) => f.project === project)
      .map(([id, f]) => [id, { id, name: f.name, project }]),
  );
  const bindings = Object.fromEntries(
    Object.entries(state.bindings)
      .filter(([, b]) => b.project === project && folders[b.folderId])
      .map(([id, b]) => [
        id,
        { id, project, folderId: b.folderId, relative: b.relative },
      ]),
  );
  return { folders, bindings };
}
function checkedPortable(value, project) {
  const clean = { folders: {}, bindings: {} };
  for (const [id, f] of Object.entries(value?.folders ?? {})) {
    if (!/^[a-f0-9-]{36}$/.test(id) || typeof f.name !== "string")
      throw Error("폴더 연결 형식 오류");
    clean.folders[id] = {
      id,
      name: f.name.slice(0, 200),
      project,
      disconnected: true,
    };
  }
  for (const [id, b] of Object.entries(value?.bindings ?? {})) {
    if (
      !/^[a-f0-9-]{36}$/.test(id) ||
      !clean.folders[b.folderId] ||
      typeof b.relative !== "string" ||
      path.isAbsolute(b.relative) ||
      b.relative.includes("\0") ||
      b.relative.split(/[\\/]/).includes("..")
    )
      throw Error("파일 연결 형식 오류");
    clean.bindings[id] = {
      id,
      project,
      folderId: b.folderId,
      relative: b.relative,
    };
  }
  return clean;
}
class LocalProjects {
  constructor({ directory, request, dialog, window, shell }) {
    Object.assign(this, { directory, request, dialog, window, shell });
    this.legacy = new ProjectFiles(directory);
    this.links = new Map();
    this.selected = null;
    this.pendingOpen = null;
  }
  async records() {
    return this.request("listProjectFiles", {});
  }
  async record(session) {
    const record = (await this.records()).find((r) => r.session === session);
    if (!record) throw Error("프로젝트 파일을 다시 여세요.");
    return record;
  }
  async prepare(record) {
    const links = new ProjectFiles(
      path.join(this.directory, "project-links", record.session),
    );
    const state = await links.load();
    const stored = await this.request("getProjectBindings", {
      projectSession: record.session,
    });
    const logical = checkedPortable(stored, record.projectId);
    // Portable references never grant access to this device's filesystem.
    for (const [id, f] of Object.entries(logical.folders))
      if (!state.folders[id]) state.folders[id] = f;
    Object.assign(state.bindings, logical.bindings);
    await links.persist(state);
    this.links.set(record.session, links);
    return record;
  }
  async run(action, p = {}) {
    if (!actions.has(action)) throw Error("지원하지 않는 프로젝트 동작입니다.");
    if (action === "selectProjectSession") {
      if (p.session) await this.record(p.session);
      this.selected = p.session ?? null;
      return null;
    }
    if (action === "takeProjectOpen") {
      const value = this.pendingOpen;
      this.pendingOpen = null;
      return value;
    }
    if (action === "listProjectFiles") return this.records();
    if (action === "showProjectFile") {
      this.shell.showItemInFolder((await this.record(p.session)).path);
      return null;
    }
    if (action === "forgetProjectFile") {
      await this.request(action, { session: p.session });
      this.links.delete(p.session);
      return null;
    }
    if (action === "closeProjectFile") {
      await this.request(action, { session: p.session });
      if (this.selected === p.session) this.selected = null;
      return null;
    }
    if (action === "openRecentProject")
      return this.prepare(
        await this.request("openProjectFile", {
          path: (await this.record(p.session)).path,
        }),
      );
    if (action === "chooseProjectFile" || action === "chooseProjectFolder") {
      const folder = action === "chooseProjectFolder";
      const chosen = await this.dialog.showOpenDialog(this.window(), {
        properties: [folder ? "openDirectory" : "openFile"],
        ...(folder
          ? {}
          : { filters: [{ name: "WorkAnything", extensions: ["wa"] }] }),
      });
      if (chosen.canceled || !chosen.filePaths[0]) return null;
      const selected = chosen.filePaths[0];
      const file = folder ? path.join(selected, "workanything.wa") : selected;
      const exists = await fs.lstat(file).then(
        () => true,
        (e) => {
          if (e.code === "ENOENT") return false;
          throw e;
        },
      );
      const record = await this.prepare(
        await this.request(
          folder && !exists ? "createProjectFile" : "openProjectFile",
          { path: file, title: path.basename(selected) },
        ),
      );
      if (folder) {
        record.folderConnected = true;
        try {
          await this.fileAction("attach", {
            project: record.projectId,
            projectSession: record.session,
            path: selected,
          });
        } catch (error) {
          record.folderError = error.message;
        }
      }
      return record;
    }
    const copy = action === "saveProjectAs",
      migrate = action === "exportPersonalProject";
    const selected = await this.dialog.showSaveDialog(this.window(), {
      defaultPath: copy ? "프로젝트 사본.wa" : "제목 없음.wa",
      filters: [{ name: "WorkAnything", extensions: ["wa"] }],
      properties: ["showOverwriteConfirmation"],
    });
    if (selected.canceled || !selected.filePath) return null;
    const file = path.extname(selected.filePath)
      ? selected.filePath
      : `${selected.filePath}.wa`;
    // Publishing a new document must never overwrite a live or unknown file.
    if (
      await fs.lstat(file).then(
        () => true,
        () => false,
      )
    )
      throw Error("이미 있는 파일입니다. 다른 이름으로 저장하세요.");
    const record = await this.prepare(
      await this.request(
        copy
          ? "saveProjectCopy"
          : migrate
            ? "exportPersonalProject"
            : "createProjectFile",
        {
          path: file,
          session: p.session,
          projectId: p.projectId,
          snapshots: p.snapshots,
          recover: p.recover,
          title: path.basename(file, ".wa"),
        },
      ),
    );
    if (migrate) {
      const bindings = portable(await this.legacy.load(), p.projectId);
      await this.request("setProjectBindings", {
        projectSession: record.session,
        value: bindings,
      });
      await this.prepare(record);
    }
    return record;
  }
  async fileAction(action, p) {
    if (!p.projectSession) return this.legacy.run(action, p);
    const record = await this.record(p.projectSession);
    if (
      record.readOnly &&
      [
        "attach",
        "reconnect",
        "detach",
        "create",
        "bind",
        "proposal",
        "save",
      ].includes(action)
    )
      throw Error("읽기 전용 프로젝트입니다. 사본을 저장하세요.");
    if (!this.links.has(record.session)) await this.prepare(record);
    const links = this.links.get(record.session);
    if (p.project !== record.projectId)
      throw Error("프로젝트의 폴더 연결을 확인하세요.");
    const bound = p.id
      ? (await links.load()).bindings[p.id]?.relative
      : undefined;
    if (/\.wa$/i.test(bound ?? ""))
      throw Error("프로젝트 파일은 프로젝트 열기로 사용하세요.");
    if (
      ["bind", "read", "save", "create"].includes(action) &&
      /\.wa$/i.test(p.relative ?? "")
    )
      throw Error("프로젝트 파일은 프로젝트 열기로 사용하세요.");
    const result = await links.run(action, p);
    if (["attach", "reconnect", "detach", "bind"].includes(action))
      await this.request("setProjectBindings", {
        projectSession: record.session,
        value: portable(await links.load(), p.project),
      });
    return result;
  }
}
module.exports = {
  LocalProjects,
  projectActions: actions,
  portable,
  checkedPortable,
};
