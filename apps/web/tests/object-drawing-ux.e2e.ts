import { expect, test } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { objectUxEnvironment } from "./objectUxEnvironment";
import type { CanvasObject } from "../src/document";

type DrawingData = {
  design: {
    path: {
      closed: boolean;
      points: Record<
        string,
        { id: string; order: number; x: number; inX: number }
      >;
    };
    stroke: { width: number };
  };
  freehand: { sampleCount: number };
};
const drawing = (object: CanvasObject) => object.data as unknown as DrawingData;

test("그리기 상세 실제 UX: 50/200배율 in핸들·pen굵기·취소·삭제undo·새다각형", async ({
  browser,
  request,
}) => {
  test.setTimeout(180000);
  test.skip(!process.env.WA_OBJECT_UX_RUN, "격리 평가 전용");
  const e = await objectUxEnvironment(browser, request, "그리기 상세 평가"),
    { page, run, read, select, section, commit, capture } = e;
  const results: { todo: string; checks: string[]; screenshots: string[] }[] =
    [];
  let stage = "in handle zoom";
  const zoomTo = async (zoom: number) => {
    await page.locator(".canvas-surface:visible").evaluate((surface, value) => {
      const r = surface.getBoundingClientRect();
      surface.dispatchEvent(
        new WheelEvent("wheel", {
          bubbles: true,
          cancelable: true,
          ctrlKey: true,
          clientX: r.x + r.width / 2,
          clientY: r.y + r.height / 2,
          deltaY: -Math.log(value / 100) / 0.008,
        }),
      );
    }, zoom);
    await expect(page.locator(".zoom-value:visible")).toHaveText(`${zoom}%`);
  };
  try {
    const path = e.fixture.cases.find(
      (c: { todo: string }) => c.todo === "OBJ-19",
    );
    for (const zoom of [50, 200]) {
      stage = `in handle ${zoom}`;
      await select(path.id);
      await zoomTo(zoom);
      const element = page.locator(`[data-object-id="${path.id}"]`);
      await element.dblclick({ position: { x: 15, y: 20 } });
      const handle = element.getByRole("button", {
        name: "경로 점 2 in 제어점",
        exact: true,
      });
      await expect(handle).toBeVisible();
      const pointBefore = drawing(
          (await read()).objects.find((o) => o.id === path.id)!,
        ).design.path.points.end,
        box = await handle.boundingBox();
      await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
      await page.mouse.down();
      await page.mouse.move(
        box!.x + box!.width / 2 + 10,
        box!.y + box!.height / 2 - 5,
        { steps: 6 },
      );
      await page.mouse.up();
      await expect
        .poll(
          async () =>
            drawing((await read()).objects.find((o) => o.id === path.id)!)
              .design.path.points.end.inX,
        )
        .toBe(pointBefore.inX + 10 / (zoom / 100));
      await handle.press("ArrowLeft");
      await handle.press("Shift+ArrowUp");
      await expect
        .poll(
          async () =>
            drawing((await read()).objects.find((o) => o.id === path.id)!)
              .design.path.points.end.inX,
        )
        .toBe(pointBefore.inX + 10 / (zoom / 100) - 1);
      results.push({
        todo: "OBJ-19",
        checks: [
          `${zoom}% 실제 in제어점 pointer drag→정규좌표변경`,
          `Arrow1px·Shift10px(zoom과 독립)`,
        ],
        screenshots: [await capture(`path-in-${zoom}`)],
      });
      await page.keyboard.press("Escape");
      stage = `pen ${zoom}`;
      const before = (await read()).objects
        .filter((o) => o.data.freehand)
        .map((o) => o.id);
      await page
        .getByRole("button", { name: "펜 자유그리기", exact: true })
        .click();
      await page.getByLabel("펜 두께", { exact: true }).fill("7");
      const surface = page.locator(".canvas-surface:visible"),
        bounds = await surface.boundingBox();
      await page.mouse.move(bounds!.x + 180, bounds!.y + 300);
      await page.mouse.down();
      for (let i = 1; i <= 12; i++)
        await page.mouse.move(
          bounds!.x + 180 + i * 12,
          bounds!.y + 300 + Math.sin(i) * 20,
        );
      await page.mouse.up();
      await expect
        .poll(
          async () =>
            (await read()).objects.filter(
              (o) => o.data.freehand && !before.includes(o.id),
            ).length,
        )
        .toBe(1);
      const stroke = (await read()).objects.find(
        (o) => o.data.freehand && !before.includes(o.id),
      )!;
      expect(drawing(stroke).design.stroke.width).toBe(7);
      expect(drawing(stroke).freehand.sampleCount).toBeGreaterThanOrEqual(13);
      const penShot = await capture(`pen-${zoom}-7px`);
      await page.keyboard.press("Escape");
      await page
        .locator(`[data-object-id="${stroke.id}"]`)
        .click({ position: { x: 12, y: 12 } });
      await expect(
        page.getByLabel("오브젝트 이름", { exact: true }),
      ).toHaveValue(stroke.title);
      await page.keyboard.press("Delete");
      await expect
        .poll(async () =>
          (await read()).objects.some((o) => o.id === stroke.id),
        )
        .toBe(false);
      await page
        .getByRole("button", { name: "실행 취소", exact: true })
        .click();
      await expect
        .poll(async () =>
          (await read()).objects.some((o) => o.id === stroke.id),
        )
        .toBe(true);
      const beforeCancel = (await read()).objects.filter(
        (o) => o.data.freehand,
      ).length;
      await page
        .getByRole("button", { name: "펜 자유그리기", exact: true })
        .click();
      await page.mouse.move(bounds!.x + 220, bounds!.y + 370);
      await page.mouse.down();
      await page.mouse.move(bounds!.x + 280, bounds!.y + 390, { steps: 6 });
      await page.keyboard.press("Escape");
      await page.mouse.up();
      expect((await read()).objects.filter((o) => o.data.freehand).length).toBe(
        beforeCancel,
      );
      results.push({
        todo: "OBJ-V01",
        checks: [
          `${zoom}% 실제 native-pointer13+점 획·7두께`,
          `획 실제선택/Delete→정규삭제·undo복원`,
          `그리는 도중Esc→원문추가없음`,
        ],
        screenshots: [penShot, await capture(`pen-${zoom}-undo-cancel`)],
      });
    }
    stage = "new polygon";
    await select(path.id);
    await section("다각형 · Bezier 경로");
    await page.getByLabel("다각형 꼭짓점", { exact: true }).fill("7");
    await page
      .getByRole("button", { name: "다각형 경로 만들기", exact: true })
      .click();
    await expect
      .poll(
        async () =>
          (await read()).objects.filter((o) => o.title === "다각형 경로")
            .length,
      )
      .toBe(1);
    const polygon = (await read()).objects.find(
      (o) => o.title === "다각형 경로",
    )!;
    expect(Object.keys(drawing(polygon).design.path.points)).toHaveLength(7);
    expect(drawing(polygon).design.path.closed).toBe(true);
    await select(polygon.id);
    await commit("너비", "300");
    await commit("높이", "260");
    const polygonElement = page.locator(`[data-object-id="${polygon.id}"]`);
    await polygonElement.dblclick({ position: { x: 50, y: 50 } });
    const firstPoint = polygonElement.getByRole("button", {
        name: "경로 점 1",
        exact: true,
      }),
      firstData = Object.values(drawing(polygon).design.path.points).sort(
        (a, b) => a.order - b.order,
      )[0];
    await firstPoint.press("ArrowRight");
    await expect
      .poll(
        async () =>
          drawing((await read()).objects.find((o) => o.id === polygon.id)!)
            .design.path.points[firstData.id].x,
      )
      .toBe(firstData.x + 1);
    await page.keyboard.press("Escape");
    results.push({
      todo: "OBJ-V02",
      checks: [
        "실제7꼭짓점 생성·닫힘",
        "300×260 resize",
        "double-click 점편집→키보드변경",
      ],
      screenshots: [await capture("polygon-new-seven")],
    });
    expect(e.errors).toEqual([]);
    await writeFile(
      join(run, "drawing-results.json"),
      JSON.stringify(
        {
          status: "passed",
          stage,
          results,
          limits: [
            "zoom설정은 canvas wheel event 경로; 획과handle은 실제 pointer·키보드입력",
            "물리펜 압력/터치장치는 별도후속",
          ],
        },
        null,
        2,
      ) + "\n",
    );
  } catch (error) {
    await writeFile(
      join(run, "drawing-results.json"),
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
