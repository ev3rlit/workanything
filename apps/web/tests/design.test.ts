import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  addDesignObject,
  createDesignObject,
  createInstance,
  designCss,
  designOf,
  detachInstance,
  flattenDesignTree,
  patchDesign,
  pathSvg,
  pathSvgMarkup,
  resolveDesignTree,
  resolveVariable,
  setInstanceOverride,
  setSharedPath,
} from "../src/design";
import {
  insertObject,
  LOCAL_ORIGIN,
  REMOTE_ORIGIN,
  type CanvasObject,
  type DocumentSession,
} from "../src/document";

function session(doc = new Y.Doc()) {
  const objects = doc.getMap<Y.Map<unknown>>("objects");
  const undoManager = new Y.UndoManager(objects, {
    trackedOrigins: new Set([LOCAL_ORIGIN]),
  });
  return {
    doc,
    objects,
    undoManager,
    transact: (action: () => void) => doc.transact(action, LOCAL_ORIGIN),
    snapshot: () => ({
      objects: [...objects.values()].map(
        (item) => item.toJSON() as CanvasObject,
      ),
    }),
    update: (id: string, patch: Record<string, unknown>) =>
      doc.transact(() => {
        for (const [key, value] of Object.entries(patch))
          objects.get(id)?.set(key, value);
      }, LOCAL_ORIGIN),
  } as unknown as DocumentSession;
}
function sync(a: DocumentSession, b: DocumentSession) {
  Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc), REMOTE_ORIGIN);
  Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc), REMOTE_ORIGIN);
}
function fixture() {
  const s = session();
  addDesignObject(s, {
    ...createDesignObject("component", 20, 20, 0, "버튼"),
    id: "button",
    width: 240,
    height: 80,
    data: {
      component: { reusable: true },
      design: {
        layout: {
          direction: "horizontal",
          padding: 12,
          gap: 8,
          widthMode: "fixed",
          heightMode: "fixed",
        },
      },
    },
  });
  addDesignObject(s, {
    ...createDesignObject("text", 32, 32, 1, "라벨"),
    id: "label",
    parentId: "button",
    width: 120,
    height: 40,
    text: "원본",
    data: {
      design: {
        fills: {
          fill: { id: "fill", order: 0, type: "solid", color: "#ffffff" },
        },
        typography: { size: 18 },
      },
    },
  });
  return s;
}

describe("디자인 문서의 파생 해석과 공동 편집", () => {
  it("원본 변경과 인스턴스 override를 동시에 병합하고 override 없는 속성만 전파한다", () => {
    const a = fixture();
    const instance = createInstance(a, "button", 400, 40);
    const b = session();
    sync(a, b);
    patchDesign(a, "label", {
      "fills.fill.color": "#2255aa",
      "typography.size": 22,
    });
    setInstanceOverride(
      b,
      instance,
      "label",
      "design.fills.fill.color",
      "#ff0044",
    );
    sync(a, b);
    const original = flattenDesignTree(
      resolveDesignTree(a.snapshot().objects, "button"),
    ).find((item) => item.sourceObjectId === "label")!;
    const resolved = flattenDesignTree(
      resolveDesignTree(a.snapshot().objects, instance),
    ).find((item) => item.sourceObjectId === "label")!;
    expect(designOf(original).fills?.fill.color).toBe("#2255aa");
    expect(designOf(resolved).fills?.fill.color).toBe("#ff0044");
    expect(designOf(resolved).typography?.size).toBe(22);
    expect(resolveDesignTree(a.snapshot().objects, instance)).toEqual(
      resolveDesignTree(b.snapshot().objects, instance),
    );
    b.undoManager.undo();
    sync(a, b);
    expect(
      designOf(
        flattenDesignTree(resolveDesignTree(a.snapshot().objects, instance))[1],
      ).fills?.fill.color,
    ).toBe("#2255aa");
    expect(
      designOf(
        flattenDesignTree(resolveDesignTree(a.snapshot().objects, "button"))[1],
      ).typography?.size,
    ).toBe(22);
  });
  it("같은 인스턴스의 서로 다른 첫 override가 소실되지 않는다", () => {
    const a = fixture(),
      instance = createInstance(a, "button");
    const b = session();
    sync(a, b);
    setInstanceOverride(a, instance, "label", "text", "인스턴스 문구");
    setInstanceOverride(b, instance, "label", "design.typography.size", 31);
    sync(a, b);
    const label = flattenDesignTree(
      resolveDesignTree(a.snapshot().objects, instance),
    )[1];
    expect(label.text).toBe("인스턴스 문구");
    expect(designOf(label).typography?.size).toBe(31);
  });
  it("중첩 인스턴스 원본 연결과 슬롯 콘텐츠를 해석하고 detach 뒤 원본에서 독립한다", () => {
    const s = fixture();
    addDesignObject(s, {
      ...createDesignObject("component", 0, 0, 0, "카드"),
      id: "card",
      width: 400,
      height: 300,
    });
    const nested = createInstance(s, "button", 20, 20);
    s.objects.get(nested)!.set("parentId", "card");
    addDesignObject(s, {
      ...createDesignObject("slot", 20, 120, 2, "본문 슬롯"),
      id: "slot",
      parentId: "card",
      width: 300,
      height: 100,
      data: { design: { slot: { name: "body" } } },
    });
    const instance = createInstance(s, "card", 600, 0);
    addDesignObject(s, {
      ...createDesignObject("text", 608, 8, 3, "슬롯 문구"),
      id: "slot-text",
      parentId: instance,
      text: "내 슬롯",
      width: 200,
      height: 50,
      data: { slotPath: "slot", design: {} },
    });
    const tree = resolveDesignTree(s.snapshot().objects, instance);
    expect(
      flattenDesignTree(tree).some((item) => item.text === "내 슬롯"),
    ).toBe(true);
    expect(flattenDesignTree(tree).some((item) => item.text === "원본")).toBe(
      true,
    );
    const peer = session();
    sync(s, peer);
    const review = (s.objects.get(instance)!.get("data") as Y.Map<unknown>).get(
      "review",
    );
    peer.transact(() =>
      setSharedPath(peer.objects.get(instance)!, "data.review.comments.peer", {
        id: "peer",
        authorId: "peer",
        text: "분리와 동시에 남긴 의견",
        createdAt: "2026-10-21",
        anchor: { kind: "object" },
      }),
    );
    detachInstance(s, instance);
    sync(s, peer);
    expect(
      (s.objects.get(instance)!.get("data") as Y.Map<unknown>).get("review"),
    ).toBe(review);
    expect(
      s.objects.get(instance)!.toJSON().data.review.comments.peer.text,
    ).toBe("분리와 동시에 남긴 의견");
    patchDesign(s, "label", { "typography.size": 90 });
    const detached = resolveDesignTree(s.snapshot().objects, instance);
    expect(detached.kind).toBe("frame");
    expect(
      flattenDesignTree(detached).some((item) => item.text === "내 슬롯"),
    ).toBe(true);
    expect(
      flattenDesignTree(detached).some(
        (item) => designOf(item).typography?.size === 90,
      ),
    ).toBe(false);
  });
  it("타입·alias·다축 theme·부모 theme 상속과 순환 오류를 구분한다", () => {
    const s = session();
    addDesignObject(s, {
      ...createDesignObject("variable", 0, 0, 0),
      id: "color",
      data: {
        variable: {
          type: "color",
          name: "brand",
          value: "#ffffff",
          values: {
            dark: {
              id: "dark",
              order: 1,
              when: { mode: "dark" },
              value: "#000000",
            },
            compact: {
              id: "compact",
              order: 2,
              when: { mode: "dark", density: "compact" },
              value: "#223344",
            },
          },
        },
      },
    });
    addDesignObject(s, {
      ...createDesignObject("variable", 0, 0, 0),
      id: "alias",
      data: {
        variable: { type: "color", name: "alias", value: { alias: "color" } },
      },
    });
    addDesignObject(s, {
      ...createDesignObject("frame", 0, 0, 0),
      id: "parent",
      data: { design: { theme: { mode: "dark", density: "compact" } } },
    });
    addDesignObject(s, {
      ...createDesignObject("shape", 8, 8, 1),
      id: "child",
      parentId: "parent",
      data: { design: { bindings: { color: "alias" } } },
    });
    expect(
      resolveDesignTree(s.snapshot().objects, "parent").children[0].color,
    ).toBe("#223344");
    expect(
      resolveVariable(s.snapshot().objects, "alias", { mode: "light" }, "color")
        .value,
    ).toBe("#ffffff");
    expect(
      resolveVariable(s.snapshot().objects, "alias", {}, "number").issues
        .length,
    ).toBe(1);
    s.objects.get("color")!.set("data", {
      variable: { type: "color", name: "cycle", value: { alias: "alias" } },
    });
    expect(
      resolveVariable(s.snapshot().objects, "alias").issues.join(),
    ).toContain("순환");
  });
  it("Hug·Fill·정렬·절대 배치를 결정적으로 계산하고 파생 좌표를 원본에 쓰지 않는다", () => {
    const s = fixture();
    patchDesign(s, "button", {
      "layout.gap": 16,
      "layout.padding": [10, 20, 10, 20],
      "layout.heightMode": "hug",
    });
    addDesignObject(s, {
      ...createDesignObject("shape", 60, 30, 2),
      id: "fill",
      parentId: "button",
      width: 100,
      height: 50,
      data: {
        design: {
          layout: { direction: "none", widthMode: "fill", heightMode: "fixed" },
        },
      },
    });
    addDesignObject(s, {
      ...createDesignObject("shape", 200, 150, 3),
      id: "absolute",
      parentId: "button",
      width: 30,
      height: 30,
      data: { design: { layout: { direction: "none", absolute: true } } },
    });
    const before = JSON.stringify(s.snapshot().objects),
      root = resolveDesignTree(s.snapshot().objects, "button");
    expect(root.height).toBe(70);
    expect(root.children[0].x).toBe(40);
    expect(root.children[1].width).toBe(64);
    expect(root.children[2].x).toBe(200);
    expect(JSON.stringify(s.snapshot().objects)).toBe(before);
  });
  it("여러 fill·gradient·stroke·effects와 Bezier path를 공통 export 값으로 만든다", () => {
    const object = {
      ...createDesignObject("path", 0, 0, 0),
      data: {
        design: {
          fills: {
            base: {
              id: "base",
              order: 0,
              type: "solid",
              color: "#ff0000",
              opacity: 0.5,
            },
            gradient: {
              id: "gradient",
              order: 1,
              type: "linear",
              angle: 45,
              stops: {
                a: { id: "a", order: 0, offset: 0, color: "#112233" },
                b: { id: "b", order: 1, offset: 1, color: "#ddeeff" },
              },
            },
          },
          stroke: { color: "#112233", width: 2, align: "inside" },
          shadows: {
            shadow: {
              id: "shadow",
              order: 0,
              x: 1,
              y: 2,
              blur: 8,
              spread: 0,
              color: "#000000",
            },
          },
          blur: 1,
          path: {
            points: {
              a: { id: "a", order: 0, x: 0, y: 0, outX: 20, outY: 0 },
              b: { id: "b", order: 1, x: 100, y: 100, inX: 0, inY: -20 },
            },
            closed: false,
          },
        },
      },
    } as CanvasObject;
    const background = decodeURIComponent(
      String(designCss(object).backgroundImage),
    );
    expect(background).toContain("<linearGradient");
    expect(background).toContain("rgba(255,0,0,0.5)");
    expect(background).toContain('stop-color="#112233"');
    expect(designCss(object).boxShadow).toContain("inset");
    expect(pathSvg(object)).toBe("M 0 0 C 20 0 100 80 100 100");
    const markup = pathSvgMarkup(object);
    expect(markup).toContain("<linearGradient");
    expect(markup).toContain("<feGaussianBlur");
    expect(markup).toContain("clip-path=");
    const malicious = {
      ...object,
      data: { design: { path: { pathD: 'M0 0"/><script>alert(1)</script>' } } },
    } as CanvasObject;
    expect(pathSvgMarkup(malicious)).not.toContain("<script>");
  });
});
