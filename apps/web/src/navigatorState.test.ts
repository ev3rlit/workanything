import { afterEach, expect, it, vi } from "vitest";
import { initialNavigator, navigatorBounds } from "./navigatorState";

function open(
  width: number,
  { files = false, personal = false, saved = "" } = {},
) {
  vi.stubGlobal("window", { innerWidth: width });
  vi.stubGlobal("localStorage", { getItem: () => saved || null });
  vi.stubGlobal(
    "workanythingPersonal",
    files ? { projectFiles() {} } : undefined,
  );
  return initialNavigator("lab", personal);
}
afterEach(() => vi.unstubAllGlobals());

it("keeps a new phone workspace folded when rotating into a wide layout", () => {
  for (const width of [390, 700]) {
    expect(open(width)).toMatchObject({ mode: null, inset: 0 });
    expect(open(width, { files: true, personal: true })).toMatchObject({
      mode: null,
      inset: 0,
    });
  }
  expect(open(900)).toMatchObject({ mode: "hierarchy", inset: 260 });
});

it("reserves the actual panel width for templates and preserves a desktop preference on a phone", () => {
  const saved = JSON.stringify({ mode: "search", width: 420 });
  expect(open(390, { saved })).toMatchObject({
    mode: "search",
    inset: 0,
    width: 420,
  });
  expect(open(720, { saved })).toMatchObject({
    mode: "search",
    inset: 360,
    width: 420,
  });
  expect(open(980, { saved })).toMatchObject({
    mode: "search",
    inset: 420,
    width: 420,
  });
  expect(navigatorBounds(701)).toEqual({ overlay: false, maxWidth: 341 });
});

it("never reserves a file panel on the web or in a team document", () => {
  const saved = JSON.stringify({ mode: "files", width: 300 });
  expect(open(1024, { saved, personal: true })).toMatchObject({
    mode: null,
    files: false,
    inset: 0,
  });
  expect(open(1024, { saved, files: true })).toMatchObject({
    mode: null,
    files: false,
    inset: 0,
  });
  expect(open(1024, { saved, personal: true, files: true })).toMatchObject({
    mode: "files",
    files: true,
    inset: 300,
  });
});

it("recovers from invalid settings without obscuring the canvas", () => {
  expect(open(1440, { saved: "corrupt", personal: true })).toMatchObject({
    mode: null,
    width: 260,
    inset: 0,
  });
  expect(
    open(1440, { saved: '{"mode":"hierarchy","width":-15}' }),
  ).toMatchObject({ mode: "hierarchy", width: 200, inset: 200 });
});
