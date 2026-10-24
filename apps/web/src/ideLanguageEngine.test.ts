import { afterEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import * as Y from "yjs";
import { ideLanguageLibraries } from "../ideLanguageAssets";
import { IdeLanguageEngine } from "./ideLanguageEngine";
import type {
  LanguageFile,
  LanguageRenamePlan,
  LanguageSnapshot,
} from "./ideLanguageProtocol";
import {
  languageResultForTransport,
  languageResultWithSources,
} from "./ideLanguageProtocol";
import { applyIdeLanguageRename } from "./ideLanguageModel";
import { createIdeFile, createIdeProject } from "./canvasIde";
import {
  insertObject,
  LOCAL_ORIGIN,
  objectFromMap,
  type DocumentSession,
} from "./document";

const libraries = ideLanguageLibraries();
const engines: IdeLanguageEngine[] = [];
afterEach(() => engines.splice(0).forEach((engine) => engine.dispose()));
function context(files: LanguageFile[]): LanguageSnapshot {
  const projectId = "project";
  return {
    projectId,
    files,
    revision: createHash("sha256")
      .update(JSON.stringify({ projectId, files }))
      .digest("hex"),
  };
}
function engine() {
  const value = new IdeLanguageEngine(libraries);
  engines.push(value);
  return value;
}
const files: LanguageFile[] = [
  {
    id: "helper",
    path: "src/도구.ts",
    text: "// 😀 한글 위치\r\nexport function 합계(value: number) { return value + 1; }\r\n",
  },
  {
    id: "main",
    path: "src/main.ts",
    text: "import { 합계 } from './도구.js';\r\nconst result = 합계(2);\r\nconst bad: string = 123;\r\nconst label = 'hello'; label.toU\r\n",
  },
];
describe("TypeScript language service over managed input snapshots", () => {
  it("bounds reference replies and sends canonical source only once per request", () => {
    const file = {
        id: "many",
        path: "many.ts",
        text: `export const value=1;\nexport const all=[${"value,".repeat(600)}];`,
      },
      snapshot = context([file]);
    const result = engine().query(snapshot, {
      action: "references",
      fileId: file.id,
      position: file.text.indexOf("value"),
    });
    if (result.kind !== "references") throw Error("wrong result");
    expect(result.locations).toHaveLength(500);
    expect(result.truncated).toBe(true);
    const wire = languageResultForTransport(result);
    expect(JSON.stringify(wire).length).toBeLessThan(150000);
    if (wire.kind !== "references") throw Error("wrong result");
    expect(wire.locations.every((location) => location.source === "")).toBe(
      true,
    );
    expect(languageResultWithSources(wire, snapshot)).toEqual(result);
  });
  it("checks JavaScript JSDoc and resolves actual relative JavaScript modules", () => {
    const source = [
      {
        id: "lib",
        path: "src/math.js",
        text: "/** @param {number} value */\nexport function double(value) { return value * 2; }\n",
      },
      {
        id: "app",
        path: "src/app.js",
        text: "import {double} from './math.js';\nconst bad = double('wrong');\n",
      },
    ];
    const service = engine(),
      snapshot = context(source),
      diagnostics = service.query(snapshot, {
        action: "diagnostics",
        fileId: "app",
        position: 0,
      });
    if (diagnostics.kind !== "diagnostics") throw Error("wrong result");
    expect(
      diagnostics.diagnostics.some(
        (item) => item.code === 2345 && item.line === 2,
      ),
    ).toBe(true);
    const definition = service.query(snapshot, {
      action: "definition",
      fileId: "app",
      position: source[1].text.indexOf("double('wrong')"),
    });
    if (definition.kind !== "definition") throw Error("wrong result");
    expect(definition.locations[0]).toMatchObject({
      fileId: "lib",
      path: "src/math.js",
      line: 2,
    });
  });
  it("uses real multi-file definitions, references and UTF-16 diagnostic positions", () => {
    const service = engine(),
      snapshot = context(files),
      position = files[1].text.indexOf("합계(2)");
    const definition = service.query(snapshot, {
      action: "definition",
      fileId: "main",
      position,
    });
    expect(definition.kind).toBe("definition");
    if (definition.kind !== "definition") throw Error("wrong result");
    expect(definition.locations).toHaveLength(1);
    expect(definition.locations[0]).toMatchObject({
      fileId: "helper",
      path: "src/도구.ts",
      line: 2,
      column: 17,
      start: files[0].text.indexOf("합계"),
    });
    const references = service.query(snapshot, {
      action: "references",
      fileId: "main",
      position,
    });
    if (references.kind !== "references") throw Error("wrong result");
    expect(
      new Set(references.locations.map((location) => location.fileId)),
    ).toEqual(new Set(["helper", "main"]));
    const diagnostics = service.query(snapshot, {
      action: "diagnostics",
      fileId: "main",
      position,
    });
    if (diagnostics.kind !== "diagnostics") throw Error("wrong result");
    expect(
      diagnostics.diagnostics.some(
        (diagnostic) =>
          diagnostic.code === 2322 &&
          diagnostic.line === 3 &&
          diagnostic.source === files[1].text,
      ),
    ).toBe(true);
    expect(
      diagnostics.diagnostics.some((diagnostic) => diagnostic.code === 2307),
    ).toBe(false);
  });
  it("offers semantic property completion and creates a cross-file identifier rename plan", () => {
    const service = engine(),
      snapshot = context(files);
    const completion = service.query(snapshot, {
      action: "completions",
      fileId: "main",
      position: files[1].text.indexOf("label.toU") + 9,
    });
    if (completion.kind !== "completions") throw Error("wrong result");
    expect(completion.entries.map((entry) => entry.name)).toContain(
      "toUpperCase",
    );
    const localAlias = service.query(snapshot, {
      action: "rename",
      fileId: "main",
      position: files[1].text.indexOf("합계(2)"),
      newName: "별칭",
    });
    if (localAlias.kind !== "rename") throw Error("wrong result");
    expect(new Set(localAlias.edits.map((edit) => edit.fileId))).toEqual(
      new Set(["main"]),
    );
    const rename = service.query(snapshot, {
      action: "rename",
      fileId: "helper",
      position: files[0].text.indexOf("합계"),
      newName: "계산",
    });
    if (rename.kind !== "rename") throw Error("wrong result");
    expect(new Set(rename.edits.map((edit) => edit.fileId))).toEqual(
      new Set(["helper", "main"]),
    );
    expect(rename.sources).toEqual(files);
    expect(() =>
      service.query(snapshot, {
        action: "rename",
        fileId: "main",
        position: files[1].text.indexOf("합계(2)"),
        newName: "class",
      }),
    ).toThrow("식별자");
  });
  it("rejects source limit, root escape and project reuse", () => {
    const service = engine();
    service.query(context(files), {
      action: "diagnostics",
      fileId: "main",
      position: 0,
    });
    expect(() =>
      service.query(
        { ...context(files), projectId: "other" },
        { action: "diagnostics", fileId: "main", position: 0 },
      ),
    ).toThrow("다른 프로젝트");
    expect(() =>
      engine().query(
        context([{ id: "bad", path: "../escape.ts", text: "const a=1;" }]),
        { action: "diagnostics", fileId: "bad", position: 0 },
      ),
    ).toThrow("경로");
    expect(() =>
      engine().query(
        context([{ id: "bad", path: "a.ts", text: "a".repeat(1_000_001) }]),
        { action: "diagnostics", fileId: "bad", position: 0 },
      ),
    ).toThrow("1,000,000");
  });
  it("applies a reviewed rename atomically with one undo and rejects a stale plan", () => {
    const project = createIdeProject(),
      a = createIdeFile(project.id, "src/a.ts", "export const value=1;\n"),
      b = createIdeFile(
        project.id,
        "src/b.ts",
        "import {value} from './a'; console.log(value);\n",
      );
    const doc = new Y.Doc(),
      objects = doc.getMap<Y.Map<unknown>>("objects");
    [project, a, b].forEach((object) => insertObject(doc, object));
    const undoManager = new Y.UndoManager(objects, {
      trackedOrigins: new Set([LOCAL_ORIGIN]),
    });
    const session = {
      doc,
      objects,
      undoManager,
      editable: true,
      snapshot: () => ({ objects: [...objects.values()].map(objectFromMap) }),
      transact: (action: () => void) => doc.transact(action, LOCAL_ORIGIN),
    } as unknown as DocumentSession;
    const snapshot = context([
      { id: a.id, path: "src/a.ts", text: a.text },
      { id: b.id, path: "src/b.ts", text: b.text },
    ]);
    snapshot.projectId = project.id;
    const plan = engine().query(snapshot, {
      action: "rename",
      fileId: a.id,
      position: a.text.indexOf("value"),
      newName: "renamed",
    }) as LanguageRenamePlan;
    applyIdeLanguageRename(session, plan);
    expect((objects.get(a.id)!.get("text") as Y.Text).toString()).toContain(
      "renamed",
    );
    expect((objects.get(b.id)!.get("text") as Y.Text).toString()).toContain(
      "renamed",
    );
    undoManager.undo();
    expect((objects.get(a.id)!.get("text") as Y.Text).toString()).toBe(a.text);
    expect((objects.get(b.id)!.get("text") as Y.Text).toString()).toBe(b.text);
    doc.transact(
      () =>
        (objects.get(b.id)!.get("text") as Y.Text).insert(
          b.text.length,
          "// peer",
        ),
      "peer",
    );
    expect(() => applyIdeLanguageRename(session, plan)).toThrow("소스");
    expect((objects.get(a.id)!.get("text") as Y.Text).toString()).toBe(a.text);
    undoManager.destroy();
    doc.destroy();
  });
});
