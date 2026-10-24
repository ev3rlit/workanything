import {
  expect,
  type APIRequestContext,
  type Browser,
  type Page,
} from "@playwright/test";
import { readFile, writeFile, appendFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { CanvasObject } from "../src/document";

export async function evaluateObjectDetails(
  run: string,
  browser: Browser,
  request: APIRequestContext,
) {
  const fixture = JSON.parse(await readFile(join(run, "fixture.json"), "utf8")),
    state = JSON.parse(await readFile(join(run, "owner-state.json"), "utf8"));
  const auth = JSON.parse(
      state.origins
        .flatMap(
          (o: { localStorage: { name: string; value: string }[] }) =>
            o.localStorage,
        )
        .find((item: { name: string }) => item.name === "workanything.auth.v1")
        .value,
    ),
    headers = { Authorization: `Bearer ${auth.token}` };
  const { canvas } = await (
    await request.post(`/api/projects/${fixture.projectId}/canvases`, {
      headers,
      data: { title: `오브젝트 UX · 상세 조작 ${randomUUID().slice(0, 6)}` },
    })
  ).json();
  const command = async (operations: unknown[]) => {
    const response = await request.post(`/api/canvases/${canvas.id}/commands`, {
      headers,
      data: {
        protocolVersion: 1,
        schemaVersion: 1,
        idempotencyKey: randomUUID(),
        operations,
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
  };
  const read = async () =>
    (await request.get(`/api/canvases/${canvas.id}`, { headers })).json();
  // A supplementary document preserves the 35-kind baseline while testing destructive actions.
  const original = await request.get(`/api/canvases/${fixture.canvasId}`, {
    headers,
  });
  expect(original.ok()).toBe(true);
  const objects = (await original.json()).objects as CanvasObject[];
  for (let i = 0; i < objects.length; i += 20)
    await command(
      objects.slice(i, i + 20).map((object) => ({ type: "create", object })),
    );
  const context = await browser.newContext({
      storageState: state,
      viewport: { width: 1440, height: 900 },
    }),
    page = await context.newPage();
  page.setDefaultTimeout(12000);
  const results: { todo: string; checks: string[]; screenshots: string[] }[] =
    [];
  let stage = "open";
  const reveal = async (id: string) => {
    await expect(page.locator(".canvas-surface:visible")).toBeVisible();
    await expect
      .poll(async () => {
        await page.evaluate(
          (id) =>
            window.dispatchEvent(
              new CustomEvent("workanything:reveal-object", { detail: { id } }),
            ),
          id,
        );
        return page
          .locator(
            `[data-object-id="${id}"],[data-design-source="${id}"],[data-connector-id="${id}"]`,
          )
          .first()
          .isVisible();
      })
      .toBe(true);
  };
  const section = async (name: string) => {
    const summary = page
      .locator(".design-panel summary")
      .filter({ hasText: new RegExp(`^${name}$`) });
    if ((await summary.locator("..").getAttribute("open")) === null)
      await summary.click();
  };
  const commit = async (label: string, value: string) => {
    const input = page.getByLabel(label, { exact: true });
    await input.fill(value);
    await input.press("Tab");
  };
  const capture = async (name: string) => {
    const file = `details-${name}.png`;
    await page.screenshot({ path: join(run, "screenshots", file) });
    return file;
  };
  const record = async (
    todo: string,
    checks: string[],
    screenshots: string[],
  ) => {
    const value = { todo, checks, screenshots };
    results.push(value);
    await appendFile(
      join(run, "detail-events.jsonl"),
      JSON.stringify(value) + "\n",
    );
  };
  try {
    await page.goto(`${new URL(fixture.url).origin}/#canvas=${canvas.id}`);
    await expect(page.locator(".save-status:visible")).toContainText(
      /팀 서버에 동기화됨|서버에 저장됨/,
    );
    await writeFile(
      join(run, "detail-fixture.json"),
      JSON.stringify(
        {
          canvasId: canvas.id,
          url: page.url(),
          sourceCanvasId: fixture.canvasId,
          objectCount: objects.length,
        },
        null,
        2,
      ) + "\n",
      { flag: "wx" },
    );
    stage = "Bezier anchor";
    const path = fixture.cases.find(
        (c: { todo: string }) => c.todo === "OBJ-19",
      ),
      element = page.locator(`[data-object-id="${path.id}"]`);
    await reveal(path.id);
    await element.dblclick({ position: { x: 30, y: 40 } });
    const anchor = element.getByLabel("경로 점 1", { exact: true });
    await expect(anchor).toBeVisible();
    const before = await anchor.getAttribute("cx"),
      box = await anchor.boundingBox();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    await page.mouse.move(
      box!.x + box!.width / 2 + 28,
      box!.y + box!.height / 2 - 18,
      { steps: 8 },
    );
    await page.mouse.up();
    await expect(anchor).not.toHaveAttribute("cx", before!);
    const outControl = element.getByRole("button", {
      name: "경로 점 1 out 제어점",
      exact: true,
    });
    await expect(outControl).toBeVisible();
    const beforeControl = (await read()).objects.find(
      (o: CanvasObject) => o.id === path.id,
    ).data.design.path.points.start;
    const controlBox = await outControl.boundingBox();
    await page.mouse.move(
      controlBox!.x + controlBox!.width / 2,
      controlBox!.y + controlBox!.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      controlBox!.x + controlBox!.width / 2 + 20,
      controlBox!.y + controlBox!.height / 2 + 12,
      { steps: 8 },
    );
    await page.mouse.up();
    await expect
      .poll(
        async () =>
          (await read()).objects.find((o: CanvasObject) => o.id === path.id)
            .data.design.path.points.start.outX,
      )
      .toBe(beforeControl.outX + 20);
    await outControl.press("ArrowRight");
    await outControl.press("Shift+ArrowDown");
    await expect
      .poll(
        async () =>
          (await read()).objects.find((o: CanvasObject) => o.id === path.id)
            .data.design.path.points.start.outX,
      )
      .toBe(beforeControl.outX + 21);
    expect(
      (await read()).objects.find((o: CanvasObject) => o.id === path.id).data
        .design.path.points.start.outY,
    ).toBe(beforeControl.outY + 22);
    const beforeCancel = (await read()).objects.find(
        (o: CanvasObject) => o.id === path.id,
      ).data.design.path.points.start.x,
      cancelBox = await anchor.boundingBox();
    await page.mouse.move(
      cancelBox!.x + cancelBox!.width / 2,
      cancelBox!.y + cancelBox!.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(cancelBox!.x + 30, cancelBox!.y + 20, { steps: 5 });
    await page.keyboard.press("Escape");
    await page.mouse.up();
    expect(
      (await read()).objects.find((o: CanvasObject) => o.id === path.id).data
        .design.path.points.start.x,
    ).toBe(beforeCancel);
    await section("다각형 · Bezier 경로");
    const pointSummary = page
      .locator(".design-subdetails summary")
      .filter({ hasText: /^점 1 ·/ });
    await pointSummary.click();
    await commit("점 1 outX", "95");
    await expect
      .poll(
        async () =>
          (await read()).objects.find((o: CanvasObject) => o.id === path.id)
            .data.design.path.points.start.outX,
      )
      .toBe(95);
    await page.getByLabel("닫힌 경로", { exact: true }).check();
    await expect
      .poll(
        async () =>
          (await read()).objects.find((o: CanvasObject) => o.id === path.id)
            .data.design.path.closed,
      )
      .toBe(true);
    await page.getByRole("button", { name: "점 추가", exact: true }).click();
    await expect
      .poll(
        async () =>
          Object.keys(
            (await read()).objects.find((o: CanvasObject) => o.id === path.id)
              .data.design.path.points,
          ).length,
      )
      .toBe(3);
    await record(
      "OBJ-19",
      [
        "실제 anchor 드래그",
        "in/out 제어점 드래그",
        "제어점 화살표 1px·Shift 10px",
        "드래그 Esc 취소",
        "Bezier outX 입력",
        "닫힘 전환",
        "점 추가",
      ],
      [await capture("bezier-edited")],
    );
    stage = "polygon";
    const polygon = fixture.cases.find(
      (c: { todo: string }) => c.todo === "OBJ-V02",
    );
    await reveal(polygon.id);
    await section("다각형 · Bezier 경로");
    await page.getByRole("button", { name: "점 추가", exact: true }).click();
    await expect
      .poll(
        async () =>
          Object.keys(
            (await read()).objects.find(
              (o: CanvasObject) => o.id === polygon.id,
            ).data.design.path.points,
          ).length,
      )
      .toBe(4);
    await page
      .locator(".design-subdetails summary")
      .filter({ hasText: /^점 4 ·/ })
      .click();
    await page
      .locator(".design-subdetails[open]")
      .getByRole("button", { name: "점 삭제", exact: true })
      .last()
      .click();
    await expect
      .poll(
        async () =>
          Object.keys(
            (await read()).objects.find(
              (o: CanvasObject) => o.id === polygon.id,
            ).data.design.path.points,
          ).length,
      )
      .toBe(3);
    await page.getByLabel("닫힌 경로", { exact: true }).uncheck();
    await record(
      "OBJ-V02",
      ["다각형 점 추가·삭제", "열린 경로 전환"],
      [await capture("polygon")],
    );
    stage = "instance override";
    const instance = fixture.cases.find(
      (c: { todo: string }) => c.todo === "OBJ-34",
    );
    await reveal(instance.id);
    await section("컴포넌트와 슬롯");
    await page
      .getByLabel("인스턴스 하위 대상", { exact: true })
      .selectOption("ux-component-label");
    await commit("인스턴스 문구 override", "개별 검토 라벨");
    const instanceBody = page.locator(`[data-object-id="${instance.id}"]`);
    await expect(instanceBody).toContainText("개별 검토 라벨");
    expect(
      (await read()).objects.find(
        (o: CanvasObject) => o.id === "ux-component-label",
      ).text,
    ).toBe("함께 검토");
    const overrideShot = await capture("instance-override");
    await page
      .getByRole("button", { name: "문구 override 해제", exact: true })
      .click();
    await expect(instanceBody).toContainText("함께 검토");
    await page
      .getByRole("button", { name: "icon 슬롯에 텍스트 추가", exact: true })
      .click();
    await expect(instanceBody).toContainText("슬롯 콘텐츠");
    await record(
      "OBJ-34",
      ["하위 라벨 override", "원본 불변", "override 해제"],
      [overrideShot],
    );
    await record(
      "OBJ-35",
      ["인스턴스 슬롯 삽입", "슬롯 콘텐츠 표시"],
      [await capture("slot-content")],
    );
    stage = "detach";
    await page
      .getByRole("button", { name: "원본 연결 해제", exact: true })
      .click();
    await expect
      .poll(
        async () =>
          (await read()).objects.find((o: CanvasObject) => o.id === instance.id)
            .kind,
      )
      .toBe("frame");
    await expect(
      page.locator(`[data-object-id="${instance.id}"]`),
    ).toContainText("슬롯 콘텐츠");
    await record(
      "OBJ-34",
      ["실제 detach→독립 frame", "문구·슬롯 내용 보존"],
      [await capture("instance-detach")],
    );
    stage = "connector";
    const connector = fixture.cases.find(
      (c: { todo: string }) => c.todo === "OBJ-32",
    );
    await command([
      { type: "patch", id: connector.id, changes: { color: "#606b7b" } },
    ]);
    await reveal(connector.id);
    const line = page
        .locator(`[data-connector-id="${connector.id}"] path`)
        .first(),
      d = await line.getAttribute("d");
    await reveal("ux-connector-target");
    await commit(
      "X",
      String(objects.find((o) => o.id === "ux-connector-target")!.x + 120),
    );
    await expect(line).not.toHaveAttribute("d", d!);
    await reveal(connector.id);
    await page.getByLabel("연결선 끝 대상", { exact: true }).selectOption("");
    await expect
      .poll(
        async () =>
          (await read()).objects.find(
            (o: CanvasObject) => o.id === connector.id,
          ).data.toId ?? "",
      )
      .toBe("");
    await page
      .getByLabel("연결선 끝 대상", { exact: true })
      .selectOption("ux-connector-target");
    await page
      .getByLabel("연결선 화살표 방향", { exact: true })
      .selectOption("both");
    await expect(line).toHaveAttribute("marker-start", "url(#arrow-head)");
    await expect(line).toHaveAttribute("marker-end", "url(#arrow-head)");
    await page
      .getByLabel("연결선 화살표 방향", { exact: true })
      .selectOption("start");
    await expect(line).not.toHaveAttribute("marker-end");
    await expect(line).toHaveAttribute("marker-start", "url(#arrow-head)");
    await page.getByRole("button", { name: "실행 취소", exact: true }).click();
    await expect(line).toHaveAttribute("marker-end", "url(#arrow-head)");
    await page
      .getByLabel("연결선 화살표 방향", { exact: true })
      .selectOption("none");
    await expect(line).not.toHaveAttribute("marker-start");
    await expect(line).not.toHaveAttribute("marker-end");
    await page
      .getByLabel("연결선 화살표 방향", { exact: true })
      .selectOption("both");
    await page
      .getByRole("button", { name: "가져오기/내보내기", exact: true })
      .click();
    const exportDialog = page.getByRole("dialog", {
      name: "문서 입출력",
      exact: true,
    });
    await exportDialog
      .getByLabel("출력 형식", { exact: true })
      .selectOption("html");
    await exportDialog
      .getByLabel("대상", { exact: true })
      .selectOption("selected");
    const exportDownload = page.waitForEvent("download");
    await exportDialog
      .getByRole("button", { name: "파일 내보내기", exact: true })
      .click();
    const exportPath = join(run, "connector-both.html");
    await (await exportDownload).saveAs(exportPath);
    const exportPage = await context.newPage();
    await exportPage.setContent(await readFile(exportPath, "utf8"));
    const exportedLine = exportPage.locator('svg path[stroke-width="2"]');
    await expect(exportedLine).toHaveAttribute(
      "d",
      (await line.getAttribute("d"))!,
    );
    await expect(exportedLine).toHaveAttribute(
      "marker-start",
      /url\(#wa-arrow-/,
    );
    await expect(exportedLine).toHaveAttribute("marker-end", /url\(#wa-arrow-/);
    await expect(exportPage.locator("marker")).toHaveAttribute(
      "orient",
      "auto-start-reverse",
    );
    await expect(exportedLine).toHaveAttribute("stroke", "#606b7b");
    const renderedPixels = await exportPage
      .locator("svg")
      .evaluate(async (svg) => {
        const clone = svg.cloneNode(true) as SVGSVGElement,
          rect = svg.getBoundingClientRect();
        clone.setAttribute("width", String(Math.ceil(rect.width)));
        clone.setAttribute("height", String(Math.ceil(rect.height)));
        const image = new Image();
        image.src =
          "data:image/svg+xml;charset=utf-8," +
          encodeURIComponent(new XMLSerializer().serializeToString(clone));
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const ctx = canvas.getContext("2d")!;
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, 0, 0);
        const bytes = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let nonwhite = 0;
        for (let i = 0; i < bytes.length; i += 4)
          if (bytes[i] < 245 || bytes[i + 1] < 245 || bytes[i + 2] < 245)
            nonwhite++;
        return nonwhite;
      });
    expect(renderedPixels).toBeGreaterThan(200);
    await exportPage.screenshot({
      path: join(run, "screenshots/details-connector-export-both.png"),
    });
    await exportPage.close();
    await exportDialog
      .getByRole("button", { name: "닫기", exact: true })
      .click();
    await page
      .getByLabel("연결선 화살표 방향", { exact: true })
      .selectOption("end");
    await page
      .getByLabel("연결선 시작 대상", { exact: true })
      .selectOption("ux-connector-target");
    await page
      .getByLabel("연결선 끝 대상", { exact: true })
      .selectOption("ux-connector-source");
    await expect(line).not.toHaveAttribute("d", d!);
    await page
      .getByLabel("연결선 시작 대상", { exact: true })
      .selectOption("ux-connector-source");
    await page
      .getByLabel("연결선 끝 대상", { exact: true })
      .selectOption("ux-connector-target");
    await page.setViewportSize({ width: 390, height: 844 });
    const endpointBounds = await page
      .locator(".connector-controls:visible")
      .boundingBox();
    expect(endpointBounds!.x).toBeGreaterThanOrEqual(0);
    expect(endpointBounds!.x + endpointBounds!.width).toBeLessThanOrEqual(390);
    await capture("connector-narrow-controls");
    await page.setViewportSize({ width: 1440, height: 900 });
    const propertyToggle = page.getByRole("button", {
      name: "속성 패널 열기/닫기",
      exact: true,
    });
    if ((await propertyToggle.getAttribute("aria-expanded")) === "false")
      await propertyToggle.click();
    const sourceConnector = (await read()).objects.find(
      (o: CanvasObject) => o.id === connector.id,
    ) as CanvasObject;
    const overlapping = [
      {
        ...sourceConnector,
        id: "ux-overlap-line-a",
        title: "교차선 A",
        text: "선 A",
        x: sourceConnector.x,
        y: sourceConnector.y - 260,
        width: 380,
        height: 100,
        z: 501,
        data: { arrow: "end" },
      },
      {
        ...sourceConnector,
        id: "ux-overlap-line-b",
        title: "교차선 B",
        text: "선 B",
        x: sourceConnector.x,
        y: sourceConnector.y - 300,
        width: 380,
        height: 200,
        z: 502,
        color: "#8a3e5f",
        data: { arrow: "both" },
      },
    ];
    await command(overlapping.map((object) => ({ type: "create", object })));
    await reveal(overlapping[0].id);
    for (const value of overlapping) {
      const path = page
        .locator(`[data-connector-id="${value.id}"] path`)
        .first();
      const hit = await path.evaluate((node) => {
        const path = node as SVGPathElement,
          point = path.getPointAtLength(path.getTotalLength() * 0.15),
          matrix = path.getScreenCTM()!,
          screen = new DOMPoint(point.x, point.y).matrixTransform(matrix);
        return { x: screen.x, y: screen.y };
      });
      await page.mouse.click(hit.x, hit.y);
      await expect(
        page.getByLabel("오브젝트 이름", { exact: true }),
      ).toHaveValue(value.title);
      await expect(path).toHaveAttribute("stroke", "#2559d6");
      await expect(
        page.locator(`[data-connector-id="${value.id}"] text`),
      ).toHaveText(value.text);
    }
    await capture("connector-crossing-selection");
    await reveal(connector.id);
    await page
      .locator('.inspector-editor [contenteditable="true"]')
      .fill("수정한 연결 레이블");
    await expect(
      page.locator(`[data-connector-id="${connector.id}"] text`),
    ).toContainText("수정한 연결 레이블");
    await reveal("ux-connector-target");
    await page.getByRole("button", { name: "선택 삭제", exact: true }).click();
    await reveal(connector.id);
    await expect
      .poll(async () =>
        (await read()).objects.some(
          (o: CanvasObject) => o.id === "ux-connector-target",
        ),
      )
      .toBe(false);
    await expect(line).toBeAttached();
    await expect(
      page
        .getByLabel("연결선 끝 대상", { exact: true })
        .locator("option:checked"),
    ).toContainText("누락된 대상");
    await record(
      "OBJ-32",
      [
        "대상 실제 위치 이동→기하 갱신",
        "시작/끝 대상 선택·자유끝점 전환",
        "시작/끝/양쪽/없음 화살표 실제 SVG·undo",
        "390px 끝점 제어 영역 접근",
        "교차곡선 2개 실제포인터 개별선택·강조·레이블 식별",
        "실제 HTML 내보내기의 SVG path·양방향 marker 비교",
        "레이블 실제 입력",
        "대상 삭제 후 연결선 원문 보존",
      ],
      [
        "details-connector-export-both.png",
        "details-connector-narrow-controls.png",
        "details-connector-crossing-selection.png",
        await capture("connector-missing-target"),
      ],
    );
    stage = "freehand";
    await page
      .getByRole("button", { name: "펜 자유그리기", exact: true })
      .click();
    const surface = page.locator(".canvas-surface:visible"),
      bounds = await surface.boundingBox(),
      beforeCount = (await read()).objects.filter(
        (o: CanvasObject) => o.data.freehand,
      ).length;
    await page.mouse.move(bounds!.x + 200, bounds!.y + 250);
    await page.mouse.down();
    for (let i = 1; i <= 12; i++)
      await page.mouse.move(
        bounds!.x + 200 + i * 15,
        bounds!.y + 250 + Math.sin(i) * 25,
      );
    await page.mouse.up();
    await expect
      .poll(
        async () =>
          (await read()).objects.filter((o: CanvasObject) => o.data.freehand)
            .length,
      )
      .toBe(beforeCount + 1);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "실행 취소", exact: true }).click();
    await expect
      .poll(
        async () =>
          (await read()).objects.filter((o: CanvasObject) => o.data.freehand)
            .length,
      )
      .toBe(beforeCount);
    await record(
      "OBJ-V01",
      ["실제 pointer 13점 pen 획", "획 한 번 undo"],
      [await capture("freehand-undo")],
    );
    stage = "variable/theme/font boundary UI";
    await page
      .getByRole("button", { name: "변수와 테마 관리", exact: true })
      .click();
    const dialog = page.getByRole("dialog", {
      name: "디자인 변수와 테마",
      exact: true,
    });
    for (const name of ["UX 순환 A", "UX 순환 B"]) {
      await dialog.getByLabel("새 변수 이름", { exact: true }).fill(name);
      await dialog
        .getByLabel("새 변수 타입", { exact: true })
        .selectOption("color");
      await dialog
        .getByRole("button", { name: "변수 추가", exact: true })
        .click();
    }
    await dialog.getByLabel("변수 검색", { exact: true }).fill("UX 순환");
    const entry = (name: string) =>
      dialog.locator(".variable-entry").filter({
        has: page
          .locator("summary strong")
          .filter({ hasText: new RegExp(`^${name}$`) }),
      });
    await entry("UX 순환 A").locator("summary").first().click();
    await entry("UX 순환 B").locator("summary").first().click();
    await dialog
      .getByLabel("변수 UX 순환 A 별칭", { exact: true })
      .selectOption({ label: "UX 순환 B" });
    await dialog
      .getByLabel("변수 UX 순환 B 별칭", { exact: true })
      .selectOption({ label: "UX 순환 A" });
    await expect(
      dialog.getByRole("alert").filter({ hasText: "별칭 순환" }).first(),
    ).toBeVisible();
    const cycleShot = await capture("variable-cycle");
    await dialog
      .getByLabel("변수 UX 순환 B 별칭", { exact: true })
      .selectOption("");
    await expect(
      dialog.getByRole("alert").filter({ hasText: "별칭 순환" }),
    ).toHaveCount(0);
    await entry("UX 순환 B")
      .getByRole("button", { name: "변수 삭제", exact: true })
      .click();
    await expect(
      dialog.getByRole("alert").filter({ hasText: "없습니다" }),
    ).toBeVisible();
    await writeFile(
      join(run, "missing-variable-control.json"),
      JSON.stringify(
        await dialog
          .getByLabel("변수 UX 순환 A 별칭", { exact: true })
          .evaluate((select) => ({
            value: (select as HTMLSelectElement).value,
            index: (select as HTMLSelectElement).selectedIndex,
            options: [...(select as HTMLSelectElement).options].map((o) => ({
              value: o.value,
              text: o.text,
              selected: o.selected,
            })),
          })),
        null,
        2,
      ) + "\n",
    );
    await expect(
      dialog
        .getByLabel("변수 UX 순환 A 별칭", { exact: true })
        .locator("option:checked"),
    ).toContainText("사용할 수 없는 참조");
    const missingShot = await capture("variable-missing");
    await dialog
      .getByLabel("변수 UX 순환 A 별칭", { exact: true })
      .selectOption("");
    await expect(
      dialog.getByRole("alert").filter({ hasText: "없습니다" }),
    ).toHaveCount(0);
    await record(
      "OBJ-M01",
      [
        "실제 두 변수 별칭 순환·오류",
        "순환 해제",
        "참조 변수 삭제→누락 오류",
        "직접 값으로 복구",
      ],
      [cycleShot, missingShot],
    );
    await dialog.getByText("테마 축 추가", { exact: true }).click();
    await expect(
      dialog.getByRole("button", { name: "축 추가", exact: true }),
    ).toBeDisabled();
    await dialog.getByLabel("테마 축 이름", { exact: true }).fill("uxDensity");
    await dialog
      .getByLabel("테마 축 값", { exact: true })
      .fill("compact, roomy");
    await dialog.getByRole("button", { name: "축 추가", exact: true }).click();
    await dialog
      .getByLabel("문서 테마 uxDensity", { exact: true })
      .selectOption("roomy");
    await record(
      "OBJ-M02",
      ["빈 축 입력에서 추가 비활성", "새 축·값 추가", "문서 테마 값 선택"],
      [await capture("theme-axis")],
    );
    await dialog
      .getByLabel("첨부 폰트 이름", { exact: true })
      .fill("UX 실패 폰트");
    await dialog.getByLabel("팀 폰트 파일", { exact: true }).setInputFiles({
      name: "invalid.ttf",
      mimeType: "font/ttf",
      buffer: Buffer.from("not a font"),
    });
    await expect(
      dialog.getByRole("alert").filter({ hasText: /font|source|폰트/i }),
    ).toBeVisible();
    const fontErrorShot = await capture("font-invalid");
    await dialog
      .getByLabel("첨부 폰트 이름", { exact: true })
      .fill("UX 회복 폰트");
    await dialog
      .getByLabel("팀 폰트 파일", { exact: true })
      .setInputFiles(
        new URL(
          "../../../reference/desigma/crates/desigma-fonts/assets/inter/Inter[opsz,wght].ttf",
          import.meta.url,
        ).pathname,
      );
    await expect(
      dialog.locator(".font-entry strong").filter({ hasText: "UX 회복 폰트" }),
    ).toBeVisible();
    await dialog.getByRole("button", { name: "닫기", exact: true }).click();
    const missingFont: CanvasObject = {
      id: "ux-missing-font",
      kind: "font",
      title: "누락된 첨부 폰트",
      x: 0,
      y: 0,
      width: 1,
      height: 1,
      z: 0,
      color: "#fff",
      text: "",
      contentVersion: 1,
      data: {
        font: {
          family: "UX 없는 폰트",
          url: "/api/assets/00000000-0000-0000-0000-000000000000",
        },
      },
    };
    await command([{ type: "create", object: missingFont }]);
    await expect(page.locator(".canvas-font-error")).toContainText(
      "UX 없는 폰트",
    );
    const fontMissingShot = await capture("font-missing");
    await command([{ type: "delete", id: missingFont.id }]);
    await expect(page.locator(".canvas-font-error")).toHaveCount(0);
    await record(
      "OBJ-M03",
      [
        "실제 잘못된 TTF 업로드→FontFace 오류",
        "유효 TTF 첨부→복구",
        "실제 첨부404→이름 있는 오류",
        "누락 font 참조 제거→오류 해제",
      ],
      [fontErrorShot, fontMissingShot],
    );
    stage = "canvas-info description collaboration";
    await page
      .getByRole("button", { name: "변수와 테마 관리", exact: true })
      .click();
    const infoDialog = page.getByRole("dialog", {
      name: "디자인 변수와 테마",
      exact: true,
    });
    const createDescription = infoDialog.getByRole("button", {
      name: "설명 작성",
      exact: true,
    });
    if (await createDescription.isVisible()) await createDescription.click();
    const description = infoDialog.getByLabel("캔버스 설명", { exact: true });
    await description.fill("공동 문서 설명");
    await request.post(`/api/projects/${fixture.projectId}/members`, {
      headers,
      data: { email: fixture.accounts.member, role: "editor" },
    });
    const memberState = JSON.parse(
        await readFile(join(run, "member-state.json"), "utf8"),
      ),
      memberContext = await browser.newContext({
        storageState: memberState,
        viewport: { width: 1440, height: 900 },
      }),
      memberPage = await memberContext.newPage();
    try {
      await memberPage.goto(page.url());
      await expect(memberPage.locator(".save-status:visible")).toContainText(
        /팀 서버에 동기화됨|서버에 저장됨/,
      );
      await memberPage
        .getByRole("button", { name: "변수와 테마 관리", exact: true })
        .click();
      const memberDialog = memberPage.getByRole("dialog", {
          name: "디자인 변수와 테마",
          exact: true,
        }),
        memberDescription = memberDialog.getByLabel("캔버스 설명", {
          exact: true,
        });
      await expect(memberDescription).toContainText("공동 문서 설명");
      await description.press("ControlOrMeta+End");
      await description.pressSequentially(" owner-note");
      await expect(memberDescription).toContainText("owner-note");
      await memberDescription.press("ControlOrMeta+End");
      await memberDescription.pressSequentially(" peer-note");
      await expect(description).toContainText("peer-note");
      await description.press("ControlOrMeta+z");
      await expect(description).not.toContainText("owner-note");
      await expect(description).toContainText("peer-note");
      await infoDialog
        .getByLabel("문서 상태", { exact: true })
        .selectOption("draft");
      await infoDialog
        .getByLabel("문서 분류", { exact: true })
        .selectOption("design-system");
      await expect(
        memberDialog.getByLabel("문서 분류", { exact: true }),
      ).toHaveValue("design-system");
      expect(
        await page
          .locator('[data-object-id="workanything-canvas-info"]')
          .count(),
      ).toBe(0);
      expect(
        await page
          .getByRole("listbox", { name: "캔버스 오브젝트", exact: true })
          .getByRole("option", { name: "문서 정보", exact: true })
          .count(),
      ).toBe(0);
      const descriptionShot = await capture("canvas-info-collaborative");
      await request.post(`/api/projects/${fixture.projectId}/members`, {
        headers,
        data: { email: fixture.accounts.member, role: "viewer" },
      });
      await expect(
        memberDialog.getByLabel("문서 상태", { exact: true }),
      ).toBeDisabled();
      await expect(
        memberDialog.locator(
          '.canvas-description-editor .cm-content[contenteditable="false"]',
        ),
      ).toBeVisible();
      await infoDialog
        .getByRole("button", { name: "닫기", exact: true })
        .click();
      await page
        .getByRole("button", { name: "문서함으로", exact: true })
        .click();
      await page
        .getByLabel("문서 제목 검색", { exact: true })
        .fill(canvas.title);
      const card = page.locator(".document-card").filter({
        has: page.getByRole("button", {
          name: `${canvas.title} 열기`,
          exact: true,
        }),
      });
      await expect(card.locator(".document-summary-description")).toContainText(
        "peer-note",
      );
      await record(
        "OBJ-M05",
        [
          "정상 canonical canvas-info Y.Text 실제 편집",
          "두 참여자 설명 반영",
          "개인 undo가 peer 설명 보존",
          "상태/분류 공동 반영",
          "viewer 설명 읽기전용",
          "canvas/layer metadata 카드 미노출",
          "문서함 설명 preview",
        ],
        [descriptionShot, await capture("canvas-info-dashboard")],
      );
    } finally {
      await memberContext.close();
    }
    await writeFile(
      join(run, "details-results.json"),
      JSON.stringify(
        {
          status: "passed",
          stage,
          results,
          limits: [
            "Bezier 제어점 canvas 드래그·키보드는 현재 새 소스로 검증; 스크린리더는 별도 검증",
            "컴포넌트 원본 누락·중첩·슬롯 교체와 개인 undo 다인 동시성은 별도 검증",
            "import 결과 편집·media 오류 상태는 별도 검증",
          ],
        },
        null,
        2,
      ) + "\n",
      { flag: "wx" },
    );
  } catch (error) {
    await writeFile(
      join(run, "details-results.json"),
      JSON.stringify(
        {
          status: "failed",
          stage,
          error: error instanceof Error ? error.message : String(error),
          results,
        },
        null,
        2,
      ) + "\n",
      { flag: "wx" },
    );
    throw error;
  } finally {
    await context.close();
  }
}
