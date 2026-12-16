import { useCallback, useSyncExternalStore } from "react";
import { authScope, type Auth } from "../../api";

const changed = "workanything:wire-view";
const temporary = new Map<string, boolean>();
function subscribe(refresh: () => void) {
  window.addEventListener("storage", refresh);
  window.addEventListener(changed, refresh);
  return () => {
    window.removeEventListener("storage", refresh);
    window.removeEventListener(changed, refresh);
  };
}
// A local view choice. A project lease expires on close so it must not
// participate in the preference identity.
export function useRelatedWires(auth: Auth, canvas: string) {
  const scope = authScope({ ...auth, projectSession: undefined });
  const key =
    "workanything.relatedWires.v1." + scope + "." + encodeURIComponent(canvas);
  const read = useCallback(() => {
    if (temporary.has(key)) return temporary.get(key)!;
    try {
      return localStorage.getItem(key) === "1";
    } catch {
      return false;
    }
  }, [key]);
  const enabled = useSyncExternalStore(subscribe, read);
  const toggle = useCallback(() => {
    const next = !read();
    try {
      if (next) localStorage.setItem(key, "1");
      else localStorage.removeItem(key);
      temporary.delete(key);
    } catch {
      temporary.set(key, next);
    }
    window.dispatchEvent(new Event(changed));
  }, [read, key]);
  return [enabled, toggle] as const;
}
