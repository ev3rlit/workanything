import { afterEach, describe, expect, it, vi } from "vitest";
import { frameLink, teamCanvasHash, teamLinkTarget } from "../src/teamModel";

afterEach(() => vi.unstubAllGlobals());
describe("team links keep the document endpoint", () => {
  it("binds legacy links to their origin and validates explicit endpoints", () => {
    vi.stubGlobal("location", {
      origin: "https://first.test",
      pathname: "/",
      hash: "",
    });
    expect(teamLinkTarget("#canvas=same-id")).toEqual({
      server: "https://first.test",
      error: "",
    });
    const link = teamCanvasHash("same-id", "https://second.test");
    expect(teamLinkTarget(link)).toEqual({
      server: "https://second.test",
      error: "",
    });
    expect(link).not.toBe(teamCanvasHash("same-id", "https://first.test"));
    expect(
      teamLinkTarget(
        "#canvas=same-id&server=https%3A%2F%2Fuser%3Asecret%40second.test",
      ).error,
    ).toContain("유효하지");
    expect(
      teamLinkTarget("#canvas=same-id&server=javascript%3Aalert(1)").error,
    ).toContain("유효하지");
  });
  it("includes selected endpoints in frame links without using remote authentication as a link default", () => {
    vi.stubGlobal("location", {
      origin: "https://first.test",
      pathname: "/",
      hash: "#canvas=same-id",
    });
    const link = new URL(
      frameLink("same-id", "frame-id", true, false, "https://second.test"),
    );
    expect(new URLSearchParams(link.hash.slice(1)).get("server")).toBe(
      "https://second.test",
    );
    expect(new URLSearchParams(link.hash.slice(1)).get("view")).toBe("1");
  });
});
