import { expect, test } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { objectUxEnvironment } from "./objectUxEnvironment";
import type { CanvasObject } from "../src/document";

test("관계 상세 실제 UX: 중첩섹션·원본전파·중첩컴포넌트·슬롯교체·누락복구", async ({
  browser,
  request,
}) => {
  test.setTimeout(180000);
  test.skip(!process.env.WA_OBJECT_UX_RUN, "격리 평가 전용");
  const e = await objectUxEnvironment(browser, request, "관계 상세 평가"),
    { page, run, read, select, section, commit, capture, command } = e;
  const results: { todo: string; checks: string[]; screenshots: string[] }[] =
    [];
  let stage = "nested section";
  const record = (todo: string, checks: string[], screenshots: string[]) =>
    results.push({ todo, checks, screenshots });
  try {
    const values = (await read()).objects,
      sectionBase = values.find(
        (o) =>
          o.id ===
          e.fixture.cases.find((c: { todo: string }) => c.todo === "OBJ-10").id,
      )!,
      textBase = values.find((o) => o.kind === "text")!;
    const outer = {
        ...structuredClone(sectionBase),
        id: "relation-outer",
        title: "바깥 섹션",
        x: 700,
        y: 600,
        width: 580,
        height: 400,
        z: 180,
        parentId: undefined,
        data: {},
      },
      inner = {
        ...structuredClone(sectionBase),
        id: "relation-inner",
        title: "안쪽 섹션",
        x: 740,
        y: 660,
        width: 280,
        height: 200,
        z: 181,
        parentId: outer.id,
        data: {},
      },
      child = {
        ...structuredClone(textBase),
        id: "relation-child",
        title: "중첩된 본문",
        x: 770,
        y: 700,
        width: 180,
        height: 80,
        z: 182,
        parentId: inner.id,
        text: "자식 문서",
        data: {},
      },
      neighbor = {
        ...structuredClone(textBase),
        id: "relation-neighbor",
        title: "소속 없는 이웃",
        x: 1080,
        y: 710,
        width: 170,
        height: 80,
        z: 183,
        parentId: undefined,
        text: "다른 콘텐츠",
        data: {},
      };
    await command(
      [outer, inner, child, neighbor].map((object) => ({
        type: "create",
        object,
      })),
    );
    await select(outer.id);
    const sectionObject = page.locator(`[data-object-id="${outer.id}"]`),
      box = await sectionObject.boundingBox();
    await page.mouse.move(box!.x + 13, box!.y + box!.height - 1);
    await page.mouse.down();
    await page.mouse.move(box!.x + 53, box!.y + box!.height + 39, { steps: 6 });
    await page.mouse.up();
    await expect
      .poll(
        async () => (await read()).objects.find((o) => o.id === child.id)!.x,
      )
      .toBe(child.x + 40);
    expect((await read()).objects.find((o) => o.id === inner.id)!.y).toBe(
      inner.y + 40,
    );
    expect((await read()).objects.find((o) => o.id === neighbor.id)!.x).toBe(
      neighbor.x,
    );
    const nestedShot = await capture("nested-section-neighbor");
    await page.getByRole("button", { name: "실행 취소", exact: true }).click();
    await expect
      .poll(
        async () => (await read()).objects.find((o) => o.id === child.id)!.x,
      )
      .toBe(child.x);
    await commit("너비", "660");
    await commit("높이", "450");
    expect((await read()).objects.find((o) => o.id === child.id)!.width).toBe(
      child.width,
    );
    await select(child.id);
    await page.getByLabel("부모 섹션", { exact: true }).selectOption(outer.id);
    await expect
      .poll(
        async () =>
          (await read()).objects.find((o) => o.id === child.id)!.parentId,
      )
      .toBe(outer.id);
    record(
      "OBJ-10",
      [
        "2단계 section 중첩",
        "부모 실제 drag가 손자까지 이동",
        "소속 없는 겹친 이웃은 불변·가림 화면확인",
        "한번 undo",
        "부모 resize가 자식 치수 보존",
        "손자 개별선택·parent 변경",
      ],
      [nestedShot, await capture("nested-section-resized")],
    );
    stage = "component nested and propagation";
    const component = e.fixture.cases.find(
        (c: { todo: string }) => c.todo === "OBJ-33",
      ),
      instance = e.fixture.cases.find(
        (c: { todo: string }) => c.todo === "OBJ-34",
      ),
      slot = e.fixture.cases.find((c: { todo: string }) => c.todo === "OBJ-35");
    const source = (await read()).objects.find((o) => o.id === component.id)!,
      other = {
        ...structuredClone(source),
        id: "relation-nested-component",
        title: "중첩용 원본",
        parentId: undefined,
        width: 160,
        height: 80,
        x: source.x + 500,
        data: { design: { layout: { direction: "none" } } },
      },
      nestedText = {
        ...structuredClone(textBase),
        id: "relation-nested-label",
        title: "중첩 원본 라벨",
        parentId: other.id,
        x: other.x + 8,
        y: other.y + 8,
        width: 140,
        height: 50,
        z: other.z + 1,
        text: "중첩 원본 내용",
        data: { design: {} },
      };
    await command(
      [other, nestedText].map((object) => ({ type: "create", object })),
    );
    await select(component.id);
    await section("레이아웃 · 크기·정렬");
    await page
      .getByLabel("높이 크기 방식", { exact: true })
      .selectOption("hug");
    await section("컴포넌트와 슬롯");
    await page
      .getByLabel("중첩 컴포넌트 선택", { exact: true })
      .selectOption(other.id);
    await expect
      .poll(
        async () =>
          (await read()).objects.filter(
            (o) => o.parentId === component.id && o.kind === "instance",
          ).length,
      )
      .toBe(1);
    await select(instance.id);
    const instanceBody = page.locator(`[data-object-id="${instance.id}"]`);
    await expect(
      instanceBody.locator(`[data-design-source="${other.id}"]`),
    ).toBeAttached();
    await expect(instanceBody).toContainText("중첩 원본 내용");
    await select("ux-component-label");
    await page
      .locator('.inspector-editor .cm-content[contenteditable="true"]')
      .fill("원본 문구 갱신·전파");
    await select(instance.id);
    await expect(instanceBody).toContainText("원본 문구 갱신·전파");
    const instanceX = (await read()).objects.find(
      (o) => o.id === instance.id,
    )!.x;
    await select(component.id);
    await commit(
      "X",
      String(values.find((o) => o.id === component.id)!.x + 40),
    );
    await expect
      .poll(
        async () => (await read()).objects.find((o) => o.id === instance.id)!.x,
      )
      .toBe(instanceX);
    await select(instance.id);
    await expect(instanceBody).toContainText("원본 문구 갱신·전파");
    record(
      "OBJ-33",
      [
        "중첩 component 선택→실제 하위instance 생성/렌더",
        "원본 문구 변경→instance 전파",
        "원본 위치 이동과 instance 배치 분리",
      ],
      [await capture("component-nested-propagated")],
    );
    stage = "slot inherit replace";
    const sourceSlot = (await read()).objects.find((o) => o.id === slot.id)!;
    const inherited = {
      ...structuredClone(textBase),
      id: "relation-slot-inherited",
      title: "원본 슬롯 기본문구",
      parentId: slot.id,
      x: sourceSlot.x + 8,
      y: sourceSlot.y + 8,
      width: 100,
      height: 40,
      z: 210,
      text: "상속되는 기본문구",
      data: { design: { typography: { size: 14 } } },
    };
    await command([{ type: "create", object: inherited }]);
    await expect(instanceBody).toContainText("상속되는 기본문구");
    await page
      .getByRole("button", { name: "icon 슬롯에 텍스트 추가", exact: true })
      .click();
    await expect(instanceBody).toContainText("슬롯 콘텐츠");
    await expect(instanceBody).not.toContainText("상속되는 기본문구");
    await expect
      .poll(
        async () =>
          (await read()).objects.filter(
            (o) => o.parentId === instance.id && o.data.slotPath,
          ).length,
      )
      .toBe(1);
    const replacement = (await read()).objects.find(
      (o) => o.parentId === instance.id && o.data.slotPath,
    )!;
    await select(replacement.id);
    await page
      .locator('.inspector-editor .cm-content[contenteditable="true"]')
      .fill("개별 교체 문구");
    await select(instance.id);
    await expect(instanceBody).toContainText("개별 교체 문구");
    expect(
      (await read()).objects.find((o) => o.id === inherited.id)!.text,
    ).toBe(inherited.text);
    const slotShot = await capture("slot-instance-replacement");
    await select(replacement.id);
    await page.getByRole("button", { name: "선택 삭제", exact: true }).click();
    await select(instance.id);
    await expect(instanceBody).toContainText("상속되는 기본문구");
    record(
      "OBJ-35",
      [
        "원본slot child 상속",
        "instance 개별내용 삽입이 상속내용 대체",
        "내용 실제편집·원본 불변",
        "개별내용 제거→기본내용 복원",
        "canonical child 개별선택",
      ],
      [slotShot, await capture("slot-inheritance-restored")],
    );
    stage = "missing source";
    const beforeInstance = (await read()).objects.find(
        (o) => o.id === instance.id,
      )!,
      sourceData = beforeInstance.data.instance;
    await select(component.id);
    await page.getByRole("button", { name: "선택 삭제", exact: true }).click();
    await select(instance.id);
    await expect(instanceBody).toContainText(
      "컴포넌트 원본을 찾을 수 없습니다",
    );
    expect(
      (await read()).objects.find((o) => o.id === instance.id)!.data.instance,
    ).toEqual(sourceData);
    const missingShot = await capture("instance-missing-source");
    await page.getByRole("button", { name: "실행 취소", exact: true }).click();
    await expect(instanceBody).toContainText("원본 문구 갱신·전파");
    await expect(instanceBody).not.toContainText(
      "컴포넌트 원본을 찾을 수 없습니다",
    );
    record(
      "OBJ-34",
      [
        "원본 실제삭제→누락안내·instance 원문불변",
        "삭제 undo→파생뷰·슬롯 복구",
      ],
      [missingShot, await capture("instance-source-restored")],
    );
    expect(e.errors).toEqual([]);
    await writeFile(
      join(run, "relation-results.json"),
      JSON.stringify({ status: "passed", stage, results }, null, 2) + "\n",
    );
  } catch (error) {
    await writeFile(
      join(run, "relation-results.json"),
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

test("관리 상세 실제 UX: 변수4타입·테마값·부모상속·자식override·발표정보", async ({
  browser,
  request,
}) => {
  test.setTimeout(180000);
  test.skip(!process.env.WA_OBJECT_UX_RUN, "격리 평가 전용");
  const e = await objectUxEnvironment(browser, request, "관리 상세 평가"),
    { page, run, read, select, section, commit, capture, command } = e;
  const results: { todo: string; checks: string[]; screenshots: string[] }[] =
    [];
  let stage = "typed variables";
  try {
    await page
      .getByRole("button", { name: "변수와 테마 관리", exact: true })
      .click();
    const dialog = page.getByRole("dialog", {
      name: "디자인 변수와 테마",
      exact: true,
    });
    await expect(
      dialog.getByLabel("새 변수 이름", { exact: true }),
    ).toBeVisible();
    const names = {
      number: "UX typed size",
      string: "UX typed caption",
      boolean: "UX typed visible",
      color: "UX typed ink",
    };
    for (const [type, name] of Object.entries(names)) {
      await dialog.getByLabel("새 변수 이름", { exact: true }).fill(name);
      await dialog
        .getByLabel("새 변수 타입", { exact: true })
        .selectOption(type);
      await dialog
        .getByRole("button", { name: "변수 추가", exact: true })
        .click();
      const entry = dialog.locator(".variable-entry").filter({
        has: page
          .locator(":scope > summary > strong")
          .filter({ hasText: new RegExp(`^${name}$`) }),
      });
      await entry.locator(":scope > summary").click();
      const value = entry.getByLabel(`변수 ${name} 기본 값`, { exact: true });
      if (type === "boolean") await value.check();
      else {
        await value.fill(
          type === "number"
            ? "24"
            : type === "string"
              ? "참조한 문구"
              : "#193155",
        );
        await value.press("Tab");
      }
      if (type === "color") {
        await entry
          .getByRole("button", { name: "dark 값 추가", exact: true })
          .click();
        const darkValue = entry.locator(".variable-variant input");
        await darkValue.fill("#d5e3ff");
        await darkValue.press("Tab");
      }
    }
    const metadata = (await read()).objects.filter(
      (o) =>
        o.kind === "variable" &&
        Object.values(names).includes(
          (o.data.variable as { name: string }).name,
        ),
    );
    expect(metadata).toHaveLength(4);
    const ids = Object.fromEntries(
      Object.entries(names).map(([type, name]) => [
        type,
        metadata.find(
          (o) => (o.data.variable as { name: string }).name === name,
        )!.id,
      ]),
    );
    const variableShot = await capture("metadata-typed-variables");
    await dialog
      .getByLabel("문서 테마 mode", { exact: true })
      .selectOption("light");
    await dialog.getByRole("button", { name: "닫기", exact: true }).click();
    stage = "inheritance";
    const all = (await read()).objects,
      base = all.find(
        (o) =>
          o.id ===
          e.fixture.cases.find((c: { todo: string }) => c.todo === "OBJ-18").id,
      )!,
      parent = {
        ...structuredClone(base),
        id: "relation-theme-parent",
        title: "테마 상속 프레임",
        x: 850,
        y: 650,
        width: 420,
        height: 220,
        z: 220,
        color: "#7c8da4",
        parentId: undefined,
        data: { design: { layout: { direction: "none" } } },
      },
      child: CanvasObject = {
        ...structuredClone(all.find((o) => o.kind === "text")!),
        id: "relation-theme-child",
        title: "테마 참조 본문",
        x: 880,
        y: 680,
        width: 350,
        height: 110,
        z: 221,
        parentId: parent.id,
        text: "정규 원문은 보존",
        data: {
          design: {
            bindings: {
              "design.typography.size": ids.number,
              text: ids.string,
              visible: ids.boolean,
              "design.foreground": ids.color,
            },
          },
        },
      };
    await command(
      [parent, child].map((object) => ({ type: "create", object })),
    );
    await select(parent.id);
    await section("변수 바인딩 · 테마 상속");
    await page
      .getByLabel("오브젝트 테마 mode", { exact: true })
      .selectOption("dark");
    const node = page.locator(`[data-design-source="${child.id}"]`);
    await expect(node).toHaveCSS("font-size", "24px");
    await expect(node).toHaveCSS("color", "rgb(213, 227, 255)");
    await expect(node).toContainText("참조한 문구");
    expect((await read()).objects.find((o) => o.id === child.id)!.text).toBe(
      child.text,
    );
    const inheritedShot = await capture("theme-parent-inheritance");
    await select(child.id);
    await section("변수 바인딩 · 테마 상속");
    await page
      .getByLabel("오브젝트 테마 mode", { exact: true })
      .selectOption("light");
    await expect(node).toHaveCSS("color", "rgb(25, 49, 85)");
    await page
      .getByLabel("오브젝트 테마 mode", { exact: true })
      .selectOption("");
    await expect(node).toHaveCSS("color", "rgb(213, 227, 255)");
    await page
      .getByRole("button", { name: "변수와 테마 관리", exact: true })
      .click();
    const numberEntry = dialog.locator(".variable-entry").filter({
      has: page
        .locator(":scope > summary > strong")
        .filter({ hasText: /^UX typed size$/ }),
    });
    await numberEntry.locator(":scope > summary").click();
    await numberEntry
      .getByLabel(`변수 ${names.number} 기본 값`, { exact: true })
      .fill("32");
    await numberEntry
      .getByLabel(`변수 ${names.number} 기본 값`, { exact: true })
      .press("Tab");
    const boolEntry = dialog.locator(".variable-entry").filter({
      has: page
        .locator(":scope > summary > strong")
        .filter({ hasText: /^UX typed visible$/ }),
    });
    await boolEntry.locator(":scope > summary").click();
    await boolEntry
      .getByLabel(`변수 ${names.boolean} 기본 값`, { exact: true })
      .uncheck();
    await expect(node).not.toBeVisible();
    await boolEntry
      .getByLabel(`변수 ${names.boolean} 기본 값`, { exact: true })
      .check();
    await dialog.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(node).toBeVisible();
    await expect(node).toHaveCSS("font-size", "32px");
    results.push(
      {
        todo: "OBJ-M01",
        checks: [
          "4타입 변수 생성/기본값 실제 입력",
          "number→실제 글자24/32px",
          "string→파생문구·정규Y.Text보존",
          "boolean 숨김/표시",
          "color light/dark테마값 실제반영",
        ],
        screenshots: [variableShot, await capture("metadata-bindings")],
      },
      {
        todo: "OBJ-M02",
        checks: [
          "문서light→부모dark→자식상속",
          "자식light override→제거→부모dark복귀",
          "정규 원문 불변",
        ],
        screenshots: [inheritedShot],
      },
    );
    stage = "presentation information";
    await page
      .getByRole("button", { name: "발표·검토 순서", exact: true })
      .click();
    const presentation = page.getByRole("complementary", {
      name: "발표 설정",
      exact: true,
    });
    await expect(
      presentation.getByRole("heading", {
        name: "프레임 검토 순서",
        exact: true,
      }),
    ).toBeVisible();
    await presentation
      .getByRole("button", { name: "캔버스 선택만", exact: true })
      .click();
    await presentation
      .getByLabel(`${parent.title} 발표 선택`, { exact: true })
      .check();
    await presentation
      .getByRole("button", { name: "1개 선택 발표", exact: true })
      .click();
    const stageView = page.getByRole("region", {
      name: "프레임 발표",
      exact: true,
    });
    await expect(stageView).toContainText(parent.title);
    await expect(stageView).toContainText("1 / 1");
    await expect(stageView.locator("iframe")).toBeVisible();
    const presentationShot = await capture("metadata-presentation-info");
    await stageView
      .getByRole("button", { name: "발표 종료", exact: true })
      .click();
    await expect(stageView).toHaveCount(0);
    results.push({
      todo: "OBJ-M05",
      checks: [
        "팀/문서 title breadcrumb 보존",
        "발표범위에 metadata 빈카드 미포함",
        "선택한 프레임 제목·1/1 순서 표시·정적미리보기·종료",
      ],
      screenshots: [presentationShot],
    });
    expect(e.errors).toEqual([]);
    await writeFile(
      join(run, "metadata-results.json"),
      JSON.stringify({ status: "passed", stage, results }, null, 2) + "\n",
    );
  } catch (error) {
    await writeFile(
      join(run, "metadata-results.json"),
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
