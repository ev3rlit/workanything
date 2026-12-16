import { it, expect } from "vitest";
import { ChannelHost } from "@workanything/ade-sdk/host";
import { ade, block } from "../model";
import { exclusion, literal } from "../agent/context";
import { modelSchema } from "../modeling/schema";
import { LocalNode } from "./local";
import { builtIn, cable, channel, viewPorts, metricPorts } from "./contracts";

it("distinguishes a new empty 3D workspace from an existing procedural model", () => {
  const blank = block("model", 0, 0, 1, { waitingForSource: true });
  const old = block("model", 0, 0, 1);
  expect(() => modelSchema.parse(ade(blank))).toThrow("3D 원본");
  expect(exclusion(blank)).toMatch(/3D 원본/);
  expect(() => literal(blank)).toThrow("허용되지 않은 입력");
  expect(modelSchema.parse(ade(old)).design).toBeDefined();
  expect(JSON.parse(literal(old))).toHaveProperty("design");
});

it("sends no placeholder or late mesh values on undo to an empty 3D source", () => {
  const host = new ChannelHost({ allow: () => true });
  const blank = block("model", 0, 0, 1, { waitingForSource: true });
  const original = {
    ...blank,
    data: { ade: { ...ade(blank), waitingForSource: false } },
  };
  const view = block("model", 700, 0, 2, { viewer: "front" });
  const meter = block("metric", 700, 480, 3);
  host.configure([
    channel(cable(blank, view, "model", "model"))!,
    channel(cable(blank, meter, "triangles", "value"))!,
  ]);
  const changes: unknown[] = [];
  const counts: unknown[] = [];
  const entry = new LocalNode(
    {
      host,
      parameter() {
        throw Error("unexpected command");
      },
    },
    blank,
    host.mount(blank.id, builtIn(blank)!),
    "test",
    () => {},
  );
  host
    .mount(view.id, viewPorts)
    .subscribe("model", (event) => changes.push(event.packet?.value));
  host
    .mount(meter.id, metricPorts)
    .subscribe("value", (event) => counts.push(event.packet?.value));
  const info = { triangles: 8, vertices: 6, bones: 0 };
  entry.configure(blank);
  entry.geometry(info);
  expect(changes.filter(Boolean)).toEqual([]);
  expect(counts.filter(Boolean)).toEqual([]);
  entry.configure(original);
  entry.geometry(info);
  expect(changes.at(-1)).toEqual({ modelId: blank.id });
  expect(counts.at(-1)).toBe(8);
  entry.configure(blank);
  entry.geometry(info);
  expect(changes.at(-1)).toBeUndefined();
  expect(counts.at(-1)).toBeUndefined();
  entry.dispose();
  host.dispose();
});
