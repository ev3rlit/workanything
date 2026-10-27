import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { PDFDocument } from "pdf-lib";
import { artifactPath } from "./artifacts";
const run = promisify(execFile),
  repository = fileURLToPath(new URL("../../../", import.meta.url));

/** Measure the rendered viewport in document coordinates, independently of
 * the camera-follow implementation and its choice of pixel translation. */
async function worldViewport(page: Page) {
  return page.locator(".canvas-surface:visible").evaluate((surface) => {
    const world = surface.querySelector<HTMLElement>(".canvas-world");
    if (!world) throw Error("그리기 영역의 world가 없습니다");
    const bounds = surface.getBoundingClientRect();
    const matrix = new DOMMatrixReadOnly(getComputedStyle(world).transform);
    const inverse = matrix.inverse();
    const points = [
      { x: 0, y: 0 },
      { x: bounds.width, y: 0 },
      { x: 0, y: bounds.height },
      { x: bounds.width, y: bounds.height },
    ].map((point) => inverse.transformPoint(point));
    const left = Math.min(...points.map((point) => point.x));
    const right = Math.max(...points.map((point) => point.x));
    const top = Math.min(...points.map((point) => point.y));
    const bottom = Math.max(...points.map((point) => point.y));
    return {
      viewport: { width: bounds.width, height: bounds.height },
      world: {
        left,
        right,
        top,
        bottom,
        width: right - left,
        height: bottom - top,
      },
      center: { x: (left + right) / 2, y: (top + bottom) / 2 },
      renderedTransform: { x: matrix.e, y: matrix.f, zoom: matrix.a },
    };
  });
}
async function followingGeometry(presenter: Page, recipient: Page) {
  let latest:
    | {
        presenter: Awaited<ReturnType<typeof worldViewport>>;
        recipient: Awaited<ReturnType<typeof worldViewport>>;
      }
    | undefined;
  await expect
    .poll(async () => {
      const [source, view] = await Promise.all([
        worldViewport(presenter),
        worldViewport(recipient),
      ]);
      latest = { presenter: source, recipient: view };
      // A differently sized viewport must retain the same world center and
      // contain the presenter's visible rectangle. At least one extent fits.
      return {
        sameWorldCenter:
          Math.hypot(
            view.center.x - source.center.x,
            view.center.y - source.center.y,
          ) < 0.25,
        containsPresenter:
          view.world.left <= source.world.left + 0.5 &&
          view.world.right >= source.world.right - 0.5 &&
          view.world.top <= source.world.top + 0.5 &&
          view.world.bottom >= source.world.bottom - 0.5,
        fittedExtent:
          Math.abs(view.world.width - source.world.width) < 0.5 ||
          Math.abs(view.world.height - source.world.height) < 0.5,
      };
    })
    .toEqual({
      sameWorldCenter: true,
      containsPresenter: true,
      fittedExtent: true,
    });
  return latest!;
}
test("팀 문서함·공통 분류·발표 순서·선택 발표·따라가기·보기 링크·실제 PDF", async ({
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(90000);
  const contexts = await Promise.all([
      browser.newContext(),
      browser.newContext(),
    ]),
    pages = await Promise.all(contexts.map((c) => c.newPage()));
  const register = async (name: string) =>
    (
      await request.post("/api/register", {
        data: {
          name,
          email: `team-${randomUUID()}@example.test`,
          password: "Test-passphrase-2026!",
        },
      })
    ).json();
  const a = await register("Team Alice"),
    b = await register("Team Bob"),
    headers = { Authorization: `Bearer ${a.token}` };
  const ownerCameraMessages: { x: number; y: number; zoom: number }[] = [];
  pages[0].on("websocket", (socket) => {
    socket.on("framereceived", ({ payload }) => {
      try {
        const message = JSON.parse(String(payload)) as {
          type?: string;
          userId?: string;
          camera?: { x: number; y: number; zoom: number };
        };
        if (
          message.type === "presence" &&
          message.userId === a.user.id &&
          message.camera
        )
          ownerCameraMessages.push(message.camera);
      } catch {
        /* Binary/other control frames are not camera presence. */
      }
    });
  });
  const { project } = await (
    await request.post("/api/projects", {
      headers,
      data: { title: "팀 발표 실제 검증" },
    })
  ).json();
  await request.post(`/api/projects/${project.id}/members`, {
    headers,
    data: { email: b.user.email, role: "editor" },
  });
  const create = async (title: string) =>
    (
      await (
        await request.post(`/api/projects/${project.id}/canvases`, {
          headers,
          data: { title },
        })
      ).json()
    ).canvas;
  const canvas = await create("공유 검토 순서"),
    draft = await create("새로운 초안"),
    system = await create("팀 디자인 시스템");
  const info = (status: string, category: string) => ({
    id: "workanything-canvas-info",
    kind: "canvas-info",
    x: 0,
    y: 0,
    width: 1,
    height: 1,
    data: {
      canvasInfo: {
        namespace: "workanything.canvas-info.v1",
        status,
        category,
      },
    },
  });
  const command = async (id: string, objects: unknown[]) => {
    const response = await request.post(`/api/canvases/${id}/commands`, {
      headers,
      data: {
        protocolVersion: 1,
        schemaVersion: 1,
        idempotencyKey: randomUUID(),
        expectedRevision: null,
        operations: objects.map((object) => ({ type: "create", object })),
      },
    });
    expect(response.ok()).toBe(true);
  };
  await command(draft.id, [info("draft", "board")]);
  await command(system.id, [info("active", "design-system")]);
  const frames = [
    ["a", "첫 시안", 1],
    ["b", "두 번째 시안", 0],
    ["c", "마지막 검토", 2],
  ].map(([id, title, order], i) => ({
    id,
    kind: "frame",
    title,
    x: i * 500,
    y: 30,
    width: 440,
    height: 280,
    z: i,
    data: {
      presentation: { namespace: "workanything.presentation.v1", order },
      design: {
        layout: { direction: "none", widthMode: "fixed", heightMode: "fixed" },
      },
    },
  }));
  await command(canvas.id, [
    ...frames,
    ...frames.map((f) => ({
      id: `text-${f.id}`,
      kind: "text",
      title: `본문 ${f.id}`,
      text: `실제 슬라이드 ${f.title}`,
      x: 30,
      y: 40,
      width: 350,
      height: 100,
      parentId: f.id,
      data: { design: { typography: { fontSize: 24 } } },
    })),
  ]);
  const state = async (id = canvas.id) =>
    (await request.get(`/api/canvases/${id}`, { headers })).json();
  const login = async (page: Page, auth: unknown) => {
    await page.goto(`${baseURL}/#canvas=${canvas.id}`);
    await page.evaluate(
      (value) =>
        localStorage.setItem("workanything.auth.v1", JSON.stringify(value)),
      auth,
    );
    await page.reload();
    await expect(page.locator(".save-status")).toContainText(
      "팀 서버에 동기화됨",
    );
  };
  try {
    await Promise.all(pages.map((page, i) => login(page, i ? a : b)));
    const owner = pages[1],
      peer = pages[0];
    await owner
      .getByRole("button", { name: "문서함으로", exact: true })
      .click();
    await expect(owner.getByRole("region", { name: "문서함" })).toBeVisible();
    await expect(
      owner.getByRole("button", { name: "새로운 초안 열기", exact: true }),
    ).toBeVisible();
    await owner
      .getByRole("button", { name: "이 기기 최근", exact: true })
      .click();
    await expect(
      owner.getByRole("button", { name: "공유 검토 순서 열기", exact: true }),
    ).toBeVisible();
    await expect(
      owner.getByRole("button", { name: "새로운 초안 열기", exact: true }),
    ).toHaveCount(0);
    await owner.getByRole("button", { name: "초안", exact: true }).click();
    await expect(
      owner.getByRole("button", { name: "새로운 초안 열기", exact: true }),
    ).toBeVisible();
    await expect(
      owner.getByRole("button", { name: "팀 디자인 시스템 열기", exact: true }),
    ).toHaveCount(0);
    await owner.getByRole("button", { name: "모든 문서", exact: true }).click();
    await owner.getByRole("button", { name: "목록 보기", exact: true }).click();
    await expect(owner.locator(".document-list")).toBeVisible();
    await owner.getByLabel("문서 정렬", { exact: true }).selectOption("title");
    await owner.getByLabel("새로운 초안 선택", { exact: true }).check();
    await owner.getByLabel("팀 디자인 시스템 선택", { exact: true }).check();
    await owner.getByRole("button", { name: "보관", exact: true }).click();
    await expect
      .poll(async () => [
        (await state(draft.id)).objects[0].data.canvasInfo.status,
        (await state(system.id)).objects[0].data.canvasInfo.status,
      ])
      .toEqual(["archived", "archived"]);
    await owner
      .getByRole("button", { name: "이번 분류 되돌리기", exact: true })
      .click();
    await expect
      .poll(
        async () => (await state(draft.id)).objects[0].data.canvasInfo.status,
      )
      .toBe("draft");
    await owner
      .getByRole("button", { name: "목록 색인 재생성", exact: true })
      .click();
    await expect(
      owner.getByRole("button", { name: "공유 검토 순서 열기", exact: true }),
    ).toBeVisible();
    await owner.screenshot({ path: artifactPath("team-dashboard.png") });
    await owner.getByRole("button", { name: "격자 보기", exact: true }).click();
    await owner.screenshot({ path: artifactPath("team-dashboard-grid.png") });
    await owner.setViewportSize({ width: 390, height: 844 });
    await expect
      .poll(() =>
        owner.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      )
      .toBe(true);
    await owner.screenshot({ path: artifactPath("team-dashboard-mobile.png") });
    await owner.setViewportSize({ width: 1440, height: 1000 });
    await owner
      .getByRole("button", { name: "공유 검토 순서 열기", exact: true })
      .click();
    await expect(owner.locator(".save-status")).toContainText(
      "팀 서버에 동기화됨",
    );
    await owner
      .getByRole("button", { name: "발표·검토 순서", exact: true })
      .click();
    const panel = owner.getByRole("complementary", { name: "발표 설정" });
    await expect(panel.locator("li").first()).toContainText("두 번째 시안");
    await panel
      .getByRole("button", { name: "첫 시안 위로", exact: true })
      .click();
    await expect(panel.locator("li").first()).toContainText("첫 시안");
    await expect
      .poll(
        async () =>
          (await state()).objects.find((o: { id: string }) => o.id === "a").data
            .presentation.order,
      )
      .toBe(0);
    await owner.keyboard.press("Escape");
    await owner.getByRole("button", { name: "실행 취소", exact: true }).click();
    await expect
      .poll(
        async () =>
          (await state()).objects.find((o: { id: string }) => o.id === "a").data
            .presentation.order,
      )
      .toBe(1);
    // Editor order is shared; presentation choice and camera follow are ephemeral.
    await panel.getByLabel("마지막 검토 발표 선택", { exact: true }).uncheck();
    await panel
      .getByRole("button", { name: "2개 선택 발표", exact: true })
      .click();
    const stage = owner.getByRole("region", { name: "프레임 발표" });
    await expect(stage.locator("header")).toContainText("두 번째 시안");
    await expect(stage.locator("iframe")).toHaveAttribute("sandbox", "");
    await owner.keyboard.press("ArrowRight");
    await expect(stage.locator("header")).toContainText("첫 시안");
    await owner.keyboard.press("End");
    await expect(stage.locator("header")).toContainText("2 / 2");
    await peer
      .getByRole("combobox", { name: "참여자 따라가기", exact: true })
      .selectOption({ label: "Team Alice · 발표 중 따라가기" });
    const followed = await followingGeometry(owner, peer);
    await writeFile(
      artifactPath("team-follow-world-geometry.json"),
      JSON.stringify(followed, null, 2) + "\n",
    );
    await peer.screenshot({
      path: artifactPath("team-follow-world-viewport.png"),
    });
    const beforeManual = await worldViewport(peer);
    await peer.getByRole("button", { name: "확대", exact: true }).click();
    await expect(
      peer.getByRole("combobox", { name: "참여자 따라가기", exact: true }),
    ).toHaveValue("");
    await expect(
      peer.getByRole("button", { name: "따라가기 종료", exact: true }),
    ).toHaveCount(0);
    await peer.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    const afterManual = await worldViewport(peer);
    expect(afterManual.world.width).toBeLessThan(beforeManual.world.width);
    const messagesBeforeNavigation = ownerCameraMessages.length;
    await owner.keyboard.press("Home");
    await expect(stage.locator("header")).toContainText("두 번째 시안");
    await expect
      .poll(async () =>
        Math.abs(
          (await worldViewport(owner)).center.x - followed.presenter.center.x,
        ),
      )
      .toBeGreaterThan(100);
    const ownerAfterNavigation = await worldViewport(owner);
    await expect
      .poll(() =>
        ownerCameraMessages
          .slice(messagesBeforeNavigation)
          .some(
            (camera) =>
              Math.abs(camera.x - ownerAfterNavigation.renderedTransform.x) <
                0.01 &&
              Math.abs(camera.y - ownerAfterNavigation.renderedTransform.y) <
                0.01 &&
              Math.abs(
                camera.zoom - ownerAfterNavigation.renderedTransform.zoom,
              ) < 0.01,
          ),
      )
      .toBe(true);
    const peerAfterNavigation = await worldViewport(peer);
    expect(
      Math.hypot(
        peerAfterNavigation.center.x - afterManual.center.x,
        peerAfterNavigation.center.y - afterManual.center.y,
      ),
    ).toBeLessThan(0.25);
    expect(
      Math.abs(peerAfterNavigation.world.width - afterManual.world.width),
    ).toBeLessThan(0.5);
    await peer.screenshot({
      path: artifactPath("team-manual-zoom-stopped-follow.png"),
    });
    // Rejoin explicitly so the original stop-follow control is tested too.
    await owner.keyboard.press("End");
    await expect(stage.locator("header")).toContainText("첫 시안");
    await peer
      .getByRole("combobox", { name: "참여자 따라가기", exact: true })
      .selectOption({ label: "Team Alice · 발표 중 따라가기" });
    await followingGeometry(owner, peer);
    await owner
      .getByRole("button", { name: "발표 전체 화면", exact: true })
      .click();
    await expect
      .poll(() => owner.evaluate(() => !!document.fullscreenElement))
      .toBe(true);
    await owner.screenshot({ path: artifactPath("team-presentation.png") });
    await owner.getByRole("button", { name: "발표 종료", exact: true }).click();
    await expect(stage).toHaveCount(0);
    await peer
      .getByRole("button", { name: "따라가기 종료", exact: true })
      .click();
    await owner
      .getByRole("button", { name: "발표·검토 순서", exact: true })
      .click();
    const download = owner.waitForEvent("download");
    await panel
      .getByRole("button", { name: "선택 PDF 출력", exact: true })
      .click();
    const pdf = await download,
      pdfPath = artifactPath("team-selected-slides.pdf");
    await pdf.saveAs(pdfPath);
    const parsed = await PDFDocument.load(await readFile(pdfPath));
    expect(parsed.getPageCount()).toBe(2);
    expect(
      parsed.getPages().every((p) => p.getWidth() > 400 && p.getHeight() > 250),
    ).toBe(true);
    await panel
      .getByLabel("슬라이드별 PDF를 ZIP으로 저장", { exact: true })
      .check();
    const zipDownload = owner.waitForEvent("download");
    await panel
      .getByRole("button", { name: "선택 PDF 출력", exact: true })
      .click();
    const zipPath = artifactPath("team-slide-pdfs.zip");
    await (await zipDownload).saveAs(zipPath);
    expect((await readFile(zipPath)).subarray(0, 2).toString()).toBe("PK");
    await owner.goto(`${baseURL}/#canvas=${canvas.id}&frame=a&view=1`);
    await expect(owner.locator(".local-view-banner")).toContainText(
      "보기 링크",
    );
    await expect(
      owner.getByRole("button", { name: "포스트잇 추가", exact: true }),
    ).toBeDisabled();
    await expect(owner.locator('[data-object-id="a"]')).toHaveClass(/selected/);
    await owner
      .getByRole("button", { name: "내 권한으로 편집 모드", exact: true })
      .click();
    await expect(
      owner.getByRole("button", { name: "포스트잇 추가", exact: true }),
    ).toBeEnabled();
    const indexed = await (
      await request.get("/api/dashboard", { headers })
    ).json();
    expect(
      indexed.documents.some((d: { id: string }) => d.id === canvas.id),
    ).toBe(true);
    await writeFile(
      artifactPath("team-summary.json"),
      JSON.stringify(
        {
          dashboardBatchAndInverse: true,
          derivedIndexRebuilt: true,
          twoUsersSharedFrameOrder: true,
          ownUndoRestoresOrder: true,
          presentationSelection: ["b", "a"],
          keyboard: true,
          fullscreen: true,
          peerCameraFollow: true,
          cameraFollowWorldRect: followed,
          siblingChromeManualZoomCancelsFollow: true,
          peerRemainsFixedAfterReceivedPresenterNavigation: {
            afterManual,
            peerAfterNavigation,
          },
          viewOnlyLink: true,
          pdfPages: parsed.getPageCount(),
          separatePdfsZip: true,
          sourceTruth: "common CRDT objects; derived navigation index only",
          cameraStoredInDocument: false,
        },
        null,
        2,
      ),
    );
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
  }
});

test("명시적 실제 실행 캡처 비교·실제 Node 테스트 로그 구간 ingest·소스/버전/댓글·두 사용자 반영", async ({
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(90000);
  const root = await mkdtemp(join(tmpdir(), "wa-team-ci-")),
    contexts = await Promise.all([browser.newContext(), browser.newContext()]),
    pages = await Promise.all(contexts.map((c) => c.newPage()));
  try {
    await writeFile(
      join(root, "check.test.mjs"),
      "import test from 'node:test';import assert from 'node:assert/strict';test('real sum assertion',()=>{assert.equal(2+3,5)});console.log('reviewed actual execution segment');\n",
    );
    await run("git", ["init"], { cwd: root });
    await run("git", ["add", "check.test.mjs"], { cwd: root });
    await run(
      "git",
      [
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=fixture@example.test",
        "commit",
        "-m",
        "test fixture",
      ],
      { cwd: root },
    );
    const reportPath = join(root, "report.json");
    await run(
      "node",
      [
        join(repository, "scripts/ci/record.mjs"),
        "--allow-process",
        "--output",
        reportPath,
        "--cwd",
        root,
        "--workspace",
        "test-app",
        "--scenario",
        "실제 Node 회귀 검사",
        "--",
        "node",
        "--test",
        "check.test.mjs",
      ],
      { cwd: repository },
    );
    const report = JSON.parse(await readFile(reportPath, "utf8"));
    expect(report.exitCode).toBe(0);
    expect(report.log).toContain("real sum assertion");
    expect(report.source.revision).toMatch(/^[a-f0-9]{40}$/);
    expect((await stat(reportPath)).mode & 0o777).toBe(0o600);
    await writeFile(
      join(root, "failed.test.mjs"),
      "import test from 'node:test';import assert from 'node:assert/strict';test('actual failing assertion',()=>assert.equal(2+3,6));",
    );
    const failedReportPath = join(root, "failed-report.json");
    await expect(
      run(
        "node",
        [
          join(repository, "scripts/ci/record.mjs"),
          "--allow-process",
          "--output",
          failedReportPath,
          "--cwd",
          root,
          "--workspace",
          "test-app",
          "--scenario",
          "실제 실패 검사",
          "--",
          "node",
          "--test",
          "failed.test.mjs",
        ],
        { cwd: repository },
      ),
    ).rejects.toBeDefined();
    const failedReport = JSON.parse(await readFile(failedReportPath, "utf8"));
    expect(failedReport.exitCode).toBe(1);
    expect(failedReport.log).toContain("actual failing assertion");
    const timeoutPath = join(root, "timeout-report.json");
    await expect(
      run(
        "node",
        [
          join(repository, "scripts/ci/record.mjs"),
          "--allow-process",
          "--output",
          timeoutPath,
          "--cwd",
          root,
          "--workspace",
          "test-app",
          "--timeout",
          "1",
          "--",
          "node",
          "-e",
          "setInterval(()=>{},1000)",
        ],
        { cwd: repository },
      ),
    ).rejects.toBeDefined();
    expect(JSON.parse(await readFile(timeoutPath, "utf8")).timedOut).toBe(true);
    await writeFile(
      artifactPath("team-actual-test-report.json"),
      await readFile(reportPath),
      { mode: 0o600 },
    );
    await writeFile(
      artifactPath("team-actual-failure-report.json"),
      await readFile(failedReportPath),
      { mode: 0o600 },
    );
    await writeFile(
      artifactPath("team-actual-timeout-report.json"),
      await readFile(timeoutPath),
      { mode: 0o600 },
    );
    const register = async (name: string) =>
        (
          await request.post("/api/register", {
            data: {
              name,
              email: `evidence-${randomUUID()}@example.test`,
              password: "Test-passphrase-2026!",
            },
          })
        ).json(),
      a = await register("Evidence Alice"),
      b = await register("Evidence Bob"),
      headers = { Authorization: `Bearer ${a.token}` };
    const { project } = await (
      await request.post("/api/projects", {
        headers,
        data: { title: "실행 근거" },
      })
    ).json();
    await request.post(`/api/projects/${project.id}/members`, {
      headers,
      data: { email: b.user.email, role: "editor" },
    });
    const { canvas } = await (
      await request.post(`/api/projects/${project.id}/canvases`, {
        headers,
        data: { title: "시안과 실제 실행 결과" },
      })
    ).json();
    const runtime = await browser.newPage();
    await runtime.setContent(
      "<!doctype html><html><head><style>body{margin:0;background:#edf4ff;font:24px sans-serif}main{padding:50px}button{background:#2559d6;color:white;padding:16px}</style></head><body><main><h1>실제 실행 화면</h1><button>실제 버튼</button></main></body></html>",
    );
    await runtime.setViewportSize({ width: 640, height: 360 });
    const png = await runtime.screenshot();
    await runtime.close();
    await writeFile(artifactPath("team-runtime-original.png"), png);
    const uploaded = await (
      await request.post(`/api/projects/${project.id}/assets`, {
        headers,
        multipart: {
          file: {
            name: "explicit-runtime.png",
            mimeType: "image/png",
            buffer: png,
          },
        },
      })
    ).json();
    await request.post(`/api/canvases/${canvas.id}/commands`, {
      headers,
      data: {
        protocolVersion: 1,
        schemaVersion: 1,
        idempotencyKey: randomUUID(),
        expectedRevision: null,
        operations: [
          {
            type: "create",
            object: {
              id: "frame",
              kind: "frame",
              title: "구현 전 시안",
              x: 20,
              y: 20,
              width: 640,
              height: 360,
              data: { design: { layout: { direction: "none" } } },
            },
          },
          {
            type: "create",
            object: {
              id: "label",
              kind: "text",
              title: "시안 제목",
              text: "시안에 있는 제목",
              x: 50,
              y: 50,
              width: 400,
              height: 100,
              parentId: "frame",
            },
          },
          {
            type: "create",
            object: {
              id: "runtime",
              kind: "browser",
              title: "명시적 외부 실행 캡처",
              x: 720,
              y: 20,
              width: 400,
              height: 300,
              data: {
                snapshot: {
                  kind: "browser",
                  url: uploaded.asset.url,
                  observedAt: new Date().toISOString(),
                  source: {
                    revision: report.source.revision,
                    fingerprint: report.source.fingerprint,
                    status: "reported",
                    verification: "external-browser-capture",
                  },
                },
              },
            },
          },
        ],
      },
    });
    for (const [i, auth] of [a, b].entries()) {
      await pages[i].goto(`${baseURL}/#canvas=${canvas.id}`);
      await pages[i].evaluate(
        (value) =>
          localStorage.setItem("workanything.auth.v1", JSON.stringify(value)),
        auth,
      );
      await pages[i].reload();
      await expect(pages[i].locator(".save-status")).toContainText(
        "팀 서버에 동기화됨",
      );
    }
    const page = pages[0];
    await page
      .getByRole("option", { name: "구현 전 시안", exact: true })
      .click();
    await page
      .getByRole("button", { name: "실행·검증 비교", exact: true })
      .click();
    const dialog = page.getByRole("dialog", {
      name: "실행·검증 비교",
      exact: true,
    });
    await expect(
      dialog.getByAltText("명시적으로 저장한 실행 캡처"),
    ).toBeVisible();
    await expect(dialog.locator("iframe")).toHaveAttribute("sandbox", "");
    await dialog
      .getByLabel("비교 배치", { exact: true })
      .selectOption("overlay");
    await dialog
      .getByRole("slider", { name: "실행 캡처 불투명도" })
      .fill("0.35");
    await expect(dialog.locator(".comparison-runtime")).toHaveCSS(
      "opacity",
      "0.35",
    );
    await page.screenshot({ path: artifactPath("team-comparison.png") });
    await dialog
      .getByRole("button", { name: "테스트·CI 근거", exact: true })
      .click();
    await dialog
      .getByLabel("실제 실행 보고서 JSON", { exact: true })
      .setInputFiles(reportPath);
    const line =
      report.log
        .split(/\r?\n/)
        .findIndex((s: string) =>
          s.includes("reviewed actual execution segment"),
        ) + 1;
    expect(line).toBeGreaterThan(0);
    await dialog
      .getByLabel("공유 로그 시작 행", { exact: true })
      .fill(String(line));
    await dialog
      .getByLabel("공유 로그 끝 행", { exact: true })
      .fill(String(line));
    await expect(
      dialog.getByLabel("공유할 로그 미리보기", { exact: true }),
    ).toContainText("reviewed actual execution segment");
    await dialog
      .getByLabel("선택한 로그 구간과 공유할 내용을 확인했습니다", {
        exact: true,
      })
      .check();
    await dialog
      .getByRole("button", { name: "검토한 결과 문서에 연결", exact: true })
      .click();
    await expect(dialog.getByRole("status")).toContainText("공통 문서에 저장");
    const state = async () =>
      await (
        await request.get(`/api/canvases/${canvas.id}`, { headers })
      ).json();
    await expect
      .poll(
        async () =>
          (await state()).objects.filter(
            (o: { data: { evidence?: unknown } }) => o.data.evidence,
          ).length,
      )
      .toBe(1);
    const evidence = (await state()).objects.find(
      (o: { data: { evidence?: unknown } }) => o.data.evidence,
    );
    expect(evidence.data.evidence.source.revision).toBe(report.source.revision);
    expect(evidence.data.evidence.verifiedExecution).toBe(false);
    expect(evidence.text).toContain("reviewed actual execution segment");
    expect(evidence.text).not.toContain("real sum assertion");
    expect(evidence.data.evidence.log.start).toBe(line);
    expect(evidence.data.evidence.targetIds).toEqual(["frame"]);
    await expect(
      pages[1].locator(`[data-object-id="${evidence.id}"]`),
    ).toContainText("reviewed actual execution segment");
    await dialog
      .locator(".team-evidence-detail")
      .getByLabel("의견 내용", { exact: true })
      .fill("실제 실행 로그 구간을 확인했습니다.");
    await dialog
      .locator(".team-evidence-detail")
      .getByRole("button", { name: "의견 남기기", exact: true })
      .click();
    await expect
      .poll(
        async () =>
          Object.values(
            (await state()).objects.find(
              (o: { id: string }) => o.id === evidence.id,
            ).data.review.comments,
          ).length,
      )
      .toBe(1);
    await page.screenshot({ path: artifactPath("team-evidence.png") });
    await dialog
      .getByLabel("실제 실행 보고서 JSON", { exact: true })
      .setInputFiles(failedReportPath);
    await expect(dialog.locator(".team-report-preview h3")).toContainText(
      "실패",
    );
    expect(
      (await state()).objects.filter(
        (o: { data: { evidence?: unknown } }) => o.data.evidence,
      ).length,
    ).toBe(1);
    await writeFile(
      artifactPath("team-evidence-summary.json"),
      JSON.stringify(
        {
          actualLocalCommand: "node --test check.test.mjs",
          actualExitCode: report.exitCode,
          actualFailureExitCode: failedReport.exitCode,
          failedResultPreviewNoAutoPublish: true,
          actualTimeoutKilled: true,
          privateReportMode: "0600",
          actualGitRevision: report.source.revision,
          logSha256: report.logSha256,
          sharedLogRange: { start: line, end: line },
          wholeLogNotShared: true,
          actualBrowserScreenshot: true,
          sourceVerification:
            "external-browser-capture; client reported, not server attested",
          sideAndOverlay: true,
          twoUserReflection: true,
          comment: true,
        },
        null,
        2,
      ),
    );
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
    await rm(root, { recursive: true, force: true });
  }
});
