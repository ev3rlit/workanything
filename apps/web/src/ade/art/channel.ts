import { useEffect, useMemo, useRef, useState } from "react";
import type { Change } from "@workanything/ade-sdk";
import type { SurfaceProps } from "../types";
import { imagePorts } from "../channels/contracts";
import { reading, usePorts } from "../channels/usePorts";
import { drawPixels, surface, type Pixels } from "./pixels";

function tint(input: Pixels, angle: number) {
  if (!angle) return input;
  const c = surface(input.width, input.height);
  c.filter = "hue-rotate(" + angle + "deg)";
  c.drawImage(drawPixels(input), 0, 0);
  return c.getImageData(0, 0, input.width, input.height);
}

export function useArtChannel(props: SurfaceProps, pixels?: Pixels) {
  const [input, set] = useState<Change<number>>();
  const last = useRef<Change<number> | null>(null);
  const ports = usePorts(props, imagePorts, (endpoint) =>
    endpoint.subscribe("hue", (m) => {
      last.current = m;
      set(m);
    }),
  );
  const value = reading(input);
  const outside = value !== undefined && Math.abs(value) > 180;
  const applied = !outside ? value : undefined;
  const output = useMemo(
    () => (pixels ? tint(pixels, applied ?? 0) : undefined),
    [pixels, applied],
  );
  useEffect(() => {
    const endpoint = ports.current;
    if (!endpoint) return;
    if (
      !output ||
      outside ||
      (input && input.status !== "unlinked" && input.status !== "connected")
    ) {
      for (const k of ["width", "height", "luma", "alpha"] as const)
        endpoint.clear(k);
      return;
    }
    const { width, height, data } = output;
    let luma = 0,
      alpha = 0;
    for (let k = 0; k < data.length; k += 4) {
      alpha += data[k + 3];
      luma +=
        (data[k] * 0.2126 + data[k + 1] * 0.7152 + data[k + 2] * 0.0722) *
        data[k + 3];
    }
    endpoint.publish("width", width);
    endpoint.publish("height", height);
    endpoint.publish("alpha", alpha / (width * height * 255));
    endpoint.publish("luma", alpha ? luma / (alpha * 255) : 0);
  }, [
    props.active,
    props.session,
    props.object.id,
    output,
    outside,
    input?.status,
  ]);
  const check = () => {
    if (last.current !== input || !ports.current)
      throw Error("입력 채널이 변경되었습니다.");
  };
  return { output, angle: applied, status: input?.status, outside, check };
}
