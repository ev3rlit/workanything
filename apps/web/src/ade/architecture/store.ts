import {
  ade,
  block,
  canonical,
  commit,
  download,
  nextPosition,
  record,
} from "../model";
import { versions } from "../versions";
import { channels } from "../channels/session";
import { cable } from "../channels/contracts";
import { prepare } from "../operation";
import type { SurfaceProps } from "../types";
import { revealObject } from "../../objectSearch";
import { measures, type Plan } from "./plan";

export function linkSpace(props: SurfaceProps) {
  const { owner, all } = prepare(props).check();
  if (ade(owner)?.tool !== "architecture" || ade(owner)?.viewer)
    throw Error("평면도를 선택하세요.");
  const p = nextPosition(owner, all, 526, 430);
  const view = block(
    "architecture",
    p.x,
    p.y,
    p.z,
    { viewer: true },
    "공간 모델",
  );
  view.width = 526;
  view.height = 430;
  commit(props.session, [view, cable(owner, view, "plan", "plan")]);
  revealObject(owner.id, true, true, [view.id]);
}
export async function pin(props: SurfaceProps, plan: Plan) {
  const { objects, object, session } = props;
  const graph = channels(session);
  const wires = () => graph.list().filter((w) => w.target === object.id);
  const links = wires(),
    ids = new Set(links.flatMap((w) => [w.source, w.id]));
  const refs = objects.filter((o) => ids.has(o.id));
  const { check, captured } = prepare(props, refs);
  const sourceVersions = await versions(captured);
  const { owner } = check();
  if (
    canonical(wires()) !== canonical(links) ||
    canonical(graph.read(object.id).plan) !== canonical(plan)
  )
    throw Error("층고 또는 평면도가 변경되었습니다. 다시 확인하세요.");
  const m = measures(plan);
  const lines = [
    plan.widthDm / 10 +
      " × " +
      plan.depthDm / 10 +
      " m · " +
      plan.heightM +
      " m",
    m.volume + " m³",
    ...plan.rooms.map(
      (r) =>
        r.name + " · " + (r.x1 - r.x0) / 10 + " × " + (r.z1 - r.z0) / 10 + " m",
    ),
  ];
  const items = record(
    session,
    owner,
    "기준안 · " + m.area + " m²",
    lines.join("\n"),
    {
      kind: "floor-plan",
      plan,
      sourceVersions,
      inHistory: true,
      method: "wa.floor/v1",
      measurements: m,
    },
    refs.filter((o) => o.kind !== "connector"),
  );
  commit(session, items);
  return items[0].id;
}
export function exportPlan(svg: SVGSVGElement, plan: Plan) {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  for (const node of copy.querySelectorAll("[data-floor-handle]"))
    node.remove();
  for (const node of copy.querySelectorAll("rect[role=button]")) {
    node.removeAttribute("tabindex");
    node.removeAttribute("role");
    node.removeAttribute("aria-pressed");
    node.setAttribute("fill", "white");
  }
  copy.removeAttribute("class");
  copy.setAttribute("role", "img");
  copy.removeAttribute("data-editor-escape");
  const desc = document.createElementNS("http://www.w3.org/2000/svg", "desc");
  desc.textContent = JSON.stringify({ contract: "wa.floor/v1", plan });
  copy.prepend(desc);
  const box = svg.viewBox.baseVal;
  copy.setAttribute("width", String(Math.round(box.width * 10)));
  copy.setAttribute("height", String(Math.round(box.height * 10)));
  download(
    "floor.svg",
    new XMLSerializer().serializeToString(copy),
    "image/svg+xml;charset=utf-8",
  );
}
