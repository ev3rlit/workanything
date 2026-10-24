import { expect, test } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { objectUxEnvironment } from "./objectUxEnvironment";

test("확장 renderer 오류 실제 UX: 격리오류·원문보존·다시확인·복구후쓰기", async ({
  browser,
  request,
}) => {
  test.setTimeout(90000);
  test.skip(!process.env.WA_OBJECT_UX_RUN, "격리 평가 전용");
  const e = await objectUxEnvironment(browser, request, "확장 오류 상세 평가"),
    { page, run, read, command, select, capture } = e;
  let stage = "install";
  try {
    const manifest = JSON.parse(
      await readFile("crates/wa-server/tests/fixtures/counter-v1.json", "utf8"),
    );
    manifest.id = `org.workanything.ux-error-${randomUUID().slice(0, 8)}`;
    manifest.title = "오류 복구 평가 카운터";
    manifest.assets[0].text +=
      '<button id="ux-error">보기 오류 재현</button><script>document.getElementById("ux-error").onclick=()=>{throw new Error("UX renderer failure")}</script>';
    await page.getByRole("button", { name: "확장", exact: true }).click();
    const manager = page.getByRole("dialog");
    await manager
      .getByLabel("확장 manifest JSON", { exact: true })
      .fill(JSON.stringify(manifest));
    await manager
      .getByRole("button", { name: "확장 등록", exact: true })
      .click();
    await expect(manager).toContainText(manifest.id);
    await manager.getByRole("button", { name: "닫기", exact: true }).click();
    const object = {
      id: "ux-renderer-fault",
      kind: `plugin:${manifest.id}`,
      title: manifest.title,
      x: 700,
      y: 650,
      width: 360,
      height: 280,
      z: 230,
      color: "#fff",
      text: "오류 상황에서도 지킬 원문",
      data: {
        pluginId: manifest.id,
        pluginVersion: "1.0.0",
        count: 0,
        opaque: { keep: "한국어 원문", bytes: [1, 2, 3] },
      },
      contentVersion: 1,
    };
    await command([{ type: "create", object }]);
    await select(object.id);
    const card = page.locator(`[data-object-id="${object.id}"]`),
      renderer = () => card.frameLocator("iframe").frameLocator("#renderer");
    await expect(renderer().locator("#count")).toHaveText("0");
    const before = (await read()).objects.find((o) => o.id === object.id)!;
    const beforeShot = await capture("extension-renderer-before");
    stage = "runtime error";
    await renderer()
      .getByRole("button", { name: "보기 오류 재현", exact: true })
      .click();
    await expect(card.locator(".object-fallback")).toContainText(
      "확장 보기에서 오류가 발생했습니다",
    );
    await expect(card.locator(".object-fallback")).toContainText("한국어 원문");
    expect(
      (await read()).objects.find((o) => o.id === object.id)!.data,
    ).toEqual(before.data);
    expect((await read()).objects.find((o) => o.id === object.id)!.text).toBe(
      before.text,
    );
    const faultShot = await capture("extension-renderer-failed-preserved");
    stage = "retry";
    await card.getByRole("button", { name: "다시 확인", exact: true }).click();
    await expect(renderer().locator("#count")).toHaveText("0");
    await renderer()
      .getByRole("button", { name: "카운터 1 증가", exact: true })
      .click();
    await expect(renderer().locator("#count")).toHaveText("1");
    await expect
      .poll(
        async () =>
          (await read()).objects.find((o) => o.id === object.id)!.data.count,
      )
      .toBe(1);
    expect(
      (await read()).objects.find((o) => o.id === object.id)!.data.opaque,
    ).toEqual(before.data.opaque);
    expect(
      e.errors.filter((error) => !error.includes("UX renderer failure")),
    ).toEqual([]);
    await writeFile(
      join(run, "extension-error-results.json"),
      JSON.stringify(
        {
          status: "passed",
          stage,
          results: [
            {
              todo: "OBJ-X01",
              pluginId: manifest.id,
              objectType: `plugin:${manifest.id}`,
              checks: [
                "새설치 manifest 개별 실제iframe",
                "runtime throw→host 안내·원문/opaque 보존",
                "명시 다시확인→renderer 재기동",
                "복구후 실제SDK쓰기·정규저장",
              ],
              screenshots: [
                beforeShot,
                faultShot,
                await capture("extension-renderer-recovered"),
              ],
            },
          ],
          expectedFaults: e.errors.filter((error) =>
            error.includes("UX renderer failure"),
          ),
        },
        null,
        2,
      ) + "\n",
    );
  } catch (error) {
    await capture("extension-renderer-failure-observed");
    await writeFile(
      join(run, "extension-error-results.json"),
      JSON.stringify(
        {
          status: "failed",
          stage,
          errors: e.errors,
          error: error instanceof Error ? error.message : String(error),
        },
        null,
        2,
      ) + "\n",
    );
    throw error;
  } finally {
    await e.context.close();
  }
});
