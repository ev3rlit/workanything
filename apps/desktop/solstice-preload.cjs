// Isolated world. Only camera values, corrected positions and GPU duration
// cross the page boundary. Native handles remain in the main process.
if (process.isMainFrame) {
  const { contextBridge, ipcRenderer, sharedTexture } = require("electron");
  const surfaces = new Map();
  let ready;
  async function initialize() {
    const adapter = await navigator.gpu?.requestAdapter({
      powerPreference: "high-performance",
    });
    if (!adapter) throw Error("WebGPU를 시작할 수 없습니다.");
    const device = await adapter.requestDevice();
    const format = navigator.gpu.getPreferredCanvasFormat();
    const code = `
      @group(0) @binding(0) var linearFilter:sampler;
      @group(0) @binding(1) var coast:texture_external;
      struct V { @builtin(position) pos:vec4f, @location(0) uv:vec2f };
      @vertex fn vs(@builtin(vertex_index) i:u32)->V {
        let xy=vec2f(f32((i<<1u)&2u),f32(i&2u));
        return V(vec4f(xy*vec2f(2.,-2.)+vec2f(-1.,1.),0.,1.),xy);
      }
      @fragment fn fs(v:V)->@location(0) vec4f {
        return vec4f(textureSampleBaseClampToEdge(coast,linearFilter,v.uv).rgb,1.);
      }
    `;
    const module = device.createShaderModule({ code });
    const pipeline = await device.createRenderPipelineAsync({
      layout: "auto",
      vertex: { module, entryPoint: "vs" },
      fragment: { module, entryPoint: "fs", targets: [{ format }] },
      primitive: { topology: "triangle-list" },
    });
    const sampler = device.createSampler({
      minFilter: "linear",
      magFilter: "linear",
    });
    device.lost.then(() => {
      ready = undefined;
      for (const surface of surfaces.values()) surface.ctx.unconfigure();
      surfaces.clear();
    });
    sharedTexture.setSharedTextureReceiver(
      async ({ importedSharedTexture: texture }, id) => {
        let frame;
        try {
          const target = surfaces.get(id);
          if (!target?.canvas.isConnected) return;
          frame = texture.getVideoFrame();
          // Reconfiguring clears the drawable. Keep the previous live image
          // through a focus/zoom change until the replacement is ready.
          if (target.width !== frame.codedWidth) {
            target.canvas.width = frame.codedWidth;
            target.canvas.height = frame.codedHeight;
            target.ctx.configure({ device, format, alphaMode: "opaque" });
            target.width = frame.codedWidth;
          }
          const group = device.createBindGroup({
            layout: pipeline.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: sampler },
              {
                binding: 1,
                resource: device.importExternalTexture({ source: frame }),
              },
            ],
          });
          const enc = device.createCommandEncoder();
          const pass = enc.beginRenderPass({
            colorAttachments: [
              {
                view: target.ctx.getCurrentTexture().createView(),
                loadOp: "clear",
                storeOp: "store",
                clearValue: [0, 0, 0, 1],
              },
            ],
          });
          pass.setPipeline(pipeline);
          pass.setBindGroup(0, group);
          pass.draw(3);
          pass.end();
          device.queue.submit([enc.finish()]);
          target.submitted++;
        } finally {
          frame?.close();
          texture.release();
        }
      },
    );
  }
  function dispose(id) {
    pending.delete(id);
    const surface = surfaces.get(id);
    if (surface) {
      surface.ctx.unconfigure();
      surfaces.delete(id);
    }
  }
  // A mounted view awaits its submission before requesting another.
  let queue = Promise.resolve();
  const pending = new Map();
  contextBridge.exposeInMainWorld("workanythingSolstice", {
    draw(id, width, view) {
      if (
        typeof id !== "string" ||
        !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id) ||
        !Array.isArray(view) ||
        view.length !== 13 ||
        !view.every(Number.isFinite) ||
        pending.has(id) ||
        pending.size >= 12 ||
        ![768, 1280, 1920, 2560, 3840].includes(width)
      )
        return Promise.resolve(null);
      const token = Symbol();
      pending.set(id, token);
      const task = queue.then(async () => {
        await (ready ??= initialize().catch((e) => {
          ready = undefined;
          throw e;
        }));
        if (pending.get(id) !== token) return null;
        for (const [key, entry] of surfaces)
          if (!entry.canvas.isConnected) dispose(key);
        let target = surfaces.get(id);
        if (!target) {
          if (surfaces.size >= 12) return null;
          const canvas = document.querySelector(
            'canvas[data-solstice="' + id + '"]',
          );
          if (!canvas?.isConnected) return null;
          const ctx = canvas.getContext("webgpu");
          if (!ctx) throw Error("WebGPU 캔버스를 열 수 없습니다.");
          target = { ctx, canvas, width: 0, submitted: 0 };
          surfaces.set(id, target);
        }
        const before = target.submitted;
        const result = await ipcRenderer.invoke(
          "desktop:solstice",
          id,
          width,
          view,
        );
        return target.submitted > before ? result : null;
      });
      queue = task
        .catch(() => {})
        .finally(() => {
          if (pending.get(id) === token) pending.delete(id);
        });
      return task;
    },
    dispose,
  });
}
