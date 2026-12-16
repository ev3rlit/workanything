/** Browser extension authoring. No imports from the host or access to its document. */
import {
  manifestPorts,
  standard,
  type ChannelManifest,
  type Change,
  type CommandContext,
  type DataOf,
  type Definition,
  type Keys,
  type ReplyOf,
  type StandardPort,
} from "./index.js";

type PortMap<T> = {
  [K in keyof T]: T[K] extends StandardPort ? (typeof standard)[T[K]] : never;
};
export type ObjectPorts<C extends ChannelManifest> = Definition<
  PortMap<NonNullable<C["inputs"]>>,
  PortMap<NonNullable<C["outputs"]>>
>;
export type RendererChannels<D extends Definition> = Readonly<{
  /** Effective motion reduction on this device. No settings or project data. */
  motion: Readonly<{
    getSnapshot(): boolean;
    subscribe(listener: () => void): () => void;
  }>;
  publish<K extends Keys<D["outputs"], "state" | "event">>(
    name: K,
    value: DataOf<D["outputs"][K]>,
  ): Promise<void>;
  clear<K extends Keys<D["outputs"], "state">>(name: K): Promise<void>;
  subscribe<K extends keyof D["inputs"] & string>(
    name: K,
    callback: (change: Change<DataOf<D["inputs"][K]>>) => void,
  ): () => void;
  request<K extends Keys<D["inputs"], "command">>(
    name: K,
    value: DataOf<D["inputs"][K]>,
    options?: { id?: string; signal?: AbortSignal; timeoutMs?: number },
  ): Promise<ReplyOf<D["inputs"][K]>>;
  handle<K extends Keys<D["outputs"], "command">>(
    name: K,
    handler: (
      value: DataOf<D["outputs"][K]>,
      ctx: CommandContext,
    ) => ReplyOf<D["outputs"][K]> | Promise<ReplyOf<D["outputs"][K]>>,
  ): Promise<() => Promise<void>>;
}>;
/** Channel-only API exposed in an explicitly running HTML object with a declaration. */
export type HtmlApi<C extends ChannelManifest> = Readonly<{
  apiVersion: 1;
  channels: RendererChannels<ObjectPorts<C>>;
}>;
export function channelScript<const C extends ChannelManifest>(channels: C) {
  manifestPorts(channels);
  const json = JSON.stringify(channels).replaceAll("<", "\\u003c");
  if (new TextEncoder().encode(json).length > 8192)
    throw Error("MANIFEST_LIMIT");
  return '<script type="application/wa-channels">' + json + "</script>";
}
export type ObjectSnapshot<Data> = {
  object: { id: string; title: string; data: Data };
  revision: string;
  editing: boolean;
  readOnly: boolean;
  hostApiVersion: 1;
};
export type RendererApi<Data, C extends ChannelManifest> = Readonly<{
  apiVersion: 1;
  ready: Promise<ObjectSnapshot<Data>>;
  read(): Promise<ObjectSnapshot<Data>>;
  onState(callback: (snapshot: ObjectSnapshot<Data>) => void): () => void;
  patch(
    changes: Partial<Data>,
    expectedRevision: string,
  ): Promise<Pick<ObjectSnapshot<Data>, "object" | "revision">>;
  asset(path: string): Promise<{ path: string; mime: string; dataUrl: string }>;
  channels: RendererChannels<ObjectPorts<C>>;
}>;
export type Field = {
  key: string;
  type:
    "string" | "color" | "integer" | "number" | "boolean" | "array" | "object";
  label?: string;
  required?: boolean;
};
type FieldData<F extends Field> = F["type"] extends "number" | "integer"
  ? number
  : F["type"] extends "boolean"
    ? boolean
    : F["type"] extends "object"
      ? Record<string, unknown>
      : F["type"] extends "array"
        ? unknown[]
        : string;
export type FieldsData<F extends readonly Field[]> = {
  -readonly [K in F[number] as K["key"]]: FieldData<K>;
};
export type ObjectSpec<
  F extends readonly Field[],
  C extends ChannelManifest,
> = {
  id: string;
  title: string;
  packageVersion: string;
  schemaVersion: number;
  fields: F;
  defaults: FieldsData<F>;
  permissions: readonly ("document.read" | "document.write")[];
  channels: C;
  html: string;
  dataSchema?: Record<string, unknown>;
  migrations?: readonly {
    from: number;
    to: number;
    patch: readonly Record<string, unknown>[];
  }[];
};
/** Returns a JSON package. Installation still validates the package, schema and all assets. */
export function defineObject<
  const F extends readonly Field[],
  const C extends ChannelManifest,
>(spec: ObjectSpec<F, C>) {
  const { html, ...manifest } = spec;
  manifestPorts(spec.channels);
  if (
    !spec.permissions.includes("document.read") ||
    !Number.isSafeInteger(spec.schemaVersion) ||
    spec.schemaVersion < 1 ||
    !/^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)+$/.test(spec.id) ||
    !html.trim() ||
    new TextEncoder().encode(html).length > 1048576
  )
    throw Error("INVALID_OBJECT");
  const keys = new Set<string>();
  for (const f of spec.fields) {
    if (
      !f.key ||
      [
        "pluginId",
        "pluginVersion",
        "review",
        "__proto__",
        "prototype",
        "constructor",
      ].includes(f.key) ||
      keys.has(f.key) ||
      !Object.hasOwn(spec.defaults, f.key)
    )
      throw Error("INVALID_FIELD");
    keys.add(f.key);
  }
  if (Object.keys(spec.defaults).some((k) => !keys.has(k)))
    throw Error("INVALID_FIELD");
  if (
    [spec.channels.inputs, spec.channels.outputs].some((set) =>
      Object.values(set ?? {}).includes("setNumber"),
    ) &&
    !spec.permissions.includes("document.write")
  )
    throw Error("COMMAND_PERMISSION");
  return {
    ...manifest,
    hostApiVersion: 1,
    renderer: { kind: "iframe" as const, entry: "index.html" },
    assets: [{ path: "index.html", mime: "text/html", text: html }],
  };
}
