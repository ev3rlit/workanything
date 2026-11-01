const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { ProjectFiles } = require("../project-files.cjs");
test("failed atomic replacement preserves original and recoverable draft", async (t) => {
  const { directory, store, input } = await setup(t);
  const target = path.join(await fs.realpath(directory), "keep.txt");
  await fs.writeFile(target, "original");
  const binding = await store.run("bind", { ...input, relative: "keep.txt" }),
    query = { project: input.project, id: binding.id };
  const file = await store.run("read", query),
    rename = fs.rename;
  fs.rename = async (from, to) => {
    if (to === target)
      throw Object.assign(Error("disk failure"), { code: "EIO" });
    return rename(from, to);
  };
  try {
    await assert.rejects(
      store.run("save", { ...query, version: file.version, text: "draft" }),
      /disk failure/,
    );
  } finally {
    fs.rename = rename;
  }
  assert.equal(await fs.readFile(target, "utf8"), "original");
  assert.equal((await store.run("read", query)).draft.text, "draft");
  assert.deepEqual(await fs.readdir(directory), ["keep.txt"]);
});
async function setup(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "wa-project-files-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const directory = path.join(root, "files"),
    profile = path.join(root, "profile");
  await fs.mkdir(directory);
  const store = new ProjectFiles(profile),
    project = "personal-project";
  const folder = await store.run("attach", { project, path: directory });
  const input = { project, folderId: folder.id };
  return { root, directory, profile, store, input };
}
test("multiple folders, create without placement, persistent binding, UTF-8 roundtrip and conflict", async (t) => {
  const { root, directory, profile, store, input } = await setup(t);
  await fs.mkdir(path.join(root, "second"));
  await store.run("attach", {
    project: input.project,
    path: path.join(root, "second"),
  });
  assert.equal((await store.run("folders", input)).length, 2);
  await store.run("create", { ...input, relative: "기획.md" });
  assert.deepEqual((await store.load()).bindings, {});
  await assert.rejects(store.run("create", { ...input, relative: "기획.md" }));
  const binding = await store.run("bind", { ...input, relative: "기획.md" });
  assert.equal(
    (await store.run("bind", { ...input, relative: "기획.md" })).id,
    binding.id,
  );
  const query = { project: input.project, id: binding.id };
  const first = await store.run("read", query);
  await store.run("draft", {
    ...query,
    text: "한글\r\n초안",
    version: first.version,
  });
  assert.equal(
    (await new ProjectFiles(profile).run("read", query)).draft.text,
    "한글\r\n초안",
  );
  await fs.writeFile(path.join(directory, "기획.md"), "외부 편집");
  await assert.rejects(
    store.run("save", { ...query, text: "덮어쓰기", version: first.version }),
    /외부에서/,
  );
  assert.equal(
    await fs.readFile(path.join(directory, "기획.md"), "utf8"),
    "외부 편집",
  );
  const latest = await store.run("read", query);
  await store.run("save", {
    ...query,
    text: "한글\r\n저장",
    version: latest.version,
  });
  assert.equal(
    await fs.readFile(path.join(directory, "기획.md"), "utf8"),
    "한글\r\n저장",
  );
  assert.equal((await store.run("read", query)).draft, undefined);
  await store.run("detach", input);
  await assert.rejects(store.run("read", query));
  assert.equal(
    await fs.readFile(path.join(directory, "기획.md"), "utf8"),
    "한글\r\n저장",
  );
});
test("path traversal, symlinks, foreign project, binary and deleted sources cannot be written", async (t) => {
  const { root, directory, store, input } = await setup(t);
  await fs.writeFile(path.join(root, "secret.txt"), "secret");
  await fs.symlink(
    path.join(root, "secret.txt"),
    path.join(directory, "link.txt"),
  );
  for (const relative of [
    "../secret.txt",
    path.join(root, "secret.txt"),
    "link.txt",
  ])
    await assert.rejects(store.run("bind", { ...input, relative }));
  await store.run("create", { ...input, relative: "a.txt" });
  const binding = await store.run("bind", { ...input, relative: "a.txt" }),
    query = { project: input.project, id: binding.id };
  await assert.rejects(store.run("read", { ...query, project: "foreign" }));
  const first = await store.run("read", query);
  await fs.unlink(path.join(directory, "a.txt"));
  await assert.rejects(
    store.run("save", { ...query, text: "restore", version: first.version }),
  );
  await assert.rejects(fs.stat(path.join(directory, "a.txt")));
  await fs.writeFile(path.join(directory, "a.txt"), Buffer.from([0, 255]));
  await assert.rejects(store.run("read", query));
});
test("editor atomic replacement and bounded local preview resources", async (t) => {
  const { directory, store, input } = await setup(t);
  await fs.writeFile(path.join(directory, "page.html"), "<p>before</p>");
  const binding = await store.run("bind", { ...input, relative: "page.html" }),
    query = { project: input.project, id: binding.id };
  await fs.writeFile(path.join(directory, "temp"), "<p>after</p>");
  await fs.rename(
    path.join(directory, "temp"),
    path.join(directory, "page.html"),
  );
  assert.equal((await store.run("read", query)).text, "<p>after</p>");
  await fs.writeFile(path.join(directory, "style.css"), "body{color:red}");
  assert.equal(
    (await store.run("resource", { ...query, relative: "style.css" })).text,
    "body{color:red}",
  );
  await assert.rejects(
    store.run("resource", { ...query, relative: "../secret.css" }),
  );
});
