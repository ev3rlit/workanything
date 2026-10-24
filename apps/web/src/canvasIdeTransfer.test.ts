import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { strFromU8, unzipSync } from "fflate";
import {
  assertIdeObjectSet,
  createIdeFile,
  createIdeProject,
  createIdeView,
  readIdeFile,
  readIdeProject,
  readIdeView,
} from "./canvasIde";
import {
  dependencyClosure,
  remapObjects,
  portableBundle,
} from "./importExport";
import {
  insertObject,
  type CanvasObject,
  type DocumentSession,
} from "./document";

function fixture() {
  const project = createIdeProject(),
    html = createIdeFile(
      project.id,
      "index.html",
      '<script type="module" src="./main.js"></script>',
    ),
    source = createIdeFile(
      project.id,
      "main.js",
      'const original = { projectId: "literal", fileId: "literal" };',
    ),
    lock = createIdeFile(project.id, "dependencies.lock.json", '{"version":1}'),
    removed = createIdeFile(project.id, "old.txt", "復元原文"),
    code = createIdeView(project.id, source.id, "code"),
    run = createIdeView(project.id, "main", "runtime");
  (removed.data.ideFile as any).deleted = true;
  const manifest = readIdeProject(project)!;
  manifest.profiles.static.lockFileId = lock.id;
  manifest.entries.main = { id: "main", fileId: html.id, profileId: "static" };
  return {
    project,
    html,
    source,
    lock,
    removed,
    code,
    run,
    objects: [project, html, source, lock, removed, code, run],
  };
}
describe("IDE project portability", () => {
  it("keeps document links stable through rename and tombstones and closes immutable result dependencies", () => {
    const data = fixture(),
      note = createIdeFile(
        data.project.id,
        "docs/change.md",
        "# 변경 이유\r\n원문은 ID 재배치로 고치지 않는다.",
      ),
      result = {
        ...data.code,
        id: crypto.randomUUID(),
        kind: "image",
        data: {
          ideResult: {
            namespace: "workanything.ide-result.v1",
            projectId: data.project.id,
            entryId: "main",
            snapshotId: "a".repeat(64),
          },
        },
      };
    note.data.review = {
      namespace: "workanything.review.v1",
      relatedIds: {
        [data.source.id]: true,
        [data.run.id]: true,
        [result.id]: true,
        missing: true,
      },
    };
    (data.source.data.ideFile as any).path = "renamed/source.js";
    (data.source.data.ideFile as any).deleted = true;
    const all = [...data.objects, note, result],
      closure = dependencyClosure(all, [note]);
    expect(closure.objects.some((value) => value.id === result.id)).toBe(true);
    const mapping = new Map<string, string>(),
      remapped = remapObjects(closure.objects, 40, mapping),
      restored = remapped.find(
        (value) => readIdeFile(value)?.path === "docs/change.md",
      )!;
    expect(restored.text).toBe(note.text);
    expect((restored.data.review as any).relatedIds).toEqual({
      [mapping.get(data.source.id)!]: true,
      [mapping.get(data.run.id)!]: true,
      [mapping.get(result.id)!]: true,
      missing: true,
    });
    expect(
      remapped.find((value) => value.id === mapping.get(result.id))?.data
        .ideResult,
    ).toEqual(result.data.ideResult);
    expect(
      readIdeFile(
        remapped.find((value) => value.id === mapping.get(data.source.id)),
      )?.deleted,
    ).toBe(true);
  });
  it("closes project, file and view selections over the same canonical files, locks and views", () => {
    const data = fixture();
    for (const selected of [data.project, data.source, data.code, data.run]) {
      const closure = dependencyClosure(data.objects, [selected]);
      expect(new Set(closure.objects.map((object) => object.id))).toEqual(
        new Set(data.objects.map((object) => object.id)),
      );
      expect(
        closure.objects.find((object) => object.id === data.removed.id)?.text,
      ).toBe("復元原文");
    }
  });
  it("remaps only namespaced logical references and preserves entry/profile keys, source bytes and historical results", () => {
    const data = fixture(),
      result: CanvasObject = {
        ...data.code,
        id: crypto.randomUUID(),
        kind: "image",
        title: "고정 결과",
        data: {
          url: "personal-asset:00000000-0000-0000-0000-000000000000",
          ideResult: {
            projectId: data.project.id,
            entryId: "main",
            snapshotId: "old-snapshot",
          },
        },
      };
    const original = JSON.stringify(data.objects),
      values = remapObjects([...data.objects, result]),
      project = values.find((object) => object.kind === "ide-project")!,
      source = values.find(
        (object) => readIdeFile(object)?.path === "main.js",
      )!,
      lock = values.find(
        (object) => readIdeFile(object)?.path === "dependencies.lock.json",
      )!,
      html = values.find(
        (object) => readIdeFile(object)?.path === "index.html",
      )!;
    expect(project.id).not.toBe(data.project.id);
    expect(readIdeProject(project)!.entries.main).toEqual({
      id: "main",
      fileId: html.id,
      profileId: "static",
    });
    expect(readIdeProject(project)!.profiles.static.lockFileId).toBe(lock.id);
    expect(readIdeFile(source)!.projectId).toBe(project.id);
    expect(
      readIdeView(
        values.find(
          (object) =>
            object.title === data.code.title &&
            readIdeView(object)?.view === "code",
        ),
      )!.targetId,
    ).toBe(source.id);
    expect(
      readIdeView(
        values.find((object) => readIdeView(object)?.view === "runtime"),
      )!.targetId,
    ).toBe("main");
    expect(
      values.find(
        (object) =>
          object.id !== data.source.id &&
          readIdeFile(object)?.path === "main.js",
      )!.text,
    ).toBe(data.source.text);
    expect(
      values.find((object) => object.kind === "image")!.data.ideResult,
    ).toEqual(result.data.ideResult);
    expect(JSON.stringify(data.objects)).toBe(original);
    expect(() => assertIdeObjectSet(values)).not.toThrow();
  });
  it("rejects private runtime fields, cross-project substitutions and duplicate active paths before importing", () => {
    const data = fixture(),
      secret = structuredClone(data.project);
    secret.data.hostToken = "never-export";
    expect(() => assertIdeObjectSet([secret])).toThrow("지원하지");
    const other = createIdeProject(),
      invalid = structuredClone(data.code);
    (invalid.data.ideView as any).projectId = other.id;
    expect(() =>
      assertIdeObjectSet([
        ...data.objects.filter((object) => object.id !== data.code.id),
        other,
        invalid,
      ]),
    ).toThrow("다른 프로젝트");
    expect(() =>
      assertIdeObjectSet([
        ...data.objects,
        createIdeFile(data.project.id, "main.js", "collision"),
      ]),
    ).toThrow("중복");
    expect(() => assertIdeObjectSet([data.code])).not.toThrow();
  });
  it("exports selected IDE sources with matching frozen history while later edits stay outside the archive", async () => {
    const data = fixture(),
      doc = new Y.Doc();
    doc.transact(() =>
      data.objects.forEach((object) => insertObject(doc, object)),
    );
    const context = {
      session: {
        doc,
        objects: doc.getMap("objects"),
        snapshot: () => ({ objects: data.objects, revision: "before" }),
        canvasId: "canvas",
        auth: { token: "" },
      } as unknown as DocumentSession,
      projectId: "owner-project",
      title: "IDE bundle",
    };
    const pending = portableBundle([data.code], context);
    (
      doc
        .getMap<Y.Map<unknown>>("objects")
        .get(data.source.id)!
        .get("text") as Y.Text
    ).insert(0, "after-export");
    const files = unzipSync(await pending),
      exported = JSON.parse(strFromU8(files["document.json"])),
      state = new Y.Doc();
    Y.applyUpdate(state, files["state.ydoc"]);
    expect(exported.objects).toHaveLength(data.objects.length);
    expect(exported.revision).toBe("before");
    expect(
      exported.objects.find(
        (object: CanvasObject) => object.id === data.source.id,
      ).text,
    ).toBe(data.source.text);
    expect(
      (
        state
          .getMap<Y.Map<unknown>>("objects")
          .get(data.source.id)!
          .get("text") as Y.Text
      ).toString(),
    ).toBe(data.source.text);
    expect(strFromU8(files["document.json"])).not.toContain("after-export");
    doc.destroy();
    state.destroy();
  });
});
