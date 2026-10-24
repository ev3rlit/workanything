import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { artifactPath } from "./artifacts";

test("장치별 편집 설정·키보드·고대비와 접근성 트리가 실제 공동 편집을 보존한다", async ({
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(90000);
  const register = async (name: string) =>
    (
      await request.post("/api/register", {
        data: {
          name,
          email: `${name}-${randomUUID()}@editing.test`,
          password: "editing-test-password-2026",
        },
      })
    ).json();
  const a = await register("편집자"),
    b = await register("참여자"),
    headers = { Authorization: `Bearer ${a.token}` };
  const { project } = await (
    await request.post("/api/projects", {
      headers,
      data: { title: "키보드와 장치 설정" },
    })
  ).json();
  await request.post(`/api/projects/${project.id}/members`, {
    headers,
    data: { email: b.user.email, role: "editor" },
  });
  const { canvas } = await (
    await request.post(`/api/projects/${project.id}/canvases`, {
      headers,
      data: { title: "접근 가능한 캔버스" },
    })
  ).json();
  const objects = ["메모 하나", "메모 둘", "메모 셋"].map((title, i) => ({
    id: `note-${i}`,
    kind: "sticky",
    title,
    text: `한글 본문 ${i}`,
    x: 120 + i * 250,
    y: 130,
    width: 220,
    height: 160,
    z: i,
    color: "#fff1a8",
    data: {},
    contentVersion: 1,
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
  const ac = await browser.newContext({
      viewport: { width: 1600, height: 1100 },
    }),
    bc = await browser.newContext({ viewport: { width: 1600, height: 1100 } }),
    owner = await ac.newPage(),
    peer = await bc.newPage();
  const errors: string[] = [];
  for (const p of [owner, peer])
    p.on("pageerror", (e) => errors.push(e.message));
  const open = async (page: Page, auth: unknown) => {
    await page.goto(`${baseURL}/#canvas=${canvas.id}`);
    await page.evaluate(
      (value) =>
        localStorage.setItem("workanything.auth.v1", JSON.stringify(value)),
      auth,
    );
    await page.reload();
    await expect(page.locator(".save-status")).toContainText("서버에 저장됨");
  };
  const read = async () =>
    (await request.get(`/api/canvases/${canvas.id}`, { headers })).json();
  const select = async (page: Page, title: string) =>
    page.getByRole("option", { name: title, exact: true }).click();
  try {
    await open(owner, a);
    await open(peer, b);
    const before = (await read()).revision;
    await owner
      .getByRole("button", { name: "편집 설정과 단축키", exact: true })
      .click();
    const dialog = owner.getByRole("dialog", { name: "편집 설정과 단축키" });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: "편집 설정 닫기" }),
    ).toBeFocused();
    await dialog.getByLabel("방향키 이동량 (px)", { exact: true }).fill("3");
    await dialog.getByLabel("방향키 이동량 (px)", { exact: true }).press("Tab");
    await dialog
      .getByLabel("Shift 방향키 이동량 (px)", { exact: true })
      .fill("24");
    await dialog
      .getByLabel("Shift 방향키 이동량 (px)", { exact: true })
      .press("Tab");
    await dialog.getByLabel("그리드 표시", { exact: true }).uncheck();
    await dialog.getByLabel("8px 그리드에 스냅", { exact: true }).uncheck();
    await dialog.getByLabel("편집 도구 고대비").check();
    await dialog.getByLabel("화면 전환 효과 줄이기").check();
    await expect(owner.locator("html")).toHaveAttribute(
      "data-wa-contrast",
      "high",
    );
    await expect(peer.locator("html")).toHaveAttribute(
      "data-wa-contrast",
      "standard",
    );
    const contrast = await dialog.evaluate((node) => {
      const css = getComputedStyle(node),
        label = getComputedStyle(node.querySelector("label")!);
      return { color: label.color, background: css.backgroundColor };
    });
    expect(contrast).toEqual({
      color: "rgb(16, 16, 16)",
      background: "rgb(255, 255, 255)",
    });
    await dialog.getByRole("button", { name: "완료", exact: true }).click();
    expect((await read()).revision).toBe(before);
    await owner.reload();
    await expect(owner.locator(".save-status")).toContainText("서버에 저장됨");
    await expect(
      owner.getByRole("button", { name: "그리드 표시", exact: true }),
    ).toHaveAttribute("aria-pressed", "false");
    await select(owner, "메모 하나");
    const surface = owner.getByRole("region", {
      name: "편집 캔버스",
      exact: true,
    });
    await surface.focus();
    await owner.keyboard.press("ArrowRight");
    await owner.keyboard.press("Shift+ArrowDown");
    await expect
      .poll(async () => {
        const item = (await read()).objects.find(
          (o: { id: string }) => o.id === "note-0",
        );
        return [item.x, item.y];
      })
      .toEqual([123, 154]);
    await select(peer, "메모 하나");
    await expect(peer.getByLabel("X", { exact: true })).toHaveValue("123");
    await owner.getByRole("button", { name: "실행 취소", exact: true }).click();
    await expect
      .poll(
        async () =>
          (await read()).objects.find((o: { id: string }) => o.id === "note-0")
            .y,
      )
      .toBe(130);
    // Form focus and native button Space must not trigger canvas shortcuts.
    await owner.getByLabel("오브젝트 이름", { exact: true }).focus();
    await owner.keyboard.press("Home");
    await owner.keyboard.press("ArrowRight");
    expect(
      (await read()).objects.find((o: { id: string }) => o.id === "note-0").x,
    ).toBe(123);
    const grid = owner.getByRole("button", {
      name: "그리드 표시",
      exact: true,
    });
    await grid.focus();
    await grid.press("Space");
    await expect(grid).toHaveAttribute("aria-pressed", "true");
    // Roving list navigation changes focus, not positions; Space changes selection.
    await surface.focus();
    await owner.keyboard.press("Escape");
    const list = owner.getByRole("listbox", { name: "캔버스 오브젝트" });
    const options = list.getByRole("option");
    await options.first().focus();
    await owner.keyboard.press("ArrowDown");
    await expect(options.nth(1)).toBeFocused();
    await owner.keyboard.press("End");
    await expect(options.last()).toBeFocused();
    await owner.keyboard.press("Space");
    await expect(options.last()).toHaveAttribute("aria-selected", "true");
    await owner.keyboard.press("Enter");
    await expect(surface).toBeFocused();
    await owner.keyboard.press("Enter");
    const editor = owner.locator(
      '[data-object-id="note-0"] [contenteditable="true"]',
    );
    await expect(editor).toBeFocused();
    await owner.keyboard.press("Escape");
    await expect(surface).toBeFocused();
    await owner.keyboard.press("?");
    await expect(dialog).toBeVisible();
    await owner.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
    // Shared hiding/reordering remains separate from local display preferences.
    await select(owner, "메모 하나");
    await owner.getByRole("button", { name: "맨 앞으로", exact: true }).click();
    await expect
      .poll(
        async () =>
          (await read()).objects.find((o: { id: string }) => o.id === "note-0")
            .z,
      )
      .toBe(3);
    await owner.getByRole("button", { name: "숨기기", exact: true }).click();
    await expect(peer.locator('[data-object-id="note-0"]')).toHaveCount(0);
    await expect(
      peer.getByRole("option", { name: "메모 하나", exact: true }),
    ).toBeVisible();
    await owner.getByRole("button", { name: "표시", exact: true }).click();
    await expect(peer.locator('[data-object-id="note-0"]')).toBeVisible();
    await select(owner, "메모 둘");
    const card = owner.locator('[data-object-id="note-1"]');
    const drag = async (dx: number, dy: number, alt = false) => {
      const box = await card.boundingBox();
      if (alt) await owner.keyboard.down("Alt");
      await owner.mouse.move(box!.x + 40, box!.y + 60);
      await owner.mouse.down();
      await owner.mouse.move(box!.x + 40 + dx, box!.y + 60 + dy, { steps: 4 });
      await owner.mouse.up();
      if (alt) await owner.keyboard.up("Alt");
    };
    const position = async () => {
      const item = (await read()).objects.find(
        (o: { id: string }) => o.id === "note-1",
      );
      return [item.x, item.y];
    };
    await drag(13, 7);
    await expect.poll(position).toEqual([383, 137]);
    await owner.getByRole("button", { name: "스냅", exact: true }).click();
    await drag(9, 9);
    await expect.poll(position).toEqual([392, 144]);
    await drag(5, 6, true);
    await expect.poll(position).toEqual([397, 150]);
    const handle = await owner
      .getByRole("button", { name: "메모 둘 크기 변경", exact: true })
      .boundingBox();
    await owner.mouse.move(
      handle!.x + handle!.width / 2,
      handle!.y + handle!.height / 2,
    );
    await owner.mouse.down();
    await owner.mouse.move(
      handle!.x + handle!.width / 2 + 15,
      handle!.y + handle!.height / 2 + 25,
      { steps: 4 },
    );
    await owner.mouse.up();
    await expect
      .poll(async () => {
        const item = (await read()).objects.find(
          (o: { id: string }) => o.id === "note-1",
        );
        return [item.width, item.height];
      })
      .toEqual([235, 185]);
    const preZoom = await card.boundingBox();
    await owner.getByRole("button", { name: "확대", exact: true }).click();
    await expect
      .poll(async () => Math.round((await card.boundingBox())!.width))
      .toBe(Math.round(preZoom!.width * 1.2));
    await owner.locator(".zoom-value").click();
    const prePan = await card.boundingBox(),
      surfaceBox = await surface.boundingBox(),
      revisionBeforePan = (await read()).revision;
    await surface.focus();
    await owner.keyboard.down("Space");
    await owner.mouse.move(surfaceBox!.x + 20, surfaceBox!.y + 350);
    await owner.mouse.down();
    await owner.mouse.move(surfaceBox!.x + 50, surfaceBox!.y + 370, {
      steps: 4,
    });
    await owner.mouse.up();
    await owner.keyboard.up("Space");
    await expect
      .poll(async () => {
        const box = await card.boundingBox();
        return [Math.round(box!.x - prePan!.x), Math.round(box!.y - prePan!.y)];
      })
      .toEqual([30, 20]);
    expect((await read()).revision).toBe(revisionBeforePan);
    await select(owner, "메모 둘");
    await owner
      .getByRole("option", { name: "메모 셋", exact: true })
      .click({ modifiers: ["Shift"] });
    await expect(owner.locator(".canvas-a11y-status")).toContainText(
      "2개 선택",
    );
    const client = await ac.newCDPSession(owner);
    const ax = await client.send("Accessibility.getFullAXTree");
    expect(
      ax.nodes.some(
        (n: any) =>
          n.role?.value === "region" && n.name?.value === "편집 캔버스",
      ),
    ).toBe(true);
    expect(
      ax.nodes.filter(
        (n: any) =>
          n.role?.value === "option" && n.name?.value?.startsWith("메모"),
      ).length,
    ).toBe(3);
    await owner.screenshot({
      path: artifactPath("editing-high-contrast.png"),
      fullPage: true,
    });
    await owner.emulateMedia({
      forcedColors: "active",
      reducedMotion: "reduce",
    });
    await options.first().focus();
    await owner.keyboard.press("Enter");
    await expect(surface).toBeFocused();
    await expect(surface).toHaveCSS("outline-style", "solid");
    await expect(grid).toBeVisible();
    await owner.screenshot({
      path: artifactPath("editing-forced-colors.png"),
      fullPage: true,
    });
    await owner.emulateMedia({ forcedColors: "none" });
    const searchCases = [
      {
        id: "source-code",
        kind: "code",
        title: "가격 계산",
        text: "function calculateSubtotal() { return 17; }",
        query: "calculateSubtotal",
      },
      {
        id: "source-doc",
        kind: "markdown",
        title: "기획 초안",
        text: "## 한국어 인수 기준\n재접속하면 변경 사항이 수렴해야 한다.",
        query: "한국어 인수",
      },
      {
        id: "source-decision",
        kind: "decision",
        title: "배포 결정",
        text: "결정 이유: 서비스 중단 시간을 줄인다.",
        query: "서비스 중단",
      },
      {
        id: "source-frame",
        kind: "section",
        title: "검토 프레임",
        text: "",
        query: "검토 프레임",
      },
    ];
    expect(
      (
        await request.post(`/api/canvases/${canvas.id}/commands`, {
          headers,
          data: {
            protocolVersion: 1,
            schemaVersion: 1,
            idempotencyKey: randomUUID(),
            operations: searchCases.map((item, i) => ({
              type: "create",
              object: {
                id: item.id,
                kind: item.kind,
                title: item.title,
                text: item.text,
                x: 10000 + i * 500,
                y: 9000,
                width: 350,
                height: 220,
                z: 10 + i,
                color: "#ffffff",
                data: {},
                contentVersion: 1,
              },
            })),
          },
        })
      ).ok(),
    ).toBeTruthy();
    await expect(
      owner.getByRole("option", { name: "가격 계산", exact: true }),
    ).toBeVisible();
    const searchRevision = (await read()).revision;
    for (const item of searchCases) {
      await owner
        .getByRole("textbox", { name: "오브젝트 검색", exact: true })
        .fill(item.query);
      await expect(list.getByRole("option")).toHaveCount(1);
      await list.getByRole("option", { name: item.title, exact: true }).click();
      const target = owner.locator(`[data-object-id="${item.id}"]`);
      await expect(target).toBeVisible();
      await expect
        .poll(async () => {
          const box = await target.boundingBox(),
            area = await surface.boundingBox();
          return Math.round(
            Math.abs(box!.x + box!.width / 2 - area!.x - area!.width / 2),
          );
        })
        .toBeLessThan(2);
    }
    expect((await read()).revision).toBe(searchRevision);
    await owner.screenshot({
      path: artifactPath("editing-search-reveal.png"),
      fullPage: true,
    });
    expect(
      (await read()).objects.some((o: { data: unknown }) =>
        JSON.stringify(o.data).includes("largeNudge"),
      ),
    ).toBe(false);
    expect(errors).toEqual([]);
  } finally {
    await ac.close();
    await bc.close();
  }
});
