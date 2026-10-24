import { describe, expect, it } from "vitest";
import {
  createUiScreen,
  readScreen,
  screenData,
  validateScreen,
} from "./progressiveUi";
import {
  presentationCss,
  validDesign,
  validResponsive,
  validStyle,
  validImage,
} from "./progressivePresentation";

describe("independent responsive UI presentation", () => {
  it("accepts authored styles and rejects executable or unbounded CSS", () => {
    expect(
      validStyle({ color: "#174b3a", width: "100%", flexGrow: 1, columns: 2 }),
    ).toBe(true);
    for (const style of [
      { backgroundImage: "url(https://example.com)" },
      { color: "red;display:none" },
      { width: "calc(100vw)" },
      { position: "fixed" },
      { fontSize: 900 },
      { __proto__: null, unknown: 1 },
    ])
      expect(validStyle(style)).toBe(false);
    expect(
      validResponsive({ md: { columns: 3 }, lg: { flexDirection: "row" } }),
    ).toBe(true);
    expect(validResponsive({ arbitrary: { columns: 2 } })).toBe(false);
  });
  it("preserves design, viewport and image references through document conversion", () => {
    const object = createUiScreen();
    const screen = readScreen(object)!;
    screen.design = {
      colors: { primary: "#174b3a", background: "#fffaf2" },
      fontFamily: "serif",
      radius: 18,
      padding: 12,
    };
    screen.viewport = { width: 390, height: 844 };
    screen.images = {
      tomato: { src: "data:image/png;base64,iVBORw0KGgo=", alt: "토마토" },
    };
    screen.ui.elements.photo = {
      type: "Image",
      props: { assetId: "tomato", fit: "cover", style: { aspectRatio: 1 } },
      children: [],
    };
    screen.ui.elements.layout.children.push("photo");
    object.data = screenData(screen);
    expect(readScreen(object)).toEqual(screen);
    expect(validateScreen(screen)).toEqual([]);
    screen.ui.elements.photo.props.assetId = "missing";
    expect(validateScreen(screen).join()).toContain("이미지");
  });
  it("rejects unsafe images and arbitrary design rules", () => {
    expect(validImage({ src: "https://tracker.invalid/a.png", alt: "" })).toBe(
      false,
    );
    expect(
      validImage({ src: "data:image/svg+xml;base64,PHN2Zz4=", alt: "" }),
    ).toBe(false);
    expect(validDesign({ colors: { primary: "url(x)" } })).toBe(false);
    expect(validDesign({ fontFamily: "https://font.invalid" })).toBe(false);
    expect(validDesign({ fontFamily: ["serif"] })).toBe(false);
  });
  it("compiles screen-local tokens and media rules without host theme inheritance", () => {
    const screen = readScreen(createUiScreen())!;
    screen.design = { colors: { primary: "#174b3a" }, fontFamily: "serif" };
    screen.ui.elements.layout.props = {
      style: { columns: 2, gap: 10 },
      responsive: { md: { columns: 4 }, xs: { columns: 2 } },
    };
    const css = presentationCss(screen);
    expect(css).toContain("--wa-primary:#174b3a");
    expect(css).toContain("@media(min-width:768px)");
    expect(css).toContain("repeat(4,minmax(0,1fr))");
    expect(css).toContain("font-family:Georgia");
    expect(css.indexOf("min-width:360px")).toBeLessThan(
      css.indexOf("min-width:768px"),
    );
  });
});
