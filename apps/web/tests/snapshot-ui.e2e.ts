import { test, expect, type Page } from "@playwright/test";
import { chmod, readFile, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { PDFDocument, rgb } from "pdf-lib";
import { artifactPath, TEST_RUN_DIR } from "./artifacts";

type Auth = {
  token: string;
  user: { id: string; name: string; email: string };
};
test("실제 GUI 이력 복원·익명 고정 캔버스·첨부와 정적 HTML·권한 회수", async ({
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(150000);
  // Failure traces may contain the fixture's read headers. Keep the run private.
  await chmod(TEST_RUN_DIR, 0o700);
  const stamp = randomUUID().slice(0, 8),
    ownerContext = await browser.newContext(),
    peerContext = await browser.newContext(),
    anonymousContext = await browser.newContext();
  const owner = await ownerContext.newPage(),
    peer = await peerContext.newPage(),
    anonymous = await anonymousContext.newPage();
  const errors: string[] = [],
    outbound: string[] = [];
  const cleanupShares: { id: string; token: string }[] = [];
  for (const page of [owner, peer, anonymous])
    page.on("pageerror", (error) => errors.push(error.message));
  anonymous.on("request", (req) => {
    if (
      /^https?:/.test(req.url()) &&
      new URL(req.url()).origin !== new URL(baseURL!).origin
    )
      outbound.push(new URL(req.url()).origin);
  });
  try {
    const register = async (name: string): Promise<Auth> =>
      (
        await request.post("/api/register", {
          data: {
            name,
            email: `snapshot-ui-${name}-${stamp}@example.test`,
            password: "Test-passphrase-2026!",
          },
        })
      ).json();
    const alice = await register("Alice"),
      bob = await register("Bob"),
      headers = { Authorization: `Bearer ${alice.token}` };
    const { project } = await (
      await request.post("/api/projects", {
        headers,
        data: { title: "검토한 내용을 함께 게시" },
      })
    ).json();
    expect(
      (
        await request.post(`/api/projects/${project.id}/members`, {
          headers,
          data: { email: bob.user.email, role: "editor" },
        })
      ).ok(),
    ).toBe(true);
    const { canvas } = await (
      await request.post(`/api/projects/${project.id}/canvases`, {
        headers,
        data: { title: "고정 검토 자료" },
      })
    ).json();
    const upload = async (name: string, mimeType: string, buffer: Buffer) => {
      const response = await request.post(
        `/api/projects/${project.id}/assets`,
        { headers, multipart: { file: { name, mimeType, buffer } } },
      );
      expect(response.ok()).toBe(true);
      return (await response.json()).asset;
    };
    const imageBytes = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="180" height="120"><rect width="180" height="120" fill="#2559d6"/><text x="15" y="65" fill="white">FROZEN ASSET</text><script>parent.__snapshotScript=true;fetch("https://snapshot-leak.invalid/asset")</script></svg>',
    );
    const image = await upload("original.svg", "image/svg+xml", imageBytes);
    const pdf = await PDFDocument.create();
    pdf.addPage([300, 200]).drawText("STATIC PDF FIRST PAGE", {
      x: 24,
      y: 120,
      size: 16,
      color: rgb(0.1, 0.2, 0.4),
    });
    pdf
      .addPage([300, 200])
      .drawText("SECOND PAGE IN ORIGINAL", { x: 24, y: 100, size: 14 });
    const pdfAsset = await upload(
      "review.pdf",
      "application/pdf",
      Buffer.from(await pdf.save()),
    );
    const rate = 8000,
      audioBytes = Buffer.alloc(44 + rate * 2);
    audioBytes.write("RIFF", 0);
    audioBytes.writeUInt32LE(audioBytes.length - 8, 4);
    audioBytes.write("WAVEfmt ", 8);
    audioBytes.writeUInt32LE(16, 16);
    audioBytes.writeUInt16LE(1, 20);
    audioBytes.writeUInt16LE(1, 22);
    audioBytes.writeUInt32LE(rate, 24);
    audioBytes.writeUInt32LE(rate * 2, 28);
    audioBytes.writeUInt16LE(2, 32);
    audioBytes.writeUInt16LE(16, 34);
    audioBytes.write("data", 36);
    audioBytes.writeUInt32LE(rate * 2, 40);
    for (let i = 0; i < rate; i++)
      audioBytes.writeInt16LE(
        Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 2000),
        44 + i * 2,
      );
    const audio = await upload("review.wav", "audio/wav", audioBytes),
      videoPath = artifactPath("snapshot-video.mp4");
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
    const video = await upload(
      "review.mp4",
      "video/mp4",
      await readFile(videoPath),
    );
    const make = (
      id: string,
      kind: string,
      x: number,
      y: number,
      data: unknown = {},
      text = "",
    ) => ({
      id,
      kind,
      title: id,
      x,
      y,
      width: 400,
      height: 260,
      z: 0,
      color: "#ffffff",
      text,
      data,
      contentVersion: 1,
    });
    const seed = [
      make("표 원문", "table", 0, 0, {
        table: {
          columns: {
            a: { id: "a", label: "작업", order: 0 },
            b: { id: "b", label: "결과", order: 1 },
          },
          rows: {
            r: { id: "r", order: 0, cells: { a: "협업 검토", b: "검증 완료" } },
          },
        },
      }),
      make("팀 보드", "board", 420, 0, {
        board: {
          columns: { c: { id: "c", title: "다음 작업", order: 0 } },
          cards: {
            card: {
              id: "card",
              title: "공유 링크 확인",
              columnId: "c",
              order: 0,
            },
          },
        },
      }),
      make(
        "의사결정",
        "decision",
        840,
        0,
        {
          review: {
            namespace: "workanything.review.v1",
            status: "accepted",
            votes: { [alice.user.id]: "yes" },
            comments: {},
            options: { yes: { id: "yes", title: "채택", order: 0 } },
          },
        },
        "검토 후 채택한 안",
      ),
      make("공유 요청 결과", "request", 0, 280, {
        request: {
          method: "GET",
          urlTemplate: "https://snapshot-leak.invalid/never-execute",
          snapshots: {
            s: {
              id: "s",
              order: 0,
              observedAt: "2026-10-21T00:00:00Z",
              status: 200,
              elapsedMs: 12,
              truncated: false,
              request: {
                method: "GET",
                url: "https://snapshot-leak.invalid/never-execute",
              },
              body: '{"result":"공유한 응답 원문"}',
            },
          },
        },
      }),
      {
        ...make("PDF 검토 원본", "pdf", 420, 280, { url: pdfAsset.url }),
        height: 420,
      },
      make("고정 이미지", "image", 840, 280, { url: image.url }),
      make("오디오 원본", "audio", 0, 720, { url: audio.url }),
      make("영상 원본", "video", 420, 720, { url: video.url }),
      make(
        "복원 대상",
        "sticky",
        840,
        720,
        {},
        '원래 본문 <script>window.__snapshotScript=true;fetch("https://snapshot-leak.invalid/text")</script>',
      ),
    ];
    const state = async () =>
      await (
        await request.get(`/api/canvases/${canvas.id}`, { headers })
      ).json();
    const command = async (auth: Auth, operations: unknown[]) => {
      const response = await request.post(
        `/api/canvases/${canvas.id}/commands`,
        {
          headers: { Authorization: `Bearer ${auth.token}` },
          data: {
            protocolVersion: 1,
            schemaVersion: 1,
            idempotencyKey: randomUUID(),
            expectedRevision: null,
            operations,
          },
        },
      );
      expect(response.ok()).toBe(true);
      return response.json();
    };
    const initial = (
      await command(
        alice,
        seed.map((object) => ({ type: "create", object })),
      )
    ).revision;
    const getObject = async (id: string) =>
      (await state()).objects.find(
        (object: { id: string }) => object.id === id,
      );
    const comment = (id: string) => ({
      id,
      authorId: bob.user.id,
      authorName: "Bob",
      text: `팀원 의견 ${id}`,
      createdAt: new Date().toISOString(),
      anchor: { kind: "object" },
    });
    let decision = await getObject("의사결정");
    decision.data.review.comments.before = comment("before");
    await command(bob, [
      { type: "patch", id: decision.id, changes: { data: decision.data } },
    ]);
    await command(alice, [
      {
        type: "patch",
        id: "복원 대상",
        changes: { title: "수정된 검토 제목" },
      },
    ]);
    const login = async (page: Page, auth: Auth) => {
      await page.goto(`/#canvas=${canvas.id}`);
      await page.evaluate(
        (value) =>
          localStorage.setItem("workanything.auth.v1", JSON.stringify(value)),
        auth,
      );
      await page.reload();
      await expect(page.getByRole("status")).toContainText("서버에 저장됨");
    };
    await login(owner, alice);
    await login(peer, bob);
    await owner
      .getByRole("button", { name: "이력·고정 공유", exact: true })
      .click();
    const dialog = owner.getByRole("dialog", { name: "버전 이력과 고정 공유" });
    await dialog.getByLabel("복원 이유").fill("팀이 함께 확인한 원문으로 복원");
    await dialog
      .locator(`[data-revision="${initial}"]`)
      .getByRole("button", { name: "이 버전 비교" })
      .click();
    await expect(dialog.getByLabel("복원 변경 diff")).toContainText(
      '"value": "복원 대상"',
    );
    await dialog
      .getByRole("checkbox", {
        name: "현재 공동 편집 문서에 이 변경을 적용합니다",
      })
      .check();
    await owner.screenshot({
      path: artifactPath("snapshot-history-preview.png"),
    });
    await dialog
      .getByRole("button", { name: "검토한 버전으로 복원", exact: true })
      .click();
    await expect
      .poll(async () => (await getObject("복원 대상")).title)
      .toBe("복원 대상");
    await dialog.getByRole("button", { name: "닫기", exact: true }).click();
    decision = await getObject("의사결정");
    decision.data.review.comments.later = comment("later");
    await command(bob, [
      { type: "patch", id: decision.id, changes: { data: decision.data } },
    ]);
    await owner.getByRole("button", { name: "실행 취소", exact: true }).click();
    await expect
      .poll(async () =>
        Object.keys((await getObject("의사결정")).data.review.comments).sort(),
      )
      .toEqual(["before", "later"]);
    await expect(peer.locator('[data-object-id="복원 대상"]')).toHaveAttribute(
      "aria-label",
      "수정된 검토 제목",
    );
    await owner
      .getByRole("button", { name: "이력·고정 공유", exact: true })
      .click();
    await dialog
      .getByRole("button", { name: "고정 공유 관리", exact: true })
      .click();
    await dialog.getByLabel("스냅샷 공유 대상").selectOption("ticket");
    await dialog
      .getByRole("button", { name: "현재 버전 게시", exact: true })
      .click();
    const firstLink = await dialog.getByLabel("고정 공유 링크").inputValue(),
      query = new URLSearchParams(new URL(firstLink).hash.slice(1)),
      snapshotId = query.get("snapshot")!,
      ticket = query.get("ticket")!;
    cleanupShares.push({ id: snapshotId, token: alice.token });
    expect(await dialog.getByLabel("고정 공유 링크").getAttribute("type")).toBe(
      "password",
    );
    await dialog.getByLabel("고정 공유 링크").scrollIntoViewIfNeeded();
    expect(
      await dialog
        .locator(".history-panel")
        .evaluate((element) => element.scrollWidth <= element.clientWidth),
    ).toBe(true);
    await owner.screenshot({
      path: artifactPath("snapshot-history-dialog.png"),
      mask: [dialog.getByLabel("고정 공유 링크")],
    });
    await anonymous.clock.install();
    await anonymous.goto(firstLink);
    await expect(
      anonymous.getByRole("heading", { name: "고정 검토 자료", exact: true }),
    ).toBeVisible();
    const frozen = anonymous.frameLocator('iframe[title="고정 캔버스"]');
    await expect(
      frozen.getByRole("cell", { name: "협업 검토", exact: true }),
    ).toBeVisible();
    await expect(
      frozen.getByText("공유 링크 확인", { exact: true }),
    ).toBeVisible();
    await expect(frozen.getByText("채택 · 1표", { exact: true })).toBeVisible();
    await expect(
      frozen.getByText('{"result":"공유한 응답 원문"}', { exact: true }),
    ).toBeVisible();
    await expect(
      frozen.getByText("팀원 의견 before", { exact: true }),
    ).toBeVisible();
    await expect
      .poll(() =>
        frozen
          .getByAltText("PDF 검토 원본 · PDF 첫 페이지")
          .evaluate((element: HTMLImageElement) => element.naturalWidth),
      )
      .toBeGreaterThan(100);
    await expect
      .poll(() =>
        frozen
          .locator("audio")
          .evaluate((element: HTMLAudioElement) => element.duration),
      )
      .toBe(1);
    await expect
      .poll(() =>
        frozen
          .locator("video")
          .evaluate((element: HTMLVideoElement) => element.videoWidth),
      )
      .toBe(320);
    expect(
      await anonymous.evaluate(() =>
        Boolean(
          (window as unknown as { __snapshotScript?: boolean })
            .__snapshotScript,
        ),
      ),
    ).toBe(false);
    expect(
      await frozen.locator("body").evaluate((element) =>
        Boolean(
          (
            element.ownerDocument.defaultView as unknown as {
              __snapshotScript?: boolean;
            }
          ).__snapshotScript,
        ),
      ),
    ).toBe(false);
    const frozenImage = await frozen
      .getByAltText("고정 이미지")
      .getAttribute("src");
    expect(frozenImage).toContain("data:image/svg+xml;base64,");
    const downloadEvent = anonymous.waitForEvent("download");
    await anonymous
      .getByRole("button", { name: "문서와 첨부 다운로드" })
      .click();
    const download = await downloadEvent,
      bytes = await readFile((await download.path())!),
      source = JSON.parse(bytes.toString());
    expect(source.schemaVersion).toBe(1);
    expect(source.readOnly).toBe(true);
    expect(source.objects).toHaveLength(seed.length);
    expect(
      source.assets.find((asset: { id: string }) => asset.id === image.id)
        .base64,
    ).toBe(imageBytes.toString("base64"));
    const apiSource = await (
      await request.get(`/api/snapshots/${snapshotId}/versions/1/download`, {
        headers: { "X-Snapshot-Ticket": ticket },
      })
    ).json();
    expect(source).toEqual(apiSource);
    await anonymous.getByLabel("스냅샷 배율").selectOption("0.75");
    await anonymous.screenshot({
      path: artifactPath("snapshot-viewer-desktop.png"),
      fullPage: true,
    });
    await anonymous.setViewportSize({ width: 390, height: 844 });
    await anonymous.getByLabel("스냅샷 배율").selectOption("0.25");
    expect(
      await anonymous.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await anonymous.screenshot({
      path: artifactPath("snapshot-viewer-mobile.png"),
      fullPage: true,
    });
    const newImage = await upload(
      "new.svg",
      "image/svg+xml",
      Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="180" height="120"><rect width="180" height="120" fill="red"/></svg>',
      ),
    );
    await command(alice, [
      {
        type: "patch",
        id: "고정 이미지",
        changes: {
          data: { ...(await getObject("고정 이미지")).data, url: newImage.url },
        },
      },
      { type: "patch", id: "복원 대상", changes: { title: "게시 후 새 원문" } },
    ]);
    await expect
      .poll(async () => (await owner.getByRole("status").textContent()) ?? "")
      .toContain("서버에 저장됨");
    const shareRow = dialog.locator(`[data-snapshot-id="${snapshotId}"]`);
    await shareRow
      .getByRole("button", { name: "현재 문서로 새 버전 게시" })
      .click();
    await expect(shareRow).toContainText("버전 2");
    const secondLink = await dialog.getByLabel("고정 공유 링크").inputValue();
    expect(
      new URLSearchParams(new URL(secondLink).hash.slice(1)).get("generation"),
    ).toBe("2");
    expect(await frozen.getByAltText("고정 이미지").getAttribute("src")).toBe(
      frozenImage,
    );
    await anonymous.evaluate((value) => {
      location.hash = new URL(value).hash;
    }, secondLink);
    await expect(frozen.locator('[data-wa-id="복원 대상"]')).toHaveAttribute(
      "aria-label",
      "게시 후 새 원문",
    );
    expect(
      await frozen.getByAltText("고정 이미지").getAttribute("src"),
    ).not.toBe(frozenImage);
    await shareRow
      .getByRole("button", { name: "기존 링크 회수하고 새 링크 발급" })
      .click();
    await expect
      .poll(
        async () =>
          (await dialog.getByLabel("고정 공유 링크").inputValue()) !==
          secondLink,
      )
      .toBe(true);
    const rotated = await dialog.getByLabel("고정 공유 링크").inputValue();
    await anonymous.clock.fastForward(30001);
    await expect(anonymous.getByRole("alert")).toContainText("열 수 없습니다");
    await expect(anonymous.locator('iframe[title="고정 캔버스"]')).toHaveCount(
      0,
    );
    await anonymous.evaluate((value) => {
      location.hash = new URL(value).hash;
    }, rotated);
    await expect(
      anonymous.locator('iframe[title="고정 캔버스"]'),
    ).toBeVisible();
    await shareRow
      .getByRole("button", { name: "공유 회수", exact: true })
      .click();
    await anonymous.getByRole("button", { name: "접근 상태 확인" }).click();
    await expect(anonymous.getByRole("alert")).toContainText("열 수 없습니다");
    await dialog.getByRole("button", { name: "닫기", exact: true }).click();
    for (const format of ["html", "tailwind"]) {
      await owner
        .getByRole("button", { name: "가져오기/내보내기", exact: true })
        .click();
      const panel = owner.getByRole("region", { name: "가져오기와 내보내기" });
      await panel.getByLabel("출력 형식").selectOption(format);
      const pending = owner.waitForEvent("download");
      await panel
        .getByRole("button", { name: "파일 내보내기", exact: true })
        .click();
      const file = await pending,
        html = (await readFile((await file.path())!)).toString();
      expect(html).toContain("script-src 'none'");
      expect(html).not.toMatch(/<script[\s>]/i);
      if (format === "tailwind") expect(html).toContain("[width:");
      const exported = await anonymousContext.newPage();
      const external: string[] = [];
      exported.on("request", (request) => {
        if (/^https?:/.test(request.url())) external.push(request.url());
      });
      await exported.setContent(html);
      await expect(
        exported.getByRole("cell", { name: "협업 검토", exact: true }),
      ).toBeVisible();
      await expect(
        exported.getByText("공유 링크 확인", { exact: true }),
      ).toBeVisible();
      expect(
        await exported.evaluate(() =>
          Boolean(
            (window as unknown as { __snapshotScript?: boolean })
              .__snapshotScript,
          ),
        ),
      ).toBe(false);
      expect(external).toEqual([]);
      await exported.close();
      await panel
        .getByRole("button", { name: "입출력 닫기", exact: true })
        .click();
    }
    await owner
      .getByRole("button", { name: "이력·고정 공유", exact: true })
      .click();
    await dialog.getByLabel("스냅샷 공유 대상").selectOption("members");
    await dialog
      .getByRole("button", { name: "현재 버전 게시", exact: true })
      .click();
    const memberLink = await dialog.getByLabel("고정 공유 링크").inputValue();
    const member = await peerContext.newPage();
    await member.clock.install();
    await member.goto(memberLink);
    await expect(member.locator('iframe[title="고정 캔버스"]')).toBeVisible();
    await anonymous.goto(memberLink);
    await expect(anonymous.getByRole("alert")).toContainText("열 수 없습니다");
    expect(
      (
        await request.post(`/api/projects/${project.id}/members`, {
          headers,
          data: { email: bob.user.email, role: "viewer" },
        })
      ).ok(),
    ).toBe(true);
    await peer
      .getByRole("button", { name: "이력·고정 공유", exact: true })
      .click();
    const viewerPanel = peer.getByRole("dialog", {
      name: "버전 이력과 고정 공유",
    });
    await expect(
      viewerPanel.getByRole("button", { name: "현재 버전 게시", exact: true }),
    ).toBeDisabled();
    await viewerPanel
      .getByRole("button", { name: "닫기", exact: true })
      .click();
    expect(
      (
        await request.post(`/api/projects/${project.id}/members`, {
          headers,
          data: { email: bob.user.email, role: "none" },
        })
      ).ok(),
    ).toBe(true);
    await member.clock.fastForward(30001);
    await expect(member.getByRole("alert")).toContainText("열 수 없습니다");
    await expect(member.locator('iframe[title="고정 캔버스"]')).toHaveCount(0);
    const empty = (
      await (
        await request.post(`/api/projects/${project.id}/canvases`, {
          headers,
          data: { title: "빈 공유" },
        })
      ).json()
    ).canvas;
    const publishedEmpty = await (
      await request.post(`/api/canvases/${empty.id}/snapshots`, {
        headers,
        data: { visibility: "ticket" },
      })
    ).json();
    await anonymous.goto(
      `${baseURL}/#${new URLSearchParams({ snapshot: publishedEmpty.snapshot.id, generation: "1", ticket: publishedEmpty.ticket })}`,
    );
    await expect(
      anonymous.getByRole("heading", {
        name: "표시할 캔버스 오브젝트가 없습니다",
      }),
    ).toBeVisible();
    await anonymous.evaluate(() => {
      location.hash = "snapshot=invalid&generation=not-a-number";
    });
    await expect(anonymous.getByRole("alert")).toContainText(
      "버전 번호를 확인",
    );
    expect(outbound).toEqual([]);
    expect(errors).toEqual([]);
    await writeFile(
      artifactPath("snapshot-ui-summary.json"),
      JSON.stringify(
        {
          guiHistoryPreviewConfirmRestore: true,
          guiPersonalUndoPreservesPeer: true,
          anonymousWithoutLogin: true,
          tablesBoardsVotesRequestBodiesShown: true,
          actualPDFThumbnail: true,
          audioAndVideoMetadataDecoded: true,
          immutableImageBytes: true,
          htmlAndTailwindStandalone: true,
          generatedScriptsNotExecuted: true,
          noExternalRequests: true,
          downloadSchemaMatchesServerAndOriginalAssets: true,
          ticketOnlyHashHeader: true,
          hashChangeTicketAndGeneration: true,
          periodicRotationRevocation: true,
          memberAuthFallbackAndRevocation: true,
          viewerCannotPublish: true,
          emptyAndInvalidStates: true,
          desktopAndMobileZoom: true,
          screenshotsMaskSecrets: true,
          artifactDirectoryPrivate: true,
        },
        null,
        2,
      ) + "\n",
    );
  } finally {
    for (const share of cleanupShares)
      await request
        .delete(`/api/snapshots/${share.id}`, {
          headers: { Authorization: `Bearer ${share.token}` },
        })
        .catch(() => {});
    await ownerContext.close();
    await peerContext.close();
    await anonymousContext.close();
  }
});
