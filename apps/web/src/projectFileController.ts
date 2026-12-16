import {
  fileCall,
  type FileSnapshot,
  type FileProposal,
  type StoredProposal,
} from "./projectFiles";
import { currentProjectSession } from "./personalStore";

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
    readonly session = currentProjectSession(),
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
      const file = await fileCall<FileSnapshot>(
        "read",
        {
          project: this.project,
          id: this.id,
        },
        this.session,
      );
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
          }>("recovery", { project: this.project, id: this.id }, this.session);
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
    return fileCall(
      "draft",
      {
        project: this.project,
        id: this.id,
        text,
        version,
      },
      this.session,
    ).catch((e) => this.update({ error: `초안 보관 실패: ${String(e)}` }));
  }
  edit(text: string) {
    const version = this.state.version ?? this.state.file?.version;
    this.revision++;
    this.update({ draft: text, version });
    void this.persistDraft(text, version);
    this.schedule();
  }
  async storeProposal(
    value: FileProposal | null,
    revision: string | null,
    adopt = false,
  ) {
    const { file, draft, busy } = this.state;
    if (
      !file ||
      busy ||
      draft !== undefined ||
      this.composing.size ||
      (file.proposal?.revision ?? null) !== revision
    )
      throw Error("다른 변경이 있습니다. 원본과 변경안을 다시 확인하세요.");
    if (adopt && (!value || value.version !== file.version))
      throw Error("외부 변경을 먼저 검토하세요.");
    this.writeEpoch++;
    this.update({ busy: true });
    const binding = { project: this.project, id: this.id };
    try {
      const { proposal } = await fileCall<{ proposal?: StoredProposal }>(
        "proposal",
        { ...binding, value, revision },
        this.session,
      );
      this.update({ file: { ...file, proposal } });
      if (adopt && proposal) {
        const { version } = await fileCall<{ version: string }>(
          "save",
          {
            ...binding,
            text: proposal.text,
            version: proposal.version,
            proposalRevision: proposal.revision,
          },
          this.session,
        );
        this.update({
          file: { ...file, version, text: proposal.text, proposal: undefined },
          generation: this.state.generation + 1,
          error: "",
        });
      }
    } finally {
      this.update({ busy: false });
      await this.read();
    }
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
      const result = await fileCall<{ version: string }>(
        "save",
        {
          project: this.project,
          id: this.id,
          text,
          version: this.state.version,
        },
        this.session,
      );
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
  const key = JSON.stringify([currentProjectSession(), project, id]);
  let result = controllers.get(key);
  if (!result) {
    result = new FileController(project, id);
    controllers.set(key, result);
  }
  return result;
}
export async function flushLinkedFiles() {
  for (const value of controllers.values()) {
    if (value.session !== currentProjectSession()) continue;
    if (value.composing.size)
      throw Error("입력 중인 내용을 확정한 뒤 프로젝트를 전환하세요.");
    for (let attempt = 0; value.state.busy && attempt < 300; attempt++)
      await new Promise((resolve) => setTimeout(resolve, 10));
    if (value.state.busy)
      throw Error("파일 저장이 진행 중입니다. 잠시 후 다시 시도하세요.");
    await value.save();
    if (value.state.draft !== undefined)
      throw Error(
        value.state.error || "연결 파일의 미저장 편집을 먼저 저장하세요.",
      );
  }
}
