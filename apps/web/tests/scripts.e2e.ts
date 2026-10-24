import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { DEFAULT_SCRIPT, DEFAULT_SCRIPT_SPEC } from "../src/scriptEngine";
import { artifactPath } from "./artifacts";

test("실제 WASM Script: 두 사용자 입력 병합·파생 상태·격리 실패·오프라인·정적 export·레이어 전환 undo", async ({
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(120000);
  const stamp = randomUUID(),
    register = async (name: string) =>
      await (
        await request.post("/api/register", {
          data: {
            name,
            email: `${name}-${stamp}@script.test`,
            password: "script-test-password-123",
          },
        })
      ).json();
  const a = await register("owner"),
    b = await register("member"),
    headers = { Authorization: `Bearer ${a.token}` };
  const { project } = await (
    await request.post("/api/projects", {
      headers,
      data: { title: "공유 생성기" },
    })
  ).json();
  await request.post(`/api/projects/${project.id}/members`, {
    headers,
    data: { email: b.user.email, role: "editor" },
  });
  const { canvas } = await (
    await request.post(`/api/projects/${project.id}/canvases`, {
      headers,
      data: { title: "원문과 파생 레이어" },
    })
  ).json();
  const create = (
    id: string,
    kind: string,
    title: string,
    text: string,
    x: number,
    data: unknown,
  ) => ({
    type: "create",
    object: {
      id,
      kind,
      title,
      text,
      x,
      y: 120,
      width: 520,
      height: 220,
      z: 1,
      color: "#ffffff",
      contentVersion: 1,
      data,
    },
  });
  expect(
    (
      await request.post(`/api/canvases/${canvas.id}/commands`, {
        headers,
        data: {
          protocolVersion: 1,
          schemaVersion: 1,
          idempotencyKey: randomUUID(),
          operations: [
            create("generator", "script", "공유 Script", DEFAULT_SCRIPT, 100, {
              script: DEFAULT_SCRIPT_SPEC,
            }),
            create("manual", "sticky", "수동 메모", "계속 편집", 750, {}),
          ],
        },
      })
    ).ok(),
  ).toBeTruthy();
  const ac = await browser.newContext(),
    bc = await browser.newContext(),
    owner = await ac.newPage(),
    member = await bc.newPage(),
    errors: string[] = [],
    external: string[] = [];
  const read = async () =>
    (
      await (
        await request.get(`/api/canvases/${canvas.id}`, { headers })
      ).json()
    ).objects;
  const saved = async (page: typeof owner) =>
    expect(page.locator(".save-status")).toContainText("서버에 저장됨");
  const select = async (page: typeof owner, title: string) =>
    page
      .getByRole("listbox", { name: "캔버스 오브젝트" })
      .getByRole("option", { name: title, exact: true })
      .click();
  const source = (page: typeof owner) =>
    page.locator(".script-panel .inspector-editor [contenteditable=true]");
  const output = (page: typeof owner) =>
    page.locator('[data-script-result="generator"]');
  try {
    for (const [page, auth] of [
      [owner, a],
      [member, b],
    ] as const) {
      page.on("pageerror", (error) => {
        errors.push(error.message);
        console.error("Script page error:", error.message);
      });
      page.on("requestfailed", (request) => {
        const path = new URL(request.url()).pathname;
        if (path.startsWith("/assets/"))
          console.error(
            "Script asset request failed:",
            path,
            request.failure()?.errorText,
          );
      });
      page.on("request", (request) => {
        if (
          /^https?:/.test(request.url()) &&
          new URL(request.url()).origin !== new URL(baseURL!).origin
        )
          external.push(request.url());
      });
      await page.addInitScript(
        (auth) =>
          localStorage.setItem("workanything.auth.v1", JSON.stringify(auth)),
        auth,
      );
      await page.goto(`${baseURL}/#canvas=${canvas.id}`);
      await saved(page);
      await select(page, "공유 Script");
      await expect(output(page)).toContainText("아이디어 3");
    }
    expect((await read()).length).toBe(2);
    await owner.locator(".script-panel summary").click();
    for (const [id, type] of [
      ["show", "boolean"],
      ["mode", "select"],
    ]) {
      await owner.getByLabel("새 Script 입력 ID", { exact: true }).fill(id);
      await owner
        .getByLabel("새 Script 입력 타입", { exact: true })
        .selectOption(type);
      await owner
        .getByRole("button", { name: "Script 입력 추가", exact: true })
        .click();
    }
    await owner.getByLabel("Script show", { exact: true }).check();
    await owner.getByLabel("Script mode", { exact: true }).selectOption("둘째");
    await expect(
      member.getByLabel("Script show", { exact: true }),
    ).toBeChecked();
    await expect(member.getByLabel("Script mode", { exact: true })).toHaveValue(
      "둘째",
    );
    await source(owner).fill(
      '(input)=>[{id:"typed",kind:"text",text:String(input.show)+" · "+input.mode,color:input.color}]',
    );
    await expect(output(owner)).toContainText("true · 둘째");
    await expect(output(member)).toContainText("true · 둘째");
    await source(owner).fill(DEFAULT_SCRIPT);
    await expect(output(owner)).toContainText("아이디어 3");
    await Promise.all([ac.setOffline(true), bc.setOffline(true)]);
    await owner.getByLabel("Script 개수", { exact: true }).fill("4");
    await member.getByLabel("Script 문구", { exact: true }).fill("동료의 카드");
    await expect(output(owner)).toContainText("아이디어 4");
    await expect(output(member)).toContainText("동료의 카드 3");
    await Promise.all([ac.setOffline(false), bc.setOffline(false)]);
    await saved(owner);
    await saved(member);
    await expect(output(owner)).toContainText("동료의 카드 4");
    await expect(output(member)).toContainText("동료의 카드 4");
    await owner.getByRole("button", { name: "실행 취소", exact: true }).click();
    await saved(owner);
    await expect(owner.getByLabel("Script 개수", { exact: true })).toHaveValue(
      "3",
    );
    await expect(output(member)).toContainText("동료의 카드 3");
    expect((await read()).length).toBe(2);
    await source(owner).fill("()=>{while(true){}} ");
    await expect(owner.locator(".script-panel")).toContainText(
      /interrupted|시간 제한/,
    );
    await expect(output(owner)).toHaveCount(0);
    await select(member, "수동 메모");
    await member
      .locator(".inspector-editor [contenteditable=true]")
      .fill("생성 오류 중에도 공동 편집");
    await saved(member);
    await expect(owner.locator('[data-object-id="manual"]')).toContainText(
      "생성 오류 중에도 공동 편집",
    );
    await source(owner).fill(DEFAULT_SCRIPT);
    await expect(output(owner)).toContainText("동료의 카드 3");
    await owner.evaluate(async () => {
      await navigator.serviceWorker.ready;
      const shell = await (await fetch("/offline-shell.json")).json();
      const cache = await caches.open(`workanything-shell-${shell.version}`);
      for (const path of shell.assets)
        if (!(await cache.match(path)))
          throw new Error(`앱 정적 의존성 누락: ${path}`);
    });
    await owner
      .getByRole("button", { name: "Script 다시 계산", exact: true })
      .click();
    await expect(output(owner)).toContainText("동료의 카드 3");
    await ac.setOffline(true);
    await owner.reload();
    await expect(output(owner)).toContainText("동료의 카드 3");
    await select(owner, "공유 Script");
    await owner
      .getByLabel("Script 문구", { exact: true })
      .fill("오프라인 생성");
    await expect(output(owner)).toContainText("오프라인 생성 3");
    await ac.setOffline(false);
    await saved(owner);
    await expect(output(member)).toContainText("오프라인 생성 3");
    await owner
      .getByRole("button", { name: "가져오기/내보내기", exact: true })
      .click();
    const transfer = owner.getByRole("region", { name: "가져오기와 내보내기" });
    await transfer.getByLabel("대상").selectOption("selected");
    await transfer.getByLabel("출력 형식").selectOption("html");
    const pending = owner.waitForEvent("download");
    await transfer
      .getByRole("button", { name: "파일 내보내기", exact: true })
      .click();
    const download = await pending,
      html = await readFile((await download.path())!, "utf8");
    expect(html).toContain("오프라인 생성 3");
    expect(html).not.toContain("function generate");
    await download.saveAs(artifactPath("script-static.html"));
    const standalone = await ac.newPage();
    await standalone.setContent(html);
    await expect(standalone.locator("main")).toContainText("오프라인 생성 3");
    await standalone.close();
    await transfer
      .getByRole("button", { name: "입출력 닫기", exact: true })
      .click();
    const beforeShape = output(owner).locator(".design-kind-shape").first();
    await expect(beforeShape).toBeVisible();
    const beforeConversion = await beforeShape.boundingBox();
    await owner
      .getByRole("button", { name: "일반 레이어로 변환", exact: true })
      .click();
    await saved(owner);
    await expect
      .poll(
        async () =>
          (await read()).find((o: { id: string }) => o.id === "generator").kind,
      )
      .toBe("frame");
    const converted = await read();
    expect(converted.length).toBe(5);
    const children = converted
      .filter((o: { parentId?: string }) => o.parentId === "generator")
      .sort((a: { x: number }, b: { x: number }) => a.x - b.x);
    expect(
      children.map(
        (o: { x: number; y: number; text: string; kind: string }) => ({
          x: o.x,
          y: o.y,
          text: o.text,
          kind: o.kind,
        }),
      ),
    ).toEqual(
      [0, 1, 2].map((i) => ({
        x: 100 + i * 130,
        y: 132,
        text: `오프라인 생성 ${i + 1}`,
        kind: "shape",
      })),
    );
    // Switching the memoized ObjectContent to its lazy DesignContent boundary
    // may retain hidden old Script DOM for one commit. Check new stored IDs,
    // not the old hidden .first() node before Suspense has finished.
    for (const page of [owner, member])
      for (const child of children) {
        await expect(
          page.locator(
            `[data-object-id="generator"] [data-design-node="${child.id}"]`,
          ),
        ).toBeVisible();
      }
    const afterConversion = await owner
      .locator(
        `[data-object-id="generator"] [data-design-node="${children[0].id}"]`,
      )
      .boundingBox();
    expect(Math.abs(beforeConversion!.x - afterConversion!.x)).toBeLessThan(1);
    expect(Math.abs(beforeConversion!.y - afterConversion!.y)).toBeLessThan(1);
    await writeFile(
      artifactPath("script-conversion-layout.json"),
      JSON.stringify(
        {
          children: children.map(
            (o: {
              id: string;
              parentId: string;
              x: number;
              y: number;
              text: string;
            }) => ({
              id: o.id,
              parentId: o.parentId,
              x: o.x,
              y: o.y,
              text: o.text,
            }),
          ),
          beforeConversion,
          afterConversion,
        },
        null,
        2,
      ),
    );
    await expect(member.locator('[data-object-id="generator"]')).toContainText(
      "오프라인 생성 3",
    );
    await owner.getByRole("button", { name: "실행 취소", exact: true }).click();
    await saved(owner);
    await expect
      .poll(
        async () =>
          (await read()).find((o: { id: string }) => o.id === "generator").kind,
      )
      .toBe("script");
    expect((await read()).length).toBe(2);
    await expect(output(member)).toContainText("오프라인 생성 3");
    // A peer can still edit the old generator offline while another user
    // converts it. Preserve that complete source/input copy on the peer device.
    await select(member, "공유 Script");
    const recovery = member.getByLabel("이 기기의 복구 사본", { exact: true });
    if (await recovery.count()) {
      await recovery.locator("summary").click();
      await recovery
        .getByRole("button", {
          name: "이 기기의 사본 기록 지우기",
          exact: true,
        })
        .click();
    }
    await bc.setOffline(true);
    await member
      .getByLabel("Script 문구", { exact: true })
      .fill("변환 중 오프라인 입력");
    await expect(output(member)).toContainText("변환 중 오프라인 입력 3");
    await owner
      .getByRole("button", { name: "일반 레이어로 변환", exact: true })
      .click();
    await saved(owner);
    await bc.setOffline(false);
    await saved(member);
    await expect(recovery).toBeVisible();
    await recovery.locator("summary").click();
    const recoveryDownload = member.waitForEvent("download");
    await recovery
      .getByRole("button", { name: "기기 사본 내보내기", exact: true })
      .click();
    const recoveryFile = await recoveryDownload,
      recoveryPath = artifactPath("script-conversion-recovery.wa.json");
    await recoveryFile.saveAs(recoveryPath);
    const recovered = JSON.parse(
      await readFile(recoveryPath, "utf8"),
    ).objects.find((object: { id: string }) => object.id === "generator");
    expect(recovered.kind).toBe("script");
    expect(recovered.data.script.values.label).toBe("변환 중 오프라인 입력");
    expect(recovered.text).toBe(DEFAULT_SCRIPT);
    await owner.getByRole("button", { name: "실행 취소", exact: true }).click();
    await saved(owner);
    await expect(output(owner)).toContainText("변환 중 오프라인 입력 3");
    await expect(output(member)).toContainText("변환 중 오프라인 입력 3");
    await owner.screenshot({ path: artifactPath("script-shared-result.png") });
    expect(errors).toEqual([]);
    expect(external).toEqual([]);
  } finally {
    await ac.close();
    await bc.close();
  }
});
