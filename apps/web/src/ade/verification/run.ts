import type { CanvasObject, DocumentSession } from "../../document";
import { ade, canonical, sha256, errorText } from "../model";
import { buildEntry, compileEntry } from "../compute";
import { published } from "../workflow/data";
import { buildGame, sourceFor } from "../game/binding";
import { botReplay, playback } from "../game/replay";
import { experiment, runTrial } from "../game/experiment";
import { describeImage, difference, readPixels } from "../art/pixels";
import {
  decision,
  integrity,
  numeric,
  coverage,
  performanceCheck,
  type CheckOptions,
  type Method,
  type Verdict,
} from "./checks";

export const commands: Record<Method, string> = {
  static: "TypeScript diagnostics · src/main.ts",
  unit: "TypeScript → QuickJS · main({})",
  play: "main({ seed }) → botReplay → playback",
  replay: "playback(tape)",
  trial: "runTrial(settings, n) · every arm",
  performance: "nearest rank p95",
  mesh: "inspect(root) · indexed and non-indexed",
  style:
    "v2 · 64×64 region RGBA MAE, palette RGB RMS (≥0.1% alpha mass) and image aspect ratio",
  image: "decode → RGBA",
  pixel: "max |RGBA(a) − RGBA(b)|",
  numeric: "inclusive uniform samples",
  coverage: "required / excluded substring sets",
  reproduce:
    "wa.analysis/v1 · replay frozen projection, SHA-256 of transform, mathjs mean/median/population std",
  trace:
    "requirements → references, source versions, active test verdicts and code rules",
  lean: "Lean 4 · source, diagnostics and axioms",
  data: "published rows · Welford",
  human: "manual review",
};
function skipped(message: string): Verdict {
  return { status: "skipped", message };
}
export type Evidence = Verdict & {
  measurements?: Record<string, number>;
  tape?: unknown;
};
export type Request = {
  method: Method;
  options: CheckOptions;
  item: CanvasObject;
  reference?: CanvasObject;
  objects: CanvasObject[];
  vars?: Record<string, number>;
};
export async function inputs({ method, item, reference, objects }: Request) {
  const refs = [item],
    meta = ade(item);
  if (method === "trace" && meta?.tool === "planning") {
    const [{ traceOf }, { requirements }] = await Promise.all([
      import("../planning/trace"),
      import("../planning/schedule"),
    ]);
    const known = new Set([item.id]);
    for (const row of requirements(meta.requirements)) {
      for (const target of traceOf(objects, item.id, row).items) {
        if (
          known.has(target.id) ||
          ade(target)?.method === "trace" ||
          ade(target)?.tool === "verification"
        )
          continue;
        known.add(target.id);
        refs.push(target);
      }
    }
  }
  if ((method === "pixel" || method === "style") && reference)
    refs.push(reference);
  if (method === "play" && meta?.tool === "game") {
    for (const id of [meta.sourceId, meta.entryId]) {
      const found = objects.find((o) => o.id === id);
      if (found) refs.push(found);
    }
  }
  return refs;
}

export async function evaluate(
  session: DocumentSession,
  request: Request,
  signal: AbortSignal,
  progress?: (n: number) => void,
): Promise<Evidence> {
  const { method, item, reference, options: p, objects, vars = {} } = request;
  const data = ade(item);
  signal.throwIfAborted();
  switch (method) {
    case "reproduce": {
      if (data?.kind !== "data-report")
        return skipped("원본을 저장한 데이터 보고서를 선택하세요.");
      const { replayStudy } = await import("../laboratory/archive");
      const { passed, identical, consistent, independent, result } =
        await replayStudy(session, item, signal);
      const { stats, issues, errors } = result.summary;
      const message = !identical
        ? "기록 불일치"
        : !consistent
          ? "통계 불일치"
          : issues.length
            ? "재현 · " + issues.join(", ")
            : "입력·변환·통계 일치";
      return {
        ...decision(passed, message, {
          identical,
          consistent,
          independent,
          summary: result.summary,
        }),
        measurements: { ...stats, errors },
      };
    }
    case "trace": {
      const [{ findings }, { requirements }] = await Promise.all([
        import("../planning/trace"),
        import("../planning/schedule"),
      ]);
      const rows = requirements(data?.requirements);
      if (!rows.length) return skipped("추적할 요구사항이 없습니다.");
      const details = [];
      let problems = 0;
      for (const row of rows) {
        signal.throwIfAborted();
        const issues = await findings(objects, item.id, row);
        details.push({ id: row.id, title: row.title, issues });
        problems += issues.length;
      }
      return {
        ...decision(
          problems === 0,
          rows.length + "개 요구사항 · 확인 항목 " + problems + "건",
          details,
        ),
        measurements: { count: rows.length, errors: problems },
      };
    }
    case "lean": {
      if (data?.kind !== "lean-check")
        return skipped("Lean 검사를 먼저 실행하세요.");
      const { readProof } = await import("../math/proof");
      const proof = await readProof(session, item, signal);
      const details = {
        version: proof.version,
        sourceHash: proof.sourceHash,
        claim: proof.input.claim,
        origin: data.origin,
        diagnostics: proof.messages,
      };
      if (proof.status === "incomplete")
        return {
          status: "pending",
          message: "Lean 미완성 · 증명 필요",
          details,
        };
      return decision(
        proof.status === "proved",
        "Lean 4 기록 · " +
          (proof.status === "proved" ? "증명 확인" : "검사 실패"),
        details,
      );
    }
    case "static": {
      if (item.kind !== "code") return skipped("TypeScript 코드가 필요합니다.");
      const out = await compileEntry(item.text, signal);
      return decision(true, "TS " + out.version + " · 오류 없음", {
        version: out.version,
        artifactHash: await sha256(out.js),
      });
    }
    case "unit": {
      if (item.kind !== "code")
        return skipped("main이 있는 코드가 필요합니다.");
      const expected: unknown = JSON.parse(p.expected);
      const { value, ...build } = await buildEntry(item.text, {}, signal);
      const match = canonical(value) === canonical(expected);
      return decision(match, match ? "예상 결과 일치" : "반환값 불일치", {
        expected,
        actual: canonical(value)?.slice(0, 12000),
        ...build,
      });
    }
    case "play":
    case "replay": {
      if (method === "replay" && !data?.tape) return skipped("입력 기록 없음");
      if (method === "play" && data?.tool !== "game")
        return skipped("게임 화면을 연결하세요.");
      const build =
        method === "play"
          ? await buildGame(sourceFor(objects, item), signal)
          : undefined;
      const { tape } = playback(build ? botReplay(build.settings) : data?.tape);
      const good = p.outcome === "any" || p.outcome === tape.outcome;
      return {
        ...decision(good, tape.outcome + " · " + tape.end + " ticks", {
          outcome: tape.outcome,
          frames: tape.end + 1,
          checkpoints: tape.samples.length,
          seed: tape.settings.seed,
          artifact: build?.artifact,
        }),
        measurements: { ticks: tape.end, checkpoints: tape.samples.length },
        ...(build ? { tape } : {}),
      };
    }
    case "trial": {
      if (!data?.experiment) return skipped("저장한 실험이 없습니다.");
      const { arms } = experiment(data.experiment);
      const actual = [];
      for (const arm of arms) {
        signal.throwIfAborted();
        const { n, settings } = arm.result;
        const result = await runTrial({ n, settings }, signal, (count) =>
          progress?.((actual.length + count / n) / arms.length),
        );
        const measured = await sha256(canonical(result)),
          saved = await sha256(canonical(arm.result));
        actual.push({
          name: arm.label,
          measured,
          saved,
          match: saved === measured,
          seed: settings.seed,
          n,
          rate: result.rate,
        });
      }
      const same = actual.filter((arm) => arm.match).length;
      return {
        ...decision(
          same === arms.length,
          same + " / " + arms.length + "개 실험 일치",
          actual,
        ),
        measurements: { matched: same, arms: arms.length },
      };
    }
    case "performance": {
      const check = performanceCheck(data?.profile, p);
      return check.status === "skipped"
        ? check
        : {
            ...check,
            measurements: { p95: (check.details as { p95: number }).p95 },
          };
    }
    case "mesh": {
      if (data?.tool !== "model" && data?.tool !== "game")
        return skipped("모델을 연결하세요.");
      if (data.viewer) return skipped("연결 보기의 원본 모델을 선택하세요.");
      if (data.asset && !data.files)
        return skipped("이 형식의 메시 검사를 지원하지 않습니다.");
      const { release } = await import("../game/lumi");
      const { modelSchema } = await import("../modeling/schema");
      const { loadRig } = await import("../modeling/formats");
      const { withinBudget } = await import("../modeling/inspect");
      signal.throwIfAborted();
      const { root, result } = await loadRig(
        session,
        modelSchema.parse(data),
        signal,
      );
      try {
        const { triangles, vertices, errors, missingUV } = result;
        return {
          ...decision(
            withinBudget(result, p.triangles, p.requireUV, p.noFlat),
            triangles + " △ · UV 누락 " + missingUV + " · 오류 " + errors,
            result,
          ),
          measurements: { triangles, vertices, errors, missingUV },
        };
      } finally {
        release(root);
      }
    }
    case "style": {
      if (
        !reference ||
        reference.id === item.id ||
        ade(reference)?.kind !== "style-guide"
      )
        return skipped("스타일 가이드가 필요합니다.");
      const { guideSchema, styleDelta } = await import("../art/style");
      const guide = guideSchema.safeParse(ade(reference)?.guide);
      if (!guide.success) return skipped("가이드의 영역과 기준을 확인하세요.");
      const a = await readPixels(session, item, signal),
        b = await readPixels(session, reference, signal);
      const delta = styleDelta(guide.data, b.pixels, a.pixels);
      return {
        ...decision(
          delta.maximum <= p.tolerance,
          "최대 차이 " + delta.maximum.toFixed(2) + " · 외형 의도는 검토 필요",
          {
            guide: guide.data,
            delta,
            digests: [a.digest, b.digest],
            sampleGrid: 64,
            paletteMinimumFraction: 0.001,
            paletteBins: 512,
          },
        ),
        measurements: delta,
      };
    }
    case "image":
    case "pixel": {
      if (method === "pixel" && (!reference || reference.id === item.id))
        return skipped("다른 기준 이미지가 필요합니다.");
      const a = await readPixels(session, item, signal);
      if (method === "pixel" && reference) {
        const b = await readPixels(session, reference, signal);
        const delta = difference(a.pixels, b.pixels);
        return {
          ...decision(
            delta.max <= p.tolerance,
            "변경 " + delta.changed + " px · 최대 차이 " + delta.max,
            { ...delta, digests: [a.digest, b.digest] },
          ),
          measurements: delta,
        };
      }
      const info = describeImage(a.pixels);
      const { width, height, alpha, transparent } = info;
      const ok =
        width >= p.width &&
        height >= p.height &&
        (p.transparent === "either" ||
          (p.transparent === "opaque" ? alpha === 0 : alpha > 0));
      return {
        ...decision(
          ok,
          width + " × " + height + " · 투명도 사용 " + alpha + " px",
          { ...info, digest: a.digest },
        ),
        measurements: { width, height, alpha, transparent },
      };
    }
    case "numeric": {
      const condition =
        data?.tool === "math"
          ? { ...p, expression: String(data.formula ?? "a*x^2+b*x+c") }
          : data?.tool === "formula"
            ? { ...p, expression: String(data.formula ?? "sin(2*pi*a*x)") }
            : item.kind === "text" || item.kind === "sticky"
              ? { ...p, expression: item.text }
              : p;
      const check = numeric(condition, vars);
      return {
        ...check,
        details: {
          ...(check.details as object),
          expression: condition.expression,
        },
      };
    }
    case "coverage":
      return coverage(item.text, p.requirements);
    case "data": {
      if (
        item.kind === "database" &&
        !(item.data.snapshot as { rows?: unknown })?.rows
      )
        return skipped("먼저 조회 결과를 게시하세요.");
      const check = integrity(published(item), p);
      return {
        ...check,
        measurements: (check.details as { stats: Record<string, number> })
          .stats,
      };
    }
    case "human":
      return { status: "pending", message: p.requirements || "사람 검토 대기" };
  }
}
export async function attempt(
  ...args: Parameters<typeof evaluate>
): Promise<Evidence> {
  try {
    const result = await evaluate(...args);
    args[2].throwIfAborted();
    return result;
  } catch (e) {
    if (args[2].aborted) return { status: "cancelled", message: "검사 중단" };
    return { status: "failed", message: errorText(e).slice(0, 2000) };
  }
}
