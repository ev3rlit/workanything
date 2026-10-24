import { expect, test } from "@playwright/test";
import { createServer } from "vite";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { artifactPath } from "./artifacts";
import { validateScreen, type UiScreen } from "../src/progressiveUi";

let render: (screens: UiScreen[], start?: string) => string;
let screens: UiScreen[];
test.beforeAll(async () => {
  screens = JSON.parse(
    await readFile(
      fileURLToPath(
        new URL(
          "../../../docs/features/progressive-ui/examples/harujang-screens.json",
          import.meta.url,
        ),
      ),
      "utf8",
    ),
  );
  for (const screen of screens) expect(validateScreen(screen)).toEqual([]);
  // Serialized maps can arrive in any key order after CRDT/CLI roundtrips.
  screens[0].ui.elements.products.props.responsive = {
    md: { columns: 3, gap: 20 },
    xs: { columns: 2 },
  };
  const vite = await createServer({
    root: fileURLToPath(new URL("..", import.meta.url)),
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
  });
  try {
    render = (await vite.ssrLoadModule("/src/progressiveRenderer.tsx"))
      .createReplayHtml;
  } finally {
    await vite.close();
  }
});

test("authored grocery layout reflows at four widths, retains rows and portable images", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route(/https?:\/\//, (route) => route.abort());
  const html = render(screens);
  await writeFile(artifactPath("harujang-replay.html"), html);
  for (const width of [320, 390, 768, 1200]) {
    await page.setViewportSize({ width, height: 900 });
    await page.setContent(html);
    await expect(
      page.getByRole("heading", { name: "하루장", exact: true }),
    ).toBeVisible();
    await expect(page.locator(".wa-raster img").first()).toHaveJSProperty(
      "complete",
      true,
    );
    const sizes = await page.evaluate(() => {
      const main = document.querySelector(".wa-screen")!;
      const grid = document.querySelector(
        '[data-pui-element="products"]>fieldset>:first-child',
      )!;
      const row = document.querySelector(
        '[data-pui-element="tomatoRow"]>fieldset>:first-child',
      )!;
      return {
        overflow: document.documentElement.scrollWidth > innerWidth,
        columns: getComputedStyle(grid).gridTemplateColumns.split(" ").length,
        wrap: getComputedStyle(row).flexWrap,
        background: getComputedStyle(main).backgroundColor,
        images: [...document.images].map((i) => i.naturalWidth),
      };
    });
    expect(sizes.overflow).toBe(false);
    expect(sizes.columns).toBe(width >= 768 ? 3 : width >= 360 ? 2 : 1);
    expect(sizes.wrap).toBe("nowrap");
    expect(sizes.background).toBe("rgb(248, 249, 245)");
    expect(sizes.images.every((n) => n > 0)).toBe(true);
    const price = await page
      .locator('[data-pui-element="tomatoPrice"]')
      .boundingBox();
    const button = await page
      .locator('[data-pui-element="tomatoView"] button')
      .boundingBox();
    expect(Math.abs(price!.y - button!.y)).toBeLessThan(18);
    await page.screenshot({
      path: artifactPath(`harujang-home-${width}.png`),
      fullPage: true,
    });
    await page.locator('[data-pui-element="tomatoView"] button').click();
    await expect(
      page.getByRole("heading", { name: "대추방울토마토 500g", exact: true }),
    ).toBeVisible();
    await page.getByRole("combobox", { name: "수량", exact: true }).click();
    await page.getByRole("option", { name: "2개", exact: true }).click();
    await page.evaluate(() => scrollTo(0, 0));
    await page.screenshot({
      path: artifactPath(`harujang-detail-${width}.png`),
      fullPage: true,
    });
    await page
      .getByRole("button", { name: "장바구니에 담고 확인하기" })
      .click();
    await expect(
      page.getByRole("heading", { name: "장바구니", exact: true }),
    ).toBeVisible();
    await page.evaluate(() => scrollTo(0, 0));
    await page.screenshot({
      path: artifactPath(`harujang-cart-${width}.png`),
      fullPage: true,
    });
    await page.getByRole("button", { name: "계속 장보기" }).click();
  }
  expect(errors).toEqual([]);
});

test("the same components can render a different user's typography and colors", async ({
  page,
}) => {
  const other = structuredClone(screens);
  other[0].design = {
    ...other[0].design,
    colors: {
      ...other[0].design?.colors,
      background: "#211d32",
      foreground: "#fff8e8",
      primary: "#ffbd59",
      primaryForeground: "#211d32",
      card: "#302942",
      secondary: "#3b3153",
      muted: "#c6bdd8",
      border: "#665678",
    },
    fontFamily: "serif",
    radius: 2,
  };
  const colors: Record<string, string> = {
    "#ffffff": "#302942",
    "#e9efe7": "#3b3153",
    "#e5ebe1": "#3b3153",
    "#235b42": "#ffbd59",
    "#53665a": "#c6bdd8",
  };
  for (const element of Object.values(other[0].ui.elements)) {
    const style = element.props.style as
      Record<string, string | number> | undefined;
    if (!style) continue;
    for (const key of ["color", "backgroundColor", "borderColor"])
      if (typeof style[key] === "string" && colors[style[key]])
        style[key] = colors[style[key]];
    if (style.borderRadius !== undefined) style.borderRadius = 2;
    if (style.backgroundColor === "#ffbd59") style.color = "#211d32";
  }
  await page.setContent(render(other));
  await expect(page.locator(".wa-screen")).toHaveCSS(
    "background-color",
    "rgb(33, 29, 50)",
  );
  await expect(page.locator(".wa-screen")).toHaveCSS("font-family", /Georgia/);
  await page.screenshot({
    path: artifactPath("independent-user-theme.png"),
    fullPage: true,
  });
});
