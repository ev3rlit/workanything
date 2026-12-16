import { motionReduced, watchMotion } from "../../preferences";
import { useEffect, useMemo, useRef } from "react";
import type { Source } from "./binding";
import { defaults, defaultDesign, initial, HZ, settingsSchema } from "./garden";
import { initialBalance } from "../template";
import { tableFromCsv } from "../../dataObjects";
import { bindTable } from "./binding";
import { createDataObject } from "../../dataObjects";
function previewDefaults() {
  const table = createDataObject("table", 0, 0, 0, "");
  table.data.table = tableFromCsv(initialBalance);
  return canonical({
    balance: bindTable(table).balance,
    seed: 7341,
    rules: defaults,
    design: defaultDesign,
  });
}
import { factories } from "./engines";
import { type Engine } from "./engine";
import { canonical } from "../model";

// Preview uses only validated data. No project TypeScript, timers or simulation advance.
export function Idle({
  source,
  active,
  animated,
}: {
  source?: Source;
  active: boolean;
  animated: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const raw = source
    ? canonical({
        balance: source.binding.balance,
        design: source.design,
        rules: defaults,
        seed: source.seed,
      })
    : undefined;
  const settings = useMemo(
    () => settingsSchema.safeParse(JSON.parse(raw ?? previewDefaults())).data,
    [raw],
  );
  useEffect(() => {
    const node = host.current!;
    if (!settings || !active) return;

    let job: AbortController | undefined,
      engine: Engine | undefined,
      frame = 0,
      visible = false;
    function release() {
      cancelAnimationFrame(frame);
      job?.abort();
      job = undefined;
      engine?.dispose();
      engine = undefined;
    }
    function refresh() {
      release();
      if (!visible || document.hidden || !settings) return;
      const controller = new AbortController();
      job = controller;
      const canvas = document.createElement("canvas");
      const signal = controller.signal;
      const config = settings;
      const state = initial(config);
      const moving = animated && !motionReduced();
      void factories
        .three()
        .then(async (view) => {
          if (signal.aborted) return;
          const created = await view.create({
            canvas,
            settings: config,
            signal,
          });
          if (signal.aborted) {
            created.dispose();
            return;
          }
          engine = created;
          let last = 0;
          const start = performance.now();
          const draw = (time: number) => {
            if (signal.aborted) return;
            if (time - last >= 1000 / 30 - 0.5) {
              state.tick = ((time - start) * HZ) / 1000;
              created.render(state, config, "world");
              last = time;
            }
            frame = requestAnimationFrame(draw);
          };
          created.render(state, config, "world");
          if (moving) {
            node.replaceChildren(canvas);
            frame = requestAnimationFrame(draw);
          } else {
            const image = document.createElement("img");
            image.alt = "";
            image.src = canvas.toDataURL("image/png");
            node.replaceChildren(image);
            release();
          }
        })
        .catch(() => {
          if (!signal.aborted) {
            release();
            node.replaceChildren();
          }
        });
    }
    const observer = new IntersectionObserver((entries) => {
      const next = entries.at(-1)?.isIntersecting === true;
      if (visible !== next) {
        visible = next;
        refresh();
      }
    });
    observer.observe(node);
    document.addEventListener("visibilitychange", refresh);
    const stopWatching = watchMotion(refresh);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", refresh);
      stopWatching();
      release();
      node.replaceChildren();
    };
  }, [settings, active, animated]);
  return (
    <div
      className="garden-still"
      role="img"
      aria-label={source ? "게임 미리보기" : "입력 연결 전 예제 장면"}
      ref={host}
    />
  );
}
