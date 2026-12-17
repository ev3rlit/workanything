import { describe, expect, it } from "vitest";
import { roleWorkspace } from "../templates/workspaces";
import { connectorGeometry } from "../figjamDrawing";
import { ade, block } from "./model";
import {
  HarborCamera,
  openingView,
  tourDuration,
} from "@workanything/harbor-camera";
import { builtIn, channel, solsticePorts } from "./channels/contracts";
import { lightingPlugin, levelPlugin } from "./levelPlugins";
import { constrain } from "../../../../packages/harbor-plugin/coast";
import {
  controls,
  inputs,
  windOffset,
} from "../../../../packages/harbor-plugin/light";
import { deck } from "../../../../packages/harbor-plugin/observatory";

describe("천문항 II · 직군별 조명", () => {
  it("바람을 바꾼 순간에는 물결과 구름의 위치를 유지하고 다시 열린 카메라와 위상을 공유한다", () => {
    const session = {};
    const wire = { source: "wind", output: "value" };
    const offset = (speed: number, t: number) =>
      windOffset(session, wire, speed, t);
    expect(offset(0.4, 0)).toBe(0);
    const adjusted = offset(0.41, 1800);
    expect(1800 * 0.41 + adjusted).toBeCloseTo(1800 * 0.4);
    expect(offset(0.41, 1820)).toBe(adjusted);
    const still = offset(0, 1820);
    expect(still).toBeCloseTo(1800 * 0.4 + 20 * 0.41);
    expect(offset(1, 7200) + 7200).toBeCloseTo(still);
    expect(windOffset({}, wire, 1, 7200)).toBe(0);
    expect(windOffset(session, { ...wire, source: "other" }, 0, 7200)).toBe(0);
  });
  it("새 두 카메라에서만 Three.js 포트를 사용하고 기존 천문항은 그대로 둔다", () => {
    const objects = roleWorkspace("game-lighting");
    const views = objects.filter((o) => ade(o)?.tool === "solstice");
    expect(views.map((o) => ade(o)?.view)).toEqual(["overlook", "bridge"]);
    for (const view of views) {
      expect(ade(view)).toMatchObject({
        renderer: lightingPlugin.renderer,
      });
      expect(builtIn(view)).toBe(lightingPlugin.ports);
      expect(builtIn(view)?.outputs).not.toHaveProperty("gpu");
    }
    expect(builtIn(block("solstice", 0, 0, 1, { view: "bridge" }))).toBe(
      solsticePorts,
    );
    for (const key of inputs) {
      const dial = objects.find((o) => o.title === controls[key].title)!;
      expect(ade(dial)).toMatchObject({
        tool: "parameter",
        min: 0,
        max: 1,
        step: 0.01,
        value: controls[key].value,
      });
      expect(
        objects
          .flatMap((o) => channel(o) ?? [])
          .filter((w) => w.input === key && w.source === dial.id)
          .map((w) => w.target),
      ).toEqual(views.map((o) => o.id));
    }
  });
  it("기존 Three.js 식별자도 읽고 알 수 없는 버전은 네이티브로 넘기지 않는다", () => {
    const old = block("solstice", 0, 0, 1, { renderer: "three" });
    expect(builtIn(old)).toBe(lightingPlugin.ports);
    expect(levelPlugin({ renderer: "../other" })).toBeUndefined();
    expect(
      builtIn(
        block("solstice", 0, 0, 1, {
          renderer: lightingPlugin.renderer,
          rendererVersion: "0.0.0",
        }),
      ),
    ).toBeUndefined();
  });
  it.each([
    [1440, 900],
    [375, 812],
    [320, 568],
  ])("조절기 밖으로 연결한다 · %i × %i", (width, height) => {
    const objects = roleWorkspace("game-lighting", { width, height });
    for (const wire of objects.filter((o) => channel(o))) {
      const dial = objects.find((o) => o.id === wire.data.fromId)!;
      const { start, end } = connectorGeometry(wire, objects);
      if (width > height) {
        expect(start.y).toBe(dial.y);
        expect(end.y).toBeLessThan(start.y);
      } else if (dial.title !== "등불") {
        expect([0, objects[0].width]).toContain(start.x);
        expect(end.x).toBe(start.x);
      }
    }
  });
});
describe("Three.js 카메라", () => {
  it("왕복 도보는 난간·현관·등대에서 멈추고 비행하면 그 경계를 벗어난다", () => {
    const camera = new HarborCamera("bridge");
    function move(key: string) {
      camera.key(key, true);
      let last = constrain(camera.frame(0));
      for (let n = 0; n < 214; n++) {
        const frame = camera.frame(0.1, true);
        last = constrain(frame);
        camera.accept(frame, last.eye);
        expect(last.position.y).toBeGreaterThanOrEqual(deck + 1.72);
      }
      camera.key(key, false);
      return last.position;
    }
    expect(move("KeyD").x).toBeCloseTo(2.48);
    expect(move("KeyW").z).toBeCloseTo(7.55);
    expect(move("KeyS").z).toBeCloseTo(68.2);
    expect(move("KeyE").y).toBeGreaterThan(60);
  });
  it("여섯 시작 시점과 비행 경로에서 유한한 단위 시선을 유지한다", () => {
    const camera = new HarborCamera(openingView("overlook"));
    for (let i = 1; i <= 6; i++) {
      camera.key("Digit" + i, true);
      const frame = camera.frame(0);
      const { direction, eye } = constrain(frame);
      expect(direction.length()).toBeCloseTo(1);
      eye.forEach((a, k) => expect(a).toBeCloseTo(frame[k]));
    }
    camera.key("KeyP", true);
    const origin = constrain(camera.frame(0)).position;
    let previous = origin;
    for (let i = 0; i < tourDuration * 20; i++) {
      const { position, direction } = constrain(camera.frame(0.05));
      expect(direction.length()).toBeCloseTo(1);
      expect(position.distanceTo(previous)).toBeLessThan(0.45);
      previous = position;
    }
    expect(previous.distanceTo(origin)).toBeCloseTo(0);
  });
});
