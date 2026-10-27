import {
  _electron,
  expect,
  test,
  type ElectronApplication,
  type Locator,
  type Page,
} from "@playwright/test";
import { createServer } from "vite";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { TEST_RUN_DIR } from "./artifacts";

const repository = resolve(import.meta.dirname, "../../..");
const sourceFiles = [
  "apps/web/src/App.tsx",
  "apps/web/src/CanvasView.tsx",
  "apps/web/src/DockWorkspace.tsx",
  "apps/web/src/docking.ts",
  "apps/web/src/DesignCommands.tsx",
  "apps/web/src/design-commands.css",
  "apps/web/src/canvas-chrome.css",
  "apps/web/src/PresentationView.tsx",
  "apps/web/src/ProgressivePanel.tsx",
  "apps/web/src/progressive-panel.css",
  "apps/web/src/UiStyleControls.tsx",
  "apps/web/src/ui-style-controls.css",
  "apps/web/src/style.css",
  "apps/web/src/progressiveSession.ts",
  "apps/web/tests/design-prototyping-layout.e2e.ts",
];
async function hashes() {
  return Object.fromEntries(
    await Promise.all(
      sourceFiles.map(async (path) => [
        path,
        createHash("sha256")
          .update(await readFile(join(repository, path)))
          .digest("hex"),
      ]),
    ),
  );
}
type Rect = { x: number; y: number; width: number; height: number };
type Probe = {
  rect: Rect | null;
  visible: boolean;
  clear: boolean;
  hits: { x: number; y: number; clear: boolean; hit: string | null }[];
  note?: string;
};
const longName =
  "동네 문화센터 — 초보자와 가족이 함께하는 주말 도예 클래스 예약 화면과 긴 한국어 입력 상태";
const viewports = [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
  { width: 390, height: 844 },
];
const zooms = [0.5, 1, 2];
const surface = (page: Page) => page.getByTestId("canvas-surface");
const panel = (page: Page) => page.locator(".pui-panel:visible");
async function command(page: Page, name: string) {
  await page.getByRole("button", { name: "명령 검색", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "명령 검색", exact: true });
  await dialog.getByLabel("명령 검색어", { exact: true }).fill(name);
  await dialog.getByRole("option", { name: new RegExp(`^${name}`) }).click();
  await expect(dialog).not.toBeVisible();
}
async function canvasVisible(page: Page) {
  if (!(await surface(page).isVisible()))
    await page
      .getByRole("button", { name: "속성 패널 닫기", exact: true })
      .click();
  await expect(surface(page)).toBeVisible();
}
async function probe(target: Locator, clip?: Rect): Promise<Probe> {
  if (!(await target.count()))
    return {
      rect: null,
      visible: false,
      clear: false,
      hits: [],
      note: "not mounted",
    };
  const rect = await target.boundingBox();
  if (!rect)
    return { rect, visible: false, clear: false, hits: [], note: "hidden" };
  return target.evaluate(
    (element, { rect, clip }) => {
      const left = Math.max(rect.x, clip?.x ?? 0, 0),
        top = Math.max(rect.y, clip?.y ?? 0, 0),
        right = Math.min(
          rect.x + rect.width,
          clip ? clip.x + clip.width : innerWidth,
          innerWidth,
        ),
        bottom = Math.min(
          rect.y + rect.height,
          clip ? clip.y + clip.height : innerHeight,
          innerHeight,
        );
      if (right <= left || bottom <= top)
        return {
          rect,
          visible: false,
          clear: false,
          hits: [],
          note: "outside visible canvas or viewport",
        };
      const points = [
        { x: (left + right) / 2, y: (top + bottom) / 2 },
        {
          x: left + Math.min(8, (right - left) / 4),
          y: top + Math.min(8, (bottom - top) / 4),
        },
        {
          x: right - Math.min(8, (right - left) / 4),
          y: bottom - Math.min(8, (bottom - top) / 4),
        },
      ];
      const hits = points.map((point) => {
        const hit = document.elementFromPoint(point.x, point.y);
        return {
          ...point,
          clear: hit === element || (!!hit && element.contains(hit)),
          hit: hit ? `${hit.tagName}.${hit.getAttribute("class") ?? ""}` : null,
        };
      });
      return {
        rect,
        visible: true,
        clear: hits.every((hit) => hit.clear),
        hits,
      };
    },
    { rect, clip },
  );
}
async function inputProbe(page: Page, clip: Rect): Promise<Probe> {
  const iframe = page.getByTestId("object-ui-screen").locator("iframe"),
    frameRect = await iframe.boundingBox();
  if (!frameRect)
    return {
      rect: null,
      visible: false,
      clear: false,
      hits: [],
      note: "frame hidden",
    };
  const child = await page
    .getByTestId("object-ui-screen")
    .frameLocator("iframe")
    .getByLabel("예약자 이름", { exact: true })
    .evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        innerWidth,
        innerHeight,
      };
    });
  const rect = {
    x: frameRect.x + (child.x / child.innerWidth) * frameRect.width,
    y: frameRect.y + (child.y / child.innerHeight) * frameRect.height,
    width: (child.width / child.innerWidth) * frameRect.width,
    height: (child.height / child.innerHeight) * frameRect.height,
  };
  return iframe.evaluate(
    (frame, { rect, clip }) => {
      const left = Math.max(rect.x, clip.x, 0),
        top = Math.max(rect.y, clip.y, 0),
        right = Math.min(rect.x + rect.width, clip.x + clip.width, innerWidth),
        bottom = Math.min(
          rect.y + rect.height,
          clip.y + clip.height,
          innerHeight,
        );
      if (right <= left || bottom <= top)
        return {
          rect,
          visible: false,
          clear: false,
          hits: [],
          note: "selected input outside visible canvas; inspector alternative measured separately",
        };
      // The centre alone misses a popup covering one side of a wide input.
      // Keep samples inside the control rather than on its rounded corners.
      const points = [0.1, 0.5, 0.9].map((fraction) => ({
        x: left + (right - left) * fraction,
        y: (top + bottom) / 2,
      }));
      const hits = points.map((point) => {
        const hit = document.elementFromPoint(point.x, point.y);
        return {
          ...point,
          clear: hit === frame,
          hit: hit ? `${hit.tagName}.${hit.getAttribute("class") ?? ""}` : null,
        };
      });
      return {
        rect,
        visible: true,
        clear: hits.every((hit) => hit.clear),
        hits,
      };
    },
    { rect, clip },
  );
}
async function readLayout(page: Page, suffix: "wide" | "compact") {
  return page.evaluate(
    (suffix) =>
      Object.fromEntries(
        Object.entries(localStorage).filter(
          ([key]) =>
            key.startsWith("workanything.docking.v1.") &&
            key.endsWith(`.${suffix}`),
        ),
      ),
    suffix,
  );
}
async function setupLargeFixture(page: Page) {
  await page
    .getByRole("button", { name: "빈 캔버스로 시작", exact: true })
    .click();
  await page.getByRole("button", { name: "시안 만들기", exact: true }).click();
  await expect(page.getByTestId("object-ui-screen")).toHaveCount(1);
  await panel(page)
    .locator("summary")
    .filter({ hasText: "UI Spec JSON 편집" })
    .click();
  const editor = page.getByLabel("UI Spec JSON", { exact: true });
  const fixture = JSON.parse(await editor.inputValue());
  fixture.viewport = { width: 900, height: 1200 };
  fixture.ui.elements = {
    layout: {
      type: "Stack",
      props: { direction: "vertical", gap: 18, padding: 24 },
      children: ["title", "description", "name", "button", "card"],
    },
    title: {
      type: "Heading",
      props: { text: longName, level: 1 },
      children: [],
    },
    description: {
      type: "Text",
      props: {
        text: "지역 주민 누구나 주말 수업에 참여할 수 있습니다. 긴 한국어 안내와 입력 오류 설명이 여러 줄로 표시되어도 예약자 이름과 다음 동작을 찾을 수 있어야 합니다.",
      },
      children: [],
    },
    name: {
      type: "Input",
      props: {
        name: "reservationName",
        label: "예약자 이름",
        placeholder: "신청자 이름을 입력하세요",
      },
      children: [],
    },
    button: {
      type: "Button",
      props: { label: "참여 인원과 예약 내용을 확인하고 다음 단계로" },
      children: [],
    },
    card: {
      type: "Card",
      props: {
        title: "참여 전 확인 사항",
        description:
          "준비물과 취소 안내를 확인하세요. 예약 변경은 신청한 문화센터에 문의할 수 있습니다.",
      },
      children: [],
    },
  };
  await editor.fill(JSON.stringify(fixture));
  await panel(page)
    .getByRole("button", { name: "JSON 적용", exact: true })
    .click();
  for (const [name, value] of [
    ["너비", "900"],
    ["높이", "1200"],
  ]) {
    const input = page.getByLabel(name, { exact: true });
    await input.fill(value);
    await input.press("Tab");
  }
  await page.getByLabel("오브젝트 이름", { exact: true }).fill(longName);
  await expect(page.locator(".save-status:visible")).toContainText(
    "이 기기에 저장됨",
  );
  return fixture;
}
async function matrix(page: Page, directory: string, runtime: string) {
  const before = await hashes(),
    records: unknown[] = [],
    findings: string[] = [],
    pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  const fixture = await setupLargeFixture(page);
  let wideBeforeCompact: Record<string, string> = {};
  const addFinding = (label: string, result: Probe) => {
    if (result.visible && !result.clear) findings.push(label);
  };
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    if (viewport.width === 390)
      wideBeforeCompact = await readLayout(page, "wide");
    for (const zoom of zooms) {
      const key = `${viewport.width}-${Math.round(zoom * 100)}`;
      await command(page, "선택 화면 수정");
      await panel(page)
        .getByLabel("UI 요소 선택", { exact: true })
        .selectOption("name");
      await panel(page)
        .getByRole("button", { name: "배치", exact: true })
        .click();
      await canvasVisible(page);
      // Explicit, recorded baseline for each matrix cell: Fit once, then send
      // actual Ctrl+wheel input around the canvas centre. No test mutates the
      // camera or silently pans a hidden target into view.
      await page
        .getByRole("button", { name: "모두 보기", exact: true })
        .click();
      const initialZoom = await page
          .locator(".canvas-world")
          .evaluate(
            (element) => new DOMMatrix(getComputedStyle(element).transform).a,
          ),
        canvas = (await surface(page).boundingBox())!,
        deltaY = -Math.log(zoom / initialZoom) / 0.008;
      await page.mouse.move(
        canvas.x + canvas.width / 2,
        canvas.y + canvas.height / 2,
      );
      await page.keyboard.down("Control");
      await page.mouse.wheel(0, deltaY);
      await page.keyboard.up("Control");
      await expect(page.locator(".zoom-value")).toHaveText(
        `${Math.round(zoom * 100)}%`,
      );
      await command(page, "선택 화면 수정");
      await expect(
        panel(page).getByLabel("UI 요소 선택", { exact: true }),
      ).toHaveValue("name");
      await canvasVisible(page);
      const clip = (await surface(page).boundingBox())!,
        workspace = (await page.getByTestId("canvas-workspace").boundingBox())!,
        move = await probe(page.locator(".object-move-handle"), clip),
        resize = await probe(
          page.locator(".object-ui-screen .resize-handle"),
          clip,
        ),
        selectedInput = await inputProbe(page, clip),
        trigger = await probe(
          page.getByRole("button", { name: "시안 도구 열기", exact: true }),
          workspace,
        );
      addFinding(`${key}:move-handle`, move);
      addFinding(`${key}:resize-handle`, resize);
      addFinding(`${key}:selected-input-before-popup`, selectedInput);
      addFinding(`${key}:context-trigger`, trigger);
      const cameraBeforeContext = await page
          .locator(".canvas-world")
          .getAttribute("style"),
        // The compact inspector intentionally hides the canvas after this
        // real click. Read its route from the mounted DOM, including hidden
        // state; an accessible-role lookup would no longer find that button.
        contextTrigger = page.locator('[aria-label="시안 도구 열기"]');
      await contextTrigger.click();
      const popover = page.getByRole("group", {
        name: "시안 작업",
        exact: true,
      });
      await expect
        .poll(
          async () =>
            ((await contextTrigger.getAttribute("data-design-tool-route")) ===
              "inspector" &&
              (await panel(page).isVisible())) ||
            (await popover.isVisible()),
        )
        .toBe(true);
      const contextRoute = await contextTrigger.getAttribute(
        "data-design-tool-route",
      );
      let popoverRect: Rect | null = null,
        popupButtons: Probe[] = [],
        selectedInputAfterContext: Probe | null = null,
        fallbackInput: Probe | null = null;
      if (contextRoute === "inspector") {
        await expect(popover).not.toBeVisible();
        await expect(panel(page)).toBeVisible();
        await expect(
          panel(page).getByLabel("UI 요소 선택", { exact: true }),
        ).toHaveValue("name");
        const input = page.getByLabel("입력 레이블", { exact: true });
        await input.scrollIntoViewIfNeeded();
        await input.focus();
        fallbackInput = await probe(input);
        addFinding(`${key}:inspector-context-alternative`, fallbackInput);
      } else {
        await expect(popover).toBeVisible();
        popoverRect = (await popover.boundingBox())!;
        for (const button of await popover.getByRole("button").all()) {
          await button.scrollIntoViewIfNeeded();
          popupButtons.push(
            await probe(button, (await popover.boundingBox())!),
          );
        }
        selectedInputAfterContext = await inputProbe(
          page,
          (await surface(page).boundingBox())!,
        );
        popupButtons.forEach((value, index) =>
          addFinding(`${key}:popup-command-${index}`, value),
        );
        addFinding(
          `${key}:selected-input-with-popup`,
          selectedInputAfterContext,
        );
        if (
          popoverRect.x < workspace.x - 1 ||
          popoverRect.x + popoverRect.width >
            workspace.x + workspace.width + 1 ||
          popoverRect.y < workspace.y - 1 ||
          popoverRect.y + popoverRect.height >
            workspace.y + workspace.height + 1
        )
          findings.push(`${key}:popover-outside-workspace`);
      }
      await page.screenshot({
        path: join(directory, `${runtime}-${key}-context.png`),
      });
      if (contextRoute === "popover") {
        await page.keyboard.press("Escape");
        await expect(popover).not.toBeVisible();
      }
      await canvasVisible(page);
      expect(await page.locator(".canvas-world").getAttribute("style")).toBe(
        cameraBeforeContext,
      );
      await page
        .getByRole("button", { name: "명령 검색", exact: true })
        .click();
      const dialog = page.getByRole("dialog", {
        name: "명령 검색",
        exact: true,
      });
      const searchInput = await probe(
        dialog.getByLabel("명령 검색어", { exact: true }),
      );
      addFinding(`${key}:command-search-input`, searchInput);
      await dialog
        .getByLabel("명령 검색어", { exact: true })
        .fill("시안 스타일");
      await dialog.getByRole("option", { name: /^시안 스타일/ }).click();
      const inputLabel = page.getByLabel("입력 레이블", { exact: true });
      await inputLabel.scrollIntoViewIfNeeded();
      await inputLabel.focus();
      const inspectorInput = await probe(inputLabel);
      addFinding(`${key}:inspector-selected-input`, inspectorInput);
      const widthInput = page.getByLabel("기준 화면 너비", { exact: true });
      await widthInput.scrollIntoViewIfNeeded();
      await widthInput.focus();
      const inspectorViewport = await probe(widthInput),
        headerCommand = await probe(
          page.getByRole("button", { name: "명령 검색", exact: true }),
        );
      addFinding(`${key}:inspector-viewport`, inspectorViewport);
      addFinding(`${key}:header-command`, headerCommand);
      await expect(widthInput).toHaveValue("900");
      await page.screenshot({
        path: join(directory, `${runtime}-${key}-inspector.png`),
      });
      await canvasVisible(page);
      const record = {
        viewport,
        targetZoom: zoom,
        actualZoom: await page
          .locator(".canvas-world")
          .evaluate(
            (element) => new DOMMatrix(getComputedStyle(element).transform).a,
          ),
        explicitSetup: {
          fitZoom: initialZoom,
          ctrlWheelDeltaY: deltaY,
          anchor: "canvas centre",
          automaticPanOrCameraMutation: false,
        },
        canvas: clip,
        workspace,
        move,
        resize,
        selectedInput,
        trigger,
        contextRoute,
        fallbackInput,
        popoverRect,
        popupButtons,
        selectedInputAfterContext,
        searchInput,
        inspectorInput,
        inspectorViewport,
        headerCommand,
      };
      records.push(record);
      await writeFile(
        join(directory, `${runtime}-${key}-measurement.json`),
        JSON.stringify(record, null, 2),
        { encoding: "utf8", flag: "wx" },
      );
    }
  }
  const wideAfterCompact = await readLayout(page, "wide"),
    compactBeforeWide = await readLayout(page, "compact");
  expect(wideAfterCompact).toEqual(wideBeforeCompact);
  await page.setViewportSize(viewports[0]);
  await expect(page.locator(".dock-workspace")).not.toHaveClass(/dock-compact/);
  await canvasVisible(page);
  // A native hidden Electron window can acknowledge its new viewport before
  // FlexLayout has repainted the wide columns. Capture the maximize baseline
  // only after the real wide canvas, rather than the old 390px tab, exists.
  await expect
    .poll(async () => (await surface(page).boundingBox())?.width ?? 0)
    .toBeGreaterThan(600);
  const compactAfterWide = await readLayout(page, "compact");
  expect(compactAfterWide).toEqual(compactBeforeWide);
  const beforeMax = (await surface(page).boundingBox())!,
    cameraBeforeMax = await page.locator(".canvas-world").getAttribute("style");
  const canvasTitle = (
    await page.locator(".canvas-title:visible").innerText()
  ).trim();
  await page
    .locator(".flexlayout__tab_button")
    .filter({ hasText: new RegExp(`^${canvasTitle}$`) })
    .click();
  const layoutMenu = page.locator(".dock-layout-toolbar details");
  await layoutMenu.locator("summary").click();
  await page
    .getByRole("button", { name: "영역 최대화·복귀", exact: true })
    .click();
  await expect
    .poll(async () => (await surface(page).boundingBox())!.width)
    .toBeGreaterThan(beforeMax.width + 50);
  await page.screenshot({ path: join(directory, `${runtime}-maximized.png`) });
  await page
    .getByRole("button", { name: "영역 최대화·복귀", exact: true })
    .click();
  await expect
    .poll(async () =>
      Math.abs((await surface(page).boundingBox())!.width - beforeMax.width),
    )
    .toBeLessThan(2);
  expect(await page.locator(".canvas-world").getAttribute("style")).toBe(
    cameraBeforeMax,
  );
  await page.screenshot({ path: join(directory, `${runtime}-restored.png`) });
  // The large-object matrix may correctly choose the inspector in every cell.
  // Exercise the native menu separately with explicit ordinary geometry edits;
  // these edits do not replace or rescue any of the nine large-object cells.
  await layoutMenu.locator("summary").click();
  await command(page, "선택 화면 수정");
  for (const name of ["너비", "높이"]) {
    const input = page.getByLabel(name, { exact: true });
    await input.fill("240");
    await input.press("Tab");
  }
  await panel(page).getByRole("button", { name: "배치", exact: true }).click();
  await page.getByRole("button", { name: "모두 보기", exact: true }).click();
  const menuFitZoom = await page
      .locator(".canvas-world")
      .evaluate(
        (element) => new DOMMatrix(getComputedStyle(element).transform).a,
      ),
    menuCanvas = (await surface(page).boundingBox())!;
  await page.mouse.move(
    menuCanvas.x + menuCanvas.width / 2,
    menuCanvas.y + menuCanvas.height / 2,
  );
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -Math.log(1 / menuFitZoom) / 0.008);
  await page.keyboard.up("Control");
  await expect(page.locator(".zoom-value")).toHaveText("100%");
  const menuTrigger = page.getByRole("button", {
    name: "시안 도구 열기",
    exact: true,
  });
  await expect(menuTrigger).toHaveAttribute(
    "data-design-tool-route",
    "popover",
  );
  await menuTrigger.click();
  const roomyPopover = page.getByRole("group", {
    name: "시안 작업",
    exact: true,
  });
  await expect(roomyPopover).toBeVisible();
  const roomyBounds = (await roomyPopover.boundingBox())!,
    smallObjectBounds = (await page
      .getByTestId("object-ui-screen")
      .boundingBox())!,
    roomyCommandLocators = await roomyPopover.getByRole("button").all(),
    initialMenuCommands = await Promise.all(
      roomyCommandLocators.map((button) => probe(button, roomyBounds)),
    ),
    roomyCommands: Probe[] = [],
    menuWheelRecovery: unknown[] = [];
  const menuCamera = await page.locator(".canvas-world").getAttribute("style");
  await page.screenshot({
    path: join(directory, `${runtime}-roomy-native-menu-initial.png`),
  });
  for (const button of roomyCommandLocators) {
    // A scroll-clipped command is not an occlusion pass. Reveal it through
    // the menu's ordinary scroll container, then test its actual hit target.
    await button.scrollIntoViewIfNeeded();
    let reachable = await probe(button, (await roomyPopover.boundingBox())!);
    if (reachable.visible && !reachable.clear) {
      const bounds = (await roomyPopover.boundingBox())!,
        beforeMetrics = await roomyPopover.evaluate((element) => {
          const style = getComputedStyle(element);
          return {
            scrollTop: element.scrollTop,
            clientWidth: element.clientWidth,
            clientHeight: element.clientHeight,
            offsetWidth: (element as HTMLElement).offsetWidth,
            offsetHeight: (element as HTMLElement).offsetHeight,
            scrollWidth: element.scrollWidth,
            scrollHeight: element.scrollHeight,
            gutter: style.scrollbarGutter,
            overflow: style.overflow,
            paddingRight: style.paddingRight,
            scrollbarWidth: getComputedStyle(element, "::-webkit-scrollbar")
              .width,
          };
        }),
        beforeScroll = beforeMetrics.scrollTop,
        direction =
          reachable.rect!.y + reachable.rect!.height / 2 >=
          bounds.y + bounds.height / 2
            ? 120
            : -120;
      await page.mouse.move(
        bounds.x + bounds.width / 2,
        bounds.y + bounds.height / 2,
      );
      await page.mouse.wheel(0, direction);
      if (
        (direction > 0 &&
          beforeScroll <
            beforeMetrics.scrollHeight - beforeMetrics.clientHeight) ||
        (direction < 0 && beforeScroll > 0)
      )
        await expect
          .poll(() => roomyPopover.evaluate((element) => element.scrollTop))
          .not.toBe(beforeScroll);
      else
        await page.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() =>
                requestAnimationFrame(() => resolve()),
              ),
            ),
        );
      const afterWheel = await probe(
        button,
        (await roomyPopover.boundingBox())!,
      );
      menuWheelRecovery.push({
        command: await button.innerText(),
        initialMinimalScrollProbe: reachable,
        wheelDeltaY: direction,
        beforeScroll,
        beforeMetrics,
        afterScroll: await roomyPopover.evaluate(
          (element) => element.scrollTop,
        ),
        afterWheel,
        rightEdgeAfterWheel: await button.evaluate((element) => {
          const rect = element.getBoundingClientRect();
          return [2, 4, 8, 12, 16, 20, 24, 32].map((inset) => {
            const x = rect.right - inset,
              y = rect.y + rect.height / 2,
              hit = document.elementFromPoint(x, y);
            return {
              insetFromRight: inset,
              x,
              y,
              clear: hit === element || (!!hit && element.contains(hit)),
              hit: hit
                ? `${hit.tagName}.${hit.getAttribute("class") ?? ""}`
                : null,
            };
          });
        }),
      });
      reachable = afterWheel;
    }
    roomyCommands.push(reachable);
  }
  expect(await page.locator(".canvas-world").getAttribute("style")).toBe(
    menuCamera,
  );
  const menuScrollTop = await roomyPopover.evaluate(
    (element) => element.scrollTop,
  );
  await writeFile(
    join(directory, `${runtime}-native-menu-scroll-diagnostics.json`),
    JSON.stringify(menuWheelRecovery, null, 2),
    { encoding: "utf8", flag: "wx" },
  );
  const intersectionWidth = Math.max(
      0,
      Math.min(
        roomyBounds.x + roomyBounds.width,
        smallObjectBounds.x + smallObjectBounds.width,
      ) - Math.max(roomyBounds.x, smallObjectBounds.x),
    ),
    intersectionHeight = Math.max(
      0,
      Math.min(
        roomyBounds.y + roomyBounds.height,
        smallObjectBounds.y + smallObjectBounds.height,
      ) - Math.max(roomyBounds.y, smallObjectBounds.y),
    );
  if (intersectionWidth * intersectionHeight > 0)
    findings.push("supplement:native-menu-covers-selected-object");
  roomyCommands.forEach((value, index) =>
    addFinding(`supplement:native-menu-command-${index}`, value),
  );
  await page.screenshot({
    path: join(directory, `${runtime}-roomy-native-menu.png`),
  });
  await page.keyboard.press("Escape");
  await expect(roomyPopover).not.toBeVisible();
  const after = await hashes();
  await writeFile(
    join(directory, `${runtime}-matrix.json`),
    JSON.stringify(
      {
        runtime,
        userAgent: await page.evaluate(() => navigator.userAgent),
        deviceScaleFactor: await page.evaluate(() => devicePixelRatio),
        pageErrors,
        fixtureSetup:
          "Shipped UI Spec JSON editor plus ordinary object size/name inputs; fixed authored content, no model",
        fixture,
        records,
        nativeMenuSupplement: {
          geometrySetup:
            "240x240 object via ordinary inspector fields after the full large-object matrix",
          explicitFitAndCtrlWheel: true,
          zoom: 1,
          menu: roomyBounds,
          object: smallObjectBounds,
          intersectionArea: intersectionWidth * intersectionHeight,
          initialCommands: initialMenuCommands,
          explicitMenuScroll:
            "Each command scrollIntoViewIfNeeded; no canvas camera change",
          finalScrollTop: menuScrollTop,
          explicitWheelRecovery: menuWheelRecovery,
          commands: roomyCommands,
        },
        findings,
        dock: {
          wideBeforeCompact,
          wideAfterCompact,
          compactBeforeWide,
          compactAfterWide,
          maximizeRestorePreservedCamera: true,
        },
        sourceBefore: before,
        sourceAfter: after,
        sourceUnchanged: JSON.stringify(before) === JSON.stringify(after),
        limitations:
          "Offscreen portions of a 900x1200 object at 100/200 percent are recorded as offscreen, not counted as occlusion passes. Inspector alternative is exercised. Browser events and DOM hit tests do not prove OS IME, mobile hardware, user task success or subjective UX.",
      },
      null,
      2,
    ),
  );
  expect(after).toEqual(before);
  expect(pageErrors).toEqual([]);
  expect(
    findings,
    "Observed occlusion findings; inspect matrix and screenshots",
  ).toEqual([]);
}

test("웹 DP07: 큰 한글 시안 3창×3줌 가림·대체 입력·도킹 복구", async ({
  page,
}) => {
  test.setTimeout(180000);
  const directory = join(TEST_RUN_DIR, "design-prototyping-layout-web");
  await mkdir(directory, { recursive: true });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "개인 작업", exact: true }),
  ).toBeVisible();
  await matrix(page, directory, "web");
});

test("실제 Electron DP07: 큰 한글 시안 3창×3줌 가림·대체 입력·도킹 복구", async () => {
  test.skip(
    process.env.WA_ELECTRON_E2E !== "1",
    "실제 Electron 명시 실행 전용",
  );
  test.setTimeout(180000);
  const directory = join(TEST_RUN_DIR, "design-prototyping-layout-electron"),
    profile = join(directory, "profile"),
    hook = join(directory, "hide-own-window.cjs");
  await mkdir(directory, { recursive: true });
  await writeFile(
    hook,
    'const {BrowserWindow,app}=require("electron"); BrowserWindow.prototype.show=function(){this.webContents.setBackgroundThrottling(false)};app.on("browser-window-created",(_e,w)=>w.webContents.setBackgroundThrottling(false));\n',
  );
  const vite = await createServer({
    root: join(repository, "apps/web"),
    configFile: join(repository, "apps/web/vite.config.ts"),
    server: {
      host: "127.0.0.1",
      port: 5194,
      strictPort: true,
      watch: null,
      hmr: false,
    },
  });
  let electron: ElectronApplication | undefined, page: Page | undefined;
  try {
    await vite.listen();
    const env = Object.fromEntries(
      Object.entries({
        ...process.env,
        WA_DESKTOP_DEV_URL: "http://127.0.0.1:5194",
        WA_DESKTOP_DEV_PROFILE: profile,
        WA_DESKTOP_TEST_MODE: "1",
      }).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
    delete env.ELECTRON_RUN_AS_NODE;
    electron = await _electron.launch({
      args: ["-r", hook, join(repository, "apps/desktop")],
      cwd: repository,
      env,
    });
    page = await electron.firstWindow();
    await expect(
      page.getByRole("heading", { name: "개인 작업", exact: true }),
    ).toBeVisible({ timeout: 30000 });
    await matrix(page, directory, "electron");
  } catch (error) {
    if (page && !page.isClosed())
      await page
        .screenshot({ path: join(directory, "failure.png") })
        .catch(() => {});
    throw error;
  } finally {
    await electron
      ?.evaluate(({ dialog }) => {
        dialog.showMessageBox = async () => ({
          response: 1,
          checkboxChecked: false,
        });
      })
      .catch(() => {});
    await electron?.close().catch(() => {});
    await vite.close();
  }
});
