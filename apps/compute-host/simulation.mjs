import { workerData, parentPort } from "node:worker_threads";

// Counter-indexed samples make partitions reproducible even after a retry on another host.
export function simulate({
  seed,
  offset,
  samples,
  gravity,
  height,
  variation,
}) {
  let sum = 0,
    sumSquares = 0,
    min = Infinity,
    max = 0;
  for (let i = 0; i < samples; i++) {
    let word = (seed + offset + i) >>> 0;
    word = Math.imul(word ^ (word >>> 16), 0x7feb352d);
    word = Math.imul(word ^ (word >>> 15), 0x846ca68b);
    const uniform = ((word ^ (word >>> 16)) >>> 0) / 4294967296;
    const time = Math.sqrt(
      (2 * height * (1 + (uniform * 2 - 1) * variation)) / gravity,
    );
    sum += time;
    sumSquares += time * time;
    min = Math.min(min, time);
    max = Math.max(max, time);
  }
  return { kind: "simulation", samples, sum, sumSquares, min, max };
}
if (parentPort && workerData?.kind === "simulation")
  parentPort.postMessage(simulate(workerData));
