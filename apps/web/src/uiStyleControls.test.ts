import { describe, expect, it } from "vitest";
import { createUiScreen, readScreen, validateScreen } from "./progressiveUi";
import {
  changeUiLeaf,
  hasExtendedUiStyle,
  inheritedUiStyle,
  nativeUiColor,
  parseUiStyleValue,
  preserveUiFieldDraft,
  uiLeaf,
  uiStylePath,
} from "./uiStyleEditing";

const fixture = () => readScreen(createUiScreen("screen"))!;

describe("general UI style editing against the current screen", () => {
  it("changes one leaf while preserving later sibling edits, IDs and connections", () => {
    const base = fixture();
    const path = ["ui", "elements", "title", "props", "text"];
    const expected = uiLeaf(base, path);
    const latest = structuredClone(base);
    latest.ui.elements.description.props.text = "다른 사용자가 고친 설명";
    latest.ui.elements.title.props.style = { color: "#174b3a" };
    latest.interactions.go = {
      id: "go",
      elementId: "button",
      event: "press",
      action: { type: "back" },
    };
    const next = changeUiLeaf(latest, path, "문화센터 클래스 예약", expected);
    expect(next.ui.elements.title.props.text).toBe("문화센터 클래스 예약");
    expect(next.ui.elements.description).toEqual(
      latest.ui.elements.description,
    );
    expect(next.ui.elements.title.props.style).toEqual({ color: "#174b3a" });
    expect(next.interactions).toEqual(latest.interactions);
    expect(next.screenId).toBe(base.screenId);
    expect(Object.keys(next.ui.elements)).toEqual(
      Object.keys(base.ui.elements),
    );
    expect(latest.ui.elements.title.props.text).toBe(
      base.ui.elements.title.props.text,
    );
  });

  it("rejects a dirty field when the same leaf changed remotely", () => {
    const base = fixture();
    const path = ["ui", "elements", "title", "props", "text"];
    const expected = uiLeaf(base, path);
    const latest = structuredClone(base);
    latest.ui.elements.title.props.text = "원격 제목";
    expect(() => changeUiLeaf(latest, path, "내 입력", expected)).toThrow(
      "입력을 보존",
    );
    expect(latest.ui.elements.title.props.text).toBe("원격 제목");
  });

  it("uses shared bounds and refuses arbitrary CSS and invalid sizes", () => {
    expect(parseUiStyleValue("fontSize", "24")).toBe(24);
    expect(parseUiStyleValue("width", "75%")).toBe("75%");
    expect(parseUiStyleValue("height", "fit-content")).toBe("fit-content");
    expect(parseUiStyleValue("color", "#174b3a")).toBe("#174b3a");
    expect(parseUiStyleValue("gap", "")).toBeUndefined();
    for (const [key, value] of [
      ["fontSize", "9"],
      ["columns", "2.5"],
      ["width", "101%"],
      ["width", "calc(100vw)"],
      ["color", "red;display:none"],
      ["fontFamily", "https://font.invalid"],
      ["gap", "NaN"],
    ])
      expect(() => parseUiStyleValue(key, value)).toThrow("허용 값");
  });

  it("resets only one responsive override and removes empty containers", () => {
    const base = fixture();
    base.ui.elements.title.props.style = { fontSize: 18, color: "#174b3a" };
    base.ui.elements.title.props.responsive = {
      sm: { fontSize: 22 },
      md: { fontSize: 28 },
    };
    const path = uiStylePath("title", "md", "fontSize");
    const next = changeUiLeaf(base, path, undefined, uiLeaf(base, path));
    expect(next.ui.elements.title.props.responsive).toEqual({
      sm: { fontSize: 22 },
    });
    expect(next.ui.elements.title.props.style).toEqual(
      base.ui.elements.title.props.style,
    );
    expect(inheritedUiStyle(next, "title", "md", "fontSize")).toEqual({
      source: "480px 이상 (sm)",
      value: 22,
    });
    const smPath = uiStylePath("title", "sm", "fontSize");
    const clean = changeUiLeaf(next, smPath, undefined, uiLeaf(next, smPath));
    expect(clean.ui.elements.title.props).not.toHaveProperty("responsive");
    expect(validateScreen(clean)).toEqual([]);
  });

  it("distinguishes an absent override from screen tokens and preserves other tokens on reset", () => {
    const base = fixture();
    base.design = {
      colors: { primary: "#174b3a", foreground: "#202631" },
      fontSize: 16,
    };
    expect(inheritedUiStyle(base, "description", "base", "fontSize")).toEqual({
      source: "구성요소 기본 크기 (화면 토큰과 별도)",
    });
    expect(uiLeaf(base, uiStylePath("title", "base", "fontSize"))).toEqual({
      present: false,
    });
    const path = ["design", "colors", "primary"];
    const next = changeUiLeaf(base, path, undefined, uiLeaf(base, path));
    expect(next.design).toEqual({
      colors: { foreground: "#202631" },
      fontSize: 16,
    });
  });

  it("does not silently upgrade a 1.0.0 screen but keeps existing text editable", () => {
    const base = fixture();
    base.catalog.version = "1.0.0";
    delete base.viewport;
    expect(hasExtendedUiStyle(base)).toBe(false);
    const stylePath = uiStylePath("title", "base", "fontSize");
    expect(() =>
      changeUiLeaf(base, stylePath, 24, uiLeaf(base, stylePath)),
    ).toThrow("전환을 먼저 검토");
    const textPath = ["ui", "elements", "title", "props", "text"];
    const next = changeUiLeaf(
      base,
      textPath,
      "예약 화면",
      uiLeaf(base, textPath),
    );
    expect(next.catalog.version).toBe("1.0.0");
    expect(next.ui.elements.title.props.text).toBe("예약 화면");
  });

  it("creates a valid viewport pair and rejects out-of-bounds screen tokens", () => {
    const base = fixture();
    delete base.viewport;
    const path = ["viewport", "width"];
    const next = changeUiLeaf(base, path, 390, uiLeaf(base, path));
    expect(next.viewport).toEqual({ width: 390, height: 560 });
    expect(() =>
      changeUiLeaf(next, ["design", "fontSize"], 33, { present: false }),
    ).toThrow("design");
    expect(() =>
      changeUiLeaf(next, ["viewport", "width"], 239, uiLeaf(next, path)),
    ).toThrow("viewport");
    expect(next.viewport!.width).toBe(390);
    const resized = changeUiLeaf(base, path, 390, uiLeaf(base, path), {
      width: 780,
      height: 920,
    });
    expect(resized.viewport).toEqual({ width: 390, height: 920 });
    expect(base).not.toHaveProperty("viewport");
  });

  it("preserves props when removing the last style and rejects untrusted paths", () => {
    const base = fixture();
    base.ui.elements.button.props.style = { color: "#174b3a" };
    const path = uiStylePath("button", "base", "color");
    const next = changeUiLeaf(base, path, undefined, uiLeaf(base, path));
    expect(next.ui.elements.button.props).toEqual({ label: "시작하기" });
    expect(() =>
      changeUiLeaf(next, ["interactions", "go"], {}, { present: false }),
    ).toThrow("속성");
    expect(() =>
      changeUiLeaf(next, ["design", "__proto__", "color"], "#fff", {
        present: false,
      }),
    ).toThrow("지원하지 않는");
  });

  it("shows a native RGB color without mutating alpha or transparent authoring values", () => {
    expect(nativeUiColor("#1a4c")).toBe("#11aa44");
    expect(nativeUiColor("#174b3a80")).toBe("#174b3a");
    expect(nativeUiColor("transparent")).toBe("#000000");
    expect(parseUiStyleValue("color", "#174b3a80")).toBe("#174b3a80");
    expect(parseUiStyleValue("color", "transparent")).toBe("transparent");
    const base = fixture();
    base.design = { colors: { primary: "#174b3a80", foreground: "#202631" } };
    const path = ["design", "colors", "primary"];
    const next = changeUiLeaf(
      base,
      path,
      parseUiStyleValue("color", ""),
      uiLeaf(base, path),
    );
    expect(next.design).toEqual({ colors: { foreground: "#202631" } });
    expect(inheritedUiStyle(base, "title", "base", "fontSize")).toEqual({
      source: "제목 단계 기본값",
      value: 28,
    });
  });

  it("retains dirty per-path input across breakpoints and still detects changes on return", () => {
    const base = fixture();
    const path = uiStylePath("title", "base", "fontSize");
    const md = uiStylePath("title", "md", "fontSize");
    const cache = new Map();
    const pending = {
      raw: "9",
      basis: uiLeaf(base, path),
      dirty: true,
      error: "허용 값: 10~96. 입력은 보존했습니다.",
    };
    preserveUiFieldDraft(cache, path.join("/"), pending);
    preserveUiFieldDraft(cache, md.join("/"), {
      raw: "30",
      basis: uiLeaf(base, md),
      dirty: true,
      error: "",
    });
    expect(cache.get(path.join("/"))).toEqual(pending);
    const latest = structuredClone(base);
    latest.ui.elements.title.props.style = { fontSize: 24 };
    expect(() =>
      changeUiLeaf(latest, path, 18, cache.get(path.join("/"))!.basis),
    ).toThrow("입력을 보존");
    preserveUiFieldDraft(cache, md.join("/"), {
      raw: "30",
      basis: uiLeaf(base, md),
      dirty: false,
      error: "",
    });
    expect(cache.has(md.join("/"))).toBe(false);
    expect(cache.get(path.join("/"))).toEqual(pending);
  });

  it("does not confuse screen tokens with component typography and color defaults", () => {
    const base = fixture();
    base.design = {
      lineHeight: 2,
      colors: { foreground: "#202631", muted: "#596579" },
    };
    expect(inheritedUiStyle(base, "title", "base", "lineHeight")).toEqual({
      value: 1.3,
      source: "제목 기본값",
    });
    expect(inheritedUiStyle(base, "button", "base", "lineHeight")).toEqual({
      value: 1.4,
      source: "버튼 기본값",
    });
    expect(inheritedUiStyle(base, "description", "base", "lineHeight")).toEqual(
      { value: 2, source: "화면 본문 줄 높이" },
    );
    expect(inheritedUiStyle(base, "description", "base", "color")).toEqual({
      value: "#596579",
      source: "화면 보조 글자색",
    });
    expect(inheritedUiStyle(base, "button", "base", "color")).toEqual({
      source: "구성요소 강조 방식 기본값",
    });
  });
});
