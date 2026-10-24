import { chromium, expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as Y from "yjs";
import { artifactPath } from "./artifacts";

const password = "Personal-workspace-2026!";
const saved = (page: Page) => page.locator(".save-status:visible");
const body = (page: Page) =>
  page.locator(".inspector:visible .inspector-editor [contenteditable=true]");
async function account(page: Page) {
  await page.getByRole("button", { name: "설정: 계정 및 협업" }).click();
  await expect(
    page.getByRole("dialog", { name: "계정 및 협업" }),
  ).toBeVisible();
}
async function login(page: Page, email: string, server?: string) {
  await account(page);
  if (server) await page.getByLabel("협업 서버 주소").fill(server);
  await page.getByLabel("이메일", { exact: true }).fill(email);
  await page.getByLabel("비밀번호", { exact: true }).fill(password);
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  await expect(page.locator(".account-settings form")).toHaveCount(0);
  if (server)
    await expect(page.locator(".account-connection small")).toHaveText(server);
  await expect(
    page.getByText("팀 계정이 연결되어 있습니다.", { exact: false }),
  ).toBeVisible();
  await page.getByRole("button", { name: "닫기", exact: true }).click();
}
async function sticky(page: Page, text: string) {
  const first = page.getByRole("button", {
    name: "첫 포스트잇 추가",
    exact: true,
  });
  if (await first.isVisible()) await first.click();
  else
    await page
      .getByRole("button", { name: "포스트잇 추가", exact: true })
      .click();
  await body(page).fill(text);
  await expect(saved(page)).toContainText("이 기기에 저장됨");
}
async function nameDialog(page: Page, title: string) {
  await page
    .getByRole("dialog")
    .getByLabel("이름", { exact: true })
    .fill(title);
  await page.getByRole("button", { name: "저장", exact: true }).click();
}
async function personalMetadata(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = indexedDB.open("workanything.personal.v1");
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = () => reject(opening.error);
    });
    try {
      return await new Promise<{
        canvases: {
          id: string;
          title: string;
          view?: { x: number; y: number; zoom: number };
        }[];
        assets: { url: string; size: number }[];
      }>((resolve, reject) => {
        const tx = db.transaction(["canvases", "assets"]),
          canvases = tx.objectStore("canvases").getAll(),
          assets = tx.objectStore("assets").getAll();
        tx.oncomplete = () =>
          resolve({
            canvases: canvases.result,
            assets: assets.result.map(({ url, size }) => ({ url, size })),
          });
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  });
}

test("새 프로필: 무로그인 생성·첨부·보기위치·재실행·오프라인·프로젝트 CRUD", async ({
  page,
  context,
  baseURL,
}) => {
  test.setTimeout(120000);
  const remoteWrites: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET" && request.url().includes("/api/"))
      remoteWrites.push(request.url());
  });
  await page.goto(baseURL!);
  await expect(saved(page)).toContainText("이 기기에 저장됨");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const initial = await personalMetadata(page);
  expect(initial.canvases).toHaveLength(1);
  await sticky(page, "개인 한글 메모: 새로고침 뒤에도 보존");
  await page.getByLabel("오브젝트 이름").fill("나의 개인 메모");
  await page.getByRole("button", { name: "확대", exact: true }).click();
  await expect
    .poll(async () => (await personalMetadata(page)).canvases[0].view?.zoom)
    .toBeGreaterThan(1);
  const view = (await personalMetadata(page)).canvases[0].view;
  await account(page);
  await page.getByRole("button", { name: "취소", exact: true }).click();
  await expect(page.getByLabel("오브젝트 이름")).toHaveValue("나의 개인 메모");
  await expect(body(page)).toContainText("개인 한글 메모");
  await page
    .getByRole("button", { name: "오브젝트 더 보기", exact: true })
    .click();
  await page.getByRole("button", { name: "이미지", exact: true }).click();
  const image = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
    "base64",
  );
  await page.getByLabel("미디어 파일 첨부").setInputFiles({
    name: "personal.png",
    mimeType: "image/png",
    buffer: image,
  });
  await expect
    .poll(async () => (await personalMetadata(page)).assets.length)
    .toBe(1);
  await expect(page.locator(".object-image img")).toBeVisible();
  await expect
    .poll(() =>
      page
        .locator(".object-image img")
        .evaluate((image) => (image as HTMLImageElement).naturalWidth),
    )
    .toBe(1);
  await expect(saved(page)).toContainText("이 기기에 저장됨");
  await page.reload();
  await expect(saved(page)).toContainText("이 기기에 저장됨");
  await expect(page.locator(".object-sticky")).toContainText("개인 한글 메모");
  await expect(page.locator(".object-image img")).toBeVisible();
  expect((await personalMetadata(page)).canvases).toHaveLength(1);
  expect((await personalMetadata(page)).canvases[0].view).toEqual(view);
  await page.waitForFunction(
    () => Boolean(navigator.serviceWorker.controller),
    undefined,
    { timeout: 30000 },
  );
  await context.setOffline(true);
  await page.getByRole("option", { name: "나의 개인 메모" }).click();
  await body(page).fill("오프라인 개인 작업");
  await expect(saved(page)).toContainText("이 기기에 저장됨");
  await page
    .getByRole("button", { name: "새 개인 캔버스", exact: true })
    .click();
  await nameDialog(page, "오프라인 새 캔버스");
  await sticky(page, "서버 없이 새 문서 편집");
  await page
    .getByRole("button", { name: "오브젝트 더 보기", exact: true })
    .click();
  await page.getByRole("button", { name: "이미지", exact: true }).click();
  await page.getByLabel("미디어 파일 첨부").setInputFiles({
    name: "offline.png",
    mimeType: "image/png",
    buffer: image,
  });
  await expect(page.locator(".object-image img")).toBeVisible();
  await page
    .getByRole("button", { name: "가져오기/내보내기", exact: true })
    .click();
  const exported = page.waitForEvent("download", { timeout: 15000 });
  await page.getByLabel("대상", { exact: true }).selectOption("all");
  await page
    .getByRole("button", { name: "파일 내보내기", exact: true })
    .click();
  const bundle = await exported;
  expect(bundle.suggestedFilename()).toMatch(/\.zip$/);
  const bundlePath = artifactPath("personal-offline.bundle.zip");
  await bundle.saveAs(bundlePath);
  await page.getByRole("button", { name: "닫기", exact: true }).click();
  await page.reload();
  await expect(saved(page)).toContainText("이 기기에 저장됨");
  await expect(page.locator(".object-sticky")).toContainText(
    "서버 없이 새 문서 편집",
  );
  await page
    .getByRole("button", { name: "새 개인 캔버스", exact: true })
    .click();
  await nameDialog(page, "첨부를 포함한 복원");
  await page
    .getByRole("button", { name: "가져오기/내보내기", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "가져오기", exact: true })
    .click();
  await page
    .getByLabel("문서·이미지·HTML·SVG·Figma JSON")
    .setInputFiles(bundlePath);
  await page.getByRole("button", { name: "파일 분석", exact: true }).click();
  await page
    .getByRole("button", { name: "캔버스에 추가", exact: true })
    .click();
  await page.getByRole("button", { name: "닫기", exact: true }).click();
  await expect(page.locator(".object-sticky")).toContainText(
    "서버 없이 새 문서 편집",
  );
  await expect(page.locator(".object-image img")).toBeVisible();
  await context.setOffline(false);
  await page
    .getByRole("button", { name: "새 개인 프로젝트", exact: true })
    .click();
  await nameDialog(page, "내 프로젝트");
  await expect(page.locator(".header-project")).toContainText("내 프로젝트");
  await page.locator(".project-management summary").click();
  await page
    .getByRole("button", { name: "프로젝트 이름 변경", exact: true })
    .click();
  await nameDialog(page, "이름 바꾼 프로젝트");
  await expect(page.locator(".header-project")).toContainText(
    "이름 바꾼 프로젝트",
  );
  page.once("dialog", (dialog) => void dialog.accept());
  await page
    .getByRole("button", { name: "프로젝트 삭제", exact: true })
    .click();
  await expect(page.locator("#personal-project-choice option")).toHaveCount(1);
  expect(remoteWrites).toEqual([]);
  await page.screenshot({
    path: artifactPath("personal-browser-reopened.png"),
    fullPage: true,
  });
});

test("설정 로그인 보존·명시적 첨부 사본·실패 재시도·두 사용자·로그아웃", async ({
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(180000);
  const stamp = randomUUID().slice(0, 8);
  const register = async (name: string) =>
    (
      await request.post("/api/register", {
        data: { name, email: `${name}-${stamp}@personal.test`, password },
      })
    ).json();
  const owner = await register("personal-owner"),
    member = await register("personal-member");
  const headers = { Authorization: `Bearer ${owner.token}` };
  const { project } = await (
    await request.post("/api/projects", {
      headers,
      data: { title: "개인 문서 공유 검증" },
    })
  ).json();
  await request.post(`/api/projects/${project.id}/members`, {
    headers,
    data: { email: member.user.email, role: "editor" },
  });
  const context = await browser.newContext(),
    page = await context.newPage();
  const peerContext = await browser.newContext(),
    peer = await peerContext.newPage();
  try {
    await page.goto(baseURL!);
    await sticky(page, "공유할 개인 원본");
    await page.getByLabel("오브젝트 이름").fill("원본 포스트잇");
    await page.waitForTimeout(600);
    await body(page).press("End");
    await body(page).pressSequentially(" 로그인전문맥");
    await account(page);
    await page.getByLabel("이메일", { exact: true }).fill(owner.user.email);
    await page.getByLabel("비밀번호", { exact: true }).fill("wrong-password");
    await page.getByRole("button", { name: "로그인", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("개인 작업은 그대로");
    await page.getByRole("button", { name: "취소", exact: true }).click();
    await expect(page.getByLabel("오브젝트 이름")).toHaveValue("원본 포스트잇");
    await account(page);
    await page.getByLabel("협업 서버 주소").fill("http://127.0.0.1:1");
    await page.getByLabel("이메일", { exact: true }).fill(owner.user.email);
    await page.getByLabel("비밀번호", { exact: true }).fill(password);
    await page.getByRole("button", { name: "로그인", exact: true }).click();
    await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
      "개인 작업은 그대로",
    );
    await page.getByRole("button", { name: "취소", exact: true }).click();
    await expect(page.getByLabel("오브젝트 이름")).toHaveValue("원본 포스트잇");
    await login(page, owner.user.email);
    await expect(page.getByLabel("오브젝트 이름")).toHaveValue("원본 포스트잇");
    await expect(body(page)).toContainText("공유할 개인 원본");
    await expect(body(page)).toContainText("로그인전문맥");
    await page.getByRole("button", { name: "실행 취소", exact: true }).click();
    await expect(body(page)).not.toContainText("로그인전문맥");
    await expect(page.getByLabel("오브젝트 이름")).toHaveValue("원본 포스트잇");
    expect(
      (
        await (
          await request.get(`/api/projects/${project.id}/canvases`, { headers })
        ).json()
      ).canvases,
    ).toHaveLength(0);
    await page
      .getByRole("button", { name: "오브젝트 더 보기", exact: true })
      .click();
    await page.getByRole("button", { name: "이미지", exact: true }).click();
    await page.getByLabel("미디어 파일 첨부").setInputFiles({
      name: "copy.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
        "base64",
      ),
    });
    await expect
      .poll(async () => (await personalMetadata(page)).assets.length)
      .toBe(1);
    await page.getByRole("button", { name: "팀에 공유", exact: true }).click();
    let failOnce = true;
    let postAttempts = 0;
    let releaseResponse!: () => void;
    let committed!: () => void;
    const responseRelease = new Promise<void>((resolve) => {
      releaseResponse = resolve;
    });
    const serverCommitted = new Promise<void>((resolve) => {
      committed = resolve;
    });
    await page.route("**/personal-copies", async (route) => {
      postAttempts++;
      if (failOnce) {
        failOnce = false;
        await route.abort("failed");
      } else {
        const response = await route.fetch();
        committed();
        await responseRelease;
        await route.fulfill({ response });
      }
    });
    await page
      .getByRole("button", { name: "팀에 사본 만들기", exact: true })
      .click();
    await expect(page.getByRole("alert")).toContainText("개인 원본은 보존");
    await page
      .getByRole("button", { name: "같은 사본 다시 시도", exact: true })
      .click();
    await serverCommitted;
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "닫기", exact: true })
      .click();
    await page.getByRole("button", { name: "팀에 공유", exact: true }).click();
    await page
      .getByRole("button", { name: "팀에 사본 만들기", exact: true })
      .click();
    await expect(
      page.getByText("팀 문서와 첨부를 저장했습니다.", { exact: true }),
    ).toBeVisible();
    const lateResponse = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        response.url().endsWith("/personal-copies"),
    );
    releaseResponse();
    await lateResponse;
    await page
      .getByRole("button", { name: "개인 작업 계속", exact: true })
      .click();
    await page.getByRole("button", { name: "팀에 공유", exact: true }).click();
    await page
      .getByRole("button", { name: "팀에 사본 만들기", exact: true })
      .click();
    await expect(
      page.getByText("팀 문서와 첨부를 저장했습니다.", { exact: true }),
    ).toBeVisible();
    expect(postAttempts).toBe(2);
    const canvases = (
      await (
        await request.get(`/api/projects/${project.id}/canvases`, { headers })
      ).json()
    ).canvases;
    expect(canvases).toHaveLength(1);
    const teamCanvas = canvases[0];
    await page
      .getByRole("button", { name: "팀 사본 열기", exact: true })
      .click();
    await expect(saved(page)).toContainText("팀 서버에 동기화됨");
    await expect(page.locator(".object-image:visible img")).toBeVisible();
    await expect
      .poll(() =>
        page
          .locator(".object-image:visible img")
          .evaluate((image) => (image as HTMLImageElement).naturalWidth),
      )
      .toBe(1);
    const personalState = () =>
      page
        .locator(".personal-workspace-surface [data-object-id]")
        .evaluateAll((nodes) =>
          nodes.map((node) => ({
            id: node.getAttribute("data-object-id"),
            selected: node.classList.contains("selected"),
            content: node.querySelector(".object-body")?.textContent ?? "",
            style: node.getAttribute("style"),
          })),
        );
    const personalBeforeTeamInput = await personalState();
    const sharedStickyId = await page
      .locator(".object-sticky:visible")
      .getAttribute("data-object-id");
    await page.evaluate((id) => {
      window.dispatchEvent(
        new CustomEvent("workanything-design-select", { detail: { id } }),
      );
      window.dispatchEvent(new Event("workanything-design-document"));
    }, sharedStickyId);
    await expect(page.locator("dialog:modal")).toHaveCount(1);
    await expect(
      page.getByRole("dialog", { name: "디자인 변수와 테마" }),
    ).toBeVisible();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "닫기", exact: true })
      .click();
    expect(await personalState()).toEqual(personalBeforeTeamInput);
    const frameLink = `${baseURL}/#${new URLSearchParams({ canvas: teamCanvas.id, server: baseURL!, frame: sharedStickyId!, view: "1" })}`;
    await peer.goto(`${baseURL}/#canvas=${teamCanvas.id}`);
    await peer.evaluate(
      (value) =>
        localStorage.setItem("workanything.auth.v1", JSON.stringify(value)),
      member,
    );
    await peer.reload();
    await expect(saved(peer)).toContainText("팀 서버에 동기화됨");
    await page.getByRole("option", { name: "원본 포스트잇" }).click();
    await peer.getByRole("option", { name: "원본 포스트잇" }).click();
    await body(page).fill("두 사용자 편집 ");
    await expect(body(peer)).toContainText("두 사용자 편집");
    await Promise.all([
      body(page).pressSequentially("기획"),
      body(peer).pressSequentially("개발"),
    ]);
    await expect(body(page)).toContainText("기획");
    await expect(body(page)).toContainText("개발");
    await expect
      .poll(
        async () =>
          (await page
            .locator(".object-sticky:visible .text-preview")
            .innerText()) ===
          (await peer
            .locator(".object-sticky:visible .text-preview")
            .innerText()),
      )
      .toBe(true);
    await peerContext.setOffline(true);
    await body(peer).press("End");
    await body(peer).pressSequentially(" 오프라인복구");
    await peerContext.setOffline(false);
    await expect(body(page)).toContainText("오프라인복구");
    await page.waitForTimeout(600);
    await body(page).press("End");
    await body(page).pressSequentially(" 소유자만");
    await expect(body(peer)).toContainText("소유자만");
    await body(peer).press("End");
    await body(peer).pressSequentially(" 참여자유지");
    await expect(body(page)).toContainText("참여자유지");
    const run = process.env.WA_PERSONAL_RUN;
    if (run) {
      await expect(saved(page)).toContainText("팀 서버에 동기화됨");
      await writeFile(join(run, "restart-request.txt"), "1");
      await expect
        .poll(
          () =>
            readFile(join(run, "restart-complete.txt"), "utf8").catch(() => ""),
          { timeout: 30000 },
        )
        .toBe("1");
      await expect(saved(page)).toContainText("팀 서버에 동기화됨", {
        timeout: 30000,
      });
      await expect(saved(peer)).toContainText("팀 서버에 동기화됨", {
        timeout: 30000,
      });
      await expect(page.locator(".object-sticky:visible")).toContainText(
        "참여자유지",
      );
    }
    await peerContext.setOffline(true);
    await expect(saved(peer)).toContainText("오프라인");
    await body(peer).press("End");
    await body(peer).pressSequentially(" 인증만료대기");
    expect(
      (
        await request.post("/api/logout", {
          headers: { Authorization: `Bearer ${member.token}` },
        })
      ).ok(),
    ).toBe(true);
    await peerContext.setOffline(false);
    await expect(saved(peer)).toContainText("접근 권한 변경됨");
    await expect(peer.locator(".workspace-access-restricted")).toContainText(
      "미전송 변경",
    );
    await expect(peer.locator(".object-sticky:visible")).toHaveCount(0);
    await expect(
      peer.getByRole("button", { name: "가져오기/내보내기", exact: true }),
    ).toBeDisabled();
    await peer
      .getByRole("button", { name: "계정·서버 관리", exact: true })
      .click();
    await peer.getByLabel("이메일", { exact: true }).fill(member.user.email);
    await peer.getByLabel("비밀번호", { exact: true }).fill(password);
    await peer.getByRole("button", { name: "로그인", exact: true }).click();
    await expect(
      peer.getByText("팀 계정이 연결되어 있습니다.", { exact: false }),
    ).toBeVisible();
    await peer.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(saved(peer)).toContainText("팀 서버에 동기화됨");
    await expect(page.locator(".object-sticky:visible")).toContainText(
      "인증만료대기",
    );
    await page
      .getByRole("region", { name: "편집 캔버스", exact: true })
      .focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(body(page)).not.toContainText("소유자만");
    await expect(body(page)).toContainText("참여자유지");
    expect(await personalState()).toEqual(personalBeforeTeamInput);
    await peer.goto(frameLink);
    await expect(
      peer.getByRole("button", { name: "내 권한으로 편집 모드", exact: true }),
    ).toBeVisible();
    await expect(
      peer.getByRole("button", { name: "포스트잇 추가", exact: true }),
    ).toBeDisabled();
    await peer
      .getByRole("button", { name: "내 권한으로 편집 모드", exact: true })
      .click();
    await expect(
      peer.getByRole("button", { name: "포스트잇 추가", exact: true }),
    ).toBeEnabled();
    await request.post(`/api/projects/${project.id}/members`, {
      headers,
      data: { email: member.user.email, role: "viewer" },
    });
    await expect(
      peer.getByText("보기 전용", { exact: true }).first(),
    ).toBeVisible();
    await request.post(`/api/projects/${project.id}/members`, {
      headers,
      data: { email: member.user.email, role: "none" },
    });
    await expect(saved(peer)).toContainText("접근 권한 변경됨");
    await peer.goto(frameLink);
    await expect(peer.locator(".object-sticky:visible")).toHaveCount(0);
    await expect(
      peer.getByRole("button", { name: "개인 작업으로", exact: true }),
    ).toBeVisible();

    await page
      .getByRole("button", { name: "개인 작업으로", exact: true })
      .click();
    await expect(page.locator(".object-sticky:visible")).toContainText(
      "공유할 개인 원본",
    );
    await account(page);
    await page.getByRole("button", { name: "로그아웃", exact: true }).click();
    await page.getByRole("button", { name: "닫기", exact: true }).click();
    await page.getByRole("option", { name: "원본 포스트잇" }).click();
    await body(page).fill("로그아웃 뒤에도 개인 편집");
    await expect(saved(page)).toContainText("이 기기에 저장됨");
    await page.screenshot({
      path: artifactPath("personal-after-team-logout.png"),
      fullPage: true,
    });
  } finally {
    await context.close();
    await peerContext.close();
  }
});

test("미준비 패널 로딩 실패: 캔버스와 편집 보존", async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ serviceWorkers: "block" }),
    page = await context.newPage();
  try {
    await page.goto(baseURL!);
    await sticky(page, "패널 실패 뒤에도 남는 개인 편집");
    await page.route("**/assets/TransferPanel-*.js", (route) =>
      route.abort("failed"),
    );
    await page
      .getByRole("button", { name: "가져오기/내보내기", exact: true })
      .click();
    await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
      "현재 캔버스의 내용은 유지",
    );
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "닫기", exact: true })
      .click();
    await expect(body(page)).toContainText("패널 실패 뒤에도 남는 개인 편집");
    await body(page).fill("패널 실패 뒤에 이어서 편집");
    await expect(saved(page)).toContainText("이 기기에 저장됨");
    const inspectorContext = await browser.newContext({
        serviceWorkers: "block",
      }),
      inspectorPage = await inspectorContext.newPage();
    try {
      await inspectorPage.route("**/assets/DesignPanel-*.js", (route) =>
        route.abort("failed"),
      );
      await inspectorPage.goto(baseURL!);
      await inspectorPage
        .getByRole("button", { name: "첫 포스트잇 추가", exact: true })
        .click();
      await expect(
        inspectorPage.locator(".inspector.panel-load-error"),
      ).toContainText("현재 캔버스의 내용은 유지");
      await inspectorPage.getByTestId("object-sticky").dblclick();
      await inspectorPage
        .locator(".object-sticky [contenteditable=true]")
        .fill("속성 로딩 실패 뒤에도 캔버스에서 편집");
      await expect(saved(inspectorPage)).toContainText("이 기기에 저장됨");
      await inspectorPage
        .getByRole("button", { name: "포스트잇 추가", exact: true })
        .click();
      await expect(inspectorPage.getByTestId("object-sticky")).toHaveCount(2);
    } finally {
      await inspectorContext.close();
    }
  } finally {
    await context.close();
  }
});

test("새 공유 링크: 공개·팀원 전용·회수·설정 로그인·개인 작업 복귀", async ({
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(90000);
  const email = `snapshot-${randomUUID()}@personal.test`;
  const auth = await (
    await request.post("/api/register", {
      data: { name: "링크 작성자", email, password },
    })
  ).json();
  const headers = { Authorization: `Bearer ${auth.token}` };
  const { project } = await (
    await request.post("/api/projects", {
      headers,
      data: { title: "공유 링크 경계" },
    })
  ).json();
  const { canvas } = await (
    await request.post(`/api/projects/${project.id}/canvases`, {
      headers,
      data: { title: "링크 문서" },
    })
  ).json();
  const command = await request.post(`/api/canvases/${canvas.id}/commands`, {
    headers,
    data: {
      protocolVersion: 1,
      schemaVersion: 1,
      idempotencyKey: randomUUID(),
      operations: [
        {
          type: "create",
          object: {
            id: randomUUID(),
            kind: "sticky",
            title: "공개할 메모",
            text: "새 공유 경로의 내용",
            x: 40,
            y: 40,
            width: 240,
            height: 180,
            z: 1,
            color: "#fff3ac",
            data: {},
            contentVersion: 1,
          },
        },
      ],
    },
  });
  expect(command.ok()).toBe(true);
  const current = await (
    await request.get(`/api/canvases/${canvas.id}`, { headers })
  ).json();
  const publish = async (visibility: string) => {
    const response = await request.post(
      `/api/canvases/${canvas.id}/snapshots`,
      {
        headers,
        data: { revision: current.revision, title: "새 링크 검증", visibility },
      },
    );
    expect(response.ok()).toBe(true);
    return response.json();
  };
  const publicVersion = await publish("ticket"),
    privateVersion = await publish("members");
  const context = await browser.newContext(),
    page = await context.newPage();
  try {
    const publicLink = `${baseURL}/#${new URLSearchParams({ snapshot: publicVersion.snapshot.id, generation: "1", ticket: publicVersion.ticket })}`;
    await page.goto(publicLink);
    await expect(
      page.getByRole("region", { name: "고정 캔버스 탐색" }),
    ).toBeVisible();
    await page
      .getByRole("link", { name: "개인 작업으로", exact: true })
      .click();
    await expect(saved(page)).toContainText("이 기기에 저장됨");
    await page.goto(
      `${baseURL}/#snapshot=${privateVersion.snapshot.id}&generation=1`,
    );
    await expect(page.getByRole("alert")).toContainText(
      "이 고정 버전을 열 수 없습니다",
    );
    await page
      .getByRole("button", { name: "계정 및 협업", exact: true })
      .click();
    await page.getByLabel("이메일", { exact: true }).fill(email);
    await page.getByLabel("비밀번호", { exact: true }).fill(password);
    await page.getByRole("button", { name: "로그인", exact: true }).click();
    await expect(
      page.getByText("팀 계정이 연결되어 있습니다.", { exact: false }),
    ).toBeVisible();
    await page.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(
      page.getByRole("region", { name: "고정 캔버스 탐색" }),
    ).toBeVisible();
    expect(
      (
        await request.delete(`/api/snapshots/${publicVersion.snapshot.id}`, {
          headers,
        })
      ).ok(),
    ).toBe(true);
    await page.goto(publicLink);
    await expect(page.getByRole("alert")).toContainText(
      "이 고정 버전을 열 수 없습니다",
    );
    await page
      .getByRole("link", { name: "개인 작업으로", exact: true })
      .click();
    await expect(saved(page)).toContainText("이 기기에 저장됨");
  } finally {
    await context.close();
  }
});

test("저장소 거부: 메모리 편집·실패 표시·동일 문서 복구·새로고침", async ({
  page,
  baseURL,
}) => {
  await page.addInitScript(() => {
    const original = indexedDB.open.bind(indexedDB);
    (
      window as typeof window & { denyPersonalStore: boolean }
    ).denyPersonalStore =
      sessionStorage.getItem("wa-test-storage-recovered") !== "1";
    indexedDB.open = ((...args: Parameters<typeof original>) => {
      if (
        !(window as typeof window & { denyPersonalStore: boolean })
          .denyPersonalStore
      )
        return original(...args);
      const request = {
        error: new DOMException("검증용 저장소 거부", "QuotaExceededError"),
        onerror: null as null | (() => void),
      };
      setTimeout(() => request.onerror?.(), 0);
      return request as unknown as IDBOpenDBRequest;
    }) as typeof indexedDB.open;
  });
  await page.goto(baseURL!);
  await expect(saved(page)).toContainText("저장 실패");
  await page
    .getByRole("button", { name: "첫 포스트잇 추가", exact: true })
    .click();
  await body(page).fill("거부 중에도 보존할 메모리 편집");
  await expect(saved(page)).toContainText("저장 실패");
  await expect(page.locator(".personal-error")).toContainText("메모리에만");
  await page.evaluate(() => {
    (
      window as typeof window & { denyPersonalStore: boolean }
    ).denyPersonalStore = false;
  });
  await page
    .locator(".personal-error")
    .getByRole("button", { name: "다시 시도", exact: true })
    .click();
  await expect(saved(page)).toContainText("이 기기에 저장됨");
  await expect(body(page)).toContainText("거부 중에도 보존할 메모리 편집");
  // Remove only the test fault injection; normal reload must find the same recovered document.
  await page.context().clearCookies();
  await page.evaluate(() =>
    sessionStorage.setItem("wa-test-storage-recovered", "1"),
  );
  await page.reload();
  await expect(saved(page)).toContainText("이 기기에 저장됨");
  await expect(page.locator(".object-sticky")).toContainText(
    "거부 중에도 보존할 메모리 편집",
  );
  await page.screenshot({
    path: artifactPath("personal-storage-recovered.png"),
    fullPage: true,
  });
});

test("390px 화면: 패널 배타 열기·닫기·Escape·문서 도구 접근", async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(baseURL!);
  await expect(saved(page)).toContainText("이 기기에 저장됨");
  await expect(page.locator(".editor-sidebar:visible")).toHaveCount(0);
  await expect(page.locator(".inspector:visible")).toHaveCount(0);
  const moreBounds = await page.getByLabel("문서 작업 더 보기").boundingBox();
  expect(moreBounds!.x + moreBounds!.width).toBeLessThanOrEqual(390);
  await page.screenshot({
    path: artifactPath("personal-mobile-canvas.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "프로젝트 패널 열기/닫기" }).click();
  await expect(page.locator(".editor-sidebar:visible")).toHaveCount(1);
  await page.getByRole("button", { name: "속성 패널 열기/닫기" }).click();
  await expect(page.locator(".editor-sidebar:visible")).toHaveCount(0);
  await expect(page.locator(".inspector:visible")).toHaveCount(1);
  await page.screenshot({
    path: artifactPath("personal-mobile-inspector.png"),
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "속성 패널 닫기", exact: true })
    .click();
  await expect(page.locator(".inspector:visible")).toHaveCount(0);
  await page.getByRole("button", { name: "프로젝트 패널 열기/닫기" }).click();
  await page.keyboard.press("Escape");
  await expect(page.locator(".editor-sidebar:visible")).toHaveCount(0);
  await page.getByLabel("문서 작업 더 보기").click();
  await expect(
    page.getByRole("button", { name: "가져오기/내보내기", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("두 서버·두 계정 전환: 개인 원본 유지·팀 목록과 캐시 격리", async ({
  page,
  request,
  baseURL,
}) => {
  const second = process.env.WA_PERSONAL_SECOND_URL;
  test.skip(
    !second,
    "task verify:personal-workspace의 두 독립 서버가 필요합니다",
  );
  const email = `switch-${randomUUID()}@personal.test`;
  const firstAuth = await (
    await request.post("/api/register", {
      data: { name: "서버 하나", email, password },
    })
  ).json();
  const secondAuth = await (
    await request.post(`${second}/api/register`, {
      data: { name: "서버 둘", email, password },
    })
  ).json();
  let firstCanvasId = "";
  for (const [server, auth, title] of [
    [baseURL, firstAuth, "첫 번째 서버 프로젝트"],
    [second, secondAuth, "두 번째 서버 프로젝트"],
  ] as const) {
    const createdProject = await request.post(`${server}/api/projects`, {
      headers: { Authorization: `Bearer ${auth.token}` },
      data: { title },
    });
    expect(createdProject.ok()).toBe(true);
    if (server === baseURL) {
      const { project } = await createdProject.json();
      const createdCanvas = await request.post(
        `${server}/api/projects/${project.id}/canvases`,
        {
          headers: { Authorization: `Bearer ${auth.token}` },
          data: { title: "링크 endpoint 검증" },
        },
      );
      firstCanvasId = (await createdCanvas.json()).canvas.id;
    }
  }
  await page.goto(baseURL!);
  await sticky(page, "서버를 바꿔도 개인 원본 유지");
  await login(page, email);
  await account(page);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "팀 문서 열기", exact: true })
    .click();
  await expect(page.locator("#project-choice")).toContainText(
    "첫 번째 서버 프로젝트",
  );
  await page
    .getByRole("button", { name: "개인 작업으로", exact: true })
    .click();
  await login(page, email, second);
  await expect(body(page)).toContainText("서버를 바꿔도 개인 원본 유지");
  await account(page);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "팀 문서 열기", exact: true })
    .click();
  await expect(page.locator("#project-choice")).toContainText(
    "두 번째 서버 프로젝트",
  );
  await expect(page.locator("#project-choice")).not.toContainText(
    "첫 번째 서버 프로젝트",
  );
  await page
    .getByRole("button", { name: "개인 작업으로", exact: true })
    .click();
  await expect(body(page)).toContainText("서버를 바꿔도 개인 원본 유지");
  const wrongEndpointRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url().startsWith(`${second}/api/`))
      wrongEndpointRequests.push(request.url());
  });
  await page.goto(`${baseURL}/#canvas=${firstCanvasId}`);
  await expect(page.locator(".team-link-notice")).toContainText(baseURL!);
  await expect(page.locator(".object-sticky:visible")).toContainText(
    "서버를 바꿔도 개인 원본 유지",
  );
  expect(wrongEndpointRequests).toEqual([]);
  await page
    .locator(".team-link-notice")
    .getByRole("button", { name: "계정 및 협업", exact: true })
    .click();
  await expect(page.getByLabel("협업 서버 주소")).toHaveValue(baseURL!);
});

test("실제 복제 ID: 두 서버·계정·대기변경 격리와 legacy 이행의 현재 ACL", async ({
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(150000);
  const run = process.env.WA_PERSONAL_RUN,
    second = process.env.WA_PERSONAL_SECOND_URL;
  test.skip(
    !run || !second,
    "owner backup/restore로 만든 두 서버 fixture가 필요합니다",
  );
  const fixture = JSON.parse(
    await readFile(join(run!, "scope-fixture.json"), "utf8"),
  );
  expect(fixture.owner.user.id).toBe(fixture.secondOwner.user.id);
  expect(fixture.member.user.id).toBe(fixture.secondMember.user.id);
  const ownerHeaders = { Authorization: `Bearer ${fixture.owner.token}` };
  const read = async (server: string) =>
    (
      await request.get(`${server}/api/canvases/${fixture.canvas.id}`, {
        headers:
          server === second
            ? { Authorization: `Bearer ${fixture.secondOwner.token}` }
            : ownerHeaders,
      })
    ).json();
  const openTeam = async (page: Page, server: string) => {
    await page.goto(
      `${baseURL}/#${new URLSearchParams({ canvas: fixture.canvas.id, server })}`,
    );
    await expect(saved(page)).toContainText("팀 서버에 동기화됨");
    await page.getByRole("option", { name: "경계 메모", exact: true }).click();
  };
  const context = await browser.newContext(),
    page = await context.newPage();
  try {
    await page.goto(baseURL!);
    await sticky(page, "계정과 서버에 속하지 않는 개인 원본");
    await login(page, fixture.owner.user.email, baseURL);
    await openTeam(page, baseURL!);
    await expect(page.locator(".header-project:visible")).toContainText(
      "서버 A",
    );
    await context.setOffline(true);
    await expect(saved(page)).toContainText("오프라인");
    await body(page).press("End");
    await body(page).pressSequentially(" A의 미전송 변경");
    await expect(page.locator(".save-detail:visible")).toContainText(
      "기기에 저장됨",
    );
    await page
      .getByRole("button", { name: "개인 작업으로", exact: true })
      .click();
    await account(page);
    await page.getByRole("button", { name: "로그아웃", exact: true }).click();
    await page.getByRole("button", { name: "닫기", exact: true }).click();
    await context.setOffline(false);
    expect(
      (await read(baseURL!)).objects.find(
        (object: { id: string }) => object.id === fixture.objectId,
      ).text,
    ).not.toContain("A의 미전송 변경");
    await login(page, fixture.member.user.email, second);
    await openTeam(page, second!);
    await expect(page.locator(".header-project:visible")).toContainText(
      "서버 B",
    );
    await expect(body(page)).toContainText("서버 B 독립 원본");
    await expect(body(page)).not.toContainText("A의 미전송 변경");
    await body(page).press("End");
    await body(page).pressSequentially(" B에서만 편집");
    await expect(saved(page)).toContainText("팀 서버에 동기화됨");
    await page
      .getByRole("button", { name: "개인 작업으로", exact: true })
      .click();
    await account(page);
    await page.getByRole("button", { name: "로그아웃", exact: true }).click();
    await page.getByRole("button", { name: "닫기", exact: true }).click();
    await login(page, fixture.owner.user.email, baseURL);
    await openTeam(page, baseURL!);
    await expect(body(page)).toContainText("A의 미전송 변경");
    await expect(body(page)).not.toContainText("B에서만 편집");
    const databases = await page.evaluate(async () =>
      (await indexedDB.databases()).map((database) => database.name),
    );
    expect(databases).toContain(
      `workanything.v2.team.${encodeURIComponent(baseURL!)}.${encodeURIComponent(fixture.owner.user.id)}.${fixture.canvas.id}`,
    );
    expect(databases).toContain(
      `workanything.v2.team.${encodeURIComponent(second!)}.${encodeURIComponent(fixture.member.user.id)}.${fixture.canvas.id}`,
    );
    await page
      .getByRole("button", { name: "개인 작업으로", exact: true })
      .click();
    await expect(body(page)).toContainText(
      "계정과 서버에 속하지 않는 개인 원본",
    );
  } finally {
    await context.close();
  }

  const legacyBytes = (state: string, text: string): number[] => {
    const doc = new Y.Doc();
    doc.getMap("objects");
    Y.applyUpdate(doc, Buffer.from(state, "base64"));
    const content = doc
      .getMap<Y.Map<unknown>>("objects")
      .get(fixture.objectId)!
      .get("text") as Y.Text;
    content.insert(content.length, text);
    const update = Array.from(Y.encodeStateAsUpdate(doc));
    doc.destroy();
    return update;
  };
  async function seed(
    page: Page,
    auth: { token: string; user: { id: string } },
    server: string,
    bytes: number[],
  ) {
    await page.goto(baseURL!);
    await page.evaluate(
      async ({ auth, server, canvas, bytes }) => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const open = indexedDB.open(
            `workanything.v1.${auth.user.id}.${canvas}`,
            1,
          );
          open.onupgradeneeded = () => {
            open.result.createObjectStore("updates", { autoIncrement: true });
            open.result.createObjectStore("custom");
          };
          open.onsuccess = () => resolve(open.result);
          open.onerror = () => reject(open.error);
        });
        try {
          await new Promise<void>((resolve, reject) => {
            const tx = db.transaction("updates", "readwrite");
            tx.objectStore("updates").add(Uint8Array.from(bytes));
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
          });
        } finally {
          db.close();
        }
        localStorage.setItem(
          "workanything.auth.v1",
          JSON.stringify({ ...auth, scope: "team", serverUrl: server }),
        );
      },
      { auth, server, canvas: fixture.canvas.id, bytes },
    );
    await page.goto(
      `${baseURL}/#${new URLSearchParams({ canvas: fixture.canvas.id, server })}`,
    );
    await page.reload();
  }
  async function preserved(page: Page, uid: string) {
    return page.evaluate(
      async ({ uid, canvas }) => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const open = indexedDB.open(`workanything.v1.${uid}.${canvas}`);
          open.onsuccess = () => resolve(open.result);
          open.onerror = () => reject(open.error);
        });
        try {
          return await new Promise<number>((resolve, reject) => {
            const tx = db.transaction("updates"),
              all = tx.objectStore("updates").count();
            tx.oncomplete = () => resolve(all.result);
            tx.onerror = () => reject(tx.error);
          });
        } finally {
          db.close();
        }
      },
      { uid, canvas: fixture.canvas.id },
    );
  }
  const aState = await read(baseURL!);
  for (const kind of [
    "editor",
    "migration-failure",
    "viewer",
    "denied",
    "other-endpoint",
  ] as const) {
    const suffix = ` legacy-${kind}-보존`,
      scopeContext = await browser.newContext(),
      scopePage = await scopeContext.newPage();
    try {
      if (kind === "migration-failure")
        await scopePage.addInitScript(() => {
          (
            window as typeof window & { rejectLegacyMigration: boolean }
          ).rejectLegacyMigration = true;
          const original = IDBObjectStore.prototype.put;
          IDBObjectStore.prototype.put = function (
            this: IDBObjectStore,
            ...args: Parameters<typeof original>
          ) {
            const result = Reflect.apply(original, this, args);
            if (
              args[1] === "workanything.legacy-cache-migrated.v1" &&
              (window as typeof window & { rejectLegacyMigration: boolean })
                .rejectLegacyMigration
            )
              this.transaction.abort();
            return result;
          };
        });
      const member = kind === "viewer" || kind === "denied";
      if (member)
        expect(
          (
            await request.post(`/api/projects/${fixture.project.id}/members`, {
              headers: ownerHeaders,
              data: {
                email: fixture.member.user.email,
                role: kind === "viewer" ? "viewer" : "none",
              },
            })
          ).ok(),
        ).toBe(true);
      const auth =
        kind === "other-endpoint"
          ? fixture.secondOwner
          : member
            ? fixture.member
            : fixture.owner;
      await seed(
        scopePage,
        auth,
        kind === "other-endpoint" ? second! : baseURL!,
        legacyBytes(aState.state, suffix),
      );
      if (kind === "migration-failure") {
        await expect(scopePage.locator(".editor-error")).toContainText(
          "기존 팀 캐시 이행에 실패",
        );
        await expect(
          scopePage.locator(".object-sticky:visible"),
        ).not.toContainText(suffix);
        expect(
          (await read(baseURL!)).objects.find(
            (object: { id: string }) => object.id === fixture.objectId,
          ).text,
        ).not.toContain(suffix);
        expect(await preserved(scopePage, auth.user.id)).toBe(1);
        await scopePage.evaluate(() => {
          (
            window as typeof window & { rejectLegacyMigration: boolean }
          ).rejectLegacyMigration = false;
        });
        await scopePage
          .locator(".editor-error")
          .getByRole("button", { name: "다시 연결", exact: true })
          .click();
        await expect(scopePage.locator(".object-sticky:visible")).toContainText(
          suffix,
        );
        await expect(scopePage.locator(".editor-error")).toHaveCount(0);
        await expect(saved(scopePage)).toContainText("팀 서버에 동기화됨");
      } else if (kind === "denied") {
        await expect(scopePage.locator(".global-error")).toBeVisible();
        await expect(scopePage.locator(".object-sticky:visible")).toHaveCount(
          0,
        );
      } else {
        await expect(saved(scopePage)).toContainText("팀 서버에 동기화됨");
        await expect(scopePage.locator(".object-sticky:visible")).toContainText(
          kind === "editor"
            ? suffix
            : kind === "other-endpoint"
              ? "서버 B 독립 원본"
              : "서버 A 원본",
        );
        if (kind !== "editor")
          await expect(
            scopePage.locator(".object-sticky:visible"),
          ).not.toContainText(suffix);
      }
      expect(await preserved(scopePage, auth.user.id)).toBe(1);
      const serverState = await read(
        kind === "other-endpoint" ? second! : baseURL!,
      );
      expect(
        serverState.objects
          .find((object: { id: string }) => object.id === fixture.objectId)
          .text.includes(suffix),
      ).toBe(kind === "editor" || kind === "migration-failure");
    } finally {
      await scopeContext.close();
    }
  }
});

test("지속 프로필: 브라우저 정상 종료·오프라인 재실행·SIGKILL 후 문서/첨부/보기 복원", async ({
  baseURL,
}) => {
  test.setTimeout(120000);
  const run = process.env.WA_PERSONAL_RUN;
  test.skip(
    !run,
    "task verify:personal-workspace의 소유한 임시 프로필이 필요합니다",
  );
  const profile = join(run!, "persistent-browser-profile");
  await mkdir(profile, { mode: 0o700 });
  await writeFile(
    join(profile, ".wa-owned-test-profile"),
    "disposable personal workspace test",
    { mode: 0o600, flag: "wx" },
  );
  let context = await chromium.launchPersistentContext(profile, {
    headless: true,
    viewport: { width: 1440, height: 1000 },
  });
  let page = context.pages()[0];
  try {
    await page.goto(baseURL!);
    await sticky(page, "정상 종료 전에 저장한 개인 문서");
    await page.getByLabel("오브젝트 이름").fill("프로세스 복원 메모");
    await page.getByRole("button", { name: "확대", exact: true }).click();
    await page
      .getByRole("button", { name: "오브젝트 더 보기", exact: true })
      .click();
    await page.getByRole("button", { name: "이미지", exact: true }).click();
    await page.getByLabel("미디어 파일 첨부").setInputFiles({
      name: "process.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
        "base64",
      ),
    });
    await expect
      .poll(() =>
        page
          .locator(".object-image img")
          .evaluate((image) => (image as HTMLImageElement).naturalWidth),
      )
      .toBe(1);
    await expect(saved(page)).toContainText("이 기기에 저장됨");
    await page.waitForFunction(
      () => Boolean(navigator.serviceWorker.controller),
      undefined,
      { timeout: 30000 },
    );
    const initial = await personalMetadata(page);
    await context.close();
    context = await chromium.launchPersistentContext(profile, {
      headless: true,
      viewport: { width: 1440, height: 1000 },
    });
    await context.setOffline(true);
    page = context.pages()[0];
    await page.goto(baseURL!);
    await expect(saved(page)).toContainText("이 기기에 저장됨");
    await expect(page.locator(".object-sticky")).toContainText(
      "정상 종료 전에 저장한 개인 문서",
    );
    await expect
      .poll(() =>
        page
          .locator(".object-image img")
          .evaluate((image) => (image as HTMLImageElement).naturalWidth),
      )
      .toBe(1);
    expect((await personalMetadata(page)).canvases).toEqual(initial.canvases);
    await page
      .getByRole("option", { name: "프로세스 복원 메모", exact: true })
      .click();
    await body(page).fill("강제 종료 전에 완료한 오프라인 저장");
    await expect(saved(page)).toContainText("이 기기에 저장됨");
    const ownedBrowser = context.browser();
    expect(ownedBrowser).not.toBeNull();
    const control = await ownedBrowser!.newBrowserCDPSession();
    const processes = await control.send("SystemInfo.getProcessInfo");
    const processId = processes.processInfo.find(
      (entry: { type: string }) => entry.type === "browser",
    )?.id;
    expect(typeof processId).toBe("number");
    expect(processId).toBeGreaterThan(0);
    const disconnected = context.waitForEvent("close", { timeout: 10000 });
    process.kill(processId!, "SIGKILL");
    await disconnected;
    context = await chromium.launchPersistentContext(profile, {
      headless: true,
      viewport: { width: 1440, height: 1000 },
    });
    await context.setOffline(true);
    page = context.pages()[0];
    await page.goto(baseURL!);
    await expect(saved(page)).toContainText("이 기기에 저장됨");
    await expect(page.locator(".object-sticky")).toContainText(
      "강제 종료 전에 완료한 오프라인 저장",
    );
    await expect
      .poll(() =>
        page
          .locator(".object-image img")
          .evaluate((image) => (image as HTMLImageElement).naturalWidth),
      )
      .toBe(1);
    const final = await personalMetadata(page);
    expect(final.canvases).toEqual(initial.canvases);
    expect(final.assets).toEqual(initial.assets);
    await page.screenshot({
      path: artifactPath("personal-browser-after-sigkill.png"),
      fullPage: true,
    });
  } finally {
    await context.close().catch(() => undefined);
  }
});

test("부분 초기화 실패: 기존 개인 작업자와 의견 작성자 ID 보존", async ({
  page,
  baseURL,
}) => {
  await page.goto(baseURL!);
  await expect(saved(page)).toContainText("이 기기에 저장됨");
  const readWorker = () =>
    page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open("workanything.personal.v1");
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      try {
        return await new Promise<string>((resolve, reject) => {
          const tx = db.transaction("meta"),
            worker = tx.objectStore("meta").get("workerId");
          tx.oncomplete = () => resolve(worker.result);
          tx.onerror = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    });
  const worker = await readWorker();
  await page.addInitScript(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (
      this: IDBObjectStore,
      ...args: Parameters<typeof original>
    ) {
      if (
        this.name === "meta" &&
        args[1] === "lastCanvasId" &&
        sessionStorage.getItem("wa-meta-quota-recovered") !== "1"
      )
        throw new DOMException(
          "개인 metadata 저장 용량 부족 주입",
          "QuotaExceededError",
        );
      return Reflect.apply(original, this, args);
    };
  });
  await page.reload();
  await expect(page.locator(".personal-error")).toContainText("메모리에만");
  await page
    .getByRole("button", { name: "첫 포스트잇 추가", exact: true })
    .click();
  await body(page).fill("metadata 실패 동안 작성한 개인 메모");
  await page
    .getByLabel("의견 내용", { exact: true })
    .fill("작업자 ID 확인용 개인 의견");
  await page.getByRole("button", { name: "의견 남기기", exact: true }).click();
  const exporting = page.waitForEvent("download", { timeout: 15000 });
  await page.getByRole("button", { name: "내보내기", exact: true }).click();
  const download = await exporting,
    file = await download.path();
  const document = JSON.parse(await readFile(file!, "utf8"));
  const comment = Object.values(
    document.objects[0].data.review.comments,
  )[0] as { authorId: string };
  expect(comment.authorId).toBe(worker);
  await page.evaluate(() =>
    sessionStorage.setItem("wa-meta-quota-recovered", "1"),
  );
  await page
    .locator(".personal-error")
    .getByRole("button", { name: "다시 시도", exact: true })
    .click();
  await expect(saved(page)).toContainText("이 기기에 저장됨");
  await page.reload();
  await expect(saved(page)).toContainText("이 기기에 저장됨");
  expect(await readWorker()).toBe(worker);
  await expect(page.locator(".object-sticky")).toContainText(
    "metadata 실패 동안 작성한 개인 메모",
  );
});
