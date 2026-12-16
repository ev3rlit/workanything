import { encode } from "wav-encoder";
import type { Library } from "./media";
import {
  clamp,
  duration,
  envelope,
  offset,
  slices,
  type Score,
  type Listen,
  type Span,
  length,
} from "./score";

const backwards = new WeakMap<AudioBuffer, AudioBuffer>();
function reverse(ctx: BaseAudioContext, pcm: AudioBuffer) {
  let other = backwards.get(pcm);
  if (!other) {
    other = ctx.createBuffer(pcm.numberOfChannels, pcm.length, pcm.sampleRate);
    for (let i = 0; i < pcm.numberOfChannels; i++) {
      const channel = other.getChannelData(i);
      channel.set(pcm.getChannelData(i));
      channel.reverse();
    }
    backwards.set(pcm, other);
  }
  return other;
}
function schedule(
  ctx: BaseAudioContext,
  output: AudioNode,
  data: Score,
  library: Library,
  window: Span,
  clock: number,
  listen?: Listen,
) {
  const when = (t: number) => clock + (t - window.start) / 1000;
  const nodes: AudioBufferSourceNode[] = [];
  for (const part of slices(data, listen)) {
    const start = Math.max(part.start, window.start);
    const end = Math.min(part.end, window.end);
    if (end <= start) continue;
    const pcm = library.get(part.sound.source)?.audio;
    if (!pcm) throw Error("편집 중인 음원을 열지 못했습니다.");
    const source = ctx.createBufferSource();
    source.buffer = part.reversed ? reverse(ctx, pcm) : pcm;
    const gain = ctx.createGain();
    source.connect(gain).connect(output);
    const { at, fadeIn, fadeOut } = part.sound;
    gain.gain.setValueAtTime(envelope(part, start), when(start));
    for (const t of [at + fadeIn, at + length(part.sound) - fadeOut, end]) {
      if (t > start && t <= end)
        gain.gain.linearRampToValueAtTime(envelope(part, t), when(t));
    }
    const from = offset(part, start) / 1000;
    source.start(
      when(start),
      clamp(part.reversed ? pcm.duration - from : from, 0, pcm.duration),
      (end - start) / 1000,
    );
    nodes.push(source);
  }
  return nodes;
}
export async function renderAudio(
  data: Score,
  library: Library,
  volume: number,
  signal: AbortSignal,
  listen?: Listen,
) {
  const end = duration(data);
  if (!data.sounds.length || !end) throw Error("음원을 먼저 배치하세요.");
  if (volume < 0 || volume > 2 || !Number.isFinite(volume))
    throw Error("출력 음량 범위를 확인하세요.");
  const ctx = new OfflineAudioContext(2, Math.ceil(end * 44.1), 44100);
  const master = ctx.createGain();
  master.gain.value = volume;
  master.connect(ctx.destination);
  signal.throwIfAborted();
  const nodes = schedule(
    ctx,
    master,
    data,
    library,
    { start: 0, end },
    0,
    listen,
  );
  const stop = () => nodes.forEach((node) => node.stop());
  signal.addEventListener("abort", stop, { once: true });
  try {
    const mix = await ctx.startRendering();
    signal.throwIfAborted();
    const channelData = [mix.getChannelData(0), mix.getChannelData(1)];
    const bytes = await encode(
      { sampleRate: mix.sampleRate, channelData },
      { bitDepth: 16 },
    );
    signal.throwIfAborted();
    return new Blob([bytes], { type: "audio/wav" });
  } finally {
    signal.removeEventListener("abort", stop);
  }
}
// Only an explicit play action constructs a realtime AudioContext. Position
// always comes from the audio clock, even on dropped video frames and A/B swaps.
export class Transport {
  private readonly ctx = new AudioContext({ latencyHint: "interactive" });
  private readonly bus = this.ctx.createGain();
  private readonly meter = this.ctx.createAnalyser();
  private readonly values = new Float32Array(1024);
  private start = 0;
  private origin = 0;
  private current?: { bus: GainNode; nodes: AudioBufferSourceNode[] };
  constructor(volume: number) {
    this.bus.gain.value = volume;
    this.meter.fftSize = this.values.length;
    this.bus.connect(this.meter).connect(this.ctx.destination);
  }
  resume() {
    return this.ctx.resume();
  }
  get position() {
    return Math.round(
      this.start + 1000 * Math.max(0, this.ctx.currentTime - this.origin),
    );
  }
  get level() {
    this.meter.getFloatTimeDomainData(this.values);
    let total = 0;
    for (const sample of this.values) total += sample * sample;
    return Math.sqrt(total / this.values.length);
  }
  set volume(value: number) {
    this.bus.gain.setTargetAtTime(value, this.ctx.currentTime, 0.008);
  }
  play(
    data: Score,
    library: Library,
    start: number,
    end: number,
    listen?: Listen,
  ) {
    const ctx = this.ctx,
      now = ctx.currentTime;
    const bus = ctx.createGain();
    const old = this.current;
    this.start = start;
    this.origin = now;
    if (old) {
      old.bus.gain.cancelAndHoldAtTime(now);
      old.bus.gain.linearRampToValueAtTime(0, now + 0.012);
      for (const source of old.nodes) source.stop(now + 0.012);
      bus.gain.setValueAtTime(0, now);
      bus.gain.linearRampToValueAtTime(1, now + 0.012);
    }
    bus.connect(this.bus);
    const nodes = schedule(
      ctx,
      bus,
      data,
      library,
      { start, end },
      now,
      listen,
    );
    this.current = { nodes, bus };
  }
  close() {
    if (this.ctx.state !== "closed") void this.ctx.close();
    this.current = undefined;
  }
}
