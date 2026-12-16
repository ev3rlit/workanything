import * as T from "three";
import type { DocumentSession } from "../../document";
import { allowedAsset, digestFile, reference } from "../assets";
import { lumi, release } from "../game/lumi";
import { applyFinish } from "./surface";
import { inspect } from "./inspect";
import {
  inspectBundle,
  type Model,
  type FileGroup,
  type StoredFile,
} from "./schema";

export type Named = Blob & { name: string };
export async function readSource(
  session: DocumentSession,
  item: StoredFile,
  signal?: AbortSignal,
) {
  const file = await allowedAsset(session, item.url, signal);
  signal?.throwIfAborted();
  if (file.size !== item.bytes || (await digestFile(file)) !== item.digest)
    throw Error("첨부 크기나 해시가 변경되었습니다.");
  return new File([file], item.name, { type: item.mime });
}
export async function sources(
  session: DocumentSession,
  group: FileGroup,
  signal: AbortSignal,
) {
  return Promise.all(
    inspectBundle(group, (o) => o.bytes).map((o) =>
      readSource(session, o, signal),
    ),
  );
}

export function fileKey(input: string) {
  const value = decodeURIComponent(input.replace(/^\.\//, ""));
  if (
    !value ||
    /[\\/:?#\x00-\x1f]/.test(value) ||
    value === "." ||
    value === ".."
  )
    throw Error("외부 주소를 읽지 않습니다. 같은 폴더의 첨부를 선택하세요.");
  return value;
}
export function uniqueNames(root: T.Object3D) {
  const used = new Set<string>();
  let n = 0;
  root.traverse((o) => {
    if (!(o as T.Mesh).isMesh) return;
    const name = (o.name || "Mesh").slice(0, 140);
    let id = name;
    while (used.has(id)) id = name + "_" + ++n;
    used.add(id);
    o.name = id;
  });
}
export async function parseFiles(selected: Named[], signal: AbortSignal) {
  const [item, ...attachments] = inspectBundle(selected, (o) => o.size);
  const ext = item.name.split(".").pop()!.toLowerCase();
  const buffer = await item.arrayBuffer();
  signal.throwIfAborted();
  const byName = new Map(attachments.map((file) => [file.name, file]));
  const urls = new Set<string>(),
    used = new Set<string>(),
    failed = new Set<string>();
  const manager = new T.LoadingManager();
  let wait: Promise<void> | undefined;
  manager.onStart = () => {
    wait = new Promise((resolve) => {
      manager.onLoad = () => resolve();
    });
  };
  manager.onError = (url) => {
    failed.add(url);
  };
  manager.setURLModifier((input) => {
    if (urls.has(input)) return input;
    if (
      /^data:(image\/(?:png|jpe?g|webp|avif)|application\/(?:octet-stream|gltf-buffer));base64,/i.test(
        input,
      )
    )
      return input;
    if (
      input.startsWith("blob:") &&
      input.startsWith("blob:" + location.origin + "/") &&
      (ext === "fbx" || ext === "glb" || ext === "gltf")
    ) {
      urls.add(input);
      return input;
    }
    const name = fileKey(input);
    const file = byName.get(name);
    if (!file) throw Error("필요한 첨부가 없습니다 · " + name);
    const url = URL.createObjectURL(file);
    used.add(name);
    urls.add(url);
    return url;
  });
  let root: T.Group | undefined;
  try {
    switch (ext) {
      case "glb":
      case "gltf": {
        const { GLTFLoader } =
          await import("three/addons/loaders/GLTFLoader.js");
        const parsed = await new GLTFLoader(manager).parseAsync(buffer, "");
        root = parsed.scene;
        root.animations = parsed.animations;
        break;
      }
      case "obj": {
        const { OBJLoader } = await import("three/addons/loaders/OBJLoader.js");
        const loader = new OBJLoader(manager);
        const mtl = attachments.find((f) => /\.mtl$/i.test(f.name));
        if (mtl) {
          const { MTLLoader } =
            await import("three/addons/loaders/MTLLoader.js");
          const materials = new MTLLoader(manager).parse(await mtl.text(), "");
          used.add(mtl.name);
          loader.setMaterials(materials);
        }
        root = loader.parse(new TextDecoder().decode(buffer));
        break;
      }
      case "fbx": {
        const { FBXLoader } = await import("three/addons/loaders/FBXLoader.js");
        root = new FBXLoader(manager).parse(buffer, "");
        break;
      }
      case "usd":
      case "usda":
      case "usdc": {
        const header = new TextDecoder().decode(buffer.slice(0, 10));
        if (!header.startsWith("#usda") && !header.startsWith("PXR-USDC"))
          throw Error("USD ASCII 또는 USDC 바이너리를 선택하세요.");
        const { USDLoader } = await import("three/addons/loaders/USDLoader.js");
        root = await new Promise<T.Group>((resolve, reject) =>
          new USDLoader(manager).parse(buffer, "", resolve, reject),
        );
        break;
      }
      default:
        throw Error("지원하지 않는 모델 형식입니다.");
    }
    await wait;
    signal.throwIfAborted();
    if (failed.size) throw Error("모델의 텍스처·버퍼를 열 수 없습니다.");
    const extra = attachments.find((o) => !used.has(o.name));
    if (extra) throw Error("참조하지 않는 첨부는 제외하세요 · " + extra.name);
    uniqueNames(root);
    const result = inspect(root);
    if (
      !result.triangles ||
      result.errors ||
      result.size.some((n) => !Number.isFinite(n))
    )
      throw Error("표시 가능한 메시가 없거나 손상되었습니다.");
    return { root, result };
  } catch (e) {
    if (root) release(root);
    throw e;
  } finally {
    for (const url of urls) URL.revokeObjectURL(url);
  }
}

export async function storeFiles(
  session: DocumentSession,
  origin: string,
  project: string | undefined,
  selected: File[],
  signal: AbortSignal,
) {
  const files = inspectBundle(selected, (o) => o.size);
  const { root } = await parseFiles(files, signal);
  release(root);
  signal.throwIfAborted();
  const refs: FileGroup = [];
  for (const file of files) {
    signal.throwIfAborted();
    const copy = new Blob([file], {
      type: file.type || "application/octet-stream",
    });
    refs.push(await reference(session, origin, project, copy, file.name));
  }
  signal.throwIfAborted();
  return refs;
}

export async function loadRig(
  session: DocumentSession,
  model: Model,
  signal: AbortSignal,
) {
  if (model.files) {
    const parsed = await parseFiles(
      await sources(session, model.files, signal),
      signal,
    );
    if (model.finish) applyFinish(parsed.root, model.finish);
    return parsed;
  }
  const { root } = lumi({
    ...model.design,
    finish: model.finish ?? model.design.finish,
  });
  return { root, result: inspect(root) };
}

export async function parseEnvironment(input: Blob) {
  if (!input.size || input.size > 32 * 1024 * 1024)
    throw Error("최대 32 MiB의 HDR 파일을 선택하세요.");
  const header = await input.slice(0, 4096).text();
  const dimensions = header.match(/-Y\s+(\d+)\s+\+X\s+(\d+)/);
  if (!dimensions || Number(dimensions[1]) * Number(dimensions[2]) > 8_388_608)
    throw Error("Radiance HDR의 크기와 형식을 확인하세요.");
  const { HDRLoader } = await import("three/addons/loaders/HDRLoader.js");
  const data = new HDRLoader().parse(await input.arrayBuffer());
  if (!data.data || !data.width || !data.height || data.width < 2)
    throw Error("HDR 환경을 열 수 없습니다.");
  const texture = new T.DataTexture(
    data.data,
    data.width,
    data.height,
    T.RGBAFormat,
    data.type ?? T.HalfFloatType,
  );
  texture.colorSpace = T.LinearSRGBColorSpace;
  texture.mapping = T.EquirectangularReflectionMapping;
  texture.flipY = true;
  texture.magFilter = texture.minFilter = T.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export async function glb(root: T.Group, clips: T.AnimationClip[]) {
  const { GLTFExporter } =
    await import("three/addons/exporters/GLTFExporter.js");
  const bytes = await new GLTFExporter().parseAsync(root, {
    binary: true,
    animations: clips,
    onlyVisible: true,
  });
  if (!(bytes instanceof ArrayBuffer))
    throw Error("GLB 내보내기에 실패했습니다.");
  return new Blob([bytes], { type: "model/gltf-binary" });
}
