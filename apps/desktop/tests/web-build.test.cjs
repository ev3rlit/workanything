const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { mkdtemp, writeFile, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
test("packaging rejects an absent completion marker, missing index and files changed during copy", async () => {
  const { validateWebBuild } = await import("../../web/build-ready.mjs"),
    directory = await mkdtemp(path.join(tmpdir(), "wa-web-build-policy-"));
  try {
    await assert.rejects(validateWebBuild(directory), /완료된 웹 빌드/);
    await writeFile(
      path.join(directory, ".workanything-build.json"),
      JSON.stringify({ schemaVersion: 1, files: {} }),
    );
    await assert.rejects(validateWebBuild(directory), /index/);
    const html = "<main>실제 빌드 검증</main>",
      entry = {
        bytes: Buffer.byteLength(html),
        sha256: createHash("sha256").update(html).digest("hex"),
      };
    await writeFile(path.join(directory, "index.html"), html);
    await writeFile(
      path.join(directory, ".workanything-build.json"),
      JSON.stringify({ schemaVersion: 1, files: { "index.html": entry } }),
    );
    await validateWebBuild(directory);
    await writeFile(
      path.join(directory, "unexpected.txt"),
      "not part of the finished build",
    );
    await assert.rejects(validateWebBuild(directory), /파일 목록이 변경됨/);
    await rm(path.join(directory, "unexpected.txt"));
    await writeFile(path.join(directory, "index.html"), "<main>changed</main>");
    await assert.rejects(validateWebBuild(directory), /웹 빌드가 변경됨/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
