import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createHash } from "node:crypto";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dir = path.join(root, "apps/desktop/solstice");
const cache = path.join(root, ".cache/solstice", process.arch);
const shader = path.join(dir, "Coast.metal");
const base = [
  "clang++",
  "-std=c++20",
  "-mmacosx-version-min=13.0",
  "-O3",
  "-Wall",
  "-Wextra",
  "-Werror",
  "-fobjc-arc",
  "-I" + dir,
];
function compile(args) {
  execFileSync("xcrun", [...base, ...args], { stdio: "inherit" });
}
export function buildSolstice(kind = "bridge") {
  const program = kind !== "bridge";
  if (!["bridge", "frame", "window"].includes(kind))
    throw Error("Unknown Metal target");
  if (process.platform !== "darwin") return;
  mkdirSync(cache, { recursive: true });
  const headers = ["World.hpp", "Renderer.hpp", "Navigation.hpp"].map((x) =>
    path.join(dir, x),
  );
  const source = program
    ? path.join(root, "scripts/dev/solstice-" + kind + ".mm")
    : path.join(dir, "Bridge.mm");
  const include = path.resolve(
    path.dirname(process.execPath),
    "../include/node",
  );
  const files = [
    path.join(dir, "World.cpp"),
    path.join(dir, "Navigation.cpp"),
    path.join(dir, "Renderer.mm"),
    source,
  ];
  const key = (list) => {
    const hash = createHash("sha256").update(
      JSON.stringify([base, process.arch, process.versions.modules]),
    );
    for (const f of list) hash.update(readFileSync(f));
    return hash.digest("hex").slice(0, 20);
  };
  const objects = files.map((src) => {
    const deps = [src, ...headers];
    if (!program && src === source) deps.push(shader);
    const obj = path.join(cache, path.basename(src) + "-" + key(deps) + ".o");
    if (!existsSync(obj)) {
      const extra = [];
      if (!program && src === source) {
        const embedded = path.join(cache, "shader-" + key([shader]) + ".h");
        writeFileSync(
          embedded,
          'static const char coastSource[] = R"SOLSTICE(' +
            readFileSync(shader, "utf8") +
            ')SOLSTICE";\n',
        );
        extra.push("-I" + include, "-include", embedded);
      }
      compile([...extra, "-c", src, "-o", obj + "." + process.pid]);
      renameSync(obj + "." + process.pid, obj);
    }
    return obj;
  });
  const output = path.join(cache, program ? kind : "solstice.node");
  const temporary = output + "." + process.pid;
  compile([
    ...objects,
    ...["Metal", "Foundation", "IOSurface", "ImageIO", "CoreGraphics"].flatMap(
      (f) => ["-framework", f],
    ),
    ...(kind === "window"
      ? ["-framework", "QuartzCore", "-framework", "AppKit"]
      : []),
    ...(program ? [] : ["-bundle", "-undefined", "dynamic_lookup"]),
    "-o",
    temporary,
  ]);
  renameSync(temporary, output);
  return output;
}
async function testNavigation() {
  if (process.platform !== "darwin") throw Error("macOS가 필요합니다.");
  mkdirSync(cache, { recursive: true });
  const exe = path.join(cache, "navigation-test");
  // Test the identical terrain without a window or a GPU command buffer.
  compile([
    path.join(dir, "World.cpp"),
    path.join(dir, "Navigation.cpp"),
    path.join(root, "apps/desktop/tests/solstice-navigation.cpp"),
    "-o",
    exe,
  ]);
  // Scripted visits bypass run-time collision response. Check every
  // position against the same C++ scene used by the walk controller.
  const { HarborCamera, tourDuration } =
    await import("../../apps/web/src/ade/solstice/camera.ts");
  const camera = new HarborCamera();
  camera.key("KeyP", true);
  const positions = Array.from({ length: tourDuration * 60 }, () =>
    camera
      .frame(1 / 60)
      .slice(0, 3)
      .join(" "),
  );
  execFileSync(exe, [String(positions.length)], {
    input: positions.join("\n") + "\n",
    stdio: ["pipe", "inherit", "inherit"],
  });
}
if (path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  // The role gallery uses only Three.js. The standalone Solstice run still
  // exercises the native navigation and Metal targets on macOS.
  if (
    process.argv[2] === "test" &&
    process.env.WA_TASK_ARGS?.trim() === "templates"
  )
    process.exit(0);
  if (process.platform !== "darwin") throw Error("macOS Metal이 필요합니다.");
  if (process.argv[2] === "frame") {
    const dest = path.join(root, ".analysis/solstice");
    mkdirSync(dest, { recursive: true });
    const fields =
      process.env.WA_TASK_ARGS?.trim().split(/\s+/).filter(Boolean) ?? [];
    const name = fields.shift() ?? "lookout.png";
    if (!/^[a-zA-Z0-9_-]+\.(png|jpg)$/.test(name))
      throw Error(
        "사진 이름은 영문자·숫자·_- 와 png 또는 jpg 확장자를 사용하세요.",
      );
    const values = [
      1600, 900, 4, -20.3, 12.72, 39, -4, 10.4, -4, 50, 1.2, 0,
    ].map((n, i) => Number(fields[i] ?? n));
    if (
      !values.every(Number.isFinite) ||
      values
        .slice(0, 2)
        .some((v) => !Number.isInteger(v) || v < 64 || v > 4096) ||
      !Number.isInteger(values[2]) ||
      values[2] < 1 ||
      values[2] > 600 ||
      values[9] < 10 ||
      values[9] > 100 ||
      values[11] < 0 ||
      values[11] > 1
    )
      throw Error("잘못된 렌더링 인자");
    const [, , , x, y, z, a, b, c] = values;
    if (
      Math.hypot(a - x, c - z) < 0.001 ||
      values.slice(3, 9).some((n) => Math.abs(n) > 500) ||
      y < 0.6 ||
      values[10] < 0 ||
      values[10] > 86400
    )
      throw Error("카메라 위치·시선 또는 시간을 확인하세요.");
    const file = path.join(dest, name);
    execFileSync(
      buildSolstice("frame"),
      [shader, file, ...values.map(String)],
      {
        stdio: "inherit",
      },
    );
    console.log(file);
  } else if (process.argv[2] === "test") await testNavigation();
  else console.log(buildSolstice());
}
