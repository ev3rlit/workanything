import { describe, expect, it } from "vitest";
import {
  createUiScreen,
  readScreen,
  type UiElement,
  type UiScreen,
} from "./progressiveUi";
import { declaredHexContrast, inspectUiDesignQuality } from "./uiDesignQuality";

function screen(id = "selected") {
  return readScreen(createUiScreen(id))!;
}
function insert(value: UiScreen, id: string, element: UiElement) {
  value.ui.elements[id] = element;
  value.ui.elements[value.ui.root].children.push(id);
}
const image =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==";

describe("declared UI quality diagnostics keep evidence boundaries", () => {
  it("calculates opaque sRGB contrast without rounding borderline results into a pass", () => {
    expect(declaredHexContrast("#000", "#FFFFFF")).toBe(21);
    expect(declaredHexContrast("#777", "#fff")).toBeCloseTo(4.478089, 5);
    expect(declaredHexContrast("#777", "#fff")).toBeLessThan(4.5);
    expect(declaredHexContrast("#123f", "#123456ff")).not.toBeNull();
    expect(declaredHexContrast("#1234", "#fff")).toBeNull();
    expect(declaredHexContrast("transparent", "#fff")).toBeNull();
    expect(declaredHexContrast(undefined, "#fff")).toBeNull();
  });

  it("stops non-schema diagnostics for invalid screens and retains exact schema locations", () => {
    const invalid = screen();
    invalid.ui.elements.title.props.untrustedScript = "do not execute";
    const report = inspectUiDesignQuality({ screen: invalid });
    expect(report.schema[0].errors.length).toBeGreaterThan(0);
    expect(
      report.findings.every(
        (finding) =>
          finding.category === "schema" &&
          finding.evidence === "schema" &&
          finding.severity === "error",
      ),
    ).toBe(true);
    expect(
      report.findings.some((finding) =>
        finding.reason.includes("untrustedScript"),
      ),
    ).toBe(true);
  });

  it("locates empty interactive labels and placeholder text, while treating decorative alt as a question", () => {
    const value = screen();
    value.ui.elements.button.props.label = "";
    insert(value, "name", {
      type: "Input",
      props: { name: "customer", placeholder: "이름" },
      children: [],
    });
    value.images = { photo: { src: image, alt: "자산에는 설명 있음" } };
    insert(value, "photo", {
      type: "Image",
      props: { assetId: "photo", alt: "" },
      children: [],
    });
    const report = inspectUiDesignQuality({ screen: value });
    expect(report.schema[0].errors).toEqual([]);
    for (const elementId of ["button", "name"])
      expect(
        report.findings.some(
          (finding) =>
            finding.elementId === elementId &&
            finding.title === "입력·동작의 label이 비어 있습니다" &&
            finding.evidence === "fact",
        ),
      ).toBe(true);
    expect(
      report.findings.some(
        (finding) =>
          finding.elementId === "title" &&
          finding.title === "예시·미작성 문구를 확인하세요",
      ),
    ).toBe(true);
    expect(
      report.findings.find((finding) => finding.elementId === "photo"),
    ).toMatchObject({
      severity: "review",
      evidence: "question",
      axis: "content-assets",
    });
    value.ui.elements.photo.props.alt = "도자기 수업에서 쓸 색상 견본";
    expect(
      inspectUiDesignQuality({ screen: value }).findings.some(
        (finding) => finding.elementId === "photo",
      ),
    ).toBe(false);
  });

  it("uses declared viewport and active breakpoint, labels long Korean as risk, and respects hidden ancestors", () => {
    const value = screen();
    value.viewport = { width: 390, height: 844 };
    value.ui.elements.description.props.text = "가".repeat(50);
    value.ui.elements.description.props.style = { width: 600 };
    value.ui.elements.description.props.responsive = { sm: { width: 320 } };
    let report = inspectUiDesignQuality({ screen: value });
    expect(
      report.findings.some(
        (finding) =>
          finding.elementId === "description" &&
          finding.reason.includes("style.width는 600px") &&
          finding.evidence === "risk",
      ),
    ).toBe(true);
    expect(
      report.findings.some(
        (finding) =>
          finding.elementId === "description" &&
          finding.title.includes("공백 없는 긴 한글") &&
          finding.evidence === "risk",
      ),
    ).toBe(true);
    value.viewport.width = 500;
    report = inspectUiDesignQuality({ screen: value });
    expect(
      report.findings.some((finding) =>
        finding.reason.includes("style.width는 600px"),
      ),
    ).toBe(false);
    value.ui.elements.layout.props.style = { display: "none" };
    expect(
      inspectUiDesignQuality({ screen: value }).findings.some(
        (finding) => finding.elementId,
      ),
    ).toBe(false);
  });

  it("checks explicit color pairs only and preserves ratio facts rather than a design score", () => {
    const value = screen();
    value.design = { colors: { background: "#fff", foreground: "#777" } };
    value.ui.elements.description.props.style = {
      color: "#777",
      backgroundColor: "#fff",
      fontSize: 14,
    };
    let report = inspectUiDesignQuality({ screen: value });
    expect(
      report.findings.filter((finding) =>
        finding.title.includes("대비가 낮습니다"),
      ),
    ).toHaveLength(2);
    (
      value.ui.elements.description.props.style as Record<string, unknown>
    ).fontSize = 24;
    report = inspectUiDesignQuality({ screen: value });
    expect(
      report.findings.some(
        (finding) =>
          finding.elementId === "description" &&
          finding.title.includes("대비가 낮습니다"),
      ),
    ).toBe(false);
    value.design = undefined;
    value.ui.elements.description.props.style = {
      color: "#7777",
      backgroundColor: "#fff",
    };
    expect(
      inspectUiDesignQuality({ screen: value }).findings.some((finding) =>
        finding.title.includes("대비가 낮습니다"),
      ),
    ).toBe(false);
  });

  it("reports explicit named token and field-term differences as review facts without forcing uniformity", () => {
    const first = screen("first"),
      second = screen("second");
    first.design = { colors: { primary: "#fff" } };
    second.design = { colors: { primary: "#ffffff" } };
    insert(first, "customer", {
      type: "Input",
      props: { name: "customer", label: "이름" },
      children: [],
    });
    insert(second, "person", {
      type: "Input",
      props: { name: "customer", label: "성함" },
      children: [],
    });
    let report = inspectUiDesignQuality({
      screen: first,
      flowScreens: [first, second],
    });
    expect(
      report.findings.some((finding) =>
        finding.title.includes("같은 이름의 디자인 토큰"),
      ),
    ).toBe(false);
    expect(
      report.findings.find((finding) => finding.title.includes("같은 입력 키")),
    ).toMatchObject({
      screenId: "first",
      elementId: "customer",
      evidence: "fact",
      severity: "review",
    });
    second.design!.colors!.primary = "#236346";
    report = inspectUiDesignQuality({ screen: first, flowScreens: [second] });
    expect(
      report.findings.find((finding) =>
        finding.title.includes("같은 이름의 디자인 토큰"),
      ),
    ).toMatchObject({
      evidence: "fact",
      severity: "review",
      axis: "consistency",
    });
  });

  it("asks about requested states without marking semantic absence as a schema failure", () => {
    const value = screen();
    value.interactions.go = {
      id: "go",
      elementId: "button",
      event: "press",
      action: { type: "navigate", screenId: "missing" },
    };
    const report = inspectUiDesignQuality({
      screen: value,
      brief: {
        prompt: "클래스 예약",
        screensAndStates: "빈 목록·입력 오류·완료·확인 모달",
        assumptions: [],
      },
    });
    expect(report.schema[0].errors).toEqual([]);
    const questions = report.findings.filter(
      (finding) => finding.category === "requested-state",
    );
    expect(questions.length).toBeGreaterThan(0);
    expect(
      questions.every(
        (finding) =>
          finding.evidence === "question" && finding.severity === "review",
      ),
    ).toBe(true);
    expect(
      report.findings.find((finding) =>
        finding.title.includes("연결 목적 화면"),
      ),
    ).toMatchObject({
      screenId: value.screenId,
      elementId: "button",
      evidence: "fact",
      axis: "editability",
    });
    expect(
      inspectUiDesignQuality({
        screen: value,
        flowScreens: [screen("missing")],
      }).findings.some((finding) => finding.title.includes("연결 목적 화면")),
    ).toBe(false);
  });
  it("distinguishes an intentionally empty-state review from an invalid destination schema", () => {
    const empty = screen("empty");
    empty.ui.elements = { layout: { type: "Stack", props: {}, children: [] } };
    expect(
      inspectUiDesignQuality({ screen: empty }).findings.find((finding) =>
        finding.title.includes("주요 내용이 없는 화면"),
      ),
    ).toMatchObject({
      category: "content",
      severity: "review",
      evidence: "fact",
    });
    const source = screen("source");
    source.interactions.go = {
      id: "go",
      elementId: "button",
      event: "press",
      action: { type: "navigate", screenId: "empty" },
    };
    empty.ui.elements.layout.props.unsupported = true;
    const report = inspectUiDesignQuality({
      screen: source,
      flowScreens: [empty],
    });
    expect(
      report.schema.find((value) => value.screenId === "empty")!.errors.length,
    ).toBeGreaterThan(0);
    expect(
      report.findings.some((finding) =>
        finding.title.includes("연결 목적 화면"),
      ),
    ).toBe(false);
  });
});
