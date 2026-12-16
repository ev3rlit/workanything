import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import { CreateTorus } from "@babylonjs/core/Meshes/Builders/torusBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import {
  abortIfClosed,
  bob,
  gpuTimer,
  HEIGHT,
  sceneItem,
  WIDTH,
  type Factory,
} from "./engine";
import { HZ } from "./garden";

export const create: Factory = async ({ canvas, settings, signal }) => {
  abortIfClosed(signal);
  const engine = new Engine(
    canvas,
    true,
    {
      stencil: true,
      preserveDrawingBuffer: false,
      audioEngine: false,
      disableWebGL2Support: false,
    },
    false,
  );
  engine.setSize(WIDTH, HEIGHT);
  const gl = canvas.getContext("webgl2"),
    timer = gpuTimer(gl);
  const scene = new Scene(engine);
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    timer.dispose();
    scene.dispose();
    engine.dispose();
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  };
  try {
    scene.useRightHandedSystem = true;
    scene.clearColor = new Color4(0.085, 0.127, 0.29, 1);
    const camera = new FreeCamera(
      "Garden Camera",
      new Vector3(0, 14, 11),
      scene,
    );
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    camera.orthoTop = 4.36;
    camera.orthoBottom = -4.36;
    camera.orthoLeft = -7.75;
    camera.orthoRight = 7.75;
    camera.setTarget(new Vector3(0, 0.14, 0));
    scene.activeCamera = camera;
    const light = new HemisphericLight(
      "Sky",
      new Vector3(0.25, 1, 0.29),
      scene,
    );
    light.intensity = 1.13;
    const sun = new DirectionalLight("Moon", new Vector3(0.6, -1, -0.6), scene);
    sun.intensity = 0.65;
    const world = new TransformNode("Garden", scene),
      keeper = new TransformNode("Lumi", scene),
      echo = new TransformNode("Echo", scene);
    const colors = new Map<string, StandardMaterial>();
    const mat = (hex: string) => {
      let m = colors.get(hex);
      if (!m) {
        m = new StandardMaterial(hex, scene);
        m.diffuseColor = Color3.FromHexString(hex);
        m.specularColor = new Color3(0.04, 0.04, 0.06);
        if (hex === "#fff186" || hex === "#ff80bb")
          m.emissiveColor = m.diffuseColor.scale(0.72);
        colors.set(hex, m);
      }
      return m;
    };
    function mesh(
      parent: TransformNode,
      item: Mesh,
      color: string,
      x: number,
      y: number,
      z: number,
    ) {
      item.parent = parent;
      item.position.set(x, y, z);
      item.material = mat(color);
      item.isPickable = false;
      return item;
    }
    const sphere = (
      parent: TransformNode,
      name: string,
      color: string,
      x: number,
      y: number,
      z: number,
      w: number,
      h = w,
      d = w,
    ) =>
      mesh(
        parent,
        CreateSphere(
          name,
          { diameterX: w, diameterY: h, diameterZ: d, segments: 8 },
          scene,
        ),
        color,
        x,
        y,
        z,
      );
    mesh(
      world,
      CreateBox("Island", { width: 10.32, height: 0.81, depth: 8.35 }, scene),
      "#245d70",
      0,
      -0.43,
      0,
    );
    for (let i = 0; i < 12; i++)
      for (let j = 0; j < 10; j++) {
        mesh(
          world,
          CreateBox("Stone", { width: 0.82, height: 0.07, depth: 0.81 }, scene),
          (i + j) % 2 ? "#327c82" : "#39888a",
          (i - 5.5) * 0.855,
          -0.034,
          (j - 4.5) * 0.83,
        );
      }
    for (const sign of [-1, 1])
      for (let j = 0; j < 6; j++) {
        const z = -4.2 + j * 1.6,
          h = 1.5 + 0.55 * Math.cos(j * 1.5);
        mesh(
          world,
          CreateCylinder(
            "Cypress",
            {
              diameterTop: 0,
              diameterBottom: 1.45,
              tessellation: 7,
              height: h,
            },
            scene,
          ),
          j % 2 ? "#4ba691" : "#24576a",
          sign * 5.4,
          0.26 * h,
          z,
        );
        sphere(
          world,
          "Pebble",
          "#60848f",
          sign * 4.98,
          0.045,
          z,
          0.49,
          0.44,
          0.72,
        );
      }
    const main = settings.design.palette[settings.design.concept];
    const hood = sphere(keeper, "Hood", main, 0, 0.95, 0, 0.98, 0.96, 0.91);
    sphere(keeper, "Mask", "#111b36", 0, 0.93, 0.26, 0.79, 0.7, 0.53);
    mesh(
      keeper,
      CreateCylinder(
        "Cape",
        {
          diameterBottom: 0.76,
          diameterTop: 0.28,
          height: 0.6,
          tessellation: 10,
        },
        scene,
      ),
      main,
      0,
      0.39,
      0,
    );
    sphere(keeper, "Clasp", "#fff186", 0, 0.51, 0.26, 0.17);
    for (const direction of [-1, 1]) {
      sphere(
        keeper,
        "Eye",
        "#fff186",
        direction * 0.137,
        0.93,
        0.504,
        0.081,
        0.191,
        0.073,
      );
      sphere(
        keeper,
        "Boot",
        "#1b3556",
        direction * 0.137,
        0.099,
        0,
        0.23,
        0.2,
        0.36,
      );
      sphere(keeper, "Paw", "#1b3556", direction * 0.352, 0.31, 0, 0.175);
      if (settings.design.concept === 0)
        sphere(
          keeper,
          "Leaf",
          main,
          direction * 0.135,
          1.49,
          0,
          0.19,
          0.47,
          0.139,
        ).rotation.z = -direction * 0.77;
      if (settings.design.concept === 2)
        sphere(
          keeper,
          "Wing",
          "#9c6cbe",
          direction * 0.4,
          0.58,
          -0.22,
          0.44,
          0.87,
          0.16,
        ).rotation.z = -direction * 0.86;
      sphere(
        echo,
        "Glow",
        "#ff80bb",
        direction * 0.131,
        0.52,
        0.42,
        0.1,
        0.134,
        0.12,
      );
      mesh(
        echo,
        CreateCylinder(
          "Ear",
          {
            diameterTop: 0,
            diameterBottom: 0.35,
            height: 0.51,
            tessellation: 6,
          },
          scene,
        ),
        "#ab7cfa",
        direction * 0.26,
        0.94,
        0,
      ).rotation.z = -direction * 0.34;
    }
    if (settings.design.concept === 1)
      mesh(
        keeper,
        CreateTorus("Lantern", { diameter: 0.36, thickness: 0.054 }, scene),
        "#fff186",
        0,
        1.48,
        0,
      ).rotation.x = Math.PI / 2;
    sphere(echo, "Wisp", "#7a59c6", 0, 0.47, 0, 0.92, 1, 0.88);
    const gems = settings.design.fragments.map(({ x, z }, i) => {
      const g = mesh(
        world,
        CreateBox("Light " + (i + 1), { size: 0.36 }, scene),
        "#fff186",
        x,
        0.5,
        z,
      );
      g.rotation.z = Math.PI / 4;
      return g;
    });
    const ring = mesh(
      world,
      CreateTorus(
        "Pulse",
        { diameter: 2, thickness: 0.052, tessellation: 48 },
        scene,
      ),
      "#b4fff5",
      0,
      0.076,
      0,
    );
    const selected = mesh(
      world,
      CreateTorus(
        "Selected",
        { diameter: 1.29, thickness: 0.046, tessellation: 40 },
        scene,
      ),
      "#fff186",
      0,
      0.053,
      0,
    );
    const names = (node: TransformNode) => [
      ...new Set(node.getChildMeshes().map((m) => m.name)),
    ];
    const items = [
      sceneItem("world", names(world)),
      sceneItem("keeper", names(keeper)),
      sceneItem("echo", names(echo)),
      sceneItem(
        "fragments",
        gems.map((g) => g.name),
      ),
    ];
    await scene.whenReadyAsync();
    abortIfClosed(signal);
    return {
      suspend() {
        /* Scene.render is clocked by the host. */
      },
      render(s, config, focus) {
        const p = s.keeper,
          e = s.echo,
          t = s.tick / HZ;
        keeper.position.set(
          p.x,
          s.animation === "walk" ? 0.21 * bob(s.tick, config.rules.gravity) : 0,
          p.z,
        );
        keeper.rotation.y = p.facing;
        hood.scaling.y = 1 + 0.017 * Math.sin(t * 4);
        echo.setEnabled(e.hp > 0);
        echo.position.set(e.x, 0.07 + 0.065 * Math.sin(t * 5), e.z);
        echo.rotation.y = e.facing;
        gems.forEach((g, i) => {
          g.setEnabled(!(s.collected & (1 << i)));
          g.position.y = 0.47 + 0.137 * Math.sin(t * 3 + i);
          g.rotation.y = t * 2;
          g.scaling.setAll(focus === "fragments" ? 1.32 : 1);
        });
        ring.isVisible = !!s.flare;
        ring.position.set(p.x, 0.09, p.z);
        ring.scaling.setAll((1 - s.flare / 11) * config.rules.radius);
        const target = focus === "keeper" ? p : e;
        selected.isVisible =
          focus === "keeper" || (focus === "echo" && e.hp > 0);
        selected.position.set(target.x, 0.065, target.z);
        timer.measure(() => scene.render());
      },
      dispose,
      inspect() {
        return {
          items,
          renderer: "Babylon.js " + Engine.Version,
          triangles: Math.round(scene.getActiveIndices() / 3),
          gpu: timer.time,
          gpuSequence: timer.sequence,
        };
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
};
