import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import type { CanvasObject } from "../src/document";
import type { BoardData, ReviewData } from "../src/dataObjects";
import { artifactPath } from "./artifacts";

type Auth = {
  token: string;
  user: { id: string; name: string; email: string };
};
type Document = { objects: CanvasObject[]; revision: string };
const password = "Decision-fixture-passphrase-2026!";
async function fixture(request: APIRequestContext) {
  const stamp = randomUUID();
  async function register(name: string): Promise<Auth> {
    const response = await request.post("/api/register", {
      data: {
        name,
        email: `${randomUUID()}-${stamp}@decisions.test`,
        password,
      },
    });
    expect(response.ok()).toBeTruthy();
    return response.json();
  }
  const alice = await register("검토 소유자"),
    bob = await register("검토 동료");
  const headers = { Authorization: `Bearer ${alice.token}` };
  const projectResponse = await request.post("/api/projects", {
    headers,
    data: { title: "결정과 기능 작업" },
  });
  expect(projectResponse.ok()).toBeTruthy();
  const { project } = await projectResponse.json();
  expect(
    (
      await request.post(`/api/projects/${project.id}/members`, {
        headers,
        data: { email: bob.user.email, role: "editor" },
      })
    ).ok(),
  ).toBeTruthy();
  async function canvas(title: string) {
    const response = await request.post(
      `/api/projects/${project.id}/canvases`,
      { headers, data: { title } },
    );
    expect(response.ok()).toBeTruthy();
    return (await response.json()).canvas as { id: string; title: string };
  }
  async function read(id: string): Promise<Document> {
    const response = await request.get(`/api/canvases/${id}`, { headers });
    expect(response.ok()).toBeTruthy();
    return response.json();
  }
  return { alice, bob, headers, project, canvas, read };
}
async function open(page: Page, base: string, canvas: string, auth: Auth) {
  await page.goto(`${base}/#canvas=${canvas}`);
  await page.evaluate(
    (value) =>
      localStorage.setItem("workanything.auth.v1", JSON.stringify(value)),
    auth,
  );
  await page.reload();
  await expect(page.locator(".save-status")).toContainText(
    "팀 서버에 동기화됨",
  );
}
async function add(page: Page, title: string) {
  await page
    .getByRole("button", { name: "오브젝트 더 보기", exact: true })
    .click();
  await page.getByRole("textbox", { name: "추가할 오브젝트 검색" }).fill(title);
  await page
    .locator(".editor-menu-panel")
    .getByRole("button", { name: title, exact: true })
    .click();
}
async function rename(page: Page, title: string) {
  const input = page.getByRole("textbox", {
    name: "오브젝트 이름",
    exact: true,
  });
  if (!(await input.isVisible()))
    await page.getByRole("button", { name: "상세 속성 열기" }).click();
  await input.fill(title);
}
async function select(page: Page, title: string) {
  const layers = page.getByRole("listbox", { name: "캔버스 오브젝트" });
  if (!(await layers.isVisible())) {
    await page.getByRole("button", { name: "보기", exact: true }).click();
    await page
      .getByRole("button", { name: "레이어 패널", exact: true })
      .click();
  }
  await layers.getByRole("option", { name: title, exact: true }).click();
}
async function commit(page: Page, label: string, value: string) {
  const placement = page.locator(".inspector-placement");
  if ((await placement.getAttribute("open")) === null)
    await placement.locator("summary").click();
  const input = page.getByLabel(label, { exact: true });
  await input.fill(value);
  await input.press("Tab");
}
function review(object: CanvasObject) {
  return object.data.review as ReviewData;
}

test("가져온 결정·연결선의 현재 참조는 새 ID를 따르고 과거 의견·확장 원문은 두 앱에서 보존한다", async ({
  page,
  browser,
  request,
  baseURL,
}) => {
  const f = await fixture(request),
    canvas = await f.canvas("의견을 보존한 문서 가져오기");
  const context = await browser.newContext(),
    peer = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  peer.on("pageerror", (error) => errors.push(error.message));
  const base = (
    id: string,
    kind: string,
    x: number,
    y: number,
    data: Record<string, unknown>,
  ): CanvasObject => ({
    id,
    kind,
    title: id,
    x,
    y,
    width: 400,
    height: 500,
    z: 1,
    color: "#fff4b8",
    text: "",
    contentVersion: 1,
    data,
  });
  const comments = {
    original: {
      id: "original",
      authorId: "original-author",
      authorName: "원본 작성자",
      text: "변경 당시의 기록",
      createdAt: 1,
      anchor: {
        kind: "json-change",
        sourceRevision: "original-revision",
        patch: {
          op: "replace",
          path: "/value",
          before: "old",
          after: "new",
          targetId: "portable-target",
          targetTitle: "원본 제목",
        },
      },
    },
  };
  const objects = [
    base("portable-target", "sticky", 560, 80, {}),
    base("portable-decision", "decision", 40, 80, {
      review: {
        namespace: "workanything.review.v1",
        relatedIds: { "portable-target": true },
        comments,
        votes: {},
        options: {},
        status: "open",
      },
    }),
    base("portable-connector", "connector", 400, 650, {
      fromId: "portable-target",
      toId: "portable-decision",
    }),
    base("portable-plugin", "plugin:uninstalled.opaque", 1000, 80, {
      review: {
        namespace: "legacy-plugin.review",
        targetId: "portable-target",
      },
      custom: { relatedIds: { "portable-target": true } },
    }),
  ];
  try {
    await open(page, baseURL!, canvas.id, f.alice);
    await open(peer, baseURL!, canvas.id, f.bob);
    await page.getByRole("button", { name: "문서 메뉴" }).click();
    await page
      .getByRole("button", { name: "가져오기/내보내기", exact: true })
      .click();
    const panel = page.getByRole("region", { name: "가져오기와 내보내기" });
    await panel.getByRole("button", { name: "가져오기", exact: true }).click();
    await panel.getByLabel("문서·이미지·HTML·SVG·Figma JSON").setInputFiles({
      name: "linked-review.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ schemaVersion: 1, objects })),
    });
    await panel.getByRole("button", { name: "파일 분석", exact: true }).click();
    await panel
      .getByRole("button", { name: "캔버스에 추가", exact: true })
      .click();
    await page
      .getByRole("dialog", { name: "문서 입출력" })
      .getByRole("button", { name: "닫기", exact: true })
      .click();
    await expect
      .poll(async () => (await f.read(canvas.id)).objects.length)
      .toBe(4);
    const saved = (await f.read(canvas.id)).objects;
    const target = saved.find((o) => o.title === "portable-target")!,
      decision = saved.find((o) => o.title === "portable-decision")!,
      connector = saved.find((o) => o.title === "portable-connector")!,
      plugin = saved.find((o) => o.title === "portable-plugin")!;
    expect(target.id).not.toBe("portable-target");
    expect(review(decision).relatedIds).toEqual({ [target.id]: true });
    expect(decision.data.review).toMatchObject({
      comments: {},
      imported: [{ comments }],
    });
    expect(connector.data).toMatchObject({
      fromId: target.id,
      toId: decision.id,
    });
    expect(plugin.data).toEqual(objects[3].data);
    for (const view of [page, peer]) {
      await select(view, "portable-decision");
      const rendered = view.getByTestId("object-decision");
      await expect(rendered.locator("li")).toContainText("portable-target");
      await expect(rendered).not.toContainText("삭제된 참조");
    }
    await page.screenshot({
      path: artifactPath("portable-decision-links.png"),
    });
    expect(errors).toEqual([]);
    await writeFile(
      artifactPath("portable-review.json"),
      JSON.stringify(
        {
          currentLinksRemapped: true,
          historicalCommentsUnchanged: true,
          opaquePluginUnchanged: true,
          twoUsers: true,
        },
        null,
        2,
      ),
    );
  } finally {
    await context.close();
  }
});

test("결정의 실제 이유·담당자·관련 프레임·검토 revision과 보드·투표를 두 계정에서 연결한다", async ({
  page,
  browser,
  request,
  baseURL,
}) => {
  await page.setViewportSize({ width: 2200, height: 1400 });
  const f = await fixture(request),
    canvas = await f.canvas("기능 로그인 검토");
  const context = await browser.newContext({
      viewport: { width: 2200, height: 1400 },
    }),
    peer = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  peer.on("pageerror", (error) => errors.push(error.message));
  try {
    await open(page, baseURL!, canvas.id, f.alice);
    await open(peer, baseURL!, canvas.id, f.bob);
    await add(page, "섹션");
    await rename(page, "로그인 기능 프레임");
    await add(page, "검토와 의사결정");
    await rename(page, "로그인 정책 결정");
    await commit(page, "X", "80");
    await commit(page, "Y", "80");
    await commit(page, "너비", "560");
    await commit(page, "높이", "900");
    const a = page.getByTestId("object-decision"),
      b = peer.getByTestId("object-decision");
    await expect(b).toHaveCount(1);
    await select(peer, "로그인 정책 결정");
    await a.press("Enter");
    await b.press("Enter");
    await a.getByText("결정의 이유 · 공동 편집", { exact: true }).click();
    await b.getByText("결정의 이유 · 공동 편집", { exact: true }).click();
    const reason =
      "로그인 실패를 줄이기 위해 만료 안내를 먼저 제공한다. 인수 조건은 재로그인 성공이다.";
    await a.locator(".cm-content").fill(reason);
    await expect(b.locator(".cm-content")).toContainText(reason);
    await a
      .getByLabel("검토 담당자", { exact: true })
      .selectOption(f.bob.user.id);
    await expect(b.getByLabel("검토 담당자", { exact: true })).toHaveValue(
      f.bob.user.id,
    );
    await expect
      .poll(async () =>
        (await f.read(canvas.id)).objects.some(
          (object) =>
            object.kind === "section" && object.title === "로그인 기능 프레임",
        ),
      )
      .toBe(true);
    const frame = (await f.read(canvas.id)).objects.find(
      (object) => object.kind === "section",
    )!;
    await a.getByLabel("관련 오브젝트", { exact: true }).selectOption(frame.id);
    await a.getByRole("button", { name: "연결", exact: true }).click();
    await expect(b.locator("li")).toContainText("로그인 기능 프레임");
    await expect(page.locator(".save-status")).toContainText(
      "팀 서버에 동기화됨",
    );
    const reviewedRevision = (await f.read(canvas.id)).revision;
    await a
      .getByRole("button", {
        name: "현재 버전을 검토 기준으로 기록",
        exact: true,
      })
      .click();
    await expect(b).toContainText(`검토한 문서 버전: ${reviewedRevision}`);
    await b.getByLabel("검토 상태", { exact: true }).selectOption("accepted");
    await expect(a.getByLabel("검토 상태", { exact: true })).toHaveValue(
      "accepted",
    );
    await Promise.all([
      a.getByRole("button", { name: "채택 투표 0표", exact: true }).click(),
      b
        .getByRole("button", { name: "보완 필요 투표 0표", exact: true })
        .click(),
    ]);
    await expect(
      a.getByRole("button", { name: "보완 필요 투표 1표", exact: true }),
    ).toBeVisible();
    await expect(
      b.getByRole("button", { name: "채택 투표 1표", exact: true }),
    ).toBeVisible();
    const decision = (await f.read(canvas.id)).objects.find(
      (object) => object.kind === "decision",
    )!;
    await add(page, "작업 보드");
    await rename(page, "로그인 구현 보드");
    await commit(page, "X", "720");
    await commit(page, "Y", "80");
    await commit(page, "너비", "800");
    await commit(page, "높이", "700");
    const boardA = page.getByTestId("object-board"),
      boardB = peer.getByTestId("object-board");
    await select(peer, "로그인 구현 보드");
    await boardA.press("Enter");
    await boardB.press("Enter");
    await boardA
      .getByLabel("새 카드 제목", { exact: true })
      .fill("만료 안내와 재로그인 검증");
    await boardA
      .getByRole("button", { name: "카드 추가", exact: true })
      .click();
    await boardA
      .getByLabel("만료 안내와 재로그인 검증 담당자", { exact: true })
      .selectOption(f.bob.user.id);
    await boardA
      .getByLabel("만료 안내와 재로그인 검증 참조", { exact: true })
      .selectOption(decision.id);
    await boardB
      .getByLabel("만료 안내와 재로그인 검증 이동", { exact: true })
      .selectOption("doing");
    await expect(
      boardB.getByLabel("만료 안내와 재로그인 검증 담당자", { exact: true }),
    ).toHaveValue(f.bob.user.id);
    await expect(
      boardB.getByLabel("만료 안내와 재로그인 검증 참조", { exact: true }),
    ).toHaveValue(decision.id);
    await expect(
      boardA.getByLabel("만료 안내와 재로그인 검증 이동", { exact: true }),
    ).toHaveValue("doing");
    await expect
      .poll(async () => {
        const doc = await f.read(canvas.id),
          savedDecision = doc.objects.find(
            (object) => object.id === decision.id,
          )!;
        const savedReview = review(savedDecision),
          card = Object.values(
            (
              doc.objects.find((object) => object.kind === "board")!.data
                .board as BoardData
            ).cards,
          )[0];
        return {
          text: savedDecision.text,
          assignee: savedReview.assigneeId,
          frame: savedReview.relatedIds?.[frame.id],
          reviewedRevision: savedReview.reviewedRevision,
          status: savedReview.status,
          decidedBy: savedReview.decidedBy,
          votes: Object.keys(savedReview.votes ?? {}).sort(),
          card: {
            assigneeId: card.assigneeId,
            relatedId: card.relatedId,
            columnId: card.columnId,
          },
        };
      })
      .toEqual({
        text: reason,
        assignee: f.bob.user.id,
        frame: true,
        reviewedRevision,
        status: "accepted",
        decidedBy: f.bob.user.id,
        votes: [f.alice.user.id, f.bob.user.id].sort(),
        card: {
          assigneeId: f.bob.user.id,
          relatedId: decision.id,
          columnId: "doing",
        },
      });
    await peer.reload();
    await expect(peer.locator(".save-status")).toContainText(
      "팀 서버에 동기화됨",
    );
    await select(peer, "로그인 정책 결정");
    await expect(peer.getByTestId("object-decision")).toContainText(
      `검토한 문서 버전: ${reviewedRevision}`,
    );
    await expect(
      peer
        .getByTestId("object-decision")
        .getByLabel("검토 담당자", { exact: true }),
    ).toHaveValue(f.bob.user.id);
    await page.screenshot({ path: artifactPath("decisions-board-owner.png") });
    await peer.screenshot({ path: artifactPath("decisions-review-peer.png") });
    await writeFile(
      artifactPath("decisions-board-verification.json"),
      JSON.stringify(
        {
          canvasTitle: canvas.title,
          reviewedRevision,
          reason,
          sharedAssignee: true,
          relatedFrame: true,
          twoIndependentVotes: true,
          boardCardReferencesDecisionWithVotes: true,
          statusAndActor: true,
          reloadedPeer: true,
          limits: [
            "The review records the current document revision explicitly; it is not an automatic declaration that external sources were reviewed.",
          ],
        },
        null,
        2,
      ),
      { flag: "wx" },
    );
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("기능 검토·API 설계·버그 재현 템플릿을 각각 GUI로 생성하고 두 계정에서 원문과 참조를 보존한다", async ({
  page,
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 2200, height: 1600 });
  const f = await fixture(request),
    context = await browser.newContext({
      viewport: { width: 2200, height: 1600 },
    }),
    peer = await context.newPage();
  const verified: Record<string, unknown>[] = [];
  const definitions = [
    {
      id: "feature",
      title: "기능 검토",
      kinds: ["board", "jsonschema"],
      children: ["구현·검토 작업", "인수 데이터 계약"],
      source: "검토 이유와 인수 조건을 기록하세요.",
    },
    {
      id: "api",
      title: "API 설계",
      kinds: ["openapi", "request"],
      children: ["API 계약", "명시적 요청 검증"],
      source: "요청·응답 계약과 선택 이유를 기록하세요.",
    },
    {
      id: "bug",
      title: "버그 재현",
      kinds: ["board", "table"],
      children: ["재현·수정 작업", "기대·실제 결과"],
      source: "재현 단계, 수정 근거와 재검증 결과를 기록하세요.",
    },
  ];
  try {
    for (const template of definitions) {
      const canvas = await f.canvas(`${template.title} 실제 템플릿`);
      await open(page, baseURL!, canvas.id, f.alice);
      await open(peer, baseURL!, canvas.id, f.bob);
      await add(page, `${template.title} 템플릿`);
      await expect
        .poll(async () => (await f.read(canvas.id)).objects.length)
        .toBe(4);
      const doc = await f.read(canvas.id),
        section = doc.objects.find((object) => object.kind === "section")!;
      const children = doc.objects.filter(
          (object) => object.parentId === section.id,
        ),
        decision = children.find((object) => object.kind === "decision")!;
      expect(section.title).toBe(template.title);
      expect(section.data.template).toEqual({ id: template.id, version: 1 });
      expect(children.map((object) => object.kind).sort()).toEqual(
        [...template.kinds, "decision"].sort(),
      );
      expect(
        children
          .filter((object) => object.kind !== "decision")
          .map((object) => object.title)
          .sort(),
      ).toEqual([...template.children].sort());
      expect(decision.text).toBe(template.source);
      const references = Object.keys(review(decision).relatedIds ?? {}).sort();
      expect(references).toEqual(
        children
          .filter((object) => object.id !== decision.id)
          .map((object) => object.id)
          .sort(),
      );
      const activePeer = peer
        .getByTestId("canvas-surface")
        .filter({ visible: true });
      for (const kind of template.kinds)
        await expect(activePeer.getByTestId(`object-${kind}`)).toHaveCount(1);
      const decisionB = activePeer.getByTestId("object-decision");
      await expect(decisionB).toHaveCount(1);
      await select(peer, decision.title);
      await decisionB.press("Enter");
      await decisionB
        .getByText("결정의 이유 · 공동 편집", { exact: true })
        .click();
      await expect(decisionB.locator(".cm-content")).toHaveText(
        template.source,
      );
      await decisionB
        .locator(".cm-content")
        .fill(`${template.source}\n한국어 실제 ${template.title} 원문 검토`);
      await expect
        .poll(
          async () =>
            (await f.read(canvas.id)).objects.find(
              (object) => object.id === decision.id,
            )!.text,
        )
        .toContain(`한국어 실제 ${template.title} 원문 검토`);
      await page.reload();
      await expect(page.locator(".save-status")).toContainText(
        "팀 서버에 동기화됨",
      );
      await select(page, decision.title);
      const decisionA = page
        .getByTestId("canvas-surface")
        .filter({ visible: true })
        .getByTestId("object-decision");
      await decisionA.press("Enter");
      await decisionA
        .getByText("결정의 이유 · 공동 편집", { exact: true })
        .click();
      await expect(decisionA.locator(".cm-content")).toContainText(
        `한국어 실제 ${template.title} 원문 검토`,
      );
      for (const title of template.children)
        await expect(
          decisionA.locator("li").filter({ hasText: title }),
        ).toHaveCount(1);
      const saved = await f.read(canvas.id);
      expect(
        Object.keys(
          review(saved.objects.find((object) => object.id === decision.id)!)
            .relatedIds ?? {},
        ).sort(),
      ).toEqual(references);
      await peer.screenshot({
        path: artifactPath(`template-${template.id}-peer.png`),
      });
      verified.push({
        id: template.id,
        title: template.title,
        objectCount: saved.objects.length,
        childKinds: children.map((object) => object.kind).sort(),
        originalReason: template.source,
        peerEditedReason: true,
        parentSection: true,
        relatedOriginalObjectIdsPreserved: true,
        reloadedOwner: true,
      });
    }
    await writeFile(
      artifactPath("templates-verification.json"),
      JSON.stringify(
        { templates: verified, mockedApi: false, independentAccounts: 2 },
        null,
        2,
      ),
      { flag: "wx" },
    );
  } finally {
    await context.close();
  }
});
