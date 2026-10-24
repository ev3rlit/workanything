import { expect, test } from "@playwright/test";
import {
  chromium,
  _electron,
  type BrowserContext,
  type ElectronApplication,
  type Page,
} from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import * as Y from "yjs";

const run = process.env.WA_MARKDOWN_RUN;
const native = process.env.WA_MARKDOWN_MODE === "native";
const saved = (page: Page) => page.locator(".save-status:visible");
const imageUrl = process.env.WA_MARKDOWN_IMAGE_URL!;
const digest = (text: string) =>
  createHash("sha256").update(text, "utf8").digest("hex");
const compatibilitySource = (image: string) =>
  `## 이전 표현 호환\n\n이스케이프 \\*표시\\* 와 &amp; &#x1F9EA; &copy; &#54620;&#44544;\n\n[참조 링크][review-ref]\n\n![참조 이미지][image-ref]\n\n---\n\n[review-ref]: https://markdown-inline.test/review?q=one#part "참조 목적지"\n[image-ref]: ${image} "참조 이미지 제목"\n\n호환 끝\n\n`;
type ObjectValue = {
  id: string;
  kind: string;
  title: string;
  text: string;
  width: number;
  height: number;
  data?: Record<string, unknown>;
};
type Result = {
  name: string;
  status: string;
  detail?: unknown;
  error?: string;
};

async function personalObjects(page: Page): Promise<ObjectValue[]> {
  if (native)
    return page.evaluate(async () => {
      const bridge = (
        window as unknown as {
          workanythingPersonal: {
            call: (
              action: string,
              payload?: unknown,
            ) => Promise<{ lastCanvasId: string; objects: ObjectValue[] }>;
          };
        }
      ).workanythingPersonal;
      const workspace = await bridge.call("ensurePersonalWorkspace");
      return (await bridge.call("readDocument", { id: workspace.lastCanvasId }))
        .objects;
    });
  const updates = await page.evaluate(async () => {
    const open = (name: string) =>
      new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const meta = await open("workanything.personal.v1");
    const canvases = await new Promise<{ id: string }[]>((resolve, reject) => {
      const tx = meta.transaction("canvases"),
        request = tx.objectStore("canvases").getAll();
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
    meta.close();
    if (canvases.length !== 1)
      throw Error("격리 개인 캔버스가 1개여야 합니다.");
    const db = await open(
      `workanything.personal.document.v1.${canvases[0].id}`,
    );
    try {
      return await new Promise<number[][]>((resolve, reject) => {
        const tx = db.transaction("updates"),
          request = tx.objectStore("updates").getAll();
        tx.oncomplete = () =>
          resolve(
            request.result.map((update: Uint8Array) => Array.from(update)),
          );
        tx.onabort = tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  });
  const doc = new Y.Doc();
  try {
    for (const update of updates) Y.applyUpdate(doc, new Uint8Array(update));
    return [...doc.getMap<Y.Map<unknown>>("objects").values()].map(
      (value) => value.toJSON() as ObjectValue,
    );
  } finally {
    doc.destroy();
  }
}

const card = (page: Page, id: string) =>
  page.locator(`[data-object-id="${id}"]`);
const editor = (page: Page, id: string) =>
  card(page, id).locator(
    '.markdown-editor .cm-content[aria-label="문서 본문"]',
  );
async function compatibilityOutput(page: Page, id: string, imageWidth: number) {
  const body = editor(page, id);
  await expect(body).toContainText("이스케이프 *표시* 와 & 🧪 © 한글");
  await expect(body).not.toContainText("\\*표시\\*");
  await expect(body).not.toContainText("&amp;");
  await expect(body).not.toContainText("[review-ref]:");
  await expect(body).not.toContainText("[image-ref]:");
  const link = body.locator("a.wa-md-link").filter({ hasText: "참조 링크" });
  await expect(link).toHaveText("참조 링크");
  await expect(link).toHaveAttribute(
    "href",
    "https://markdown-inline.test/review?q=one#part",
  );
  await expect(body.locator(".wa-md-rule")).toHaveCount(1);
  await expect(body.getByRole("separator")).toHaveCount(1);
  await expect
    .poll(() =>
      body
        .locator(".wa-md-image img")
        .evaluate((node) => (node as HTMLImageElement).naturalWidth),
    )
    .toBe(imageWidth);
}
async function writeText(page: Page, id: string, text: string) {
  const input = editor(page, id);
  await input.click();
  await input.press("ControlOrMeta+a");
  await page.keyboard.insertText(text);
  await input.press("ControlOrMeta+End");
}
async function select(page: Page, title: string) {
  const search = page.getByLabel("오브젝트 검색", { exact: true });
  const toggle = page.getByRole("button", {
    name: "프로젝트 패널 열기/닫기",
    exact: true,
  });
  const openedForSelection = !(await search.isVisible());
  if (openedForSelection) await toggle.click();
  await search.fill(title);
  await page.getByRole("option", { name: title, exact: true }).click();
  await search.fill("");
  if (openedForSelection && (await page.evaluate(() => innerWidth <= 960)))
    await toggle.click();
}
async function importJson(page: Page, file: string) {
  await page
    .getByRole("button", { name: "가져오기/내보내기", exact: true })
    .click();
  const transfer = page.getByRole("region", {
    name: "가져오기와 내보내기",
    exact: true,
  });
  await transfer.getByRole("button", { name: "가져오기", exact: true }).click();
  await transfer.locator('input[type="file"]').first().setInputFiles(file);
  await transfer
    .getByRole("button", { name: "파일 분석", exact: true })
    .click();
  await transfer
    .getByRole("button", { name: "캔버스에 추가", exact: true })
    .click();
  await transfer
    .getByRole("button", { name: "입출력 닫기", exact: true })
    .click();
}
async function rawText(page: Page, id: string) {
  return (await personalObjects(page)).find((value) => value.id === id)?.text;
}

test("개인 Markdown inline: 직접입력·실제서식·toolbar/undo·원문보존·재열기·readonly", async ({
  baseURL,
}) => {
  test.setTimeout(240000);
  test.skip(!run, "격리 Markdown runner 전용");
  const results: Result[] = [],
    screenshots: string[] = [],
    pageErrors: string[] = [];
  let context: BrowserContext | undefined,
    app: ElectronApplication | undefined,
    page: Page;
  const profile = join(run!, "personal-profile");
  await mkdir(profile, { recursive: true, mode: 0o700 });
  async function open() {
    if (native) {
      const env = { ...process.env };
      for (const key of Object.keys(env))
        if (key.startsWith("WA_")) delete env[key];
      delete env.ELECTRON_RUN_AS_NODE;
      Object.assign(env, {
        WA_DESKTOP_TEST_MODE: "1",
        WA_DESKTOP_TEST_PROFILE: profile,
      });
      app = await _electron.launch({
        executablePath: process.env.WA_MARKDOWN_EXECUTABLE!,
        args: [],
        env: Object.fromEntries(
          Object.entries(env).filter(
            (entry): entry is [string, string] => entry[1] !== undefined,
          ),
        ),
        timeout: 30000,
      });
      context = app.context();
      page = await app.firstWindow();
      await page.waitForURL(/^http:\/\/127\.0\.0\.1:\d+\//);
    } else {
      context = await chromium.launchPersistentContext(profile, {
        headless: true,
        viewport: { width: 1440, height: 1000 },
      });
      page = context.pages()[0] ?? (await context.newPage());
      await page.goto(baseURL!);
    }
    page.setDefaultTimeout(20000);
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await expect(saved(page)).toContainText("이 기기에 저장됨");
    expect(
      await page.evaluate(() => localStorage.getItem("workanything.auth.v1")),
    ).toBeNull();
  }
  async function close() {
    if (app) {
      await app.close();
      app = undefined;
      context = undefined;
    } else if (context) {
      await context.close();
      context = undefined;
    }
  }
  async function step(name: string, action: () => Promise<unknown>) {
    const value: Result = { name, status: "running" };
    results.push(value);
    try {
      value.detail = await action();
      value.status = "passed";
    } catch (error) {
      value.status = "failed";
      value.error = String(error);
      throw error;
    } finally {
      await writeFile(
        join(run!, "personal-results.json"),
        JSON.stringify(
          {
            status: results.every((value) => value.status === "passed")
              ? "passed"
              : "running",
            results,
            screenshots,
            pageErrors,
            mode: native ? "native" : "web",
            ime: "keyboard.insertText; 실제 OS IME/composition 미실행",
          },
          null,
          2,
        ) + "\n",
      );
    }
  }
  async function shot(name: string) {
    const file = `${native ? "native" : "web"}-${name}.png`;
    await page.screenshot({ path: join(run!, "screenshots", file) });
    screenshots.push(file);
    return file;
  }
  let id = "",
    preservedId = "",
    compatibility = "";
  const rich = `# 한글 제목\n\n이것은 **굵은 문장** 과 *기울임* 입니다.\n\n- 목록 하나\n- 목록 둘\n\n- [ ] 작업 하나\n\n> 인용 한 줄\n\n[원문 링크](https://markdown-inline.test/review?q=one#part)\n\n![원문 이미지](${imageUrl})\n\n끝 문장\n`;
  let preservedImageUrl = imageUrl;
  let original = `# 원본\r\n\r\n문자 __강조__ 와 \\*원문\\*\r\n\r\n- [ ] 원래 작업\r\n\r\n[원문 링크](https://markdown-inline.test/review?q=one#part)\r\n\r\n![원문 이미지](${imageUrl})\r\n\r\n| A | B |\r\n|---|---|\r\n| 1 | 2 |\r\n\r\n\`\`\`md\r\n**코드 안 원문**\r\n\`\`\`\r\n\r\n끝\r\n`;
  try {
    await open();
    await step("새 개인 문서640×460·즉시 입력·영속 raw정본", async () => {
      await page
        .getByRole("button", { name: "문서 추가", exact: true })
        .click();
      const selected = page.locator(".object-markdown.selected");
      id = (await selected.getAttribute("data-object-id"))!;
      await expect(editor(page, id)).toHaveAttribute("contenteditable", "true");
      await writeText(page, id, rich);
      await expect.poll(() => rawText(page, id)).toBe(rich);
      await expect(saved(page)).toContainText("이 기기에 저장됨");
      const value = (await personalObjects(page)).find(
        (value) => value.id === id,
      )!;
      expect([value.width, value.height]).toEqual([640, 460]);
      await shot("direct-rich-input");
      return {
        objectId: id,
        defaultWidth: 640,
        defaultHeight: 460,
        rawExact: true,
        noDoubleClick: true,
      };
    });
    await step("제목·강조·목록·인용은실제CSS서식과숨겨진마커", async () => {
      const body = editor(page, id),
        heading = body.locator(".wa-md-heading.wa-md-h1");
      await expect(heading).toHaveText("한글 제목");
      expect(
        await heading.evaluate((node) =>
          parseFloat(getComputedStyle(node).fontSize),
        ),
      ).toBeGreaterThan(20);
      const strong = body
        .locator(".wa-md-strong")
        .filter({ hasText: "굵은 문장" });
      await expect(strong).toHaveText("굵은 문장");
      expect(
        await strong.evaluate((node) =>
          Number(getComputedStyle(node).fontWeight),
        ),
      ).toBeGreaterThanOrEqual(600);
      await expect(
        body.locator(".wa-md-em").filter({ hasText: "기울임" }),
      ).toHaveCSS("font-style", "italic");
      const list = body.locator(".wa-md-list").filter({ hasText: "목록 하나" });
      expect(await list.innerText()).not.toContain("- 목록 하나");
      expect(
        await list
          .locator(".wa-md-list-marker")
          .evaluate((node) => node.getBoundingClientRect().width),
      ).toBeGreaterThan(10);
      await expect(body.locator(".wa-md-quote")).toContainText("인용 한 줄");
      expect(await body.locator(".wa-md-quote").innerText()).not.toContain(
        "> 인용",
      );
      await expect(card(page, id).locator(".wa-md-link")).toContainText(
        "원문 링크",
      );
      const image = card(page, id).locator(".wa-md-image img, img.wa-md-image");
      await expect
        .poll(() =>
          image.evaluate((node) => (node as HTMLImageElement).naturalWidth),
        )
        .toBe(320);
      await shot("inline-image-preview");
      await editor(page, id).press("ControlOrMeta+Home");
      await shot("live-css-and-widgets");
      return {
        heading: true,
        strong: true,
        emphasis: true,
        listIndent: true,
        quote: true,
        markersHidden: true,
        imageDecode: true,
        sourceExact: (await rawText(page, id)) === rich,
      };
    });
    await step("링크 modifier 클릭과원문보존·플랫폼열기정책", async () => {
      if (native) {
        expect(await rawText(page, id)).toBe(rich);
        return {
          rawExact: true,
          popup: "not-executed",
          reason:
            "native OS 확인창/기본 브라우저는 이 fixture에서 조작하지 않음",
        };
      }
      await context!.route("https://markdown-inline.test/review**", (route) =>
        route.fulfill({
          contentType: "text/html; charset=utf-8",
          body: '<!doctype html><meta charset="utf-8"><h1>격리된 링크 목적지</h1>',
        }),
      );
      const opening = context!.waitForEvent("page");
      await card(page, id)
        .locator("a.wa-md-link")
        .click({
          modifiers: [process.platform === "darwin" ? "Meta" : "Control"],
        });
      const popup = await opening;
      await expect(
        popup.getByRole("heading", { name: "격리된 링크 목적지", exact: true }),
      ).toBeVisible();
      expect(popup.url()).toBe(
        "https://markdown-inline.test/review?q=one#part",
      );
      await popup.screenshot({
        path: join(run!, "screenshots", "web-link-popup.png"),
      });
      screenshots.push("web-link-popup.png");
      await popup.close();
      await page.bringToFront();
      expect(await rawText(page, id)).toBe(rich);
      return {
        actualModifierPointer: true,
        actualPopup: true,
        ownedRouteDestination: true,
        rawExact: true,
      };
    });
    await step("checkbox직전입력을undo가보존하고한글자표시만복원", async () => {
      const before = (await rawText(page, id))!;
      const checkbox = card(page, id).getByRole("checkbox", {
        name: "작업 항목 완료",
        exact: true,
      });
      await editor(page, id).press("ControlOrMeta+End");
      const started = Date.now();
      await page.keyboard.insertText("!");
      await checkbox.check();
      const inputToCheckMs = Date.now() - started;
      await expect
        .poll(() => rawText(page, id))
        .toBe(before.replace("- [ ] 작업 하나", "- [x] 작업 하나") + "!");
      await editor(page, id).press("ControlOrMeta+z");
      await expect.poll(() => rawText(page, id)).toBe(before + "!");
      return {
        singleCharacterChange: true,
        precedingInputRetained: true,
        ownUndo: true,
        inputToCheckMs,
        within400ms: inputToCheckMs < 400,
      };
    });
    await step(
      "숨김marker경계Backspace와방향/End/전체선택/목록Enter",
      async () => {
        for (const source of ["**abc**", "`abc`"]) {
          await writeText(page, id, source);
          await expect.poll(() => rawText(page, id)).toBe(source);
          const input = editor(page, id);
          await input.press("ControlOrMeta+Home");
          await input.press("ArrowRight");
          await input.press("Backspace");
          await expect.poll(() => rawText(page, id)).toBe("abc");
        }
        await writeText(page, id, "앞\n뒤");
        await editor(page, id).press("ControlOrMeta+Home");
        await editor(page, id).press("ArrowDown");
        await editor(page, id).press("End");
        await page.keyboard.insertText("!");
        await expect.poll(() => rawText(page, id)).toBe("앞\n뒤!");
        await writeText(page, id, "- 항목");
        await editor(page, id).press("Home");
        await editor(page, id).press("End");
        await editor(page, id).press("Enter");
        await page.keyboard.insertText("계속");
        await expect.poll(() => rawText(page, id)).toBe("- 항목\n- 계속");
        await editor(page, id).press("ControlOrMeta+a");
        await page.keyboard.insertText("전체 선택 교체");
        await expect.poll(() => rawText(page, id)).toBe("전체 선택 교체");
        await shot("marker-boundary-and-navigation");
        return {
          boldPairBackspace: true,
          codePairBackspace: true,
          arrowAndEnd: true,
          listEnterContinuation: true,
          selectAllReplacesSource: true,
        };
      },
    );
    await step("toolbar9종은선택wrap·한번undo·Y.Text원문보존", async () => {
      const formats: [string, string][] = [
        ["제목", "## 선택 문장"],
        ["굵게", "**선택 문장**"],
        ["기울임", "*선택 문장*"],
        ["글머리 목록", "- 선택 문장"],
        ["번호 목록", "1. 선택 문장"],
        ["체크 목록", "- [ ] 선택 문장"],
        ["인용", "> 선택 문장"],
        ["코드", "`선택 문장`"],
        ["링크", "[선택 문장](https://example.com)"],
      ];
      for (const [name, expected] of formats) {
        await writeText(page, id, "선택 문장");
        await expect.poll(() => rawText(page, id)).toBe("선택 문장");
        await editor(page, id).press("ControlOrMeta+a");
        await card(page, id)
          .getByRole("toolbar", { name: "문서 서식", exact: true })
          .getByRole("button", { name, exact: true })
          .click();
        await expect.poll(() => rawText(page, id)).toBe(expected);
        await editor(page, id).press("ControlOrMeta+z");
        await expect.poll(() => rawText(page, id)).toBe("선택 문장");
      }
      await shot("toolbar-selection-undo");
      return {
        formats: formats.map(([name]) => name),
        actualPointer: true,
        singleUndoEach: true,
      };
    });
    await step(
      "외부원문CRLF·링크·이미지·표·fence는보기만으로변경안됨",
      async () => {
        await page
          .getByRole("button", { name: "오브젝트 더 보기", exact: true })
          .click();
        await page.getByRole("button", { name: "이미지", exact: true }).click();
        const attachedId = (await page
          .locator(".object-image.selected")
          .getAttribute("data-object-id"))!;
        await page
          .getByLabel("미디어 파일 첨부", { exact: true })
          .setInputFiles({
            name: "markdown-private.png",
            mimeType: "image/png",
            buffer: Buffer.from(
              "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
              "base64",
            ),
          });
        await expect
          .poll(async () => {
            preservedImageUrl = String(
              (await personalObjects(page)).find(
                (value) => value.id === attachedId,
              )?.data?.url ?? "",
            );
            return preservedImageUrl;
          })
          .toMatch(/^personal-asset:/);
        original = original.replace(imageUrl, preservedImageUrl);

        const file = join(run!, "source-preservation.json");
        await writeFile(
          file,
          JSON.stringify({
            schemaVersion: 1,
            objects: [
              {
                id: "source-preserve",
                kind: "markdown",
                title: "보존 원문 Markdown",
                text: original,
                x: 1200,
                y: 80,
                width: 640,
                height: 460,
                z: 20,
                color: "#fff",
                data: {},
                contentVersion: 1,
              },
            ],
          }) + "\n",
        );
        await importJson(page, file);
        await expect
          .poll(async () => {
            preservedId =
              (await personalObjects(page)).find(
                (value) => value.title === "보존 원문 Markdown",
              )?.id ?? "";
            return preservedId;
          })
          .not.toBe("");
        await select(page, "보존 원문 Markdown");
        await editor(page, preservedId).press("ControlOrMeta+End");
        await expect.poll(() => rawText(page, preservedId)).toBe(original);
        await expect
          .poll(() =>
            card(page, preservedId)
              .locator(".wa-md-image img")
              .evaluate((node) => (node as HTMLImageElement).naturalWidth),
          )
          .toBe(1);
        const table = card(page, preservedId).locator(".wa-md-table");
        await expect(table).toHaveCount(1);
        await expect(table.locator("thead th")).toHaveText(["A", "B"]);
        await expect(table.locator("tbody td")).toHaveText(["1", "2"]);
        await expect(editor(page, preservedId)).toContainText(
          "문자 강조 와 *원문*",
        );
        await expect(editor(page, preservedId)).not.toContainText("\\*원문\\*");
        await editor(page, preservedId).press("ControlOrMeta+a");
        await expect(editor(page, preservedId)).toContainText(
          "[원문 링크](https://markdown-inline.test/review?q=one#part)",
        );
        await expect(editor(page, preservedId)).toContainText(
          `![원문 이미지](${preservedImageUrl})`,
        );
        await expect.poll(() => rawText(page, preservedId)).toBe(original);
        await editor(page, preservedId).press("ControlOrMeta+End");
        await shot("source-preserved-noop");
        return {
          utf8Sha256: digest(original),
          crlf: true,
          escape: true,
          escapeLiteralVisible: true,
          escapeBackslashHidden: true,
          link: true,
          image: true,
          privateAssetDecode: true,
          table: true,
          actualTableHeaders: ["A", "B"],
          actualTableCells: ["1", "2"],
          fencedSource: true,
          noOpExact: true,
        };
      },
    );
    await step(
      "CRLF문서의실제부분입력·저장·undo도offset손실없이보존",
      async () => {
        const body = editor(page, preservedId),
          token = "한글 부분 편집 🧪";
        await body.press("ControlOrMeta+End");
        // Read the imported document before a separate typing action; keep the
        // import and edit outside Y.UndoManager's default 500ms capture window.
        await page.waitForTimeout(600);
        await page.keyboard.insertText(token);
        await expect
          .poll(() => rawText(page, preservedId))
          .toBe(original + token);
        await expect(saved(page)).toContainText("이 기기에 저장됨");
        await body.press("ControlOrMeta+z");
        await expect.poll(() => rawText(page, preservedId)).toBe(original);
        await shot("crlf-partial-edit-undo");
        return {
          actualKoreanAndAstralInsertion: true,
          exactAppendedSource: true,
          durableAck: true,
          ownUndoExact: true,
          originalSha256: digest(original),
        };
      },
    );
    await step(
      "참조링크·개인이미지·entity·구분선은표현과원문을보존",
      async () => {
        compatibility = compatibilitySource(preservedImageUrl);
        await select(page, "문서");
        await writeText(page, id, compatibility);
        await expect.poll(() => rawText(page, id)).toBe(compatibility);
        await compatibilityOutput(page, id, 1);
        await expect(saved(page)).toContainText("이 기기에 저장됨");
        await shot("compatibility-reference-entity-rule");
        await expect.poll(() => rawText(page, id)).toBe(compatibility);
        await select(page, "보존 원문 Markdown");
        return {
          escapedLiteral: "*표시*",
          decodedEntities: "& 🧪 © 한글",
          referenceLinkDestinationExact: true,
          referencePrivateAssetDecoded: true,
          actualSeparator: true,
          definitionsHidden: true,
          canonicalExactSha256: digest(compatibility),
        };
      },
    );
    await step("좁은폭·읽기/선택·재열기에도원문exact보존", async () => {
      const width = page
        .locator(".inspector:visible")
        .getByLabel("너비", { exact: true });
      await width.fill("320");
      await width.press("Tab");
      await expect
        .poll(
          async () =>
            (await personalObjects(page)).find(
              (value) => value.id === preservedId,
            )?.width,
        )
        .toBe(320);
      await editor(page, preservedId).press("ControlOrMeta+a");
      await expect
        .poll(() =>
          card(page, preservedId)
            .locator(".cm-scroller")
            .evaluate((node) => node.scrollWidth <= node.clientWidth + 2),
        )
        .toBe(true);
      await editor(page, preservedId).press("ControlOrMeta+End");
      if (app)
        await app.evaluate(({ BrowserWindow }) => {
          const window = BrowserWindow.getAllWindows().find((window) =>
            window.webContents.getURL().startsWith("http"),
          )!;
          window.setMinimumSize(390, 400);
          window.setSize(390, 844);
        });
      else await page.setViewportSize({ width: 390, height: 844 });
      await expect
        .poll(() => page.evaluate(() => innerWidth))
        .toBeLessThanOrEqual(390);
      // Native setSize updates innerWidth before React's media-query store
      // closes the wide sidebar. Wait for the public toggle state first.
      await expect(
        page.getByRole("button", {
          name: "프로젝트 패널 열기/닫기",
          exact: true,
        }),
      ).toHaveAttribute("aria-expanded", "false");
      await select(page, "보존 원문 Markdown");
      await expect(
        card(page, preservedId).locator(".markdown-editor"),
      ).toBeAttached();
      await expect.poll(() => rawText(page, preservedId)).toBe(original);
      await expect.poll(() => rawText(page, id)).toBe(compatibility);
      await expect
        .poll(() =>
          page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1,
          ),
        )
        .toBe(true);
      await shot("narrow-390");
      await expect(saved(page)).toContainText("이 기기에 저장됨");
      await close();
      await open();
      if (app)
        await app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()
            .find((window) => window.webContents.getURL().startsWith("http"))!
            .setSize(1440, 1000),
        );
      await expect
        .poll(() => page.evaluate(() => innerWidth))
        .toBeGreaterThan(1200);
      await select(page, "보존 원문 Markdown");
      await expect(editor(page, preservedId)).toBeVisible();
      await expect.poll(() => rawText(page, preservedId)).toBe(original);
      await editor(page, preservedId).press("ControlOrMeta+End");
      await expect
        .poll(() =>
          card(page, preservedId)
            .locator(".wa-md-image img")
            .evaluate((node) => (node as HTMLImageElement).naturalWidth),
        )
        .toBe(1);
      await shot("profile-reopened");
      return {
        narrowWidth: 390,
        documentWidth: 320,
        persistentProfileReopened: true,
        noOpRawSha256: digest(original),
      };
    });
    await step("보기전용은본문·toolbar·checkbox변경을차단", async () => {
      const canvas = await page.evaluate(async () => {
        if (
          (window as unknown as { workanythingPersonal?: unknown })
            .workanythingPersonal
        ) {
          const value = await (
            window as unknown as {
              workanythingPersonal: {
                call: (action: string) => Promise<{ lastCanvasId: string }>;
              };
            }
          ).workanythingPersonal.call("ensurePersonalWorkspace");
          return value.lastCanvasId;
        }
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open("workanything.personal.v1");
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        try {
          return await new Promise<string>((resolve, reject) => {
            const tx = db.transaction("canvases"),
              request = tx.objectStore("canvases").getAll();
            tx.oncomplete = () => resolve(request.result[0].id);
            tx.onabort = tx.onerror = () => reject(tx.error);
          });
        } finally {
          db.close();
        }
      });
      await page.evaluate(
        (canvas) =>
          (location.hash = new URLSearchParams({
            canvas,
            view: "1",
          }).toString()),
        canvas,
      );
      await expect(editor(page, preservedId)).toHaveAttribute(
        "contenteditable",
        "false",
      );
      const toolbar = card(page, preservedId).getByRole("toolbar", {
        name: "문서 서식",
        exact: true,
      });
      if (await toolbar.count())
        for (const button of await toolbar.getByRole("button").all())
          await expect(button).toBeDisabled();
      await expect(
        card(page, preservedId).getByRole("checkbox", {
          name: "작업 항목 완료",
          exact: true,
        }),
      ).toBeDisabled();
      await editor(page, preservedId).focus();
      await page.keyboard.insertText("변경되어서는 안 되는 내용");
      await expect.poll(() => rawText(page, preservedId)).toBe(original);
      await shot("readonly");
      await select(page, "문서");
      await expect(editor(page, id)).toHaveAttribute(
        "contenteditable",
        "false",
      );
      await compatibilityOutput(page, id, 1);
      await expect.poll(() => rawText(page, id)).toBe(compatibility);
      await shot("readonly-compatibility");
      return {
        bodyReadOnly: true,
        toolbarGuard: true,
        checkboxDisabled: true,
        rawUnchanged: true,
        compatibilityOutputReadOnly: true,
      };
    });
    expect(pageErrors).toEqual([]);
    await writeFile(
      join(run!, "personal-results.json"),
      JSON.stringify(
        {
          status: "passed",
          mode: native ? "native" : "web",
          results,
          screenshots,
          pageErrors,
          ime: "keyboard.insertText; 실제 OS IME 미실행",
          imageTransport:
            "소유한 실제 localhost HTTP fixture, 외부서비스 가용성 검증 아님",
        },
        null,
        2,
      ) + "\n",
    );
  } catch (error) {
    if (page! && !page.isClosed()) await shot("failure").catch(() => {});
    await writeFile(
      join(run!, "personal-results.json"),
      JSON.stringify(
        {
          status: "failed",
          mode: native ? "native" : "web",
          results,
          screenshots,
          pageErrors,
          error: String(error),
        },
        null,
        2,
      ) + "\n",
    );
    throw error;
  } finally {
    await close();
  }
});

test("두 사용자 Markdown inline: 동시수렴·자기undo·재접속·viewer", async ({
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(120000);
  test.skip(
    !run || native,
    "두 실제 웹 사용자 검증은 web runner에서 별도 실행",
  );
  const stamp = randomUUID(),
    password = "Markdown-inline-2026!";
  const contexts: BrowserContext[] = [],
    results: Result[] = [],
    screenshots: string[] = [],
    errors: string[] = [];
  const register = async (name: string) => {
    const response = await request.post("/api/register", {
      data: { name, email: `${name}-${stamp}@markdown.test`, password },
    });
    expect(response.ok()).toBe(true);
    return response.json();
  };
  try {
    const owner = await register("작성자"),
      member = await register("참여자"),
      headers = { Authorization: `Bearer ${owner.token}` };
    const { project } = await (
      await request.post("/api/projects", {
        headers,
        data: { title: "Markdown 공동 편집 fixture" },
      })
    ).json();
    expect(
      (
        await request.post(`/api/projects/${project.id}/members`, {
          headers,
          data: { email: member.user.email, role: "editor" },
        })
      ).ok(),
    ).toBe(true);
    const { canvas } = await (
        await request.post(`/api/projects/${project.id}/canvases`, {
          headers,
          data: { title: "Markdown 동시 입력" },
        })
      ).json(),
      id = randomUUID();
    const initial =
      "# 공동 문서\n\n- [ ] 함께 확인\n\n" + compatibilitySource(imageUrl);
    expect(
      (
        await request.post(`/api/canvases/${canvas.id}/commands`, {
          headers,
          data: {
            protocolVersion: 1,
            schemaVersion: 1,
            idempotencyKey: randomUUID(),
            operations: [
              {
                type: "create",
                object: {
                  id,
                  kind: "markdown",
                  title: "공동 문서",
                  text: initial,
                  x: 80,
                  y: 80,
                  width: 640,
                  height: 460,
                  z: 1,
                  color: "#fff",
                  data: {},
                  contentVersion: 1,
                },
              },
            ],
          },
        })
      ).ok(),
    ).toBe(true);
    const read = async () =>
      (
        await (
          await request.get(`/api/canvases/${canvas.id}`, { headers })
        ).json()
      ).objects.find((value: ObjectValue) => value.id === id).text as string;
    const pages = [];
    for (const auth of [owner, member]) {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 1000 },
      });
      contexts.push(context);
      const page = await context.newPage();
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(baseURL!);
      await page.evaluate(
        (auth) =>
          localStorage.setItem("workanything.auth.v1", JSON.stringify(auth)),
        { ...auth, serverUrl: baseURL },
      );
      await page.goto(`${baseURL}/#canvas=${canvas.id}`);
      await page.reload();
      await expect(saved(page)).toContainText(
        /팀 서버에 동기화됨|서버에 저장됨/,
      );
      await expect(editor(page, id)).toHaveAttribute("contenteditable", "true");
      pages.push(page);
    }
    for (const page of pages) {
      await editor(page, id).press("ControlOrMeta+End");
      await compatibilityOutput(page, id, 320);
    }
    expect(await read()).toBe(initial);
    results.push({
      name: "참조링크/이미지·entity·구분선은두사용자출력과서버원문을보존",
      status: "passed",
      detail: {
        canonicalExactSha256: digest(initial),
        actualImageDecode: true,
      },
    });
    const [a, b] = pages,
      alice = "작성자 동시 입력 " + randomUUID(),
      bob = "참여자 동시 입력 " + randomUUID();
    await Promise.all(
      pages.map((page) => editor(page, id).press("ControlOrMeta+End")),
    );
    await Promise.all([
      a.keyboard.insertText(alice),
      b.keyboard.insertText(bob),
    ]);
    await expect.poll(read).toContain(alice);
    await expect.poll(read).toContain(bob);
    expect((await read()).startsWith(initial)).toBe(true);
    for (const page of pages) {
      await expect(editor(page, id)).toContainText(alice);
      await expect(editor(page, id)).toContainText(bob);
    }
    results.push({
      name: "실제 두 사용자 동시 입력·정규원문/표시수렴",
      status: "passed",
    });
    await editor(a, id).press("ControlOrMeta+z");
    await expect.poll(read).not.toContain(alice);
    await expect.poll(read).toContain(bob);
    await expect.poll(read).toBe(initial + bob);
    await expect(editor(b, id)).not.toContainText(alice);
    results.push({ name: "작성자 undo는상대변경보존", status: "passed" });
    await b.reload();
    await expect(saved(b)).toContainText(/팀 서버에 동기화됨|서버에 저장됨/);
    await expect(editor(b, id)).toContainText(bob);
    await compatibilityOutput(b, id, 320);
    await expect.poll(read).toBe(initial + bob);
    results.push({ name: "참여자재접속복구", status: "passed" });
    expect(
      (
        await request.post(`/api/projects/${project.id}/members`, {
          headers,
          data: { email: member.user.email, role: "viewer" },
        })
      ).ok(),
    ).toBe(true);
    await expect(editor(b, id)).toHaveAttribute("contenteditable", "false");
    await expect(
      card(b, id).getByRole("checkbox", {
        name: "작업 항목 완료",
        exact: true,
      }),
    ).toBeDisabled();
    const before = await read();
    await editor(b, id).focus();
    await b.keyboard.insertText("권한 없는 쓰기");
    await expect.poll(read).toBe(before);
    results.push({ name: "viewer현재권한본문/checkbox차단", status: "passed" });
    for (const [index, page] of pages.entries()) {
      const file = `collaboration-${index}.png`;
      await page.screenshot({ path: join(run!, "screenshots", file) });
      screenshots.push(file);
    }
    expect(errors).toEqual([]);
    await writeFile(
      join(run!, "collaboration-results.json"),
      JSON.stringify(
        {
          status: "passed",
          results,
          screenshots,
          errors,
          scope: "별도서버의두인증브라우저 실제CM/Yjs입력; OS IME미실행",
        },
        null,
        2,
      ) + "\n",
    );
  } catch (error) {
    await writeFile(
      join(run!, "collaboration-results.json"),
      JSON.stringify(
        {
          status: "failed",
          results,
          screenshots,
          errors,
          error: String(error),
        },
        null,
        2,
      ) + "\n",
    );
    throw error;
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});
