import * as ex from "excalibur";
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

type Ctx = CanvasRenderingContext2D;
function disk(
  ctx: Ctx,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  angle = 0,
) {
  ctx.beginPath();
  ctx.ellipse(x, y, w, h, angle, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}
function glow(ctx: Ctx, x: number, y: number, r: number, color: string) {
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const length = i % 2 ? r * 0.35 : r,
      angle = (Math.PI * i) / 4;
    ctx.lineTo(x + length * Math.cos(angle), y + length * Math.sin(angle));
  }
  ctx.closePath();
  ctx.fill();
}
function terrain(ctx: Ctx) {
  ctx.fillStyle = "#192745";
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  for (let i = 0; i < 170; i++)
    glow(ctx, (i * 53) % WIDTH, (i * 179) % HEIGHT, i % 5 ? 1.6 : 3, "#8dc3db");
  ctx.fillStyle = "#253e60";
  ctx.beginPath();
  ctx.roundRect(146, 36, 668, 488, 62);
  ctx.fill();
  ctx.fillStyle = "#2f797a";
  ctx.beginPath();
  ctx.roundRect(146, 23, 668, 476, 62);
  ctx.fill();
  for (let y = 0; y < 9; y++)
    for (let x = 0; x < 14; x++) {
      const u = 176 + x * 46,
        v = 58 + y * 49;
      ctx.fillStyle = (x + y) % 2 ? "#398587" : "#3b8986";
      ctx.beginPath();
      ctx.roundRect(u, v, 45, 48, 9);
      ctx.fill();
    }
  for (const sign of [-1, 1])
    for (let j = 0; j < 10; j++) {
      const x = 480 + sign * (335 + 14 * Math.cos(j)),
        y = 55 + j * 48;
      disk(ctx, x, y + 6, 38, 33, "#18485b");
      disk(ctx, x, y, 37, 34, j % 2 ? "#387b90" : "#38a28d");
      for (let k = 0; k < 6; k++)
        disk(
          ctx,
          x + 24 * Math.cos(k + j),
          y + 21 * Math.sin(k + j),
          4,
          7,
          "#64c9a2",
          k + j,
        );
      glow(ctx, x - 6, y - 3, 8, "#ffde96");
    }
  for (let i = 0; i < 24; i++)
    glow(
      ctx,
      480 + 113 * Math.cos((Math.PI * i) / 12),
      270 + 92 * Math.sin((Math.PI * i) / 12),
      i % 3 ? 3 : 6,
      "#91d3c4",
    );
}
function ring(ctx: Ctx) {
  ctx.strokeStyle = "#fff8bc";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(70, 70, 64, 0, Math.PI * 2);
  ctx.stroke();
}
export const create: Factory = async ({ canvas, settings, signal }) => {
  abortIfClosed(signal);
  const engine = new ex.Engine({
    canvasElement: canvas,
    width: WIDTH,
    height: HEIGHT,
    displayMode: ex.DisplayMode.Fixed,
    suppressPlayButton: true,
    suppressHiDPIScaling: true,
    suppressConsoleBootMessage: true,
    grabWindowFocus: false,
    pointerScope: ex.PointerScope.Canvas,
    scrollPreventionMode: ex.ScrollPreventionMode.None,
    backgroundColor: ex.Color.fromHex("#17233e"),
    antialiasing: true,
  });
  const add = (
    name: string,
    width: number,
    height: number,
    z: number,
    draw: (ctx: Ctx) => void,
  ) => {
    const actor = new ex.Actor({
      name,
      x: WIDTH / 2,
      y: HEIGHT / 2,
      z,
      collisionType: ex.CollisionType.PreventCollision,
    });
    actor.graphics.use(new ex.Canvas({ width, height, cache: true, draw }));
    engine.add(actor);
    return actor;
  };
  add("Island", WIDTH, HEIGHT, 0, terrain);
  const { palette, concept, fragments } = settings.design;
  const main = palette[concept];
  const keeper = add("Lumi", 112, 118, 5, (ctx) => {
    disk(ctx, 56, 106, 30, 8, "#1a515e");
    for (const sign of [-1, 1]) {
      disk(ctx, 56 + sign * 10, 100, 8, 8, "#132c46");
      if (concept === 2)
        disk(ctx, 56 + sign * 30, 73, 16, 25, "#ae82db", sign * 0.84);
    }
    ctx.fillStyle = main;
    ctx.beginPath();
    ctx.moveTo(56, 43);
    ctx.lineTo(30, 94);
    ctx.lineTo(82, 94);
    ctx.closePath();
    ctx.fill();
    disk(ctx, 56, 50, 34, 32, main);
    disk(ctx, 56, 54, 28, 24, "#192746");
    if (concept === 1) disk(ctx, 56, 16, 10, 10, "#ffc25f");
    for (const sign of [-1, 1]) {
      disk(ctx, 56 + sign * 10, 53, 3.6, 7.6, "#fff4af");
      if (concept === 0)
        disk(
          ctx,
          56 + sign * 9,
          15,
          6,
          14,
          sign < 0 ? main : "#339685",
          sign * 0.86,
        );
    }
    glow(ctx, 56, 82, 7, "#ffd27b");
  });
  const echo = add("Echo", 88, 96, 4, (ctx) => {
    disk(ctx, 44, 83, 30, 8, "#254765");
    for (const sign of [-1, 1])
      disk(ctx, 44 + sign * 21, 23, 9, 19, "#9274db", sign * 0.43);
    disk(ctx, 44, 48, 32, 33, "#7858be");
    disk(ctx, 44, 49, 25, 22, "#322550");
    for (const sign of [-1, 1]) disk(ctx, 44 + sign * 10, 48, 4, 6, "#ff9fc6");
  });
  const stars = fragments.map((f, i) => {
    const g = add("Star " + (i + 1), 54, 54, 3, (ctx) => {
      disk(ctx, 27, 27, 24, 24, "#f9a82c55");
      glow(ctx, 27, 27, 22, "#ffdb72");
      glow(ctx, 27, 27, 14, "#fff9c7");
    });
    g.pos.x = 480 + f.x * 65;
    return g;
  });
  const pulse = add("Pulse", 140, 140, 1, ring),
    target = add("Focus", 140, 140, 2, ring);
  let disposed = false;
  try {
    await engine.start();
    abortIfClosed(signal);
    // Excalibur manual clock drives its actual ECS update and graphics draw.
    // It prevents a second animation loop advancing while the host is paused.
    const clock = engine.debug.useTestClock();
    const timer = gpuTimer(canvas.getContext("webgl2"));
    const items = [
      sceneItem(
        "world",
        engine.currentScene.actors.map((a) => a.name),
      ),
      sceneItem("keeper", [keeper.name]),
      sceneItem("echo", [echo.name]),
      sceneItem(
        "fragments",
        stars.map((a) => a.name),
      ),
    ];
    return {
      render(s, config, focus) {
        const t = s.tick / HZ;
        keeper.pos.setTo(
          480 + s.keeper.x * 65,
          243 +
            s.keeper.z * 55 -
            (s.animation === "walk"
              ? bob(s.tick, config.rules.gravity) * 17
              : 0),
        );
        keeper.rotation = s.animation === "walk" ? Math.sin(t * 11) * 0.115 : 0;
        echo.pos.setTo(
          480 + s.echo.x * 65,
          247 + s.echo.z * 55 + Math.sin(t * 4) * 5,
        );
        echo.graphics.isVisible = s.echo.hp > 0;
        stars.forEach((v, i) => {
          v.graphics.isVisible = !(s.collected & (1 << i));
          v.pos.y = 270 + fragments[i].z * 55 + Math.sin(t * 4 + i) * 6;
          v.rotation = t * 0.44;
          v.scale.setTo(
            focus === "fragments" ? 1.25 : 1,
            focus === "fragments" ? 1.25 : 1,
          );
        });
        pulse.graphics.isVisible = !!s.flare;
        pulse.pos.setTo(keeper.pos.x, keeper.pos.y + 25);
        const r = config.rules.radius * (1 - s.flare / 11);
        pulse.scale.setTo(r, r * 0.86);
        pulse.graphics.opacity = s.flare / 10;
        target.graphics.isVisible =
          focus === "keeper" || (focus === "echo" && s.echo.hp > 0);
        const focused = focus === "keeper" ? keeper : echo;
        target.pos.setTo(focused.pos.x, focused.pos.y + 5);
        target.scale.setTo(0.81, 0.81);
        const paused = !clock.isRunning;
        if (paused) clock.start();
        timer.measure(() => clock.step(1000 / HZ));
        if (paused) clock.stop();
      },
      suspend(value) {
        if (value) clock.stop();
        else if (!clock.isRunning) clock.start();
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        timer.dispose();
        engine.dispose();
      },
      inspect() {
        return {
          items,
          renderer: "Excalibur " + ex.EX_VERSION,
          draws: engine.debug.stats.currFrame.graphics.drawCalls,
          gpu: timer.time,
          gpuSequence: timer.sequence,
        };
      },
    };
  } catch (error) {
    engine.dispose();
    throw error;
  }
};
