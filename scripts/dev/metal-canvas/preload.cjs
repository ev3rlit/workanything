// The isolated world owns the textures and the WebGPU device. No handles,
// Node APIs or control methods are exposed to the site or to embedded frames.
if (process.isMainFrame) {
  const { sharedTexture, ipcRenderer: ipc } = require("electron");
  const fault = (e) =>
    ipc.send("metal-fault", String(e?.stack ?? e).slice(0, 800));
  const code = `
@group(0) @binding(0) var smp: sampler;
@group(0) @binding(1) var img: texture_external;
struct V { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i:u32) -> V {
   let uv = vec2f(f32((i<<1u)&2u),f32(i&2u));
   return V(vec4f(uv*vec2f(2.,-2.)+vec2f(-1.,1.),0.,1.),uv);
}
@fragment fn fs(in: V) -> @location(0) vec4f {
   return vec4f(textureSampleBaseClampToEdge(img,smp,in.uv).rgb,1.);
}`;
  let dev, pipe, smp, format, state;
  async function init() {
    const adapter = await navigator.gpu.requestAdapter({
      powerPreference: "high-performance",
    });
    if (!adapter) throw Error("WebGPU adapter unavailable");
    dev = await adapter.requestDevice();
    dev.addEventListener("uncapturederror", (e) => fault(e.error.message));
    dev.lost.then((info) => fault(info.message));
    format = navigator.gpu.getPreferredCanvasFormat();
    const module = dev.createShaderModule({ code });
    pipe = await dev.createRenderPipelineAsync({
      layout: "auto",
      vertex: { module, entryPoint: "vs" },
      fragment: { module, entryPoint: "fs", targets: [{ format }] },
      primitive: { topology: "triangle-list" },
    });
    smp = dev.createSampler({ magFilter: "linear", minFilter: "linear" });
    ipc.send("metal-ready", {
      sandbox: process.sandboxed,
      format,
      vendor: adapter.info.vendor,
      arch: adapter.info.architecture,
    });
  }
  function start(opts) {
    if (state) throw Error("overlap");
    const views = opts.ids.map((id, index) => {
      const node = document.querySelector('[data-object-id="' + id + '"]');
      if (!node) throw Error("missing object " + id);
      const canvas = document.createElement("canvas");
      canvas.dataset.metalView = String(index);
      canvas.style.cssText =
        "position:absolute;inset:0;width:100%;height:100%;display:block;border-radius:8px;z-index:2";
      canvas.width = opts.width;
      canvas.height = opts.height;
      node.append(canvas);
      const ctx = canvas.getContext("webgpu");
      ctx.configure({ device: dev, format, alphaMode: "opaque" });
      return { node, canvas, ctx, count: 0, last: 0, submitted: 0, seen: 0 };
    });
    const s = (state = {
      ...opts,
      views,
      active: true,
      started: performance.now(),
      renders: [],
      slices: [],
      events: [],
      completed: 0,
      signal: 0,
      orbit: 0,
      lift: 0,
      frames: 0,
      raf: 0,
      last: 0,
      ghost: 0,
      out: 0,
      peak: 0,
      errors: 0,
    });
    let next = 0,
      report = 10000;
    function loop(t) {
      if (!s.active) return;
      const now = performance.now(),
        elapsed = now - s.started;
      s.frames++;
      for (let j = 0; j < views.length; j++) {
        const v = views[j];
        if (v.submitted !== v.seen) {
          s.slices.push([
            elapsed,
            j,
            v.submitted,
            v.submitted - v.seen,
            now - v.last,
          ]);
          v.seen = v.submitted;
        }
      }
      if (elapsed >= report) {
        ipc.send("metal-progress", {
          elapsed,
          raf: s.frames,
          completed: s.completed,
          out: s.out,
          visible: document.visibilityState,
          slots: views.map((v) => [v.count, v.canvas.isConnected]),
          heap: performance.memory?.usedJSHeapSize,
        });
        if (s.soak) {
          // Bound renderer heap independently of duration. Save per-frame
          // measurements in the parent only every ten seconds.
          ipc.send("metal-chunk", s.renders, s.slices);
          s.renders = [];
          s.slices = [];
        }
        report += 10000;
      }
      if (!opts.hz || elapsed >= next - 0.5) {
        ipc.send(
          "metal-tick",
          elapsed,
          s.freeze ? 1.5 : elapsed / 1000,
          s.orbit,
          s.lift,
          s.signal,
        );
        next += 1000 / (opts.hz || 120);
        if (next < elapsed - 5) next = elapsed + 1000 / (opts.hz || 120);
      }
      s.raf = requestAnimationFrame(loop);
    }
    s.raf = requestAnimationFrame(loop);
  }
  sharedTexture.setSharedTextureReceiver(
    async ({ importedSharedTexture: tex }, job) => {
      let frame;
      try {
        const s = state;
        if (!s?.active) return;
        const view = s.views[job.view];
        if (!view.canvas.isConnected) throw Error("detached canvas");
        const arrived = performance.now() - s.started;
        if (job.token < view.token) {
          s.ghost++;
          return;
        }
        view.token = job.token;
        frame = tex.getVideoFrame();
        if (frame.codedWidth !== s.width || frame.codedHeight !== s.height)
          throw Error("texture size mismatch");
        const group = dev.createBindGroup({
          layout: pipe.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: smp },
            {
              binding: 1,
              resource: dev.importExternalTexture({ source: frame }),
            },
          ],
        });
        const enc = dev.createCommandEncoder();
        const pass = enc.beginRenderPass({
          colorAttachments: [
            {
              view: view.ctx.getCurrentTexture().createView(),
              clearValue: [0, 0, 0, 1],
              loadOp: "clear",
              storeOp: "store",
            },
          ],
        });
        pass.setPipeline(pipe);
        pass.setBindGroup(0, group);
        pass.draw(3);
        pass.end();
        dev.queue.submit([enc.finish()]);
        view.submitted++;
        view.last = performance.now();
        const submitted = view.last - s.started;
        s.peak = Math.max(s.peak, ++s.out);
        dev.queue
          .onSubmittedWorkDone()
          .then(() => {
            --s.out;
            view.count++;
            s.completed++;
            const done = performance.now() - s.started;
            s.renders.push([
              done,
              job.view,
              job.token,
              job.gpu,
              job.completion,
              arrived - job.at,
              submitted - job.at,
              done - job.at,
              job.signal,
            ]);
            if (
              job.signal &&
              s.events[job.signal - 1] &&
              !s.events[job.signal - 1].done
            ) {
              const ev = s.events[job.signal - 1];
              Object.assign(ev, {
                done,
                fromEvent: done - ev.at,
                fromDispatch: done - ev.stamp,
                token: job.token,
              });
            }
          })
          .catch(fault);
      } catch (e) {
        fault(e);
      } finally {
        frame?.close();
        tex.release();
      }
    },
  );
  function input(e) {
    const s = state;
    if (!s?.active || !s.interact || !e.isTrusted) return;
    const key = e.type === "keydown";
    if (key && e.code !== "ArrowRight") return;
    if (!key && !e.target.closest("canvas[data-metal-view]")) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (key) s.lift = s.lift > 0 ? -0.29 : 0.29;
    else s.orbit += 0.48;
    const at = performance.now() - s.started;
    s.events.push({
      id: ++s.signal,
      type: e.type,
      stamp: e.timeStamp - s.started,
      at,
    });
  }
  window.addEventListener("pointerdown", input, true);
  window.addEventListener("keydown", input, true);
  ipc.on("metal-start", (_, opts) => {
    try {
      start(opts);
    } catch (e) {
      fault(e);
    }
  });
  ipc.on("metal-end", async () => {
    const s = state;
    try {
      s.active = false;
      cancelAnimationFrame(s.raf);
      const elapsed = performance.now() - s.started;
      await dev.queue.onSubmittedWorkDone();
      for (const v of s.views) {
        v.ctx.unconfigure();
        v.canvas.remove();
      }
      ipc.send("metal-results", {
        elapsed,
        frames: s.frames,
        peak: s.peak,
        ghost: s.ghost,
        events: s.events,
        renders: s.renders,
        slices: s.slices,
      });
      state = undefined;
    } catch (e) {
      fault(e);
    }
  });
  window.addEventListener("DOMContentLoaded", () => init().catch(fault), {
    once: true,
  });
}
