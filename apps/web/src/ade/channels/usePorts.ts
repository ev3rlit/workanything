import { useEffect, useRef } from "react";
import type { Change, Definition, Endpoint } from "@workanything/ade-sdk";
import { channels } from "./session";
import type { SurfaceProps } from "../types";

/** Bind renderer-owned ports only for the lifetime of the active view. */
export function usePorts<D extends Definition>(
  { active, object, session }: SurfaceProps,
  ports: D,
  attach?: (endpoint: Endpoint<D>) => void | (() => void),
) {
  const graph = channels(session);
  const ref = useRef<Endpoint<D> | null>(null);
  const listen = useRef(attach);
  listen.current = attach;
  useEffect(() => {
    if (!active) return;
    const endpoint = graph.host.mount(object.id, ports);
    ref.current = endpoint;
    const release = listen.current?.(endpoint);
    return () => {
      ref.current = null;
      release?.();
      endpoint.dispose();
    };
  }, [active, graph, object.id, ports]);
  return ref;
}
export function reading(change?: Change<number>) {
  return change?.status === "connected" ? change.packet?.value : undefined;
}
