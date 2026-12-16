import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import {
  abortIfClosed,
  gpuTimer,
  HEIGHT,
  sceneItem,
  WIDTH,
  type Factory,
} from "./engine";
import { group, lumi, material, place, release, star } from "./lumi";
import { HZ } from "./garden";

// Group repeated decorations into instanced draws. They are outside simulation
// state, so reducing detail here can never change a seed or a replay.
function island(scene: T.Scene) {
  const world = group(scene, "Sky garden");
  let seed = 53189;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const dummy = new T.Object3D();
  function batch(
    name: string,
    geo: T.BufferGeometry,
    colors: string[],
    count: number,
    position: (i: number) => number[],
    glow = false,
  ) {
    const instances = new T.InstancedMesh(
      geo,
      glow ? new T.MeshBasicMaterial() : material("#ffffff"),
      count,
    );
    instances.name = name;
    world.add(instances);
    for (let i = 0; i < count; i++) {
      const [x, y, z, w, h, d, turn = 0, tilt = 0] = position(i);
      dummy.position.set(x, y, z);
      dummy.rotation.set(0, turn, tilt);
      dummy.scale.set(w, h, d);
      dummy.updateMatrix();
      instances.setMatrixAt(i, dummy.matrix);
      instances.setColorAt(
        i,
        new T.Color(colors[Math.floor(random() * colors.length)]),
      );
    }
    return instances;
  }
  const base = new RoundedBoxGeometry(10.55, 1.12, 8.68, 3, 0.52);
  place(world, "Basalt", base, material("#2a3c62"), [0, -0.72, 0]);
  place(
    world,
    "Luminous seam",
    new RoundedBoxGeometry(10.54, 0.1, 8.65, 2, 0.045),
    material("#16c3be", "#22868f"),
    [0, -0.35, 0],
  );
  place(
    world,
    "Moss",
    new RoundedBoxGeometry(10.48, 0.36, 8.6, 3, 0.17),
    material("#306d76"),
    [0, -0.18, 0],
  );
  const stone = ["#427e83", "#437d84", "#3b797f", "#43868a"];
  batch(
    "Garden paths",
    new T.CylinderGeometry(0.39, 0.385, 0.021, 6),
    stone,
    16 * 15,
    (i) => {
      const row = Math.floor(i / 16);
      return [
        ((i % 16) - 7.5) * 0.655 + (row % 2 ? -0.15 : 0.15),
        0.001,
        (row - 7) * 0.56,
        1,
        1,
        1,
      ];
    },
  );
  const ring = (name: string, r: number, y: number, color: string) => {
    const m = place(
      world,
      name,
      new T.RingGeometry(r - 0.015, r, 96),
      new T.MeshBasicMaterial({ color, transparent: true, opacity: 0.42 }),
      [0, y, 0],
    );
    m.rotation.x = -Math.PI / 2;
  };
  ring("Fountain", 1.64, 0.016, "#9acebf");
  ring("Fountain rim", 1.54, 0.017, "#9acebf");
  batch(
    "Constellation",
    new T.OctahedronGeometry(1),
    ["#f3d898", "#5fb8ae"],
    24,
    (i) => {
      const a = (i * Math.PI) / 12;
      return [
        Math.sin(a) * 1.59,
        0.021,
        Math.cos(a) * 1.59,
        i % 3 === 0 ? 0.056 : 0.03,
        0.01,
        i % 3 === 0 ? 0.116 : 0.04,
        a,
      ];
    },
  );
  const border = (i: number, distance: number) => {
    const side = i % 4;
    return side % 2
      ? [(side === 1 ? -1 : 1) * (4.95 + distance), random() * 8.2 - 4.1]
      : [random() * 9.8 - 4.9, (side === 2 ? -1 : 1) * (4.04 + distance)];
  };
  batch(
    "River stones",
    new T.DodecahedronGeometry(1),
    ["#5b7295", "#425982", "#49628b"],
    130,
    (i) => {
      const [x, z] = border(i, random() * 0.64),
        r = 0.11 + random() * 0.27;
      return [x, -0.047, z, r, r * 0.76, r * 1.11, random() * Math.PI];
    },
  );
  batch(
    "Grass",
    new T.ConeGeometry(1, 1, 4),
    ["#54af83", "#66ba8e", "#1d736a", "#80d399"],
    380,
    (i) => {
      const [x, z] = border(i, random() * 0.54 - 0.22);
      return [
        x,
        0.134,
        z,
        0.085,
        0.18 + random() * 0.37,
        0.065,
        random() * 3,
        random() * 1.15 - 0.58,
      ];
    },
  );
  batch(
    "Blossoms",
    new T.IcosahedronGeometry(1),
    ["#ffeab5", "#ffbe86", "#f8a6cb", "#bc9aff"],
    95,
    (i) => {
      const [x, z] = border(i, random() * 0.31 - 0.09);
      return [x, 0.252 + random() * 0.1, z, 0.071, 0.077, 0.071];
    },
    true,
  );
  const trees = [
    [-5.46, -3.2, 1.36],
    [-4.9, -4.32, 0.91],
    [-2.8, -4.4, 0.87],
    [4.5, -4.52, 1.34],
    [5.46, -2.86, 0.88],
    [5.46, 1.18, 1.1],
    [-5.47, 0.9, 0.76],
    [5.43, 3.9, 0.58],
    [-5.49, 3.8, 0.66],
  ];
  batch(
    "Trunks",
    new T.CylinderGeometry(0.115, 0.18, 1.82, 7),
    ["#543c5d"],
    trees.length,
    (i) => [trees[i][0], 0.61, trees[i][1], 1, 1, 1],
  );
  batch(
    "Canopy",
    new T.DodecahedronGeometry(1),
    ["#3c6894", "#247673", "#228e87", "#3cb9a6", "#7564a4"],
    trees.length * 4,
    (i) => {
      const [x, z, r] = trees[Math.floor(i / 4)],
        a = (i * Math.PI * 2) / 3;
      const top = i % 4 === 3;
      return [
        x + (top ? 0 : 0.4 * r * Math.cos(a)),
        (top ? 1.67 : 1.11) * r,
        z + (top ? 0 : 0.4 * r * Math.sin(a)),
        r * 0.66,
        r * 0.76,
        r * 0.63,
        a,
      ];
    },
  );
  batch(
    "Far islands",
    new T.DodecahedronGeometry(1),
    ["#273864", "#384976", "#223857"],
    45,
    (i) => {
      const a = (i * Math.PI * 2) / 45;
      return [
        Math.sin(a) * (7.6 + random() * 4),
        -1 - random() * 3,
        Math.cos(a) * 9,
        1 + random(),
        0.4 + random(),
        0.7 + random(),
        a,
      ];
    },
  );
  const stars = batch(
    "Fireflies",
    new T.OctahedronGeometry(1),
    ["#ffd788", "#b5f8f2", "#d4d4ff"],
    250,
    () => {
      const r = random() * 0.031 + 0.008;
      return [
        random() * 18 - 9,
        random() * 3 - 1,
        random() * 15 - 7.5,
        r,
        r * 1.32,
        r,
      ];
    },
    true,
  );
  return { world, stars };
}
export const create: Factory = async ({ canvas, settings, signal }) => {
  abortIfClosed(signal);
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: "low-power",
  });
  renderer.setSize(WIDTH, HEIGHT, false);
  const timer = gpuTimer(renderer.getContext());
  const scene = new T.Scene();
  scene.background = new T.Color("#18264c");
  const camera = new T.OrthographicCamera(-7.68, 7.68, 4.32, -4.32, 0.1, 65);
  camera.position.set(0, 13.5, 11);
  camera.lookAt(0, 0.13, 0);
  const sun = new T.DirectionalLight("#fff3d3", 2.6);
  sun.position.set(-4, 7, 5);
  const rim = new T.DirectionalLight("#7acaff", 2);
  rim.position.set(1, 3, -5);
  scene.add(sun, rim, new T.HemisphereLight("#e5eaff", "#c8b5ff", 1.55));
  const { world, stars } = island(scene);
  const player = lumi(settings.design);
  scene.add(player.root);
  player.root.scale.setScalar(0.83);
  const echo = group(scene, "Echo"),
    violet = material("#6857bd"),
    dark = material("#322356"),
    pink = material("#ffaecb", "#ff7daf");
  place(
    echo,
    "Wisp",
    new T.IcosahedronGeometry(0.48, 1),
    violet,
    [0, 0.54, 0],
    [1, 1.19, 0.92],
  );
  place(
    echo,
    "Visor",
    new T.SphereGeometry(0.355, 12, 8),
    dark,
    [0, 0.56, 0.183],
    [1, 0.86, 0.82],
  );
  for (const sign of [-1, 1]) {
    place(echo, "Fin", new T.ConeGeometry(0.168, 0.51, 6), violet, [
      sign * 0.305,
      0.955,
      0,
    ]).rotation.z = -sign * 0.38;
    place(
      echo,
      "Glow",
      new T.SphereGeometry(0.062, 9, 6),
      pink,
      [sign * 0.127, 0.614, 0.457],
      [0.8, 1.52, 0.66],
    );
  }
  const shardMaterial = material("#ffe177", "#ff9832");
  const fragments = settings.design.fragments.map(({ x, z }, i) => {
    const node = group(scene, "Star " + (i + 1), [x, 0, z]);
    place(
      node,
      "Light",
      star(0.278, 0.078),
      shardMaterial,
      [0, 0.49, 0],
    ).rotation.x = -0.67;
    place(
      node,
      "Orbit",
      new T.TorusGeometry(0.36, 0.012, 5, 32),
      shardMaterial,
      [0, 0.48, 0],
    ).rotation.x = -0.6;
    return node;
  });
  const shadow = (color: string, opacity: number) => {
    const mesh = place(
      scene,
      "Contact",
      new T.CircleGeometry(0.48, 32),
      new T.MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        depthWrite: false,
      }),
      [0, 0.026, 0],
    );
    mesh.rotation.x = -Math.PI / 2;
    return mesh;
  };
  const playerShadow = shadow("#142040", 0.52),
    echoShadow = shadow("#150d50", 0.39);
  const halo = place(
    scene,
    "Selection",
    new T.RingGeometry(0.606, 0.653, 48),
    new T.MeshBasicMaterial({ color: "#fff5bd" }),
    [0, 0.044, 0],
  );
  halo.rotation.x = -Math.PI / 2;
  const waveMat = new T.MeshBasicMaterial({
    color: "#c1fff2",
    transparent: true,
    opacity: 0.76,
    depthWrite: false,
  });
  const wave = place(
    scene,
    "Pulse",
    new T.RingGeometry(0.92, 1, 60),
    waveMat,
    [0, 0.11, 0],
  );
  wave.rotation.x = -Math.PI / 2;
  const items = [
    sceneItem(
      "world",
      world.children.map((n) => n.name),
    ),
    sceneItem("keeper", [
      "Hips",
      "Spine",
      "Head",
      "Cape",
      "PawLeft",
      "PawRight",
    ]),
    sceneItem(
      "echo",
      echo.children.map((o) => o.name),
    ),
    sceneItem(
      "fragments",
      fragments.map((o) => o.name),
    ),
  ];
  let disposed = false;
  return {
    render(state, config, focus) {
      if (disposed) return;
      const p = state.keeper,
        e = state.echo,
        t = state.tick / HZ;
      player.root.position.set(p.x, 0.027, p.z);
      player.root.rotation.y = p.facing;
      player.pose(state.animation, state.tick, config.rules.gravity);
      playerShadow.position.set(p.x, 0.028, p.z);
      playerShadow.material.color.set(state.hurt ? "#ff6482" : "#142040");
      echo.visible = echoShadow.visible = !!e.hp;
      echo.position.set(e.x, 0.068 + Math.sin(t * 4) * 0.071, e.z);
      echo.rotation.y = e.facing;
      echoShadow.position.set(e.x, 0.027, e.z);
      fragments.forEach((v, i) => {
        v.visible = !(state.collected & (1 << i));
        v.position.y = 0.127 + Math.sin(t * 3 + i) * 0.069;
        v.children[0].rotation.z = 0.06 * Math.sin(t * 3 + i);
        v.scale.setScalar(focus === "fragments" ? 1.28 : 1);
      });
      wave.visible = !!state.flare;
      wave.position.set(p.x, 0.096, p.z);
      wave.scale.setScalar(config.rules.radius * (1 - state.flare / 11));
      waveMat.opacity = state.flare / 10;
      halo.visible = focus === "keeper" || (focus === "echo" && !!e.hp);
      const target = focus === "echo" ? e : p;
      halo.position.set(target.x, 0.04, target.z);
      stars.position.y = Math.sin(t) * 0.112;
      timer.measure(() => renderer.render(scene, camera));
    },
    suspend() {
      /* No engine-owned animation loop. */
    },
    inspect() {
      return {
        items,
        renderer: "Three.js r" + T.REVISION,
        draws: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        gpu: timer.time,
        gpuSequence: timer.sequence,
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      timer.dispose();
      release(scene);
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
};
