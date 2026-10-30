import { describe, it, expect } from "vitest";
import {
  canvasInfo,
  slideFrames,
  selectedSlides,
  followCamera,
  validCamera,
  CANVAS_INFO_ID,
  recoveryLabel,
  landingKey,
  prefersDashboard,
} from "../src/teamModel";
import { parseReport, reportObject, evidenceOf } from "../src/teamEvidence";
import type { CanvasObject } from "../src/document";
const object = (
  id: string,
  kind = "frame",
  data: Record<string, unknown> = {},
  parentId?: string,
) =>
  ({
    id,
    kind,
    title: id,
    text: "",
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    z: 0,
    color: "#fff",
    data,
    parentId,
    contentVersion: 1,
  }) satisfies CanvasObject;
describe("shared team namespaces", () => {
  it("발표와 PDF는 같은 순서·포함 선택을 사용하며 사라진 대상은 제외한다", () => {
    const items = [
      object("b", "frame", {
        presentation: { namespace: "workanything.presentation.v1", order: 1 },
      }),
      object("a", "markdown", {
        presentation: { namespace: "workanything.presentation.v1", order: 0 },
      }),
      object("note", "sticky"),
      object("hidden", "section", { hidden: true }),
    ];
    expect(selectedSlides(items, null).map((item) => item.id)).toEqual([
      "a",
      "b",
    ]);
    expect(
      selectedSlides(items, ["missing", "b", "b"]).map((item) => item.id),
    ).toEqual(["b"]);
    expect(selectedSlides(items, [])).toEqual([]);
  });
  it("restores last canvas unless dashboard was explicit; hash links win and device preferences are server/user scoped", () => {
    expect(prefersDashboard("", null, true)).toBe(false);
    expect(prefersDashboard("", "dashboard", true)).toBe(true);
    expect(
      prefersDashboard("#canvas=id&frame=f&view=1", "dashboard", true),
    ).toBe(false);
    expect(prefersDashboard("", null, false)).toBe(true);
    expect(landingKey("alice", "http://127.0.0.1:4780")).not.toBe(
      landingKey("alice", "http://127.0.0.1:4781"),
    );
    expect(landingKey("alice", "http://127.0.0.1:4780")).not.toBe(
      landingKey("bob", "http://127.0.0.1:4780"),
    );
  });
  it("preserves colliding metadata and never interprets opaque plugin payload as product evidence", () => {
    expect(
      canvasInfo([
        object(CANVAS_INFO_ID, "plugin:opaque", {
          canvasInfo: { status: "draft" },
        }),
      ]).conflict,
    ).toBe(true);
    expect(
      evidenceOf(
        object("x", "plugin:opaque", {
          evidence: { namespace: "workanything.evidence.v1" },
        }),
      ),
    ).toBeUndefined();
  });
  it("orders only top-level visible non-library frames and fits peer camera across viewport sizes", () => {
    const a = object("a", "frame", {
        presentation: { namespace: "workanything.presentation.v1", order: 2 },
      }),
      b = object("b", "section", {
        presentation: { namespace: "workanything.presentation.v1", order: 1 },
      });
    expect(
      slideFrames([
        a,
        b,
        object("child", "frame", {}, "a"),
        object("hidden", "frame", { hidden: true }),
        object("library", "frame", {
          libraryMember: {
            namespace: "workanything.library-member.v1",
            libraryId: "x",
            sourceId: "y",
          },
        }),
      ]).map((o) => o.id),
    ).toEqual(["b", "a"]);
    const camera = { x: 10, y: 20, zoom: 1, width: 1000, height: 600 };
    expect(validCamera(camera)).toBe(true);
    expect(validCamera({ ...camera, zoom: Infinity })).toBe(false);
    expect(followCamera(camera, 500, 300)).toEqual({ x: 5, y: 10, zoom: 0.5 });
    expect(recoveryLabel(undefined)).toContain("기록 없음");
  });
  it("publishes only reviewed log range with source/canvas/target references and no server attestation", () => {
    const report = parseReport(
      JSON.stringify({
        schemaVersion: 1,
        namespace: "workanything.test-report.v1",
        id: "fixture",
        scenario: "actual command",
        startedAt: "2026-10-21T00:00:00Z",
        finishedAt: "2026-10-21T00:00:01Z",
        exitCode: 1,
        timedOut: false,
        truncated: false,
        source: {
          workspaceId: "fixture",
          revision: "a".repeat(40),
          fingerprint: "b".repeat(64),
          algorithm: "git-head-and-diff-sha256-v1",
          privatePath: "must not publish",
          verifiedByServer: true,
        },
        log: "private line\nselected failed assertion\nprivate tail",
        logSha256: "c".repeat(64),
        attestation: "client-reported-local-execution",
      }),
    );
    const value = reportObject(
      report,
      2,
      2,
      "document-revision",
      ["frame"],
      true,
    );
    expect(value.text).toContain("selected failed assertion");
    expect(value.text).not.toContain("private line");
    expect(JSON.stringify(value)).not.toContain("must not publish");
    expect(value.data.evidence).toMatchObject({
      verifiedExecution: false,
      canvasRevision: "document-revision",
      targetIds: ["frame"],
      log: { start: 2, end: 2, total: 3 },
    });
    expect(() => reportObject(report, 1, 1, "revision", [], false)).toThrow(
      "SHA-256",
    );
    expect(() => parseReport("{}")).toThrow();
  });
});
