import { serialize } from "./values.js";
import { readTool, type ToolSpec } from "./tool.js";
export const categories = [
  "object",
  "agent",
  "skill",
  "template",
  "workflow",
  "renderer",
  "inspector",
  "integration",
  "domain",
] as const;
export type Category = (typeof categories)[number];
export type NativeComponent =
  | { kind: "object"; tool: ToolSpec }
  | {
      kind: "agent";
      role: string;
      instructions: string;
      criteria: string;
      skills: string;
    }
  | { kind: "skill"; markdown: string }
  | {
      kind: "template";
      formula: string;
      from: number;
      to: number;
      count: number;
    }
  | {
      kind: "workflow";
      program: {
        namespace: "workanything.ade.program.v1";
        root: string;
        nodes: readonly unknown[];
        wires: readonly unknown[];
      };
    };
export type Component =
  | NativeComponent
  | { kind: "renderer"; color: string; limit: number }
  | { kind: "inspector"; min: number; max: number; step: number }
  | { kind: "integration"; scale: number; offset: number }
  | { kind: "domain"; items: { title: string; component: NativeComponent }[] };
export type Edition = {
  namespace: "workanything.ade.pack.v1";
  id: string;
  version: string;
  title: string;
  component: Component;
};
/** Build inert JSON only. The receiving app validates every component, its
 * semantic version, its graph and its capabilities before installation. */
export function definePackage(input: Omit<Edition, "namespace">): Edition {
  const { id, title, version, component } = input;
  if (
    !/^[a-z][a-z0-9_-]*(?:\.[a-z0-9_-]+)+$/.test(id) ||
    id.length > 96 ||
    !title.trim() ||
    new TextEncoder().encode(title).length > 180 ||
    !/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[A-Za-z0-9.-]+)?(?:\+[A-Za-z0-9.-]+)?$/.test(
      version,
    ) ||
    version.length > 80 ||
    !categories.includes(component.kind)
  )
    throw Error("INVALID_PACKAGE");
  if (component.kind === "object") readTool(component.tool);
  if (
    component.kind === "domain" &&
    (!component.items.length ||
      component.items.length > 12 ||
      component.items.some(
        (o) =>
          !["object", "agent", "skill", "template", "workflow"].includes(
            o.component.kind,
          ),
      ))
  )
    throw Error("INVALID_PACK");
  const value: Edition = {
    namespace: "workanything.ade.pack.v1",
    id,
    version,
    title: title.trim(),
    component,
  };
  return JSON.parse(serialize(value)) as Edition;
}

export type Publication = Readonly<{ edition: Edition; digest: string }>;
/** Portable JSON accepted by the shelf. SHA-256 is for integrity only.
 * Authentication and consent must be handled separately by the host. */
export async function packageFile(
  input: Omit<Edition, "namespace">,
): Promise<Publication> {
  const edition = definePackage(input);
  const bytes = new TextEncoder().encode(
    JSON.stringify(edition, (_key, item) =>
      item && typeof item === "object" && !Array.isArray(item)
        ? Object.fromEntries(
            Object.keys(item)
              .sort()
              .map((key) => [key, item[key]]),
          )
        : item,
    ),
  );
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  const digest = Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return { edition, digest };
}
