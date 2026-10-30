import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
} from "@playwright/test";
import { readFile, writeFile, appendFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { CanvasObject } from "../src/document";

async function environment(
  browser: Browser,
  request: APIRequestContext,
  title: string,
) {
  const run = process.env.WA_OBJECT_UX_RUN!;
  const fixture = JSON.parse(await readFile(join(run, "fixture.json"), "utf8"));
  const state = JSON.parse(
    await readFile(join(run, "owner-state.json"), "utf8"),
  );
  const auth = JSON.parse(
    state.origins
      .flatMap(
        (origin: { localStorage: { name: string; value: string }[] }) =>
          origin.localStorage,
      )
      .find((item: { name: string }) => item.name === "workanything.auth.v1")
      .value,
  );
  const headers = { Authorization: `Bearer ${auth.token}` };
  const { canvas } = await (
    await request.post(`/api/projects/${fixture.projectId}/canvases`, {
      headers,
      data: { title: `${title} · ${randomUUID().slice(0, 6)}` },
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
  const read = async (): Promise<{ objects: CanvasObject[] }> =>
    (await request.get(`/api/canvases/${canvas.id}`, { headers })).json();
  const source: { objects: CanvasObject[] } = await (
    await request.get(`/api/canvases/${fixture.canvasId}`, { headers })
  ).json();
  for (let i = 0; i < source.objects.length; i += 20)
    await command(
      source.objects
        .slice(i, i + 20)
        .map((object) => ({ type: "create", object })),
    );
  const context = await browser.newContext({
    storageState: state,
    viewport: { width: 1440, height: 1000 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    window.addEventListener("workanything:material-metrics", (event) => {
      (window as unknown as { uxMaterialMetrics: unknown }).uxMaterialMetrics =
        (event as CustomEvent).detail;
    });
  });
  await page.goto(`${new URL(fixture.url).origin}/#canvas=${canvas.id}`);
  await expect(page.locator(".save-status:visible")).toContainText(
    /팀 서버에 동기화됨|서버에 저장됨/,
  );
  const snap = page.locator(
    '.canvas-surface:visible button[title="8px 그리드 스냅"]',
  );
  if ((await snap.getAttribute("aria-pressed")) === "true") await snap.click();
  const select = async (id: string) => {
    await page.evaluate(
      (id) =>
        window.dispatchEvent(
          new CustomEvent("workanything:reveal-object", { detail: { id } }),
        ),
      id,
    );
    await expect(page.getByLabel("오브젝트 이름", { exact: true })).toHaveValue(
      (await read()).objects.find((o) => o.id === id)!.title,
    );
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
    const file = `design-${name}.png`;
    await page.screenshot({ path: join(run, "screenshots", file) });
    return file;
  };
  return {
    run,
    fixture,
    context,
    page,
    headers,
    canvas,
    command,
    read,
    select,
    section,
    commit,
    capture,
    errors,
  };
}

test("오브젝트 구조·스타일 실제 UX: 섹션·frame·icon·import·효과", async ({
  browser,
  request,
}) => {
  test.setTimeout(240000);
  test.skip(!process.env.WA_OBJECT_UX_RUN, "격리 UX task에서 실행합니다");
  const e = await environment(browser, request, "구조·스타일 상세 평가"),
    { page, run, read, select, section, commit, capture, command } = e;
  const results: { todo: string; checks: string[]; screenshots: string[] }[] =
    [];
  let stage = "section";
  const record = async (
    todo: string,
    checks: string[],
    screenshots: string[],
  ) => {
    const row = { todo, checks, screenshots };
    results.push(row);
    await appendFile(
      join(run, "design-events.jsonl"),
      JSON.stringify(row) + "\n",
    );
  };
  try {
    // New simple children let grouping/movement/undo run without changing baseline relationships.
    const template = (await read()).objects.find((o) => o.kind === "text")!;
    const children = [0, 1].map((i) => ({
      ...structuredClone(template),
      id: `design-section-child-${i}`,
      title: `섹션 검토 ${i + 1}`,
      x: 500 + i * 170,
      y: 500,
      width: 140,
      height: 80,
      z: 150 + i,
      parentId: undefined,
      text: `함께 묶어 이동 ${i + 1}`,
      data: { design: {} },
    }));
    await command(children.map((object) => ({ type: "create", object })));
    await select(children[0].id);
    // Multi-selection uses the actual modifier click in the layers panel.
    await select(children[0].id);
    await page
      .getByRole("listbox", { name: "캔버스 오브젝트", exact: true })
      .getByRole("option", { name: children[1].title, exact: true })
      .click({ modifiers: ["Shift"] });
    await page.getByTitle("섹션으로 묶기 (⌘G)", { exact: true }).click();
    await expect
      .poll(
        async () =>
          (await read()).objects.filter((o) => o.title === "선택 묶음").length,
      )
      .toBe(1);
    const group = (await read()).objects.find((o) => o.title === "선택 묶음")!;
    expect(
      (await read()).objects
        .filter((o) => children.some((c) => c.id === o.id))
        .every((o) => o.parentId === group.id),
    ).toBe(true);
    await select(group.id);
    const sectionObject = page.locator(`[data-object-id="${group.id}"]`),
      box = await sectionObject.boundingBox();
    await page.mouse.move(box!.x + 13, box!.y + box!.height - 1);
    await page.mouse.down();
    await page.mouse.move(box!.x + 55, box!.y + box!.height + 32, { steps: 7 });
    await page.mouse.up();
    await expect
      .poll(
        async () =>
          (await read()).objects.find((o) => o.id === children[0].id)!.x,
      )
      .toBe(children[0].x + 42);
    await page.getByRole("button", { name: "실행 취소", exact: true }).click();
    await expect
      .poll(
        async () =>
          (await read()).objects.find((o) => o.id === children[0].id)!.x,
      )
      .toBe(children[0].x);
    const sectionShot = await capture("section-group-move-undo");
    await select(children[0].id);
    await page.getByLabel("부모 섹션", { exact: true }).selectOption("");
    await expect
      .poll(
        async () =>
          (await read()).objects.find((o) => o.id === children[0].id)!
            .parentId ?? "",
      )
      .toBe("");
    await record(
      "OBJ-10",
      [
        "두 실제 Shift 선택→섹션 묶기",
        "부모 이동이 자식 위치 동반 변경",
        "한 번 undo로 부모/자식 복구",
        "자식 독립 선택·부모 해제",
      ],
      [sectionShot],
    );

    stage = "frame flex/hug/fill/clip";
    const frameBase = (await read()).objects.find(
      (o) =>
        o.id ===
        e.fixture.cases.find((c: { todo: string }) => c.todo === "OBJ-18").id,
    )!;
    const frame = {
      ...structuredClone(frameBase),
      id: "design-frame",
      title: "Flex 검토 프레임",
      x: 1100,
      y: 650,
      width: 420,
      height: 300,
      z: 160,
      parentId: undefined,
      data: {
        design: {
          layout: {
            direction: "none",
            widthMode: "fixed",
            heightMode: "fixed",
            clip: false,
          },
        },
      },
    };
    const frameChildren = [0, 1].map((i) => ({
      ...structuredClone(template),
      id: `design-frame-child-${i}`,
      title: `Flex 자식 ${i + 1}`,
      parentId: frame.id,
      x: frame.x + 20 + i * 120,
      y: frame.y + 20,
      width: 100 + i * 20,
      height: 60 + i * 10,
      z: 161 + i,
      text: `자식 ${i + 1}`,
      data: { design: { layout: { widthMode: "fixed", heightMode: "fixed" } } },
    }));
    await command(
      [frame, ...frameChildren].map((object) => ({ type: "create", object })),
    );
    await select(frame.id);
    await section("레이아웃 · 크기·정렬");
    await page
      .getByLabel("디자인 레이아웃 방향", { exact: true })
      .selectOption("horizontal");
    await commit("안쪽 여백", "16");
    await commit("Flex 간격", "12");
    await page
      .getByLabel("높이 크기 방식", { exact: true })
      .selectOption("hug");
    const first = page
        .locator(`[data-design-source="${frameChildren[0].id}"]`)
        .first(),
      second = page
        .locator(`[data-design-source="${frameChildren[1].id}"]`)
        .first();
    await expect(first).toHaveCSS("width", "100px");
    await expect
      .poll(async () =>
        Math.round(
          (await second.boundingBox())!.x - (await first.boundingBox())!.x,
        ),
      )
      .toBe(112);
    const frameNode = page
      .locator(`[data-design-source="${frame.id}"]`)
      .first();
    await expect(frameNode).toHaveCSS("height", "102px");
    await page.getByLabel("콘텐츠 클립", { exact: true }).check();
    await expect(frameNode).toHaveCSS("overflow", "hidden");
    const frameShot = await capture("frame-flex-hug-clip");
    await select(frameChildren[1].id);
    await section("레이아웃 · 크기·정렬");
    await page
      .getByLabel("너비 크기 방식", { exact: true })
      .selectOption("fill");
    await expect(second).toHaveCSS("width", "276px");
    expect(
      (await read()).objects.find((o) => o.id === frameChildren[1].id)!.width,
    ).toBe(120);
    await select(frame.id);
    await page.getByLabel("콘텐츠 클립", { exact: true }).uncheck();
    await expect(frameNode).toHaveCSS("overflow", "visible");
    // Direct double click selects a child while keeping its parent relation.
    await first.dblclick({ position: { x: 20, y: 20 } });
    await expect(page.getByLabel("오브젝트 이름", { exact: true })).toHaveValue(
      frameChildren[0].title,
    );
    await record(
      "OBJ-18",
      [
        "가로 Flex·gap·padding 실제 편집",
        "Hug 높이 계산102px",
        "Fill 자식276px·정규 너비120 유지",
        "clip on/off 실제 스타일",
        "부모 내부 자식 double-click 선택",
      ],
      [frameShot, await capture("frame-child-fill")],
    );

    stage = "icon";
    const icon = e.fixture.cases.find(
      (c: { todo: string }) => c.todo === "OBJ-20",
    );
    await select(icon.id);
    await section("텍스트 · 폰트·아이콘");
    await page.getByLabel("아이콘 검색", { exact: true }).fill("heart");
    await page
      .getByRole("button", { name: "하트 Heart 아이콘", exact: true })
      .click();
    await commit("글자 색", "#c02c61");
    await commit("너비", "24");
    await commit("높이", "24");
    const glyph = page.locator(
      `[data-object-id="${icon.id}"] .design-icon svg`,
    );
    await expect(glyph).toHaveAttribute("stroke", "#c02c61");
    const widthControl = page.getByLabel("아이콘 선 두께", { exact: true });
    if (await widthControl.count()) {
      await commit("아이콘 선 두께", "3.2");
      await expect(glyph).toHaveAttribute("stroke-width", "3.2");
      await commit("아이콘 선 두께", "1.2");
      await expect(glyph).toHaveAttribute("stroke-width", "1.2");
    } else {
      await writeFile(
        join(run, "icon-stroke-before.json"),
        JSON.stringify(
          {
            controlMissing: true,
            actualStroke: await glyph.getAttribute("stroke-width"),
            note: "glyph is fixed at 1.8; box border is a separate control",
          },
          null,
          2,
        ) + "\n",
      );
      expect
        .soft(
          await widthControl.count(),
          "아이콘 glyph 선 두께 편집 제어가 없습니다",
        )
        .toBe(1);
    }
    await record(
      "OBJ-20",
      [
        "검색 heart→실제 glyph 교체",
        "24×24 작은 크기",
        "아이콘 색 변경",
        "glyph 두께1.2/3.2(제어 누락 시 실패근거)",
      ],
      [await capture("icon-24px-stroke")],
    );

    stage = "import editing";
    const document = (await read()).objects;
    for (const variant of ["HTML/CSS", "Tailwind", "SVG", "Figma JSON"]) {
      const sourceCase = e.fixture.cases.find(
        (c: { todo: string; variant: string }) =>
          c.todo === "OBJ-V04" && c.variant === variant,
      );
      expect(sourceCase, variant).toBeTruthy();
      const descendants = (id: string): CanvasObject[] =>
        document
          .filter((o) => o.parentId === id)
          .flatMap((o) => [o, ...descendants(o.id)]);
      const candidates = [
        document.find((o) => o.id === sourceCase.id)!,
        ...descendants(sourceCase.id),
      ];
      const editable =
        candidates.find((o) => o.kind === "text") ??
        candidates.find((o) => o.kind === "path") ??
        candidates[0];
      await select(editable.id);
      if (editable.kind === "text") {
        await page
          .locator('.inspector-editor .cm-content[contenteditable="true"]')
          .last()
          .fill(`${variant} 가져온 문구 수정`);
        await expect
          .poll(
            async () =>
              (await read()).objects.find((o) => o.id === editable.id)!.text,
          )
          .toBe(`${variant} 가져온 문구 수정`);
      } else {
        await commit("너비", String(editable.width + 24));
        await expect
          .poll(
            async () =>
              (await read()).objects.find((o) => o.id === editable.id)!.width,
          )
          .toBe(editable.width + 24);
      }
      const after = (await read()).objects.find((o) => o.id === editable.id)!;
      expect(after.parentId).toBe(editable.parentId);
      await record(
        "OBJ-V04",
        [
          `${variant} 실제 변환 계층에서 ${editable.kind} 선택·편집`,
          `원래 parent 관계 보존`,
          `${candidates.length}개 변환 노드·${e.fixture.importCases.find((c: { variant: string }) => c.variant === variant)?.warnings.length ?? 0}개 import 안내`,
        ],
        [await capture(`import-${variant.replace(/[^a-z]/gi, "")}`)],
      );
    }

    stage = "style effects";
    const shape = e.fixture.cases.find(
      (c: { todo: string }) => c.todo === "OBJ-03",
    );
    await select(shape.id);
    await section("선 · 효과 · 혼합");
    await commit("블러", "3");
    await page
      .getByLabel("오브젝트 혼합", { exact: true })
      .selectOption("multiply");
    await page
      .getByRole("button", { name: "그림자 추가", exact: true })
      .click();
    await commit("그림자 X", "7");
    await commit("그림자 블러", "9");
    const shapeNode = page
      .locator(`[data-design-source="${shape.id}"]`)
      .first();
    await expect(shapeNode).toHaveCSS("filter", "blur(3px)");
    await expect(shapeNode).toHaveCSS("mix-blend-mode", "multiply");
    await expect(shapeNode).toHaveCSS("box-shadow", /7px 4px 9px/);
    await commit("블러", "0");
    await expect(shapeNode).toHaveCSS("filter", "none");
    await record(
      "OBJ-V06",
      [
        "blur3→0 실제 렌더 복구",
        "multiply 혼합 실제 computed style",
        "그림자 추가·X7·blur9 편집",
        "기존 fill6종 별도전종 캡처와 구분",
      ],
      [await capture("shadow-blend")],
    );
    expect(e.errors).toEqual([]);
    await writeFile(
      join(run, "design-results.json"),
      JSON.stringify(
        {
          status: test.info().errors.length ? "failed" : "passed",
          stage,
          canvasId: e.canvas.id,
          results,
          limits: [
            "공통 renderer 구조·스타일 실제 조작; 물리 IME/스크린리더/외부host는 별도 근거",
          ],
        },
        null,
        2,
      ) + "\n",
    );
  } catch (error) {
    await writeFile(
      join(run, "design-results.json"),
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

test("Script·Shader 실제 UX: 오류·취소·복구·파생고정·GPU시간", async ({
  browser,
  request,
}) => {
  test.setTimeout(180000);
  test.skip(!process.env.WA_OBJECT_UX_RUN, "격리 UX task에서 실행합니다");
  const e = await environment(browser, request, "생성기·GPU 상세 평가"),
    { page, run, select, read, capture } = e;
  const results: { todo: string; checks: string[]; screenshots: string[] }[] =
    [];
  let stage = "script ready";
  const record = (todo: string, checks: string[], screenshots: string[]) =>
    results.push({ todo, checks, screenshots });
  try {
    const script = e.fixture.cases.find(
        (c: { todo: string }) => c.todo === "OBJ-30",
      ),
      original = (await read()).objects.find((o) => o.id === script.id)!;
    await select(script.id);
    const panel = page.getByLabel("Script 생성 설정", { exact: true });
    await expect(panel.getByRole("status")).toContainText("파생 레이어 3개");
    await panel.getByLabel("Script 개수", { exact: true }).fill("5");
    await expect(panel.getByRole("status")).toContainText("파생 레이어 5개");
    const countBefore = (await read()).objects.length;
    const source = panel.locator('.cm-content[contenteditable="true"]');
    stage = "script throw";
    await source.fill(
      'function generate(){ throw new Error("UX 오류 검토"); }',
    );
    await expect(panel.getByRole("alert")).toContainText("UX 오류 검토");
    expect((await read()).objects.length).toBe(countBefore);
    expect(
      (await read()).objects.find((o) => o.id === script.id)!.text,
    ).toContain("UX 오류 검토");
    const errorShot = await capture("script-error");
    stage = "script timeout/cancel";
    await source.fill("function generate(){ while(true){} }");
    await expect(panel.getByRole("alert")).toContainText(
      /interrupted|제한|시간/,
    );
    await source.fill("function generate(){ while(true){} }");
    await source.fill(original.text);
    await expect(panel.getByRole("status")).toContainText("파생 레이어 5개");
    await panel
      .getByRole("button", { name: "Script 다시 계산", exact: true })
      .click();
    await expect(panel.getByRole("status")).toContainText("파생 레이어 5개");
    expect((await read()).objects.length).toBe(countBefore);
    await panel
      .getByRole("button", { name: "일반 레이어로 변환", exact: true })
      .click();
    await expect
      .poll(
        async () =>
          (await read()).objects.find((o) => o.id === script.id)!.kind,
      )
      .toBe("frame");
    let frozen = (await read()).objects;
    expect(frozen.filter((o) => o.parentId === script.id)).toHaveLength(5);
    expect(
      (
        frozen.find((o) => o.id === script.id)!.data.scriptArchive as {
          source: string;
        }
      ).source,
    ).toBe(original.text);
    const frozenShot = await capture("script-frozen");
    await page.getByRole("button", { name: "실행 취소", exact: true }).click();
    await expect
      .poll(
        async () =>
          (await read()).objects.find((o) => o.id === script.id)!.kind,
      )
      .toBe("script");
    expect((await read()).objects.length).toBe(countBefore);
    record(
      "OBJ-30",
      [
        "입력 개수3→5 재생성",
        "파생 결과가 정규 object 수 증가 안함",
        "throw 위치 오류·원문 보존",
        "무한루프 제한→빠른 원문 변경 취소/복구",
        "다시 계산",
        "일반 frame+5child 고정·원문archive·한번undo",
      ],
      [errorShot, frozenShot],
    );
    stage = "shader ready";
    const shader = e.fixture.cases.find(
        (c: { todo: string }) => c.todo === "OBJ-31",
      ),
      shaderOriginal = (await read()).objects.find((o) => o.id === shader.id)!;
    await select(shader.id);
    const shaderBody = page.locator(
        `[data-object-id="${shader.id}"] .shader-preview`,
      ),
      shaderPanel = page.locator(".shader-panel");
    await expect(shaderBody).toHaveCSS("background-image", /data:image\/png/);
    const firstImage = await shaderBody.evaluate(
      (node) => getComputedStyle(node).backgroundImage,
    );
    await expect
      .poll(() =>
        shaderBody.evaluate((node) => getComputedStyle(node).backgroundImage),
      )
      .not.toBe(firstImage);
    const shaderSource = shaderPanel.locator(
      '.cm-content[contenteditable="true"]',
    );
    await shaderSource.fill(
      "void mainImage(out vec4 color, in vec2 coord){ while(true){} }",
    );
    await expect(shaderBody.getByRole("alert")).toContainText("반복문");
    const shaderError = await capture("shader-policy-error");
    expect(
      (await read()).objects.find((o) => o.id === shader.id)!.text,
    ).toContain("while(true)");
    await shaderSource.fill(shaderOriginal.text);
    await shaderPanel
      .getByRole("button", { name: "GPU 효과 다시 시작", exact: true })
      .click();
    await expect(shaderBody).toHaveCSS("background-image", /data:image\/png/);
    await expect(shaderBody.getByRole("alert")).toHaveCount(0);
    await shaderPanel
      .getByRole("button", { name: "입력 추가", exact: true })
      .click();
    await expect
      .poll(
        async () =>
          Object.keys(
            (
              (await read()).objects.find((o) => o.id === shader.id)!.data
                .shader as { uniforms: Record<string, unknown> }
            ).uniforms,
          ).length,
      )
      .toBe(1);
    const uniform = Object.keys(
      (
        (await read()).objects.find((o) => o.id === shader.id)!.data.shader as {
          uniforms: Record<string, unknown>;
        }
      ).uniforms,
    )[0];
    await shaderPanel
      .getByLabel(`입력 ${uniform} 이름`, { exact: true })
      .fill("strength");
    await shaderPanel
      .getByLabel(`입력 ${uniform} 이름`, { exact: true })
      .press("Tab");
    await shaderPanel
      .getByLabel(`입력 ${uniform} 값`, { exact: true })
      .fill("0.4");
    await shaderPanel
      .getByLabel(`입력 ${uniform} 값`, { exact: true })
      .press("Tab");
    await shaderSource.fill(
      "void mainImage(out vec4 color, in vec2 coord){ color=vec4(strength,0.2,0.6,1.0); }",
    );
    await expect(shaderBody).toHaveCSS("background-image", /data:image\/png/);
    await expect(shaderBody.getByRole("alert")).toHaveCount(0);
    record(
      "OBJ-31",
      [
        "production Worker 실제 GPU frame",
        "u_time animated frame 변경",
        "금지 loop 오류·원문보존",
        "소스 수정+GPU 다시 시작 복구",
        "uniform 이름/값 편집·원문참조",
      ],
      [shaderError, await capture("shader-uniform-recovered")],
    );
    stage = "raster fill capture";
    const shaderFill = e.fixture.cases.find(
      (c: { todo: string; variant: string }) =>
        c.todo === "OBJ-V06" && c.variant === "shader",
    );
    await select(shaderFill.id);
    await e.section("Shader 콘텐츠 효과");
    const fillNode = page
      .locator(`[data-design-source="${shaderFill.id}"]`)
      .first();
    await expect(fillNode).toHaveAttribute("data-material-pending", "false");
    await page
      .getByRole("button", { name: "효과 현재 프레임 저장", exact: true })
      .click();
    await expect(
      page.locator('[data-effect-snapshot-state="fresh"]'),
    ).toBeVisible();
    const captureData = (await read()).objects.find(
      (o) => o.id === shaderFill.id,
    )!.data.effectSnapshot as { url?: string };
    expect(captureData.url).toMatch(/^\/api\/assets\//);
    record(
      "OBJ-V06",
      [
        "Shader fill 실제 readiness 확인",
        "현재 프레임 첨부 저장",
        "원본과 일치 상태",
      ],
      [await capture("shader-static-capture")],
    );
    const metrics = await page.evaluate(
      () =>
        (window as unknown as { uxMaterialMetrics: unknown }).uxMaterialMetrics,
    );
    expect(e.errors).toEqual([]);
    await writeFile(
      join(run, "material-details.json"),
      JSON.stringify(
        {
          status: "passed",
          stage,
          results,
          metrics,
          limits: [
            "동적 GPU preview 성공과 원본입력 보존; Worker 기동/계산시간별 지표는 현재실행 한정",
            "정적 캡처는 shader fill 대상; shader source 자체 정적capture UI 별도없음",
          ],
        },
        null,
        2,
      ) + "\n",
    );
  } catch (error) {
    await writeFile(
      join(run, "material-details.json"),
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
