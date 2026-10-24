import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  insertObject,
  LOCAL_ORIGIN,
  objectFromMap,
  sharedJson,
  type CanvasObject,
  type DocumentSession,
} from "./document";
import {
  addIdeFiles,
  assertIdeObjectSet,
  createIdeFile,
  createIdeProject,
  createIdeSnapshot,
  createIdeView,
  ideFiles,
  parseIdeCsv,
  parseIdeJsonTable,
  patchIdeCsv,
  patchIdeJsonTable,
  readIdeFile,
  readIdeProject,
  readIdeView,
  renameIdeFile,
  replaceIdeText,
  searchIdeFiles,
  setIdeFileDeleted,
  validIdePath,
} from "./canvasIde";

function sessionFixture(initial: CanvasObject[]) {
  const doc = new Y.Doc(),
    objects = doc.getMap<Y.Map<unknown>>("objects");
  doc.transact(() => initial.forEach((item) => insertObject(doc, item)));
  const undoManager = new Y.UndoManager(objects, {
    trackedOrigins: new Set([LOCAL_ORIGIN]),
  });
  const fixture = {
    doc,
    objects,
    undoManager,
    editable: true,
    snapshot: () => ({ objects: [...objects.values()].map(objectFromMap) }),
    transact: (action: () => void) => doc.transact(action, LOCAL_ORIGIN),
    update: (id: string, patch: Partial<CanvasObject>) => {
      doc.transact(() => {
        const item = objects.get(id)!;
        for (const [key, value] of Object.entries(patch))
          item.set(
            key,
            key === "data"
              ? sharedJson({
                  ...(item.get("data") as Y.Map<unknown>).toJSON(),
                  ...(value as object),
                })
              : sharedJson(value),
          );
      }, LOCAL_ORIGIN);
    },
  };
  return fixture as unknown as DocumentSession & { editable: boolean };
}

describe("managed canvas IDE files", () => {
  it("keeps one canonical Y.Text across file views, rename, delete and undo", () => {
    const project = createIdeProject(),
      file = createIdeFile(project.id, "data/items.csv", "name,value\nA,1\n");
    const a = createIdeView(project.id, file.id, "code"),
      b = createIdeView(project.id, file.id, "table");
    const session = sessionFixture([project, file, a, b]);
    replaceIdeText(session, file.id, file.text, "name,value\nA,2\n");
    expect(
      (
        session.objects.get(readIdeView(a)!.targetId)!.get("text") as Y.Text
      ).toString(),
    ).toBe("name,value\nA,2\n");
    expect(readIdeView(a)!.targetId).toBe(readIdeView(b)!.targetId);
    const canonical = session.objects.get(file.id)!.get("text");
    renameIdeFile(session, file.id, "config/items.csv", "data/items.csv");
    expect(session.objects.get(file.id)!.get("text")).toBe(canonical);
    expect(
      readIdeFile(
        session.snapshot().objects.find((item) => item.id === file.id),
      )!.path,
    ).toBe("config/items.csv");
    setIdeFileDeleted(session, file.id, true);
    expect(ideFiles(session.snapshot().objects, project.id)).toHaveLength(0);
    expect(
      ideFiles(session.snapshot().objects, project.id, true)[0].text,
    ).toContain("A,2");
    session.undoManager.undo();
    expect(ideFiles(session.snapshot().objects, project.id)).toHaveLength(1);
    expect(readIdeView(b)!.targetId).toBe(file.id);
    session.undoManager.destroy();
    session.doc.destroy();
  });

  it("rejects unsafe paths, collisions, stale external text and denied writes", () => {
    for (const path of [
      "",
      "/tmp/a",
      "../a",
      "src/../a",
      "src//a",
      "./a",
      "a\\b",
      "C:/a",
      "a%2fb",
      "a?b",
      "a\nB",
    ])
      expect(validIdePath(path)).toBe(false);
    expect(validIdePath("src/한글 파일.js")).toBe(true);
    expect(validIdePath(`${"한".repeat(342)}.js`)).toBe(false);
    const project = createIdeProject(),
      file = createIdeFile(project.id, "a.js", "const 값 = '😀';");
    const session = sessionFixture([project, file]);
    expect(() =>
      addIdeFiles(session, project.id, [createIdeFile(project.id, "a.js")]),
    ).toThrow("같은 경로");
    replaceIdeText(session, file.id, file.text, "const 값 = '😁';");
    expect(() => replaceIdeText(session, file.id, file.text, "stale")).toThrow(
      "원문을 변경",
    );
    expect(
      session.snapshot().objects.find((item) => item.id === file.id)!.text,
    ).toBe("const 값 = '😁';");
    session.editable = false;
    expect(() =>
      replaceIdeText(session, file.id, "const 값 = '😁';", "denied"),
    ).toThrow("권한");
    session.undoManager.destroy();
    session.doc.destroy();
  });

  it("patches only the selected CSV lexeme, keeping BOM, quoting, delimiter, blank lines and CRLF", () => {
    const source = '\ufeffname;speed\r\n"enemy;one";1.5\r\n\r\nsecond;3\r\n';
    const table = parseIdeCsv(source);
    expect(table.headers).toEqual(["name", "speed"]);
    expect(table.rows).toEqual([
      ["enemy;one", "1.5"],
      ["second", "3"],
    ]);
    expect(patchIdeCsv(table, 1, 1, "4")).toBe(
      source.replace("second;3", "second;4"),
    );
    expect(patchIdeCsv(table, 0, 0, 'enemy "two"')).toBe(
      source.replace('"enemy;one"', '"enemy ""two"""'),
    );
    const multiline = 'name,value\n"line\nname","a,b"\n';
    expect(patchIdeCsv(parseIdeCsv(multiline), 0, 1, "plain")).toBe(
      'name,value\n"line\nname","plain"\n',
    );
  });

  it("keeps an invalid CSV and JSON intact, and refuses stale table writes", () => {
    const malformed = 'name,value\n"broken,2';
    expect(() => parseIdeCsv(malformed)).toThrow();
    expect(malformed).toBe('name,value\n"broken,2');
    expect(() => parseIdeCsv("name,value\nonly\n")).toThrow("열 개수");
    expect(() => parseIdeJsonTable('[{"a":1},')).toThrow();
    expect(() => parseIdeJsonTable('[{"a":{"nested":1}}]')).toThrow(
      "객체 배열",
    );
    const project = createIdeProject(),
      file = createIdeFile(project.id, "data.csv", "name,value\nA,1\n"),
      session = sessionFixture([project, file]);
    const table = parseIdeCsv(file.text);
    replaceIdeText(session, file.id, file.text, "name,value\nB,2\nA,1\n");
    expect(() =>
      replaceIdeText(
        session,
        file.id,
        table.source,
        patchIdeCsv(table, 0, 1, "9"),
      ),
    ).toThrow("원문을 변경");
    expect(
      session.snapshot().objects.find((item) => item.id === file.id)!.text,
    ).toBe("name,value\nB,2\nA,1\n");
    session.undoManager.destroy();
    session.doc.destroy();
  });

  it("edits supported JSON value types and records exact source locations", () => {
    const source = '[\r\n  {"name":"상품", "price":12, "active":true}\r\n]\r\n',
      table = parseIdeJsonTable(source);
    const result = patchIdeJsonTable(table, 0, 1, "14.5");
    expect(JSON.parse(result)[0]).toEqual({
      name: "상품",
      price: 14.5,
      active: true,
    });
    expect(result.endsWith("\r\n")).toBe(true);
    expect(() => patchIdeJsonTable(table, 0, 1, '"문자"')).toThrow("형식");
    const project = createIdeProject(),
      file = createIdeFile(
        project.id,
        "src/main.js",
        "// 예제\r\nconst 상품 = 12;\r\n",
      );
    expect(
      searchIdeFiles([project, file], project.id, "상품")[0],
    ).toMatchObject({ fileId: file.id, line: 2, column: 7, source: file.text });
  });

  it("freezes coherent multi-file inputs and rejects edits during asynchronous hashing", async () => {
    const project = createIdeProject(),
      html = createIdeFile(
        project.id,
        "index.html",
        '<script type="module" src="./src/main.js"></script>',
      ),
      js = createIdeFile(project.id, "src/main.js", "console.log('first');");
    const spec = readIdeProject(project)!;
    spec.entries.main = { id: "main", fileId: html.id, profileId: "static" };
    const session = sessionFixture([project, html, js]);
    const before = await createIdeSnapshot(session, project.id, "main");
    expect(before.files).toHaveLength(2);
    expect(before.id).toHaveLength(64);
    expect(before.entryPath).toBe("index.html");
    const pending = createIdeSnapshot(session, project.id, "main");
    replaceIdeText(session, js.id, js.text, "console.log('changed');");
    await expect(pending).rejects.toThrow("snapshot 준비 중");
    const after = await createIdeSnapshot(session, project.id, "main");
    expect(after.id).not.toBe(before.id);
    expect(before.files.find((file) => file.id === js.id)!.text).toBe(js.text);
    session.undoManager.destroy();
    session.doc.destroy();
  });
  it("keeps oversized recovery metadata visible while refusing new writes and snapshots until repaired", async () => {
    const project = createIdeProject(),
      html = createIdeFile(project.id, "index.html", "<p>entry</p>"),
      file = createIdeFile(project.id, "recovery.txt", "valid");
    readIdeProject(project)!.entries.main = {
      id: "main",
      fileId: html.id,
      profileId: "static",
    };
    file.text = "a".repeat(1_000_001);
    expect(readIdeFile(file)?.path).toBe("recovery.txt");
    expect(ideFiles([project, html, file], project.id)).toHaveLength(2);
    expect(() => assertIdeObjectSet([project, html, file])).toThrow(
      "1,000,000",
    );
    expect(() =>
      assertIdeObjectSet([project, html, file], { allowOversizedText: true }),
    ).not.toThrow();
    const session = sessionFixture([project, html, file]);
    await expect(
      createIdeSnapshot(session, project.id, "main"),
    ).rejects.toThrow("1,000,000");
    expect(() =>
      addIdeFiles(session, project.id, [
        {
          ...file,
          id: crypto.randomUUID(),
          title: "second.txt",
          data: { ideFile: { ...readIdeFile(file)!, path: "second.txt" } },
        },
      ]),
    ).toThrow("1,000,000");
    replaceIdeText(session, file.id, file.text, "복구한 유효 원문");
    expect(
      session.snapshot().objects.find((object) => object.id === file.id)!.text,
    ).toBe("복구한 유효 원문");
    await expect(
      createIdeSnapshot(session, project.id, "main"),
    ).resolves.toHaveProperty("id");
    session.undoManager.destroy();
    session.doc.destroy();
  });
});
