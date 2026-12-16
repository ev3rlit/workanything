import {
  ChannelError,
  definePorts,
  matches,
  type Change,
  type CommandContext,
  type Definition,
  type Endpoint,
  type Link,
  type Port,
  type RequestOptions,
  type Status,
} from "./index.js";
import { encoded, pair } from "./values.js";
import { validateLinks, wireKey, isId } from "./routes.js";
export { validateLinks, wireKey } from "./routes.js";

// Timer callbacks can be deferred across sleep, a background tab or a long
// subscriber. Check both clocks at delivery, even before the timer can fire.
// Wall time covers sleep, monotonic time protects against clock rollback.
type Deadline = { wall: number; monotonic: number };
const deadline = (ms: number) => ({
  wall: Date.now() + ms,
  monotonic: performance.now() + ms,
});
const elapsed = (end: Deadline) =>
  Date.now() >= end.wall || performance.now() >= end.monotonic;

type Message = {
  raw: string;
  decoded?: WeakMap<Port, string | null>;
  sequence: number;
  time: number;
  stream: string;
  stale: boolean;
  expires?: Deadline;
  timer?: ReturnType<typeof setTimeout>;
};
function stale(message: Message) {
  if (message.expires && elapsed(message.expires)) message.stale = true;
  return message.stale;
}
// A state must have the same status in the cable inspector and in subscribers.
// Validate at most once per receiving schema, then clone each listener's packet.
function received(message: Message, input: Port) {
  const decoded = (message.decoded ??= new WeakMap<Port, string | null>());
  let value = decoded.get(input);
  if (value === undefined) {
    try {
      value = encoded(input.data, JSON.parse(message.raw));
    } catch {
      value = null;
    }
    decoded.set(input, value);
  }
  return value;
}
type Listener = (change: Change<unknown>) => void;
type Handler = (value: unknown, ctx: CommandContext) => unknown;
type Node = {
  id: string;
  stream: string;
  ports: Definition;
  latest: Map<string, Message>;
  handlers: Map<string, Handler>;
  subscriptions: Map<string, Set<Listener>>;
  sequence: number;
  window: number;
  count: number;
};
type Route = {
  link: Link;
  key: string;
  source?: Node;
  target?: Node;
  status: Status;
  handler?: Handler;
};
type Pending = { route: Route; controller: AbortController; end: Deadline };
/** A delivery notification intentionally carries no payload, timestamp or actor. */
export type Activity = "state" | "event" | "request" | "reply";
type ActivityListener = (kind: Activity) => void;
export type HostOptions = {
  /** Called again on every delivery and immediately before a command may commit. */
  allow: (link: Link) => boolean;
  onError?: (error: unknown) => void;
};
export class ChannelHost {
  private readonly nodes = new Map<string, Node>();
  private links = validateLinks([]);
  private routes = new Map<string, Route>();
  private incoming = new Map<string, Route>();
  private outgoing = new Map<string, Route[]>();
  private readonly pending = new Map<string, Pending>();
  private readonly processed = new Map<string, number>();
  private readonly observers = new Set<() => void>();
  private readonly activityListeners = new Map<string, Set<ActivityListener>>();
  private readonly queue: (() => void)[] = [];
  private draining = false;
  private closed = false;
  private revision = 0;
  private generation = 0;
  constructor(private readonly options: HostOptions) {}
  private assertOpen() {
    if (this.closed) throw new ChannelError("CLOSED");
  }
  private current(node: Node) {
    return !this.closed && this.nodes.get(node.id) === node;
  }
  private assertNode(node: Node) {
    if (!this.current(node)) throw new ChannelError("CLOSED");
  }
  private safe(callback: () => void) {
    try {
      callback();
    } catch (e) {
      try {
        this.options.onError?.(e);
      } catch {
        /* Isolate diagnostics too. */
      }
    }
  }
  private enqueue(callback: () => void) {
    this.queue.push(callback);
    this.drain();
  }
  /** Schedule the entire fan-out first, including a state becoming connected.
   * A listener may publish immediately, but cannot overtake its siblings. */
  private batch(callback: () => void) {
    const outer = !this.draining;
    this.draining = true;
    try {
      callback();
    } finally {
      if (outer) {
        this.draining = false;
        this.drain();
      }
    }
  }
  private drain() {
    if (this.draining) return;
    this.draining = true;
    try {
      for (let i = 0; i < this.queue.length; i++) {
        if (i >= 16384) {
          this.safe(() => {
            throw new ChannelError("LIMIT");
          });
          break;
        }
        this.safe(this.queue[i]);
      }
    } finally {
      this.queue.length = 0;
      this.draining = false;
    }
  }
  private changed() {
    this.revision++;
    for (const fn of [...this.observers]) this.safe(fn);
  }
  subscribe = (callback: () => void) => {
    this.assertOpen();
    this.observers.add(callback);
    return () => {
      this.observers.delete(callback);
    };
  };
  snapshot = () => this.revision;
  /** Host-local only. A subscription never reads retained state, replays an
   * event or mounts an endpoint. Use the ordinary channel to read a value. */
  watchActivity(id: string, listener: ActivityListener) {
    this.assertOpen();
    const group = this.activityListeners.get(id) ?? new Set<ActivityListener>();
    group.add(listener);
    this.activityListeners.set(id, group);
    return () => {
      group.delete(listener);
      if (!group.size && this.activityListeners.get(id) === group)
        this.activityListeners.delete(id);
    };
  }
  private activity(route: Route, kind: Activity) {
    const group = this.activityListeners.get(route.link.id);
    if (!group?.size) return;
    for (const callback of [...group]) {
      if (
        this.closed ||
        this.routes.get(route.link.id) !== route ||
        !this.allowed(route.link)
      )
        return;
      if (group.has(callback)) this.safe(() => callback(kind));
    }
  }
  status(id: string): Status {
    if (this.closed) return "closed";
    const route = this.routes.get(id);
    if (!route) return "unlinked";
    if (route.status === "connected" && route.link.mode === "state") {
      const message = route.source?.latest.get(route.link.output);
      if (message && stale(message)) return "stale";
    }
    return route.status;
  }
  /** Reports capabilities, never retained payloads or handler functions. */
  ports(id: string) {
    return this.nodes.get(id)?.ports;
  }
  get size() {
    return {
      objects: this.nodes.size,
      connections: this.routes.size,
      inFlight: this.pending.size,
    };
  }
  configure(links: readonly Link[]) {
    this.assertOpen();
    this.links = validateLinks(links);
    this.refresh();
  }
  private allowed(link: Link) {
    try {
      return this.options.allow(link) === true;
    } catch {
      return false;
    }
  }
  private statusFor(link: Link, source?: Node, target?: Node): Status {
    if (this.links.conflicts.has(pair(link.target, link.input)))
      return "conflict";
    if (this.links.cycles.has(link.id)) return "cycle";
    if (!this.allowed(link)) return "denied";
    if (!source || !target) return "waiting";
    const out = source.ports.outputs[link.output],
      input = target.ports.inputs[link.input];
    if (
      !out ||
      !matches(out, input) ||
      out.contract !== link.contract ||
      out.mode !== link.mode
    )
      return "incompatible";
    if (out.mode === "command" && !source.handlers.has(link.output))
      return "waiting";
    if (out.mode === "state") {
      const message = source.latest.get(link.output);
      if (!message) return "waiting";
      if (stale(message)) return "stale";
      if (received(message, input) === null) return "invalid";
    }
    return "connected";
  }
  refresh() {
    if (this.closed) return;
    this.batch(() => this.reconcile());
  }
  private reconcile() {
    const before = this.incoming;
    const incoming = new Map<string, Route>(),
      outgoing = new Map<string, Route[]>(),
      routes = new Map<string, Route>();
    let changed = false;
    for (const link of this.links.valid) {
      const source = this.nodes.get(link.source),
        target = this.nodes.get(link.target);
      const key = wireKey(link),
        status = this.statusFor(link, source, target),
        handler = source?.handlers.get(link.output);
      const old = this.routes.get(link.id);
      const route =
        old &&
        old.source === source &&
        old.target === target &&
        old.key === key &&
        old.status === status &&
        old.handler === handler
          ? old
          : { link, source, target, key, status, handler };
      if (route !== old) changed = true;
      const output = pair(link.source, link.output);
      incoming.set(pair(link.target, link.input), route);
      if (!outgoing.has(output)) outgoing.set(output, []);
      outgoing.get(output)!.push(route);
      routes.set(link.id, route);
    }
    changed ||= routes.size !== this.routes.size;
    this.incoming = incoming;
    this.routes = routes;
    this.outgoing = outgoing;
    for (const { route, controller, end } of [...this.pending.values()]) {
      if (routes.get(route.link.id) !== route)
        controller.abort(new ChannelError("DENIED"));
      else if (elapsed(end)) controller.abort(new ChannelError("TIMEOUT"));
    }
    for (const [key, old] of before)
      if (!incoming.has(key) && old.target)
        this.notify(old.target, old.link.input, "unlinked");
    for (const [key, route] of incoming)
      if (route !== before.get(key) && route.target) {
        const { link, target, source, status } = route;
        this.notify(
          target,
          link.input,
          status,
          status === "connected" ? source?.latest.get(link.output) : undefined,
          route,
        );
      }
    if (changed) this.enqueue(() => this.changed());
  }
  private notify(
    node: Node,
    input: string,
    status: Status,
    message?: Message,
    route?: Route,
    only?: Listener,
  ) {
    const group = node.subscriptions.get(input);
    if (!group?.size) return;
    const listeners = only ? [only] : [...group];
    this.enqueue(() => {
      let delivered = false;
      for (const callback of listeners) {
        if (!this.current(node) || !group.has(callback)) continue;
        if (route && this.incoming.get(pair(node.id, input)) !== route)
          continue;
        if (!route && this.incoming.has(pair(node.id, input))) continue;
        if (!route || status !== "connected" || !message) {
          this.safe(() => callback({ status }));
          continue;
        }
        if (!this.allowed(route.link) || stale(message)) {
          this.refresh();
          break;
        }
        try {
          const raw = received(message, node.ports.inputs[input]);
          if (raw === null) throw new ChannelError("BAD_VALUE");
          const value = JSON.parse(raw);
          const { sequence, time, stream } = message;
          delivered = true;
          this.safe(() =>
            callback({
              status,
              packet: {
                value,
                sequence,
                time,
                stream,
                ...(message.expires ? { expiresAt: message.expires.wall } : {}),
              },
            }),
          );
        } catch {
          this.safe(() => callback({ status: "invalid" }));
        }
      }
      if (delivered && !only && route && route.link.mode !== "command")
        this.activity(route, route.link.mode);
    });
  }
  private checkRate(n: Node) {
    const now = Date.now();
    if (now - n.window >= 1000 || now < n.window) {
      n.window = now;
      n.count = 0;
    }
    if (++n.count > 1200) throw new ChannelError("LIMIT");
  }
  private publish(node: Node, name: string, value: unknown) {
    this.assertNode(node);
    this.checkRate(node);
    const port = node.ports.outputs[name];
    if (!Object.hasOwn(node.ports.outputs, name) || port.mode === "command")
      throw new ChannelError("BAD_PORT");
    const msg: Message = {
      raw: encoded(port.data, value),
      sequence: ++node.sequence,
      stream: node.stream,
      time: Date.now(),
      stale: false,
    };
    const prior = node.latest.get(name);
    if (port.mode === "state") {
      clearTimeout(prior?.timer);
      node.latest.set(name, msg);
      if (port.ttlMs) {
        msg.expires = deadline(port.ttlMs);
        msg.timer = setTimeout(() => {
          if (this.current(node) && node.latest.get(name) === msg) {
            msg.stale = true;
            this.refresh();
          }
        }, port.ttlMs);
      }
    }
    this.batch(() => {
      const routes = this.outgoing.get(pair(node.id, name)) ?? [];
      if (
        routes.some((r) => r.status !== this.statusFor(r.link, node, r.target))
      )
        this.refresh();
      for (const route of routes) {
        const active = this.routes.get(route.link.id);
        if (
          active?.target &&
          active.status === "connected" &&
          (active === route || port.mode === "event")
        ) {
          this.notify(
            active.target,
            active.link.input,
            "connected",
            msg,
            active,
          );
        }
      }
    });
  }
  private listen(node: Node, name: string, listener: Listener) {
    this.assertNode(node);
    if (!Object.hasOwn(node.ports.inputs, name))
      throw new ChannelError("BAD_PORT");
    const group = node.subscriptions.get(name) ?? new Set<Listener>();
    if (group.size >= 128) throw new ChannelError("LIMIT");
    group.add(listener);
    node.subscriptions.set(name, group);
    const route = this.incoming.get(pair(node.id, name));
    const status = route
      ? this.statusFor(route.link, route.source, node)
      : "unlinked";
    if (route && route.status !== status) this.refresh();
    else
      this.notify(
        node,
        name,
        status,
        status === "connected"
          ? route?.source?.latest.get(route.link.output)
          : undefined,
        route,
        listener,
      );
    return () => {
      group.delete(listener);
    };
  }
  private async issue(
    node: Node,
    name: string,
    value: unknown,
    opts: RequestOptions = {},
  ) {
    this.assertNode(node);
    this.checkRate(node);
    const port = node.ports.inputs[name];
    if (!Object.hasOwn(node.ports.inputs, name) || port.mode !== "command")
      throw new ChannelError("BAD_PORT");
    const route = this.incoming.get(pair(node.id, name));
    if (
      !route ||
      !route.source ||
      !route.handler ||
      route.status !== "connected"
    )
      throw new ChannelError(
        route?.status === "denied" ? "DENIED" : "NOT_CONNECTED",
      );
    const { link, handler, source } = route;
    const output = source.ports.outputs[link.output];
    const id = opts.id ?? crypto.randomUUID(),
      duration = opts.timeoutMs ?? 5000;
    if (
      !isId(id) ||
      !Number.isInteger(duration) ||
      duration < 1 ||
      duration > 60000
    )
      throw new ChannelError("BAD_VALUE");
    const key = JSON.stringify([node.stream, route.key, id]);
    if (this.processed.has(key) || this.pending.has(key))
      throw new ChannelError("DUPLICATE");
    if (this.pending.size >= 128) throw new ChannelError("LIMIT");
    if (opts.signal?.aborted) throw new ChannelError("CANCELLED");
    const end = deadline(duration);
    const request = JSON.parse(
      encoded(output.data, JSON.parse(encoded(port.data, value))),
    );
    if (opts.signal?.aborted) throw new ChannelError("CANCELLED");
    const controller = new AbortController(),
      { signal } = controller;
    const assertCurrent = () => {
      if (!signal.aborted && elapsed(end))
        controller.abort(new ChannelError("TIMEOUT"));
      if (signal.aborted) throw signal.reason;
      if (
        this.closed ||
        this.routes.get(link.id) !== route ||
        !this.allowed(link)
      )
        throw new ChannelError("DENIED");
    };
    assertCurrent();
    this.pending.set(key, { route, controller, end });
    this.processed.set(key, Date.now());
    if (this.processed.size > 4096)
      this.processed.delete(this.processed.keys().next().value!);
    const cancel = () => controller.abort(new ChannelError("CANCELLED"));
    opts.signal?.addEventListener("abort", cancel, { once: true });
    const timer = setTimeout(
      () => controller.abort(new ChannelError("TIMEOUT")),
      duration,
    );
    const cancelled = new Promise<never>((_, reject) =>
      signal.addEventListener("abort", () => reject(signal.reason), {
        once: true,
      }),
    );
    try {
      const run = Promise.resolve().then(() => {
        assertCurrent();
        this.activity(route, "request");
        assertCurrent();
        return handler(
          request,
          Object.freeze({ id, deadline: end.wall, signal, assertCurrent }),
        );
      });
      const result = await Promise.race([run, cancelled]);
      assertCurrent();
      const reply = JSON.parse(
        encoded(port.reply!, JSON.parse(encoded(output.reply!, result))),
      );
      assertCurrent();
      this.activity(route, "reply");
      assertCurrent();
      return reply;
    } catch (e) {
      if (e instanceof ChannelError) throw e;
      this.safe(() => {
        throw e;
      });
      throw new ChannelError("HANDLER_FAILED");
    } finally {
      this.pending.delete(key);
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", cancel);
      if (!signal.aborted) controller.abort(new ChannelError("CLOSED"));
    }
  }
  mount<D extends Definition>(id: string, ports: D): Endpoint<D> {
    this.assertOpen();
    if (!isId(id) || this.nodes.has(id)) throw new ChannelError("DUPLICATE");
    if (this.nodes.size >= 5000) throw new ChannelError("LIMIT");
    const node: Node = {
      id,
      stream: String(++this.generation),
      ports: definePorts(ports),
      handlers: new Map(),
      subscriptions: new Map(),
      latest: new Map(),
      sequence: 0,
      window: 0,
      count: 0,
    };
    this.nodes.set(id, node);
    this.refresh();
    this.changed();
    const endpoint = {
      publish: (name: string, value: unknown) =>
        this.publish(node, name, value),
      clear: (name: string) => {
        this.assertNode(node);
        if (node.ports.outputs[name]?.mode !== "state")
          throw new ChannelError("BAD_PORT");
        clearTimeout(node.latest.get(name)?.timer);
        node.latest.delete(name);
        this.refresh();
      },
      subscribe: (name: string, listener: Listener) =>
        this.listen(node, name, listener),
      request: (name: string, value: unknown, opts?: RequestOptions) =>
        this.issue(node, name, value, opts),
      handle: (name: string, handler: Handler) => {
        this.assertNode(node);
        if (
          node.ports.outputs[name]?.mode !== "command" ||
          typeof handler !== "function"
        )
          throw new ChannelError("BAD_PORT");
        if (node.handlers.has(name)) throw new ChannelError("DUPLICATE");
        node.handlers.set(name, handler);
        this.refresh();
        return () => {
          if (node.handlers.get(name) === handler) {
            node.handlers.delete(name);
            this.refresh();
          }
        };
      },
      dispose: () => {
        if (this.current(node)) {
          this.release(node);
          this.refresh();
          this.changed();
        }
      },
    };
    return Object.freeze(endpoint) as Endpoint<D>;
  }
  private release(node: Node) {
    this.nodes.delete(node.id);
    for (const value of node.latest.values()) clearTimeout(value.timer);
    node.latest.clear();
    node.handlers.clear();
    for (const set of node.subscriptions.values())
      for (const callback of [...set])
        this.safe(() => callback({ status: "closed" }));
    node.subscriptions.clear();
  }
  dispose() {
    if (this.closed) return;
    this.closed = true;
    for (const entry of this.pending.values())
      entry.controller.abort(new ChannelError("CLOSED"));
    this.pending.clear();
    this.processed.clear();
    for (const node of [...this.nodes.values()]) this.release(node);
    this.incoming.clear();
    this.outgoing.clear();
    this.routes.clear();
    this.activityListeners.clear();
    this.changed();
    this.observers.clear();
  }
}
