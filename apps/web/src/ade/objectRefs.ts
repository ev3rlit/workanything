// Only rewrite live object references. Never walk through archived inputs,
// file contents, receipts or user-authored strings that happen to be IDs.
type Data = Record<string, unknown>;
const record = (v: unknown): v is Data =>
  !!v && typeof v === "object" && !Array.isArray(v);
type IDs = ReadonlyMap<string, string>;
function remap(data: Data, ids: IDs, fields: string[]) {
  const result = { ...data };
  for (const key of fields) {
    const value = data[key];
    if (typeof value === "string" && ids.has(value))
      result[key] = ids.get(value);
  }
  return result;
}
function mapList(list: unknown[], transform: (value: Data) => Data) {
  return list.map((v) => (record(v) ? transform(v) : v));
}

export function adeReferences(
  value: unknown,
  ids: IDs,
  copy: boolean,
): unknown {
  if (!record(value) || value.namespace !== "workanything.ade.v1") return value;
  const next = remap(value, ids, [
    "sourceId",
    "entryId",
    "modelId",
    "gameId",
    "targetId",
    "originalId",
    "checkpointId",
    "experimentId",
    "argument",
    "baselineId",
    "responseId",
    "bodyId",
    "copyId",
  ]);
  if (copy) delete next.runs;
  if (next.tool === "planning") {
    if (record(next.api)) next.api = remap(next.api, ids, ["request"]);
    if (Array.isArray(next.requirements))
      next.requirements = mapList(next.requirements, (v) => {
        const row = { ...v };
        for (const key of ["screens", "code", "tests", "history"]) {
          if (Array.isArray(v[key]))
            row[key] = v[key].map((id) =>
              typeof id === "string" ? (ids.get(id) ?? id) : id,
            );
        }
        return row;
      });
    for (const key of ["mind", "flow", "architecture"])
      if (Array.isArray(next[key]))
        next[key] = mapList(next[key], (v) => remap(v, ids, ["resource"]));
  }
  if (next.tool === "math" && Array.isArray(next.papers))
    next.papers = mapList(next.papers, (v) =>
      Array.isArray(v.studies)
        ? {
            ...v,
            studies: v.studies.map((id) =>
              typeof id === "string" ? (ids.get(id) ?? id) : id,
            ),
          }
        : v,
    );
  if (next.tool === "math" && Array.isArray(next.proofTerms))
    next.proofTerms = mapList(next.proofTerms, (v) =>
      remap(v, ids, ["attachment"]),
    );
  if (next.tool === "application" && record(next.output)) {
    const output = next.output;
    if (Array.isArray(output.ids))
      next.output = {
        ...output,
        ids: output.ids.map((v) =>
          typeof v === "string" ? (ids.get(v) ?? v) : v,
        ),
      };
    if (copy) delete next.digest;
  }
  if (Array.isArray(next.sourceVersions))
    next.sourceVersions = mapList(next.sourceVersions, (v) =>
      remap(v, ids, ["objectId"]),
    );
  if (record(next.check))
    next.check = remap(next.check, ids, ["subject", "baseline"]);
  if (next.tool === "workflow") {
    if (record(next.config))
      next.config = remap(next.config, ids, ["responseId"]);
    const p = next.definition;
    if (
      record(p) &&
      p.namespace === "workanything.ade.program.v1" &&
      Array.isArray(p.nodes) &&
      Array.isArray(p.wires)
    ) {
      next.definition = {
        ...remap(p, ids, ["root"]),
        nodes: mapList(p.nodes, (n) => {
          const mapped = remap(n, ids, ["id"]);
          if (record(n.params))
            mapped.params = remap(n.params, ids, ["responseId"]);
          return mapped;
        }),
        wires: mapList(p.wires, (w) => remap(w, ids, ["id", "from", "to"])),
      };
    }
  }
  return next;
}

export function compositionReferences(value: unknown, ids: IDs) {
  if (!record(value) || !Array.isArray(value.origins)) return value;
  return {
    ...remap(value, ids, ["sourceId"]),
    origins: mapList(value.origins, (v) => remap(v, ids, ["id"])),
  };
}
