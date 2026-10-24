import { expect, test } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { objectUxEnvironment } from "./objectUxEnvironment";

test("문서 상세 실제 UX: Markdown 즉시입력·긴본문·링크·첨부실패복구", async ({
  browser,
  request,
}) => {
  test.setTimeout(120000);
  test.skip(!process.env.WA_OBJECT_UX_RUN, "격리 평가 전용");
  const e = await objectUxEnvironment(browser, request, "Markdown 상세"),
    { page, run, read, select, capture } = e;
  let stage = "long scroll";
  const screenshots: string[] = [];
  try {
    const value = e.fixture.cases.find(
      (c: { todo: string; variant: string }) =>
        c.todo === "OBJ-04" && c.variant === "긴 문서",
    );
    await select(value.id);
    const card = page.locator(`[data-object-id="${value.id}"]`),
      body = card.locator(".markdown-editor .cm-scroller");
    const camera = await page
      .locator(".canvas-surface:visible .canvas-world")
      .getAttribute("style");
    await body.hover();
    await page.mouse.wheel(0, 650);
    await expect
      .poll(() => body.evaluate((node) => node.scrollTop))
      .toBeGreaterThan(100);
    expect(
      await page
        .locator(".canvas-surface:visible .canvas-world")
        .getAttribute("style"),
    ).toBe(camera);
    screenshots.push(await capture("markdown-long-scroll"));
    await body.click({ position: { x: 50, y: 45 } });
    const editor = card.locator('.cm-content[contenteditable="true"]');
    await expect(editor).toBeFocused();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.insertText(
      "\n\n## 상세 검토 끝\n실제 보기와 편집 전환을 확인했습니다.",
    );
    await page.keyboard.press("Escape");
    await expect(body).toContainText("실제 보기와 편집 전환");
    await expect
      .poll(
        async () => (await read()).objects.find((o) => o.id === value.id)!.text,
      )
      .toContain("상세 검토 끝");
    screenshots.push(await capture("markdown-edit-preview"));
    stage = "link and attachment";
    const asset = e.fixture.assets.find(
      (a: { mimeType: string }) => a.mimeType === "image/png",
    );
    const source = `# 제목·본문·목록 검토\n\n한글 본문과 English sentence.\n\n- 첫 항목\n- 두 번째 항목\n\n[검토 자료](https://example.test/markdown-review)\n\n![첨부 원본](${asset.url})`;
    await page
      .locator('.inspector-editor [contenteditable="true"]')
      .fill(source);
    await expect(
      body.getByRole("heading", { name: "제목·본문·목록 검토" }),
    ).toBeVisible();
    await expect(body.locator('[role="listitem"]')).toHaveCount(2);
    const image = body.getByRole("img", { name: "첨부 원본" });
    await expect
      .poll(() =>
        image.evaluate((node) => (node as HTMLImageElement).naturalWidth),
      )
      .toBeGreaterThan(0);
    await e.context.route("https://example.test/markdown-review", (route) =>
      route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: "<h1>격리 평가 링크 목적지</h1>",
      }),
    );
    const destination = page.waitForEvent("popup");
    await body
      .getByRole("link", { name: "검토 자료" })
      .click({ modifiers: ["ControlOrMeta"] });
    const linked = await destination;
    await expect(
      linked.getByRole("heading", { name: "격리 평가 링크 목적지" }),
    ).toBeVisible();
    await linked.close();
    await expect(page.locator(".save-status:visible")).toContainText(
      /서버에 저장됨|팀 서버에 동기화됨/,
    );
    await select(value.id);
    screenshots.push(await capture("markdown-link-return"));
    const invalid = source.replace(
      asset.url,
      "/api/assets/00000000-0000-4000-8000-000000000404",
    );
    await page
      .locator('.inspector-editor [contenteditable="true"]')
      .fill(invalid);
    await expect(body.getByRole("status")).toContainText("첨부 원본");
    screenshots.push(await capture("markdown-attachment-failed"));
    expect(
      (await read()).objects.find((o) => o.id === value.id)!.text,
    ).toContain("000000000404");
    await page
      .locator('.inspector-editor [contenteditable="true"]')
      .fill(source);
    await expect
      .poll(() =>
        body
          .getByRole("img", { name: "첨부 원본" })
          .evaluate((node) => (node as HTMLImageElement).naturalWidth),
      )
      .toBeGreaterThan(0);
    screenshots.push(await capture("markdown-attachment-recovered"));
    expect(e.errors).toEqual([]);
    await writeFile(
      join(run, "markdown-detail-results.json"),
      JSON.stringify(
        {
          status: "passed",
          checks: [
            "긴본문 실제wheel·카메라불변",
            "한번클릭/초점/한글입력/Esc·정규저장",
            "제목/목록/링크 fixture목적지 새창·원본문서유지",
            "실제서버첨부decode·404원문보존·참조수정복구",
          ],
          linkTransport: "격리 route fixture",
          screenshots,
        },
        null,
        2,
      ) + "\n",
    );
  } catch (error) {
    await capture("markdown-detail-failed");
    await writeFile(
      join(run, "markdown-detail-results.json"),
      JSON.stringify(
        { status: "failed", stage, error: String(error), screenshots },
        null,
        2,
      ) + "\n",
    );
    throw error;
  } finally {
    await e.context.close();
  }
});

test("문서 상세 실제 UX: Schema 예제연결·localref·오류위치·수정진입", async ({
  browser,
  request,
}) => {
  test.setTimeout(90000);
  test.skip(!process.env.WA_OBJECT_UX_RUN, "격리 평가 전용");
  const e = await objectUxEnvironment(browser, request, "Schema 연결 상세"),
    { page, run, read, select, capture } = e;
  let stage = "schema refs";
  const screenshots: string[] = [];
  try {
    const schema = e.fixture.cases.find(
        (c: { todo: string }) => c.todo === "OBJ-22",
      ),
      json = e.fixture.cases.find((c: { todo: string }) => c.todo === "OBJ-21");
    await select(schema.id);
    const source = {
      $schema: "http://json-schema.org/draft-07/schema#",
      type: "object",
      properties: { profile: { $ref: "#/$defs/profile" } },
      required: ["profile"],
      $defs: {
        profile: {
          type: "object",
          properties: { count: { type: "integer", minimum: 1 } },
          required: ["count"],
        },
      },
    };
    await page
      .locator('.inspector-editor [contenteditable="true"]')
      .fill(JSON.stringify(source, null, 2));
    await select(json.id);
    const card = page.locator(`[data-object-id="${json.id}"]`);
    await page
      .locator('.inspector-editor [contenteditable="true"]')
      .fill('{"profile":{"count":"잘못된 예제"}}');
    await card
      .getByRole("button", { name: "Schema 검증", exact: true })
      .click();
    await card
      .getByLabel("검증 스키마", { exact: true })
      .selectOption(schema.id);
    await card
      .getByRole("button", { name: "JSON Schema로 검증", exact: true })
      .click();
    await expect(card.getByRole("status")).toContainText("스키마 오류");
    await expect(card.getByRole("status")).toContainText("/profile/count");
    screenshots.push(await capture("schema-reference-error"));
    await card
      .getByRole("button", { name: "공동 편집 원문", exact: true })
      .click();
    const editor = card.locator('.cm-content[contenteditable="true"]');
    await editor.fill('{"profile":{"count":3}}');
    await card
      .getByRole("button", { name: "Schema 검증", exact: true })
      .click();
    await expect(card.getByRole("status")).toContainText("원문이 변경됨");
    await card
      .getByRole("button", { name: "JSON Schema로 검증", exact: true })
      .click();
    await expect(card.getByRole("status")).toContainText("스키마에 맞습니다");
    screenshots.push(await capture("schema-reference-fixed"));
    stage = "missing ref recovery";
    await select(schema.id);
    await page
      .locator('.inspector-editor [contenteditable="true"]')
      .fill(
        JSON.stringify(
          { ...source, properties: { profile: { $ref: "#/$defs/missing" } } },
          null,
          2,
        ),
      );
    await select(json.id);
    await card
      .getByRole("button", { name: "Schema 검증", exact: true })
      .click();
    await card
      .getByLabel("검증 스키마", { exact: true })
      .selectOption(schema.id);
    await card
      .getByRole("button", { name: "JSON Schema로 검증", exact: true })
      .click();
    await expect(card.getByRole("alert")).toContainText(
      /missing|resolve|참조|ref/i,
    );
    screenshots.push(await capture("schema-reference-missing"));
    await select(schema.id);
    await page
      .locator('.inspector-editor [contenteditable="true"]')
      .fill(JSON.stringify(source, null, 2));
    await select(json.id);
    await card
      .getByRole("button", { name: "Schema 검증", exact: true })
      .click();
    await card
      .getByLabel("검증 스키마", { exact: true })
      .selectOption(schema.id);
    await card
      .getByRole("button", { name: "JSON Schema로 검증", exact: true })
      .click();
    await expect(card.getByRole("status")).toContainText("스키마에 맞습니다");
    expect((await read()).objects.find((o) => o.id === json.id)!.text).toBe(
      '{"profile":{"count":3}}',
    );
    screenshots.push(await capture("schema-reference-recovered"));
    await writeFile(
      join(run, "schema-detail-results.json"),
      JSON.stringify(
        {
          status: "passed",
          checks: [
            "Schema 오브젝트 선택으로 예제 JSON 연결",
            "중첩local $ref 검증·/profile/count 오류위치",
            "공동원문 탭 실제수정·stale→재검증",
            "누락ref 안내·원문수정·복구",
          ],
          screenshots,
        },
        null,
        2,
      ) + "\n",
    );
  } catch (error) {
    await capture("schema-detail-failed");
    await writeFile(
      join(run, "schema-detail-results.json"),
      JSON.stringify(
        { status: "failed", stage, error: String(error), screenshots },
        null,
        2,
      ) + "\n",
    );
    throw error;
  } finally {
    await e.context.close();
  }
});

test("문서 상세 실제 UX: frame 배경·경계·세로정렬 조합", async ({
  browser,
  request,
}) => {
  test.setTimeout(90000);
  test.skip(!process.env.WA_OBJECT_UX_RUN, "격리 평가 전용");
  const e = await objectUxEnvironment(browser, request, "frame 세로정렬 상세"),
    { page, run, read, select, command, section, commit, capture } = e;
  let stage = "frame style";
  try {
    const all = (await read()).objects,
      base = all.find(
        (o) =>
          o.id ===
          e.fixture.cases.find((c: { todo: string }) => c.todo === "OBJ-18").id,
      )!,
      text = all.find((o) => o.kind === "text")!;
    const frame = {
      ...structuredClone(base),
      id: "ux-vertical-frame",
      title: "배경과 경계 세로 프레임",
      x: 900,
      y: 600,
      width: 420,
      height: 420,
      z: 701,
      parentId: undefined,
      data: {
        design: {
          layout: {
            direction: "vertical",
            widthMode: "fixed",
            heightMode: "fixed",
          },
        },
      },
    };
    const children = [0, 1].map((i) => ({
      ...structuredClone(text),
      id: `ux-vertical-child-${i}`,
      title: `세로자식${i}`,
      text: `배경 위 한글 ${i}`,
      x: 920,
      y: 620 + i * 70,
      width: 100 + i * 20,
      height: 60,
      z: 702 + i,
      parentId: frame.id,
      data: {},
    }));
    await command(
      [frame, ...children].map((object) => ({ type: "create", object })),
    );
    await select(frame.id);
    await section("채우기 · 그라디언트");
    await page.getByRole("button", { name: "단색", exact: true }).click();
    await commit("채우기 색", "#e3ecff");
    await section("선 · 효과 · 혼합");
    await commit("선 두께", "2");
    await commit("선 색", "#2559d6");
    await section("레이아웃 · 크기·정렬");
    await commit("안쪽 여백", "20");
    await commit("Flex 간격", "12");
    await page
      .getByLabel("Flex 주축 정렬", { exact: true })
      .selectOption("center");
    await page
      .getByLabel("Flex 교차축 정렬", { exact: true })
      .selectOption("center");
    const node = page.locator(`[data-design-source="${frame.id}"]`).first(),
      first = page.locator(`[data-design-source="${children[0].id}"]`).first(),
      second = page.locator(`[data-design-source="${children[1].id}"]`).first();
    await expect(node).toHaveCSS("background-image", /227, 236, 255/);
    await expect(node).toHaveCSS("box-shadow", /2px/);
    const boxes = {
      parent: (await node.boundingBox())!,
      first: (await first.boundingBox())!,
      second: (await second.boundingBox())!,
    };
    expect(
      Math.abs(
        boxes.first.x +
          boxes.first.width / 2 -
          (boxes.parent.x + boxes.parent.width / 2),
      ),
    ).toBeLessThan(2);
    expect(
      Math.round(boxes.second.y - boxes.first.y - boxes.first.height),
    ).toBe(12);
    expect(
      Math.abs(
        (boxes.first.y + boxes.second.y + boxes.second.height) / 2 -
          (boxes.parent.y + boxes.parent.height / 2),
      ),
    ).toBeLessThan(2);
    await first.dblclick({ position: { x: 20, y: 25 } });
    await expect(page.getByLabel("오브젝트 이름", { exact: true })).toHaveValue(
      children[0].title,
    );
    expect(
      (await read()).objects.find((o) => o.id === children[0].id)!.parentId,
    ).toBe(frame.id);
    await writeFile(
      join(run, "frame-detail-results.json"),
      JSON.stringify(
        {
          status: "passed",
          checks: [
            "단색배경·2px경계 실제편집",
            "세로Flex·padding20/gap12·양축center 실제기하",
            "배경위자식본문읽기·doubleclick개별선택·parent보존",
          ],
          boxes,
          screenshots: [await capture("frame-vertical-style")],
        },
        null,
        2,
      ) + "\n",
    );
  } catch (error) {
    await capture("frame-detail-failed");
    await writeFile(
      join(run, "frame-detail-results.json"),
      JSON.stringify(
        { status: "failed", stage, error: String(error) },
        null,
        2,
      ) + "\n",
    );
    throw error;
  } finally {
    await e.context.close();
  }
});

test("문서 상세 실제 UX: 긴 Mermaid 확대읽기·보기/원문·스크롤", async ({
  browser,
  request,
}) => {
  test.setTimeout(90000);
  test.skip(!process.env.WA_OBJECT_UX_RUN, "격리 평가 전용");
  const e = await objectUxEnvironment(
      browser,
      request,
      "Mermaid 확대읽기 상세",
    ),
    { page, run, read, select, commit, capture } = e;
  let stage = "long diagram";
  const screenshots: string[] = [];
  try {
    const value = e.fixture.cases.find(
      (c: { todo: string }) => c.todo === "OBJ-06",
    );
    await select(value.id);
    const text =
      "flowchart LR\n" +
      Array.from(
        { length: 18 },
        (_, i) => ` n${i}[검토 단계 ${i + 1}]${i ? "" : ""}`,
      ).join("\n") +
      "\n" +
      Array.from({ length: 17 }, (_, i) => ` n${i} --> n${i + 1}`).join("\n");
    await page.locator('.inspector-editor [contenteditable="true"]').fill(text);
    const card = page.locator(`[data-object-id="${value.id}"]`),
      view = card.locator(".mermaid-view");
    await expect(view.locator("svg")).toBeVisible();
    screenshots.push(await capture("mermaid-long-default"));
    const defaultLabel = await view.locator(".nodeLabel").first().boundingBox();
    await card
      .getByRole("button", { name: "원래 크기로 읽기", exact: true })
      .click();
    const nativeLabel = await view.locator(".nodeLabel").first().boundingBox();
    expect(nativeLabel!.height).toBeGreaterThanOrEqual(12);
    expect((await read()).objects.find((o) => o.id === value.id)!.width).toBe(
      360,
    );
    const camera = await page
      .locator(".canvas-surface:visible .canvas-world")
      .getAttribute("style");
    await view.hover();
    await page.mouse.wheel(650, 0);
    await expect
      .poll(() => view.evaluate((node) => node.scrollLeft))
      .toBeGreaterThan(100);
    expect(
      await page
        .locator(".canvas-surface:visible .canvas-world")
        .getAttribute("style"),
    ).toBe(camera);
    const readObject = (await read()).objects.find(
      (object) => object.id === value.id,
    )!;
    const label = view.locator(".nodeLabel").nth(4);
    await label.scrollIntoViewIfNeeded();
    const labelBox = (await label.boundingBox())!;
    await page.mouse.move(labelBox.x + 4, labelBox.y + labelBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(labelBox.x + 25, labelBox.y + labelBox.height / 2, {
      steps: 5,
    });
    await page.mouse.up();
    expect(
      (await read()).objects.find((object) => object.id === value.id)!.x,
    ).toBe(readObject.x);
    expect(
      (await read()).objects.find((object) => object.id === value.id)!.y,
    ).toBe(readObject.y);
    await view.focus();
    const scrollBeforeKey = await view.evaluate((node) => node.scrollLeft);
    await expect(view).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect
      .poll(() => view.evaluate((node) => node.scrollLeft))
      .toBeGreaterThan(scrollBeforeKey);
    expect(
      await page
        .locator(".canvas-surface:visible .canvas-world")
        .getAttribute("style"),
    ).toBe(camera);
    screenshots.push(await capture("mermaid-long-native-scroll"));
    await page.keyboard.press("Escape");
    await expect(
      card.getByRole("button", { name: "원래 크기로 읽기", exact: true }),
    ).toHaveAttribute("aria-pressed", "false");
    await commit("너비", "1800");
    await commit("높이", "320");
    await page.locator(".zoom-value:visible").click();
    await page
      .getByRole("region", { name: "편집 캔버스", exact: true })
      .dispatchEvent("wheel", {
        deltaY: -Math.log(2) / 0.008,
        ctrlKey: true,
        clientX: 700,
        clientY: 450,
        bubbles: true,
        cancelable: true,
      });
    await expect(page.locator(".zoom-value:visible")).toHaveText("200%");
    const enlargedLabel = await view
      .locator(".nodeLabel")
      .first()
      .boundingBox();
    expect(enlargedLabel!.height).toBeGreaterThan(defaultLabel!.height * 2);
    expect(enlargedLabel!.height).toBeGreaterThanOrEqual(12);
    screenshots.push(await capture("mermaid-long-expanded"));
    await select(value.id);
    await card.dblclick({ position: { x: 50, y: 70 } });
    await expect(
      card.locator('.cm-content[contenteditable="true"]'),
    ).toBeFocused();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.insertText("\n n17 --> 완료[확대 검토 완료]");
    await page.keyboard.press("Escape");
    await expect(view).toContainText("확대 검토 완료");
    expect(
      (await read()).objects.find((o) => o.id === value.id)!.text,
    ).toContain("확대 검토 완료");
    screenshots.push(await capture("mermaid-long-edited"));
    await writeFile(
      join(run, "mermaid-detail-results.json"),
      JSON.stringify(
        {
          status: "passed",
          checks: [
            "18단계긴flowchart실제렌더",
            "원래크기읽기·label12px이상·내부가로wheel/화살표·Esc복귀·카메라/정규크기불변",
            "기본축소→폭1800/200% 확대·label12px이상",
            "큰오브젝트원문진입·실제한글입력·Esc렌더복귀·서버저장",
          ],
          defaultLabel,
          nativeLabel,
          enlargedLabel,
          screenshots,
        },
        null,
        2,
      ) + "\n",
    );
  } catch (error) {
    await capture("mermaid-detail-failed");
    await writeFile(
      join(run, "mermaid-detail-results.json"),
      JSON.stringify(
        { status: "failed", stage, error: String(error), screenshots },
        null,
        2,
      ) + "\n",
    );
    throw error;
  } finally {
    await e.context.close();
  }
});
