import { fileCall, type FileSnapshot } from "./projectFiles";

export const FILE_AUTOSAVE_DELAY = 750;
type FileState = {
  file?: FileSnapshot;
  draft?: string;
  version?: string;
  error: string;
  busy: boolean;
  generation: number;
};
export class FileController {
  state: FileState = { error: "", busy: false, generation: 0 };
  listeners = new Set<() => void>();
  timer?: ReturnType<typeof setInterval>;
  autosave?: ReturnType<typeof setTimeout>;
  reading = false;
  revision = 0;
  writeEpoch = 0;
  composing = new Set<symbol>();
  constructor(
    readonly project: string,
    readonly id: string,
  ) {}
  snapshot = () => this.state;
  update(next: Partial<FileState>) {
    this.state = { ...this.state, ...next };
    this.listeners.forEach((listener) => listener());
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    if (!this.timer) {
      void this.read();
      this.timer = setInterval(() => void this.read(), 1500);
    }
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) {
        clearInterval(this.timer);
        this.timer = undefined;
      }
      // A pending save belongs to an explicit edit, not to the canvas view.
    };
  };
  setComposing(owner: symbol, active: boolean) {
    if (active) {
      this.composing.add(owner);
      clearTimeout(this.autosave);
    } else if (this.composing.delete(owner)) this.schedule();
  }
  schedule() {
    clearTimeout(this.autosave);
    if (
      this.composing.size ||
      this.state.draft === undefined ||
      this.state.version !== this.state.file?.version
    )
      return;
    this.autosave = setTimeout(() => void this.save(), FILE_AUTOSAVE_DELAY);
  }
  async read() {
    if (this.reading || this.state.busy) return;
    this.reading = true;
    const epoch = this.writeEpoch;
    try {
      const file = await fileCall<FileSnapshot>("read", {
        project: this.project,
        id: this.id,
      });
      if (epoch !== this.writeEpoch) return;
      const old = this.state,
        initial = !old.file;
      this.update({
        file,
        ...(initial
          ? { draft: file.draft?.text, version: file.draft?.version }
          : {}),
        generation:
          old.generation +
          (old.file?.version !== file.version && old.draft === undefined
            ? 1
            : 0),
      });
      // Reopening a recovered draft is not permission to overwrite a source.
      if (this.state.draft === undefined) this.update({ error: "" });
    } catch (e) {
      if (epoch !== this.writeEpoch) return;
      if (!this.state.file) {
        try {
          const recovery = await fileCall<{
            draft?: { text: string; version: string };
            name: string;
            kind: string;
          }>("recovery", { project: this.project, id: this.id });
          if (epoch !== this.writeEpoch) return;
          if (recovery.draft)
            this.update({
              file: {
                name: recovery.name,
                relative: "",
                kind: recovery.kind,
                version: "missing",
                text: "",
              },
              draft: recovery.draft.text,
              version: recovery.draft.version,
            });
        } catch {
          /* Keep the source read failure. */
        }
      }
      this.update({ error: String(e) });
    } finally {
      this.reading = false;
    }
  }
  persistDraft(text: string, version?: string) {
    return fileCall("draft", {
      project: this.project,
      id: this.id,
      text,
      version,
    }).catch((e) => this.update({ error: `초안 보관 실패: ${String(e)}` }));
  }
  edit(text: string) {
    const version = this.state.version ?? this.state.file?.version;
    this.revision++;
    this.update({ draft: text, version });
    void this.persistDraft(text, version);
    this.schedule();
  }
  async save() {
    clearTimeout(this.autosave);
    if (
      this.state.draft === undefined ||
      this.state.busy ||
      this.composing.size ||
      this.state.version !== this.state.file?.version
    )
      return;
    const text = this.state.draft,
      revision = this.revision;
    this.writeEpoch++;
    this.update({ busy: true });
    let saved = false;
    try {
      const result = await fileCall<{ version: string }>("save", {
        project: this.project,
        id: this.id,
        text,
        version: this.state.version,
      });
      saved = true;
      const newer = revision !== this.revision;
      this.update({
        file: {
          ...this.state.file!,
          text,
          version: result.version,
          draft: undefined,
        },
        draft: newer ? this.state.draft : undefined,
        version: newer ? result.version : undefined,
        error: "",
      });
      if (newer && this.state.draft !== undefined)
        await this.persistDraft(this.state.draft, result.version);
      // Own saves do not recreate the editor or clear selection/undo.
    } catch (e) {
      this.update({ error: String(e) });
    } finally {
      this.update({ busy: false });
      await this.read();
      if (saved && this.state.draft !== undefined) this.schedule();
    }
  }
}
const controllers = new Map<string, FileController>();
export function controller(project: string, id: string) {
  const key = JSON.stringify([project, id]);
  let result = controllers.get(key);
  if (!result) {
    result = new FileController(project, id);
    controllers.set(key, result);
  }
  return result;
}
