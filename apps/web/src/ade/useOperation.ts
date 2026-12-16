import { useEffect, useRef, useState } from "react";
import type { SurfaceProps } from "./types";
import { errorText } from "./model";

// One cancellable import or edit per tool visit. The producer re-checks access
// and confirms the original version immediately before writing the result.
export function useOperation({
  object,
  session,
  active,
  readOnly,
  report,
}: SurfaceProps) {
  const pending = useRef<AbortController | null>(null);
  const [busy, working] = useState(false);
  const cancel = () => pending.current?.abort();
  useEffect(
    () => () => pending.current?.abort(),
    [session, object.id, active, readOnly],
  );
  async function run(task: (signal: AbortSignal) => Promise<void>) {
    if (!active || readOnly || pending.current) return;
    const ctrl = new AbortController();
    pending.current = ctrl;
    working(true);
    report("");
    try {
      await task(ctrl.signal);
    } catch (error) {
      if (!ctrl.signal.aborted) report(errorText(error));
    } finally {
      if (pending.current === ctrl) {
        working(false);
        pending.current = null;
      }
    }
  }
  return { busy, run, cancel };
}
