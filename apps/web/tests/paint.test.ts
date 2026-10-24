import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  createMesh,
  linearGeometry,
  meshPoints,
  meshTriangles,
  radialGeometry,
  svgGradient,
} from "../src/paint";
import {
  DEFAULT_SHADER,
  materialDimensions,
  validateShader,
  shaderInputs,
} from "../src/shaderPolicy";
import {
  designCss,
  pathSvgMarkup,
  setSharedPath,
  resolveDesignTree,
  type Paint,
} from "../src/design";
import {
  canonical,
  effectFingerprint,
  effectSnapshotState,
} from "../src/effectSnapshot";
import {
  insertObject,
  LOCAL_ORIGIN,
  REMOTE_ORIGIN,
  type CanvasObject,
} from "../src/document";
const paint: Paint = {
  id: "p",
  order: 0,
  type: "linear",
  angle: 90,
  length: 50,
  cx: 25,
  cy: 50,
  stops: {
    a: { id: "a", order: 0, color: "#ff0000", offset: 0, opacity: 0.25 },
    b: { id: "b", order: 1, color: "#0000ff", offset: 1 },
  },
};
const object = {
  id: "target",
  kind: "shape",
  title: "검증",
  x: 0,
  y: 0,
  width: 200,
  height: 100,
  z: 0,
  text: "검증",
  color: "#fff",
  contentVersion: 1,
  data: { design: { fills: { p: paint } } },
} satisfies CanvasObject;
describe("공통 채우기 기하와 실제 메시", () => {
  it("linear length and center produce the same SVG/CSS endpoints", () => {
    const g = linearGeometry(paint, 200, 100);
    expect(g.length).toBeCloseTo(100);
    expect(g.x1).toBeCloseTo(0);
    expect(g.x2).toBeCloseTo(100);
    expect(g.y1).toBeCloseTo(50);
    const background = decodeURIComponent(
      String(designCss(object).backgroundImage),
    );
    expect(background).toContain('x2="100"');
    expect(background).toContain('stop-opacity="0.25"');
    expect(
      pathSvgMarkup({
        ...object,
        data: {
          design: { fills: { p: paint }, path: { pathD: "M0 0H200V100Z" } },
        },
      }),
    ).toContain(svgGradient(paint, "path-target-p", 200, 100));
  });
  it("radial explicit radii and rotation preserve legacy sizing separately", () => {
    expect(
      radialGeometry(
        { ...paint, type: "radial", rx: 30, ry: 20, rotation: 35 },
        200,
        100,
      ),
    ).toMatchObject({ rx: 60, ry: 20, rotation: 35 });
    expect(
      radialGeometry({ ...paint, type: "radial" }, 200, 100).rx,
    ).toBeCloseTo(150 * Math.SQRT2);
    const svg = svgGradient(
      { ...paint, type: "radial", rx: 30, ry: 20, rotation: 35 },
      "g",
      200,
      100,
    );
    expect(svg).toContain("rotate(35) scale(60 20)");
  });
  it("mesh interpolates actual patch geometry and independent point RGBA", () => {
    const mesh = createMesh(2, 2),
      points = meshPoints(mesh),
      colors = Object.fromEntries(
        points.map((p, i) => [
          p.id,
          [i === 0 ? 1 : 0, i === 3 ? 1 : 0, 0, 1] as [
            number,
            number,
            number,
            number,
          ],
        ]),
      );
    const triangles = meshTriangles(mesh, colors, 2);
    expect(triangles.length).toBe(4 * 6 * 6);
    const center = [];
    for (let i = 0; i < triangles.length; i += 6)
      if (
        Math.abs(triangles[i] - 0.5) < 1e-5 &&
        Math.abs(triangles[i + 1] - 0.5) < 1e-5
      )
        center.push([...triangles.slice(i + 2, i + 6)]);
    expect(center[0]).toEqual([0.25, 0.25, 0, 1]);
    mesh.points[points[3].id].x = -10;
    expect(() => meshTriangles(mesh, colors)).toThrow(/접히거나/);
  });
  it("rejects a concave bilinear cell before it folds between sampled vertices", () => {
    const mesh = createMesh(2, 2),
      p = meshPoints(mesh);
    mesh.points[p[3].id].x = 20;
    mesh.points[p[3].id].y = 20;
    expect(() => meshPoints(mesh)).toThrow(/접히거나/);
  });
  it("invalid topology is retained but never rendered as a fake radial image", () => {
    const mesh = createMesh(2, 2);
    delete mesh.points[Object.keys(mesh.points)[0]];
    expect(() => meshPoints(mesh)).toThrow(/점 수/);
    expect(() => meshPoints({ ...mesh, rows: 1000 })).toThrow(/2–8/);
  });
  it("independent mesh positions/colors survive concurrent edits and personal undo", () => {
    const a = new Y.Doc(),
      b = new Y.Doc(),
      mesh = createMesh(2, 2),
      ids = Object.keys(mesh.points);
    insertObject(a, {
      ...object,
      data: { design: { fills: { p: { ...paint, type: "mesh", mesh } } } },
    });
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    const undo = new Y.UndoManager(a.getMap("objects"), {
      trackedOrigins: new Set([LOCAL_ORIGIN]),
    });
    a.transact(
      () =>
        setSharedPath(
          a.getMap<Y.Map<unknown>>("objects").get("target")!,
          `data.design.fills.p.mesh.points.${ids[0]}.x`,
          5,
        ),
      LOCAL_ORIGIN,
    );
    b.transact(
      () =>
        setSharedPath(
          b.getMap<Y.Map<unknown>>("objects").get("target")!,
          `data.design.fills.p.mesh.points.${ids[3]}.color`,
          "#123456",
        ),
      LOCAL_ORIGIN,
    );
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b), REMOTE_ORIGIN);
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a), REMOTE_ORIGIN);
    expect(a.toJSON()).toEqual(b.toJSON());
    undo.undo();
    const p = (
      (
        a
          .getMap<Y.Map<unknown>>("objects")
          .get("target")!
          .toJSON() as CanvasObject
      ).data.design as { fills: { p: { mesh: typeof mesh } } }
    ).fills.p.mesh.points;
    expect(p[ids[0]].x).toBe(0);
    expect(p[ids[3]].color).toBe("#123456");
  });
});
describe("Shader 작성과 명시 snapshot 경계", () => {
  it("allows loops, preprocessor directives, arrays and helper functions for WebGL to compile", () => {
    expect(() => validateShader(DEFAULT_SHADER, ["gain"])).not.toThrow();
    for (const source of [
      DEFAULT_SHADER + "\n#define repeat for",
      DEFAULT_SHADER.replace("vec2 uv", "for(int i=0;i<4;i++){} vec2 uv"),
      DEFAULT_SHADER + "\nfloat hidden(){return 1.0;}",
      DEFAULT_SHADER.replace("vec2 uv", "float samples[32]; vec2 uv"),
    ])
      expect(() => validateShader(source)).not.toThrow();
    expect(() => validateShader(DEFAULT_SHADER, ["u_time"])).toThrow();
    expect(() =>
      validateShader(
        DEFAULT_SHADER + `\n/*${"shader".repeat(2000)}*/`,
        Array.from({ length: 32 }, (_, i) => `gain${i}`),
      ),
    ).not.toThrow();
    expect(() => validateShader(DEFAULT_SHADER, ["gain", "gain"])).toThrow();
    expect(() =>
      validateShader(DEFAULT_SHADER, ["gain;void injected(){}"]),
    ).toThrow();
  });
  it("leaves GLSL syntax validation to the compiler while requiring an entry point", () => {
    expect(() =>
      validateShader(
        DEFAULT_SHADER.replace("vec2 uv", "whi\\\nle(true){} vec2 uv"),
      ),
    ).not.toThrow();
    expect(() => validateShader("float helper(){return 1.0;}")).toThrow();
  });
  it("does not schedule a new frame merely because a shader type exists", () => {
    expect(
      shaderInputs("void mainImage(out vec4 c,vec2 p){c=vec4(1.0);}// u_time"),
    ).toEqual({ time: false, pointer: false });
    expect(shaderInputs(DEFAULT_SHADER)).toEqual({ time: true, pointer: true });
  });
  it("preserves authored raster dimensions and rejects non-finite sizes", () => {
    expect(materialDimensions(10000, 5000)).toEqual({
      width: 10000,
      height: 5000,
      scale: 1,
    });
    expect(() => materialDimensions(Infinity, 4)).toThrow();
  });
  it("passes effective inherited axes to derived rendering without persisting them", () => {
    const frame = {
      ...object,
      id: "theme-frame",
      kind: "frame",
      data: { design: { theme: { mode: "dark", platform: "desktop" } } },
    };
    const child = {
      ...object,
      id: "theme-child",
      parentId: "theme-frame",
      data: { design: { theme: { platform: "mobile" } } },
    };
    const tree = resolveDesignTree([frame, child], "theme-frame")!;
    expect(tree.children[0].data.__resolvedTheme).toEqual({
      mode: "dark",
      platform: "mobile",
    });
    expect(child.data).not.toHaveProperty("__resolvedTheme");
  });
  it("instance captures never inherit a master's unrelated stored frame", () => {
    const master = {
      ...object,
      id: "master",
      kind: "component",
      data: {
        ...object.data,
        effectSnapshot: {
          namespace: "workanything.effect-snapshot.v1",
          assetId: "master-image",
        },
      },
    };
    const instance = {
      ...object,
      id: "instance",
      kind: "instance",
      data: { instance: { sourceId: "master.id" } },
    };
    instance.data.instance.sourceId = "master";
    expect(
      resolveDesignTree([master, instance], "instance")!.data.effectSnapshot,
    ).toBeUndefined();
    const own = {
      ...instance,
      data: {
        ...instance.data,
        effectSnapshot: {
          namespace: "workanything.effect-snapshot.v1",
          assetId: "own-image",
        },
      },
    };
    expect(
      resolveDesignTree([master, own], "instance")!.data.effectSnapshot,
    ).toEqual(own.data.effectSnapshot);
  });
  it("snapshot equality includes target content, child content, source, uniforms and variables, never claims trust", async () => {
    const shader = {
      ...object,
      id: "shader",
      kind: "shader",
      text: DEFAULT_SHADER,
      data: { shader: { namespace: "workanything.shader.v1", uniforms: {} } },
    };
    const target = {
      ...object,
      data: {
        design: {
          shaderEffects: { e: { id: "e", order: 0, shaderId: "shader" } },
        },
      },
    };
    const all = [target, shader],
      fingerprint = await effectFingerprint(target, all),
      saved = {
        ...target,
        data: {
          ...target.data,
          effectSnapshot: {
            namespace: "workanything.effect-snapshot.v1",
            fingerprint,
          },
        },
      };
    expect(await effectSnapshotState(saved, [saved, shader])).toBe("fresh");
    expect(
      await effectSnapshotState(saved, [
        { ...saved, text: "바뀐 본문" },
        shader,
      ]),
    ).toBe("stale");
    expect(
      await effectSnapshotState(saved, [
        saved,
        { ...shader, text: shader.text.replace("0.8", "0.3") },
      ]),
    ).toBe("stale");
    expect(canonical({ b: 1, a: { d: 2, c: 3 } })).toBe(
      canonical({ a: { c: 3, d: 2 }, b: 1 }),
    );
  });
});
