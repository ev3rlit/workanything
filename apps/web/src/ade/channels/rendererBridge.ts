import {
  ChannelError,
  manifestPorts,
  validPortName,
  type Change,
  type CommandContext,
} from "@workanything/ade-sdk";
import type { DocumentSession } from "../../document";
import { motionReduced, watchMotion } from "../../preferences";
import { channels } from "./session";

type Package = {
  id: string;
  packageVersion: string;
  permissions?: string[];
  channels?: unknown;
};
type Pending = {
  name: string;
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
};
export function rendererBridge(
  session: DocumentSession,
  id: string,
  plugin: Package,
  post: (message: object) => void,
  readOnly: () => boolean,
) {
  const def = manifestPorts(plugin.channels);
  const granted = (permission: string) =>
    plugin.permissions?.includes(permission);
  if (!granted("document.read")) throw new ChannelError("DENIED");
  const model = channels(session);
  const endpoint = model.extension(
    id,
    JSON.stringify([plugin.id, plugin.packageVersion, plugin.channels]),
    def,
  );
  const outgoing = new Map<string, AbortController>(),
    incoming = new Map<string, Pending>();
  const handlers = new Map<string, () => void>();
  const recent = new Map<string, object>();
  let closed = false;
  const send = (message: object) => {
    if (!closed) post(message);
  };
  // Expose only the effective motion preference, without revealing its source
  // or treating the renderer as a reader of the device settings store.
  const publishMotion = () =>
    send({ method: "channel.motion", reduced: motionReduced() });
  let unwatchMotion: (() => void) | undefined;
  for (const [name, { mode }] of Object.entries(def.inputs))
    endpoint.subscribe(name, (change: Change<unknown>) => {
      const message = { method: "channel.delivery", mode, name, change };
      if (mode !== "event" || !change.packet) recent.set(name, message);
      send(message);
    });
  function invoke(name: string, value: unknown, ctx: CommandContext) {
    ctx.assertCurrent();
    if (readOnly() || closed) throw new ChannelError("DENIED");
    const callId = crypto.randomUUID();
    return new Promise<unknown>((resolve, reject) => {
      const abort = () => {
        if (!incoming.delete(callId)) return;
        send({ method: "channel.cancel", callId });
        reject(new ChannelError("CANCELLED"));
      };
      ctx.signal.addEventListener("abort", abort, { once: true });
      incoming.set(callId, { name, resolve, reject });
      send({
        method: "channel.invoke",
        name,
        value,
        id: ctx.id,
        deadline: ctx.deadline,
        callId,
      });
    });
  }
  return {
    ready() {
      if (closed) return;
      unwatchMotion ??= watchMotion(publishMotion);
      publishMotion();
      for (const message of recent.values()) send(message);
    },
    async receive(message: Record<string, unknown>) {
      if (closed) throw new ChannelError("CLOSED");
      const { method, name, value, callId } = message;
      if (method === "channel.abort" && typeof callId === "string") {
        outgoing.get(callId)?.abort();
        return;
      }
      if (!validPortName(name)) throw new ChannelError("BAD_PORT");
      if (method === "channel.publish") return endpoint.publish(name, value);
      if (method === "channel.clear") return endpoint.clear(name);
      if (!granted("document.write")) throw new ChannelError("DENIED");
      if (method === "channel.handle") {
        if (handlers.has(name)) throw new ChannelError("DUPLICATE");
        const stop = endpoint.handle(name, (value, ctx) =>
          invoke(name, value, ctx),
        );
        handlers.set(name, stop);
        return;
      }
      if (method === "channel.unhandle") {
        handlers.get(name)?.();
        handlers.delete(name);
        return;
      }
      if (typeof callId !== "string" || !callId || callId.length > 128)
        throw new ChannelError("BAD_VALUE");
      if (method === "channel.reply") {
        const job = incoming.get(callId);
        if (!job || job.name !== name) throw new ChannelError("CANCELLED");
        incoming.delete(callId);
        if (readOnly()) job.reject(new ChannelError("DENIED"));
        else if (message.success === true) job.resolve(value);
        else job.reject(new ChannelError("HANDLER_FAILED"));
        return;
      }
      if (method !== "channel.request" || readOnly())
        throw new ChannelError("DENIED");
      if (outgoing.has(callId)) throw new ChannelError("DUPLICATE");
      const timeoutMs = message.timeoutMs ?? 4000;
      if (
        typeof timeoutMs !== "number" ||
        timeoutMs > 4500 ||
        (message.id !== undefined && typeof message.id !== "string")
      )
        throw new ChannelError("BAD_VALUE");
      const controller = new AbortController();
      outgoing.set(callId, controller);
      try {
        return await endpoint.request(name, value, {
          id: message.id,
          timeoutMs,
          signal: controller.signal,
        });
      } finally {
        outgoing.delete(callId);
      }
    },
    dispose() {
      if (closed) return;
      closed = true;
      unwatchMotion?.();
      for (const controller of outgoing.values()) controller.abort();
      endpoint.dispose();
      for (const job of incoming.values())
        job.reject(new ChannelError("CLOSED"));
      incoming.clear();
      outgoing.clear();
      handlers.clear();
      recent.clear();
    },
  };
}
