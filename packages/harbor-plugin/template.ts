import { inputs, controls } from "./light";
import { manifest } from "./manifest";

// The host owns object IDs, document mutations and cables. Only the initial
// composition and data are part of this template.
export function lightingTemplate(view: { width: number; height: number }) {
  const stacked = view.width < view.height;
  const small = view.width < 780 || view.height < 515;
  const short = stacked && (view.height < 670 || view.width < 310);
  const width = stacked
    ? short
      ? 416
      : view.width < 540 || view.height < 785
        ? 480
        : 720
    : small
      ? 400
      : 720;
  const height = (width * 9) / 16;
  const gap = 36;
  const gutter = short ? 30 : 94;
  const columns = stacked ? 2 : inputs.length;
  const span = stacked ? width : width * 2 + gap;
  const controlWidth = (span - gap * (columns - 1)) / columns;
  const dials = inputs.map((key, i) => ({
    key,
    ...controls[key],
    width: controlWidth,
    height: 132,
    x:
      stacked && i === inputs.length - 1
        ? (span - controlWidth) / 2
        : (i % columns) * (controlWidth + gap),
    y: height + gutter + Math.floor(i / columns) * (132 + gap),
  }));
  const cameras = [
    {
      view: "overlook",
      title: manifest.title + " · 전망대",
      x: 0,
      y: 0,
      width,
      height,
    },
    {
      view: "bridge",
      title: manifest.title + " · 다리",
      x: stacked ? 0 : width + gap,
      y: stacked ? dials.at(-1)!.y + 132 + gutter : 0,
      width,
      height,
    },
  ];
  return { cameras, dials, layout: stacked ? "columns" : "row" };
}
