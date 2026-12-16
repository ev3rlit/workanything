import type { FrameBatch, FrameReading } from "@workanything/ade-sdk";
import {
  autoInput,
  HZ,
  keyMap,
  type EngineId,
  type Settings,
  type State,
} from "./garden";
import { factories } from "./engines";
import { type Focus, type Engine } from "./engine";
import { Play, type Playback } from "./replay";

export type Sample = {
  tick: number;
  hp: number;
  enemies: number;
  dps: number;
  ms: number;
  cpu: number;
  gpu?: number;
  memory?: number;
};
export type RuntimeSnapshot = {
  frames?: FrameBatch;
  state: State;
  settings: Settings;
  profile: Sample[];
  renderer?: ReturnType<Engine["inspect"]>;
  error?: string;
  running: boolean;
  waiting: boolean;
  connected: boolean;
  automatic: boolean;
  replay: boolean;
  length: number;
  focus: Focus;
  keys: number;
};
export type Source = Play | Playback;

function clone(s: State) {
  return { ...s, keeper: { ...s.keeper }, echo: { ...s.echo } };
}
export function startSnapshot(source: Source): RuntimeSnapshot {
  const live = source instanceof Play;
  const frame = live ? source : source.frames[0];
  return {
    state: clone(frame.state),
    settings: frame.settings,
    profile: [],
    running: false,
    waiting: true,
    connected: false,
    automatic: false,
    replay: !live,
    length: source.tape.end,
    focus: live ? "keeper" : "world",
    keys: 0,
  };
}
export class Runtime {
  private clock = 0;
  private at = 0;
  private accumulator = 0;
  private updated = 0;
  private keyboard = new Set<string>();
  private pointers = new Map<number, number>();
  private pending = 0;
  private replayIndex = 0;
  private engine?: Engine;
  private disposed = false;
  private running = false;
  private focused: Focus = "world";
  private automatic = false;
  private readonly samples: Sample[] = [];
  private readonly controller = new AbortController();
  private error?: string;
  private run = crypto.randomUUID();
  private rows: FrameReading[] = [];
  private frames?: FrameBatch;
  private sequence = 0;
  private lastGpu = 0;
  private totalCpu = 0;
  private totalMs = 0;
  private numFrames = 0;
  private damageHistory: { tick: number; damage: number }[] = [];
  constructor(
    readonly source: Source,
    readonly canvas: HTMLCanvasElement,
    private report: (data: RuntimeSnapshot) => void,
  ) {}
  get frame() {
    return this.source instanceof Play
      ? this.source
      : this.source.frames[this.replayIndex];
  }
  get ended() {
    return this.source instanceof Play
      ? this.frame.state.outcome !== "running"
      : this.replayIndex >= this.source.tape.end;
  }
  async connect(
    id: EngineId,
    focus: Focus,
    autoplay: boolean,
    bot: boolean,
    position = 0,
  ) {
    const { signal } = this.controller;
    this.focused = focus;
    this.automatic = bot;
    if (!(this.source instanceof Play))
      this.replayIndex = Math.max(0, Math.min(this.source.tape.end, position));
    this.canvas.addEventListener(
      "webglcontextlost",
      (event) => {
        event.preventDefault();
        this.fail(Error("그래픽 연결이 끊겼습니다. 다시 연결하세요."));
      },
      { signal },
    );
    try {
      const adapter = await factories[id]();
      if (signal.aborted) return;
      const view = await adapter.create({
        canvas: this.canvas,
        settings: this.frame.settings,
        signal,
      });
      if (signal.aborted) {
        view.dispose();
        return;
      }
      this.engine = view;
      this.render();
      this.pause(!autoplay);
    } catch (error) {
      if (!signal.aborted) this.fail(error);
    }
  }
  private fail(error: unknown) {
    if (this.disposed) return;
    this.error = error instanceof Error ? error.message : String(error);
    this.pause(true);
    this.controller.abort();
    this.engine?.dispose();
    this.engine = undefined;
    this.publish();
  }
  private publish() {
    if (this.disposed) return;
    const { state, settings, keys } = this.frame;
    this.report({
      state: clone(state),
      frames: this.frames,
      settings,
      keys,
      profile: [...this.samples],
      renderer: this.engine?.inspect(),
      error: this.error,
      waiting: !this.engine && !this.error,
      connected: !!this.engine,
      running: this.running,
      automatic: this.automatic,
      replay: !(this.source instanceof Play),
      length: this.source.tape.end,
      focus: this.focused,
    });
  }
  pause(value = true) {
    if (this.disposed) return;
    if (value || this.ended || !this.engine || this.error) {
      this.running = false;
      this.clear();
      this.engine?.suspend(true);
      cancelAnimationFrame(this.clock);
    } else if (!this.running) {
      this.running = true;
      this.at = performance.now();
      this.updated = this.at;
      this.accumulator = 0;
      this.engine.suspend(false);
      this.clock = requestAnimationFrame(this.draw);
    }
    this.publish();
  }
  choose(choice: 1 | 2) {
    if (
      !(this.source instanceof Play) ||
      !this.running ||
      this.automatic ||
      this.ended ||
      this.source.state.choice ||
      this.pending & 96
    )
      return false;
    this.pending |= choice === 1 ? 32 : 64;
    return true;
  }
  key(code: string, down: boolean) {
    const value = keyMap[code];
    if (!value || !(this.source instanceof Play) || !this.running) return false;
    if (down) {
      this.keyboard.add(code);
      this.pending |= value;
    } else this.keyboard.delete(code);
    return true;
  }
  input(pointer: number, value: number) {
    if (!this.running || !(this.source instanceof Play)) return;
    if (value) {
      this.pointers.set(pointer, value);
      this.pending |= value;
    } else this.pointers.delete(pointer);
  }
  clear() {
    this.keyboard.clear();
    this.pending = 0;
    this.pointers.clear();
  }
  select(focus: Focus) {
    this.focused = focus;
    this.refresh();
  }
  bot(value: boolean) {
    this.clear();
    this.automatic = value;
    this.publish();
  }
  seek(tick: number) {
    if (
      this.source instanceof Play ||
      !Number.isInteger(tick) ||
      tick < 0 ||
      tick > this.source.tape.end
    )
      throw Error("재생 시점 범위 오류");
    this.pause();
    this.replayIndex = tick;
    this.samples.length = 0;
    this.damageHistory = [];
    this.frames = undefined;
    this.rows = [];
    this.refresh();
  }
  reconfigure() {
    this.run = crypto.randomUUID();
    this.sequence = 0;
    this.frames = undefined;
    this.rows = [];
    this.totalCpu = this.totalMs = this.numFrames = 0;
    this.refresh();
  }
  refresh() {
    if (!this.engine || this.disposed || this.error) return;
    try {
      this.render();
      this.publish();
    } catch (error) {
      this.fail(error);
    }
  }
  private render() {
    this.engine?.render(this.frame.state, this.frame.settings, this.focused);
  }
  poster() {
    if (
      this.disposed ||
      !this.engine ||
      !this.canvas.width ||
      !this.canvas.height
    )
      return;
    const thumbnail = document.createElement("canvas");
    const scale = Math.min(
      1,
      360 / Math.max(this.canvas.width, this.canvas.height),
    );
    thumbnail.width = Math.max(1, Math.round(this.canvas.width * scale));
    thumbnail.height = Math.max(1, Math.round(this.canvas.height * scale));
    const context = thumbnail.getContext("2d");
    if (!context) return;
    // Copy during the same draw, before WebGL discards the backbuffer.
    this.render();
    context.drawImage(this.canvas, 0, 0, thumbnail.width, thumbnail.height);
    thumbnail.dataset.poster = "true";
    thumbnail.setAttribute("aria-hidden", "true");
    return thumbnail;
  }
  private step() {
    if (this.source instanceof Play) {
      let keys = this.pending;
      for (const code of this.keyboard) keys |= keyMap[code];
      for (const mask of this.pointers.values()) keys |= mask;
      this.pending = 0;
      this.source.advance(
        this.automatic
          ? autoInput(this.source.state, this.source.settings)
          : keys,
      );
    } else this.replayIndex++;
    const s = this.frame.state;
    this.damageHistory.push({ tick: s.tick, damage: s.damage });
    if (this.damageHistory.length > HZ + 1) this.damageHistory.shift();
  }
  private draw = (time: number) => {
    if (this.disposed || !this.running) return;
    try {
      const start = performance.now(),
        delta = Math.max(0, time - this.at);
      this.at = time;
      this.accumulator += Math.min(delta, 250);
      while (this.accumulator >= 1000 / HZ && !this.ended) {
        this.accumulator -= 1000 / HZ;
        this.step();
      }
      this.render();
      const cpu = performance.now() - start;
      this.totalCpu += cpu;
      this.totalMs += delta;
      this.numFrames++;
      const reading: FrameReading = { ms: delta, cpu };
      const info = this.engine?.inspect();
      if (
        info?.gpu !== undefined &&
        info.gpuSequence &&
        info.gpuSequence !== this.lastGpu
      ) {
        this.lastGpu = info.gpuSequence;
        reading.gpu = info.gpu;
      }
      this.rows.push(reading);
      if (
        time - this.updated >= 100 ||
        this.ended ||
        this.rows.length === 120
      ) {
        this.updated = time;
        const { state: s } = this.frame;
        const memory = (
          performance as Performance & { memory?: { usedJSHeapSize: number } }
        ).memory?.usedJSHeapSize;
        if (memory !== undefined) reading.memory = memory / 1048576;
        this.frames = {
          run: this.run,
          first: this.sequence,
          frames: this.rows,
        };
        this.sequence += this.rows.length;
        this.rows = [];
        this.samples.push({
          tick: s.tick,
          hp: s.keeper.hp,
          enemies: Number(!!s.echo.hp),
          dps: s.damage - (this.damageHistory[0]?.damage ?? 0),
          cpu: this.totalCpu / this.numFrames,
          ms: this.totalMs / this.numFrames,
          gpu: this.engine?.inspect().gpu,
          ...(memory === undefined ? {} : { memory: memory / 1048576 }),
        });
        this.totalCpu = 0;
        this.totalMs = 0;
        this.numFrames = 0;
        if (this.samples.length > 300) this.samples.shift();
        this.publish();
      }
      if (this.ended) this.pause();
      else this.clock = requestAnimationFrame(this.draw);
    } catch (error) {
      this.fail(error);
    }
  };
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.running = false;
    this.controller.abort();
    cancelAnimationFrame(this.clock);
    this.clear();
    this.engine?.dispose();
    this.engine = undefined;
  }
}
