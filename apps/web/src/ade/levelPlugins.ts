import { lightingPlugin } from "@workanything/harbor-plugin/bundled";

export { lightingPlugin };
// Only statically registered modules run in the app's context. Installed
// packages, even with the same ID, always go through ExtensionView.
const bundled = [lightingPlugin];
export type LevelPlugin = (typeof bundled)[number];
export function levelPlugin(data: { [key: string]: unknown }) {
  return bundled.find(
    (plugin) =>
      data.renderer === plugin.renderer &&
      (data.rendererVersion === undefined ||
        data.rendererVersion === plugin.version),
  );
}
