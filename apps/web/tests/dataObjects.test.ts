import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  compareJson,
  createDataObject,
  formatTime,
  orderedData,
  parseOpenApi,
  parseTime,
  publicTemplateUrl,
  resolveLocalReference,
  tableFromCsv,
  tableToCsv,
  validateRequestUrl,
  visibleRows,
} from "../src/dataObjects";
import {
  copiedData,
  insertObject,
  LOCAL_ORIGIN,
  reconcileShared,
  REMOTE_ORIGIN,
  sharedData,
} from "../src/document";
import { setSharedPath } from "../src/design";

describe("데이터·검토 오브젝트 공통 계약", () => {
  it("한국어·따옴표·개행·중복열 CSV를 왕복하고 로컬 정렬과 필터를 파생한다", () => {
    const table = tableFromCsv(
        '이름,이름,메모\r\n홍길동,10,"그가 ""안녕""\n둘째 줄"\r\n김영희,2,검토',
      ),
      columns = orderedData(table.columns),
      rows = orderedData(table.rows);
    expect(columns.map((c) => c.label)).toEqual(["이름", "이름", "메모"]);
    expect(rows[0].cells[columns[2].id]).toBe('그가 "안녕"\n둘째 줄');
    const round = tableFromCsv(tableToCsv(table)),
      restoredColumns = orderedData(round.columns);
    expect(
      orderedData(round.rows).map((row) =>
        restoredColumns.map((column) => row.cells[column.id]),
      ),
    ).toEqual(rows.map((row) => columns.map((column) => row.cells[column.id])));
    expect(visibleRows(table, "영희", "")[0].cells[columns[0].id]).toBe(
      "김영희",
    );
    expect(visibleRows(table, "", columns[1].id)[0].cells[columns[1].id]).toBe(
      "2",
    );
  });
  it("실제 OpenAPI3 원문에서 endpoint·요청·응답과 로컬 참조를 탐색한다", () => {
    const source = {
      openapi: "3.1.0",
      info: { title: "검증 API", version: "1" },
      servers: [{ url: "https://example.test/api" }],
      paths: {
        "/users/{id}": {
          parameters: [
            {
              name: "id",
              in: "path",
              required: true,
              schema: { type: "string" },
            },
          ],
          get: {
            summary: "사용자 조회",
            responses: { "200": { $ref: "#/components/responses/User" } },
          },
          patch: {
            requestBody: {
              content: { "application/json": { schema: { type: "object" } } },
            },
            responses: { "204": { description: "저장" } },
          },
        },
      },
      components: {
        responses: {
          User: {
            description: "사용자",
            content: { "application/json": { schema: { type: "object" } } },
          },
        },
      },
    };
    const parsed = parseOpenApi(JSON.stringify(source));
    expect(parsed.endpoints.map((item) => item.id)).toEqual([
      "GET /users/{id}",
      "PATCH /users/{id}",
    ]);
    expect(parsed.endpoints[0].parameters).toHaveLength(1);
    expect(
      resolveLocalReference(
        parsed.document,
        parsed.endpoints[0].responses["200"],
      ),
    ).toEqual(source.components.responses.User);
    expect(() =>
      parseOpenApi(JSON.stringify({ ...source, openapi: "2.0" })),
    ).toThrow();
  });
  it("비밀 실제 쿼리는 템플릿에서 제거하고 요청 시 미치환 변수를 거부한다", () => {
    expect(
      publicTemplateUrl(
        "https://user:secret@example.test/users?token=s3cr3t&limit=10#secret",
      ),
    ).toBe("https://example.test/users?token={token}&limit={limit}");
    expect(publicTemplateUrl("javascript:alert(1)")).toBe("");
    expect(() => validateRequestUrl("https://example.test/{id}")).toThrow();
    expect(() =>
      validateRequestUrl("https://user:pass@example.test"),
    ).toThrow();
    expect(compareJson({ count: 1 }, { count: 2 })).toEqual([
      { op: "replace", path: "/count", value: 2 },
    ]);
    expect(formatTime(59.9999)).toBe("00:01:00");
    expect(parseTime("01:02:03.5")).toBe(3723.5);
  });
  it("신규 stable maps에서 두 사용자의 셀·댓글·표결을 병합하고 개인 undo한다", () => {
    const a = new Y.Doc(),
      b = new Y.Doc(),
      object = createDataObject("table", 0, 0, 1),
      table = object.data.table as {
        columns: Record<string, { id: string; order: number }>;
        rows: Record<string, { id: string; order: number }>;
      },
      columns = orderedData(table.columns),
      row = orderedData(table.rows)[0];
    insertObject(a, object);
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a), REMOTE_ORIGIN);
    const ma = a.getMap<Y.Map<unknown>>("objects").get(object.id)!,
      mb = b.getMap<Y.Map<unknown>>("objects").get(object.id)!,
      undo = new Y.UndoManager(a.getMap("objects"), {
        trackedOrigins: new Set([LOCAL_ORIGIN]),
      });
    expect(ma.get("data")).toBeInstanceOf(Y.Map);
    a.transact(() => {
      setSharedPath(
        ma,
        `data.table.rows.${row.id}.cells.${columns[0].id}`,
        "사용자 A",
      );
      setSharedPath(ma, "data.review.comments.a", {
        id: "a",
        authorId: "a",
        text: "A의 의견",
      });
      setSharedPath(ma, "data.review.votes.a", "yes");
    }, LOCAL_ORIGIN);
    b.transact(() => {
      setSharedPath(
        mb,
        `data.table.rows.${row.id}.cells.${columns[1].id}`,
        "사용자 B",
      );
      setSharedPath(mb, "data.review.comments.b", {
        id: "b",
        authorId: "b",
        text: "B의 의견",
      });
      setSharedPath(mb, "data.review.votes.b", "no");
    }, LOCAL_ORIGIN);
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b), REMOTE_ORIGIN);
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a), REMOTE_ORIGIN);
    expect(ma.toJSON()).toEqual(mb.toJSON());
    const data = ma.toJSON().data;
    expect(data.review.comments).toHaveProperty("a");
    expect(data.review.comments).toHaveProperty("b");
    expect(Object.values(data.table.rows[row.id].cells)).toEqual([
      "사용자 A",
      "사용자 B",
    ]);
    undo.undo();
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a), REMOTE_ORIGIN);
    expect(ma.toJSON()).toEqual(mb.toJSON());
    expect(ma.toJSON().data.review.votes).toEqual({ b: "no" });
    expect(ma.toJSON().data.table.rows[row.id].cells[columns[1].id]).toBe(
      "사용자 B",
    );
    a.destroy();
    b.destroy();
  });
  it("부분 reconcile은 기존 공유맵을 유지하고 레거시 review는 그대로 보존한다", () => {
    const doc = new Y.Doc(),
      object = createDataObject("decision", 0, 0, 1),
      map = insertObject(doc, object),
      data = map.get("data") as Y.Map<unknown>,
      review = data.get("review");
    reconcileShared(data, { review: { status: "accepted" } });
    expect(data.get("review")).toBe(review);
    expect(data.toJSON().review).toHaveProperty("votes");
    expect(sharedData({ review: { vendor: "custom" } })).toEqual({
      review: { vendor: "custom" },
    });
    expect(
      copiedData({
        review: {
          namespace: "workanything.review.v1",
          comments: { other: { text: "보존" } },
          votes: { other: "yes" },
        },
      }).review,
    ).toMatchObject({ comments: {}, votes: {}, imported: { verified: false } });
    doc.destroy();
  });
});
