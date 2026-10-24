import { test, expect, type Page, type Locator } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { dataFixture } from "./objectUxDataFixture";
import type { CanvasObject } from "../src/document";

test.beforeEach(() =>
  test.skip(
    !process.env.WA_OBJECT_UX_RUN,
    "task verify:object-data-ux의 격리 환경에서 실행합니다",
  ),
);
async function openBranches(target: Locator) {
  for (let i = 0; i < 30; i++) {
    const candidates = target.locator(".json-branch:not([open]) > summary");
    let opened = false;
    for (const candidate of await candidates.all())
      if (await candidate.isVisible()) {
        await candidate.click();
        opened = true;
        break;
      }
    if (!opened) break;
  }
}
async function closeDrawers(page: Page) {
  await page.keyboard.press("Escape");
  await expect(page.locator(".editor-shell:visible")).toHaveClass(
    /right-collapsed/,
  );
  await expect(page.locator(".editor-shell:visible")).toHaveClass(
    /left-collapsed/,
  );
}

test("OBJ-21 깊은 JSON: 접힘과 키값 검색·비교 의견·잘못된 원문 복구", async ({
  browser,
  request,
}) => {
  const deep: any = {
    deepKey: "숨은 값 deep-search-value",
    array: Array.from({ length: 40 }, (_, index) => ({
      index,
      value: `항목${index}`,
    })),
  };
  let source: any = deep;
  for (let i = 14; i >= 0; i--) source = { [`level${i}`]: source };
  const text = JSON.stringify(source, null, 2),
    changed = text.replace("deep-search-value", "changed-search-value");
  const t = await dataFixture("OBJ-21", browser, request, (object) => [
    object,
    {
      ...structuredClone(object),
      id: "data-json-compare",
      title: "JSON 비교 대상",
      text: changed,
      x: object.x + 1400,
    },
  ]);
  try {
    await t.capture("before");
    await t
      .target()
      .getByRole("button", { name: "공동 편집 원문", exact: true })
      .click();
    await t.editText(text);
    expect((await t.current()).text).toBe(text);
    await t.target().getByRole("button", { name: "트리", exact: true }).click();
    const root = t.target().locator(".json-branch").first();
    await expect(root).toHaveAttribute("open", "");
    await root.locator(":scope > summary").click();
    await expect(root).not.toHaveAttribute("open", "");
    await t
      .target()
      .getByLabel("JSON 키·값 검색", { exact: true })
      .fill("deepKey");
    await expect(
      t.target().getByRole("region", { name: "JSON 검색 결과" }),
    ).toContainText("/level0/level1");
    await t
      .target()
      .getByLabel("JSON 키·값 검색", { exact: true })
      .fill("deep-search-value");
    await expect(
      t.target().getByRole("region", { name: "JSON 검색 결과" }),
    ).toContainText("1개 결과");
    await t.capture("deep-search");
    await t
      .target()
      .getByLabel("JSON 키·값 검색", { exact: true })
      .fill("no-such-fixture-key");
    await expect(t.target().getByRole("status")).toContainText("0개 결과");
    await t
      .target()
      .getByRole("button", { name: "두 응답 비교", exact: true })
      .click();
    await t
      .target()
      .getByLabel("비교할 JSON 응답", { exact: true })
      .selectOption("data-json-compare");
    const review = t.target().getByRole("region", { name: "JSON 변경별 검토" });
    await review
      .getByRole("button", { name: /변경 replace .*deepKey 선택/ })
      .click();
    await review
      .getByLabel("의견 내용", { exact: true })
      .fill("깊은 JSON 경로의 변경 검토");
    await review
      .getByRole("button", { name: "의견 남기기", exact: true })
      .press("Enter");
    await expect
      .poll(async () =>
        Object.values(
          ((await t.current()).data.review as any).comments ?? {},
        ).some(
          (comment: any) =>
            comment.text === "깊은 JSON 경로의 변경 검토" &&
            comment.anchor.kind === "json-change" &&
            comment.anchor.patch.path.endsWith("/deepKey") &&
            comment.anchor.patch.targetId === "data-json-compare",
        ),
      )
      .toBe(true);
    await t.capture("path-review");
    t.report.checks.push(
      "깊이15 트리 접기·숨은 키/값/없는 결과 검색·JSON Patch 경로 의견 저장",
    );
    await t
      .target()
      .getByRole("button", { name: "공동 편집 원문", exact: true })
      .click();
    await t.editText("{broken");
    await t.target().getByRole("button", { name: "트리", exact: true }).click();
    await expect(t.target().getByRole("alert")).toBeVisible();
    await t.capture("invalid");
    await t
      .target()
      .getByRole("button", { name: "공동 편집 원문", exact: true })
      .click();
    await t.editText(text);
    await t.page.reload();
    await t.reveal();
    await t
      .target()
      .getByLabel("JSON 키·값 검색", { exact: true })
      .fill("deep-search-value");
    await expect(t.target().getByRole("status")).toContainText("1개 결과");
    t.report.checks.push(
      "잘못된 원문 오류→실제 수정→저장·재열기·깊은 값 검색 복구",
    );
    await t.capture("recovered");
    await t.finish();
  } catch (error) {
    await t.finish(error);
    throw error;
  }
});

test("OBJ-23 대형 표: 양방향 스크롤·정렬·필터·CSV 왕복·두 사용자 셀과 내 undo", async ({
  browser,
  request,
}) => {
  const columns = Object.fromEntries(
    Array.from({ length: 12 }, (_, i) => [
      `c${i}`,
      { id: `c${i}`, label: `열${i}`, order: i },
    ]),
  );
  const rows = Object.fromEntries(
    Array.from({ length: 80 }, (_, i) => [
      `r${i}`,
      {
        id: `r${i}`,
        order: i,
        cells: Object.fromEntries(
          Array.from({ length: 12 }, (_, j) => [
            `c${j}`,
            `row${String(i).padStart(3, "0")}-col${j}`,
          ]),
        ),
      },
    ]),
  );
  rows.r0.cells.c5 = '쉼표, 줄\n바꿈 "인용"';
  const t = await dataFixture("OBJ-23", browser, request, (object) => [
    { ...object, data: { ...object.data, table: { columns, rows } } },
  ]);
  try {
    await t.capture("before");
    const scroll = t.target().locator(".data-table-scroll");
    expect(
      await scroll.evaluate(
        (node) =>
          node.scrollWidth > node.clientWidth &&
          node.scrollHeight > node.clientHeight,
      ),
    ).toBe(true);
    await scroll.hover();
    await t.page.mouse.wheel(550, 360);
    await expect
      .poll(() =>
        scroll.evaluate((node) => ({
          x: node.scrollLeft > 0,
          y: node.scrollTop > 0,
        })),
      )
      .toEqual({ x: true, y: true });
    await expect
      .poll(() =>
        scroll.locator("thead").evaluate((element) => {
          const header = element.getBoundingClientRect(),
            box = element
              .closest(".data-table-scroll")!
              .getBoundingClientRect();
          return header.top >= box.top && header.bottom <= box.bottom;
        }),
      )
      .toBe(true);
    const visibleHeader = scroll.getByLabel("열 이름 c6", { exact: true });
    expect(
      await visibleHeader.evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        return (
          document.elementFromPoint(
            bounds.x + bounds.width / 2,
            bounds.y + bounds.height / 2,
          ) === element
        );
      }),
    ).toBe(true);
    await visibleHeader.click();
    await expect(visibleHeader).toBeFocused();
    await t.capture("scrolled");
    await t
      .target()
      .getByLabel("표 정렬 열", { exact: true })
      .selectOption("c0");
    await t
      .target()
      .getByRole("button", { name: "오름차순", exact: true })
      .click();
    await expect(
      t.target().locator("tbody tr").first().locator("input").first(),
    ).toHaveValue("row079-col0");
    await t.target().getByLabel("표 검색", { exact: true }).fill("row050-col");
    await expect(t.target().locator("tbody tr")).toHaveCount(1);
    await t.capture("filter");
    await t.target().getByLabel("표 검색", { exact: true }).fill("");
    await t.target().getByLabel("표 정렬 열", { exact: true }).selectOption("");
    const downloading = t.page.waitForEvent("download");
    await t
      .target()
      .getByRole("button", { name: "CSV 내보내기", exact: true })
      .click();
    const download = await downloading,
      path = await download.path(),
      csv = await readFile(path!, "utf8");
    expect(csv).toContain("row079-col11");
    expect(csv).toContain("열0");
    await t
      .target()
      .getByLabel("CSV 가져오기", { exact: true })
      .setInputFiles({
        name: "data-roundtrip.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(csv),
      });
    await expect
      .poll(
        async () =>
          ((await t.read()).objects as CanvasObject[]).filter(
            (item) => item.title === "data-roundtrip.csv",
          ).length,
      )
      .toBe(1);
    const imported = ((await t.read()).objects as CanvasObject[]).find(
      (item) => item.title === "data-roundtrip.csv",
    )!;
    expect(Object.keys((imported.data.table as any).rows)).toHaveLength(80);
    expect(Object.keys((imported.data.table as any).columns)).toHaveLength(12);
    const importedTable = imported.data.table as any;
    const quotedColumn = Object.values(importedTable.columns).find(
      (column: any) => column.label === "열5",
    ) as any;
    const firstImportedRow = (Object.values(importedTable.rows) as any[]).sort(
      (a, b) => a.order - b.order,
    )[0];
    expect(firstImportedRow.cells[quotedColumn.id]).toBe(rows.r0.cells.c5);
    expect(
      Object.keys(((await t.current()).data.table as any).rows),
    ).toHaveLength(80);
    await t.command([
      { type: "patch", id: imported.id, changes: { x: imported.x + 1600 } },
    ]);
    await t.reveal();
    const peer = await t.peer();
    await Promise.all([
      t.target().getByLabel("셀 r0 c0", { exact: true }).fill("소유자 셀"),
      t.target(peer).getByLabel("셀 r1 c1", { exact: true }).fill("참여자 셀"),
    ]);
    await expect
      .poll(
        async () => ((await t.current()).data.table as any).rows.r1.cells.c1,
      )
      .toBe("참여자 셀");
    await expect(
      t.target(peer).getByLabel("셀 r0 c0", { exact: true }),
    ).toHaveValue("소유자 셀");
    await t.page
      .getByRole("button", { name: "실행 취소", exact: true })
      .click();
    await expect
      .poll(
        async () => ((await t.current()).data.table as any).rows.r0.cells.c0,
      )
      .toBe("row000-col0");
    expect(((await t.current()).data.table as any).rows.r1.cells.c1).toBe(
      "참여자 셀",
    );
    t.report.checks.push(
      "80×12 실제 양방향 wheel 뒤 고정 열 헤더 위치/hit/focus·정렬·필터·쉼표/인용/줄바꿈 CSV 왕복과 원본 보존·두 사용자 셀 수렴과 내 undo",
    );
    await t.capture("two-user-undo");
    await t.finish();
  } catch (error) {
    await t.finish(error);
    throw error;
  }
});

test("OBJ-24 OpenAPI: 검색 빈 결과·요청과 응답 schema·원문 오류 복구·명시 템플릿 생성", async ({
  browser,
  request,
}) => {
  const spec = {
    openapi: "3.1.0",
    info: { title: "상세 평가API", version: "1" },
    servers: [{ url: "https://api.example.invalid" }],
    paths: {
      "/reviews/{id}": {
        post: {
          summary: "검토 생성",
          parameters: [
            {
              name: "id",
              in: "path",
              required: true,
              schema: { type: "string" },
            },
          ],
          requestBody: { $ref: "#/components/requestBodies/CreateReview" },
          responses: { "201": { $ref: "#/components/responses/Review" } },
        },
      },
    },
    components: {
      requestBodies: {
        CreateReview: {
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: { title: { type: "string" } },
              },
            },
          },
        },
      },
      responses: {
        Review: {
          description: "생성된 검토",
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: { id: { type: "string" } },
              },
            },
          },
        },
      },
    },
  };
  const t = await dataFixture("OBJ-24", browser, request);
  try {
    await t.capture("before");
    await t
      .target()
      .getByRole("button", { name: "공동 편집 원문", exact: true })
      .click();
    await t.editText(JSON.stringify(spec, null, 2));
    await t
      .target()
      .getByRole("button", { name: "엔드포인트 탐색", exact: true })
      .click();
    await t
      .target()
      .getByLabel("OpenAPI 엔드포인트 검색", { exact: true })
      .fill("nothing-matches");
    await expect(t.target().getByRole("status")).toContainText(
      "검색 결과가 없습니다",
    );
    await t.capture("empty-search");
    await t
      .target()
      .getByLabel("OpenAPI 엔드포인트 검색", { exact: true })
      .fill("");
    await t
      .target()
      .getByRole("button", { name: "요청 본문", exact: true })
      .click();
    await openBranches(t.target());
    await expect(t.target()).toContainText("title");
    await t.capture("request-schema");
    await t
      .target()
      .getByRole("button", { name: "응답 스키마", exact: true })
      .click();
    await openBranches(t.target());
    await expect(t.target()).toContainText("생성된 검토");
    await expect(t.target()).toContainText("201");
    await t
      .target()
      .getByRole("button", {
        name: "이 엔드포인트의 요청 템플릿 만들기",
        exact: true,
      })
      .click();
    await expect
      .poll(
        async () =>
          ((await t.read()).objects as CanvasObject[]).filter(
            (item) => item.kind === "request",
          ).length,
      )
      .toBe(1);
    const template = ((await t.read()).objects as CanvasObject[]).find(
      (item) => item.kind === "request",
    )!;
    expect((template.data.request as any).method).toBe("POST");
    expect((template.data.request as any).specObjectId).toBe(t.original.id);
    expect((template.data.request as any).urlTemplate).toBe(
      "https://api.example.invalid/reviews/{id}",
    );
    await t.command([
      { type: "patch", id: template.id, changes: { x: template.x + 1600 } },
    ]);
    await t.reveal();
    await t
      .target()
      .getByRole("button", { name: "공동 편집 원문", exact: true })
      .click();
    await t.editText("invalid openapi {");
    await t
      .target()
      .getByRole("button", { name: "엔드포인트 탐색", exact: true })
      .click();
    await expect(t.target().getByRole("alert")).toBeVisible();
    await t.capture("invalid");
    await t
      .target()
      .getByRole("button", { name: "공동 편집 원문", exact: true })
      .click();
    await t.editText(JSON.stringify(spec, null, 2));
    await t
      .target()
      .getByRole("button", { name: "엔드포인트 탐색", exact: true })
      .click();
    await expect(
      t.target().getByRole("navigation", { name: "OpenAPI 엔드포인트" }),
    ).toContainText("/reviews/{id}");
    expect(JSON.parse((await t.current()).text)).toEqual(spec);
    t.report.checks.push(
      "검색 결과 없음 안내·local ref의 요청/응답 schema 실제 펼치기·명시 요청 템플릿·원문 오류→수정 저장",
    );
    await t.capture("recovered");
    await t.finish();
  } catch (error) {
    await t.finish(error);
    throw error;
  }
});

test("OBJ-28 의사결정: 상태·담당·관련 참조·현재 버전·두 사용자 투표와 의견", async ({
  browser,
  request,
}) => {
  const t = await dataFixture("OBJ-28", browser, request);
  try {
    await t.capture("before");
    const peer = await t.peer();
    await t
      .target()
      .getByLabel("검토 상태", { exact: true })
      .selectOption("accepted");
    await t
      .target()
      .getByLabel("검토 담당자", { exact: true })
      .selectOption(t.member.user.id);
    await t
      .target()
      .getByLabel("관련 오브젝트", { exact: true })
      .selectOption(t.related.id);
    await t.target().getByRole("button", { name: "연결", exact: true }).click();
    await t.saved();
    const expectedReviewRevision = (await t.read()).revision;
    const ownVoteBefore = ((await t.current()).data.review as any).votes[
      t.owner.user.id
    ];
    await t
      .target()
      .getByRole("button", {
        name: "현재 버전을 검토 기준으로 기록",
        exact: true,
      })
      .click();
    await expect
      .poll(
        async () => ((await t.current()).data.review as any).reviewedRevision,
      )
      .toBe(expectedReviewRevision);
    let current = (await t.current()).data.review as any;
    expect(current.status).toBe("accepted");
    expect(current.assigneeId).toBe(t.member.user.id);
    expect(current.relatedIds[t.related.id]).toBe(true);
    for (const [page, label] of [
      [t.page, "대안 A"],
      [peer, "대안 B"],
    ] as const) {
      await t
        .target(page)
        .getByLabel("새 투표 선택지", { exact: true })
        .fill(label);
      await t
        .target(page)
        .getByRole("button", { name: "선택지 추가", exact: true })
        .press("Enter");
    }
    await Promise.all([
      t
        .target()
        .getByRole("button", { name: /^대안 A 투표/ })
        .press("Enter"),
      t
        .target(peer)
        .getByRole("button", { name: /^대안 B 투표/ })
        .press("Enter"),
    ]);
    await expect
      .poll(
        async () =>
          Object.keys(((await t.current()).data.review as any).votes).length,
      )
      .toBe(2);
    await t.page
      .getByRole("button", { name: "실행 취소", exact: true })
      .click();
    await expect
      .poll(
        async () =>
          ((await t.current()).data.review as any).votes[t.owner.user.id],
      )
      .toBe(ownVoteBefore);
    expect(
      ((await t.current()).data.review as any).votes[t.member.user.id],
    ).toBeTruthy();
    await t
      .target()
      .locator(".data-object")
      .evaluate((element) => {
        element.scrollTop = 0;
      });
    await t.capture("status-votes-revision");
    await Promise.all([
      t
        .target()
        .getByLabel("의견 내용", { exact: true })
        .fill("결정 소유자 의견"),
      t
        .target(peer)
        .getByLabel("의견 내용", { exact: true })
        .fill("결정 참여자 의견"),
    ]);
    await Promise.all([
      t
        .target()
        .getByRole("button", { name: "의견 남기기", exact: true })
        .press("Enter"),
      t
        .target(peer)
        .getByRole("button", { name: "의견 남기기", exact: true })
        .press("Enter"),
    ]);
    await expect
      .poll(
        async () =>
          Object.values(
            ((await t.current()).data.review as any).comments,
          ).filter((comment: any) =>
            ["결정 소유자 의견", "결정 참여자 의견"].includes(comment.text),
          ).length,
      )
      .toBe(2);
    await t.capture("decision-votes-comments");
    await t.role("viewer");
    await expect(
      t.target(peer).getByLabel("검토 상태", { exact: true }),
    ).toBeDisabled();
    await expect(
      t.target(peer).getByLabel("의견 내용", { exact: true }),
    ).toBeDisabled();
    t.report.checks.push(
      "상태·실제 팀 담당·관련 객체·검토 revision 저장·대안2개와 사용자별 투표/undo·동시 의견·viewer 차단",
    );
    await t.finish();
  } catch (error) {
    await t.finish(error);
    throw error;
  }
});

test("OBJ-29 작업 보드: 많은 카드·빈 열·새 열·이동·담당·참조·390px 조작", async ({
  browser,
  request,
}) => {
  const t = await dataFixture("OBJ-29", browser, request, (object) => [
    {
      ...object,
      data: {
        ...object.data,
        board: {
          columns: {
            todo: { id: "todo", title: "할 일", order: 0 },
            doing: { id: "doing", title: "진행 중", order: 1 },
            done: { id: "done", title: "완료", order: 2 },
          },
          cards: Object.fromEntries(
            Array.from({ length: 25 }, (_, i) => [
              `card${i}`,
              {
                id: `card${i}`,
                title: `장문 카드 ${i} · 저장과 복구 및 입력 계약`,
                columnId: i < 20 ? "todo" : "doing",
                order: i,
              },
            ]),
          ),
        },
      },
    },
  ]);
  try {
    await t.capture("before");
    await expect(
      t.target().locator(".board-columns > section").last(),
    ).toContainText("완료");
    await expect(
      t.target().locator(".board-columns > section").last().locator("article"),
    ).toHaveCount(0);
    await t
      .target()
      .getByLabel("새 보드 열 이름", { exact: true })
      .fill("검토 대기");
    await t
      .target()
      .getByRole("button", { name: "열 추가", exact: true })
      .press("Enter");
    await expect
      .poll(
        async () =>
          Object.keys(((await t.current()).data.board as any).columns).length,
      )
      .toBe(4);
    const col = Object.values(
      ((await t.current()).data.board as any).columns,
    ).find((item: any) => item.title === "검토 대기") as any;
    await t
      .target()
      .getByLabel("새 카드 제목", { exact: true })
      .fill("새로 추가한 검토 카드");
    await t
      .target()
      .getByLabel("새 카드 열", { exact: true })
      .selectOption(col.id);
    await t
      .target()
      .getByRole("button", { name: "카드 추가", exact: true })
      .press("Enter");
    await expect
      .poll(async () =>
        Object.values(((await t.current()).data.board as any).cards).some(
          (item: any) => item.title === "새로 추가한 검토 카드",
        ),
      )
      .toBe(true);
    const title = "장문 카드 0 · 저장과 복구 및 입력 계약";
    await t
      .target()
      .getByLabel(`${title} 이동`, { exact: true })
      .selectOption("done");
    await t
      .target()
      .getByLabel(`${title} 담당자`, { exact: true })
      .selectOption(t.owner.user.id);
    await t
      .target()
      .getByLabel(`${title} 참조`, { exact: true })
      .selectOption(t.related.id);
    let card = ((await t.current()).data.board as any).cards.card0;
    expect(card.columnId).toBe("done");
    expect(card.assigneeId).toBe(t.owner.user.id);
    expect(card.relatedId).toBe(t.related.id);
    await t.capture("card-move-reference");
    const peer = await t.peer();
    await Promise.all([
      t
        .target()
        .getByLabel("카드 제목 card0", { exact: true })
        .fill("소유자 카드 변경"),
      t
        .target(peer)
        .getByLabel("카드 제목 card1", { exact: true })
        .fill("참여자 카드 변경"),
    ]);
    await expect
      .poll(
        async () => ((await t.current()).data.board as any).cards.card1.title,
      )
      .toBe("참여자 카드 변경");
    await t.page
      .getByRole("button", { name: "실행 취소", exact: true })
      .click();
    await expect
      .poll(
        async () => ((await t.current()).data.board as any).cards.card0.title,
      )
      .toBe(title);
    expect(((await t.current()).data.board as any).cards.card1.title).toBe(
      "참여자 카드 변경",
    );
    await t.page.getByLabel("너비", { exact: true }).fill("320");
    await t.page.getByLabel("너비", { exact: true }).press("Tab");
    await t.page.setViewportSize({ width: 390, height: 844 });
    await closeDrawers(t.page);
    await t.reveal();
    const columns = t.target().locator(".board-columns");
    expect(
      await columns.evaluate((node) => node.scrollWidth > node.clientWidth),
    ).toBe(true);
    await columns.hover();
    await t.page.mouse.wheel(450, 0);
    await expect
      .poll(() => columns.evaluate((node) => node.scrollLeft))
      .toBeGreaterThan(0);
    await t.capture("390-horizontal");
    expect(
      await t.page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    t.report.checks.push(
      "25개 카드·빈 열·새 열/카드 생성·이동/팀담당/객체참조·두 사용자 변경/자기undo·320폭 board의390px 실제 수평 wheel",
    );
    await t.finish();
  } catch (error) {
    await t.finish(error);
    throw error;
  }
});
