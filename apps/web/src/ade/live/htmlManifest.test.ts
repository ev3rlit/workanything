import { describe, it, expect } from "vitest";
import { channelScript } from "@workanything/ade-sdk/object";
import { htmlManifest, needsReactFrame } from "./htmlManifest";

describe("HTML surface API", () => {
  it("requires opt-in for channels and React independently", () => {
    const props = {
      version: 1,
      outputs: { step: "pulse" },
      inputs: { size: "number" },
    } as const;
    expect(htmlManifest("<p>ordinary HTML</p>")).toBeUndefined();
    expect(htmlManifest("<!--wa:react-->" + channelScript(props))).toEqual(
      props,
    );
    expect(needsReactFrame(channelScript(props))).toBe(false);
    expect(needsReactFrame("<!--wa:react-->")).toBe(true);
  });
  it("rejects duplicate, invalid and oversized declarations", () => {
    const tag = (s: string) =>
      "<script type='application/wa-channels'>" + s + "</script>";
    const first = tag('{"version":1}');
    expect(() => htmlManifest(first + first)).toThrow();
    expect(() =>
      htmlManifest(tag('{"version":1,"outputs":{"__proto__":"text"}}')),
    ).toThrow();
    expect(() =>
      htmlManifest(tag('{"version":1,"inputs":{"bad":"socket"}}')),
    ).toThrow();
    expect(() =>
      htmlManifest(tag('{"version":1}' + " ".repeat(8192))),
    ).toThrow();
    expect(() => htmlManifest(tag("not json"))).toThrow();
  });
});
