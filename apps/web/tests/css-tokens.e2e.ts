import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { artifactPath } from "./artifacts";
import type { CanvasObject } from "../src/document";

test("CSS 토큰 실제 가져오기·별칭·다중 테마·diff 부분 적용·동시 변경 보호·undo·export", async ({
  browser,
  request,
  baseURL,
}) => {
  const stamp = randomUUID(),
    register = async (name: string) => {
      const response = await request.post("/api/register", {
        data: {
          name,
          email: `tokens-${name}-${stamp}@example.test`,
          password: "token-test-password-123",
        },
      });
      expect(response.ok()).toBeTruthy();
      return response.json();
    };
  const a = await register("owner"),
    b = await register("member"),
    headers = { Authorization: `Bearer ${a.token}` };
  const { project } = await (
    await request.post("/api/projects", {
      headers,
      data: { title: "CSS 코드 연결" },
    })
  ).json();
  const { canvas } = await (
    await request.post(`/api/projects/${project.id}/canvases`, {
      headers,
      data: { title: "타입 토큰" },
    })
  ).json();
  await request.post(`/api/projects/${project.id}/members`, {
    headers,
    data: { email: b.user.email, role: "editor" },
  });
  const ac = await browser.newContext(),
    bc = await browser.newContext(),
    owner = await ac.newPage(),
    member = await bc.newPage();
  const errors: string[] = [],
    external: string[] = [];
  for (const page of [owner, member]) {
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => {
      if (r.url().includes("invalid.example")) external.push(r.url());
    });
  }
  const state = async () =>
    (
      await (
        await request.get(`/api/canvases/${canvas.id}`, { headers })
      ).json()
    ).objects as CanvasObject[];
  const send = async (token: string, operations: unknown[]) => {
    const r = await request.post(`/api/canvases/${canvas.id}/commands`, {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        protocolVersion: 1,
        schemaVersion: 1,
        idempotencyKey: randomUUID(),
        operations,
      },
    });
    expect(r.ok()).toBeTruthy();
  };
  const openPanel = async () => {
    await owner
      .getByRole("button", { name: "변수와 테마 관리", exact: true })
      .click();
    await owner.locator(".token-panel summary").click();
  };
  const diff = async (css: string) => {
    await owner.getByLabel("CSS custom properties", { exact: true }).fill(css);
    await owner
      .getByRole("button", { name: "토큰 diff 확인", exact: true })
      .click();
  };
  const apply = () =>
    owner
      .getByRole("button", { name: "선택한 토큰 적용", exact: true })
      .click();
  const css =
    '@import url("https://invalid.example/tokens.css");\n:root { --brand: #123456; --alias: var(--brand); --space: 16; --copy: "팀 문서"; --enabled: true; --raw: calc(1rem + 2px); }\n.dark { --brand: #abcdef; }\n[data-wa-theme-density="compact"] { --space: 8; }\n.button { --not-global: red; }';
  try {
    for (const [page, auth] of [
      [owner, a],
      [member, b],
    ] as const) {
      await page.addInitScript(
        (auth) =>
          localStorage.setItem("workanything.auth.v1", JSON.stringify(auth)),
        auth,
      );
      await page.goto(`${baseURL}/#canvas=${canvas.id}`);
      await expect(page.locator(".save-status")).toContainText("서버에 저장됨");
    }
    await openPanel();
    await diff(css);
    await expect(owner.locator(".token-panel")).toContainText(
      "@import는 실행하거나 다운로드하지 않습니다",
    );
    await expect(owner.locator(".token-panel")).toContainText(
      "선택자 .button는 변수·테마로 변환하지 않습니다",
    );
    await owner.getByLabel("--brand 적용", { exact: true }).uncheck();
    await apply();
    await expect(owner.locator(".token-panel [role=alert]")).toContainText(
      "별칭 대상도 함께 선택",
    );
    expect((await state()).filter((o) => o.kind === "variable")).toHaveLength(
      0,
    );
    await owner.getByLabel("--brand 적용", { exact: true }).check();
    await apply();
    await expect(owner.locator(".token-panel [role=status]")).toContainText(
      "6개 토큰 변경",
    );
    await expect
      .poll(
        async () => (await state()).filter((o) => o.kind === "variable").length,
      )
      .toBe(6);
    const variables = (await state()).filter((o) => o.kind === "variable"),
      find = (name: string) =>
        variables.find(
          (o) => (o.data.variable as { name: string }).name === name,
        )!;
    expect(find("space").data.variable).toMatchObject({
      type: "number",
      value: 16,
    });
    expect(find("copy").data.variable).toMatchObject({
      type: "string",
      value: "팀 문서",
    });
    expect(find("enabled").data.variable).toMatchObject({
      type: "boolean",
      value: true,
    });
    expect(find("alias").data.variable).toMatchObject({
      type: "color",
      value: { alias: find("brand").id },
    });
    await owner.getByRole("button", { name: "닫기", exact: true }).click();
    await send(a.token, [
      {
        type: "create",
        object: {
          id: "proof",
          kind: "frame",
          title: "토큰 렌더링",
          text: "",
          x: 100,
          y: 100,
          width: 260,
          height: 150,
          color: "#fff",
          data: { design: { bindings: { color: find("alias").id } } },
        },
      },
    ]);
    const rendered = member
      .locator('[data-object-id="proof"] .design-node')
      .first();
    await expect
      .poll(async () =>
        rendered.evaluate((node) => getComputedStyle(node).backgroundColor),
      )
      .toBe("rgb(18, 52, 86)");
    await openPanel();
    await owner
      .getByLabel("문서 테마 mode", { exact: true })
      .selectOption("dark");
    await expect
      .poll(async () =>
        rendered.evaluate((node) => getComputedStyle(node).backgroundColor),
      )
      .toBe("rgb(171, 205, 239)");
    await expect(
      owner.getByLabel("문서 테마 density", { exact: true }),
    ).toHaveValue("compact");
    await owner
      .getByLabel("문서 테마 mode", { exact: true })
      .selectOption("light");
    const downloaded = owner.waitForEvent("download");
    await owner
      .getByRole("button", { name: "CSS 토큰 내보내기", exact: true })
      .click();
    const download = await downloaded,
      output = artifactPath("tokens.css");
    await download.saveAs(output);
    const exported = await readFile(output, "utf8");
    expect(exported).toContain("--alias: var(--brand)");
    expect(exported).toContain('[data-wa-theme-mode="dark"]');
    expect(exported).toContain('[data-wa-theme-density="compact"]');
    // Native browser CSS evaluates exported aliases and theme selectors.
    const preview = await ac.newPage();
    await preview.setContent(
      `<style>${exported}</style><div id="css-proof" style="background:var(--alias);padding:calc(var(--space)*1px)">CSS export</div>`,
    );
    expect(
      await preview
        .locator("#css-proof")
        .evaluate((n) => getComputedStyle(n).backgroundColor),
    ).toBe("rgb(18, 52, 86)");
    await preview.evaluate(() => {
      document.documentElement.dataset.waThemeMode = "dark";
      document.documentElement.dataset.waThemeDensity = "compact";
    });
    expect(
      await preview
        .locator("#css-proof")
        .evaluate((n) => getComputedStyle(n).backgroundColor),
    ).toBe("rgb(171, 205, 239)");
    expect(
      await preview
        .locator("#css-proof")
        .evaluate((n) => getComputedStyle(n).padding),
    ).toBe("8px");
    await preview.close();
    await diff(exported);
    expect(await owner.locator(".token-preview input:enabled").count()).toBe(0);
    await diff(":root { --brand: #ff0000; --space: 24; }");
    await owner.getByLabel("--space 적용", { exact: true }).uncheck();
    await apply();
    await expect
      .poll(async () =>
        rendered.evaluate((n) => getComputedStyle(n).backgroundColor),
      )
      .toBe("rgb(255, 0, 0)");
    expect(
      (await state()).find((o) => o.id === find("space").id)?.data.variable,
    ).toMatchObject({ value: 16 });
    await send(b.token, [
      { type: "patch", id: "proof", changes: { title: "다른 참여자 제목" } },
    ]);
    await owner.getByRole("button", { name: "닫기", exact: true }).click();
    await owner.getByRole("button", { name: "실행 취소", exact: true }).click();
    await expect
      .poll(async () =>
        rendered.evaluate((n) => getComputedStyle(n).backgroundColor),
      )
      .toBe("rgb(18, 52, 86)");
    expect((await state()).find((o) => o.id === "proof")?.title).toBe(
      "다른 참여자 제목",
    );
    await openPanel();
    await diff(":root { --brand: #ff0000; }");
    const brand = (await state()).find((o) => o.id === find("brand").id)!;
    await send(b.token, [
      {
        type: "patch",
        id: brand.id,
        changes: {
          data: {
            ...brand.data,
            variable: { ...(brand.data.variable as object), value: "#00ff00" },
          },
        },
      },
    ]);
    await expect
      .poll(async () =>
        rendered.evaluate((n) => getComputedStyle(n).backgroundColor),
      )
      .toBe("rgb(0, 255, 0)");
    await apply();
    await expect(owner.locator(".token-panel [role=alert]")).toContainText(
      "미리보기 후 변경",
    );
    await diff(":root { --a: var(--b); --b: var(--a); }");
    await expect(owner.locator(".token-panel [role=alert]")).toContainText(
      "별칭 순환",
    );
    await diff(exported);
    await owner.locator(".token-panel").scrollIntoViewIfNeeded();
    await owner.screenshot({ path: artifactPath("css-token-diff.png") });
    await writeFile(artifactPath("css-token-input.css"), css, { flag: "wx" });
    const variableEntry = (name: string) =>
      owner.locator(".variable-entry").filter({
        has: owner
          .locator("summary strong")
          .filter({ hasText: new RegExp(`^${name}$`) }),
      });
    const brandEntry = variableEntry("brand");
    await brandEntry.locator(":scope > summary").click();
    await brandEntry
      .getByRole("button", { name: "변수 복제", exact: true })
      .click();
    await brandEntry
      .getByRole("button", { name: "변수 복제", exact: true })
      .click();
    await expect
      .poll(
        async () =>
          (await state()).filter(
            (o) =>
              o.kind === "variable" &&
              String((o.data.variable as { name: string }).name).startsWith(
                "brand 복사",
              ),
          ).length,
      )
      .toBe(2);
    const cloned = (await state()).find(
      (o) =>
        (o.data.variable as { name?: string } | undefined)?.name ===
        "brand 복사",
    )!;
    expect(cloned.id).not.toBe(brand.id);
    expect(cloned.data.variable).toEqual({
      ...((await state()).find((o) => o.id === brand.id)!.data
        .variable as object),
      name: "brand 복사",
    });
    const cloneEntry = variableEntry("brand 복사");
    await cloneEntry.locator(":scope > summary").click();
    await cloneEntry
      .getByLabel("변수 brand 복사 기본 값", { exact: true })
      .fill("#112233");
    await cloneEntry
      .getByLabel("변수 brand 복사 기본 값", { exact: true })
      .press("Tab");
    await expect
      .poll(
        async () =>
          (
            (await state()).find((o) => o.id === cloned.id)?.data.variable as {
              value: string;
            }
          )?.value,
      )
      .toBe("#112233");
    expect(
      (
        (await state()).find((o) => o.id === brand.id)?.data.variable as {
          value: string;
        }
      ).value,
    ).toBe("#00ff00");
    await owner.getByRole("button", { name: "닫기", exact: true }).click();
    await send(b.token, [
      { type: "patch", id: "proof", changes: { title: "복제 중 동료 수정" } },
    ]);
    await owner.getByRole("button", { name: "실행 취소", exact: true }).click();
    await expect
      .poll(
        async () =>
          (
            (await state()).find((o) => o.id === cloned.id)?.data.variable as {
              value: string;
            }
          )?.value,
      )
      .toBe("#00ff00");
    expect((await state()).find((o) => o.id === "proof")?.title).toBe(
      "복제 중 동료 수정",
    );
    await openPanel();
    const aliasEntry = variableEntry("alias");
    await aliasEntry.locator(":scope > summary").click();
    await aliasEntry
      .getByRole("button", { name: "변수 복제", exact: true })
      .click();
    await expect
      .poll(
        async () =>
          (
            (await state()).find(
              (o) =>
                (o.data.variable as { name?: string } | undefined)?.name ===
                "alias 복사",
            )?.data.variable as { value: unknown }
          )?.value,
      )
      .toEqual({ alias: brand.id });
    await variableEntry("brand 복사").scrollIntoViewIfNeeded();
    await owner.screenshot({ path: artifactPath("variable-duplicates.png") });
    await brandEntry.locator(":scope > summary").click();
    await brandEntry
      .getByLabel("변수 brand 이름", { exact: true })
      .fill("brand-renamed");
    await brandEntry
      .getByLabel("변수 brand 이름", { exact: true })
      .press("Tab");
    await expect
      .poll(
        async () =>
          (
            (await state()).find((o) => o.id === brand.id)?.data.variable as {
              name: string;
            }
          )?.name,
      )
      .toBe("brand-renamed");
    await expect(rendered).toHaveCSS("background-color", "rgb(0, 255, 0)");
    await owner.getByRole("button", { name: "닫기", exact: true }).click();
    await owner.getByRole("button", { name: "실행 취소", exact: true }).click();
    await expect
      .poll(async () => {
        const value = (await state()).find((o) => o.id === brand.id)!;
        return [value.title, (value.data.variable as { name: string }).name];
      })
      .toEqual(["brand", "brand"]);
    await owner.getByRole("button", { name: "다시 실행", exact: true }).click();
    await expect
      .poll(async () => {
        const value = (await state()).find((o) => o.id === brand.id)!;
        return [value.title, (value.data.variable as { name: string }).name];
      })
      .toEqual(["brand-renamed", "brand-renamed"]);
    await openPanel();
    const renamed = variableEntry("brand-renamed");
    await renamed.locator(":scope > summary").click();
    await renamed
      .getByRole("button", { name: "변수 삭제", exact: true })
      .click();
    await expect(member.locator('[data-object-id="proof"]')).toContainText(
      "없습니다",
    );
    await expect(rendered).toHaveCSS("background-color", "rgb(0, 0, 0)");
    await owner.getByRole("button", { name: "닫기", exact: true }).click();
    await owner.getByRole("button", { name: "실행 취소", exact: true }).click();
    await expect(rendered).toHaveCSS("background-color", "rgb(0, 255, 0)");
    expect((await state()).find((o) => o.id === brand.id)?.title).toBe(
      "brand-renamed",
    );
    expect(external).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await ac.close();
    await bc.close();
  }
});
