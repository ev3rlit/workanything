const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  LocalProjects,
  portable,
  checkedPortable,
} = require("../local-projects.cjs");
const id = "11111111-1111-4111-8111-111111111111",
  binding = "22222222-2222-4222-8222-222222222222";
test("portable folder references omit paths, drafts and execution grants", () => {
  const result = portable(
    {
      folders: {
        [id]: {
          id,
          name: "source",
          project: "p",
          path: "/private/source",
          approved: true,
        },
      },
      bindings: {
        [binding]: {
          id: binding,
          project: "p",
          folderId: id,
          relative: "기획.md",
        },
      },
      drafts: { [binding]: "private draft" },
    },
    "p",
  );
  assert.equal(JSON.stringify(result).includes("/private"), false);
  assert.equal(result.drafts, undefined);
  const opened = checkedPortable(result, "p");
  assert.equal(opened.folders[id].disconnected, true);
  assert.equal(opened.folders[id].path, undefined);
  assert.equal(opened.bindings[binding].relative, "기획.md");
  assert.throws(() =>
    checkedPortable(
      {
        ...result,
        bindings: {
          [binding]: { ...result.bindings[binding], relative: "../secret" },
        },
      },
      "p",
    ),
  );
});
test("canceling native creation and open dialogs does not call the storage owner", async () => {
  let calls = 0;
  const projects = new LocalProjects({
    directory: "/unused",
    request: () => {
      calls++;
      throw Error("unexpected mutation");
    },
    window: () => null,
    dialog: {
      showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
      showSaveDialog: async () => ({ canceled: true }),
    },
  });
  for (const action of [
    "newProjectFile",
    "chooseProjectFile",
    "chooseProjectFolder",
  ])
    assert.equal(await projects.run(action), null);
  assert.equal(calls, 0);
});
