import {
  test,
  expect,
  type Page,
  type APIRequestContext,
} from "@playwright/test";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { artifactPath } from "./artifacts";
import { authScope } from "../src/api";
test.use({ trace: "off" });
async function fixture(request: APIRequestContext) {
  const registration = await request.post("/api/register", {
    data: {
      name: "탐색 검증",
      email: `navigation-${randomUUID()}@example.test`,
      password: "Navigation-test-password-2026!",
    },
  });
  expect(registration.ok()).toBe(true);
  const auth = {
      ...(await registration.json()),
      scope: "team",
      serverUrl: new URL(registration.url()).origin,
    },
    headers = { Authorization: `Bearer ${auth.token}` };
  const { project } = await (
      await request.post("/api/projects", {
        headers,
        data: { title: "복구 가능한 프로젝트" },
      })
    ).json(),
    { canvas } = await (
      await request.post(`/api/projects/${project.id}/canvases`, {
        headers,
        data: { title: "키보드와 오프라인 탐색" },
      })
    ).json();
  const objects = [0, 1, 2].map((i) => ({
    id: `note-${i}`,
    kind: "sticky",
    title: `메모 ${i}`,
    text: `실제 문서 ${i}`,
    x: 30 + i * 240,
    y: 40,
    width: 220,
    height: 160,
    z: i,
  }));
  expect(
    (
      await request.post(`/api/canvases/${canvas.id}/commands`, {
        headers,
        data: {
          protocolVersion: 1,
          schemaVersion: 1,
          idempotencyKey: randomUUID(),
          expectedRevision: null,
          operations: objects.map((object) => ({ type: "create", object })),
        },
      })
    ).ok(),
  ).toBe(true);
  return { auth, headers, project, canvas, objects };
}
async function open(page: Page, base: string, auth: unknown, canvas: string) {
  await page.goto(base + "/#canvas=" + canvas);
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
async function shellReady(page: Page) {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller)
      await new Promise<void>((resolve) =>
        navigator.serviceWorker.addEventListener(
          "controllerchange",
          () => resolve(),
          { once: true },
        ),
      );
    const shell = await (await fetch("/offline-shell.json")).json(),
      cache = await caches.open(`workanything-shell-${shell.version}`);
    for (const file of shell.assets)
      if (!(await cache.match(file)))
        throw Error("실제 앱 shell 파일 누락: " + file);
  });
}
test("오프라인 목록은 캐시로 열고 팀 본문은 권한 재확인 후 복원하며 쓰기 실패와 실제 401을 알린다", async ({
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(90000);
  const f = await fixture(request),
    context = await browser.newContext(),
    page = await context.newPage();
  try {
    await page.addInitScript(() => {
      const counters = { queued: 0, fired: 0 };
      (
        window as unknown as { __waCloseProbe: typeof counters }
      ).__waCloseProbe = counters;
      const Native = window.WebSocket,
        descriptor = Object.getOwnPropertyDescriptor(
          Native.prototype,
          "onclose",
        )!;
      window.WebSocket = new Proxy(Native, {
        construct(Target, args) {
          const socket = Reflect.construct(Target, args) as WebSocket;
          let callback: ((event: CloseEvent) => void) | null = null;
          Object.defineProperty(socket, "onclose", {
            get: () => callback,
            set(value: ((event: CloseEvent) => void) | null) {
              callback = value;
              descriptor.set!.call(
                socket,
                value
                  ? (event: CloseEvent) => {
                      counters.queued++;
                      setTimeout(() => {
                        counters.fired++;
                        value.call(socket, event);
                      }, 1200);
                    }
                  : null,
              );
            },
          });
          return socket;
        },
      });
    });
    await open(page, baseURL!, f.auth, f.canvas.id);
    await expect
      .poll(() =>
        page.evaluate(
          (key) => localStorage.getItem(key) !== null,
          `workanything.navigation.v1.${authScope(f.auth)}.plugins`,
        ),
      )
      .toBe(true);
    await expect(page.locator(".save-detail")).toContainText("기기에 저장됨");
    await shellReady(page);
    await context.setOffline(true);
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "팀 문서 연결이 제한되었습니다" }),
    ).toBeVisible();
    await expect(page.locator('[data-object-id="note-0"]')).toHaveCount(0);
    await expect(page.getByText("실제 문서 0", { exact: true })).toHaveCount(0);
    await expect(
      page.getByRole("note", { name: "오프라인 목록 안내" }),
    ).toBeVisible();
    await expect(page.locator(".global-error")).toHaveCount(0);
    await page.getByRole("button", { name: "프로젝트 패널 열기/닫기" }).click();
    await page.getByText("프로젝트 관리", { exact: true }).click();
    page.once("dialog", (dialog) => dialog.accept());
    await page
      .getByRole("button", { name: "프로젝트 삭제", exact: true })
      .click();
    await expect(page.locator(".global-error")).toContainText(
      "서버에 연결할 수 없습니다",
    );
    await context.setOffline(false);
    await expect(page.locator('[data-object-id="note-0"]')).toContainText(
      "실제 문서 0",
    );
    await expect(page.locator(".save-status")).toContainText(
      "팀 서버에 동기화됨",
    );
    await expect(
      page.getByRole("note", { name: "오프라인 목록 안내" }),
    ).toHaveCount(0);
    await expect(page.locator(".global-error")).toContainText(
      "서버에 연결할 수 없습니다",
    );
    expect(
      (
        await request.get(`/api/projects/${f.project.id}/canvases`, {
          headers: f.headers,
        })
      ).ok(),
    ).toBe(true);
    await page.getByRole("button", { name: "알림 닫기", exact: true }).click();
    await expect(page.locator(".global-error")).toHaveCount(0);
    const priorClose = await page.evaluate(
      () =>
        (
          window as unknown as {
            __waCloseProbe: { queued: number; fired: number };
          }
        ).__waCloseProbe,
    );
    await context.setOffline(true);
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (window as unknown as { __waCloseProbe: { queued: number } })
              .__waCloseProbe.queued,
        ),
      )
      .toBeGreaterThan(priorClose.queued);
    await context.setOffline(false);
    await expect(page.locator(".save-status")).toContainText(
      "팀 서버에 동기화됨",
    );
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (window as unknown as { __waCloseProbe: { fired: number } })
              .__waCloseProbe.fired,
        ),
      )
      .toBeGreaterThan(priorClose.fired);
    expect(
      (
        await request.post(`/api/canvases/${f.canvas.id}/commands`, {
          headers: f.headers,
          data: {
            protocolVersion: 1,
            schemaVersion: 1,
            idempotencyKey: randomUUID(),
            expectedRevision: null,
            operations: [
              {
                type: "patch",
                id: "note-0",
                changes: { title: "재접속 후 검토" },
              },
            ],
          },
        })
      ).ok(),
    ).toBe(true);
    const updated = page.locator('[data-object-id="note-0"]');
    await expect(updated).toHaveAccessibleName("재접속 후 검토");
    await expect(updated).toContainText("실제 문서 0");
    await expect(page.locator(".save-status")).toContainText(
      "팀 서버에 동기화됨",
    );
    await page.screenshot({
      path: artifactPath("navigation-online-no-stale-toast.png"),
    });
    const fresh = await browser.newContext(),
      empty = await fresh.newPage();
    try {
      await empty.goto(baseURL! + "/#canvas=" + f.canvas.id);
      await shellReady(empty);
      await empty.evaluate(
        (auth) =>
          localStorage.setItem("workanything.auth.v1", JSON.stringify(auth)),
        f.auth,
      );
      await fresh.setOffline(true);
      await empty.reload();
      await expect(empty.locator(".global-error")).toContainText(
        "서버에 연결할 수 없습니다",
      );
      await expect(
        empty.getByRole("note", { name: "오프라인 목록 안내" }),
      ).toHaveCount(0);
    } finally {
      await fresh.close();
    }
    expect(
      (
        await request.post("/api/logout", { headers: f.headers, data: {} })
      ).ok(),
    ).toBe(true);
    await page.reload();
    await expect(page.locator(".global-error")).toContainText(
      /인증|로그인|권한/,
    );
    await writeFile(
      artifactPath("navigation-offline-summary.json"),
      JSON.stringify(
        {
          actualOfflineReload: true,
          completeShellVerified: true,
          offlineTeamBodyHiddenUntilReauthorized: true,
          cachedNavigationVisible: true,
          knownEmptyPluginCache: true,
          noStaleBackgroundToast: true,
          onlineRefresh: true,
          explicitFailedDeletePreservedUntilDismiss: true,
          failedDeleteNotAutomaticallyRetried: true,
          cacheMissingNetworkErrorVisible: true,
          actualRevokedSession401Visible: true,
          staleSocketCloseDelayedAndFired: true,
          currentSocketRemainsOnlineAndReceivesChange: true,
        },
        null,
        2,
      ),
    );
  } finally {
    await context.close();
  }
});
test("레이어 roving 초점·Space 다중 선택·Enter 캔버스 초점은 문서를 변경하지 않는다", async ({
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(60000);
  const f = await fixture(request),
    context = await browser.newContext(),
    page = await context.newPage();
  try {
    await open(page, baseURL!, f.auth, f.canvas.id);
    await page.getByRole("button", { name: "보기", exact: true }).click();
    await page
      .getByRole("button", { name: "레이어 패널", exact: true })
      .click();
    const read = async () =>
        await (
          await request.get(`/api/canvases/${f.canvas.id}`, {
            headers: f.headers,
          })
        ).json(),
      before = await read(),
      list = page.getByRole("listbox", { name: "캔버스 오브젝트" }),
      options = list.getByRole("option");
    expect(await options.count()).toBe(3);
    await expect(list.locator('[role="option"][tabindex="0"]')).toHaveCount(1);
    await options.first().focus();
    await page.keyboard.press("ArrowDown");
    await expect(options.nth(1)).toBeFocused();
    await page.keyboard.press("Space");
    await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("End");
    await expect(options.last()).toBeFocused();
    await page.keyboard.press("Shift+Space");
    await expect(options.last()).toHaveAttribute("aria-selected", "true");
    expect(await list.locator('[aria-selected="true"]').count()).toBe(2);
    await page.keyboard.press("Home");
    await expect(options.first()).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(options.first()).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("region", { name: "편집 캔버스", exact: true }),
    ).toBeFocused();
    expect((await read()).revision).toBe(before.revision);
    expect((await read()).objects).toEqual(before.objects);
    await page.getByLabel("오브젝트 검색", { exact: true }).fill("메모 2");
    await expect(options).toHaveCount(1);
    await expect(options.first()).toHaveAttribute("tabindex", "0");
    await page.screenshot({
      path: artifactPath("navigation-keyboard-layer.png"),
    });
    await writeFile(
      artifactPath("navigation-keyboard-summary.json"),
      JSON.stringify(
        {
          singleTabStop: true,
          arrowsHomeEndMoveFocus: true,
          spaceMultiSelect: true,
          enterCanvasFocus: true,
          filteredRovingTabStop: true,
          noCanvasNudgeFromListKeys: true,
          documentRevisionUnchanged: true,
        },
        null,
        2,
      ),
    );
  } finally {
    await context.close();
  }
});
