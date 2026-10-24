import { expect, test, type Page } from "@playwright/test";
import { createServer } from "vite";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { basename, join, resolve } from "node:path";
import { artifactPath, TEST_RUN_DIR } from "./artifacts";
import {
  UI_COMPONENTS,
  validateScreen,
  type UiElement,
  type UiScreen,
} from "../src/progressiveUi";

let replayHtml: string;
let frameHtml: string;
let frameNonce: string;
let base: UiScreen;
let replayFor: (screens: UiScreen[], startId?: string) => string;
const candidateWebRoot = process.env.WA_UI_STATE_CANDIDATE_ROOT
  ? resolve(process.env.WA_UI_STATE_CANDIDATE_ROOT)
  : undefined;

test.beforeAll(async () => {
  const server = await createServer({
    root: candidateWebRoot ?? fileURLToPath(new URL("..", import.meta.url)),
    ...(candidateWebRoot
      ? { cacheDir: join(candidateWebRoot, ".candidate-vite-cache") }
      : {}),
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
  });
  try {
    const renderer = await server.ssrLoadModule("/src/progressiveRenderer.tsx");
    const model = await server.ssrLoadModule("/src/progressiveUi.ts");
    replayFor = renderer.createReplayHtml;
    const screens: UiScreen[] = model.demoUiScreens().map(model.readScreen);
    replayHtml = renderer.createReplayHtml(screens);
    frameHtml = replayHtml.replace(
      /window\.__WA_REPLAY__=[\s\S]*?;window\.__WA_FRAME_NONCE__=/,
      "window.__WA_FRAME_NONCE__=",
    );
    frameNonce = /<script nonce="([^"]+)"/.exec(frameHtml)![1];
    base = screens[0];
  } finally {
    await server.close();
  }
});

test("portable fixed renderer replays Korean input, navigation, overlays and reset without network", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("http://**/*", (route) => route.abort());
  await page.route("https://**/*", (route) => route.abort());
  await page.setContent(replayHtml);
  await page.getByRole("button", { name: "작업 상세 보기" }).click();
  await page.getByLabel("검토 메모").fill("한글 입력을 보존합니다");
  await expect(page.getByLabel("검토 메모")).toHaveValue(
    "한글 입력을 보존합니다",
  );
  await page.getByRole("button", { name: "완료 처리", exact: true }).click();
  await page.getByRole("button", { name: "완료 확인" }).click();
  await expect(
    page.getByRole("heading", { name: "작업을 완료했어요" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "뒤로 가기", exact: true })
    .last()
    .click();
  await expect(page.getByLabel("검토 메모")).toHaveValue(
    "한글 입력을 보존합니다",
  );
  await page.getByRole("button", { name: "완료 처리", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page
    .getByRole("button", { name: "처음으로", exact: true })
    .first()
    .click();
  await page.getByRole("button", { name: "작업 상세 보기" }).click();
  await expect(page.getByLabel("검토 메모")).toHaveValue("");
  expect(errors).toEqual([]);
  await expect(page.locator("#wa-third-party-notices")).toContainText(
    "Apache License",
  );
  await page.screenshot({ path: artifactPath("portable-renderer-input.png") });
});

function manyElements(count: number): UiScreen {
  const elements: UiScreen["ui"]["elements"] = {};
  elements.layout = { type: "Stack", props: { gap: 8 }, children: [] };
  const groups = count > 128 ? Math.ceil(count / 100) : 0;
  for (let i = 0; i < groups; i++) {
    const id = `group-${i}`;
    elements.layout.children.push(id);
    elements[id] = { type: "Stack", props: { gap: 4 }, children: [] };
  }
  for (let i = 0; i < count - groups - 1; i++) {
    const id = `text-${i}`;
    const parent = groups ? elements[`group-${i % groups}`] : elements.layout;
    parent.children.push(id);
    elements[id] = {
      type: "Text",
      props: { text: `한글 내용 ${i}` },
      children: [],
    };
  }
  return {
    ...base,
    screenId: "benchmark-screen",
    interactions: {},
    ui: { root: "layout", elements },
  };
}

test("partial Input header stays a skeleton, edit clicks select without native input or disabled styling", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const partial: UiScreen = {
    ...base,
    interactions: {},
    ui: {
      root: "layout",
      elements: {
        layout: { type: "Stack", props: {}, children: ["field", "button"] },
        field: {
          type: "Input",
          props: undefined as unknown as Record<string, unknown>,
          children: [],
        },
        button: {
          type: "Button",
          props: { label: "본문 선택 검사" },
          children: [],
        },
      },
    },
  };
  await page.setContent("<!doctype html><body></body>");
  await page.evaluate(
    ({ html, nonce, screen }) => {
      const frame = document.createElement("iframe");
      frame.setAttribute("sandbox", "allow-scripts");
      frame.style.cssText = "width:800px;height:600px;border:0";
      (window as unknown as { frameEvents: unknown[] }).frameEvents = [];
      window.addEventListener("message", (event) => {
        if (
          event.source !== frame.contentWindow ||
          event.origin !== "null" ||
          event.data?.nonce !== nonce
        )
          return;
        (window as unknown as { frameEvents: unknown[] }).frameEvents.push(
          event.data,
        );
        if (event.data.method === "ready")
          frame.contentWindow!.postMessage(
            {
              waProgressive: 1,
              nonce,
              method: "state",
              runId: "partial-input",
              mode: "edit",
              screen,
              values: {},
            },
            "*",
          );
      });
      frame.srcdoc = html;
      document.body.append(frame);
    },
    { html: frameHtml, nonce: frameNonce, screen: partial },
  );
  const inner = page.frameLocator("iframe");
  await expect(
    inner.locator('[data-pui-element="field"][data-pui-type="Skeleton"]'),
  ).toBeVisible();
  await expect(
    inner.getByRole("button", { name: "본문 선택 검사" }),
  ).toBeEnabled();
  await expect(
    inner.getByRole("button", { name: "본문 선택 검사" }),
  ).toHaveAttribute("tabindex", "-1");
  await inner.getByRole("button", { name: "본문 선택 검사" }).click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        (
          window as unknown as {
            frameEvents: { method: string; elementId?: string }[];
          }
        ).frameEvents.some(
          (event) => event.method === "select" && event.elementId === "button",
        ),
      ),
    )
    .toBe(true);
  const events = await page.evaluate(
    () =>
      (
        window as unknown as {
          frameEvents: { method: string; elementId?: string }[];
        }
      ).frameEvents,
  );
  expect(
    events.some(
      (event) => event.method === "select" && event.elementId === "button",
    ),
  ).toBe(true);
  expect(events.some((event) => event.method === "press")).toBe(false);
  expect(errors).toEqual([]);
});

function catalogShowcase(): UiScreen {
  const node = (
    type: string,
    props: Record<string, unknown>,
    children: string[] = [],
  ): UiElement => ({ type, props, children });
  return {
    ...base,
    screenId: "catalog-showcase",
    images: {
      sample: {
        src: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
        alt: "내장 이미지",
      },
    },
    interactions: {},
    ui: {
      root: "layout",
      elements: {
        layout: node("Stack", { gap: 16, padding: 8 }, [
          "heading",
          "intro",
          "image",
          "grid",
          "separator",
          "table",
          "tabs",
          "skeleton",
          "dialog",
        ]),
        heading: node("Heading", {
          text: "화면 구성 요소 · 전체 카탈로그",
          level: 1,
        }),
        intro: node("Text", {
          text: "한글 문구와 실제 입력으로 17개 등록 컴포넌트를 확인합니다. 길어진 설명도 화면 폭에 맞게 줄바꿈됩니다.",
          muted: true,
        }),
        image: node("Image", {
          assetId: "sample",
          style: { width: 32, height: 32 },
        }),
        grid: node(
          "Grid",
          {
            columns: 2,
            gap: 20,
            style: { columns: 1 },
            responsive: { md: { columns: 2 } },
          },
          ["form", "disabled"],
        ),
        form: node(
          "Card",
          {
            title: "검토 입력",
            description: "입력과 선택은 개인 시연에만 남습니다.",
          },
          ["input", "textarea", "select", "checkbox", "badge", "button"],
        ),
        input: node("Input", {
          name: "project",
          label: "프로젝트",
          placeholder: "프로젝트 이름",
        }),
        textarea: node("Textarea", {
          name: "memo",
          label: "긴 메모",
          placeholder: "검토 내용을 입력하세요",
        }),
        select: node("Select", {
          name: "status",
          label: "진행 상태",
          options: ["검토 전", "진행 중", "완료"],
          value: "검토 전",
        }),
        checkbox: node("Checkbox", {
          name: "notify",
          label: "알림 받기",
          checked: false,
        }),
        badge: node("Badge", { text: "검토 중", variant: "secondary" }),
        button: node("Button", { label: "검토 저장" }),
        disabled: node(
          "Card",
          {
            title: "비활성 상태",
            description: "설계자가 지정한 비활성 입력 상태입니다.",
          },
          [
            "disabled-input",
            "disabled-textarea",
            "disabled-select",
            "disabled-checkbox",
            "disabled-button",
          ],
        ),
        "disabled-input": node("Input", {
          name: "disabledProject",
          label: "잠긴 프로젝트",
          value: "읽기 전용 프로젝트",
          disabled: true,
        }),
        "disabled-textarea": node("Textarea", {
          name: "disabledMemo",
          label: "잠긴 메모",
          value: "보존된 메모",
          disabled: true,
        }),
        "disabled-select": node("Select", {
          name: "disabledStatus",
          label: "잠긴 상태",
          options: ["초안", "확정"],
          value: "확정",
          disabled: true,
        }),
        "disabled-checkbox": node("Checkbox", {
          name: "disabledNotify",
          label: "잠긴 알림",
          checked: true,
          disabled: true,
        }),
        "disabled-button": node("Button", {
          label: "저장할 수 없음",
          disabled: true,
        }),
        separator: node("Separator", {}),
        table: node("Table", {
          columns: ["작업", "상태"],
          rows: [
            ["출시 페이지 검토", "진행 중"],
            ["한글 안내문 확인", "완료"],
          ],
        }),
        tabs: node("Tabs", { tabs: ["개요", "상세"], value: "개요" }, [
          "tab-description",
        ]),
        "tab-description": node("Text", {
          text: "기본 카탈로그의 탭 선택 상태를 확인하는 영역입니다.",
        }),
        skeleton: node("Skeleton", { height: 38 }),
        dialog: node(
          "Dialog",
          {
            title: "승인 확인",
            description: "현재 카탈로그의 실제 모달입니다.",
          },
          ["dialog-text"],
        ),
        "dialog-text": node("Text", {
          text: "Escape로 닫고 입력 검사를 계속하세요.",
        }),
      },
    },
  };
}

async function mountCatalogFrame(page: Page, screen: UiScreen) {
  await page.setContent(
    "<!doctype html><html lang=ko><body style='margin:0'></body></html>",
  );
  await page.evaluate(
    ({ html, nonce, screen }) => {
      const frame = document.createElement("iframe");
      frame.setAttribute("sandbox", "allow-scripts");
      frame.style.cssText = "width:100%;height:1700px;border:0;display:block";
      const state = {
        html,
        nonce,
        screen,
        frame,
        runId: "catalog-showcase",
        mode: "edit",
        events: [] as Record<string, unknown>[],
      };
      (window as any).catalogTest = state;
      window.addEventListener("message", (event) => {
        if (
          event.source !== frame.contentWindow ||
          event.origin !== "null" ||
          event.data?.nonce !== nonce
        )
          return;
        state.events.push(event.data);
        if (event.data.method === "ready")
          frame.contentWindow!.postMessage(
            {
              waProgressive: 1,
              nonce,
              method: "state",
              runId: state.runId,
              mode: state.mode,
              screen: state.screen,
              values: {},
            },
            "*",
          );
      });
      frame.srcdoc = html;
      document.body.append(frame);
    },
    { html: frameHtml, nonce: frameNonce, screen },
  );
}
async function publishCatalogFrame(
  page: Page,
  screen: UiScreen,
  mode = "play",
) {
  await page.evaluate(
    ({ screen, mode }) => {
      const state = (window as any).catalogTest;
      state.screen = screen;
      state.mode = mode;
      state.frame.contentWindow.postMessage(
        {
          waProgressive: 1,
          nonce: state.nonce,
          method: "state",
          runId: state.runId,
          mode,
          screen,
          values: {},
        },
        "*",
      );
    },
    { screen, mode },
  );
}

test("catalog showcase: all 17 registered types render, Korean fields/select/checkbox/tabs work and authored disabled states hold", async ({
  page,
  browser,
}) => {
  const errors: string[] = [],
    requests: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    if (/^https?:/.test(request.url())) requests.push(request.url());
  });
  await page.route("http://**/*", (route) => route.abort());
  await page.route("https://**/*", (route) => route.abort());
  const authored = catalogShowcase(),
    before = JSON.stringify(authored);
  expect(validateScreen(authored)).toEqual([]);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await mountCatalogFrame(page, authored);
  const inner = page.frameLocator("iframe");
  for (const type of UI_COMPONENTS)
    await expect(
      inner.locator(`[data-pui-type="${type}"]`).first(),
    ).toBeVisible();
  const displayed = await inner
    .locator("[data-pui-type]")
    .evaluateAll((nodes) =>
      [
        ...new Set(nodes.map((node) => (node as HTMLElement).dataset.puiType)),
      ].sort(),
    );
  expect(displayed).toEqual([...UI_COMPONENTS].sort());
  const directory = fileURLToPath(
    new URL(
      `../../../docs/screenshots/progressive-ui-renderer-2026-10-24/catalog-${basename(TEST_RUN_DIR)}/`,
      import.meta.url,
    ),
  );
  await mkdir(directory, { recursive: true });
  await page.screenshot({
    path: join(directory, "all-17-edit.png"),
    fullPage: true,
  });
  const gridColumns = await inner
    .locator('[data-pui-element="grid"] > fieldset > div')
    .evaluate((node) => getComputedStyle(node).gridTemplateColumns);
  expect(gridColumns.split(" ")).toHaveLength(2);
  await expect(
    inner.locator('[data-pui-element="separator"] [data-slot="separator"]'),
  ).toBeVisible();
  const skeletonHeight = await inner
    .locator('[data-pui-element="skeleton"] [data-slot="skeleton"]')
    .evaluate((node) => node.getBoundingClientRect().height);
  expect(skeletonHeight).toBe(38);
  await expect(inner.getByRole("table").getByRole("columnheader")).toHaveText([
    "작업",
    "상태",
  ]);
  await expect(inner.getByRole("table").getByRole("row")).toHaveCount(3);
  await expect(
    inner.getByRole("cell", { name: "한글 안내문 확인", exact: true }),
  ).toBeVisible();
  await publishCatalogFrame(page, authored);
  await expect(inner.getByRole("dialog", { name: "승인 확인" })).toBeVisible();
  await inner.getByRole("dialog", { name: "승인 확인" }).press("Escape");
  await expect(inner.getByRole("dialog")).toHaveCount(0);
  await inner
    .getByLabel("프로젝트", { exact: true })
    .fill("워크애니씽 프로젝트");
  await inner
    .getByLabel("긴 메모", { exact: true })
    .fill("첫째 줄: 한글 검토\n둘째 줄: 입력 보존 😀");
  const selection = inner
    .locator('[data-pui-element="select"]')
    .getByRole("combobox");
  await selection.click();
  await inner.getByRole("option", { name: "완료", exact: true }).click();
  await expect(selection).toContainText("완료");
  const checkbox = inner.getByRole("checkbox", {
    name: "알림 받기",
    exact: true,
  });
  await checkbox.check();
  await expect(checkbox).toBeChecked();
  await inner.getByRole("tab", { name: "상세", exact: true }).click();
  await expect(
    inner.getByRole("tab", { name: "상세", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(
    inner.getByRole("tab", { name: "개요", exact: true }),
  ).toHaveAttribute("aria-selected", "false");
  await inner.getByRole("button", { name: "검토 저장", exact: true }).click();
  await expect(
    inner.getByLabel("잠긴 프로젝트", { exact: true }),
  ).toBeDisabled();
  await expect(inner.getByLabel("잠긴 메모", { exact: true })).toBeDisabled();
  await expect(
    inner.locator('[data-pui-element="disabled-select"]').getByRole("combobox"),
  ).toBeDisabled();
  await expect(
    inner.getByRole("checkbox", { name: "잠긴 알림", exact: true }),
  ).toBeDisabled();
  await expect(
    inner.getByRole("checkbox", { name: "잠긴 알림", exact: true }),
  ).toBeChecked();
  await expect(
    inner.getByRole("button", { name: "저장할 수 없음", exact: true }),
  ).toBeDisabled();
  await expect(inner.getByLabel("잠긴 프로젝트", { exact: true })).toHaveValue(
    "읽기 전용 프로젝트",
  );
  const events = await page.evaluate(() => (window as any).catalogTest.events);
  expect(events).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        method: "input",
        elementId: "input",
        value: "워크애니씽 프로젝트",
      }),
      expect.objectContaining({
        method: "input",
        elementId: "textarea",
        value: "첫째 줄: 한글 검토\n둘째 줄: 입력 보존 😀",
      }),
      expect.objectContaining({
        method: "input",
        elementId: "select",
        value: "완료",
      }),
      expect.objectContaining({
        method: "input",
        elementId: "checkbox",
        value: true,
      }),
      expect.objectContaining({ method: "press", elementId: "button" }),
    ]),
  );
  expect(
    events.some(
      (event: Record<string, unknown>) =>
        event.method === "input" &&
        String(event.elementId).startsWith("disabled-"),
    ),
  ).toBe(false);
  expect(JSON.stringify(authored)).toBe(before);
  await page.screenshot({
    path: join(directory, "all-17-play-input.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  const mobileColumns = await inner
    .locator('[data-pui-element="grid"] > fieldset > div')
    .evaluate((node) => getComputedStyle(node).gridTemplateColumns);
  expect(mobileColumns.split(" ")).toHaveLength(1);
  const overflow = await inner
    .locator("html")
    .evaluate((node) => node.scrollWidth > node.clientWidth);
  expect(overflow).toBe(false);
  const mobileHeight = await inner
    .locator("html")
    .evaluate((node) => node.scrollHeight);
  await page.locator("iframe").evaluate((node, height) => {
    (node as HTMLIFrameElement).style.height = `${height}px`;
  }, mobileHeight);
  await page.screenshot({
    path: join(directory, "all-17-mobile.png"),
    fullPage: true,
  });
  expect(errors).toEqual([]);
  expect(requests).toEqual([]);
  await writeFile(
    artifactPath("catalog-showcase.json"),
    JSON.stringify(
      {
        result: "pass",
        browser: browser.version(),
        types: displayed,
        gridColumns,
        mobileColumns,
        skeletonHeight,
        documentUnchanged: true,
        requests,
        errors,
        events,
        screenshots: directory,
      },
      null,
      2,
    ),
  );
  await writeFile(
    join(directory, "README.md"),
    `# Progressive UI 전체 카탈로그 화면\n\n실제 Chromium ${browser.version()}의 opaque sandbox iframe에서 현재 고정 renderer를 실행했다. 17개 등록 type의 편집 미리보기, 실제 Dialog, 한글 Input·Textarea, Select 선택, Checkbox 토글, Tabs 선택, Table 열·행, Grid 반응형 배치와 설계자가 지정한 비활성 상태를 assertion으로 확인했다. 외부 HTTP/HTTPS 요청은 차단했고 요청이 없었다.\n\n- [17종 편집 미리보기](all-17-edit.png)\n- [실제 입력 후 Play](all-17-play-input.png)\n- [390px 화면](all-17-mobile.png)\n\n스크린샷은 실행 근거와 함께 읽는다. 실제 Electron·협업·모든 접근성 도구·대상 사용자 평가를 이 검사로 대체하지 않는다. Tabs는 등록 카탈로그의 선택 상태를 확인하며 임의 탭별 콘텐츠 편집을 구현했다고 주장하지 않는다.\n`,
    { flag: "wx" },
  );
});

test("catalog boundary: unknown types/props/actions stay safe and a valid screen can recover", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const valid = catalogShowcase();
  await mountCatalogFrame(page, valid);
  const inner = page.frameLocator("iframe");
  await expect(
    inner.getByRole("heading", { name: "화면 구성 요소 · 전체 카탈로그" }),
  ).toBeVisible();
  for (const mutation of [
    "unknown-type",
    "executable-prop",
    "device-action",
  ] as const) {
    const invalid = structuredClone(valid);
    if (mutation === "unknown-type") invalid.ui.elements.button.type = "script";
    if (mutation === "executable-prop")
      invalid.ui.elements.button.props.onClick = "window.puiExecuted = true";
    if (mutation === "device-action")
      invalid.interactions.unsafe = {
        id: "unsafe",
        elementId: "button",
        event: "press",
        action: { type: "shell", command: "echo unsafe" },
      } as any;
    await publishCatalogFrame(page, invalid, "edit");
    await expect(inner.getByRole("alert")).toContainText("지원하지 않는 화면");
    await expect(
      inner.getByRole("button", { name: "검토 저장", exact: true }),
    ).toHaveCount(0);
    await publishCatalogFrame(page, valid, "edit");
    await expect(
      inner.getByRole("heading", { name: "화면 구성 요소 · 전체 카탈로그" }),
    ).toBeVisible();
  }
  expect(errors).toEqual([]);
});

async function benchmark(page: Page, screen: UiScreen, frames: number) {
  await page.setContent("<!doctype html><html lang=ko><body></body></html>");
  return page.evaluate(
    ({ html, nonce, screen, frames }) =>
      new Promise<{ samples: number[]; displayedElements: number }>(
        (resolve, reject) => {
          const owners: HTMLIFrameElement[] = [];
          const first = new Set<number>();
          const runId = "isolated-renderer-measurement";
          const samples: number[] = [];
          let sent = 0;
          let displayedElements = 0;
          let pending = false;
          const timeout = setTimeout(
            () => reject(new Error("renderer benchmark timed out")),
            60_000,
          );
          const publish = (index: number, value: UiScreen) => {
            owners[index].contentWindow!.postMessage(
              {
                waProgressive: 1,
                nonce,
                method: "state",
                runId,
                mode: "play",
                screen: value,
                values: {},
              },
              "*",
            );
          };
          const next = () => {
            const next = structuredClone(screen);
            next.ui.elements["text-0"].props.text =
              `실제 메시지 수신 ${samples.length}`;
            sent = Date.now();
            pending = true;
            publish(0, next);
          };
          const receive = (event: MessageEvent) => {
            const index = owners.findIndex(
              (owner) => owner.contentWindow === event.source,
            );
            const value = event.data;
            if (
              index < 0 ||
              event.origin !== "null" ||
              value?.waProgressive !== 1 ||
              value.nonce !== nonce
            )
              return;
            if (value.method === "ready") publish(index, screen);
            if (value.method !== "rendered" || value.runId !== runId) return;
            displayedElements = value.elementIds.length;
            if (!first.has(index)) {
              first.add(index);
              if (first.size === frames) next();
            } else if (index === 0 && pending) {
              pending = false;
              samples.push(value.displayedAt - sent);
              if (samples.length < 20) next();
              else {
                clearTimeout(timeout);
                window.removeEventListener("message", receive);
                resolve({ samples, displayedElements });
              }
            }
          };
          window.addEventListener("message", receive);
          for (let i = 0; i < frames; i++) {
            const frame = document.createElement("iframe");
            frame.setAttribute("sandbox", "allow-scripts");
            frame.style.cssText = `position:absolute;left:0;top:0;width:800px;height:600px;border:0;z-index:${frames - i}`;
            owners.push(frame);
            frame.srcdoc = html;
            document.body.append(frame);
          }
        },
      ),
    { html: frameHtml, nonce: frameNonce, screen, frames },
  );
}

test("isolated renderer message to next-frame timing at 100/500 elements and 1/4/12 frames", async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const results = [];
  for (const elements of [100, 500])
    for (const frames of [1, 4, 12]) {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
      });
      const page = await context.newPage();
      const measured = await benchmark(page, manyElements(elements), frames);
      expect(measured.displayedElements).toBe(elements);
      const ordered = [...measured.samples].sort((a, b) => a - b);
      results.push({
        elements,
        frames,
        ...measured,
        p50: ordered[Math.floor(ordered.length * 0.5)],
        p95: ordered[Math.ceil(ordered.length * 0.95) - 1],
      });
      await context.close();
    }
  await writeFile(
    artifactPath("renderer-performance.json"),
    JSON.stringify(
      {
        browser: browser.version(),
        environment: {
          server: "none",
          storage: "fresh browser context per case; no IndexedDB",
          transport:
            "local postMessage of validated synthetic full-spec updates",
          runtime:
            "current production-mode esbuild IIFE, Vite-compiled CSS, opaque sandbox iframe",
          timing:
            "parent postMessage send Date.now to renderer DOM commit + next requestAnimationFrame Date.now",
          delayInjection: "none",
          reconnect: "not measured",
          networkTraffic: "none",
          samplesPerCase: 20,
        },
        limitations:
          "This isolates renderer work. It does not measure model delay, SpecStream parser, collaborative network, production server, or end-to-end canvas latency.",
        results,
      },
      null,
      2,
    ) + "\n",
  );
});

test("JSONL pipeline timing: receiveBytes through actual ProgressiveFrame at 100/500 nodes, 1/4/12 frames, local/10ms chunks", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const repository = fileURLToPath(new URL("../../..", import.meta.url));
  const host = await createServer({
    root: fileURLToPath(new URL("..", import.meta.url)),
    server: { host: "127.0.0.1", port: 0, hmr: false, watch: null },
  });
  const sources = [
    "package-lock.json",
    "apps/web/src/progressiveStream.ts",
    "apps/web/src/progressiveUi.ts",
    "apps/web/src/progressiveRenderer.tsx",
    "apps/web/src/progressive-frame.tsx",
    "apps/web/src/progressive-renderer.css",
    "apps/web/progressiveFrameAssets.ts",
  ];
  const sourceSha256 = Object.fromEntries(
    await Promise.all(
      sources.map(async (path) => [
        path,
        createHash("sha256")
          .update(await readFile(join(repository, path)))
          .digest("hex"),
      ]),
    ),
  );
  const results: unknown[] = [];
  try {
    await host.listen();
    const origin = host.resolvedUrls!.local[0].replace(/\/$/, "");
    for (const nodes of [100, 500])
      for (const frames of [1, 4, 12])
        for (const interval of [0, 10]) {
          const context = await browser.newContext({
            viewport: { width: 1440, height: 1000 },
          });
          const page = await context.newPage();
          const errors: string[] = [];
          page.on("pageerror", (error) => errors.push(error.message));
          try {
            await page.route("**/src/main.tsx*", (route) =>
              route.fulfill({ contentType: "text/javascript", body: "" }),
            );
            await page.goto(origin);
            const result = await page.evaluate(
              async ({ nodes, frames, interval }) => {
                const load = (path: string) => import(path);
                const [stream, model, renderer, reactModule, domModule] =
                  await Promise.all([
                    load("/src/progressiveStream.ts"),
                    load("/src/progressiveUi.ts"),
                    load("/src/progressiveRenderer.tsx"),
                    load("/node_modules/.vite/deps/react.js"),
                    load("/node_modules/.vite/deps/react-dom_client.js"),
                  ]);
                const React = reactModule.default ?? reactModule,
                  ReactDom = domModule.default ?? domModule;
                const screenId = "pipeline-screen",
                  rootId = "layout";
                const baseline = model.readScreen(
                  model.createUiScreen(screenId),
                );
                const groups = nodes > 128 ? Math.ceil(nodes / 100) : 0;
                const texts = nodes - groups - 1;
                const textIds = Array.from(
                  { length: texts },
                  (_, n) => `text-${n}`,
                );
                // Independent lazy producer: it creates JSONL operations, never a completed UI split for display.
                function* operations() {
                  yield { op: "add", path: "/root", value: rootId };
                  yield {
                    op: "add",
                    path: `/elements/${rootId}`,
                    value: {
                      type: "Stack",
                      props: { gap: 8 },
                      children: groups
                        ? Array.from({ length: groups }, (_, n) => `group-${n}`)
                        : textIds,
                    },
                  };
                  for (let n = 0; n < groups; n++)
                    yield {
                      op: "add",
                      path: `/elements/group-${n}`,
                      value: {
                        type: "Stack",
                        props: { gap: 4 },
                        children: textIds.filter(
                          (_, index) => index % groups === n,
                        ),
                      },
                    };
                  for (let n = 0; n < texts; n++)
                    yield {
                      op: "add",
                      path: `/elements/text-${n}`,
                      value: {
                        type: "Text",
                        props: { text: `실제 수신 한글 항목 ${n}` },
                        children: [],
                      },
                    };
                }
                const resident = structuredClone(baseline);
                resident.ui = {
                  root: rootId,
                  elements: {
                    layout: {
                      type: "Stack",
                      props: { gap: 8 },
                      children: groups
                        ? Array.from({ length: groups }, (_, n) => `group-${n}`)
                        : textIds,
                    },
                  },
                };
                for (let n = 0; n < groups; n++)
                  resident.ui.elements[`group-${n}`] = {
                    type: "Stack",
                    props: { gap: 4 },
                    children: textIds.filter(
                      (_, index) => index % groups === n,
                    ),
                  };
                for (let n = 0; n < texts; n++)
                  resident.ui.elements[`text-${n}`] = {
                    type: "Text",
                    props: { text: `실제 수신 한글 항목 ${n}` },
                    children: [],
                  };
                if (model.validateScreen(resident).length)
                  throw Error("resident fixture invalid");
                const run = new stream.UiStreamRun(
                  `pipeline-${nodes}-${frames}-${interval}`,
                  baseline,
                );
                const receipts: {
                  seq: number;
                  id: string;
                  firstByteReceivedAt: number;
                  receivedAt: number;
                  appliedAt: number;
                  elements: number;
                  displayedAt?: number;
                  latency?: number;
                }[] = [];
                const rendered: { displayedAt: number; elements: number }[] =
                  [];
                const initial = new Set<number>();
                const root = ReactDom.createRoot(
                  document.getElementById("root"),
                );
                let publishScreen: (
                  value: UiScreen,
                  runId?: string,
                ) => void = () => {};
                let activeRunId = run.runId;
                let cancelDisplay:
                  { displayedAt: number; elementIds: string[] } | undefined;
                const onRendered = (
                  index: number,
                  info: {
                    runId: string;
                    displayedAt: number;
                    elementIds: string[];
                  },
                ) => {
                  initial.add(index);
                  if (
                    !index &&
                    info.runId === activeRunId &&
                    info.runId !== run.runId
                  )
                    cancelDisplay = info;
                  if (index || info.runId !== run.runId) return;
                  const ids = new Set(info.elementIds);
                  for (const receipt of receipts)
                    if (
                      receipt.displayedAt === undefined &&
                      ids.has(receipt.id)
                    ) {
                      receipt.displayedAt = info.displayedAt;
                      receipt.latency = info.displayedAt - receipt.receivedAt;
                    }
                  rendered.push({
                    displayedAt: info.displayedAt,
                    elements: ids.size,
                  });
                };
                function Harness() {
                  const [current, setCurrent] = React.useState({
                    screen: resident,
                    runId: activeRunId,
                  });
                  publishScreen = (screen: UiScreen, runId = activeRunId) =>
                    setCurrent({ screen, runId });
                  return React.createElement(
                    "div",
                    {
                      style: {
                        display: "grid",
                        gridTemplateColumns: "repeat(4,340px)",
                        gap: 8,
                      },
                    },
                    Array.from({ length: frames }, (_, index) =>
                      React.createElement(
                        "div",
                        { key: index, style: { width: 340, height: 280 } },
                        React.createElement(renderer.ProgressiveFrame, {
                          screen: index ? resident : current.screen,
                          runId: index ? `resident-${index}` : current.runId,
                          mode: "canvas",
                          onRendered: (info: any) => onRendered(index, info),
                        }),
                      ),
                    ),
                  );
                }
                root.render(React.createElement(Harness));
                const wait = async (
                  condition: () => boolean,
                  timeout = 20_000,
                ) => {
                  const start = Date.now();
                  while (!condition()) {
                    if (Date.now() - start > timeout)
                      throw Error("pipeline wait timed out");
                    await new Promise((resolve) => setTimeout(resolve, 5));
                  }
                };
                await wait(() => initial.size === frames);
                const channel = new MessageChannel();
                let continuation: (() => void) | undefined;
                channel.port1.onmessage = () => {
                  const complete = continuation;
                  continuation = undefined;
                  complete?.();
                };
                const nextTask = () =>
                  interval
                    ? new Promise<void>((resolve) =>
                        setTimeout(resolve, interval),
                      )
                    : new Promise<void>((resolve) => {
                        continuation = resolve;
                        channel.port2.postMessage(0);
                      });
                let frameTask = 0;
                const publish = () => {
                  if (!frameTask)
                    frameTask = requestAnimationFrame(() => {
                      frameTask = 0;
                      publishScreen(structuredClone(run.screen));
                    });
                };
                const encoder = new TextEncoder();
                let seq = 0,
                  bytes = 0,
                  splitLines = 0,
                  firstByteAt = 0,
                  lastPatchAt = 0;
                const startedAt = Date.now();
                for (const operation of operations()) {
                  const line = encoder.encode(JSON.stringify(operation) + "\n");
                  const firstByteReceivedAt = Date.now();
                  if (!firstByteAt) firstByteAt = firstByteReceivedAt;
                  const multibyte = line.findIndex((byte) => byte >= 0x80);
                  const split =
                    interval > 0 &&
                    multibyte >= 0 &&
                    splitLines < Math.ceil(texts / 17) &&
                    Number(operation.path.split("-").at(-1)) % 17 === 0;
                  const chunks = split
                    ? [
                        line.subarray(0, multibyte + 1),
                        line.subarray(multibyte + 1),
                      ]
                    : [line];
                  if (split) splitLines++;
                  for (const chunk of chunks) {
                    const receivedAt = Date.now();
                    bytes += chunk.byteLength;
                    const changed = run.receiveBytes(
                      run.runId,
                      ++seq,
                      chunk,
                      false,
                      receivedAt,
                    );
                    if (run.status !== "streaming")
                      throw Error(run.errors.join("\n"));
                    if (changed) {
                      const event = run.events.at(-1);
                      if (operation.path.startsWith("/elements/"))
                        receipts.push({
                          seq,
                          id: operation.path.slice("/elements/".length),
                          firstByteReceivedAt,
                          receivedAt,
                          appliedAt: event.appliedAt,
                          elements: event.elements,
                        });
                      lastPatchAt = receivedAt;
                      publish();
                    }
                    await nextTask();
                  }
                }
                const doneReceivedAt = Date.now();
                run.receiveBytes(
                  run.runId,
                  ++seq,
                  new Uint8Array(),
                  true,
                  doneReceivedAt,
                );
                const validatedAt = Date.now();
                const validationErrors = model.validateScreen(run.screen);
                if (
                  run.status !== "ready" ||
                  validationErrors.length ||
                  Object.keys(run.screen.ui.elements).length !== nodes
                )
                  throw Error(
                    "final stream invalid: " +
                      JSON.stringify({ status: run.status, validationErrors }),
                  );
                await wait(
                  () =>
                    receipts.length === nodes &&
                    receipts.every(
                      (receipt) => receipt.displayedAt !== undefined,
                    ),
                );
                const finalDisplayedAt = Math.max(
                  ...receipts.map((receipt) => receipt.displayedAt!),
                );
                if (
                  JSON.stringify(run.screen.ui) !== JSON.stringify(resident.ui)
                )
                  throw Error(
                    "final stream differs from independent expected fixture",
                  );
                const values = receipts
                  .map((receipt) => receipt.latency!)
                  .sort((a, b) => a - b);
                const cancelRun = new stream.UiStreamRun(
                  `cancel-${nodes}-${frames}-${interval}`,
                  baseline,
                );
                let cancelSeq = 0;
                for (const operation of operations()) {
                  cancelRun.receiveBytes(
                    cancelRun.runId,
                    ++cancelSeq,
                    encoder.encode(JSON.stringify(operation) + "\n"),
                  );
                  if (Object.keys(cancelRun.screen.ui.elements).length >= 20)
                    break;
                }
                activeRunId = cancelRun.runId;
                publishScreen(
                  structuredClone(cancelRun.screen),
                  cancelRun.runId,
                );
                const abort = new AbortController(),
                  cancelRequestedAt = Date.now();
                abort.abort();
                cancelRun.cancel();
                const canceledAt = Date.now(),
                  preserved = JSON.stringify(cancelRun.screen);
                const lateAccepted = cancelRun.receiveBytes(
                  cancelRun.runId,
                  ++cancelSeq,
                  encoder.encode(
                    '{"op":"add","path":"/elements/late","value":{"type":"Text","props":{"text":"late"},"children":[]}}\n',
                  ),
                );
                if (
                  !abort.signal.aborted ||
                  cancelRun.status !== "canceled" ||
                  lateAccepted ||
                  JSON.stringify(cancelRun.screen) !== preserved
                )
                  throw Error("fixture cancellation failed");
                await wait(() => !!cancelDisplay);
                if (
                  cancelDisplay!.elementIds.includes("late") ||
                  cancelDisplay!.elementIds.length > 20
                )
                  throw Error("late canceled patch reached DOM");
                const cancelDomSettledAt = cancelDisplay!.displayedAt;
                const iframe = document.querySelector(
                  "iframe",
                ) as HTMLIFrameElement;
                const frameCount = document.querySelectorAll("iframe").length;
                if (frameCount !== frames || !iframe)
                  throw Error("frame host changed unexpectedly");
                root.unmount();
                channel.port1.close();
                channel.port2.close();
                cancelAnimationFrame(frameTask);
                return {
                  nodes,
                  frames,
                  activeStreamFrames: 1,
                  condition: interval
                    ? "10ms-per-byte-chunk"
                    : "local-task-yield-no-injected-delay",
                  injectedIntervalMs: interval,
                  utf8SplitLines: splitLines,
                  receivedChunks: seq,
                  receivedBytes: bytes,
                  renderedEvents: rendered.length,
                  status: run.status,
                  validationErrors,
                  sampleCount: receipts.length,
                  p50: values[Math.floor(values.length * 0.5)],
                  p95: values[Math.ceil(values.length * 0.95) - 1],
                  maximum: values.at(-1),
                  receipts,
                  rendered,
                  completion: {
                    startedAt,
                    firstByteAt,
                    lastPatchAt,
                    doneReceivedAt,
                    validatedAt,
                    finalDisplayedAt,
                    totalMs: finalDisplayedAt - startedAt,
                    lastPatchToDisplayMs: finalDisplayedAt - lastPatchAt,
                    finalValidationMs: validatedAt - doneReceivedAt,
                  },
                  cancellation: {
                    cancelRequestedAt,
                    canceledAt,
                    cancelDomSettledAt,
                    stateCancelMs: canceledAt - cancelRequestedAt,
                    settleMs: cancelDomSettledAt - cancelRequestedAt,
                    status: cancelRun.status,
                    lateAccepted,
                    preserved: JSON.stringify(cancelRun.screen) === preserved,
                    scope:
                      "synchronous fixture parser cancellation; not a model/process abort measurement",
                  },
                };
              },
              { nodes, frames, interval },
            );
            expect(result.status).toBe("ready");
            expect(result.sampleCount).toBe(nodes);
            expect(errors).toEqual([]);
            results.push({ ...result, errors });
            await writeFile(
              artifactPath(`pipeline-${nodes}-${frames}-${interval}.json`),
              JSON.stringify(result, null, 2),
            );
          } finally {
            await context.close();
          }
        }
    await writeFile(
      artifactPath("stream-pipeline-performance.json"),
      JSON.stringify(
        {
          browser: browser.version(),
          sourceSha256,
          node: process.version,
          platform: process.platform,
          arch: process.arch,
          environment: {
            server:
              "dedicated ephemeral loopback Vite module server only; no Rust/API server",
            webBuild:
              "current source React host plus production-mode esbuild iframe IIFE and Vite-compiled Tailwind; not production web dist",
            storage:
              "fresh independent browser context per case; no document, IndexedDB, DB or owner persistence created",
            producer:
              "lazy JSONL node operations, one active streamed screen; other screens are resident independent full fixtures",
            transport:
              "in-browser received Uint8Array chunks; local MessageChannel task yields or actual 10ms chunk intervals; selected Korean UTF-8 sequences split across delayed byte chunks",
            rendering:
              "actual UiStreamRun.receiveBytes, frame-coalesced partial spec, actual React ProgressiveFrame postMessage and source-validated onRendered callback",
            timing:
              "node-completing chunk receivedAt to first DOM rendered event containing its stable ID; all coalesced node receipts included",
            metricLimit:
              "not model, OS process, network, collaborative convergence, production server, DB, owner save or whole-application latency",
            target:
              "initial 100-node/1-active-frame local proposal p95 <=100ms; results are reported without relaxing target",
          },
          results,
        },
        null,
        2,
      ),
    );
  } finally {
    await host.close();
  }
});

test("setMockState updates an Input by ID or name before and after typing in product Player and portable replay", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const host = await createServer({
    root: candidateWebRoot ?? fileURLToPath(new URL("..", import.meta.url)),
    ...(candidateWebRoot
      ? { cacheDir: join(candidateWebRoot, ".candidate-vite-cache") }
      : {}),
    server: { host: "127.0.0.1", port: 0, hmr: false, watch: null },
  });
  const observations: Record<string, unknown>[] = [];
  try {
    await host.listen();
    const origin = host.resolvedUrls!.local[0];
    for (const surface of ["product-player", "portable-replay"])
      for (const key of ["field", "memo"]) {
        const screen: UiScreen = {
          ...base,
          screenId: `mock-${surface}-${key}`,
          interactions: {
            before: {
              id: "before",
              elementId: "before",
              event: "press",
              action: { type: "setMockState", key, value: "changed-before" },
            },
            after: {
              id: "after",
              elementId: "after",
              event: "press",
              action: { type: "setMockState", key, value: "changed-after" },
            },
          },
          ui: {
            root: "layout",
            elements: {
              layout: {
                type: "Stack",
                props: { gap: 12 },
                children: ["field", "before", "after"],
              },
              field: {
                type: "Input",
                props: { name: "memo", label: "가상 메모", value: "initial" },
                children: [],
              },
              before: {
                type: "Button",
                props: { label: "입력 전 설정" },
                children: [],
              },
              after: {
                type: "Button",
                props: { label: "입력 후 설정" },
                children: [],
              },
            },
          },
        };
        const context = await browser.newContext(),
          page = await context.newPage();
        const errors: string[] = [];
        page.on("pageerror", (error) => errors.push(error.message));
        try {
          if (surface === "portable-replay") {
            await page.setContent(replayFor([screen]));
            await page
              .getByRole("button", { name: "입력 전 설정", exact: true })
              .click();
            await expect(
              page.getByLabel("가상 메모", { exact: true }),
            ).toHaveValue("changed-before");
            const beforeTyping = await page
              .getByLabel("가상 메모", { exact: true })
              .inputValue();
            await page
              .getByLabel("가상 메모", { exact: true })
              .fill("직접 타이핑한 값");
            await page
              .getByRole("button", { name: "입력 후 설정", exact: true })
              .click();
            await page
              .getByRole("button", { name: "입력 후 설정", exact: true })
              .evaluate(
                () =>
                  new Promise((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(resolve)),
                  ),
              );
            const afterTyping = await page
              .getByLabel("가상 메모", { exact: true })
              .inputValue();
            await page
              .getByRole("button", { name: "처음으로", exact: true })
              .first()
              .click();
            await expect(
              page.getByLabel("가상 메모", { exact: true }),
            ).toHaveValue("initial");
            const resetValue = await page
              .getByLabel("가상 메모", { exact: true })
              .inputValue();
            observations.push({
              surface,
              key,
              beforeTyping,
              afterTyping,
              resetValue,
              expectedBefore: "changed-before",
              expectedAfter: "changed-after",
              errors,
            });
          } else {
            await page.route("**/src/main.tsx*", (route) =>
              route.fulfill({ contentType: "text/javascript", body: "" }),
            );
            await page.goto(origin);
            await page.evaluate(
              async ({ screen, dependencyRoot }) => {
                const load = (path: string) => import(path);
                const [store, documents, model, panel, reactModule, domModule] =
                  await Promise.all([
                    load("/src/personalStore.ts"),
                    load("/src/document.ts"),
                    load("/src/progressiveUi.ts"),
                    load("/src/ProgressivePanel.tsx"),
                    load(`${dependencyRoot}/react.js`),
                    load(`${dependencyRoot}/react-dom_client.js`),
                  ]);
                await load("/src/style.css");
                const React = reactModule.default ?? reactModule,
                  ReactDom = domModule.default ?? domModule;
                const workspace = await store.ensurePersonalWorkspace(),
                  auth = await store.personalAuth();
                const session = new documents.DocumentSession(
                  workspace.lastCanvasId,
                  auth,
                );
                await new Promise<void>((resolve) => {
                  const check = () => {
                    if (session.snapshot().localReady) {
                      unsubscribe();
                      resolve();
                    }
                  };
                  const unsubscribe = session.subscribe(check);
                  check();
                });
                const object = model.createUiScreen(screen.screenId);
                object.data = model.screenData(screen);
                session.add(object);
                const root = ReactDom.createRoot(
                  document.getElementById("root"),
                );
                root.render(
                  React.createElement(
                    "div",
                    { style: { maxWidth: 440, padding: 20 } },
                    React.createElement(panel.default, { object, session }),
                  ),
                );
                (window as any).mockStateTest = { root, session };
              },
              {
                screen,
                dependencyRoot: candidateWebRoot
                  ? "/.candidate-vite-cache/deps"
                  : "/node_modules/.vite/deps",
              },
            );
            await page
              .getByRole("button", { name: "Play", exact: true })
              .click();
            const frame = page
              .getByRole("dialog", { name: "UI 프로토타입 Play" })
              .frameLocator(".pui-player-stage iframe");
            await frame
              .getByRole("button", { name: "입력 전 설정", exact: true })
              .click();
            await expect(
              frame.getByLabel("가상 메모", { exact: true }),
            ).toHaveValue("changed-before");
            const beforeTyping = await frame
              .getByLabel("가상 메모", { exact: true })
              .inputValue();
            await frame
              .getByLabel("가상 메모", { exact: true })
              .fill("직접 타이핑한 값");
            await frame
              .getByRole("button", { name: "입력 후 설정", exact: true })
              .click();
            await frame
              .getByRole("button", { name: "입력 후 설정", exact: true })
              .evaluate(
                () =>
                  new Promise((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(resolve)),
                  ),
              );
            const afterTyping = await frame
              .getByLabel("가상 메모", { exact: true })
              .inputValue();
            await page
              .getByRole("button", { name: "시연 초기화", exact: true })
              .click();
            await expect(
              frame.getByLabel("가상 메모", { exact: true }),
            ).toHaveValue("initial");
            const resetValue = await frame
              .getByLabel("가상 메모", { exact: true })
              .inputValue();
            await page
              .getByRole("button", { name: "Play 종료", exact: true })
              .click();
            await page.evaluate(() => {
              const t = (window as any).mockStateTest;
              t.root.unmount();
              t.session.destroy();
            });
            observations.push({
              surface,
              key,
              beforeTyping,
              afterTyping,
              resetValue,
              expectedBefore: "changed-before",
              expectedAfter: "changed-after",
              errors,
            });
          }
        } finally {
          await context.close();
        }
      }
    await writeFile(
      artifactPath("set-mock-state-observations.json"),
      JSON.stringify(
        {
          browser: browser.version(),
          candidateWebRoot: candidateWebRoot ?? null,
          observations,
        },
        null,
        2,
      ),
    );
    expect(
      observations.filter(
        (row) =>
          row.beforeTyping !== row.expectedBefore ||
          row.afterTyping !== row.expectedAfter ||
          row.resetValue !== "initial" ||
          (row.errors as string[]).length,
      ),
    ).toEqual([]);
  } finally {
    await host.close();
  }
});

test("mock input reducer resolves canonical aliases and preserves per-screen state immutably", async () => {
  const host = await createServer({
    root: candidateWebRoot ?? fileURLToPath(new URL("..", import.meta.url)),
    ...(candidateWebRoot
      ? { cacheDir: join(candidateWebRoot, ".candidate-vite-cache") }
      : {}),
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
  });
  try {
    const { updateMockInputs } = await host.ssrLoadModule(
      "/src/progressiveMockInputs.ts",
    );
    const screen = (
      id: string,
      field: string,
      type: string,
      name: string,
    ): UiScreen => ({
      ...base,
      screenId: id,
      interactions: {},
      ui: {
        root: "layout",
        elements: {
          layout: { type: "Stack", props: {}, children: [field] },
          [field]: { type, props: { name }, children: [] },
        },
      },
    });
    const screens = [
      screen("one", "field", "Input", "memo"),
      screen("two", "area", "Textarea", "body"),
      screen("three", "choice", "Select", "status"),
      screen("four", "check", "Checkbox", "notify"),
    ];
    const inputs = {
      one: { field: "typed", other: "preserve" },
      two: { area: "typed-area" },
      three: { choice: "old" },
      four: { check: false },
      unrelated: { value: 17 },
    };
    const original = structuredClone(inputs),
      otherUser = structuredClone(inputs);
    let changed = updateMockInputs(inputs, screens, {
      type: "setMockState",
      key: "field",
      value: "from-id",
    });
    expect(changed.one).toEqual({ field: "from-id", other: "preserve" });
    expect(changed.two).toBe(inputs.two);
    expect(changed.unrelated).toBe(inputs.unrelated);
    changed = updateMockInputs(changed, screens, {
      type: "setMockState",
      key: "memo",
      value: "newer-name",
    });
    expect(
      { ...{ field: "older-id", memo: "newer-name" }, ...changed.one }.field,
    ).toBe("newer-name");
    for (const [key, value, screenId, field] of [
      ["body", "area-after", "two", "area"],
      ["status", "done", "three", "choice"],
      ["notify", true, "four", "check"],
    ] as const) {
      changed = updateMockInputs(changed, screens, {
        type: "setMockState",
        key,
        value,
      });
      expect(changed[screenId][field]).toBe(value);
    }
    expect(inputs).toEqual(original);
    expect(otherUser).toEqual(original);
    expect(updateMockInputs(changed, screens, { type: "back" })).toBe(changed);
    expect(
      updateMockInputs(changed, screens, { type: "navigate", screenId: "two" }),
    ).toBe(changed);
    expect(
      updateMockInputs(changed, screens, {
        type: "setMockState",
        key: "unknown",
        value: "noop",
      }),
    ).toBe(changed);
    expect(updateMockInputs(changed, screens, { type: "resetFlow" })).toEqual(
      {},
    );
    const shared = [
      screen("one", "field", "Input", "shared"),
      screen("two", "area", "Textarea", "shared"),
    ];
    expect(
      updateMockInputs({}, shared, {
        type: "setMockState",
        key: "shared",
        value: "both",
      }),
    ).toEqual({ one: { field: "both" }, two: { area: "both" } });
    const textOnly = [screen("display", "title", "Text", "shared")];
    expect(
      updateMockInputs(changed, textOnly, {
        type: "setMockState",
        key: "title",
        value: "noop",
      }),
    ).toBe(changed);
    await writeFile(
      artifactPath("mock-input-reducer.json"),
      JSON.stringify(
        {
          result: "pass",
          candidateWebRoot,
          checks: [
            "input-id",
            "newer-name-after-id",
            "textarea-select-checkbox-names",
            "unrelated-screen-identity",
            "authored-input-immutable",
            "other-user-unchanged",
            "navigation-preserves",
            "unknown-key-noop",
            "reset-clears",
            "shared-name-per-screen-ids",
            "non-field-ignored",
          ],
        },
        null,
        2,
      ),
    );
  } finally {
    await host.close();
  }
});
