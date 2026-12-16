import { useEffect, useState } from "react";
import type { Canvas } from "../../api";
import type { SurfaceProps } from "../types";
import { errorText } from "../model";
import { loadSource, projectCanvases } from "../agent/sources";
import type { Page } from "./graph";

// Reading another canvas is opt-in. A change of account, offline state or
// hidden editor discards the snapshot and cancels any pending result.
export function usePages({
  active,
  editing,
  session,
  projectId,
}: SurfaceProps) {
  const [expanded, expand] = useState(false),
    [selected, choose] = useState<string[]>([]);
  const [catalog, list] = useState<Canvas[]>([]),
    [pages, setPages] = useState<Page[]>([]);
  const [loading, busy] = useState(false),
    [failure, fail] = useState("");
  const [revision, request] = useState(0);
  const online = session.personal || session.snapshot().connection === "online";
  const enabled = !!projectId && online && active && editing;
  useEffect(() => {
    if (!enabled || !expanded) {
      setPages([]);
      busy(false);
      list([]);
      return;
    }
    let current = true;
    busy(true);
    fail("");
    void (async () => {
      const all = await projectCanvases(session, projectId);
      if (!current) return;
      list(all);
      const next: Page[] = [];
      for (const id of selected) {
        const item = all.find((p) => p.id === id);
        if (!item) throw Error("선택한 캔버스에 접근할 수 없습니다.");
        const source = await loadSource(session, projectId, id);
        if (!current) return;
        next.push({ ...source, title: item.title });
      }
      setPages(next);
    })()
      .catch((e) => {
        if (current) {
          fail(errorText(e));
          setPages([]);
          list([]);
        }
      })
      .finally(() => {
        if (current) busy(false);
      });
    return () => {
      current = false;
    };
  }, [session, projectId, enabled, selected, expanded, revision]);
  useEffect(() => {
    if (!online) {
      choose([]);
      expand(false);
    }
  }, [online]);
  function toggle(id: string) {
    setPages((prev) => prev.filter((p) => p.canvas !== id));
    choose((prev) =>
      prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id],
    );
  }
  return {
    enabled,
    expanded,
    expand,
    catalog,
    pages,
    selected,
    toggle,
    loading,
    failure,
    reload: () => request((n) => n + 1),
  };
}
