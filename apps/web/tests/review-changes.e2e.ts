import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { artifactPath } from "./artifacts";
const createDataObject = (kind: string, x: number, y: number, z: number) => ({
  kind,
  x,
  y,
  z,
  color: "#ffffff",
  contentVersion: 1,
  data: {
    review: {
      namespace: "workanything.review.v1",
      status: "proposed",
      relatedIds: {},
      options: {},
      votes: {},
      comments: {},
    },
  },
});

test("JSON Patch 변경별 의견은 작성 당시 값·대상·revision을 보존하고 상대 변경·권한·undo를 따른다", async ({
  browser,
  request,
  baseURL,
}) => {
  const register = async (name: string) =>
    (
      await request.post("/api/register", {
        data: {
          name,
          email: `${name}-${randomUUID()}@changes.test`,
          password: "review-password-2026",
        },
      })
    ).json();
  const a = await register("검토자"),
    b = await register("협업자"),
    headers = { Authorization: `Bearer ${a.token}` },
    peerHeaders = { Authorization: `Bearer ${b.token}` };
  const { project } = await (
    await request.post("/api/projects", {
      headers,
      data: { title: "변경별 검토" },
    })
  ).json();
  await request.post(`/api/projects/${project.id}/members`, {
    headers,
    data: { email: b.user.email, role: "editor" },
  });
  const { canvas } = await (
    await request.post(`/api/projects/${project.id}/canvases`, {
      headers,
      data: { title: "두 응답 비교" },
    })
  ).json();
  const original = {
      ...createDataObject("json", 40, 140, 1),
      id: "before",
      title: "기존 응답",
      text: '{"quota":1,"obsolete":true}',
      width: 520,
      height: 650,
    },
    next = {
      ...createDataObject("json", 700, 140, 2),
      id: "after",
      title: "변경 응답",
      text: '{"quota":2,"added":"value"}',
      width: 400,
      height: 500,
    };
  const command = async (operations: unknown[], auth = headers) => {
    const response = await request.post(`/api/canvases/${canvas.id}/commands`, {
      headers: auth,
      data: {
        protocolVersion: 1,
        schemaVersion: 1,
        idempotencyKey: randomUUID(),
        operations,
      },
    });
    expect(response.ok()).toBeTruthy();
    return response.json();
  };
  await command([original, next].map((object) => ({ type: "create", object })));
  const ac = await browser.newContext({
      viewport: { width: 1700, height: 1100 },
    }),
    bc = await browser.newContext({ viewport: { width: 1700, height: 1100 } }),
    owner = await ac.newPage(),
    peer = await bc.newPage(),
    errors: string[] = [];
  const read = async () =>
    (await request.get(`/api/canvases/${canvas.id}`, { headers })).json();
  const panel = (page: Page) =>
    page.locator('[data-object-id="before"] .json-change-review');
  const open = async (page: Page, auth: unknown) => {
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${baseURL}/#canvas=${canvas.id}`);
    await page.evaluate(
      (value) =>
        localStorage.setItem("workanything.auth.v1", JSON.stringify(value)),
      auth,
    );
    await page.reload();
    await expect(page.locator(".save-status")).toContainText("서버에 저장됨");
    const view = page.locator('[data-object-id="before"]');
    await view.dblclick();
    await view
      .getByRole("button", { name: "두 응답 비교", exact: true })
      .click();
    await view
      .getByLabel("비교할 JSON 응답", { exact: true })
      .selectOption("after");
  };
  try {
    await open(owner, a);
    await open(peer, b);
    await expect(
      panel(owner).getByLabel("의견 내용", { exact: true }),
    ).toBeDisabled();
    await panel(owner)
      .getByRole("button", { name: "변경 replace /quota 선택", exact: true })
      .click();
    const revision = (await read()).revision;
    await panel(owner)
      .getByLabel("의견 내용", { exact: true })
      .fill("한도 증액 근거를 확인했습니다.");
    await panel(owner)
      .getByRole("button", { name: "의견 남기기", exact: true })
      .click();
    await expect(panel(peer)).toContainText("한도 증액 근거를 확인했습니다.");
    const comments = async () =>
      Object.values(
        (await read()).objects.find((o: { id: string }) => o.id === "before")
          .data.review.comments,
      ) as any[];
    const saved = (await comments())[0];
    expect(saved.authorId).toBe(a.user.id);
    expect(saved.anchor).toMatchObject({
      kind: "json-change",
      sourceRevision: revision,
      patch: {
        op: "replace",
        path: "/quota",
        before: "1",
        after: "2",
        targetId: "after",
        targetTitle: "변경 응답",
      },
    });
    await command(
      [{ type: "patch", id: "before", changes: { title: "동료가 이름 변경" } }],
      peerHeaders,
    );
    await owner.getByRole("button", { name: "실행 취소", exact: true }).click();
    await expect.poll(async () => (await comments()).length).toBe(0);
    expect(
      (await read()).objects.find((o: { id: string }) => o.id === "before")
        .title,
    ).toBe("동료가 이름 변경");
    await owner.getByRole("button", { name: "다시 실행", exact: true }).click();
    await expect.poll(async () => (await comments()).length).toBe(1);
    await command(
      [
        { type: "textDelete", id: "after", index: 0, length: next.text.length },
        {
          type: "textInsert",
          id: "after",
          index: 0,
          text: '{"quota":8,"added":"value"}',
        },
      ],
      peerHeaders,
    );
    await expect(panel(owner)).toContainText(
      "원문이나 비교 대상이 바뀌었습니다",
    );
    await expect(
      panel(owner).getByLabel("의견 내용", { exact: true }),
    ).toBeDisabled();
    expect((await comments())[0].anchor.patch.after).toBe("2");
    await panel(owner)
      .getByRole("button", { name: "변경 replace /quota 선택", exact: true })
      .click();
    await panel(owner)
      .getByLabel("의견 내용", { exact: true })
      .fill("새 한도 8을 별도로 검토합니다.");
    await panel(owner)
      .getByRole("button", { name: "의견 남기기", exact: true })
      .click();
    await expect
      .poll(async () =>
        (await comments()).map((item) => item.anchor.patch.after).sort(),
      )
      .toEqual(["2", "8"]);
    await panel(peer)
      .getByRole("button", { name: "변경 replace /quota 선택", exact: true })
      .click();
    await request.post(`/api/projects/${project.id}/members`, {
      headers,
      data: { email: b.user.email, role: "viewer" },
    });
    await expect(
      panel(peer).getByLabel("의견 내용", { exact: true }),
    ).toBeDisabled();
    await panel(owner)
      .locator("article details")
      .first()
      .locator("summary")
      .click();
    await owner.screenshot({
      path: artifactPath("json-change-review.png"),
      fullPage: true,
    });
    expect(errors).toEqual([]);
  } finally {
    await ac.close();
    await bc.close();
  }
});
