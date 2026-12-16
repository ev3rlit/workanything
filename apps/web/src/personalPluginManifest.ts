import { valid, rcompare } from "semver";
import { manifestPorts } from "@workanything/ade-sdk";
import { validate as validatePatch, type Operation } from "fast-json-patch";
import { validateJsonSchema } from "./jsonSchemaValidation";

export type PluginManifest = {
  id: string;
  title: string;
  version: string;
  packageVersion: string;
  hostApiVersion: number;
  schemaVersion: number;
  permissions: string[];
  fields: { key: string; type: string; label?: string; required?: boolean }[];
  dataSchema: unknown;
  defaults?: Record<string, unknown>;
  renderer?: { kind: "iframe"; entry: string };
  assets: {
    path: string;
    mime: string;
    bytes: number;
    sha256: string;
    base64?: string;
  }[];
  migrations?: { from: number; to: number; patch: Operation[] }[];
  [key: string]: unknown;
};
export type PersonalPluginRecord = {
  manifest: PluginManifest;
  package: PluginManifest;
  enabled: boolean;
  installed: boolean;
  owner: string;
  order: number;
};
export const plain = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
export const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
export function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (plain(value))
    return `{${Object.keys(value)
      .sort()
      .map((key) => JSON.stringify(key) + ":" + stable(value[key]))
      .join(",")}}`;
  return JSON.stringify(value);
}
export function pluginPayload(data: Record<string, unknown>) {
  const result = copy(data);
  delete result.pluginId;
  delete result.pluginVersion;
  if (
    plain(result.review) &&
    result.review.namespace === "workanything.review.v1"
  )
    delete result.review;
  return result;
}
export function packageRecords(records: PersonalPluginRecord[]) {
  const sorted = [...records].sort(
      (a, b) =>
        a.manifest.id.localeCompare(b.manifest.id) ||
        rcompare(a.manifest.packageVersion, b.manifest.packageVersion) ||
        (a.manifest.packageVersion < b.manifest.packageVersion
          ? 1
          : a.manifest.packageVersion > b.manifest.packageVersion
            ? -1
            : 0),
    ),
    seen = new Set<string>();
  return sorted.map((record) => {
    const active = record.enabled && record.installed,
      recommended = active && !seen.has(record.manifest.id);
    if (active) seen.add(record.manifest.id);
    return {
      ...record.manifest,
      enabled: record.enabled,
      installed: record.installed,
      owner: record.owner,
      recommended,
    };
  });
}
export function packageFor(
  records: PersonalPluginRecord[],
  object: {
    kind: string;
    contentVersion: number;
    data: Record<string, unknown>;
  },
) {
  const id = object.kind.startsWith("plugin:") ? object.kind.slice(7) : "";
  if (
    !id ||
    (object.data.pluginVersion !== undefined &&
      typeof object.data.pluginVersion !== "string")
  )
    return undefined;
  const record =
    typeof object.data.pluginVersion === "string"
      ? records.find(
          (value) =>
            value.manifest.id === id &&
            value.manifest.packageVersion === object.data.pluginVersion,
        )
      : [...records]
          .sort((a, b) => a.order - b.order)
          .find(
            (value) =>
              value.manifest.id === id &&
              value.manifest.schemaVersion === object.contentVersion,
          );
  return record?.installed &&
    record.enabled &&
    record.manifest.schemaVersion === object.contentVersion &&
    record.manifest.hostApiVersion === 1
    ? record
    : undefined;
}
export async function checkPluginData(
  manifest: PluginManifest,
  data: Record<string, unknown>,
) {
  const result = await validateJsonSchema(
    manifest.dataSchema,
    pluginPayload(data),
  );
  if (!result.valid)
    throw new Error(
      `PLUGIN_SCHEMA · ${result.errors
        .slice(0, 3)
        .map((error) => `${error.path}: ${error.message}`)
        .join(" · ")}`,
    );
}
function inspectSchema(value: unknown, depth = 0) {
  if (depth > 64) throw new Error("PLUGIN_SCHEMA · schema 중첩 제한 초과");
  if (Array.isArray(value)) {
    value.forEach((item) => inspectSchema(item, depth + 1));
    return;
  }
  if (!plain(value)) return;
  if (
    "$id" in value ||
    "$dynamicRef" in value ||
    ("$ref" in value &&
      (typeof value.$ref !== "string" || !value.$ref.startsWith("#")))
  )
    throw new Error("PLUGIN_SCHEMA · schema는 로컬 $ref만 사용할 수 있습니다");
  Object.values(value).forEach((item) => inspectSchema(item, depth + 1));
}
function claimsReview(
  value: unknown,
  root: unknown,
  depth = 0,
  seen = new Set<unknown>(),
): boolean {
  if (!plain(value) || depth > 64 || seen.has(value)) return false;
  seen.add(value);
  if (
    (plain(value.properties) && "review" in value.properties) ||
    (Array.isArray(value.required) && value.required.includes("review"))
  )
    return true;
  if (typeof value.$ref === "string" && value.$ref.startsWith("#")) {
    let target: unknown = root;
    for (const part of value.$ref.slice(2).split("/")) {
      if (!plain(target)) {
        target = undefined;
        break;
      }
      target = target[part.replaceAll("~1", "/").replaceAll("~0", "~")];
    }
    if (claimsReview(target, root, depth + 1, seen)) return true;
  }
  return (
    ["allOf", "anyOf", "oneOf"].some(
      (key) =>
        Array.isArray(value[key]) &&
        (value[key] as unknown[]).some((item) =>
          claimsReview(item, root, depth + 1, seen),
        ),
    ) ||
    ["if", "then", "else", "not"].some((key) =>
      claimsReview(value[key], root, depth + 1, seen),
    )
  );
}
export function base64Bytes(bytes: Uint8Array) {
  let value = "";
  for (let i = 0; i < bytes.length; i += 8192)
    value += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(value);
}
export async function normalizePersonalPlugin(
  input: unknown,
): Promise<{ manifest: PluginManifest; package: PluginManifest }> {
  if (!plain(input))
    throw new Error("PLUGIN_MANIFEST · manifest는 JSON 객체여야 합니다");
  const value = copy(input);
  for (const key of ["enabled", "installed", "owner", "recommended"])
    delete value[key];
  if (
    typeof value.id !== "string" ||
    !value.id.includes(".") ||
    value.id.split(".").some((part) => !part) ||
    value.id.length > 120 ||
    !/^[A-Za-z0-9._-]+$/.test(value.id)
  )
    throw new Error(
      "PLUGIN_MANIFEST · plugin id는 점이 있는 영문·숫자·._- 1~120자입니다",
    );
  const version = value.packageVersion ?? value.version;
  if (
    typeof version !== "string" ||
    version.length > 128 ||
    version.trim() !== version ||
    /^[v=]/.test(version) ||
    !valid(version) ||
    (value.packageVersion !== undefined &&
      value.version !== undefined &&
      value.packageVersion !== value.version)
  )
    throw new Error(
      "PLUGIN_VERSION · packageVersion은 같은 semantic version이어야 합니다",
    );
  if (
    (Object.hasOwn(value, "hostApiVersion")
      ? value.hostApiVersion
      : Object.hasOwn(value, "hostAPIVersion")
        ? value.hostAPIVersion
        : 1) !== 1
  )
    throw new Error(
      "PLUGIN_HOST_API · 이 패키지는 host API 1과 호환되지 않습니다",
    );
  if (
    !Number.isInteger(value.schemaVersion) ||
    Number(value.schemaVersion) < 1 ||
    Number(value.schemaVersion) > 100000
  )
    throw new Error("PLUGIN_SCHEMA · content schemaVersion은 1~100000입니다");
  value.packageVersion = version;
  value.version = version;
  value.hostApiVersion = 1;
  delete value.hostAPIVersion;
  if (!Object.hasOwn(value, "title")) value.title = value.id;
  if (
    typeof value.title !== "string" ||
    !value.title ||
    new TextEncoder().encode(value.title).length > 200
  )
    throw new Error("PLUGIN_MANIFEST · 확장 title 형식 오류");
  if (!Object.hasOwn(value, "fields")) value.fields = [];
  if (
    !Array.isArray(value.fields) ||
    value.fields.length > 128 ||
    (value.assets !== undefined && !Array.isArray(value.assets)) ||
    (value.migrations !== undefined &&
      (!Array.isArray(value.migrations) || value.migrations.length > 64))
  )
    throw new Error(
      "PLUGIN_MANIFEST · fields/assets/migrations는 제한된 배열이어야 합니다",
    );
  const properties: Record<string, unknown> = {},
    required: string[] = [];
  for (const field of value.fields) {
    if (
      !plain(field) ||
      typeof field.key !== "string" ||
      !field.key ||
      new TextEncoder().encode(field.key).length > 128 ||
      ["pluginId", "pluginVersion", "review"].includes(field.key) ||
      Object.hasOwn(properties, field.key) ||
      ![
        "string",
        "number",
        "integer",
        "boolean",
        "color",
        "object",
        "array",
      ].includes(String(field.type))
    )
      throw new Error(
        "PLUGIN_SCHEMA · 중복 또는 예약된 확장 필드이거나 지원하지 않는 type입니다",
      );
    Object.defineProperty(properties, field.key, {
      value: { type: field.type === "color" ? "string" : field.type },
      enumerable: true,
    });
    if (field.required === true) required.push(field.key);
  }
  if (!Object.hasOwn(value, "dataSchema"))
    value.dataSchema = { type: "object", properties, required };
  if (typeof value.dataSchema !== "boolean" && !plain(value.dataSchema))
    throw Error(
      "PLUGIN_SCHEMA · dataSchema는 object 또는 boolean이어야 합니다",
    );
  if (
    new TextEncoder().encode(JSON.stringify(value.dataSchema)).length >
    128 * 1024
  )
    throw new Error("PLUGIN_SCHEMA · dataSchema는 최대128KiB입니다");
  inspectSchema(value.dataSchema);
  if (
    claimsReview(value.dataSchema, value.dataSchema) ||
    (plain(value.defaults) && "review" in value.defaults)
  )
    throw new Error("PLUGIN_SCHEMA · review는 공통 주석·투표 예약 필드입니다");
  await validateJsonSchema(value.dataSchema, {}); // Compilation is bounded in the existing worker; a required-field failure is valid here.
  if (!Object.hasOwn(value, "permissions")) value.permissions = [];
  if (
    !Array.isArray(value.permissions) ||
    value.permissions.some(
      (permission) =>
        !["document.read", "document.write"].includes(String(permission)),
    )
  )
    throw new Error(
      "PLUGIN_PERMISSION · document.read/write만 요청할 수 있습니다",
    );
  if (Object.hasOwn(value, "channels")) {
    const schema = manifestPorts(value.channels);
    if (
      !value.renderer ||
      !value.permissions.includes("document.read") ||
      ([...Object.values(schema.inputs), ...Object.values(schema.outputs)].some(
        (p) => p.mode === "command",
      ) &&
        !value.permissions.includes("document.write"))
    )
      throw Error(
        "PLUGIN_PERMISSION · 채널에는 렌더러와 읽기 권한, 명령에는 쓰기 권한이 필요합니다.",
      );
  }
  const assets: PluginManifest["assets"] = [],
    metadata: PluginManifest["assets"] = [],
    names = new Set<string>();
  let total = 0;
  for (const raw of (value.assets ?? []) as unknown[]) {
    if (
      !plain(raw) ||
      typeof raw.path !== "string" ||
      !raw.path ||
      new TextEncoder().encode(raw.path).length > 256 ||
      raw.path.includes("\\") ||
      raw.path
        .split("/")
        .some((part) => !part || part === "." || part === "..") ||
      names.has(raw.path)
    )
      throw new Error(
        "PLUGIN_ASSET · 자산 path는 중복 없는 상대 경로여야 합니다",
      );
    names.add(raw.path);
    const mime = raw.mime ?? "application/octet-stream";
    if (typeof mime !== "string" || new TextEncoder().encode(mime).length > 100)
      throw new Error("PLUGIN_ASSET · MIME 형식 오류");
    let bytes: Uint8Array;
    try {
      bytes =
        typeof raw.text === "string"
          ? new TextEncoder().encode(raw.text)
          : Uint8Array.from(atob(String(raw.base64)), (character) =>
              character.charCodeAt(0),
            );
    } catch {
      throw new Error("PLUGIN_ASSET · 자산 text 또는 base64가 필요합니다");
    }
    total += bytes.length;
    if (
      bytes.length > 1024 * 1024 ||
      total > 8 * 1024 * 1024 ||
      assets.length >= 32
    )
      throw new Error("PLUGIN_ASSET · 파일당1MiB·패키지8MiB·32개 이내입니다");
    const sha256 = [
      ...new Uint8Array(
        await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>),
      ),
    ]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    if (raw.sha256 !== undefined && raw.sha256 !== sha256)
      throw new Error("PLUGIN_ASSET_HASH · 자산 checksum이 일치하지 않습니다");
    const entry = { path: raw.path, mime, bytes: bytes.length, sha256 };
    metadata.push(entry);
    assets.push({ ...entry, base64: base64Bytes(bytes) });
  }
  assets.sort((a, b) => a.path.localeCompare(b.path));
  metadata.sort((a, b) => a.path.localeCompare(b.path));
  value.assets = metadata;
  const renderer = value.renderer;
  if (
    renderer !== undefined &&
    (!plain(renderer) ||
      renderer.kind !== "iframe" ||
      !assets.some(
        (asset) => asset.path === renderer.entry && asset.mime === "text/html",
      ))
  )
    throw new Error(
      "PLUGIN_RENDERER · iframe entry는 패키지 text/html 자산이어야 합니다",
    );
  const starts = new Set<number>();
  for (const raw of (value.migrations ?? []) as unknown[]) {
    if (
      !plain(raw) ||
      !Number.isInteger(raw.from) ||
      !Number.isInteger(raw.to) ||
      Number(raw.from) < 1 ||
      Number(raw.to) < 1 ||
      Number(raw.from) > 100000 ||
      Number(raw.to) > 100000 ||
      raw.from === raw.to ||
      starts.has(Number(raw.from)) ||
      !Array.isArray(raw.patch) ||
      raw.patch.length > 100 ||
      validatePatch(raw.patch as Operation[])
    )
      throw new Error(
        "PLUGIN_MIGRATION · migration 버전/경로 또는 RFC6902 patch 형식 오류",
      );
    starts.add(Number(raw.from));
  }
  if (new TextEncoder().encode(JSON.stringify(value)).length > 512 * 1024)
    throw new Error("PLUGIN_MANIFEST · metadata는 최대512KiB입니다");
  const manifest = value as PluginManifest;
  if (manifest.defaults !== undefined) {
    if (!plain(manifest.defaults))
      throw new Error("PLUGIN_SCHEMA · defaults는 JSON object여야 합니다");
    await checkPluginData(manifest, manifest.defaults);
  }
  return { manifest, package: { ...copy(manifest), assets } };
}
