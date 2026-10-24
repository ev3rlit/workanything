import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type Page,
} from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { artifactPath } from "./artifacts";

async function fixture(
  request: APIRequestContext,
  browser: Browser,
  base: string,
  interceptPresence = false,
) {
  const id = randomUUID();
  const register = async (name: string) => {
    const response = await request.post("/api/register", {
      data: {
        name,
        email: `${name}-${id}@conflict.test`,
        password: "conflict-test-password-123",
      },
    });
    expect(response.ok()).toBeTruthy();
    return response.json();
  };
  const owner = await register("owner"),
    member = await register("member"),
    headers = { Authorization: `Bearer ${owner.token}` };
  const { project } = await (
    await request.post("/api/projects", {
      headers,
      data: { title: "동시 변경 규칙" },
    })
  ).json();
  expect(
    (
      await request.post(`/api/projects/${project.id}/members`, {
        headers,
        data: { email: member.user.email, role: "editor" },
      })
    ).ok(),
  ).toBeTruthy();
  const { canvas } = await (
    await request.post(`/api/projects/${project.id}/canvases`, {
      headers,
      data: { title: "충돌과 복구" },
    })
  ).json();
  const objects = [
    ["a", "section", "영역 A", ""],
    ["b", "section", "영역 B", ""],
    ["child", "sticky", "메모", "child"],
    ["markdown", "markdown", "기획서", "BASE"],
    ["code", "code", "코드", "BASE"],
    ["mermaid", "mermaid", "다이어그램", "graph LR\nA-->B"],
  ].map(([id, kind, title, text], index) => ({
    id,
    kind,
    title,
    text,
    x: 80 + index * 20,
    y: 80 + index * 20,
    width: 280,
    height: 180,
    z: index,
    color: "#fff1a8",
    data: {},
    contentVersion: 1,
    ...(id === "child" ? { parentId: "a" } : {}),
  }));
  expect(
    (
      await request.post(`/api/canvases/${canvas.id}/commands`, {
        headers,
        data: {
          protocolVersion: 1,
          schemaVersion: 1,
          idempotencyKey: randomUUID(),
          operations: objects.map((object) => ({ type: "create", object })),
        },
      })
    ).ok(),
  ).toBeTruthy();
  const a = await browser.newContext(),
    b = await browser.newContext();
  let suppressPresence = false;
  if (interceptPresence)
    await b.routeWebSocket("**/ws", (socket) => {
      const upstream = socket.connectToServer();
      socket.onMessage((message) => {
        if (
          !suppressPresence ||
          JSON.parse(String(message)).type !== "presence"
        )
          upstream.send(message);
      });
    });
  const p = await a.newPage(),
    q = await b.newPage();
  const errors: string[] = [];
  p.on("pageerror", (error) => errors.push(error.stack ?? error.message));
  q.on("pageerror", (error) => errors.push(error.stack ?? error.message));
  for (const [page, auth] of [
    [p, owner],
    [q, member],
  ] as const) {
    await page.addInitScript(
      (auth) =>
        localStorage.setItem("workanything.auth.v1", JSON.stringify(auth)),
      auth,
    );
    await page.goto(`${base}/#canvas=${canvas.id}`);
    await saved(page);
  }
  const read = async () =>
    (
      await (
        await request.get(`/api/canvases/${canvas.id}`, { headers })
      ).json()
    ).objects as Array<Record<string, unknown>>;
  return {
    a,
    b,
    p,
    q,
    read,
    canvas,
    headers,
    suppress: () => {
      suppressPresence = true;
    },
    close: async () => {
      await test.info().attach("browser-errors", {
        body: JSON.stringify(errors),
        contentType: "application/json",
      });
      await a.close();
      await b.close();
    },
  };
}
async function select(page: Page, title: string) {
  await page
    .getByRole("listbox", { name: "캔버스 오브젝트" })
    .getByRole("option", { name: title, exact: true })
    .click();
}
async function saved(page: Page) {
  await expect(page.locator(".save-status:visible")).toContainText(
    /서버에 저장됨|팀 서버에 동기화됨/,
  );
}
async function number(page: Page, label: string, value: number) {
  await page.getByLabel(label, { exact: true }).fill(String(value));
  await page.getByLabel(label, { exact: true }).press("Tab");
}
const editor = (page: Page) =>
  page.locator(".inspector-editor [contenteditable=true]");
async function editorText(page: Page) {
  return editor(page).evaluate((element) => {
    const clone = element.cloneNode(true) as HTMLElement;
    clone
      .querySelectorAll(".cm-ySelectionCaret")
      .forEach((widget) => widget.remove());
    return Array.from(
      clone.querySelectorAll(".cm-line"),
      (line) => line.textContent ?? "",
    ).join("\n");
  });
}

test("동시 같은 속성·그룹 이동·재정렬과 부모 삭제 중 자식 편집은 결정된 결과로 수렴한다", async ({
  browser,
  request,
  baseURL,
}) => {
  const f = await fixture(request, browser, baseURL!);
  try {
    await select(f.p, "메모");
    await select(f.q, "메모");
    await Promise.all([f.a.setOffline(true), f.b.setOffline(true)]);
    await expect(f.p.locator(".save-status")).toContainText("오프라인");
    await expect(f.q.locator(".save-status")).toContainText("오프라인");
    await number(f.p, "X", 420);
    await number(f.q, "X", 640);
    await number(f.p, "너비", 360);
    await number(f.q, "높이", 260);
    await f.p.getByLabel("부모 섹션", { exact: true }).selectOption("b");
    await f.q.getByLabel("부모 섹션", { exact: true }).selectOption("");
    await f.p.getByRole("button", { name: "맨 앞으로", exact: true }).click();
    await f.q.getByRole("button", { name: "맨 뒤로", exact: true }).click();
    await Promise.all([f.a.setOffline(false), f.b.setOffline(false)]);
    await saved(f.p);
    await saved(f.q);
    const child = (await f.read()).find((o) => o.id === "child")!;
    expect([420, 640]).toContain(child.x);
    expect(child.width).toBe(360);
    expect(child.height).toBe(260);
    expect(["b", null]).toContain(child.parentId ?? null);
    expect([-1, 6]).toContain(child.z);
    for (const page of [f.p, f.q]) {
      await expect(page.getByLabel("X", { exact: true })).toHaveValue(
        String(child.x),
      );
      await expect(page.getByLabel("너비", { exact: true })).toHaveValue("360");
      await expect(page.getByLabel("높이", { exact: true })).toHaveValue("260");
      await expect(page.getByLabel("부모 섹션", { exact: true })).toHaveValue(
        String(child.parentId ?? ""),
      );
    }
    expect(await f.p.locator(".layer-row").allTextContents()).toEqual(
      await f.q.locator(".layer-row").allTextContents(),
    );
    // Re-establish parent, then genuinely edit its child while the parent is deleted offline.
    await f.p.getByLabel("부모 섹션", { exact: true }).selectOption("a");
    await saved(f.p);
    await expect(f.q.getByLabel("부모 섹션", { exact: true })).toHaveValue("a");
    await Promise.all([f.a.setOffline(true), f.b.setOffline(true)]);
    await select(f.p, "영역 A");
    await f.p.getByRole("button", { name: "선택 삭제", exact: true }).click();
    await editor(f.q).fill("부모 삭제와 동시에 남긴 자식의 기록");
    await Promise.all([f.a.setOffline(false), f.b.setOffline(false)]);
    await saved(f.p);
    await saved(f.q);
    // Deletion wins over concurrent edits to that removed subtree. The editing
    // device must keep an explicit recoverable copy instead of losing its text.
    expect(
      (await f.read()).some((o) => o.id === "a" || o.id === "child"),
    ).toBeFalsy();
    const recovery = f.q.getByLabel("이 기기의 복구 사본", { exact: true });
    await expect(recovery).toBeVisible();
    await recovery.locator("summary").click();
    const recoveredDownload = f.q.waitForEvent("download");
    await recovery
      .getByRole("button", { name: "기기 사본 내보내기", exact: true })
      .click();
    const recovered = await recoveredDownload,
      recoveredPath = artifactPath("deleted-offline-edit.wa.json");
    await recovered.saveAs(recoveredPath);
    const recoveredValue = JSON.parse(await readFile(recoveredPath, "utf8"));
    expect(
      recoveredValue.objects.find((o: { id: string }) => o.id === "child").text,
    ).toBe("부모 삭제와 동시에 남긴 자식의 기록");
    await f.q.reload();
    await saved(f.q);
    await expect(recovery).toBeVisible();
    await f.p.getByRole("button", { name: "실행 취소", exact: true }).click();
    await saved(f.p);
    await expect
      .poll(async () => (await f.read()).find((o) => o.id === "child")?.text)
      .toBe("child");
    // The common command may explicitly delete only the parent: retain the
    // child and its unresolved parent reference, display it on the canvas.
    expect(
      (
        await request.post(`/api/canvases/${f.canvas.id}/commands`, {
          headers: f.headers,
          data: {
            protocolVersion: 1,
            schemaVersion: 1,
            idempotencyKey: randomUUID(),
            operations: [{ type: "delete", id: "a" }],
          },
        })
      ).ok(),
    ).toBeTruthy();
    await expect(f.p.locator('[data-object-id="child"]')).toBeVisible();
    await expect(f.q.locator('[data-object-id="child"]')).toBeVisible();
    await f.q
      .getByRole("button", { name: "가져오기/내보내기", exact: true })
      .click();
    const panel = f.q.getByRole("region", { name: "가져오기와 내보내기" });
    await panel.getByRole("button", { name: "가져오기", exact: true }).click();
    await panel
      .getByLabel("문서·이미지·HTML·SVG·Figma JSON")
      .setInputFiles(recoveredPath);
    await panel.getByRole("button", { name: "파일 분석", exact: true }).click();
    await panel
      .getByRole("button", { name: "캔버스에 추가", exact: true })
      .click();
    await expect(panel.getByRole("status")).toContainText(
      "오브젝트를 캔버스에 추가",
    );
    await panel
      .getByRole("button", { name: "입출력 닫기", exact: true })
      .click();
    await saved(f.q);
    await expect
      .poll(async () =>
        (await f.read()).some(
          (o) =>
            o.id !== "child" &&
            o.text === "부모 삭제와 동시에 남긴 자식의 기록",
        ),
      )
      .toBe(true);
    await f.p.screenshot({ path: artifactPath("conflict-detached-child.png") });
  } finally {
    await f.close();
  }
});

test("동시 부모 순환을 거부하고 로컬 사본·수정·열린 소켓 재접속으로 손실 없이 복구한다", async ({
  browser,
  request,
  baseURL,
}) => {
  const f = await fixture(request, browser, baseURL!);
  try {
    await select(f.p, "영역 A");
    await select(f.q, "영역 B");
    await Promise.all([f.a.setOffline(true), f.b.setOffline(true)]);
    await f.p.getByLabel("부모 섹션", { exact: true }).selectOption("b");
    await f.q.getByLabel("부모 섹션", { exact: true }).selectOption("a");
    await expect(f.p.getByLabel("부모 섹션", { exact: true })).toHaveValue("b");
    await expect(f.q.getByLabel("부모 섹션", { exact: true })).toHaveValue("a");
    await f.a.setOffline(false);
    await saved(f.p);
    expect((await f.read()).find((o) => o.id === "a")?.parentId).toBe("b");
    await f.b.setOffline(false);
    await expect(f.q.getByRole("alert")).toContainText(
      "부모 관계가 순환합니다",
    );
    await expect(f.q.getByRole("alert")).toContainText(
      "이 기기에 남아 있습니다",
    );
    const downloadPromise = f.q.waitForEvent("download");
    await f.q
      .getByRole("button", { name: "로컬 사본 내보내기", exact: true })
      .click();
    const download = await downloadPromise;
    await download.saveAs(artifactPath("rejected-local-copy.json"));
    expect(
      (await f.read()).find((o) => o.id === "b")?.parentId ?? null,
    ).toBeNull();
    await f.q.getByLabel("부모 섹션", { exact: true }).selectOption("");
    await f.q.getByLabel("오브젝트 이름").fill("영역 B 복구");
    await f.q.getByRole("button", { name: "다시 연결", exact: true }).click();
    await saved(f.q);
    await expect(f.q.getByRole("alert")).toHaveCount(0);
    await expect(f.q.locator(".presence-avatars .peer")).toHaveCount(1);
    await expect(
      f.p
        .getByRole("listbox", { name: "캔버스 오브젝트" })
        .getByRole("option", { name: "영역 B 복구", exact: true }),
    ).toBeVisible();
    const objects = await f.read();
    expect(objects.find((o) => o.id === "a")?.parentId).toBe("b");
    expect(objects.find((o) => o.id === "b")?.parentId ?? null).toBeNull();
    await expect(
      f.q.getByRole("button", { name: "실행 취소", exact: true }),
    ).toBeEnabled();
    await f.q.screenshot({ path: artifactPath("conflict-recovered.png") });
  } finally {
    await f.close();
  }
});

test("Markdown·코드·Mermaid 같은 위치와 다른 위치의 오프라인 동시 본문·개인 undo가 수렴한다", async ({
  browser,
  request,
  baseURL,
}) => {
  const f = await fixture(request, browser, baseURL!);
  try {
    for (const [id, title] of [
      ["markdown", "기획서"],
      ["code", "코드"],
      ["mermaid", "다이어그램"],
    ]) {
      await select(f.p, title);
      await select(f.q, title);
      const original = String((await f.read()).find((o) => o.id === id)?.text);
      await Promise.all([f.a.setOffline(true), f.b.setOffline(true)]);
      for (const page of [f.p, f.q]) {
        await editor(page).focus();
        await page.keyboard.press("ControlOrMeta+Home");
      }
      await f.p.keyboard.insertText("내😀");
      await f.q.keyboard.insertText("동료한글");
      await f.p.keyboard.press("ControlOrMeta+End");
      await f.p.keyboard.insertText("끝");
      await Promise.all([f.a.setOffline(false), f.b.setOffline(false)]);
      await saved(f.p);
      await saved(f.q);
      const text = String((await f.read()).find((o) => o.id === id)?.text);
      expect([
        `내😀동료한글${original}끝`,
        `동료한글내😀${original}끝`,
      ]).toContain(text);
      await expect.poll(() => editorText(f.p)).toBe(text);
      await expect.poll(() => editorText(f.q)).toBe(text);
      await f.p.getByRole("button", { name: "실행 취소", exact: true }).click();
      await saved(f.p);
      const undone = String((await f.read()).find((o) => o.id === id)?.text);
      expect(undone).toContain("동료한글");
      expect(undone).toContain(original);
      await expect.poll(() => editorText(f.q)).toBe(undone);
    }
  } finally {
    await f.close();
  }
});

test("브라우저 한글 composition 중 원격 본문 입력과 커서·참여자 만료", async ({
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(90000);
  const f = await fixture(request, browser, baseURL!, true);
  try {
    await select(f.p, "코드");
    await select(f.q, "코드");
    await expect(f.p.locator(".presence-avatars .peer")).toHaveCount(1);
    await expect(
      f.p.locator('[data-object-id="code"] .peer-selection-label'),
    ).toContainText("member · 선택");
    await editor(f.q).focus();
    await f.q.keyboard.press("ControlOrMeta+Home");
    await f.q.keyboard.press("Shift+ArrowRight");
    await f.q.keyboard.press("Shift+ArrowRight");
    await expect(
      f.p.locator('[data-object-id="code"] .peer-selection-label'),
    ).toContainText("member · 편집");
    await expect
      .poll(() => f.p.locator(".inspector-editor .cm-ySelection").count())
      .toBeGreaterThan(0);
    await editor(f.p).focus();
    await f.p.keyboard.press("ControlOrMeta+End");
    const cdp = await f.a.newCDPSession(f.p);
    await cdp.send("Input.imeSetComposition", {
      text: "ㅎ",
      selectionStart: 1,
      selectionEnd: 1,
    });
    await editor(f.q).focus();
    await f.q.keyboard.press("ControlOrMeta+Home");
    await f.q.keyboard.insertText("원격-");
    await saved(f.q);
    await cdp.send("Input.imeSetComposition", {
      text: "한글",
      selectionStart: 2,
      selectionEnd: 2,
    });
    await cdp.send("Input.insertText", { text: "한글" });
    await expect.poll(() => editorText(f.p)).toBe("원격-BASE한글");
    await expect.poll(() => editorText(f.q)).toBe("원격-BASE한글");
    await f.p.keyboard.insertText("!");
    await expect.poll(() => editorText(f.q)).toBe("원격-BASE한글!");
    await f.q.mouse.move(750, 450);
    await expect(f.p.locator(".peer-cursor")).toHaveCount(1);
    f.suppress();
    await expect(f.p.locator(".presence-avatars .peer")).toHaveCount(0, {
      timeout: 55000,
    });
    await expect(f.p.locator(".peer-cursor")).toHaveCount(0);
    await expect(f.p.locator(".peer-selection-label")).toHaveCount(0);
    // The actual editor stays usable; only stale transient presence expires.
    await f.q.keyboard.insertText("再");
    await expect(editor(f.p)).toContainText("再");
    await cdp.detach();
  } finally {
    await f.close();
  }
});
