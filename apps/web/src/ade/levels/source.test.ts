import { describe, expect, it } from "vitest";
import { Doc } from "yjs";
import type { DocumentSession } from "../../document";
import { roleWorkspace } from "../../templates/workspaces";
import { CanvasChannels } from "../channels/session";
import { ade, block } from "../model";
import { compileFiles } from "./compile";
import {
  customSource,
  readSource,
  initialLevelSource,
  filenames,
  levelRun,
} from "./source";

describe("레벨 조명 소스", () => {
  it("이동은 실행을 유지하고 원문 교체 후 실행 취소는 이전 실행 권한을 되살리지 않는다", () => {
    const initial = roleWorkspace("game-lighting")[0];
    const edited = structuredClone(initial);
    const source = readSource(ade(edited)!.levelSource);
    source.files["settings.json"] = '{"exposure":0.5}';
    ade(edited)!.levelSource = source;
    let objects = [edited];
    const doc = new Doc();
    const session = {
      doc,
      auth: { user: { id: "local" } },
      subscribe: () => () => {},
      snapshot: () => ({ objects, connection: "online" }),
    } as unknown as DocumentSession;
    const graph = new CanvasChannels(session);
    const run = levelRun(session, edited.id);
    run.set(JSON.stringify(source));
    objects = [{ ...structuredClone(edited), x: edited.x + 1 }];
    graph.sync();
    expect(run.read().source).toBe(JSON.stringify(source));
    objects = [initial];
    graph.sync();
    objects = [edited];
    graph.sync();
    expect(run.read().source).toBe("");
    doc.destroy();
  });
  it("새 캔버스와 두 시점이 각자 원문 사본을 가지고 있다", () => {
    const views = () =>
      roleWorkspace("game-lighting")
        .slice(0, 2)
        .map((o) => ade(o)!);
    const [a, b] = views();
    const source = a.levelSource as ReturnType<typeof initialLevelSource>;
    expect(filenames).toHaveLength(14);
    expect(source.files["renderer.ts"]).toContain(
      "export function createHarbor()",
    );
    expect(source.files["camera.ts"]).toContain("export class HarborCamera");
    expect(source.files["atmosphere.ts"]).toContain("skyFragment");
    expect(source.files["scene.ts"]).toContain("colorGrade");
    expect(customSource(a)).toBe(false);
    source.files["scene.ts"] = "throw new Error()";
    expect(customSource(a)).toBe(true);
    expect(customSource(b)).toBe(false);
    expect(customSource(views()[0])).toBe(false);
  });
  it("기존 문서는 저장하지 않고 원문을 제공하며 형식과 저장 한도를 지킨다", () => {
    const old = ade(block("solstice", 0, 0, 1, { renderer: "three" }))!;
    expect(readSource(old.levelSource)).toEqual(initialLevelSource());
    expect(old).not.toHaveProperty("levelSource");
    expect(() => readSource({ version: 2 })).toThrow();
    const source = initialLevelSource();
    source.files["extra.js"] = "unlisted";
    expect(() => readSource(source)).toThrow();
    delete source.files["extra.js"];
    source.files["view.ts"] = "가".repeat(350000);
    expect(() => readSource(source)).toThrow(/한도/);
  });
  it("컴파일 시 원문을 실행하지 않고 오류 파일을 알려 준다", () => {
    const files = initialLevelSource().files;
    expect(compileFiles(files)["renderer.ts"]).toContain('require("three")');
    expect(
      compileFiles({ "example.ts": "throw Error('must not run')" }),
    ).toHaveProperty(["example.ts"]);
    expect(() =>
      compileFiles({ "scene.ts": "export const broken = " }),
    ).toThrow(/scene.ts/);
    expect(() => compileFiles({ "settings.json": "{" })).toThrow(
      /settings.json/,
    );
  });
});
