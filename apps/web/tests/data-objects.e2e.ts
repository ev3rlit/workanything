import {
  expect,
  test,
  type Page,
  type APIRequestContext,
} from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { execFileSync, spawnSync } from "node:child_process";
import { PDFDocument, rgb } from "pdf-lib";
import { artifactPath } from "./artifacts";
import openapiFixture from "./fixtures/openapi3.json" with { type: "json" };

test("실제 MP4 디코드·메타데이터·영상 구간 의견", async ({
  page,
  request,
  baseURL,
}) => {
  const binary = process.env.WA_TEST_FFMPEG ?? "ffmpeg",
    probe = spawnSync(binary, ["-version"], { encoding: "utf8" });
  test.skip(
    probe.error !== undefined,
    "테스트 영상 생성용 ffmpeg가 필요합니다. 영상 검증을 통과한 것은 아닙니다.",
  );
  const path = artifactPath("review-video.mp4");
  execFileSync(
    binary,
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
      path,
    ],
    { stdio: "pipe" },
  );
  await writeFile(
    artifactPath("video-fixture-tool.txt"),
    probe.stdout.split("\n")[0] +
      "\nffmpeg synthetic testsrc, 320x180, 15fps, 2s. No external media.\n",
    { flag: "wx" },
  );
  const f = await fixture(request);
  await open(page, baseURL!, f.canvas.id, f.owner);
  await add(page, "동영상");
  await page.getByLabel("미디어 파일 첨부").setInputFiles(path);
  const video = page.getByTestId("object-video");
  await expect(video.getByLabel("미디어 재생 시간")).toContainText("00:00:02");
  await expect
    .poll(
      async () =>
        await video.locator("video").evaluate((element: HTMLVideoElement) => ({
          width: element.videoWidth,
          height: element.videoHeight,
          ready: element.readyState,
        })),
    )
    .toMatchObject({ width: 320, height: 180 });
  await video.getByLabel("의견 시작 시간").fill("0.25");
  await video.getByLabel("의견 끝 시간").fill("1.25");
  await video.getByLabel("의견 내용").fill("영상 구간 확인");
  await video.getByRole("button", { name: "의견 남기기", exact: true }).click();
  await video
    .getByRole("button", { name: "00:00:00.250–00:00:01.250", exact: true })
    .click();
  expect(
    await video
      .locator("video")
      .evaluate((element: HTMLVideoElement) => element.currentTime),
  ).toBeCloseTo(0.25, 1);
  await expect
    .poll(
      async () =>
        await video
          .locator("video")
          .evaluate((element: HTMLVideoElement) => element.readyState),
    )
    .toBeGreaterThanOrEqual(2);
  await page.screenshot({ path: artifactPath("data-video-anchor.png") });
  await expect(page.locator(".save-status")).toContainText("서버에 저장됨");
});

async function fixture(request: APIRequestContext) {
  const stamp = `${Date.now()}-${randomUUID().slice(0, 5)}`,
    register = async (name: string) => {
      const response = await request.post("/api/register", {
        data: {
          name,
          email: `data-${name}-${stamp}@example.test`,
          password: "Test-passphrase-2026!",
        },
      });
      expect(response.ok()).toBeTruthy();
      return response.json();
    },
    owner = await register("owner"),
    member = await register("member"),
    headers = { Authorization: `Bearer ${owner.token}` },
    project = (
      await (
        await request.post("/api/projects", {
          headers,
          data: { title: "데이터 공동 검토" },
        })
      ).json()
    ).project,
    canvas = (
      await (
        await request.post(`/api/projects/${project.id}/canvases`, {
          headers,
          data: { title: "셀·의견·응답" },
        })
      ).json()
    ).canvas;
  await request.post(`/api/projects/${project.id}/members`, {
    headers,
    data: { email: member.user.email, role: "editor" },
  });
  return { owner, member, headers, project, canvas };
}
async function open(
  page: Page,
  baseURL: string,
  canvas: string,
  auth: unknown,
) {
  await page.goto(`${baseURL}/#canvas=${canvas}`);
  await page.evaluate(
    (auth) =>
      localStorage.setItem("workanything.auth.v1", JSON.stringify(auth)),
    auth,
  );
  await page.reload();
  await expect(page.locator(".save-status")).toContainText("서버에 저장됨");
}
async function select(page: Page, title: string) {
  await page
    .getByRole("listbox", { name: "캔버스 오브젝트" })
    .getByRole("option", { name: title, exact: true })
    .click();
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
function object(
  kind: string,
  title: string,
  text = "",
  data: Record<string, unknown> = {},
) {
  return {
    id: randomUUID(),
    kind,
    title,
    text,
    data,
    x: 120,
    y: 100,
    width: 600,
    height: 500,
    z: 1,
    color: "#ffffff",
    contentVersion: 1,
  };
}
async function seed(
  request: APIRequestContext,
  canvas: string,
  headers: Record<string, string>,
  objects: unknown[],
) {
  const response = await request.post(`/api/canvases/${canvas}/commands`, {
    headers,
    data: {
      protocolVersion: 1,
      schemaVersion: 1,
      idempotencyKey: randomUUID(),
      operations: objects.map((object) => ({ type: "create", object })),
    },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
}

test("실제 데이터 공동 편집: 두 사용자 셀·댓글·투표와 CSV·보드·템플릿", async ({
  browser,
  request,
  baseURL,
}) => {
  const f = await fixture(request),
    ownerContext = await browser.newContext({
      viewport: { width: 1600, height: 1100 },
    }),
    memberContext = await browser.newContext({
      viewport: { width: 1600, height: 1100 },
    }),
    owner = await ownerContext.newPage(),
    member = await memberContext.newPage(),
    errors: string[] = [];
  owner.on("pageerror", (e) => errors.push(e.message));
  member.on("pageerror", (e) => errors.push(e.message));
  await open(owner, baseURL!, f.canvas.id, f.owner);
  await open(member, baseURL!, f.canvas.id, f.member);
  await add(owner, "표·CSV");
  await owner.getByLabel("오브젝트 이름").fill("팀 표");
  await expect(member.getByTestId("object-table")).toHaveCount(1);
  const ownerTable = owner.getByTestId("object-table"),
    memberTable = member.getByTestId("object-table"),
    cellsA = ownerTable.locator("tbody td input"),
    cellsB = memberTable.locator("tbody td input");
  await Promise.all([
    cellsA.nth(0).fill("기획자 한글"),
    cellsB.nth(1).fill('개발자 "검토"'),
  ]);
  await expect(cellsA.nth(1)).toHaveValue('개발자 "검토"');
  await expect(cellsB.nth(0)).toHaveValue("기획자 한글");
  await select(member, "팀 표");
  const ownerComments = owner.locator(".inspector .data-comments"),
    memberComments = member.locator(".inspector .data-comments");
  await Promise.all([
    ownerComments.getByLabel("의견 내용").fill("원본 계약 확인"),
    memberComments.getByLabel("의견 내용").fill("응답 형식 검토"),
  ]);
  await Promise.all([
    ownerComments
      .getByRole("button", { name: "의견 남기기", exact: true })
      .click(),
    memberComments
      .getByRole("button", { name: "의견 남기기", exact: true })
      .click(),
  ]);
  await expect(ownerComments).toContainText("응답 형식 검토");
  await expect(memberComments).toContainText("원본 계약 확인");
  await owner.getByRole("button", { name: "실행 취소", exact: true }).click();
  await expect(ownerComments).not.toContainText("원본 계약 확인");
  await expect(memberComments).toContainText("응답 형식 검토");
  await expect(cellsB.nth(0)).toHaveValue("기획자 한글");
  const downloadPromise = owner.waitForEvent("download");
  await ownerTable
    .getByRole("button", { name: "CSV 내보내기", exact: true })
    .click();
  const download = await downloadPromise,
    csv = (await readFile((await download.path())!)).toString();
  expect(csv).toContain("기획자 한글");
  expect(csv).toContain('""검토""');
  await writeFile(artifactPath("team-table.csv"), csv, { flag: "wx" });
  await ownerTable.getByLabel("CSV 가져오기").setInputFiles({
    name: "한국어 왕복.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  await expect(owner.getByTestId("object-table")).toHaveCount(2);
  await expect(member.getByTestId("object-table")).toHaveCount(2);
  await add(owner, "검토와 의사결정");
  await owner.getByLabel("오브젝트 이름").fill("릴리스 결정");
  await select(member, "릴리스 결정");
  const decisionA = owner.getByTestId("object-decision"),
    decisionB = member.getByTestId("object-decision");
  await Promise.all([
    decisionA
      .getByRole("button", { name: "채택 투표 0표", exact: true })
      .click(),
    decisionB
      .getByRole("button", { name: "보완 필요 투표 0표", exact: true })
      .click(),
  ]);
  await expect(
    decisionA.getByRole("button", { name: "채택 투표 1표", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    decisionA.getByRole("button", { name: "보완 필요 투표 1표", exact: true }),
  ).toBeVisible();
  await expect(
    decisionB.getByRole("button", { name: "보완 필요 투표 1표", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await owner.getByRole("button", { name: "실행 취소", exact: true }).click();
  await expect(
    decisionB.getByRole("button", { name: "채택 투표 0표", exact: true }),
  ).toBeVisible();
  await expect(
    decisionB.getByRole("button", { name: "보완 필요 투표 1표", exact: true }),
  ).toBeVisible();
  await add(owner, "작업 보드");
  const board = owner.getByTestId("object-board");
  await board.getByLabel("새 카드 제목").fill("응답 스키마 확인");
  await board.getByRole("button", { name: "카드 추가", exact: true }).click();
  await board.getByLabel("응답 스키마 확인 이동").selectOption("doing");
  await expect(member.getByTestId("object-board")).toContainText("진행 중");
  await expect(board.getByLabel("응답 스키마 확인 이동")).toHaveValue("doing");
  await owner.screenshot({ path: artifactPath("data-team-owner.png") });
  await member.screenshot({ path: artifactPath("data-team-member.png") });
  await add(owner, "API 설계 템플릿");
  await expect(owner.getByTestId("object-openapi")).toHaveCount(1);
  await expect(owner.getByTestId("object-request")).toHaveCount(1);
  await expect(member.getByTestId("object-decision")).toHaveCount(2);
  await expect(owner.locator(".save-status")).toContainText("서버에 저장됨");
  expect(errors).toEqual([]);
  await ownerContext.close();
  await memberContext.close();
});

test("실제 JSON·OpenAPI·PDF2페이지와 오디오 타임코드 의견", async ({
  page,
  request,
  baseURL,
}) => {
  const f = await fixture(request),
    json = object(
      "json",
      "실제 응답",
      JSON.stringify({ name: "협업", count: 2 }),
    ),
    other = object(
      "json",
      "변경 응답",
      JSON.stringify({ name: "협업", count: 3 }),
    ),
    schema = object(
      "jsonschema",
      "응답 계약",
      JSON.stringify({
        type: "object",
        properties: { count: { type: "integer", minimum: 3 } },
        required: ["count"],
      }),
    ),
    spec = object("openapi", "검증 API", JSON.stringify(openapiFixture));
  other.data.hidden = true;
  schema.data.hidden = true;
  spec.data.hidden = true;
  await seed(request, f.canvas.id, f.headers, [json, other, schema, spec]);
  await open(page, baseURL!, f.canvas.id, f.owner);
  await select(page, "실제 응답");
  const jsonView = page.locator(`[data-object-id="${json.id}"]`);
  await jsonView
    .getByRole("button", { name: "두 응답 비교", exact: true })
    .click();
  await jsonView.getByLabel("비교할 JSON 응답").selectOption(other.id);
  await expect(jsonView).toContainText('"path": "/count"');
  await jsonView
    .getByRole("button", { name: "Schema 검증", exact: true })
    .click();
  await jsonView.getByLabel("검증 스키마").selectOption(schema.id);
  await jsonView
    .getByRole("button", { name: "JSON Schema로 검증", exact: true })
    .click();
  await expect(jsonView).toContainText("스키마 오류");
  await expect(jsonView).toContainText("/count");
  await select(page, "검증 API");
  await page
    .locator(".inspector")
    .getByRole("button", { name: "표시", exact: true })
    .click();
  const apiView = page.getByTestId("object-openapi");
  await expect(apiView).toContainText("/users/{id}");
  await apiView
    .getByRole("button", { name: "응답 스키마", exact: true })
    .click();
  await expect(apiView).toContainText("사용자");
  await apiView
    .getByRole("button", {
      name: "이 엔드포인트의 요청 템플릿 만들기",
      exact: true,
    })
    .click();
  await expect(page.getByTestId("object-request")).toHaveCount(1);
  const pdf = await PDFDocument.create();
  for (const label of ["PAGE ONE: Team review", "PAGE TWO: Comments"]) {
    const p = pdf.addPage([400, 300]);
    p.drawText(label, { x: 30, y: 220, size: 20, color: rgb(0.1, 0.2, 0.6) });
  }
  const pdfBytes = await pdf.save();
  await writeFile(artifactPath("review-two-pages.pdf"), pdfBytes, {
    flag: "wx",
  });
  await add(page, "PDF 문서");
  await page.getByLabel("미디어 파일 첨부").setInputFiles({
    name: "review-two-pages.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(pdfBytes),
  });
  const pdfView = page.getByTestId("object-pdf");
  await expect(pdfView.locator("canvas")).toHaveAttribute(
    "data-rendered",
    "true",
  );
  await pdfView
    .getByRole("button", { name: "다음 페이지", exact: true })
    .click();
  await expect(pdfView.getByLabel("PDF 페이지")).toHaveValue("2");
  await expect(pdfView.locator("canvas")).toHaveAttribute(
    "data-rendered",
    "true",
  );
  const pixels = await pdfView
    .locator("canvas")
    .evaluate((canvas: HTMLCanvasElement) => {
      const data = canvas
        .getContext("2d")!
        .getImageData(0, 0, canvas.width, canvas.height).data;
      let nonWhite = 0;
      for (let i = 0; i < data.length; i += 4)
        if (data[i] < 220 || data[i + 1] < 220 || data[i + 2] < 220) nonWhite++;
      return nonWhite;
    });
  expect(pixels).toBeGreaterThan(100);
  await pdfView.getByLabel("의견 내용").fill("2페이지 검토");
  await pdfView
    .getByRole("button", { name: "의견 남기기", exact: true })
    .click();
  await expect(pdfView).toContainText("페이지 2");
  await page.screenshot({ path: artifactPath("data-pdf-page2.png") });
  const rate = 8000,
    seconds = 2,
    wav = Buffer.alloc(44 + rate * seconds * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(rate * seconds * 2, 40);
  for (let i = 0; i < rate * seconds; i++)
    wav.writeInt16LE(
      Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 2000),
      44 + i * 2,
    );
  await writeFile(artifactPath("review-tone.wav"), wav, { flag: "wx" });
  await add(page, "오디오");
  await page.getByLabel("미디어 파일 첨부").setInputFiles({
    name: "review-tone.wav",
    mimeType: "audio/wav",
    buffer: wav,
  });
  const audio = page.getByTestId("object-audio");
  await expect(audio.getByLabel("미디어 재생 시간")).toContainText("00:00:02");
  await audio.getByLabel("의견 시작 시간").fill("00:00:00.5");
  await audio.getByLabel("의견 끝 시간").fill("00:00:01.5");
  await audio.getByLabel("의견 내용").fill("이 구간을 확인");
  await audio.getByRole("button", { name: "의견 남기기", exact: true }).click();
  await audio
    .getByRole("button", { name: "00:00:00.500–00:00:01.500", exact: true })
    .click();
  expect(
    await audio
      .locator("audio")
      .evaluate((element: HTMLAudioElement) => element.currentTime),
  ).toBeCloseTo(0.5, 1);
  await page.screenshot({ path: artifactPath("data-audio-anchor.png") });
  await expect(page.locator(".save-status")).toContainText("서버에 저장됨");
  const saved = await (
    await request.get(`/api/canvases/${f.canvas.id}`, { headers: f.headers })
  ).json();
  expect(
    saved.objects.some(
      (item: {
        kind: string;
        data: {
          review?: {
            comments?: Record<
              string,
              { anchor: { page?: number; start?: number; end?: number } }
            >;
          };
        };
      }) =>
        item.kind === "pdf" &&
        Object.values(item.data.review?.comments ?? {}).some(
          (c) => c.anchor.page === 2,
        ),
    ),
  ).toBeTruthy();
  expect(
    saved.objects.some(
      (item: {
        kind: string;
        data: {
          review?: {
            comments?: Record<
              string,
              { anchor: { start?: number; end?: number } }
            >;
          };
        };
      }) =>
        item.kind === "audio" &&
        Object.values(item.data.review?.comments ?? {}).some(
          (c) => c.anchor.start === 0.5 && c.anchor.end === 1.5,
        ),
    ),
  ).toBeTruthy();
});
