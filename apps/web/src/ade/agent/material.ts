import { floor, measures } from "../architecture/plan";
import { outputs, threshold } from "../decisions/logic";
import { mode, parameters } from "../scenarios/schema";
import { duration, positions, sequence } from "../timeline/score";
import type { AdeData } from "../model";

// The document, not transient channel values, forms the versioned request.
// Never traverse source objects, device URLs or a media asset by association.
export function authored(data: AdeData) {
  const { tool } = data;
  if (tool === "architecture") {
    if (data.viewer) throw Error("원본 평면도를 선택하세요.");
    const plan = floor(data.plan);
    const { area, volume } = measures(plan);
    return {
      tool,
      widthDm: plan.widthDm,
      depthDm: plan.depthDm,
      heightM: plan.heightM,
      areaM2: area,
      volumeM3: volume,
      rooms: plan.rooms.map(({ name, x0, x1, z0, z1 }) => ({
        name,
        x0,
        x1,
        z0,
        z1,
      })),
    };
  }
  if (tool === "scenario") {
    const scenario = mode(data.scenario);
    return {
      tool,
      scenario,
      parameters: parameters(scenario, data["settings_" + scenario]),
    };
  }
  if (tool === "decision") {
    const { rules, otherwise } = threshold(data.decision);
    const values = { ...outputs };
    for (const key of Object.keys(values) as (keyof typeof outputs)[]) {
      const raw = (data.values as Record<string, unknown> | undefined)?.[key];
      if (raw === undefined) continue;
      if (typeof raw !== "number" || !Number.isFinite(raw))
        throw Error("규칙 출력값을 확인하세요.");
      values[key] = raw;
    }
    return {
      tool,
      values,
      otherwise,
      rules: rules.map(({ all, then }) => ({ all, then })),
    };
  }
  if (tool === "timeline") {
    const score = sequence(data.score);
    const shots = positions(score.shots).map(
      ({ title, note, start, end, source }) => {
        const original = score.sources.find((o) => o.id === source);
        // A default shot name is often the original filename.
        return {
          start,
          end,
          note,
          ...(title !== original?.title ? { title } : {}),
        };
      },
    );
    return {
      tool,
      durationMs: duration(score),
      shots,
      sounds: score.sounds.map(
        ({ at, from, to, volume, fadeIn, fadeOut, reverse }) => ({
          at,
          from,
          to,
          volume,
          fadeIn,
          fadeOut,
          reverse,
        }),
      ),
      sections: score.sections.map(({ title, start, end, active }) => ({
        title,
        start,
        end,
        active,
      })),
    };
  }
}
