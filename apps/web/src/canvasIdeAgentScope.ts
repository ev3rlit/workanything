import type { CanvasObject } from "./document";
import {
  ideFiles,
  readIdeFile,
  readIdeProject,
  readIdeView,
} from "./canvasIde";

/** An explicit selection list; these file IDs are never added to agent scope automatically. */
export function ideAgentFileChoices(
  objects: CanvasObject[],
  selected: string[],
) {
  const projects = new Set<string>();
  for (const id of selected) {
    const object = objects.find((value) => value.id === id);
    if (readIdeProject(object)) projects.add(id);
    const file = readIdeFile(object),
      view = readIdeView(object);
    if (file) projects.add(file.projectId);
    if (view) projects.add(view.projectId);
  }
  return [...projects]
    .flatMap((projectId) =>
      ideFiles(objects, projectId).filter(
        (file) => readIdeFile(file)?.encoding === "utf-8",
      ),
    )
    .sort((a, b) =>
      String(readIdeFile(a)?.path).localeCompare(String(readIdeFile(b)?.path)),
    );
}
