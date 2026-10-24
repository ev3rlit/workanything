import { expect, test } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { objectUxEnvironment } from "./objectUxEnvironment";

test("공통 접근성 실제 UX: 고대비·키보드·초점·버튼이름·창/배율", async ({
  browser,
  request,
}) => {
  test.setTimeout(180000);
  test.skip(!process.env.WA_OBJECT_UX_RUN, "격리 평가 전용");
  const e = await objectUxEnvironment(browser, request, "공통 접근성 표본"),
    { page, run, capture, select } = e;
  const samples: unknown[] = [];
  let stage = "keyboard";
  try {
    const sticky = e.fixture.cases.find(
      (value: { todo: string }) => value.todo === "OBJ-01",
    );
    await select(sticky.id);
    await page
      .getByRole("region", { name: "편집 캔버스", exact: true })
      .focus();
    const sequence = [];
    for (let index = 0; index < 14; index++) {
      await page.keyboard.press("Tab");
      const focus = page.locator(":focus");
      const snapshot = await focus.ariaSnapshot();
      const details = await focus.evaluate((node) => {
        const box = node.getBoundingClientRect(),
          css = getComputedStyle(node);
        return {
          tag: node.tagName,
          focusVisible: node.matches(":focus-visible"),
          outline: css.outlineStyle,
          outlineWidth: css.outlineWidth,
          x: box.x,
          y: box.y,
          width: box.width,
          height: box.height,
        };
      });
      expect(details.width).toBeGreaterThan(0);
      expect(details.height).toBeGreaterThan(0);
      expect(snapshot.trim()).not.toBe("");
      if (details.tag === "BUTTON") {
        expect(details.focusVisible).toBe(true);
        expect(details.outline).not.toBe("none");
        expect(parseFloat(details.outlineWidth)).toBeGreaterThanOrEqual(2);
      }
      sequence.push({ index: index + 1, snapshot, ...details });
    }
    const layers = page.getByRole("listbox", { name: "캔버스 오브젝트" });
    await layers.getByRole("option").first().focus();
    await page.keyboard.press("End");
    await page.keyboard.press("Space");
    await expect(page.locator('[role="option"]:focus')).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await page.keyboard.press("Home");
    await page.keyboard.press("Space");
    await expect(page.locator('[role="option"]:focus')).toHaveAttribute(
      "aria-selected",
      "true",
    );
    samples.push({
      kind: "keyboard",
      sequence,
      checks: [
        "Tab14개 실제순서·접근가능이름",
        "보이는 버튼초점2px",
        "레이어Home/End/Space 선택",
      ],
      screenshot: await capture("a11y-keyboard"),
    });
    stage = "media";
    for (const mode of ["normal", "contrast-more", "forced-colors"] as const) {
      await page.emulateMedia({
        contrast: mode === "normal" ? "no-preference" : "more",
        forcedColors: mode === "forced-colors" ? "active" : "none",
      });
      const control = page.getByRole("button", {
        name: "편집 설정과 단축키",
        exact: true,
      });
      await control.focus();
      const focus = await control.evaluate((node) => {
        const css = getComputedStyle(node);
        return {
          outline: css.outlineStyle,
          width: css.outlineWidth,
          color: css.outlineColor,
          forced: matchMedia("(forced-colors: active)").matches,
          contrast: matchMedia("(prefers-contrast: more)").matches,
        };
      });
      expect(focus.outline).not.toBe("none");
      expect(parseFloat(focus.width)).toBeGreaterThanOrEqual(2);
      expect(focus.forced).toBe(mode === "forced-colors");
      expect(focus.contrast).toBe(mode !== "normal");
      const names = await page.locator(".zoom-controls:visible button").all();
      const snapshots = [];
      for (const button of names) {
        const value = await button.ariaSnapshot();
        expect(value).toMatch(/button "/);
        snapshots.push(value);
      }
      samples.push({
        kind: "media",
        mode,
        focus,
        names: snapshots,
        screenshot: await capture(`a11y-${mode}`),
      });
    }
    await page.emulateMedia({
      contrast: "no-preference",
      forcedColors: "none",
    });
    stage = "viewport zoom";
    for (const width of [1440, 1024, 390]) {
      await page.setViewportSize({
        width,
        height: width === 390 ? 844 : width === 1024 ? 768 : 900,
      });
      for (const zoom of [50, 100, 200]) {
        await page.locator(".zoom-value:visible").click();
        const canvas = page.getByRole("region", {
          name: "편집 캔버스",
          exact: true,
        });
        if (zoom !== 100)
          await canvas.dispatchEvent("wheel", {
            deltaY: -Math.log(zoom / 100) / 0.008,
            ctrlKey: true,
            clientX: width / 2,
            clientY: 400,
            bubbles: true,
            cancelable: true,
          });
        await expect(page.locator(".zoom-value:visible")).toHaveText(
          `${zoom}%`,
        );
        const controls = await page
          .locator(".zoom-controls:visible")
          .evaluate((node) => {
            const box = node.getBoundingClientRect();
            return {
              x: box.x,
              right: box.right,
              y: box.y,
              bottom: box.bottom,
              scroll: document.documentElement.scrollWidth,
              viewport: innerWidth,
              dpr: devicePixelRatio,
            };
          });
        expect(controls.x).toBeGreaterThanOrEqual(0);
        expect(controls.right).toBeLessThanOrEqual(width + 1);
        expect(controls.scroll).toBeLessThanOrEqual(width + 1);
        await page.locator(".zoom-value:visible").focus();
        await page.keyboard.press("Tab");
        await expect(
          page.getByRole("button", { name: "확대", exact: true }),
        ).toBeFocused();
        expect(
          await page
            .getByRole("button", { name: "확대", exact: true })
            .evaluate((node) => node.matches(":focus-visible")),
        ).toBe(true);
        samples.push({
          kind: "viewport",
          width,
          zoom,
          controls,
          screenshot: await capture(`a11y-${width}-${zoom}`),
        });
      }
    }
    expect(e.errors).toEqual([]);
    await writeFile(
      join(run, "accessibility-results.json"),
      JSON.stringify(
        {
          status: "passed",
          stage,
          samples,
          screenReader: "not-executed",
          checksScope:
            "현재 Chromium 실제 키보드·CSS 미디어·캔버스배율 표본; OS 고대비 설정·스크린리더 청취는 별도",
        },
        null,
        2,
      ) + "\n",
    );
  } catch (error) {
    await capture("a11y-failed");
    await writeFile(
      join(run, "accessibility-results.json"),
      JSON.stringify(
        { status: "failed", stage, samples, error: String(error) },
        null,
        2,
      ) + "\n",
    );
    throw error;
  } finally {
    await e.context.close();
  }
});

test("템플릿 읽기 실제 UX: 기능/API/버그 시작·계층·연결", async ({
  browser,
  request,
}) => {
  test.setTimeout(180000);
  test.skip(!process.env.WA_OBJECT_UX_RUN, "격리 평가 전용");
  const e = await objectUxEnvironment(browser, request, "템플릿 읽기와 시작"),
    { page, run, read, select, capture } = e;
  const results: unknown[] = [];
  let stage = "templates";
  try {
    for (const value of e.fixture.cases.filter(
      (c: { todo: string }) => c.todo === "OBJ-V05",
    )) {
      const all = (await read()).objects,
        parent = all.find((o) => o.id === value.id)!,
        children = all
          .filter((o) => o.parentId === parent.id)
          .sort((a, b) => a.y - b.y || a.x - b.x);
      expect(children).toHaveLength(3);
      expect(children[0].x).toBeLessThan(children[1].x);
      expect(children[2].y).toBeGreaterThan(children[0].y + children[0].height);
      expect(children[0].x + children[0].width).toBeLessThan(children[1].x);
      await select(parent.id);
      const shots = [await capture(`template-${value.variant}-hierarchy`)];
      for (const child of children) {
        await select(child.id);
        await expect(
          page.getByLabel("오브젝트 이름", { exact: true }),
        ).toHaveValue(child.title);
        shots.push(await capture(`template-${value.variant}-${child.kind}`));
      }
      const decision = children[2];
      expect(decision.kind).toBe("decision");
      expect(
        Object.keys(
          (decision.data.review as { relatedIds: Record<string, boolean> })
            .relatedIds,
        ).sort(),
      ).toEqual(
        children
          .slice(0, 2)
          .map((o) => o.id)
          .sort(),
      );
      const card = page.locator(`[data-object-id="${decision.id}"]`);
      for (const child of children.slice(0, 2))
        await expect(
          card.locator("li").filter({ hasText: child.title }),
        ).toBeVisible();
      expect(await card.textContent()).not.toContain("삭제된 참조");
      await card.getByText("결정의 이유 · 공동 편집", { exact: true }).click();
      const body = card.locator('.cm-content[contenteditable="true"]').first();
      await body.click();
      await page.keyboard.press("ControlOrMeta+End");
      await page.keyboard.insertText(
        `\n${parent.title} 시작 확인: 작업→검증→결정 순으로 읽었습니다.`,
      );
      await body.press("Tab");
      await card
        .getByLabel("검토 상태", { exact: true })
        .selectOption("accepted");
      await expect
        .poll(async () => {
          const object = (await read()).objects.find(
            (o) => o.id === decision.id,
          )!;
          return {
            text: object.text,
            status: (object.data.review as { status: string }).status,
          };
        })
        .toEqual({
          text: expect.stringContaining(`${parent.title} 시작 확인`),
          status: "accepted",
        });
      shots.push(await capture(`template-${value.variant}-started`));
      results.push({
        todo: "OBJ-V05",
        variant: value.variant,
        readingOrder: [parent.title, ...children.map((o) => o.title)],
        checks: [
          "3child 계층·비중첩·좌상작업/우상검증/하단결정",
          "각child 실제선택·본문/상태확인",
          "연결ID·표시title 일치",
          "결정이유 실제한글입력·채택 저장",
        ],
        screenshots: shots,
      });
    }
    expect(results).toHaveLength(3);
    expect(e.errors).toEqual([]);
    await writeFile(
      join(run, "template-results.json"),
      JSON.stringify({ status: "passed", stage, results }, null, 2) + "\n",
    );
  } catch (error) {
    await capture("template-failed");
    await writeFile(
      join(run, "template-results.json"),
      JSON.stringify(
        { status: "failed", stage, results, error: String(error) },
        null,
        2,
      ) + "\n",
    );
    throw error;
  } finally {
    await e.context.close();
  }
});

test("숨긴 개인 확장 실제 UX: iframe맥락·백그라운드쓰기차단·복귀", async ({
  browser,
  request,
}) => {
  test.setTimeout(120000);
  test.skip(!process.env.WA_OBJECT_UX_RUN, "격리 평가 전용");
  const e = await objectUxEnvironment(browser, request, "개인확장 활성경계"),
    { page, run, capture } = e;
  let stage = "personal install";
  const screenshots: string[] = [];
  try {
    await page
      .getByRole("button", { name: "개인 작업으로", exact: true })
      .click();
    await expect(
      page.locator(".personal-workspace-surface:visible"),
    ).toBeVisible();
    const manifest = JSON.parse(
      await readFile("crates/wa-server/tests/fixtures/counter-v1.json", "utf8"),
    );
    manifest.id = `org.workanything.ux-background-${randomUUID().slice(0, 8)}`;
    manifest.title = "개인 활성경계 카운터";
    manifest.assets[0].text +=
      '<input id="local-draft" aria-label="확장 임시 입력">';
    await page.getByRole("button", { name: "개인 확장", exact: true }).click();
    const manager = page.getByRole("dialog");
    await manager
      .getByLabel("확장 manifest JSON", { exact: true })
      .fill(JSON.stringify(manifest));
    await manager
      .getByRole("button", { name: "확장 등록", exact: true })
      .click();
    await expect(manager).toContainText(manifest.id);
    await manager.getByRole("button", { name: "닫기", exact: true }).click();
    await page
      .getByRole("button", { name: "오브젝트 더 보기", exact: true })
      .click();
    await page
      .getByRole("button", { name: manifest.title, exact: true })
      .click();
    const card = page.locator(
        ".personal-workspace-surface:visible .canvas-object.selected",
      ),
      outer = card.frameLocator("iframe"),
      inner = outer.frameLocator("#renderer");
    await expect(inner.locator("#count")).toHaveText("0");
    await inner
      .getByRole("button", { name: "카운터 1 증가", exact: true })
      .click();
    await expect(inner.locator("#count")).toHaveText("1");
    await inner.getByLabel("확장 임시 입력").fill("복귀해도 남길 임시문맥");
    screenshots.push(await capture("personal-plugin-active"));
    const frame = await (await card
        .locator("iframe")
        .elementHandle())!.contentFrame(),
      renderer =
        frame!.childFrames().find((f) => f.name() === "renderer") ??
        frame!.childFrames()[0];
    expect(renderer).toBeTruthy();
    stage = "hidden";
    await page
      .getByRole("button", { name: "팀 문서 열기", exact: true })
      .click();
    await expect(
      page.locator(".personal-workspace-surface:visible"),
    ).toHaveCount(0);
    const blocked = await renderer.evaluate(async () => {
      const sdk = (
        window as unknown as {
          workAnything: {
            read: () => Promise<{ revision: string; readOnly: boolean }>;
            patch: (changes: unknown, revision: string) => Promise<unknown>;
          };
        }
      ).workAnything;
      const state = await sdk.read();
      try {
        await sdk.patch({ count: 999 }, state.revision);
        return { readOnly: state.readOnly, code: "unexpected-success" };
      } catch (error) {
        return {
          readOnly: state.readOnly,
          code: (error as { code?: string }).code,
        };
      }
    });
    expect(blocked.readOnly).toBe(true);
    expect(blocked.code).toBe("NOT_AUTHORIZED");
    expect(await renderer.locator("#local-draft").inputValue()).toBe(
      "복귀해도 남길 임시문맥",
    );
    screenshots.push(await capture("personal-plugin-hidden-team"));
    stage = "resume";
    await page
      .getByRole("button", { name: "개인 작업으로", exact: true })
      .click();
    await expect(inner.getByLabel("확장 임시 입력")).toHaveValue(
      "복귀해도 남길 임시문맥",
    );
    await expect(
      inner.getByRole("button", { name: "카운터 1 증가", exact: true }),
    ).toBeEnabled();
    await inner
      .getByRole("button", { name: "카운터 1 증가", exact: true })
      .click();
    await expect(inner.locator("#count")).toHaveText("2");
    screenshots.push(await capture("personal-plugin-resumed"));
    await expect(page.locator(".save-status:visible")).toContainText("개인");
    await page.reload();
    await expect(
      page
        .locator(".personal-workspace-surface:visible")
        .frameLocator("iframe")
        .frameLocator("#renderer")
        .locator("#count"),
    ).toHaveText("2");
    await writeFile(
      join(run, "personal-hidden-plugin.json"),
      JSON.stringify(
        {
          status: "passed",
          stage,
          checks: [
            "명시설치·SDK입력",
            "숨긴iframe보존·로컬입력문맥유지",
            "hidden SDK readOnly·patch NOT_AUTHORIZED",
            "복귀재활성·쓰기·reload저장",
          ],
          blocked,
          screenshots,
        },
        null,
        2,
      ) + "\n",
    );
  } catch (error) {
    await capture("personal-hidden-plugin-failed");
    await writeFile(
      join(run, "personal-hidden-plugin.json"),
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
