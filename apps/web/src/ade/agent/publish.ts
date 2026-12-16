import type { DocumentSession } from "../../document";
import { referenceIndex } from "../access";
import {
  ade,
  assertExecution,
  block,
  canonical,
  checkSize,
  commit,
  configure,
  nextPosition,
} from "../model";
import { cable, channel } from "../channels/contracts";
import { fields } from "./fields";
import { approvedResult } from "./output";

// A user gesture publishes exactly one verified value and wires a separate meter.
// It never grants a command or runs the producer, on this or the next session.
export async function publishMetric(
  session: DocumentSession,
  id: string,
  name: string,
) {
  const source = assertExecution(session, id);
  const { check } = await approvedResult(session, source, false);
  check();
  const list = session.snapshot().objects;
  const index = referenceIndex(list);
  const item = assertExecution(session, id);
  const data = ade(item);
  if (!data) throw Error("수신한 원본 응답을 확인하세요.");
  const entry = fields(item.text)?.find(
    (row) => row.name === name && row.publish,
  );
  if (!entry) throw Error("선택한 값이 숫자 또는 수열인지 확인하세요.");
  const measurements = {
    ...(data.measurements as Record<string, unknown>),
    [name]: entry.value,
  };
  const projected = {
    ...item,
    data: { ...item.data, ade: { ...data, measurements } },
  };
  checkSize(projected.data);
  for (const obj of list) {
    const w = channel(obj);
    if (
      w?.source === id &&
      w.output === name &&
      ade(index.get(w.target))?.tool === "metric" &&
      canonical(data.measurements) === canonical(measurements)
    )
      return w.target;
  }
  const { x, y, z } = nextPosition(item, list, 400, 264);
  const metric = block("metric", x, y, z, {}, name);
  const edge = cable(
    projected,
    metric,
    name,
    Array.isArray(entry.value) ? "series" : "value",
  );
  commit(session, [metric, edge], () =>
    configure(session, id, { measurements }),
  );
  return metric.id;
}
