import type { DocumentSession } from "../../document";
import { ade, checkSize, commit, writable, type AdeData } from "../model";
import camera from "../../../../../packages/harbor-camera/index.ts?raw";
import settings from "../../../../../packages/harbor-plugin/settings.json?raw";

// Vite reads the authored files as text. The renderer isn't imported by the app.
const modules = import.meta.glob<string>(
  "../../../../../packages/harbor-plugin/{scene,view,session,renderer,geometry,atmosphere,surfaces,grade,light,observatory,coast,motes}.ts",
  { eager: true, query: "?raw", import: "default" },
);
const originals: Record<string, string> = {
  "settings.json": settings,
  ...Object.fromEntries(
    Object.entries(modules).map(([path, text]) => [
      path.split("/").at(-1)!,
      text,
    ]),
  ),
  "camera.ts": camera,
};
for (const name of Object.keys(originals))
  originals[name] = originals[name].replaceAll("\r\n", "\n");
export type LevelSource = { version: 1; files: Record<string, string> };
export const filenames = [
  "settings.json",
  "scene.ts",
  "renderer.ts",
  ...Object.keys(originals)
    .filter(
      (name) => !["settings.json", "scene.ts", "renderer.ts"].includes(name),
    )
    .sort(),
];
export function initialLevelSource(): LevelSource {
  return {
    version: 1,
    files: Object.fromEntries(filenames.map((name) => [name, originals[name]])),
  };
}
export function readSource(value: unknown): LevelSource {
  if (value === undefined) return initialLevelSource();
  const v = value as LevelSource;
  if (
    v?.version !== 1 ||
    !v.files ||
    Object.keys(v.files).length !== filenames.length ||
    !filenames.every((name) => typeof v.files[name] === "string")
  )
    throw Error("레벨 소스의 버전이나 파일 목록을 확인하세요.");
  checkSize(v);
  return {
    version: 1,
    files: Object.fromEntries(filenames.map((name) => [name, v.files[name]])),
  };
}
export function customSource(data?: AdeData) {
  if (
    data?.tool !== "solstice" ||
    data.renderer !== "three" ||
    data.levelSource === undefined
  )
    return false;
  const source = data.levelSource as LevelSource;
  return (
    source?.version !== 1 ||
    !source.files ||
    Object.keys(source.files).length !== filenames.length ||
    filenames.some((name) => source.files[name] !== originals[name])
  );
}
export function saveSource(
  session: DocumentSession,
  id: string,
  base: string,
  source: LevelSource,
) {
  const object = writable(session, id);
  const data = ade(object);
  if (
    data?.tool !== "solstice" ||
    data.renderer !== "three" ||
    JSON.stringify(readSource(data.levelSource)) !== base
  )
    throw Error("원본이 바뀌었습니다. 최신 소스를 다시 확인하세요.");
  const levelSource = readSource(source);
  checkSize({ ...object.data, ade: { ...data, levelSource } });
  commit(session, [], () =>
    session.update(id, { data: { ade: { levelSource } } }),
  );
}

// A remote edit cannot opt another session into running new code.
const runs = new WeakMap<
  DocumentSession,
  Map<string, ReturnType<typeof execution>>
>();
function execution() {
  let current = { source: "", stopped: false };
  const listeners = new Set<() => void>();
  return {
    read: () => current,
    watch: (fn: () => void) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    set(source: string, stopped = false) {
      current = { source, stopped };
      listeners.forEach((fn) => fn());
    },
  };
}
export function levelRun(session: DocumentSession, id: string) {
  let map = runs.get(session);
  if (!map) {
    map = new Map();
    runs.set(session, map);
  }
  let run = map.get(id);
  if (!run) {
    run = execution();
    map.set(id, run);
  }
  return run;
}
