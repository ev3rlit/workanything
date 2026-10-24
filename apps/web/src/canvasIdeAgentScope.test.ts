import { expect, it } from "vitest";
import { createIdeFile, createIdeProject, createIdeView } from "./canvasIde";
import { ideAgentFileChoices } from "./canvasIdeAgentScope";

it("offers explicit same-project file targets without adding edit permission or binary/deleted sources", () => {
  const a = createIdeProject(),
    b = createIdeProject(),
    file = createIdeFile(a.id, "src/한글.js", "const 값='😀';"),
    other = createIdeFile(b.id, "other.js", ""),
    binary = createIdeFile(a.id, "a.bin", "", {
      assetRef: "personal-asset:00000000-0000-4000-8000-000000000001",
    }),
    deleted = createIdeFile(a.id, "old.js", ""),
    view = createIdeView(a.id, file.id, "code");
  (deleted.data.ideFile as { deleted?: boolean }).deleted = true;
  const selection = [view.id],
    all = [a, b, file, other, binary, deleted, view];
  expect(ideAgentFileChoices(all, selection).map((value) => value.id)).toEqual([
    file.id,
  ]);
  expect(selection).toEqual([view.id]);
  expect(ideAgentFileChoices(all, [])).toEqual([]);
  expect(ideAgentFileChoices(all, [file.id]).map((value) => value.id)).toEqual([
    file.id,
  ]);
});
