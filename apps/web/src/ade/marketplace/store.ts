import { defineObject } from "@workanything/ade-sdk/object";
import type { Edition, NativeComponent } from "@workanything/ade-sdk/catalog";
import { api } from "../../api";
import type { CanvasObject, DocumentSession, ObjectData } from "../../document";
import {
  ade,
  assertExecution,
  block,
  canonical,
  commit,
  configure,
  link,
  nextPosition,
  record,
  sha256,
} from "../model";
import { referenceIndex, versions, fingerprint } from "../versions";
import { cable } from "../channels/contracts";
import {
  key,
  isNative,
  parseEdition,
  readPublication,
  type Published,
} from "./catalog";
import renderer from "./renderer.html?raw";

export type Shelf = Published & {
  enabled: boolean;
  installed: boolean;
  owner: string;
};
export function packageManifest(entry: Edition) {
  const { component } = entry;
  const host = {
    id: entry.id,
    title: entry.title,
    packageVersion: entry.version,
    schemaVersion: 1,
    hostApiVersion: 1,
    adePack: entry,
  };
  if (isNative(component) || component.kind === "domain")
    return {
      ...host,
      objectTypes: [],
      fields: [],
      defaults: {},
      permissions: ["document.read"],
      assets: [],
    };
  return {
    ...defineObject({
      ...host,
      fields: [{ key: "spec", type: "object", required: true }],
      defaults: { spec: component },
      dataSchema: {
        type: "object",
        additionalProperties: false,
        required: ["spec"],
        properties: { spec: { const: component } },
      },
      permissions:
        component.kind === "inspector"
          ? ["document.read", "document.write"]
          : ["document.read"],
      channels: {
        version: 1,
        inputs:
          component.kind === "inspector"
            ? { value: "number", apply: "setNumber" }
            : { value: "number" },
        outputs: component.kind === "integration" ? { result: "number" } : {},
      },
      html: renderer,
    }),
    adePack: entry,
  };
}
// An unrelated plugin may also carry adePack metadata. Only offer its actions when
// the capabilities, code and defaults match our declarative package exactly.
export async function matchesFactory(
  row: Record<string, unknown>,
  edition: Edition,
) {
  const expected: Record<string, unknown> = packageManifest(edition);
  const fields = [
    "id",
    "packageVersion",
    "title",
    "hostApiVersion",
    "schemaVersion",
    "fields",
    "permissions",
    "channels",
    "defaults",
    "renderer",
    "adePack",
  ];
  if (expected.renderer) fields.push("dataSchema");
  if (
    fields.some((k) => canonical(expected[k]) !== canonical(row[k])) ||
    canonical(row.migrations ?? []) !== "[]"
  )
    return false;
  const assets = expected.renderer
    ? [
        {
          path: "index.html",
          mime: "text/html",
          bytes: new TextEncoder().encode(renderer).byteLength,
          sha256: await sha256(renderer),
        },
      ]
    : [];
  return canonical(row.assets) === canonical(assets);
}
export async function inventory(session: DocumentSession) {
  const result = await api<{
    packages: (Record<string, unknown> & {
      installed: boolean;
      enabled: boolean;
      owner: string;
    })[];
  }>("/plugins", session.auth.token);
  const rows: Shelf[] = [];
  for (const row of result.packages ?? []) {
    if (!row.adePack) continue;
    try {
      const edition = parseEdition(row.adePack);
      if (!(await matchesFactory(row, edition))) continue;
      const digest = await sha256(canonical(edition));
      rows.push({
        edition,
        digest,
        enabled: !!row.enabled,
        installed: !!row.installed,
        owner: row.owner,
      });
    } catch {
      /* Unknown future versions are retained and visible in the general plugin manager. */
    }
  }
  return rows;
}
export function publishedCards(objects: CanvasObject[], scope: string) {
  return [...referenceIndex(objects).values()].flatMap((o) => {
    const data = ade(o);
    if (data?.kind !== "publication" || data.sourceId !== scope) return [];
    const item = data.publication as Published | undefined;
    try {
      if (
        !item ||
        typeof item.digest !== "string" ||
        !/^[\da-f]{64}$/.test(item.digest)
      )
        return [];
      const edition = parseEdition(item.edition);
      if (canonical(edition) !== canonical(item.edition)) return [];
      return [{ ...item, edition, origin: o }];
    } catch {
      return [];
    }
  });
}
export async function share(
  session: DocumentSession,
  origin: CanvasObject,
  item: Published,
  sources: CanvasObject[],
) {
  const entry = await readPublication(item);
  const refs = await versions(sources);
  const live = assertExecution(session, origin.id);
  const objects = session.snapshot().objects,
    index = referenceIndex(objects);
  if (
    !index.has(live.id) ||
    sources.some(
      (o) =>
        !index.has(o.id) || fingerprint(index.get(o.id)!) !== fingerprint(o),
    )
  )
    throw Error("배포할 원본이 변경되었습니다.");
  if (
    publishedCards(objects, live.id).some(
      (o) => key(o.edition) === key(entry.edition),
    )
  )
    throw Error("이미 게시한 버전입니다. 새 버전을 지정하세요.");
  const cards = record(
    session,
    live,
    entry.edition.title + " · " + entry.edition.version,
    key(entry.edition),
    {
      kind: "publication",
      publication: entry,
      inHistory: true,
      sourceVersions: refs,
    },
    sources,
  );
  commit(session, cards);
}
function assertScope(session: DocumentSession, origin: CanvasObject) {
  const current = assertExecution(session, origin.id);
  if (
    ade(current)?.tool !== "marketplace" ||
    !referenceIndex(session.snapshot().objects).has(origin.id)
  )
    throw Error("보관함 권한을 확인하세요.");
}
export async function install(
  session: DocumentSession,
  origin: CanvasObject,
  selected: Published,
) {
  const entry = await readPublication({
    edition: selected.edition,
    digest: selected.digest,
  });
  assertScope(session, origin);
  await api(
    "/plugins",
    session.auth.token,
    "POST",
    packageManifest(entry.edition),
  );
  window.dispatchEvent(new Event("workanything:plugins-changed"));
}
export async function uninstall(
  session: DocumentSession,
  origin: CanvasObject,
  item: Shelf,
) {
  assertScope(session, origin);
  if (item.owner !== session.auth.user.id) throw Error("제거 권한이 없습니다.");
  const { id, version } = item.edition;
  await api(
    "/plugins/" +
      encodeURIComponent(id) +
      "/versions/" +
      encodeURIComponent(version),
    session.auth.token,
    "DELETE",
  );
  window.dispatchEvent(new Event("workanything:plugins-changed"));
}

function nativeObjects(
  origin: CanvasObject,
  current: CanvasObject[],
  component: NativeComponent,
  title: string,
  stamp: ObjectData,
) {
  const position = nextPosition(origin, current, 640, 510);
  const { x, y, z } = position;
  switch (component.kind) {
    case "object":
      return [
        block(
          "generator",
          x,
          y,
          z,
          { recipe: component.tool, edition: stamp },
          title,
        ),
      ];
    case "agent": {
      const { role, criteria, skills, instructions } = component;
      return [
        block(
          "agent",
          x,
          y,
          z,
          { role, criteria, skills, instructions, edition: stamp },
          title,
        ),
      ];
    }
    case "skill": {
      const o = block(
        "record",
        x,
        y,
        z,
        { kind: "skill", edition: stamp },
        title,
      );
      o.text = component.markdown;
      return [o];
    }
    case "template": {
      const input = block(
        "parameter",
        x,
        y,
        z,
        { edition: stamp, min: 0, max: 5, step: 0.05, value: 1 },
        "a",
      );
      const { formula, from, to, count } = component;
      const p = nextPosition(input, current, 260, 132);
      const fn = block(
        "formula",
        p.x,
        p.y,
        z + 1,
        { formula, from, to, count, edition: stamp },
        title,
      );
      const q = nextPosition(fn, current, 400, 264);
      const graph = block(
        "metric",
        q.x,
        q.y,
        z + 2,
        { edition: stamp },
        title + " · 그래프",
      );
      return [
        input,
        fn,
        graph,
        cable(input, fn, "value", "a"),
        cable(fn, graph, "samples", "series"),
      ];
    }
    case "workflow": {
      const definition = component.program;
      return [
        block("workflow", x, y, z, { definition, edition: stamp }, title),
      ];
    }
  }
}
export async function useEdition(
  session: DocumentSession,
  object: CanvasObject,
  selected: Published,
  agentId?: string,
) {
  const { digest, edition } = await readPublication({
    edition: selected.edition,
    digest: selected.digest,
  });
  const actor = session.auth.user.id;
  const available = (await inventory(session)).find(
    (o) => o.installed && o.enabled && o.digest === digest,
  );
  assertScope(session, object);
  if (!available || actor !== session.auth.user.id)
    throw Error("이 버전을 다시 설치하거나 활성화하세요.");
  const current = session.snapshot().objects;
  const { component: c, id, version, title } = edition;
  const stamp = { id, version, digest, category: c.kind };
  if (c.kind === "skill" && agentId) {
    const agent = assertExecution(session, agentId);
    const settings = ade(agent);
    if (settings?.tool !== "agent" || !referenceIndex(current).has(agentId))
      throw Error("대상 에이전트를 확인하세요.");
    const text = [settings.instructions, c.markdown]
      .filter(Boolean)
      .join("\n\n");
    if (text.length > 4000)
      throw Error("지침은 4,000자까지 추가할 수 있습니다.");
    const note = nativeObjects(object, current, c, title, stamp)[0];
    commit(session, [note, link(note, agent, "reference")], () =>
      configure(session, agentId, { instructions: text }),
    );
    return [agent];
  }
  let created: CanvasObject[] = [];
  if (isNative(c)) created = nativeObjects(object, current, c, title, stamp);
  else if (c.kind === "domain") {
    for (const part of c.items)
      created.push(
        ...nativeObjects(
          object,
          [...current, ...created],
          part.component,
          part.title,
          stamp,
        ),
      );
  } else {
    const p = nextPosition(object, current, 330, 154);
    created = [
      {
        id: crypto.randomUUID(),
        kind: "plugin:" + id,
        title,
        ...p,
        width: 330,
        height: 154,
        color: "#ffffff",
        contentVersion: 1,
        text: "",
        data: { pluginId: id, pluginVersion: version, spec: c },
      },
    ];
  }
  commit(session, created);
  return created.filter((o) => o.kind !== "connector");
}
