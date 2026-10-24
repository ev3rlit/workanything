import { describe, it, expect } from "vitest";
import * as Y from "yjs";
import { unzipSync } from "fflate";
import {
  remapObjects,
  validateImport,
  selectedObjects,
  portableBundle,
  importFigma,
  dependencyClosure,
  normalizeImportedReviews,
} from "../src/importExport";
import {
  resolveDesignTree,
  resolveCanvasObjects,
  isLibraryDefinition,
} from "../src/design";
import {
  insertObject,
  type CanvasObject,
  type DocumentSession,
} from "../src/document";
const object = (
  id: string,
  extra: Partial<CanvasObject> = {},
): CanvasObject => ({
  id,
  kind: "sticky",
  title: id,
  x: 0,
  y: 0,
  width: 100,
  height: 100,
  z: 0,
  color: "white",
  text: "",
  data: {},
  contentVersion: 1,
  ...extra,
});
describe("문서 입출력 계약", () => {
  it("선택 Shader 의존성은 재연결하고 Script의 같은 이름 입력값은 보존한다", () => {
    const variable = object("variable", {
      kind: "variable",
      data: { variable: { type: "number", value: 2 } },
    });
    const shader = object("shader", {
      kind: "shader",
      text: "void mainImage() {}",
      data: {
        shader: {
          namespace: "workanything.shader.v1",
          uniforms: { speed: { variableId: "variable" } },
        },
      },
    });
    const target = object("target", {
      kind: "frame",
      data: {
        design: {
          fills: { paint: { id: "paint", kind: "shader", shaderId: "shader" } },
          shaderEffects: { fx: { id: "fx", shaderId: "shader" } },
        },
      },
    });
    const scriptData = {
      namespace: "workanything.script.v1",
      inputs: { sourceId: { type: "string", default: "shader" } },
      values: { sourceId: "shader", alias: "variable" },
    };
    const script = object("script", {
      kind: "script",
      data: {
        script: scriptData,
        scriptArchive: {
          namespace: "workanything.script-archive.v1",
          script: scriptData,
        },
      },
    });
    const closure = dependencyClosure(
      [target, shader, variable, script, object("unrelated")],
      [target, script],
    );
    expect(closure.objects.map((o) => o.id).sort()).toEqual([
      "script",
      "shader",
      "target",
      "variable",
    ]);
    const copied = remapObjects(
      closure.objects,
      0,
      new Map(closure.objects.map((o) => [o.id, `copy-${o.id}`])),
    );
    expect(
      copied.find((o) => o.id === "copy-target")?.data.design,
    ).toMatchObject({
      fills: { paint: { shaderId: "copy-shader" } },
      shaderEffects: { fx: { shaderId: "copy-shader" } },
    });
    expect(
      copied.find((o) => o.id === "copy-shader")?.data.shader,
    ).toMatchObject({ uniforms: { speed: { variableId: "copy-variable" } } });
    expect(copied.find((o) => o.id === "copy-script")?.data).toEqual(
      script.data,
    );
  });
  it("서버가 거부할 로컬 부모 순환도 원본을 바꾸지 않고 복구 가능한 표시로 제한한다", () => {
    const values = [
      object("a", { kind: "section", parentId: "b" }),
      object("b", { kind: "section", parentId: "a" }),
    ];
    const original = JSON.stringify(values);
    const tree = resolveDesignTree(values, "a");
    expect(tree.children[0].children[0].children).toEqual([]);
    expect(tree.children[0].children[0].issues.join(" ")).toContain("순환");
    expect(JSON.stringify(values)).toBe(original);
  });
  it("확장과 namespace 없는 library 필드는 제품 정의로 숨기거나 재해석하지 않는다", () => {
    const plugin = object("opaque", {
      kind: "plugin:team.data",
      data: {
        libraryMember: {
          namespace: "workanything.library-member.v1",
          libraryId: "absent",
          sourceId: "custom",
        },
        libraryFontScope: {
          namespace: "workanything.library-font.v1",
          scopeId: "custom",
        },
        nested: { value: 7 },
      },
    });
    const legacy = object("legacy", {
      data: { libraryMember: { libraryId: "legacy", sourceId: "legacy" } },
    });
    expect(isLibraryDefinition(plugin)).toBe(false);
    expect(isLibraryDefinition(legacy)).toBe(false);
    expect(resolveCanvasObjects([plugin, legacy])).toHaveLength(2);
    expect(
      dependencyClosure([plugin, legacy], [plugin, legacy]).objects,
    ).toHaveLength(2);
    const copied = remapObjects([plugin])[0];
    expect(copied.data).toEqual(plugin.data);
    expect(copied.x).toBe(40);
    expect(remapObjects([legacy])[0].data).toEqual(legacy.data);
  });
  it("복사할 결정의 현재 연결은 새 ID를 사용하고 과거 의견과 확장 payload는 그대로 보존한다", () => {
    const review = {
      namespace: "workanything.review.v1",
      relatedIds: { target: true, outside: true },
      comments: {
        c: { anchor: { patch: { targetId: "target", after: "target" } } },
      },
      votes: { person: "yes" },
    };
    const decision = object("decision", { kind: "decision", data: { review } });
    const mapping = new Map([
      ["decision", "copy-decision"],
      ["target", "copy-target"],
    ]);
    const normalized = normalizeImportedReviews([decision, object("target")]);
    const copied = remapObjects(normalized, 0, mapping);
    expect(copied[0].data.review).toMatchObject({
      relatedIds: { "copy-target": true, outside: true },
      imported: [{ comments: review.comments }],
    });
    const plugin = object("plugin", {
      kind: "plugin:team.example",
      data: { review: { ...review, namespace: "legacy-plugin.review" } },
    });
    expect(normalizeImportedReviews([plugin])[0].data).toEqual(plugin.data);
    expect(decision.data.review).toEqual(review);
  });
  it("외부 작성자 기록을 원형으로 보존하되 검증된 새 댓글·투표로 위장하지 않는다", () => {
    const original = object("imported", {
      data: {
        review: {
          namespace: "workanything.review.v1",
          comments: { a: { authorId: "someone", text: "과거 기록" } },
          votes: { someone: "yes" },
        },
      },
    });
    const result = normalizeImportedReviews([original])[0];
    expect(result.data.review).toMatchObject({
      comments: {},
      votes: {},
      imported: [
        {
          verified: false,
          comments: { a: { authorId: "someone", text: "과거 기록" } },
          votes: { someone: "yes" },
        },
      ],
    });
    expect(original.data.review).toEqual({
      namespace: "workanything.review.v1",
      comments: { a: { authorId: "someone", text: "과거 기록" } },
      votes: { someone: "yes" },
    });
  });
  it("선택 인스턴스의 원본·변수·별칭만 보존하고 ID 변경 뒤 override를 연결한다", () => {
    const master = object("master", { kind: "component" });
    const child = object("child", {
      kind: "text",
      parentId: "master",
      text: "원본",
      data: { design: { bindings: { color: "alias" } } },
    });
    const variable = object("color", {
      kind: "variable",
      data: { variable: { name: "base", type: "color", value: "#123456" } },
    });
    const alias = object("alias", {
      kind: "variable",
      data: {
        variable: { name: "alias", type: "color", value: { alias: "color" } },
      },
    });
    const instance = object("instance", {
      kind: "instance",
      data: {
        instance: {
          sourceId: "master",
          overrideFields: { "child|text": "개별 문구" },
        },
      },
    });
    const result = dependencyClosure(
      [
        master,
        child,
        variable,
        alias,
        instance,
        object("private", { text: "숨김 자료" }),
      ],
      [instance],
    );
    expect(result.objects.map((o) => o.id).sort()).toEqual(
      ["master", "child", "color", "alias", "instance"].sort(),
    );
    const clone = remapObjects(result.objects);
    const target = clone.find((o) => o.kind === "instance")!;
    expect(resolveDesignTree(clone, target.id).children[0].text).toBe(
      "개별 문구",
    );
    expect(resolveDesignTree(clone, target.id).children[0].color).toBe(
      "#123456",
    );
  });
  it("새 ID로 복사하되 본문과 unknown 확장 데이터를 임의 변경하지 않는다", () => {
    const values = remapObjects([
      object("a", { text: "a" }),
      object("b", {
        parentId: "a",
        kind: "plugin:unknown",
        data: { sourceId: "a", value: "b" },
      }),
    ]);
    expect(values[0].id).not.toBe("a");
    expect(values[0].text).toBe("a");
    expect(values[1].parentId).toBe(values[0].id);
    expect(values[1].data).toEqual({ sourceId: "a", value: "b" });
  });
  it("중복 ID와 부모 순환을 거부하고 선택 하위 요소만 포함한다", () => {
    expect(() => validateImport([object("a"), object("a")])).toThrow();
    expect(() =>
      validateImport([
        object("a", { parentId: "b" }),
        object("b", { parentId: "a" }),
      ]),
    ).toThrow();
    expect(
      selectedObjects(
        [object("a"), object("b", { parentId: "a" }), object("private")],
        ["a"],
      ).map((o) => o.id),
    ).toEqual(["a", "b"]);
  });
  it("선택 Bundle의 CRDT binary에도 선택하지 않은 비공개 본문이 들어가지 않는다", async () => {
    const doc = new Y.Doc();
    doc.transact(() => {
      insertObject(doc, object("shared"));
      insertObject(doc, object("private", { text: "do-not-export" }));
    });
    const session = {
      doc,
      objects: doc.getMap("objects"),
      canvasId: "test",
      snapshot: () => ({ revision: "r1" }),
    } as unknown as DocumentSession;
    const files = unzipSync(
      await portableBundle([object("shared")], {
        session,
        projectId: "p",
        title: "선택",
      }),
    );
    const restored = new Y.Doc();
    Y.applyUpdate(restored, files["state.ydoc"]);
    expect(restored.getMap("objects").has("private")).toBe(false);
    expect(new TextDecoder().decode(files["document.json"])).not.toContain(
      "do-not-export",
    );
  });
  it("Figma REST JSON을 편집 가능한 프레임·텍스트로 변환하고 컴포넌트 손실을 보고한다", () => {
    const result = importFigma({
      document: {
        type: "DOCUMENT",
        children: [
          {
            id: "1",
            type: "COMPONENT",
            name: "Button",
            absoluteBoundingBox: { x: 1, y: 2, width: 100, height: 40 },
            children: [
              {
                id: "2",
                type: "TEXT",
                name: "Label",
                characters: "확인",
                absoluteBoundingBox: { x: 10, y: 10, width: 60, height: 20 },
              },
            ],
          },
        ],
      },
    });
    expect(result.objects).toHaveLength(2);
    expect(result.objects[1].text).toBe("확인");
    expect(result.objects[1].parentId).toBe(result.objects[0].id);
    expect(result.warnings.join(" ")).toContain("COMPONENT");
  });
});
