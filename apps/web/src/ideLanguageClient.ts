import { autocompletion, type Completion } from "@codemirror/autocomplete";
import { EditorView } from "@codemirror/view";
import type { Extension } from "@codemirror/state";
import type { DocumentSession } from "./document";
import { readIdeFile } from "./canvasIde";
import {
  captureIdeLanguageSnapshot,
  ideLanguageSnapshotCurrent,
} from "./ideLanguageModel";
import {
  IDE_LANGUAGE_LIMITS,
  languageResultWithSources,
  type LanguageQuery,
  type LanguageResponse,
  type LanguageResult,
  type LanguageSnapshot,
} from "./ideLanguageProtocol";

export type IdeLanguageState = {
  enabled: boolean;
  busy: number;
  message: string;
  elapsedMs: number;
  requests: number;
  stale: boolean;
};
const records = new WeakMap<DocumentSession, Map<string, IdeLanguageClient>>(),
  live = new Set<IdeLanguageClient>();
const positions = new WeakMap<
  DocumentSession,
  Map<string, { fileId: string; position: number }>
>();
export const ideLanguageRuntimeStats = () => ({
  workers: live.size,
  limit: IDE_LANGUAGE_LIMITS.workers,
});
export function ideLanguageClient(
  session: DocumentSession,
  projectId: string,
): IdeLanguageClient {
  let group = records.get(session);
  if (!group) {
    group = new Map();
    records.set(session, group);
  }
  let client = group.get(projectId);
  if (!client) {
    client = new IdeLanguageClient(session, projectId);
    group.set(projectId, client);
  }
  return client;
}
export function ideLanguagePosition(
  session: DocumentSession,
  viewId: string,
  fileId: string,
) {
  const position = positions.get(session)?.get(viewId);
  return position?.fileId === fileId ? position.position : 0;
}
export class IdeLanguageClient {
  private state: IdeLanguageState = {
    enabled: false,
    busy: 0,
    message: "JS/TS 언어 도구 꺼짐",
    elapsedMs: 0,
    requests: 0,
    stale: false,
  };
  private listeners = new Set<() => void>();
  private worker?: Worker;
  private sequence = 0;
  private pending = new Map<
    number,
    {
      snapshot: LanguageSnapshot;
      resolve: (value: {
        snapshot: LanguageSnapshot;
        result: LanguageResult;
      }) => void;
      reject: (error: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private unsubscribe?: () => void;
  private lastSnapshot?: LanguageSnapshot;
  private leases = 0;
  private idle?: ReturnType<typeof setTimeout>;
  readonly subscribe = (callback: () => void) => {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  };
  readonly snapshot = () => this.state;
  constructor(
    readonly session: DocumentSession,
    readonly projectId: string,
  ) {}
  private patch(patch: Partial<IdeLanguageState>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
  acquire() {
    clearTimeout(this.idle);
    this.leases++;
    return () => {
      this.leases--;
      if (!this.leases)
        this.idle = setTimeout(() => {
          if (!this.leases)
            this.stop("열린 코드 보기가 없어 언어 도구를 종료했습니다.");
        }, 1000);
    };
  }
  start() {
    if (this.worker) return;
    if (!this.session.editable) {
      this.patch({ message: "언어 도구를 켤 편집 권한이 없습니다." });
      return;
    }
    if (live.size >= IDE_LANGUAGE_LIMITS.workers) {
      this.patch({
        message:
          "한 창의 언어 worker 두 개를 사용 중입니다. 다른 프로젝트의 도구를 먼저 끄세요.",
      });
      return;
    }
    try {
      this.worker = new Worker(
        new URL("./ideLanguage.worker.ts", import.meta.url),
        { type: "module" },
      );
      live.add(this);
      const worker = this.worker;
      this.worker.onmessage = (event: MessageEvent<LanguageResponse>) => {
        if (this.worker !== worker) return;
        const value = event.data,
          pending = this.pending.get(value.id);
        if (!pending) return;
        clearTimeout(pending.timer);
        this.pending.delete(value.id);
        if (value.error) {
          this.patch({ message: value.error });
          pending.reject(Error(value.error));
          return;
        }
        if (
          !value.result ||
          value.revision !== pending.snapshot.revision ||
          !ideLanguageSnapshotCurrent(this.session, pending.snapshot)
        ) {
          this.patch({
            message: "원문이 바뀐 오래된 언어 결과를 적용하지 않았습니다.",
            stale: true,
          });
          pending.reject(
            Error("원문이 바뀐 오래된 언어 결과입니다. 다시 요청하세요."),
          );
          return;
        }
        this.lastSnapshot = pending.snapshot;
        this.patch({
          elapsedMs: value.elapsedMs,
          message: "현재 소스 분석 완료",
          stale: false,
        });
        pending.resolve({
          snapshot: pending.snapshot,
          result: languageResultWithSources(value.result, pending.snapshot),
        });
      };
      this.worker.onerror = () => {
        if (this.worker !== worker) return;
        this.stop(
          "언어 worker를 읽지 못했거나 종료했습니다. 파일은 보존되어 있으며 다시 켤 수 있습니다.",
        );
      };
      this.unsubscribe = this.session.subscribe(() => {
        if (!this.session.editable) {
          this.stop(
            "권한 변경으로 언어 도구를 종료했습니다. 파일은 보존됩니다.",
          );
          return;
        }
        if (
          this.lastSnapshot &&
          !ideLanguageSnapshotCurrent(this.session, this.lastSnapshot)
        )
          this.patch({ stale: true, message: "소스 변경 · 새 분석 필요" });
      });
      document.addEventListener("visibilitychange", this.visibility);
      this.patch({
        enabled: true,
        message: "언어 worker 준비 중 · 첫 분석에서 고정 자원을 불러옵니다.",
        stale: false,
      });
    } catch (error) {
      this.stop(
        error instanceof Error ? error.message : "언어 worker 시작 실패",
      );
    }
  }
  private visibility = () => {
    if (document.hidden) this.stop("앱 숨김으로 언어 도구를 종료했습니다.");
  };
  stop(message = "JS/TS 언어 도구 꺼짐") {
    this.worker?.terminate();
    this.worker = undefined;
    live.delete(this);
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    document.removeEventListener("visibilitychange", this.visibility);
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(Error("언어 도구가 종료되었습니다. 파일은 보존됩니다."));
    }
    this.pending.clear();
    this.lastSnapshot = undefined;
    this.patch({ enabled: false, busy: 0, message, stale: false });
  }
  async query(
    query: LanguageQuery,
  ): Promise<{ snapshot: LanguageSnapshot; result: LanguageResult }> {
    if (!this.worker || !this.state.enabled)
      throw Error("JS/TS 언어 도구를 먼저 켜세요.");
    if (this.pending.size >= 8)
      throw Error("처리 중인 언어 요청이 많습니다. 잠시 뒤 다시 요청하세요.");
    const worker = this.worker;
    const snapshot = await captureIdeLanguageSnapshot(
      this.session,
      this.projectId,
    );
    if (this.worker !== worker || !this.state.enabled)
      throw Error("언어 도구가 종료되었습니다.");
    if (this.pending.size >= 8)
      throw Error("처리 중인 언어 요청이 많습니다. 잠시 뒤 다시 요청하세요.");
    const id = ++this.sequence;
    this.patch({
      busy: this.state.busy + 1,
      requests: this.state.requests + 1,
    });
    try {
      return await new Promise((resolve, reject) => {
        const timer = setTimeout(
          () =>
            this.stop(
              "언어 요청이 8초를 넘겨 worker를 종료했습니다. 파일을 보존했으며 다시 켤 수 있습니다.",
            ),
          IDE_LANGUAGE_LIMITS.timeoutMs,
        );
        this.pending.set(id, { snapshot, resolve, reject, timer });
        this.worker!.postMessage({ id, snapshot, query });
      });
    } finally {
      this.patch({ busy: Math.max(0, this.state.busy - 1) });
    }
  }
}
const completionType = (kind: string) =>
  (
    ({
      method: "method",
      function: "function",
      var: "variable",
      let: "variable",
      const: "constant",
      class: "class",
      interface: "interface",
      property: "property",
      keyword: "keyword",
      module: "namespace",
    }) as Record<string, string>
  )[kind] ?? "variable";
/** Editor integration sends only canonical managed source; completion edits still use y-codemirror. */
export function ideLanguageExtension(
  session: DocumentSession,
  fileId: string,
  viewId: string,
): Extension {
  const remember = (view: EditorView) => {
    let group = positions.get(session);
    if (!group) {
      group = new Map();
      positions.set(session, group);
    }
    group.set(viewId, { fileId, position: view.state.selection.main.head });
  };
  return [
    EditorView.domEventHandlers({
      focus: (_event, view) => {
        remember(view);
      },
      blur: (_event, view) => {
        remember(view);
      },
    }),
    EditorView.updateListener.of((update) => {
      if (!update.view.hasFocus) return;
      let group = positions.get(session);
      if (!group) {
        group = new Map();
        positions.set(session, group);
      }
      group.set(viewId, { fileId, position: update.state.selection.main.head });
    }),
    autocompletion({
      activateOnTyping: true,
      activateOnTypingDelay: 150,
      override: [
        async (context) => {
          const file = session
              .snapshot()
              .objects.find((item) => item.id === fileId),
            metadata = readIdeFile(file);
          if (!file || !metadata || !session.editable) return null;
          const client = ideLanguageClient(session, metadata.projectId);
          if (!client.snapshot().enabled) return null;
          const before = context.matchBefore(/[\p{L}\p{N}_$]*$/u);
          if (!context.explicit && (!before || before.from === before.to))
            return null;
          try {
            const response = await client.query({
              action: "completions",
              fileId,
              position: context.pos,
            });
            if (context.aborted || response.result.kind !== "completions")
              return null;
            const source = response.snapshot.files.find(
              (item) => item.id === fileId,
            )!;
            return {
              from: before?.from ?? context.pos,
              options: response.result.entries.map((entry): Completion => ({
                label: entry.name,
                type: completionType(entry.kind),
                detail: entry.detail,
                apply(view, completion, from, to) {
                  if (
                    !session.editable ||
                    !ideLanguageSnapshotCurrent(session, response.snapshot) ||
                    view.state.doc.toString() !== source.text
                  )
                    return;
                  view.dispatch({
                    changes: {
                      from: entry.start ?? from,
                      to:
                        entry.start === undefined
                          ? to
                          : entry.start + (entry.length ?? 0),
                      insert: entry.name,
                    },
                    annotations: [],
                    userEvent: "input.complete",
                  });
                },
              })),
            };
          } catch {
            return null;
          }
        },
      ],
    }),
  ];
}
