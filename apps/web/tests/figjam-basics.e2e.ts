import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { artifactPath } from "./artifacts";
import type { CanvasObject } from "../src/document";
import type { Design } from "../src/design";

type Auth = { token: string; user: { id: string; email: string } };
const password = "Figjam-fixture-password-2026!";
const command = (operations: unknown[]) => ({
  protocolVersion: 1,
  schemaVersion: 1,
  idempotencyKey: randomUUID(),
  operations,
});
async function fixture(request: APIRequestContext) {
  const stamp = randomUUID();
  const register = async (name: string): Promise<Auth> =>
    (
      await request.post("/api/register", {
        data: { name, email: `${name}-${stamp}@figjam.test`, password },
      })
    ).json();
  const alice = await register("board-owner"),
    bob = await register("board-peer"),
    headers = { Authorization: `Bearer ${alice.token}` };
  const { project } = await (
    await request.post("/api/projects", {
      headers,
      data: { title: "FigJam expression proof" },
    })
  ).json();
  const { canvas } = await (
    await request.post(`/api/projects/${project.id}/canvases`, {
      headers,
      data: { title: "Expressions" },
    })
  ).json();
  await request.post(`/api/projects/${project.id}/members`, {
    headers,
    data: { email: bob.user.email, role: "editor" },
  });
  return { alice, bob, headers, canvas, project };
}
async function open(page: Page, base: string, id: string, auth: Auth) {
  await page.goto(`${base}/#canvas=${id}`);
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
const object = (
  id: string,
  kind: string,
  x: number,
  y: number,
  text = "",
  data: Record<string, unknown> = {},
): CanvasObject => ({
  id,
  kind,
  title: id,
  text,
  x,
  y,
  width: 240,
  height: 180,
  z: 1,
  color: kind === "sticky" ? "#fff1a8" : "#fff",
  contentVersion: 1,
  data,
});
async function showTool(page: Page, title: "레이어" | "속성") {
  await page.getByRole("tab", { name: title, exact: true }).click();
}
async function select(page: Page, title: string, modifiers: "Shift"[] = []) {
  await showTool(page, "레이어");
  await page
    .getByRole("listbox", { name: "캔버스 오브젝트", exact: true })
    .getByRole("option", { name: title, exact: true })
    .click({ modifiers });
  await showTool(page, "속성");
}
async function add(page: Page, title: string) {
  await page
    .getByRole("button", { name: "오브젝트 더 보기", exact: true })
    .click();
  await page
    .locator(".object-menu")
    .getByRole("button", { name: title, exact: true })
    .click();
}

test("native 포인터 펜 실제입력·원본점 경로·동시참여자·개인undo·취소", async ({
  page,
  browser,
  request,
  baseURL,
}) => {
  const f = await fixture(request),
    context = await browser.newContext(),
    peer = await context.newPage();
  page.setDefaultTimeout(15000);
  context.setDefaultTimeout(15000);
  const read = async () =>
    (
      await request.get(`/api/canvases/${f.canvas.id}`, {
        headers: f.headers,
        timeout: 5000,
      })
    ).json() as Promise<{ objects: CanvasObject[]; revision: string }>;
  const strokes = (doc: { objects: CanvasObject[] }) =>
    doc.objects.filter(
      (o) =>
        o.kind === "path" &&
        (o.data.freehand as { namespace?: string })?.namespace ===
          "workanything.freehand.v1",
    );
  try {
    await open(page, baseURL!, f.canvas.id, f.alice);
    await open(peer, baseURL!, f.canvas.id, f.bob);
    await page
      .getByRole("button", { name: "펜 자유그리기", exact: true })
      .click();
    await page.getByLabel("펜 색상", { exact: true }).fill("#118833");
    await page.getByLabel("펜 두께", { exact: true }).fill("5");
    const surface = page.getByTestId("canvas-surface"),
      bounds = await surface.boundingBox();
    const start = { x: bounds!.x + 180, y: bounds!.y + 280 };
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    for (let i = 1; i <= 24; i++)
      await page.mouse.move(start.x + i * 7, start.y + Math.sin(i / 4) * 35);
    await expect(
      page.getByLabel("그리는 중인 획", { exact: true }),
    ).toBeVisible();
    expect(strokes(await read())).toHaveLength(0);
    await page.mouse.up();
    await expect.poll(async () => strokes(await read()).length).toBe(1);
    console.info("ink: native gesture committed and server readback confirmed");
    const stroke = strokes(await read())[0],
      points = Object.values((stroke.data.design as Design).path!.points!);
    expect(points.length).toBeGreaterThanOrEqual(24);
    expect(points.length).toBeLessThanOrEqual(2048);
    expect((stroke.data.design as Design).stroke).toMatchObject({
      color: "#118833",
      width: 5,
    });
    const peerStroke = peer.locator(
      `[data-object-id="${stroke.id}"] .design-path`,
    );
    await expect(peerStroke.locator("path[stroke]")).toHaveAttribute(
      "stroke-linecap",
      "round",
    );
    console.info("ink: peer SVG stroke has round caps");
    expect(
      await peerStroke.locator("path[stroke]").getAttribute("d"),
    ).toContain(" L ");
    console.info("ink: peer SVG contains the sampled path geometry");
    await page.getByRole("button", { name: "선택", exact: true }).click();
    console.info("ink: returned to selection tool");
    const unrelated = object(
      "peer-during-ink",
      "sticky",
      600,
      350,
      "peer must remain",
    );
    const mutation = await request.post(
      `/api/canvases/${f.canvas.id}/commands`,
      {
        headers: { Authorization: `Bearer ${f.bob.token}` },
        data: command([{ type: "create", object: unrelated }]),
      },
    );
    expect(mutation.ok()).toBe(true);
    await page.locator('[data-object-id="peer-during-ink"]').waitFor();
    console.info("ink: peer independent change received");
    await page.getByRole("button", { name: "실행 취소", exact: true }).click();
    await expect(peer.locator(`[data-object-id="${stroke.id}"]`)).toHaveCount(
      0,
    );
    expect((await read()).objects.some((o) => o.id === unrelated.id)).toBe(
      true,
    );
    await page.getByRole("button", { name: "다시 실행", exact: true }).click();
    await expect(peerStroke).toHaveCount(1);
    console.info("ink: personal undo and redo preserved peer change");
    const before = (await read()).revision;
    await page
      .getByRole("button", { name: "펜 자유그리기", exact: true })
      .click();
    await page.mouse.move(start.x, start.y + 120);
    await page.mouse.down();
    await page.mouse.move(start.x + 100, start.y + 160, { steps: 10 });
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await expect(
      page.getByLabel("그리는 중인 획", { exact: true }),
    ).toHaveCount(0);
    expect((await read()).revision).toBe(before);
    expect(strokes(await read())).toHaveLength(1);
    await page
      .getByRole("button", { name: "펜 자유그리기", exact: true })
      .click();
    await page.mouse.click(start.x + 240, start.y + 100);
    await expect.poll(async () => strokes(await read()).length).toBe(2);
    const dot = strokes(await read()).find((o) => o.id !== stroke.id)!;
    expect(
      Object.values((dot.data.design as Design).path!.points!),
    ).toHaveLength(2);
    await page.getByRole("button", { name: "선택", exact: true }).click();
    await page.screenshot({ path: artifactPath("figjam-native-ink.png") });
    await writeFile(
      artifactPath("figjam-ink-summary.json"),
      JSON.stringify(
        {
          nativePointerSamples: points.length,
          pathGeometryStored: true,
          oneStrokeUndoPreservesPeer: true,
          cancelRevisionUnchanged: true,
          roundCapDot: true,
        },
        null,
        2,
      ),
    );
  } finally {
    await context.close();
  }
});

test("도형선택·공동레이블·연결선과섹션·실제세Mermaid문법", async ({
  page,
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(120000);
  const f = await fixture(request),
    context = await browser.newContext({
      viewport: { width: 1600, height: 1100 },
    }),
    peer = await context.newPage();
  const read = async () =>
    (
      await request.get(`/api/canvases/${f.canvas.id}`, { headers: f.headers })
    ).json() as Promise<{ objects: CanvasObject[] }>;
  try {
    await open(page, baseURL!, f.canvas.id, f.alice);
    await open(peer, baseURL!, f.canvas.id, f.bob);
    await page
      .getByRole("button", { name: "사각형 추가", exact: true })
      .click();
    await page.getByLabel("오브젝트 이름", { exact: true }).fill("시작 도형");
    await page.getByLabel("X", { exact: true }).fill("30");
    await page.getByLabel("X", { exact: true }).press("Tab");
    await page.getByLabel("Y", { exact: true }).fill("60");
    await page.getByLabel("Y", { exact: true }).press("Tab");
    await page.getByLabel("기본 도형", { exact: true }).selectOption("ellipse");
    await page.locator(".inspector-editor [contenteditable=true]").fill("입력");
    let first = (await read()).objects.find((o) => o.title === "시작 도형")!;
    await expect(peer.locator(`[data-object-id="${first.id}"]`)).toHaveCSS(
      "border-radius",
      "50%",
    );
    await expect(
      peer.locator(`[data-object-id="${first.id}"] .shape-content`),
    ).toHaveText("입력");
    await page
      .getByRole("button", { name: "사각형 추가", exact: true })
      .click();
    await page.getByLabel("오브젝트 이름", { exact: true }).fill("도착 도형");
    await page.getByLabel("X", { exact: true }).fill("360");
    await page.getByLabel("X", { exact: true }).press("Tab");
    await page.getByLabel("Y", { exact: true }).fill("80");
    await page.getByLabel("Y", { exact: true }).press("Tab");
    await page.locator(".inspector-editor [contenteditable=true]").fill("검토");
    await select(page, "시작 도형", ["Shift"]);
    await page.getByRole("button", { name: "연결", exact: true }).click();
    await expect
      .poll(async () =>
        (await read()).objects.some((object) => object.kind === "connector"),
      )
      .toBe(true);
    const wire = (await read()).objects.find((o) => o.kind === "connector")!;
    await expect(
      page.getByRole("heading", {
        name: "연결선 레이블 · 실시간 공동 편집",
        exact: true,
      }),
    ).toBeVisible();
    await page
      .locator(".inspector-editor [contenteditable=true]")
      .fill("계약 확인");
    await expect(
      peer.locator(`[data-connector-id="${wire.id}"] .connector-label`),
    ).toHaveText("계약 확인");
    const oldPath = await peer
      .locator(`[data-connector-id="${wire.id}"] path`)
      .first()
      .getAttribute("d");
    await select(page, "도착 도형");
    await page.getByLabel("X", { exact: true }).fill("440");
    await page.getByLabel("X", { exact: true }).press("Tab");
    await expect(
      peer.locator(`[data-connector-id="${wire.id}"] path`).first(),
    ).not.toHaveAttribute("d", oldPath!);
    await add(page, "섹션");
    await page.getByLabel("오브젝트 이름", { exact: true }).fill("검토 영역");
    await page.getByLabel("X", { exact: true }).fill("800");
    await page.getByLabel("X", { exact: true }).press("Tab");
    await showTool(peer, "레이어");
    await expect(
      peer.getByRole("option", { name: "검토 영역", exact: true }),
    ).toBeVisible();
    await showTool(peer, "속성");
    const diagrams = [
      object(
        "mermaid-flow",
        "mermaid",
        20,
        350,
        "flowchart LR\n Idea[기획] --> Review[검토] --> Done[완료]",
      ),
      object(
        "mermaid-sequence",
        "mermaid",
        350,
        350,
        "sequenceDiagram\n participant A as 기획\n participant B as 개발\n A->>B: 검토\n B-->>A: 승인",
      ),
      object(
        "mermaid-state",
        "mermaid",
        680,
        350,
        "stateDiagram-v2\n [*] --> Draft\n Draft --> Ready: approve\n Ready --> [*]",
      ),
    ];
    for (const diagram of diagrams) {
      diagram.width = 320;
      diagram.height = 280;
    }
    expect(
      (
        await request.post(`/api/canvases/${f.canvas.id}/commands`, {
          headers: f.headers,
          data: command(diagrams.map((object) => ({ type: "create", object }))),
        })
      ).ok(),
    ).toBe(true);
    await page.getByRole("button", { name: "모두 보기", exact: true }).click();
    await peer.getByRole("button", { name: "모두 보기", exact: true }).click();
    for (const target of [page, peer])
      for (const diagram of diagrams) {
        const rendered = target.locator(
          `[data-object-id="${diagram.id}"] .mermaid-view svg`,
        );
        await expect(rendered).toBeVisible();
        expect(
          await rendered.locator("path,rect,line").count(),
        ).toBeGreaterThan(0);
      }
    const broken = "flowchart LR\n [unfinished";
    expect(
      (
        await request.post(`/api/canvases/${f.canvas.id}/commands`, {
          headers: f.headers,
          data: command([
            {
              type: "textDelete",
              id: diagrams[0].id,
              index: 0,
              length: diagrams[0].text.length,
            },
            { type: "textInsert", id: diagrams[0].id, index: 0, text: broken },
          ]),
        })
      ).ok(),
    ).toBe(true);
    await expect(
      peer.locator(`[data-object-id="${diagrams[0].id}"]`),
    ).toContainText("Mermaid 구문 오류");
    expect(
      (
        await request.post(`/api/canvases/${f.canvas.id}/commands`, {
          headers: f.headers,
          data: command([
            {
              type: "textDelete",
              id: diagrams[0].id,
              index: 0,
              length: broken.length,
            },
            {
              type: "textInsert",
              id: diagrams[0].id,
              index: 0,
              text: diagrams[0].text,
            },
          ]),
        })
      ).ok(),
    ).toBe(true);
    await expect(
      peer.locator(`[data-object-id="${diagrams[0].id}"] .mermaid-view svg`),
    ).toBeVisible();
    await page.screenshot({
      path: artifactPath("figjam-shapes-connectors-mermaid.png"),
    });
    await writeFile(
      artifactPath("figjam-diagrams-summary.json"),
      JSON.stringify(
        {
          shapeChoices: ["rectangle", "ellipse"],
          sharedShapeLabel: true,
          sharedConnectorLabel: true,
          endpointMoveUpdatesPath: true,
          sectionCreated: true,
          mermaid: ["flowchart", "sequenceDiagram", "stateDiagram-v2"],
          realBothBrowserSvg: true,
          syntaxFailureAndRecovery: true,
        },
        null,
        2,
      ),
    );
  } finally {
    await context.close();
  }
});

test("이모지·포스트잇의팀의견·실제URL이미지와MP4·로컬재생상태·접근오류", async ({
  page,
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(120000);
  const f = await fixture(request),
    context = await browser.newContext(),
    peer = await context.newPage(),
    videoPath = artifactPath("figjam-link-video.mp4");
  execFileSync(
    process.env.WA_TEST_FFMPEG ?? "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc=size=320x180:rate=15:duration=2",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      "-n",
      videoPath,
    ],
    { stdio: "pipe" },
  );
  await writeFile(
    artifactPath("figjam-video-fixture-tool.txt"),
    execFileSync(process.env.WA_TEST_FFMPEG ?? "ffmpeg", ["-version"], {
      encoding: "utf8",
    }).split("\n")[0] +
      "\nSynthetic testsrc, 320x180, 15fps, 2s; verification only, not bundled in the product.\n",
  );
  const video = await readFile(videoPath);
  const observed: { path: string; authorization: boolean }[] = [];
  let png = Buffer.alloc(0);
  const server = createServer((req, res) => {
    observed.push({
      path: req.url ?? "",
      authorization: !!req.headers.authorization,
    });
    res.setHeader("Access-Control-Allow-Origin", "*");
    if (req.url === "/image.png") {
      res.writeHead(200, {
        "Content-Type": "image/png",
        "Content-Length": png.length,
      });
      res.end(png);
    } else if (req.url === "/movie.mp4") {
      res.writeHead(200, {
        "Content-Type": "video/mp4",
        "Content-Length": video.length,
      });
      res.end(video);
    } else {
      res.writeHead(404);
      res.end("missing");
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    await open(page, baseURL!, f.canvas.id, f.alice);
    await open(peer, baseURL!, f.canvas.id, f.bob);
    png = Buffer.from(
      await page.evaluate(() => {
        const c = document.createElement("canvas");
        c.width = 80;
        c.height = 40;
        c.getContext("2d")!.fillStyle = "#a428ef";
        c.getContext("2d")!.fillRect(0, 0, 80, 40);
        return c.toDataURL().split(",")[1];
      }),
      "base64",
    );
    await add(page, "이모지");
    await page.getByLabel("오브젝트 이름", { exact: true }).fill("팀 반응");
    await page.getByLabel("이모지", { exact: true }).fill("👍✨");
    await expect(peer.locator(".emoji-object")).toHaveText("👍✨");
    const comments = page.locator(".inspector .data-comments");
    await comments
      .getByLabel("의견 내용", { exact: true })
      .fill("이 방향에 동의");
    await comments
      .getByRole("button", { name: "의견 남기기", exact: true })
      .click();
    await select(peer, "팀 반응");
    await expect(peer.locator(".inspector .data-comments")).toContainText(
      "이 방향에 동의",
    );
    await page
      .getByRole("button", { name: "포스트잇 추가", exact: true })
      .click();
    await page
      .getByLabel("오브젝트 이름", { exact: true })
      .fill("팀 의견 메모");
    await page
      .locator(".inspector-editor [contenteditable=true]")
      .fill("기획과 구현의 다음 검토");
    await expect(peer.locator(".object-sticky .text-preview")).toContainText(
      "기획과 구현의 다음 검토",
    );
    await add(page, "이미지");
    await page
      .getByLabel("오브젝트 이름", { exact: true })
      .fill("URL 원본 이미지");
    await page
      .getByLabel("원본 URL", { exact: true })
      .fill(`${origin}/image.png`);
    for (const target of [page, peer])
      await expect
        .poll(() =>
          target
            .locator(".object-image img")
            .evaluate((img: HTMLImageElement) => ({
              ready: img.complete,
              width: img.naturalWidth,
              height: img.naturalHeight,
            })),
        )
        .toEqual({ ready: true, width: 80, height: 40 });
    const link = page
      .getByRole("region", { name: "이미지 crop와 좌표 의견", exact: true })
      .getByRole("link", { name: "원본 링크 열기", exact: true });
    await expect(link).toHaveAttribute("href", `${origin}/image.png`);
    const opened = page.waitForEvent("popup");
    await link.click();
    const popup = await opened;
    await popup.waitForLoadState();
    expect(popup.url()).toBe(`${origin}/image.png`);
    await popup.close();
    await add(page, "동영상");
    await page
      .getByLabel("오브젝트 이름", { exact: true })
      .fill("URL 원본 영상");
    await page
      .getByLabel("원본 URL", { exact: true })
      .fill(`${origin}/movie.mp4`);
    const own = page.getByTestId("object-video"),
      remote = peer.getByTestId("object-video");
    await expect
      .poll(() =>
        own.locator("video").evaluate((el: HTMLVideoElement) => ({
          width: el.videoWidth,
          height: el.videoHeight,
          duration: el.duration,
        })),
      )
      .toEqual({ width: 320, height: 180, duration: 2 });
    await expect
      .poll(() =>
        remote
          .locator("video")
          .evaluate((el: HTMLVideoElement) => el.readyState),
      )
      .toBeGreaterThanOrEqual(1);
    await own.locator("video").evaluate(async (el: HTMLVideoElement) => {
      el.muted = true;
      await el.play();
    });
    await expect(
      own.getByLabel("이 기기 미디어 상태", { exact: true }),
    ).toContainText("재생 중");
    await expect
      .poll(() =>
        own.locator("video").evaluate((el: HTMLVideoElement) => el.currentTime),
      )
      .toBeGreaterThan(0.1);
    await expect(
      remote.getByLabel("이 기기 미디어 상태", { exact: true }),
    ).toContainText("일시 정지");
    await own.locator("video").evaluate((el: HTMLVideoElement) => el.pause());
    await expect(
      own.getByLabel("이 기기 미디어 상태", { exact: true }),
    ).toContainText("일시 정지");
    await expect(
      own.getByRole("link", { name: "원본 링크 열기", exact: true }),
    ).toHaveAttribute("href", `${origin}/movie.mp4`);
    await select(page, "URL 원본 이미지");
    await page
      .getByLabel("원본 URL", { exact: true })
      .fill(`${origin}/missing.png`);
    await expect(page.locator(".object-image")).toContainText(
      "원본에 접근할 수 없습니다",
    );
    await expect(peer.locator(".object-image")).toContainText(
      "원본에 접근할 수 없습니다",
    );
    expect(observed.some((row) => row.authorization)).toBe(false);
    await page.screenshot({
      path: artifactPath("figjam-links-media-emoji.png"),
    });
    await writeFile(
      artifactPath("figjam-media-summary.json"),
      JSON.stringify(
        {
          emoji: "👍✨",
          peerComment: true,
          stickyBodyShared: true,
          linkedImage: { width: 80, height: 40 },
          linkedVideo: {
            width: 320,
            height: 180,
            duration: 2,
            actualPlayback: true,
            participantPlaybackIsLocal: true,
          },
          explicitSourceLinks: true,
          noWorkAnythingAuthorizationToExternalOrigin: true,
          missingImageReported: true,
          fixtureRequests: observed,
        },
        null,
        2,
      ),
    );
  } finally {
    await context.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
