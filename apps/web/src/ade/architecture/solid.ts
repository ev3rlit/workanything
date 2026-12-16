import * as T from "three";
import { release } from "../game/lumi";
import { area, walls, type Plan, type Wall } from "./plan";

export function solid(plan: Plan) {
  const root = new T.Group(),
    geometry = new T.BoxGeometry(1, 1, 1);
  root.name = "Floor";
  root.userData = {
    units: "m",
    width: plan.widthDm / 10,
    depth: plan.depthDm / 10,
    height: plan.heightM,
  };
  const materials = new Map<string, T.Material>();
  const facades: { group: T.Group; low: T.Group; wall: Wall }[] = [];
  const box = (
    group: T.Group,
    name: string,
    color: string,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
  ) => {
    if (Math.min(w, h, d) <= 0) return;
    let material = materials.get(color);
    if (!material) {
      material = new T.MeshStandardMaterial({ color, roughness: 0.84 });
      material.name = color === "#b6d9eb" ? "Glass" : color;
      materials.set(color, material);
    }
    const mesh = new T.Mesh(geometry, material);
    mesh.name = name;
    mesh.scale.set(w, h, d);
    mesh.position.set(x, y + h / 2, z);
    group.add(mesh);
  };
  const w = plan.widthDm / 10,
    d = plan.depthDm / 10;
  const slabs = ["#dec6a1", "#beccd0", "#e3d6bd", "#cbd7c9", "#e4c3b4"];
  box(root, "Base", "#98a1ab", w + 0.16, 0.15, d + 0.16, w / 2, -0.22, d / 2);
  for (const [i, r] of plan.rooms.entries()) {
    const room = new T.Group();
    room.name = "Room_" + r.id;
    room.userData = { name: r.name, area: area(r) };
    root.add(room);
    const x = (r.x0 + r.x1) / 20,
      z = (r.z0 + r.z1) / 20,
      W = (r.x1 - r.x0) / 10,
      D = (r.z1 - r.z0) / 10;
    box(room, "Slab", slabs[i % slabs.length], W, 0.07, D, x, -0.07, z);
    // Shallow recesses at wall junctions retain legibility without a shadow map.
    for (const k of [-1, 1]) {
      box(
        room,
        "Recess",
        "#857e73",
        W,
        0.002,
        0.09,
        x,
        0,
        z + (k * (D - 0.09)) / 2,
      );
      box(
        room,
        "Recess",
        "#857e73",
        0.09,
        0.002,
        D,
        x + (k * (W - 0.09)) / 2,
        0.001,
        z,
      );
    }
    if (i % slabs.length === 0) {
      const n = Math.ceil(W / 0.23);
      for (let j = 1; j < n; j++)
        box(
          room,
          "Board",
          "#bdab91",
          0.009,
          0.002,
          D,
          x - W / 2 + (W * j) / n,
          0,
          z,
        );
    }
  }
  function build(parent: T.Group, s: Wall, H: number, low: boolean) {
    const outer = !s.adjacent,
      T = outer ? 0.16 : 0.11;
    const horizontal = s.axis === "z";
    const local = (
      name: string,
      color: string,
      from: number,
      to: number,
      y0: number,
      y1: number,
      thickness = T,
    ) => {
      const length = (to - from) / 10,
        along = (from + to) / 20,
        at = s.at / 10;
      box(
        parent,
        name,
        color,
        horizontal ? length : thickness,
        y1 - y0,
        horizontal ? thickness : length,
        horizontal ? along : at,
        y0,
        horizontal ? at : along,
      );
    };
    const run = (a: number, b: number, bottom = 0, top = H) => {
      if (top <= bottom) return;
      local("Wall", "#f1eee8", a, b, bottom, top === H ? H - 0.032 : top);
      if (top === H)
        local(
          "Coping",
          outer ? "#566270" : "#7b858c",
          a,
          b,
          H - 0.032,
          H,
          0.002 + T,
        );
    };
    const start = s.from - (horizontal && outer && s.from === 0 ? 0.8 : 0);
    const end = s.to + (horizontal && outer && s.to === plan.widthDm ? 0.8 : 0);
    if (!s.opening) {
      run(start, end);
      return;
    }
    const left = (s.from + s.to - s.span) / 2,
      right = left + s.span;
    run(start, left);
    run(right, end);
    if (low) {
      if (s.opening === "window") run(left, right);
      return;
    }
    const y = s.opening === "window" ? 0.84 : 0,
      top = Math.min(H - 0.12, s.opening === "window" ? 2.29 : 2.08);
    run(left, right, 0, y);
    run(left, right, top, H);
    local("Jamb", "#8d7862", left, left + 0.45, y, top, T + 0.01);
    local("Jamb", "#8d7862", right - 0.45, right, y, top, T + 0.01);
    local("Lintel", "#8d7862", left, right, top - 0.05, top, T + 0.01);
    if (s.opening === "window") {
      local(
        "Glazing",
        "#b6d9eb",
        left + 0.45,
        right - 0.45,
        y,
        top - 0.05,
        0.036,
      );
      local(
        "Mullion",
        "#617181",
        (left + right) / 2 - 0.21,
        (left + right) / 2 + 0.21,
        y,
        top,
        0.075,
      );
      local("Sill", "#e0ceb5", left, right, y, y + 0.048, T + 0.11);
    } else local("Threshold", "#ae916a", left, right, 0, 0.024, T + 0.035);
  }
  for (const [i, wall] of walls(plan).entries()) {
    const group = new T.Group();
    group.name = "Wall_" + i;
    group.userData = { ...wall };
    build(group, wall, plan.heightM, false);
    root.add(group);
    if (!wall.adjacent) {
      const low = new T.Group();
      low.name = "Cutaway_" + i;
      low.visible = false;
      build(low, wall, 0.27, true);
      root.add(low);
      facades.push({ group, low, wall });
    }
  }
  return {
    root,
    cutaway(yaw: number) {
      for (const { group, low, wall } of facades) {
        const eye =
          (wall.axis === "x" ? Math.sin(yaw) : Math.cos(yaw)) *
          (wall.at === 0 ? -1 : 1);
        group.visible = eye <= 0.06;
        low.visible = !group.visible;
      }
    },
    dispose() {
      release(root);
    },
  };
}
export async function exportSpace(plan: Plan) {
  const { glb } = await import("../modeling/formats");
  const building = solid(plan);
  try {
    return await glb(building.root, []);
  } finally {
    building.dispose();
  }
}
