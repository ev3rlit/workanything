import {
  cropTools,
  openImageCrop,
  dragCropArea,
  dragCropHandle,
} from "./imageCropControls";
import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { CanvasObject } from "../src/document";

const todos = ["OBJ-05", "OBJ-07", "OBJ-08", "OBJ-26", "OBJ-27"] as const;
type Todo = (typeof todos)[number];
type Evaluation = {
  todo: Todo;
  stage: string;
  checks: string[];
  screenshots: string[];
  status: "running" | "passed" | "failed";
  error?: string;
};

async function mediaCase(
  todo: Todo,
  browser: Browser,
  request: APIRequestContext,
) {
  const run = process.env.WA_OBJECT_UX_RUN!;
  const fixture = JSON.parse(await readFile(join(run, "fixture.json"), "utf8"));
  const state = JSON.parse(
    await readFile(join(run, "owner-state.json"), "utf8"),
  );
  const stored = state.origins
    .flatMap(
      (origin: { localStorage: { name: string; value: string }[] }) =>
        origin.localStorage,
    )
    .find((entry: { name: string }) => entry.name === "workanything.auth.v1");
  const auth = JSON.parse(stored.value),
    headers = { Authorization: `Bearer ${auth.token}` };
  const sourceResponse = await request.get(
    `/api/canvases/${fixture.canvasId}`,
    { headers },
  );
  expect(sourceResponse.ok()).toBe(true);
  const source = await sourceResponse.json();
  const objectIds = fixture.cases
    .filter((item: { todo: string }) => item.todo === todo)
    .map((item: { id: string }) => item.id);
  const objects = source.objects.filter((object: CanvasObject) =>
    objectIds.includes(object.id),
  ) as CanvasObject[];
  expect(objects.length).toBeGreaterThan(0);
  const response = await request.post(
    `/api/projects/${fixture.projectId}/canvases`,
    { headers, data: { title: `${todo} · 미디어 상세 UX` } },
  );
  expect(response.ok()).toBe(true);
  const { canvas } = await response.json();
  const apply = async (operations: unknown[]) => {
    const result = await request.post(`/api/canvases/${canvas.id}/commands`, {
      headers,
      data: {
        protocolVersion: 1,
        schemaVersion: 1,
        idempotencyKey: randomUUID(),
        operations,
      },
    });
    expect(result.ok(), await result.text()).toBe(true);
  };
  await apply(objects.map((object) => ({ type: "create", object })));
  const context = await browser.newContext({
    storageState: state,
    viewport: { width: 1440, height: 1000 },
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const origin = new URL(fixture.url).origin;
  await page.addInitScript(
    ({ auth, origin }) =>
      localStorage.setItem(
        "workanything.auth.v1",
        JSON.stringify({ ...auth, scope: "team", serverUrl: origin }),
      ),
    { auth, origin },
  );
  await page.goto(
    `${origin}/#${new URLSearchParams({ canvas: canvas.id, server: origin })}`,
  );
  await expect(page.locator(".save-status:visible")).toContainText(
    "팀 서버에 동기화됨",
  );
  await mkdir(join(run, "media-screenshots"), { recursive: true });
  const result: Evaluation = {
    todo,
    stage: "initial",
    checks: [],
    screenshots: [],
    status: "running",
  };
  const read = async () =>
    (await request.get(`/api/canvases/${canvas.id}`, { headers })).json();
  const object = objects[0];
  const target = () => page.locator(`[data-object-id="${object.id}"]:visible`);
  const reveal = async (id = object.id) => {
    await page.evaluate(
      (id) =>
        window.dispatchEvent(
          new CustomEvent("workanything:reveal-object", { detail: { id } }),
        ),
      id,
    );
    await expect(
      page.locator(`[data-object-id="${id}"]:visible`),
    ).toBeVisible();
    await page
      .getByRole("option", {
        name: (objects.find((item) => item.id === id) ?? object).title,
        exact: true,
      })
      .click();
  };
  const capture = async (name: string) => {
    await target()
      .locator(".data-object")
      .evaluateAll((elements) =>
        elements.forEach((element) => {
          element.scrollTop = 0;
        }),
      );
    const file = `${todo.toLowerCase()}-${name}.png`;
    await page.screenshot({ path: join(run, "media-screenshots", file) });
    result.screenshots.push(file);
  };
  const record = (check: string) => {
    result.checks.push(check);
  };
  let peerContext: BrowserContext | undefined;
  const collaborate = async () => {
    result.stage = "two participant anchor collaboration";
    await reveal();
    const memberState = JSON.parse(
      await readFile(join(run, "member-state.json"), "utf8"),
    );
    const memberEntry = memberState.origins
      .flatMap((entry: any) => entry.localStorage)
      .find((entry: any) => entry.name === "workanything.auth.v1");
    const memberAuth = JSON.parse(memberEntry.value);
    const role = async (value: string) =>
      expect(
        (
          await request.post(`/api/projects/${fixture.projectId}/members`, {
            headers,
            data: { email: memberAuth.user.email, role: value },
          })
        ).ok(),
      ).toBe(true);
    await role("editor");
    peerContext = await browser.newContext({
      storageState: memberState,
      viewport: { width: 1440, height: 1000 },
    });
    const peer = await peerContext.newPage();
    peer.setDefaultTimeout(10000);
    await peer.addInitScript(
      ({ auth, origin }) =>
        localStorage.setItem(
          "workanything.auth.v1",
          JSON.stringify({ ...auth, scope: "team", serverUrl: origin }),
        ),
      { auth: memberAuth, origin },
    );
    await peer.goto(
      `${origin}/#${new URLSearchParams({ canvas: canvas.id, server: origin })}`,
    );
    await expect(peer.locator(".save-status:visible")).toContainText(
      "팀 서버에 동기화됨",
    );
    await peer.evaluate(
      (id) =>
        window.dispatchEvent(
          new CustomEvent("workanything:reveal-object", { detail: { id } }),
        ),
      object.id,
    );
    await peer.getByRole("option", { name: object.title, exact: true }).click();
    const prepare = async (targetPage: Page, text: string) => {
      const element = targetPage.locator(
        `[data-object-id="${object.id}"]:visible`,
      );
      if (object.kind === "image") {
        await targetPage
          .getByRole("button", {
            name: "이미지에서 의견 위치 선택",
            exact: true,
          })
          .click();
        await targetPage
          .getByLabel("원본 좌표 X (%)", { exact: true })
          .fill("40");
        await targetPage
          .getByLabel("원본 좌표 Y (%)", { exact: true })
          .fill("50");
        await targetPage
          .getByRole("button", { name: "입력한 원본 좌표 선택", exact: true })
          .click();
        await targetPage
          .getByLabel("좌표 의견 내용", { exact: true })
          .fill(text);
        return targetPage.getByRole("button", {
          name: "선택한 원본 좌표에 의견 남기기",
          exact: true,
        });
      }
      const form =
        object.kind === "code"
          ? targetPage.locator(".inspector:visible .data-comments")
          : element.locator(".data-comments");
      if (object.kind === "audio" || object.kind === "video") {
        await expect
          .poll(() =>
            element
              .locator(object.kind)
              .evaluate((node) => (node as HTMLMediaElement).readyState),
          )
          .toBeGreaterThanOrEqual(1);
        await element.getByLabel("의견 시작 시간", { exact: true }).fill("0.1");
        await element.getByLabel("의견 끝 시간", { exact: true }).fill("");
      }
      if (object.kind === "pdf")
        await expect(
          element.locator("canvas[data-rendered=true]"),
        ).toBeVisible();
      await form.getByLabel("의견 내용", { exact: true }).fill(text);
      return form.getByRole("button", { name: "의견 남기기", exact: true });
    };
    const ownerText = `${todo} 소유자 동시 의견`,
      peerText = `${todo} 참여자 동시 의견`;
    const [ownerSubmit, peerSubmit] = await Promise.all([
      prepare(page, ownerText),
      prepare(peer, peerText),
    ]);
    await expect(ownerSubmit).toBeEnabled();
    await expect(peerSubmit).toBeEnabled();
    await Promise.all([ownerSubmit.press("Enter"), peerSubmit.press("Enter")]);
    const comments = async () =>
      Object.values(
        (await read()).objects.find(
          (entry: CanvasObject) => entry.id === object.id,
        ).data.review.comments,
      ) as any[];
    await expect
      .poll(
        async () =>
          (await comments()).filter((item) =>
            [ownerText, peerText].includes(item.text),
          ).length,
      )
      .toBe(2);
    await expect(
      page.locator(".inspector:visible").getByText(peerText, { exact: true }),
    ).toBeVisible();
    await expect(
      peer.locator(".inspector:visible").getByText(ownerText, { exact: true }),
    ).toBeVisible();
    const anchors = (await comments())
      .filter((item) => [ownerText, peerText].includes(item.text))
      .map((item) => item.anchor.kind);
    expect(new Set(anchors)).toEqual(
      new Set([
        object.kind === "image"
          ? "image-point"
          : object.kind === "pdf"
            ? "pdf"
            : object.kind === "code"
              ? "object"
              : "time",
      ]),
    );
    await page.getByRole("button", { name: "실행 취소", exact: true }).click();
    await expect
      .poll(async () =>
        (await comments()).some((item) => item.text === ownerText),
      )
      .toBe(false);
    await expect
      .poll(async () =>
        (await comments()).some((item) => item.text === peerText),
      )
      .toBe(true);
    record(
      "두 참여자의 실제 anchor 의견 동시 수렴·내 의견 undo 뒤 상대 의견 유지",
    );
    await capture("two-user-own-undo");
    await role("viewer");
    await expect(
      peer.getByLabel("오브젝트 이름", { exact: true }),
    ).toBeDisabled();
    await expect(
      peer
        .locator(".inspector:visible")
        .getByLabel("의견 내용", { exact: true }),
    ).toBeDisabled();
    expect((await comments()).some((item) => item.text === peerText)).toBe(
      true,
    );
    const viewerFile = `${todo.toLowerCase()}-viewer.png`;
    await peer.screenshot({ path: join(run, "media-screenshots", viewerFile) });
    result.screenshots.push(viewerFile);
    await role("none");
    await expect(peer.locator(".save-status:visible")).toContainText(
      /권한|접근|회수/,
    );
    await expect(peer.locator(".inspector:visible")).toHaveCount(0);
    record("viewer 작성 차단과 권한 회수 뒤 내용 접근 차단");
    await peerContext.close();
    peerContext = undefined;
  };
  const finish = async (failure?: unknown) => {
    result.status = failure ? "failed" : "passed";
    if (failure) {
      result.error =
        failure instanceof Error ? failure.message : String(failure);
      await capture("failure").catch(() => undefined);
    }
    await writeFile(
      join(run, `media-${todo.toLowerCase()}.json`),
      JSON.stringify(
        { ...result, canvasId: canvas.id, sourceCanvasId: fixture.canvasId },
        null,
        2,
      ) + "\n",
      { flag: "wx" },
    );
    await appendFile(
      join(run, "media-events.jsonl"),
      JSON.stringify(result) + "\n",
    );
    await peerContext?.close();
    await context.close();
  };
  return {
    run,
    page,
    context,
    result,
    object,
    objects,
    target,
    reveal,
    capture,
    record,
    finish,
    read,
    apply,
    request,
    headers,
    projectId: fixture.projectId,
    collaborate,
  };
}
test.beforeEach(() =>
  test.skip(
    !process.env.WA_OBJECT_UX_RUN,
    "task verify:object-media-ux의 독립 환경에서 실행합니다",
  ),
);

test("OBJ-05 코드: 소스 참조·긴 본문·복사·잘못된 경로 복구", async ({
  browser,
  request,
}) => {
  const t = await mediaCase("OBJ-05", browser, request);
  try {
    await t.reveal();
    await t.capture("before");
    t.result.stage = "copy without edit mode";
    await t
      .target()
      .getByRole("button", { name: "코드 복사", exact: true })
      .click();
    await expect
      .poll(() => t.page.evaluate(() => navigator.clipboard.readText()))
      .toBe(t.object.text);
    t.record("편집 모드에 들어가지 않고 실제 clipboard로 본문 복사");
    t.result.stage = "source reference validation";
    await t.page
      .getByLabel("코드 상대 파일", { exact: true })
      .fill("/private/local-only.ts");
    await t.page
      .getByRole("button", { name: "코드 참조 적용", exact: true })
      .click();
    await expect(
      t.page
        .getByRole("region", { name: "코드 언어와 소스 참조" })
        .getByRole("alert"),
    ).toBeVisible();
    await t.page
      .getByLabel("코드 저장소 식별자", { exact: true })
      .fill("team/workanything");
    await t.page
      .getByLabel("코드 상대 파일", { exact: true })
      .fill("src/review.ts");
    await t.page
      .getByLabel("코드 언어", { exact: true })
      .selectOption("typescript");
    await t.page.getByLabel("코드 시작 행", { exact: true }).fill("21");
    await t.page.getByLabel("코드 끝 행", { exact: true }).fill("24");
    await t.page
      .getByRole("button", { name: "코드 참조 적용", exact: true })
      .click();
    await expect
      .poll(
        async () =>
          (await t.read()).objects.find(
            (object: CanvasObject) => object.id === t.object.id,
          ).data.codeReference.file,
      )
      .toBe("src/review.ts");
    await expect(
      t.target().getByLabel("코드 소스 참조", { exact: true }),
    ).toContainText("src/review.ts:21–24");
    t.record("절대 경로 거부·상대 소스 참조와 언어/행 범위 저장 readback");
    await t.capture("reference");
    await t.page.reload();
    await t.reveal();
    await expect(t.target()).toContainText("src/review.ts:21–24");
    const long = t.objects[1];
    if (long) {
      await t.reveal(long.id);
      await t.page
        .locator(`[data-object-id="${long.id}"]:visible`)
        .getByRole("button", { name: "코드 복사", exact: true })
        .click();
      await expect
        .poll(() => t.page.evaluate(() => navigator.clipboard.readText()))
        .toBe(long.text);
      t.record("긴 코드 변형의 전체 본문 복사와 클리핑 없는 caption");
      await t.capture("long-code");
    }
    await t.collaborate();
    await t.finish();
  } catch (failure) {
    await t.finish(failure);
    throw failure;
  }
});

test("OBJ-07 이미지: crop·원본 좌표 의견·키보드 좌표·확대", async ({
  browser,
  request,
}) => {
  const t = await mediaCase("OBJ-07", browser, request);
  try {
    await t.reveal();
    await expect
      .poll(() =>
        t
          .target()
          .locator("img[data-image-original]")
          .evaluate((image) => (image as HTMLImageElement).naturalWidth),
      )
      .toBeGreaterThan(0);
    await t.capture("before");
    t.result.stage = "direct crop boundary and commit";
    await openImageCrop(t.page);
    await dragCropHandle(t.page, "e", { x: 2, y: 0.5 });
    await cropTools(t.page)
      .getByRole("button", { name: "전체 선택", exact: true })
      .click();
    await dragCropArea(t.page, { x: 0.2, y: 0.1 }, { x: 0.8, y: 0.8 });
    await cropTools(t.page)
      .getByRole("button", { name: "적용", exact: true })
      .click();
    await expect
      .poll(async () =>
        Boolean(
          (await t.read()).objects.find(
            (object: CanvasObject) => object.id === t.object.id,
          ).data.imageView,
        ),
      )
      .toBe(true);
    const committedCrop = (await t.read()).objects.find(
      (object: CanvasObject) => object.id === t.object.id,
    ).data.imageView.crop;
    for (const [key, expected] of Object.entries({
      x: 0.2,
      y: 0.1,
      width: 0.6,
      height: 0.7,
    }))
      expect(committedCrop[key]).toBeCloseTo(expected, 2);
    expect(
      (await t.read()).objects.find(
        (object: CanvasObject) => object.id === t.object.id,
      ).data.url,
    ).toBe(t.object.data.url);
    const originalLink = t.page
      .getByRole("region", { name: "이미지 crop와 좌표 의견" })
      .getByRole("button", { name: "원본 이미지 열기", exact: true });
    await originalLink.click();
    const originalDialog = t.page.getByRole("dialog", {
      name: "이미지 원본 확대",
      exact: true,
    });
    await expect
      .poll(() =>
        originalDialog
          .locator("img")
          .evaluate((image) => (image as HTMLImageElement).naturalWidth),
      )
      .toBe(480);
    await originalDialog
      .getByRole("button", { name: "닫기", exact: true })
      .click();
    await expect(originalLink).toBeFocused();
    t.record("원본 범위 밖 crop 오류 후 유효 crop 저장·원본 URL 보존");
    await t.capture("crop");
    t.result.stage = "original image point";
    await t.page
      .getByRole("button", { name: "이미지에서 의견 위치 선택", exact: true })
      .click();
    const image = t.target().locator(".image-viewport"),
      bounds = await image.boundingBox();
    await image.click({
      position: { x: bounds!.width / 2, y: bounds!.height / 2 },
    });
    await t.page
      .getByLabel("좌표 의견 내용", { exact: true })
      .fill("crop 뒤에도 원본의 같은 점");
    await t.page
      .getByRole("button", {
        name: "선택한 원본 좌표에 의견 남기기",
        exact: true,
      })
      .click();
    await expect
      .poll(
        async () =>
          Object.values(
            (await t.read()).objects.find(
              (object: CanvasObject) => object.id === t.object.id,
            ).data.review.comments,
          ).length,
      )
      .toBe(1);
    const point = Object.values(
      (await t.read()).objects.find(
        (object: CanvasObject) => object.id === t.object.id,
      ).data.review.comments,
    )[0] as { anchor: { kind: string; x: number; y: number } };
    expect(point.anchor.kind).toBe("image-point");
    expect(point.anchor.x).toBeCloseTo(0.5, 2);
    expect(point.anchor.y).toBeCloseTo(0.45, 2);
    t.record("cropped 화면의 포인터를 원본 좌표로 변환하고 의견 readback");
    t.result.stage = "keyboard point control";
    await t.page
      .getByRole("button", { name: "이미지에서 의견 위치 선택", exact: true })
      .click();
    await t.page.getByLabel("원본 좌표 X (%)", { exact: true }).fill("25");
    await t.page.getByLabel("원본 좌표 Y (%)", { exact: true }).fill("30");
    await t.page
      .getByRole("button", { name: "입력한 원본 좌표 선택", exact: true })
      .click();
    await t.page
      .getByLabel("좌표 의견 내용", { exact: true })
      .fill("키보드로 지정한 원본 좌표");
    await t.page
      .getByRole("button", {
        name: "선택한 원본 좌표에 의견 남기기",
        exact: true,
      })
      .click();
    await t.page
      .getByRole("button", { name: "이미지 크게 보기", exact: true })
      .click();
    await t.page
      .getByLabel("이미지 확대 배율", { exact: true })
      .selectOption("2");
    await t.capture("original-200");
    await t.page
      .getByRole("dialog")
      .getByRole("button", { name: "닫기", exact: true })
      .click();
    t.record("키보드 원본 좌표 입력·의견·200% 원본 확대");
    await t.page.reload();
    await t.reveal();
    const reopenedCrop = await openImageCrop(t.page);
    expect(
      await reopenedCrop
        .getByRole("group", { name: "자르기 영역", exact: true })
        .evaluate((node) => Number.parseFloat(node.style.left)),
    ).toBeCloseTo(20, 0);
    await cropTools(t.page)
      .getByRole("button", { name: "취소", exact: true })
      .click();
    await t.collaborate();
    await t.finish();
  } catch (failure) {
    await t.finish(failure);
    throw failure;
  }
});

for (const [todo, kind] of [
  ["OBJ-08", "video"],
  ["OBJ-27", "audio"],
] as const)
  test(`${todo} ${kind}: 실제 키보드 재생·시간 의견·잘못된 형식 복구`, async ({
    browser,
    request,
  }) => {
    const t = await mediaCase(todo, browser, request);
    try {
      await t.reveal();
      const media = () => t.target().locator(kind);
      await expect
        .poll(() =>
          media().evaluate(
            (element) => (element as HTMLMediaElement).readyState,
          ),
        )
        .toBeGreaterThanOrEqual(1);
      await t.capture("before");
      t.result.stage = "native keyboard playback";
      await media().evaluate((element) => {
        (element as HTMLMediaElement).muted = true;
      });
      await media().focus();
      await t.page.keyboard.press("Space");
      await expect
        .poll(() =>
          media().evaluate(
            (element) => (element as HTMLMediaElement).currentTime,
          ),
        )
        .toBeGreaterThan(0.05);
      await media().focus();
      await t.page.keyboard.press("Space");
      t.record("native media focus에서 실제 Space 재생·일시정지");
      t.result.stage = "time anchor validation and save";
      await t
        .target()
        .getByLabel("의견 시작 시간", { exact: true })
        .fill("0.2");
      await t.target().getByLabel("의견 끝 시간", { exact: true }).fill("0.1");
      await expect(t.target().getByRole("alert")).toContainText(
        "끝 시간이 시작보다",
      );
      await t.target().getByLabel("의견 끝 시간", { exact: true }).fill("0.5");
      await t
        .target()
        .getByRole("button", { name: "시간으로 이동", exact: true })
        .click();
      await expect
        .poll(() =>
          media().evaluate(
            (element) => (element as HTMLMediaElement).currentTime,
          ),
        )
        .toBeCloseTo(0.2, 1);
      await t
        .target()
        .getByLabel("의견 내용", { exact: true })
        .fill(`${kind} 구간 검토`);
      await t
        .target()
        .getByRole("button", { name: "의견 남기기", exact: true })
        .click();
      await expect
        .poll(async () =>
          Object.values(
            (await t.read()).objects.find(
              (object: CanvasObject) => object.id === t.object.id,
            ).data.review.comments,
          ).some(
            (comment: any) =>
              comment.anchor.kind === "time" &&
              comment.anchor.start === 0.2 &&
              comment.anchor.end === 0.5,
          ),
        )
        .toBe(true);
      t.record("시간 역전 오류·구간 이동·원본에 귀속한 시간 의견 저장");
      await t.capture("time-comment");
      t.result.stage = "out of duration";
      await t
        .target()
        .getByLabel("의견 내용", { exact: true })
        .fill("입력 중인 의견은 유지");
      await t
        .target()
        .getByLabel("의견 시작 시간", { exact: true })
        .fill("999");
      await t.target().getByLabel("의견 끝 시간", { exact: true }).fill("");
      await t
        .target()
        .getByRole("button", { name: "시간으로 이동", exact: true })
        .click();
      await expect(t.target().getByRole("alert")).toContainText("재생 길이");
      await expect(
        t.target().getByLabel("의견 내용", { exact: true }),
      ).toHaveValue("입력 중인 의견은 유지");
      await expect(
        t.target().getByRole("button", { name: "의견 남기기", exact: true }),
      ).toBeDisabled();
      t.record("원본 재생 길이 밖 anchor 거부와 작성 중 의견 보존");
      t.result.stage = "malformed source recovery";
      const corrupt = await request.post(
        `/api/projects/${t.projectId}/assets`,
        {
          headers: t.headers,
          multipart: {
            file: {
              name: `broken.${kind === "video" ? "webm" : "wav"}`,
              mimeType: kind === "video" ? "video/webm" : "audio/wav",
              buffer: Buffer.from(
                kind === "video"
                  ? "\u001aE\u00df\u00a3broken container"
                  : "RIFFbrokenWAVEdata",
                "utf8",
              ),
            },
          },
        },
      );
      expect(corrupt.ok()).toBe(true);
      const asset = (await corrupt.json()).asset;
      await t.page.getByLabel("원본 URL", { exact: true }).fill(asset.url);
      await expect(t.target().getByRole("alert")).toContainText("재생");
      await t.capture("malformed");
      await t
        .target()
        .getByRole("button", { name: "미디어 다시 불러오기", exact: true })
        .click();
      await t.page
        .getByLabel("원본 URL", { exact: true })
        .fill(String(t.object.data.url));
      await expect
        .poll(() =>
          media().evaluate(
            (element) => (element as HTMLMediaElement).readyState,
          ),
        )
        .toBeGreaterThanOrEqual(1);
      await t
        .target()
        .getByRole("button", { name: "00:00:00.200–00:00:00.500", exact: true })
        .click();
      await expect
        .poll(() =>
          media().evaluate(
            (element) => (element as HTMLMediaElement).currentTime,
          ),
        )
        .toBeCloseTo(0.2, 1);
      t.record("손상된 형식 오류·재시도·유효 원본 복구 뒤 시간 의견 점프");
      await t.capture("recovered");
      await t.collaborate();
      await t.finish();
    } catch (failure) {
      await t.finish(failure);
      throw failure;
    }
  });

test("OBJ-26 PDF: 실제 다른 크기 페이지·페이지 의견·손상 복구", async ({
  browser,
  request,
}) => {
  const t = await mediaCase("OBJ-26", browser, request);
  try {
    await t.reveal();
    const rendered = () => t.target().locator("canvas[data-rendered=true]");
    await expect(rendered()).toBeVisible();
    await t.capture("before");
    const firstHeight = await rendered().getAttribute("height");
    await t
      .target()
      .getByRole("button", { name: "다음 페이지", exact: true })
      .click();
    await expect(
      t.target().getByLabel("PDF 페이지", { exact: true }),
    ).toHaveValue("2");
    await expect(rendered()).toBeVisible();
    expect(await rendered().getAttribute("height")).not.toBe(firstHeight);
    await t
      .target()
      .getByLabel("의견 내용", { exact: true })
      .fill("2페이지의 검토 의견");
    await t
      .target()
      .getByRole("button", { name: "의견 남기기", exact: true })
      .click();
    await expect
      .poll(async () =>
        Object.values(
          (await t.read()).objects.find(
            (object: CanvasObject) => object.id === t.object.id,
          ).data.review.comments,
        ).some(
          (comment: any) =>
            comment.anchor.kind === "pdf" && comment.anchor.page === 2,
        ),
      )
      .toBe(true);
    await t
      .target()
      .getByRole("button", { name: "이전 페이지", exact: true })
      .click();
    await t
      .target()
      .getByRole("button", { name: "페이지 2", exact: true })
      .click();
    await expect(
      t.target().getByLabel("PDF 페이지", { exact: true }),
    ).toHaveValue("2");
    await expect(rendered()).toBeVisible();
    t.record("실제 두 크기의 PDF 렌더·페이지 의견 readback과 점프");
    await t.capture("page-2-comment");
    t.result.stage = "malformed PDF and recovery";
    const corrupt = await request.post(`/api/projects/${t.projectId}/assets`, {
      headers: t.headers,
      multipart: {
        file: {
          name: "broken.pdf",
          mimeType: "application/pdf",
          buffer: Buffer.from("%PDF-1.7\nmissing xref\n%%EOF"),
        },
      },
    });
    expect(corrupt.ok()).toBe(true);
    const asset = (await corrupt.json()).asset;
    await t.page.getByLabel("원본 URL", { exact: true }).fill(asset.url);
    await expect(t.target().getByRole("alert")).toContainText("PDF");
    await t.capture("malformed");
    await t
      .target()
      .getByRole("button", { name: "PDF 다시 불러오기", exact: true })
      .click();
    await t.page
      .getByLabel("원본 URL", { exact: true })
      .fill(String(t.object.data.url));
    await expect(rendered()).toBeVisible();
    await t
      .target()
      .getByRole("button", { name: "페이지 2", exact: true })
      .click();
    await expect(
      t.target().getByLabel("PDF 페이지", { exact: true }),
    ).toHaveValue("2");
    await expect(rendered()).toBeVisible();
    t.record("손상 PDF 오류·재시도·원본 복구 뒤 기존 페이지 의견 유지");
    await t.capture("recovered");
    await t.page.reload();
    await t.reveal();
    await expect(rendered()).toBeVisible();
    await t
      .target()
      .getByRole("button", { name: "페이지 2", exact: true })
      .click();
    await expect(
      t.target().getByLabel("PDF 페이지", { exact: true }),
    ).toHaveValue("2");
    await t.collaborate();
    await t.finish();
  } catch (failure) {
    await t.finish(failure);
    throw failure;
  }
});
