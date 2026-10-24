import type { CanvasObject } from "./document";
export const EVIDENCE_NAMESPACE = "workanything.evidence.v1";
export type TestReport = {
  schemaVersion: 1;
  namespace: "workanything.test-report.v1";
  id: string;
  scenario: string;
  startedAt: string;
  finishedAt: string;
  commandName: string;
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  truncated: boolean;
  source: {
    workspaceId: string;
    revision: string | null;
    fingerprint: string | null;
    algorithm: string;
    verifiedByServer: false;
  };
  log: string;
  logSha256: string;
  attestation: "client-reported-local-execution";
};
export function parseReport(text: string): TestReport {
  if (text.length > 2 * 1024 * 1024)
    throw Error("검증 보고서는 최대 2MiB입니다.");
  const value = JSON.parse(text);
  if (
    value.schemaVersion !== 1 ||
    value.namespace !== "workanything.test-report.v1" ||
    typeof value.id !== "string" ||
    typeof value.scenario !== "string" ||
    value.scenario.length > 200 ||
    typeof value.log !== "string" ||
    value.log.length > 1024 * 1024 ||
    typeof value.logSha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(value.logSha256) ||
    value.attestation !== "client-reported-local-execution" ||
    !value.source ||
    typeof value.source.workspaceId !== "string" ||
    !/^[A-Za-z0-9._:-]{1,120}$/.test(value.source.workspaceId) ||
    typeof value.source.algorithm !== "string" ||
    ![null, ...Array.from({ length: 256 }, (_, i) => i)].includes(
      value.exitCode,
    ) ||
    typeof value.timedOut !== "boolean" ||
    typeof value.truncated !== "boolean" ||
    ![value.startedAt, value.finishedAt].every(
      (v) => typeof v === "string" && Number.isFinite(Date.parse(v)),
    )
  )
    throw Error("지원하는 실제 실행 보고서 schema가 아닙니다.");
  return {
    ...value,
    source: {
      workspaceId: value.source.workspaceId,
      revision:
        typeof value.source.revision === "string" &&
        /^[a-f0-9]{40,64}$/.test(value.source.revision)
          ? value.source.revision.slice(0, 256)
          : null,
      fingerprint:
        typeof value.source.fingerprint === "string" &&
        /^[a-f0-9]{64}$/.test(value.source.fingerprint)
          ? value.source.fingerprint
          : null,
      algorithm: value.source.algorithm.slice(0, 120),
      verifiedByServer: false,
    },
  };
}
export async function reportLogHash(report: TestReport) {
  return (
    Array.from(
      new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(report.log),
        ),
      ),
      (v) => v.toString(16).padStart(2, "0"),
    ).join("") === report.logSha256
  );
}
export function evidenceOf(object: CanvasObject) {
  const value = object.data.evidence as Record<string, unknown> | undefined;
  return !object.kind.startsWith("plugin:") &&
    value?.namespace === EVIDENCE_NAMESPACE
    ? value
    : undefined;
}
export function reportObject(
  report: TestReport,
  start: number,
  end: number,
  canvasRevision: string,
  targets: string[],
  logHashVerified: boolean,
): CanvasObject {
  const lines = report.log.split(/\r?\n/);
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 1 ||
    end < start ||
    end > lines.length ||
    end - start >= 400
  )
    throw Error("공유할 로그는 유효한 1–400행 구간으로 선택하세요.");
  const log = lines.slice(start - 1, end).join("\n");
  if (log.length > 64 * 1024) throw Error("공유 로그는 최대 64KiB입니다.");
  if (!logHashVerified) throw Error("원본 로그 SHA-256이 일치하지 않습니다.");
  const result = report.timedOut
    ? "시간 제한"
    : report.exitCode === 0
      ? "통과"
      : "실패";
  return {
    id: crypto.randomUUID(),
    kind: "markdown",
    title: `${result} · ${report.scenario}`,
    x: 80,
    y: 80,
    width: 560,
    height: 400,
    z: 0,
    color: "#ffffff",
    contentVersion: 1,
    text: `## ${report.scenario}\n결과: ${result} · exit ${report.exitCode ?? "없음"}\n실행: ${report.startedAt} – ${report.finishedAt}\n소스: ${report.source.workspaceId} · ${report.source.revision ?? "버전 미확인"}\n로그 ${start}–${end}행 (원본 ${lines.length}행)\n\n\`\`\`text\n${log.replaceAll("```", "` ` `")}\n\`\`\`\n\n사용자 장치에서 실행·제공한 결과입니다. 서버가 테스트 실행이나 소스 최신성을 인증하지 않습니다.`,
    data: {
      evidence: {
        namespace: EVIDENCE_NAMESPACE,
        reportId: report.id,
        scenario: report.scenario,
        result,
        exitCode: report.exitCode,
        timedOut: report.timedOut,
        truncated: report.truncated,
        startedAt: report.startedAt,
        finishedAt: report.finishedAt,
        source: report.source,
        canvasRevision,
        targetIds: targets,
        log: { start, end, total: lines.length, sha256: report.logSha256 },
        attestation: report.attestation,
        verifiedExecution: false,
      },
    },
  };
}
