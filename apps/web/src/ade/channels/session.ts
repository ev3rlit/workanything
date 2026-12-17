import {
  ChannelHost,
  validateLinks,
  wireKey,
} from "@workanything/ade-sdk/host";
import {
  ChannelError,
  type Definition,
  type Link,
} from "@workanything/ade-sdk";
import type { CanvasObject, DocumentSession } from "../../document";
import {
  ade,
  assertExecution,
  canonical,
  commit,
  configure,
  current,
  writable,
} from "../model";
import { customSource, levelRun } from "../levels/source";
import { referenceIndex } from "../versions";
import { builtIn, cable, channel, parameters, type Pair } from "./contracts";
import { replaceLink } from "./editLink";
import { spec } from "../generator/spec";
import type { ToolSpec } from "@workanything/ade-sdk/tool";
import { LocalNode, empty, type Snapshot } from "./local";
const sessions = new WeakMap<DocumentSession, CanvasChannels>();
export function channels(session: DocumentSession) {
  let graph = sessions.get(session);
  if (!graph) {
    graph = new CanvasChannels(session);
    sessions.set(session, graph);
  }
  return graph;
}
const singleInput = (item: CanvasObject) => ade(item)?.tool === "metric";
export class CanvasChannels {
  readonly host: ChannelHost;
  private objects = new Map<string, CanvasObject>();
  private links: Link[] = [];
  private local = new Map<string, LocalNode>();
  private approvals = new Set<string>();
  private extensions = new Map<string, string>();
  private watchers = new Map<string, Set<() => void>>();
  private snapshots = new Map<string, Snapshot>();
  private unsubscribe: () => void;
  private disposed = false;
  private lastObjects?: CanvasObject[];
  private lastRole = "";
  private busy = false;
  private repeat = false;
  constructor(readonly session: DocumentSession) {
    this.host = new ChannelHost({
      allow: (link) => this.authorize(link),
      onError: () => console.error("ADE channel callback failed"),
    });
    this.unsubscribe = session.subscribe(this.sync);
    session.doc.once("destroy", this.dispose);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.resume);
      document.defaultView?.addEventListener("pageshow", this.resume);
    }
    this.sync();
  }
  private resume = () => {
    if (!document.hidden) this.host.refresh();
  };
  read = (id: string) => this.snapshots.get(id) ?? empty;
  watch = (id: string, fn: () => void) => {
    const group = this.watchers.get(id) ?? new Set();
    group.add(fn);
    this.watchers.set(id, group);
    return () => {
      group.delete(fn);
      if (!group.size) this.watchers.delete(id);
    };
  };
  private changed = (id: string, value?: Snapshot) => {
    if (value) this.snapshots.set(id, value);
    else this.snapshots.delete(id);
    for (const fn of this.watchers.get(id) ?? []) fn();
  };
  list = () => this.links;
  private extensionKey(w: Link) {
    return canonical([
      wireKey(w),
      this.session.auth.user.id,
      this.extensions.get(w.source),
      this.extensions.get(w.target),
    ]);
  }
  private isolated(id: string) {
    const kind = this.objects.get(id)?.kind;
    return (
      kind === "html" ||
      !!kind?.startsWith("plugin:") ||
      customSource(ade(this.objects.get(id)))
    );
  }
  involvesExtension(w: Link) {
    return [w.source, w.target].some((id) => this.isolated(id));
  }
  // A data review never grants a write command, even if it shares both endpoints.
  reviewInputs(id: string) {
    return this.links.filter(
      (link) =>
        link.target === id &&
        link.mode !== "command" &&
        this.involvesExtension(link),
    );
  }
  isGranted(w: Link) {
    return this.approvals.has(this.extensionKey(w));
  }
  grant(w: Link, allow: boolean) {
    if (allow) {
      assertExecution(this.session, w.id);
      const saved = channel(current(this.session, w.id));
      if (!saved || wireKey(saved) !== wireKey(w) || !this.involvesExtension(w))
        throw Error("연결이 바뀌었습니다.");
      for (const id of [w.source, w.target])
        if (this.isolated(id) && !this.extensions.has(id))
          throw Error(
            this.objects.get(id)?.kind === "html"
              ? "HTML을 먼저 실행하세요."
              : "확장을 먼저 활성화하세요.",
          );
      this.approvals.add(this.extensionKey(w));
    } else this.approvals.delete(this.extensionKey(w));
    this.host.refresh();
  }
  extension(id: string, version: string, schema: Definition) {
    if (!this.isolated(id) || this.extensions.has(id))
      throw new ChannelError("DENIED");
    this.extensions.set(id, version);
    const endpoint = this.host.mount(id, schema);
    return {
      ...endpoint,
      dispose: () => {
        for (const w of this.links)
          if (w.source === id || w.target === id)
            this.approvals.delete(this.extensionKey(w));
        this.extensions.delete(id);
        endpoint.dispose();
      },
    };
  }
  private authorize(link: Link) {
    const a = this.objects.get(link.source),
      b = this.objects.get(link.target);
    const connection = this.session.snapshot().connection;
    if (
      connection === "denied" ||
      (!this.session.personal && connection !== "online") ||
      !a ||
      !b ||
      !this.objects.has(link.id)
    )
      return false;
    if (
      link.mode === "command" &&
      (this.session.viewOnly ||
        !this.session.editable ||
        a.data.locked ||
        b.data.locked)
    )
      return false;
    if (
      singleInput(b) &&
      this.links.some((w) => w.target === link.target && w.id !== link.id)
    )
      return false;
    if (
      this.involvesExtension(link) &&
      (this.session.viewOnly || !this.session.editable || !this.isGranted(link))
    )
      return false;
    return true;
  }
  sync = () => {
    if (this.busy) {
      this.repeat = true;
      return;
    }
    if (this.disposed) return;
    const state = this.session.snapshot();
    const role = canonical([
      state.connection,
      this.session.viewOnly,
      this.session.editable,
      this.session.auth.user.id,
    ]);
    if (this.lastObjects === state.objects && role === this.lastRole) return;
    this.busy = true;
    try {
      if (role !== this.lastRole) this.approvals.clear();
      this.lastObjects = state.objects;
      this.lastRole = role;
      const previous = this.objects;
      this.objects = referenceIndex(state.objects);
      // Replacing or removing a running source ends its local run grant,
      // even if a later undo brings back identical text.
      const replaced = new Set<string>();
      for (const [id, old] of previous) {
        const next = this.objects.get(id);
        if (next === old || !customSource(ade(old))) continue;
        if (
          !customSource(ade(next)) ||
          canonical(ade(next)?.levelSource) !== canonical(ade(old)?.levelSource)
        ) {
          replaced.add(id);
          const run = levelRun(this.session, id);
          if (run.read().source) run.set("");
        }
      }
      for (const id of this.extensions.keys()) {
        const item = this.objects.get(id);
        if (
          (item?.kind === "html" &&
            (item.text !== previous.get(id)?.text || item.data.locked)) ||
          replaced.has(id) ||
          (customSource(ade(item)) && item?.data.locked)
        ) {
          for (const w of this.links)
            if (w.source === id || w.target === id)
              this.approvals.delete(this.extensionKey(w));
        }
      }
      this.links = state.objects.flatMap((o) => {
        const route = channel(o);
        return route ? [route] : [];
      });
      const activeKeys = new Set(
        this.links
          .filter(
            (w) =>
              this.involvesExtension(w) &&
              this.objects.has(w.id) &&
              this.objects.has(w.source) &&
              this.objects.has(w.target),
          )
          .map((w) => this.extensionKey(w)),
      );
      for (const key of this.approvals)
        if (!activeKeys.has(key)) this.approvals.delete(key);
      this.host.configure(this.links.length <= 4096 ? this.links : []);
      const present = new Set<string>();
      const linked = new Set(this.links.flatMap((w) => [w.source, w.target]));
      const studySources = new Map<string, Set<string>>();
      for (const o of this.objects.values()) {
        const { study, toId, fromId } = o.data;
        if (
          o.kind !== "connector" ||
          typeof study !== "string" ||
          study !== toId ||
          typeof fromId !== "string"
        )
          continue;
        if (!studySources.has(study)) studySources.set(study, new Set());
        studySources.get(study)!.add(fromId);
      }
      for (const o of this.objects.values()) {
        const tool = ade(o)?.tool;
        if (
          ![
            "architecture",
            "scenario",
            "laboratory",
            "model",
            "generator",
            "parameter",
            "formula",
            "math",
            "metric",
            "planning",
            "decision",
            "profiler",
          ].includes(tool ?? "") &&
          !(
            (["table", "database", "request"].includes(o.kind) ||
              tool === "record") &&
            linked.has(o.id)
          )
        )
          continue;
        present.add(o.id);
        const generator = tool === "generator" ? spec(ade(o)) : undefined;
        const sourceId = String(ade(o)?.sourceId ?? "");
        const source =
          generator ||
          (tool === "laboratory" && studySources.get(o.id)?.has(sourceId))
            ? this.objects.get(sourceId)
            : undefined;
        const key = canonical(
          tool === "laboratory"
            ? [
                ade(o),
                source?.id,
                source?.text,
                source?.data.table,
                source?.data.snapshot,
              ]
            : generator
              ? [ade(o), source?.data.table]
              : o.kind === "table"
                ? o.data.table
                : o.kind === "database"
                  ? o.data.snapshot
                  : o.kind === "request"
                    ? (o.data.request as { snapshots?: unknown })?.snapshots
                    : tool === "record"
                      ? [
                          ade(o)?.measurements,
                          ade(o)?.runId,
                          ade(o)?.status,
                          ade(o)?.runId ? o.text : null,
                        ]
                      : ade(o),
        );
        const existing = this.local.get(o.id);
        if (
          existing &&
          existing.type === (tool ?? o.kind) &&
          existing.key === key
        )
          continue;
        if (
          existing &&
          existing.type === tool &&
          ((tool === "scenario" && existing.scenario === ade(o)?.scenario) ||
            tool === "laboratory" ||
            tool === "parameter" ||
            tool === "formula" ||
            tool === "math" ||
            tool === "planning" ||
            tool === "decision" ||
            tool === "profiler" ||
            ((tool === "model" || tool === "architecture") &&
              existing.view === !!ade(o)?.viewer) ||
            (generator && existing.recipe === generator.kind))
        ) {
          existing.key = key;
          existing.configure(o, source);
          continue;
        }
        existing?.dispose();
        this.local.delete(o.id);
        const schema = builtIn(o);
        if (!schema) continue;
        const node = new LocalNode(
          this,
          o,
          this.host.mount(o.id, schema),
          key,
          this.changed,
        );
        this.local.set(o.id, node);
        node.configure(o, source);
      }
      for (const [id, n] of this.local)
        if (!present.has(id)) {
          n.dispose();
          this.local.delete(id);
        }
    } finally {
      this.busy = false;
      if (this.repeat) {
        this.repeat = false;
        this.sync();
      }
    }
  };
  geometry(
    id: string,
    values?: { triangles: number; vertices: number; bones: number },
  ) {
    this.local.get(id)?.geometry(values);
  }
  ports(id: string) {
    const o = this.objects.get(id);
    if (!o) return;
    return this.host.ports(id) ?? builtIn(o);
  }
  parameter(id: string, n: number, preview: boolean) {
    // Editing a document parameter is still allowed with cached editor rights.
    // No route delivers values or invokes an extension while disconnected.
    const source = writable(this.session, id);
    const d = ade(source),
      node = this.local.get(id);
    if (d?.tool !== "parameter" || !node) throw new ChannelError("CLOSED");
    const parsed = parameters.safeParse({ ...d, value: n });
    if (!parsed.success)
      throw new ChannelError("BAD_VALUE", "값의 범위와 간격을 확인하세요.");
    const p = parsed.data;
    if (preview) {
      node.value(p.value);
      return;
    }
    if (d.value !== n)
      commit(this.session, [], () => configure(this.session, id, { value: n }));
    node.value(p.value);
    node.endpoint.publish("change", p.value);
  }
  previewFloor(id: string, draft?: import("../architecture/plan").Plan) {
    if (draft) assertExecution(this.session, id);
    const node = this.local.get(id);
    if (node?.type === "architecture" && !node.view) node.plan(draft);
  }
  previewTool(id: string, value?: ToolSpec) {
    if (value) assertExecution(this.session, id);
    const node = this.local.get(id);
    if (node?.type === "generator" && (!value || node.recipe === value.kind))
      node.generate(value);
  }
  restorePreview(id: string) {
    const item = this.objects.get(id);
    if (item && ade(item)?.tool === "parameter")
      this.local.get(id)?.configure(item);
  }
  connect(
    source: string,
    target: string,
    p: Pick<Pair, "input" | "output">,
    replace?: Link,
  ) {
    const a = assertExecution(this.session, source),
      b = assertExecution(this.session, target);
    if (!this.objects.has(a.id) || !this.objects.has(b.id))
      throw Error("공개할 수 있는 오브젝트를 선택하세요.");
    const wire = cable(
      a,
      b,
      p.output,
      p.input,
      this.ports(source),
      this.ports(target),
    );
    if (replace) wire.id = replace.id;
    const route = channel(wire)!;
    const other = this.links.filter((w) => w.id !== replace?.id);
    if (
      other.some(
        (w) => w.target === target && (singleInput(b) || w.input === p.input),
      )
    )
      throw Error(
        "이 입력은 이미 연결되어 있습니다. 기존 연결을 선택해 바꾸세요.",
      );
    if (validateLinks([...other, route]).cycles.has(route.id))
      throw Error("출력이 다시 입력으로 돌아가는 연결입니다.");
    if (replace) replaceLink(this.session, replace, wire);
    else commit(this.session, [wire]);
    return route;
  }
  remove(id: string) {
    if (!channel(writable(this.session, id)))
      throw Error("연결선이 변경되었습니다.");
    commit(this.session, [], () => {
      this.session.objects.delete(id);
    });
  }
  dispose = () => {
    if (this.disposed) return;
    this.disposed = true;
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.resume);
      document.defaultView?.removeEventListener("pageshow", this.resume);
    }
    this.unsubscribe();
    this.approvals.clear();
    for (const node of this.local.values()) node.dispose();
    this.local.clear();
    this.host.dispose();
    this.watchers.clear();
    this.snapshots.clear();
    this.extensions.clear();
    this.session.doc.off("destroy", this.dispose);
    sessions.delete(this.session);
  };
}
