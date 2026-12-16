import * as T from "three";
import type { Model } from "./schema";

export const readable = (name: string) =>
  name
    .toLowerCase()
    .replace(/^(mixamorig|armature)[_:]?/, "")
    .replace(/[^\p{L}\p{N}]/gu, "");
export type MapEntry = Model["retargetMap"][number];
export function bindings(
  source: T.Object3D,
  target: T.Object3D,
  map: MapEntry[],
) {
  const sourceByName = new Map<string, T.Object3D>(),
    targetByName = new Map<string, T.Object3D>();
  const auto = new Map<string, T.Object3D | null>();
  target.traverse((node) => {
    if (node.name) {
      targetByName.set(node.name, node);
      const id = readable(node.name);
      auto.set(id, auto.has(id) ? null : node);
    }
  });
  source.traverse((node) => {
    if (node.name) sourceByName.set(node.name, node);
  });
  const pair = new Map<string, { from: T.Object3D; to: T.Object3D }>();
  for (const [key, from] of sourceByName) {
    const match = map.find((o) => o.from === key);
    const to = match
      ? targetByName.get(match.to)
      : (targetByName.get(key) ?? auto.get(readable(key)));
    if (to) pair.set(key, { from, to });
  }
  return pair;
}

/** Remap local animation deltas in the rest pose, preserving the destination
 * joint's pivot and proportions. Ambiguous and unbound targets stay at rest. */
export function retarget(
  source: T.Object3D,
  target: T.Object3D,
  map: MapEntry[],
) {
  const pairs = bindings(source, target, map);
  const size = (root: T.Object3D) =>
    new T.Box3().setFromObject(root).getSize(new T.Vector3()).length();
  const ratio = size(target) / Math.max(1e-8, size(source));
  const missing = new Set<string>(),
    mapped = new Set<string>();
  const clips: T.AnimationClip[] = [];
  for (const clip of source.animations) {
    const tracks: T.KeyframeTrack[] = [];
    const keys = new Set<string>();
    for (const track of clip.tracks) {
      const prop = T.PropertyBinding.parseTrackName(track.name);
      const name =
        prop.objectName === "bones" ? String(prop.objectIndex) : prop.nodeName;
      const pair = pairs.get(name);
      const width = track.getValueSize();
      if (
        !pair ||
        !(
          (prop.propertyName === "quaternion" && width === 4) ||
          (prop.propertyName === "position" && width === 3)
        )
      ) {
        missing.add(name);
        continue;
      }
      const { from, to } = pair;
      const key = to.name + "." + prop.propertyName;
      if (keys.has(key))
        throw Error("같은 관절에 두 개의 트랙이 연결됐습니다 · " + to.name);
      keys.add(key);
      const samples = track.values.slice();
      if (prop.propertyName === "quaternion") {
        const offset = to.quaternion
          .clone()
          .multiply(from.quaternion.clone().invert());
        for (let i = 0; i < samples.length; i += 4)
          new T.Quaternion()
            .fromArray(samples, i)
            .premultiply(offset)
            .normalize()
            .toArray(samples, i);
        tracks.push(new T.QuaternionKeyframeTrack(key, track.times, samples));
      } else {
        for (let i = 0; i < samples.length; i += 3)
          new T.Vector3()
            .fromArray(samples, i)
            .sub(from.position)
            .multiplyScalar(ratio)
            .add(to.position)
            .toArray(samples, i);
        tracks.push(new T.VectorKeyframeTrack(key, track.times, samples));
      }
      mapped.add(name);
    }
    if (tracks.length)
      clips.push(
        new T.AnimationClip(
          (clip.name || "Motion") + " · 전환",
          clip.duration,
          tracks,
        ),
      );
  }
  return { clips, mapped: [...mapped], missing: [...missing] };
}
