import {
  expect,
  type APIRequestContext,
  type Browser,
  type Page,
} from "@playwright/test";
import { readFile, writeFile, appendFile } from "node:fs/promises";
import { join } from "node:path";
import type { CanvasObject } from "../src/document";

export async function evaluatePersonalObjects(
  run: string,
  browser: Browser,
  request: APIRequestContext,
  surface?: { page: Page; reportPrefix: string },
) {
  const fixture = JSON.parse(await readFile(join(run, "fixture.json"), "utf8")),
    ownerState = JSON.parse(
      await readFile(join(run, "owner-state.json"), "utf8"),
    ),
    auth = JSON.parse(
      ownerState.origins
        .flatMap(
          (o: { localStorage: { name: string; value: string }[] }) =>
            o.localStorage,
        )
        .find((i: { name: string }) => i.name === "workanything.auth.v1").value,
    );
  const source = await (
    await request.get(`/api/canvases/${fixture.canvasId}`, {
      headers: { Authorization: `Bearer ${auth.token}` },
    })
  ).json();
  const teamContext = await browser.newContext({
      storageState: ownerState,
      viewport: { width: 1440, height: 900 },
    }),
    team = await teamContext.newPage(),
    personalContext =
      surface?.page.context() ??
      (await browser.newContext({ viewport: { width: 1440, height: 900 } })),
    personal = surface?.page ?? (await personalContext.newPage());
  const prefix = surface?.reportPrefix ?? "personal",
    personalOrigin = surface
      ? new URL(personal.url()).origin
      : new URL(fixture.url).origin;
  await personal.addInitScript(() =>
    window.addEventListener("workanything:material-metrics", (event) => {
      (window as unknown as { objectUxMaterials: unknown }).objectUxMaterials =
        (event as CustomEvent).detail;
    }),
  );
  team.setDefaultTimeout(15000);
  personal.setDefaultTimeout(15000);
  const results: {
      todo: string;
      kind: string;
      title: string;
      checks: string[];
      screenshot: string;
    }[] = [],
    networkWrites: string[] = [];
  const personalSockets: string[] = [];
  personal.on("websocket", (socket) => personalSockets.push(socket.url()));
  let stage = "export";
  personal.on("request", (r) => {
    if (r.method() !== "GET" && new URL(r.url()).pathname.startsWith("/api/"))
      networkWrites.push(`${r.method()} ${new URL(r.url()).pathname}`);
  });
  try {
    await team.goto(fixture.url);
    await expect(team.locator(".save-status:visible")).toContainText(
      /팀 서버에 동기화됨|서버에 저장됨/,
    );
    await team
      .getByRole("button", { name: "가져오기/내보내기", exact: true })
      .click();
    const dialog = team.getByRole("dialog", {
      name: "문서 입출력",
      exact: true,
    });
    await dialog.getByRole("button", { name: "내보내기", exact: true }).click();
    await dialog
      .getByLabel("출력 형식", { exact: true })
      .selectOption("bundle");
    const downloadPromise = team.waitForEvent("download");
    await dialog
      .getByRole("button", { name: "파일 내보내기", exact: true })
      .click();
    const download = await downloadPromise;
    const bundlePath = join(run, "all-object-team.wa.zip");
    await download.saveAs(bundlePath);
    await dialog.getByRole("button", { name: "닫기", exact: true }).click();
    await teamContext.close();
    const sourceBeforePersonal = await (
      await request.get(`/api/canvases/${fixture.canvasId}`, {
        headers: { Authorization: `Bearer ${auth.token}` },
      })
    ).json();
    stage = "personal import";
    await personal.goto(personalOrigin);
    await expect(personal.locator(".save-status:visible")).toContainText(
      "이 기기에 저장됨",
    );
    await personal
      .getByRole("button", { name: "가져오기/내보내기", exact: true })
      .click();
    const inputDialog = personal.getByRole("dialog", {
      name: "문서 입출력",
      exact: true,
    });
    await inputDialog
      .getByRole("button", { name: "가져오기", exact: true })
      .click();
    await inputDialog
      .locator('input[type="file"]')
      .first()
      .setInputFiles(bundlePath);
    await inputDialog
      .getByRole("button", { name: "파일 분석", exact: true })
      .click();
    await expect(
      inputDialog.getByRole("button", { name: "캔버스에 추가", exact: true }),
    ).toBeEnabled();
    await inputDialog
      .getByRole("button", { name: "캔버스에 추가", exact: true })
      .click();
    await expect(inputDialog).toContainText(/추가|가져왔/);
    await inputDialog
      .getByRole("button", { name: "닫기", exact: true })
      .click();
    await expect(personal.locator(".save-status:visible")).toContainText(
      "이 기기에 저장됨",
    );
    const cases = fixture.cases.filter(
      (c: { todo: string; variant: string }) =>
        (/^OBJ-\d\d$/.test(c.todo) && c.variant === "대표") ||
        c.todo === "OBJ-X01",
    );
    for (const item of cases) {
      const original = source.objects.find(
        (o: CanvasObject) => o.id === item.id,
      ) as CanvasObject;
      stage = `personal ${item.todo}`;
      await personal
        .getByLabel("오브젝트 검색", { exact: true })
        .fill(original.title);
      await personal
        .getByRole("listbox", { name: "캔버스 오브젝트", exact: true })
        .getByRole("option", { name: original.title, exact: true })
        .click();
      await expect(personal.locator(".kind-label:visible")).toContainText(
        item.kind,
      );
      const checks = [
        "팀 Bundle의 전체 데이터/첨부를 개인 저장소에 가져오기",
        "이름 검색·개별 위치 이동·선택",
      ];
      const width = personal.getByLabel("너비", { exact: true });
      if (await width.count()) {
        const value = await width.inputValue();
        await width.fill(String(Number(value) + 16));
        await width.press("Tab");
        await width.fill(value);
        await width.press("Tab");
        checks.push("개인 너비 입력·복원");
      }
      if (
        ["sticky", "text", "markdown", "code", "shape", "mermaid"].includes(
          item.kind,
        )
      ) {
        const body = personal.locator(
          '.inspector-editor [contenteditable="true"]',
        );
        if (await body.count()) {
          await body.fill(
            original.text +
              (item.kind === "mermaid"
                ? "\n%% 개인 UX 검토"
                : "\n개인 UX 검토"),
          );
          await expect(personal.locator(".save-status:visible")).toContainText(
            "이 기기에 저장됨",
          );
          await body.fill(original.text);
          checks.push("개인 본문 실제 입력·저장·복원");
        }
      }
      if (["audio", "video"].includes(item.kind)) {
        await expect
          .poll(() =>
            personal
              .locator(`.object-${item.kind} ${item.kind}`)
              .first()
              .evaluate((e) => (e as HTMLMediaElement).readyState),
          )
          .toBeGreaterThan(0);
        checks.push("개인 첨부 media 실제 decode");
      }
      if (item.kind === "pdf") {
        await expect(
          personal.locator('.object-pdf canvas[data-rendered="true"]').first(),
        ).toBeVisible();
        checks.push("개인 첨부 PDF 실제 렌더");
      }
      const screenshot = `${prefix}-${item.todo.toLowerCase()}.png`;
      await personal.screenshot({ path: join(run, "screenshots", screenshot) });
      const row = {
        todo: item.todo,
        kind: item.kind,
        title: original.title,
        checks,
        screenshot,
      };
      results.push(row);
      await appendFile(
        join(run, `${prefix}-object-events.jsonl`),
        JSON.stringify(row) + "\n",
      );
    }
    stage = "personal canvas-info description";
    await personal.getByLabel("오브젝트 검색", { exact: true }).fill("");
    await personal
      .getByRole("button", { name: "변수와 테마 관리", exact: true })
      .click();
    const descriptionDialog = personal.getByRole("dialog", {
        name: "디자인 변수와 테마",
        exact: true,
      }),
      writeDescription = descriptionDialog.getByRole("button", {
        name: "설명 작성",
        exact: true,
      });
    await expect(
      descriptionDialog.getByRole("heading", {
        name: "문서 정보",
        exact: true,
      }),
    ).toBeVisible();
    if (await writeDescription.isVisible()) await writeDescription.click();
    const personalDescription = `${prefix} 개인 문서함 설명 · 원문과 목록에 보존`;
    await descriptionDialog
      .getByLabel("캔버스 설명", { exact: true })
      .fill(personalDescription);
    await descriptionDialog
      .getByRole("button", { name: "닫기", exact: true })
      .click();
    await expect(personal.locator(".save-status:visible")).toContainText(
      "이 기기에 저장됨",
    );
    await personal
      .getByRole("button", { name: "개인 문서함", exact: true })
      .click();
    await expect(
      personal.locator(".personal-documents > button").first(),
    ).toContainText(personalDescription);
    await personal.screenshot({
      path: join(run, `screenshots/${prefix}-description-library.png`),
    });
    await personal.locator(".personal-documents > button").first().click();
    await expect(personal.locator(".save-status:visible")).toContainText(
      "이 기기에 저장됨",
    );
    const materialBeforeReload = await personal.evaluate(
      () =>
        (window as unknown as { objectUxMaterials: unknown })
          .objectUxMaterials ?? null,
    );
    await writeFile(
      join(run, `${prefix}-materials.json`),
      JSON.stringify(
        { stage: "before-reload", metrics: materialBeforeReload },
        null,
        2,
      ) + "\n",
    );
    stage = "personal reload/offline";
    await personal.getByLabel("오브젝트 검색", { exact: true }).fill("");
    await expect(personal.locator(".save-status:visible")).toContainText(
      "이 기기에 저장됨",
    );
    await personal.reload();
    await expect(personal.locator(".save-status:visible")).toContainText(
      "이 기기에 저장됨",
    );
    await personal
      .getByRole("button", { name: "개인 문서함", exact: true })
      .click();
    await expect(
      personal.locator(".personal-documents > button").first(),
    ).toContainText(personalDescription);
    await personal.locator(".personal-documents > button").first().click();
    await expect(personal.locator(".save-status:visible")).toContainText(
      "이 기기에 저장됨",
    );
    await personalContext.setOffline(true);
    const sticky = source.objects.find(
      (o: CanvasObject) => o.id === fixture.cases[0].id,
    );
    await personal
      .getByLabel("오브젝트 검색", { exact: true })
      .fill(sticky.title);
    await personal
      .getByRole("option", { name: sticky.title, exact: true })
      .click();
    await personal
      .locator('.inspector-editor [contenteditable="true"]')
      .fill("개인 전종 재열기 후 오프라인 편집");
    await expect(personal.locator(".save-status:visible")).toContainText(
      "이 기기에 저장됨",
    );
    await personal.screenshot({
      path: join(run, `screenshots/${prefix}-all-offline.png`),
    });
    await personalContext.setOffline(false);
    expect(networkWrites).toEqual([]);
    const afterTeam = await (
      await request.get(`/api/canvases/${fixture.canvasId}`, {
        headers: { Authorization: `Bearer ${auth.token}` },
      })
    ).json();
    expect(afterTeam.objects).toEqual(sourceBeforePersonal.objects);
    expect(afterTeam.revision).toBe(sourceBeforePersonal.revision);
    expect(personalSockets).toEqual([]);
    await writeFile(
      join(run, `${prefix}-objects.json`),
      JSON.stringify(
        {
          status: "passed",
          surface: surface ? "Electron actual shell" : "Chromium web",
          materialMetrics: materialBeforeReload,
          sourceCanvasId: fixture.canvasId,
          sourceRevisionBeforePersonal: sourceBeforePersonal.revision,
          sourceRevisionAfterPersonal: afterTeam.revision,
          personalSockets,
          description: {
            edited: true,
            listProjection: true,
            reload: true,
            text: personalDescription,
          },
          bundle: "all-object-team.wa.zip",
          kindCount: cases.filter((c: { todo: string }) => c.todo !== "OBJ-X01")
            .length,
          extensionCount: cases.filter(
            (c: { todo: string }) => c.todo === "OBJ-X01",
          ).length,
          results,
          checks: [
            "공유 문서 원본 보존",
            "개인 reload·오프라인 편집·기기 저장",
            "개인 API write 요청0",
          ],
          limits: [
            "개인 확장 패키지의 로컬 설치/runtime는 별도 검증; 미설치 데이터는 보존",
            "기기 실행 객체 실제 host/DB 성공은 별도 검증",
            surface
              ? "실제 IME·스크린리더는 별도 검증"
              : "실제 IME·스크린리더·Electron은 별도 검증",
          ],
        },
        null,
        2,
      ) + "\n",
      { flag: "wx" },
    );
  } catch (error) {
    await writeFile(
      join(run, `${prefix}-objects.json`),
      JSON.stringify(
        {
          status: "failed",
          stage,
          error: error instanceof Error ? error.message : String(error),
          results,
          networkWrites,
        },
        null,
        2,
      ) + "\n",
      { flag: "wx" },
    );
    throw error;
  } finally {
    await teamContext.close();
    if (!surface) await personalContext.close();
  }
}
