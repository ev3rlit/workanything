import { expect, it } from "vitest";
import { personalAssetReferences } from "./TeamCopyDialog";
import { createIdeFile, createIdeProject } from "./canvasIde";

it("shares declared binary assets while preserving asset-shaped source literals", () => {
  const project = createIdeProject();
  const ref = "personal-asset:00000000-0000-4000-8000-000000000001";
  const unused = "personal-asset:00000000-0000-4000-8000-000000000002";
  const source = createIdeFile(
    project.id,
    "src/main.js",
    `const sample='${unused}';`,
  );
  const binary = createIdeFile(project.id, "assets/a.bin", "", {
    assetRef: ref,
  });
  expect([...personalAssetReferences([project, source, binary])]).toEqual([
    ref,
  ]);
  expect(source.text).toContain(unused);
  expect([...personalAssetReferences({ text: `![image](${ref})` })]).toEqual([
    ref,
  ]);
});
