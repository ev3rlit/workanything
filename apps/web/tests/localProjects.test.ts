import { afterEach, expect, it, vi } from "vitest";
import { authScope } from "../src/api";
import {
  desktopPersonalCall,
  personalAuth,
  putPersonalAsset,
  selectProjectSession,
} from "../src/personalStore";
import { controller } from "../src/projectFileController";
const worker = {
  scope: "personal" as const,
  token: "",
  user: { id: "worker", name: "나", email: "" },
};
afterEach(async () => {
  vi.unstubAllGlobals();
  await selectProjectSession(null);
});
it("pins queued owner calls and attachment bytes to the originating file", async () => {
  const call = vi.fn(async (action: string) =>
    action === "personalAuth" ? worker : {},
  );
  vi.stubGlobal("workanythingPersonal", { call });
  await selectProjectSession("file-a");
  const blob = new Blob(["한글"], { type: "text/plain" });
  let complete!: (bytes: ArrayBuffer) => void;
  Object.defineProperty(blob, "arrayBuffer", {
    value: () =>
      new Promise<ArrayBuffer>((resolve) => {
        complete = resolve;
      }),
  });
  const upload = putPersonalAsset(blob, "same-canvas", "한글.txt");
  const queued = desktopPersonalCall("readDocument", { id: "same-canvas" });
  await selectProjectSession("file-b");
  complete(new TextEncoder().encode("한글").buffer);
  await Promise.all([upload, queued]);
  expect(call).toHaveBeenCalledWith("readDocument", {
    id: "same-canvas",
    projectSession: "file-a",
  });
  expect(call).toHaveBeenCalledWith(
    "putPersonalAsset",
    expect.objectContaining({
      canvasId: "same-canvas",
      projectSession: "file-a",
    }),
  );
  const a = { ...worker, projectSession: "file-a" },
    b = await personalAuth();
  expect(authScope(a)).not.toBe(authScope(b));
});
it("keeps same-ID file controllers and their delayed drafts isolated", async () => {
  const files = vi.fn(async () => ({}));
  vi.stubGlobal("workanythingPersonal", {
    call: vi.fn(async () => ({})),
    projectFiles: files,
  });
  await selectProjectSession("file-a");
  const a = controller("same-project", "same-file");
  await selectProjectSession("file-b");
  const b = controller("same-project", "same-file");
  expect(a).not.toBe(b);
  await a.persistDraft("old file draft", "v1");
  expect(files).toHaveBeenCalledWith(
    "draft",
    expect.objectContaining({
      projectSession: "file-a",
      text: "old file draft",
    }),
  );
});
