import { useEffect, useRef, useState } from "react";
import type { CanvasObject, DocumentSession } from "../../document";
import { errorText, ade } from "../model";
import {
  imageUrl,
  readPixels,
  drawPixels,
  original,
  type Pixels,
} from "./pixels";

type Result = { pixels?: Pixels; digest?: string; error?: string };
export function useImage(
  session: DocumentSession,
  object?: CanvasObject,
  enabled = true,
  source = false,
  limit?: number,
): Result {
  const id = object?.id,
    src = object ? imageUrl(object) : "";
  const data = ade(object);
  const version = JSON.stringify([
    id,
    src,
    data?.asset,
    source ? null : data?.drawing,
    limit,
  ]);
  const [loaded, set] = useState<
    Result & { version: string; session: DocumentSession }
  >();
  useEffect(() => {
    if (!enabled || !object || !src) {
      set(undefined);
      return;
    }
    const ctl = new AbortController();
    const task = source ? original : readPixels;
    void task(session, object, ctl.signal, limit).then(
      (result) => {
        if (!ctl.signal.aborted) set({ session, version, ...result });
      },
      (e) => {
        if (!ctl.signal.aborted) set({ session, version, error: errorText(e) });
      },
    );
    return () => ctl.abort();
  }, [session, enabled, version, source, limit]);
  return loaded?.version === version && loaded.session === session && enabled
    ? loaded
    : {};
}
export function Raster({
  pixels,
  label,
  max = 4096,
}: {
  pixels: Pixels;
  label: string;
  max?: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const scale = Math.min(1, max / Math.max(pixels.width, pixels.height));
    node.width = Math.max(1, Math.round(pixels.width * scale));
    node.height = Math.max(1, Math.round(pixels.height * scale));
    node
      .getContext("2d")
      ?.drawImage(drawPixels(pixels), 0, 0, node.width, node.height);
    return () => {
      node.width = 1;
      node.height = 1;
    };
  }, [pixels, max]);
  return (
    <canvas ref={ref} aria-label={label} role="img" className="ade-raster" />
  );
}
export function Thumb({
  object,
  session,
  active = true,
}: {
  object: CanvasObject;
  session: DocumentSession;
  active?: boolean;
}) {
  const { pixels, error } = useImage(session, object, active, false, 240);
  return pixels ? (
    <Raster pixels={pixels} label={object.title} max={240} />
  ) : error ? (
    <span role="alert">{error}</span>
  ) : null;
}
export function SourcePicker({
  items,
  value = "",
  name,
  onChange,
  disabled,
}: {
  items: CanvasObject[];
  value?: string;
  name: string;
  onChange: (id: string) => void;
  disabled?: boolean;
}) {
  return (
    <select
      aria-label={name}
      disabled={disabled || !items.length}
      value={value}
      onChange={(e) => onChange(e.currentTarget.value)}
    >
      <option value="" disabled>
        {name}
      </option>
      {items.map((o) => (
        <option key={o.id} value={o.id}>
          {o.title}
        </option>
      ))}
    </select>
  );
}
