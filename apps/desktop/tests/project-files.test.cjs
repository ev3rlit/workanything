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

test("history reads only the attached TypeScript file and revisions that changed it", async (t) => {
  const { directory, store, input, root } = await setup(t);
  const git = (...args) =>
    require("node:child_process")
      .execFileSync(
        "git",
        [
          "-c",
          "user.name=Local",
          "-c",
          "user.email=local@example.invalid",
          "-c",
          "commit.gpgSign=false",
          "-c",
          "core.hooksPath=",
          ...args,
        ],
        {
          cwd: directory,
          encoding: "utf8",
          env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
        },
      )
      .trim();
  git("init", "-q");
  const relative = "-요금 [a].ts";
  const file = path.join(directory, relative);
  const save = async (name, text) => {
    await fs.writeFile(file, text);
    git("--literal-pathspecs", "add", "--", relative);
    git("commit", "-qm", name);
    return git("rev-parse", "HEAD");
  };
  const first = await save("이전 요금", "const rate = 2;\r\n");
  await fs.writeFile(path.join(directory, "unrelated.ts"), "private");
  git("add", "unrelated.ts");
  git("commit", "-qm", "unrelated");
  const unrelated = git("rev-parse", "HEAD");
  const latest = await save("새 요금", "const rate = 5;\n");
  const { id } = await store.run("bind", { ...input, relative });
  const query = { project: input.project, id };
  const { entries } = await store.run("history", query);
  assert.deepEqual(
    entries.map((row) => row.hash),
    [latest, first],
  );
  assert.equal(entries[1].subject, "이전 요금");
  assert.equal(
    (
      await store.run("history", {
        ...query,
        at: first,
        relative: "unrelated.ts",
      })
    ).text,
    "const rate = 2;\r\n",
  );
  for (const at of [
    unrelated,
    "HEAD",
    "",
    first + ":unrelated.ts",
    "--all",
    null,
  ]) {
    await assert.rejects(store.run("history", { ...query, at }), /커밋/);
  }
  const nested = path.join(directory, "nested");
  await fs.mkdir(nested);
  await fs.writeFile(path.join(nested, relative), "other");
  const second = await store.run("attach", {
    project: input.project,
    path: nested,
  });
  await assert.rejects(
    store.run("history", { ...query, folderId: second.id }),
    /연결이 없습니다/,
  );
  const sub = await store.run("bind", {
    project: input.project,
    folderId: second.id,
    relative,
  });
  await assert.rejects(
    store.run("history", { ...query, id: sub.id }),
    /루트 폴더/,
  );
  await fs.writeFile(path.join(nested, ".git"), "gitdir: ../.git");
  await assert.rejects(
    store.run("history", { ...query, id: sub.id }),
    /루트 폴더/,
  );
  await fs.writeFile(
    path.join(directory, ".git", "objects", "info", "alternates"),
    root,
  );
  await assert.rejects(store.run("history", query), /외부 저장소/);
  await store.run("detach", input);
  await assert.rejects(store.run("history", query), /연결/);
});

test("local proposals survive restart, require the matching review and never overwrite external edits", async (t) => {
  const { directory, profile, input, store } = await setup(t);
  const filename = path.join(directory, "quote.ts");
  await fs.writeFile(filename, "const tax = 0;");
  const { id } = await store.run("bind", { ...input, relative: "quote.ts" });
  const query = { id, project: input.project };
  const { version } = await store.run("read", query);
  const value = {
    version,
    text: "const tax = 0.1;",
    entry: "tax",
    tests: "[]",
  };
  const { proposal } = await store.run("proposal", {
    ...query,
    value,
    revision: null,
  });
  assert.equal(
    (await new ProjectFiles(profile).run("read", query)).proposal.text,
    value.text,
  );
  assert.equal((await store.run("read", query)).draft, undefined);
  await assert.rejects(
    store.run("proposal", { ...query, value: null, revision: null }),
    /다른 창/,
  );
  const first = {
    ...query,
    text: value.text,
    version,
    proposalRevision: proposal.revision,
  };
  await assert.rejects(
    store.run("save", { ...first, text: "other" }),
    /다른 편집/,
  );
  await fs.writeFile(filename, "external");
  await assert.rejects(store.run("save", first), /외부에서/);
  assert.equal(await fs.readFile(filename, "utf8"), "external");
  const base = await store.run("read", query);
  const next = await store.run("proposal", {
    ...query,
    value: { ...value, version: base.version },
    revision: proposal.revision,
  });
  const adopted = {
    ...first,
    version: base.version,
    proposalRevision: next.proposal.revision,
  };
  await assert.rejects(
    store.run("save", { ...adopted, proposalRevision: proposal.revision }),
    /다른 편집/,
  );
  await store.run("save", adopted);
  const final = await store.run("read", query);
  assert.equal(final.text, value.text);
  assert.equal(final.proposal, undefined);
  assert.equal(final.draft, undefined);
  assert.equal(
    Buffer.from((await store.load()).previous[id].base64, "base64").toString(),
    "external",
  );
});
