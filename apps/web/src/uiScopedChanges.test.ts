import { describe, expect, it } from "vitest";
import { createUiScreen, readScreen } from "./progressiveUi";
import {
  createUiScopedChange,
  applyUiScopedChange,
  uiScopedSchemaPaths,
} from "./uiScopedChanges";
const base = () => readScreen(createUiScreen("screen"))!;
const options = {
  requestId: "request",
  objectId: "screen",
  scope: "text" as const,
  elementIds: ["title"],
};
describe("scoped UI proposals", () => {
  it("adopts accumulated manual text, layout and links with touched-path CAS while preserving unrelated peers", () => {
    const source = base(),
      final = structuredClone(source);
    final.ui.elements.title.props.text = "수동 초안에서 유지한 제목";
    final.ui.elements.layout.props.gap = 24;
    final.interactions.go = {
      id: "go",
      elementId: "button",
      event: "press",
      action: { type: "back" },
    };
    final.start = true;
    const proposal = createUiScopedChange(source, final, {
      ...options,
      scope: "accumulated",
      elementIds: [],
    });
    expect(proposal.violations).toEqual([]);
    expect(proposal.change.guards.map((guard) => guard.path)).not.toContain(
      "/ui",
    );
    const peer = structuredClone(source);
    peer.ui.elements.description.props.text = "무관한 정본 동료 변경";
    const merged = applyUiScopedChange(peer, proposal.change);
    expect(merged.conflicts).toEqual([]);
    expect(merged.screen!.ui.elements.title.props.text).toBe(
      final.ui.elements.title.props.text,
    );
    expect(merged.screen!.ui.elements.layout.props.gap).toBe(24);
    expect(merged.screen!.ui.elements.description.props.text).toBe(
      "무관한 정본 동료 변경",
    );
    expect(merged.screen!.interactions).toEqual(final.interactions);
    expect(merged.screen!.start).toBe(true);
    peer.ui.elements.title.props.text = "같은 문구를 바꾼 동료";
    expect(
      applyUiScopedChange(peer, proposal.change).conflicts.some(
        (c) => c.path === "/ui/elements/title/props/text",
      ),
    ).toBe(true);
    expect(() =>
      uiScopedSchemaPaths(source, {
        // @ts-expect-error Adoption-only scope is not a generation capability.
        scope: "accumulated",
        elementIds: [],
      }),
    ).toThrow("생성 요청");
  });
  it("requires accumulated link source/type guards, deletes link identities atomically and refuses identity changes", () => {
    const source = base(),
      final = structuredClone(source);
    final.interactions.go = {
      id: "go",
      elementId: "button",
      event: "press",
      action: { type: "back" },
    };
    const proposal = createUiScopedChange(source, final, {
      ...options,
      scope: "accumulated",
      elementIds: [],
    });
    expect(proposal.violations).toEqual([]);
    expect(proposal.change.guards.map((g) => g.path)).toContain(
      "/interactions/go/elementId",
    );
    const peer = structuredClone(source);
    peer.ui.elements.button = {
      type: "Text",
      props: { text: "바뀐 출처" },
      children: [],
    };
    expect(
      applyUiScopedChange(peer, proposal.change).conflicts.some(
        (c) => c.path === "/ui/elements/button/type",
      ),
    ).toBe(true);
    const forged = structuredClone(proposal.change);
    forged.guards = forged.guards.filter(
      (g) => g.path !== "/interactions/go/elementId",
    );
    expect(
      applyUiScopedChange(source, forged).conflicts.some((c) =>
        c.reason.includes("출처"),
      ),
    ).toBe(true);
    const without = structuredClone(final);
    without.interactions = {};
    const removed = createUiScopedChange(final, without, {
      ...options,
      scope: "accumulated",
      elementIds: [],
    });
    expect(removed.change.changes[0].path).toBe("/interactions/go");
    expect(
      applyUiScopedChange(final, removed.change).screen!.interactions,
    ).toEqual({});
    const renamed = structuredClone(final);
    renamed.screenId = "renamed";
    expect(
      createUiScopedChange(source, renamed, {
        ...options,
        scope: "accumulated",
        elementIds: [],
      }).violations.length,
    ).toBeGreaterThan(0);
    const catalog = structuredClone(source);
    catalog.catalog.version = "1.0.0";
    expect(
      createUiScopedChange(source, catalog, {
        ...options,
        scope: "accumulated",
        elementIds: [],
      }).violations.length,
    ).toBeGreaterThan(0);
  });
  it("guards the complete whole-screen baseline including absent optional fields", () => {
    const source = base(),
      candidate = structuredClone(source);
    candidate.ui.elements.title.props.text = "전체 변경";
    const proposal = createUiScopedChange(source, candidate, {
      ...options,
      scope: "screen",
      elementIds: [],
    });
    expect(proposal.violations).toEqual([]);
    expect(
      proposal.change.guards.some(
        (guard) => guard.path === "/design" && !guard.beforePresent,
      ),
    ).toBe(true);
    const peer = structuredClone(source);
    peer.ui.elements.description.props.text = "후속 문구";
    expect(
      applyUiScopedChange(peer, proposal.change).conflicts.some(
        (item) => item.path === "/ui",
      ),
    ).toBe(true);
    const stripped = structuredClone(proposal.change);
    stripped.guards = stripped.guards.filter(
      (guard) => guard.path !== "/images",
    );
    expect(
      applyUiScopedChange(source, stripped).conflicts.some((item) =>
        item.reason.includes("전체 기준"),
      ),
    ).toBe(true);
  });
  it("merges only touched fields and rejects a changed type or same-field peer value", () => {
    const source = base(),
      candidate = structuredClone(source);
    candidate.ui.elements.title.props.text = "예약";
    const { change, violations } = createUiScopedChange(
      source,
      candidate,
      options,
    );
    expect(violations).toEqual([]);
    const latest = structuredClone(source);
    latest.ui.elements.description.props.text = "동료 문구";
    const applied = applyUiScopedChange(latest, change);
    expect(applied.conflicts).toEqual([]);
    expect(applied.screen!.ui.elements.description.props.text).toBe(
      "동료 문구",
    );
    latest.ui.elements.title.type = "Text";
    delete latest.ui.elements.title.props.level;
    expect(
      applyUiScopedChange(latest, change).conflicts.some((item) =>
        item.path.endsWith("/type"),
      ),
    ).toBe(true);
    latest.ui.elements.title.props.text = "동료 제목";
    expect(
      applyUiScopedChange(latest, change).conflicts.some(
        (item) => item.current === "동료 제목" && item.proposed === "예약",
      ),
    ).toBe(true);
  });
  it("refuses changes outside scope, structural edits in text, and generated interaction changes", () => {
    const source = base(),
      candidate = structuredClone(source);
    candidate.ui.elements.description.props.text = "밖의 요소";
    expect(
      createUiScopedChange(source, candidate, options).violations.length,
    ).toBeGreaterThan(0);
    const style = structuredClone(source);
    style.ui.elements.title.props.style = { color: "#174b3a" };
    expect(
      createUiScopedChange(source, style, { ...options, scope: "layout" })
        .violations.length,
    ).toBeGreaterThan(0);
    const action = structuredClone(source);
    action.interactions.go = {
      id: "go",
      elementId: "button",
      event: "press",
      action: { type: "back" },
    };
    expect(
      createUiScopedChange(source, action, {
        ...options,
        scope: "screen",
        elementIds: [],
      }).violations.length,
    ).toBeGreaterThan(0);
  });
  it("uses recursive style leaves, preserving peer additions and enforcing whole-screen design scope", () => {
    const source = base(),
      candidate = structuredClone(source);
    candidate.ui.elements.title.props.style = { color: "#174b3a" };
    const scoped = createUiScopedChange(source, candidate, {
      ...options,
      scope: "style",
    });
    expect(scoped.violations).toEqual([]);
    const latest = structuredClone(source);
    latest.ui.elements.title.props.style = { fontSize: 22 };
    expect(
      applyUiScopedChange(latest, scoped.change).screen!.ui.elements.title.props
        .style,
    ).toEqual({ fontSize: 22, color: "#174b3a" });
    candidate.design = { colors: { primary: "#123456" } };
    expect(
      createUiScopedChange(source, candidate, { ...options, scope: "style" })
        .violations.length,
    ).toBeGreaterThan(0);
    expect(
      createUiScopedChange(source, candidate, {
        ...options,
        scope: "style",
        elementIds: [],
      }).violations,
    ).toEqual([]);
  });
  it("keeps arrays atomic and checks subtree membership and stable anchors", () => {
    const source = base(),
      candidate = structuredClone(source);
    candidate.ui.elements.extra = {
      type: "Text",
      props: { text: "새 요소" },
      children: [],
    };
    candidate.ui.elements.layout.children.push("extra");
    const scoped = createUiScopedChange(source, candidate, {
      ...options,
      scope: "elements",
      elementIds: ["layout"],
    });
    expect(scoped.violations).toEqual([]);
    expect(
      scoped.change.changes.find((item) => item.path.endsWith("/children"))!
        .after,
    ).toEqual(["title", "description", "button", "extra"]);
    const latest = structuredClone(source);
    latest.ui.elements.description.props.text = "무관한 동료 문구";
    expect(
      applyUiScopedChange(latest, scoped.change).screen!.ui.elements.description
        .props.text,
    ).toBe("무관한 동료 문구");
    latest.ui.elements.layout.children.reverse();
    expect(
      applyUiScopedChange(latest, scoped.change).conflicts.length,
    ).toBeGreaterThan(0);
    const malformed = structuredClone(scoped.change);
    malformed.changes.push({
      path: "/ui/elements/layout/children/0",
      beforePresent: true,
      before: "title",
      afterPresent: true,
      after: "extra",
    });
    expect(
      applyUiScopedChange(source, malformed).conflicts.length,
    ).toBeGreaterThan(0);
  });
});
