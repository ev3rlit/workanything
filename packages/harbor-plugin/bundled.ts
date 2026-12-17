import {
  definePorts,
  finite,
  manifestPorts,
  state,
} from "@workanything/ade-sdk";
import { manifest, instructions } from "./manifest";
import { lightingTemplate } from "./template";

const bridge = new URL("./bridge.jpg", import.meta.url).href;
const overlook = new URL("./overlook.jpg", import.meta.url).href;
const night = new URL("./night.jpg", import.meta.url).href;

// Metadata and layout stay available without loading the WebGL renderer.
export const lightingPlugin = {
  id: manifest.id,
  version: manifest.packageVersion,
  // Stable document key shared with the CLI and existing .wa files.
  renderer: "three",
  instructions,
  preview: { bridge, night },
  template: lightingTemplate,
  poster: (view: unknown) => (view === "bridge" ? bridge : overlook),
  ports: definePorts({
    inputs: manifestPorts(manifest.channels).inputs,
    outputs: {
      fps: state("wa.number/v1", finite, {
        title: "프레임 제출률",
        unit: "fps",
        ttlMs: 1500,
      }),
    },
  }),
};
