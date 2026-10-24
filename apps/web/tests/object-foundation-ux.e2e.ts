import { expect, test } from "@playwright/test";
import { writeFile, appendFile } from "node:fs/promises";
import { join } from "node:path";
import { objectUxEnvironment } from "./objectUxEnvironment";
import type { CanvasObject } from "../src/document";

test("텍스트·도형·문법 실제 UX: 생성첫입력·서체정렬·타원·이모지·오류복구", async ({
  browser,
  request,
}) => {
  test.setTimeout(180000);
  test.skip(!process.env.WA_OBJECT_UX_RUN, "격리 평가 전용");
  const e = await objectUxEnvironment(
      browser,
      request,
      "기본 콘텐츠 상세 평가",
    ),
    { page, run, read, select, section, commit, capture } = e;
  let stage = "sticky creation";
  const results: { todo: string; checks: string[]; screenshots: string[] }[] =
    [];
  const record = async (
    todo: string,
    checks: string[],
    screenshots: string[],
  ) => {
    const value = { todo, checks, screenshots };
    results.push(value);
    await appendFile(
      join(run, "foundation-events.jsonl"),
      JSON.stringify(value) + "\n",
    );
  };
  try {
    await page
      .getByRole("button", { name: "포스트잇 추가", exact: true })
      .click();
    const created = page.locator(".canvas-object.selected"),
      createdId = await created.getAttribute("data-object-id"),
      immediate = created.locator('.cm-content[contenteditable="true"]');
    if ((await immediate.count()) === 0) {
      await capture("sticky-first-input-before");
      expect
        .soft(
          await immediate.count(),
          "새 포스트잇을 만든 직후 본문 입력에 초점이 없습니다",
        )
        .toBe(1);
      await created.dblclick({ position: { x: 40, y: 45 } });
    }
    await expect(immediate).toBeFocused();
    await page.keyboard.insertText(
      "새 메모 첫 문장\n한글과 English를 함께 씁니다.",
    );
    await page.keyboard.press("Escape");
    await expect
      .poll(
        async () =>
          (await read()).objects.find((o) => o.id === createdId)!.text,
      )
      .toContain("새 메모 첫 문장");
    await expect(created).toHaveCSS("width", "220px");
    await expect(created).toHaveCSS("height", "200px");
    const colors = await created.evaluate((node) => ({
      bg: getComputedStyle(node).backgroundColor,
      fg: getComputedStyle(node.querySelector(".text-preview,.design-text")!)
        .color,
    }));
    const lum = (css: string) => {
      const rgb = css
        .match(/[\d.]+/g)!
        .slice(0, 3)
        .map(Number)
        .map((n) => {
          const s = n / 255;
          return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        });
      return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
    };
    const light = lum(colors.bg),
      dark = lum(colors.fg);
    expect(
      (Math.max(light, dark) + 0.05) / (Math.min(light, dark) + 0.05),
    ).toBeGreaterThanOrEqual(4.5);
    await record(
      "OBJ-01",
      [
        "새 생성 즉시 본문 초점·첫키 입력",
        "한글/영문·여러줄·Esc 정규저장",
        "기본220×200",
        "기본색 본문 대비4.5 이상",
      ],
      [await capture("sticky-first-input")],
    );
    stage = "text typography";
    await page
      .getByRole("button", { name: "텍스트 추가", exact: true })
      .click();
    const textId = await page
        .locator(".canvas-object.selected")
        .getAttribute("data-object-id"),
      textBody = page.locator(`[data-object-id="${textId}"]`);
    if (
      (await textBody
        .locator('.cm-content[contenteditable="true"]')
        .count()) === 0
    )
      await textBody.dblclick({ position: { x: 25, y: 30 } });
    await page.keyboard.insertText(
      "문서 제목과 본문\n줄바꿈을 확인합니다.\nEnglish text wraps within the object.",
    );
    await page.keyboard.press("Escape");
    await section("텍스트 · 폰트·아이콘");
    await commit("글자 크기", "24");
    await commit("줄 높이", "1.8");
    await page.getByLabel("텍스트 정렬", { exact: true }).selectOption("right");
    await commit("너비", "320");
    await commit("높이", "220");
    const typeNode = textBody.locator(".design-node").first();
    await expect(typeNode).toHaveCSS("font-size", "24px");
    await expect(typeNode).toHaveCSS("line-height", "43.2px");
    await expect(typeNode).toHaveCSS("text-align", "right");
    expect(
      await textBody
        .locator(".design-text")
        .evaluate((node) => node.scrollWidth <= node.clientWidth),
    ).toBe(true);
    await record(
      "OBJ-02",
      [
        "새 텍스트 첫본문·줄바꿈",
        "24px·1.8행간·오른쪽정렬 실제편집",
        "320×220 안에서 영어 줄바꿈",
      ],
      [await capture("text-typography")],
    );
    stage = "rectangle and ellipse";
    const shape = e.fixture.cases.find(
      (c: { todo: string }) => c.todo === "OBJ-03",
    );
    await select(shape.id);
    await section("채우기 · 그라디언트");
    await page.getByRole("button", { name: "단색", exact: true }).click();
    await commit("채우기 색", "#f8d8e6");
    await section("선 · 효과 · 혼합");
    await commit("선 두께", "3");
    await commit("선 색", "#69334c");
    await section("텍스트 · 폰트·아이콘");
    await page
      .getByLabel("텍스트 정렬", { exact: true })
      .selectOption("center");
    const shapeNode = page
      .locator(`[data-design-source="${shape.id}"]`)
      .first();
    for (const kind of ["rectangle", "ellipse"]) {
      await page.getByLabel("기본 도형", { exact: true }).selectOption(kind);
      await expect(shapeNode).toHaveCSS("text-align", "center");
      await expect(shapeNode).toHaveCSS("box-shadow", /3px/);
      await expect(shapeNode).toHaveCSS("background-image", /248, 216, 230/);
      if (kind === "ellipse")
        await expect(shapeNode).toHaveCSS("border-radius", "50%");
      await commit("너비", kind === "ellipse" ? "280" : "220");
      await commit("높이", kind === "ellipse" ? "180" : "140");
      const centerOffset = await shapeNode
        .locator(".design-text")
        .evaluate((node) => {
          const range = document.createRange();
          range.selectNodeContents(node);
          const text = range.getBoundingClientRect(),
            box = node.getBoundingClientRect();
          return Math.abs(text.y + text.height / 2 - (box.y + box.height / 2));
        });
      expect(centerOffset).toBeLessThan(2);
      await expect
        .poll(async () =>
          page.locator(".design-details .button-row").evaluateAll((rows) =>
            rows.every((row) => {
              const r = row.getBoundingClientRect();
              return [...row.querySelectorAll("button")].every((button) => {
                const b = button.getBoundingClientRect();
                return b.right <= r.right + 1;
              });
            }),
          ),
        )
        .toBe(true);
      await record(
        "OBJ-03",
        [
          `${kind} 텍스트 가로/세로 가운데정렬·단색fill·3px테두리`,
          `실제 크기 변경`,
        ],
        [await capture(`shape-${kind}`)],
      );
    }
    stage = "emoji";
    const emoji = e.fixture.cases.find(
      (c: { todo: string }) => c.todo === "OBJ-09",
    );
    await select(emoji.id);
    await page.getByLabel("이모지", { exact: true }).fill("👩🏽‍💻✨");
    await commit("너비", "168");
    await commit("높이", "96");
    const emojiBody = page.locator(
      `[data-object-id="${emoji.id}"] .emoji-object`,
    );
    await expect(emojiBody).toContainText("👩🏽‍💻✨");
    for (const zoom of [50, 200]) {
      await page
        .locator(".canvas-surface:visible")
        .evaluate((surface, zoom) => {
          const r = surface.getBoundingClientRect();
          surface.dispatchEvent(
            new WheelEvent("wheel", {
              bubbles: true,
              cancelable: true,
              ctrlKey: true,
              clientX: r.x + r.width / 2,
              clientY: r.y + r.height / 2,
              deltaY: -Math.log(zoom / 100) / 0.008,
            }),
          );
        }, zoom);
      await expect(page.locator(".zoom-value:visible")).toHaveText(`${zoom}%`);
      await record(
        "OBJ-09",
        [
          "복합ZWJ/피부색+여러이모지 실제 교체",
          `${zoom}% 선택·베이스라인·클립 화면검토`,
        ],
        [await capture(`emoji-${zoom}`)],
      );
      await page.locator(".zoom-value:visible").click();
    }
    stage = "mermaid error recovery";
    const broken = e.fixture.cases.find(
      (c: { todo: string; variant: string }) =>
        c.todo === "OBJ-V03" && c.variant.includes("오류"),
    );
    await select(broken.id);
    const mermaid = page.locator(`[data-object-id="${broken.id}"]`);
    await expect(mermaid).toContainText("Mermaid 구문 오류");
    await page
      .locator('.inspector-editor .cm-content[contenteditable="true"]')
      .fill("flowchart LR\n A[원문 수정] --> B[렌더 복구]");
    await expect(mermaid.locator(".mermaid-view svg")).toBeVisible();
    await expect(mermaid.locator(".object-error")).toHaveCount(0);
    await mermaid.dblclick({ position: { x: 25, y: 35 } });
    await expect(mermaid.locator(".cm-content")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(mermaid.locator("svg")).toBeVisible();
    await record(
      "OBJ-06",
      ["기존 오류원문→실제 수정→렌더복구", "canvas 원문/렌더 전환·초점·Esc"],
      [await capture("mermaid-recovered")],
    );
    expect(e.errors).toEqual([]);
    await writeFile(
      join(run, "foundation-results.json"),
      JSON.stringify(
        {
          status: test.info().errors.length ? "failed" : "passed",
          stage,
          results,
          limits: [
            "한글 insertText는 실제OS IME의 증거가 아니며 별도 IBus 기록 참조",
          ],
        },
        null,
        2,
      ) + "\n",
    );
  } catch (error) {
    await writeFile(
      join(run, "foundation-results.json"),
      JSON.stringify(
        {
          status: "failed",
          stage,
          results,
          error: error instanceof Error ? error.message : String(error),
        },
        null,
        2,
      ) + "\n",
    );
    throw error;
  } finally {
    await e.context.close();
  }
});
