import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { artifactPath } from "./artifacts";
import type { CanvasObject } from "../src/document";

test("문서 간 라이브러리 고정·갱신 diff·연결과 독립 복사·권한 회수·누락 보존", async ({
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(90000);
  const stamp = randomUUID();
  const register = async (name: string) => {
    const r = await request.post("/api/register", {
      data: {
        name,
        email: `library-${name}-${stamp}@example.test`,
        password: "library-test-password-123",
      },
    });
    expect(r.ok()).toBeTruthy();
    return r.json();
  };
  const a = await register("consumer"),
    b = await register("publisher"),
    ha = { Authorization: `Bearer ${a.token}` },
    hb = { Authorization: `Bearer ${b.token}` };
  const project = async (headers: Record<string, string>, title: string) =>
    (
      await (
        await request.post("/api/projects", { headers, data: { title } })
      ).json()
    ).project;
  const sourceProject = await project(hb, "원본 디자인 시스템"),
    targetProject = await project(ha, "제품 문서");
  await request.post(`/api/projects/${sourceProject.id}/members`, {
    headers: hb,
    data: { email: a.user.email, role: "viewer" },
  });
  await request.post(`/api/projects/${targetProject.id}/members`, {
    headers: ha,
    data: { email: b.user.email, role: "editor" },
  });
  const createCanvas = async (
    headers: Record<string, string>,
    projectId: string,
    title: string,
  ) =>
    (
      await (
        await request.post(`/api/projects/${projectId}/canvases`, {
          headers,
          data: { title },
        })
      ).json()
    ).canvas;
  const source = await createCanvas(hb, sourceProject.id, "팀 컴포넌트"),
    target = await createCanvas(ha, targetProject.id, "소비 문서");
  const command = async (token: string, id: string, operations: unknown[]) => {
    const r = await request.post(`/api/canvases/${id}/commands`, {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        protocolVersion: 1,
        schemaVersion: 1,
        idempotencyKey: randomUUID(),
        operations,
      },
    });
    expect(r.ok(), await r.text()).toBeTruthy();
  };
  const base = (
    id: string,
    kind: string,
    title: string,
    data: Record<string, unknown> = {},
    parentId?: string,
  ) => ({
    id,
    kind,
    title,
    text: "",
    x: 0,
    y: 0,
    width: 260,
    height: 120,
    z: 0,
    color: "#ffffff",
    data,
    contentVersion: 1,
    ...(parentId ? { parentId } : {}),
  });
  const defs = [
    base("brand", "variable", "brand", {
      variable: { name: "brand", type: "color", value: "#123456" },
    }),
    base("button", "component", "Button", {
      component: {},
      design: { bindings: { color: "brand" } },
    }),
    {
      ...base(
        "label",
        "text",
        "Label",
        { design: { typography: { size: 18 } } },
        "button",
      ),
      text: "라이브러리 버튼",
      x: 16,
      y: 24,
      width: 200,
      height: 40,
    },
    base("card", "component", "Card", {
      component: {},
      design: { radius: 12 },
    }),
    {
      ...base(
        "nested",
        "instance",
        "Nested button",
        { instance: { sourceId: "button" } },
        "card",
      ),
      x: 20,
      y: 20,
      width: 220,
      height: 70,
    },
  ];
  await command(
    b.token,
    source.id,
    defs.map((object) => ({ type: "create", object })),
  );
  const ac = await browser.newContext(),
    bc = await browser.newContext(),
    owner = await ac.newPage(),
    member = await bc.newPage(),
    failures: string[] = [];
  const state = async () =>
    (
      await (
        await request.get(`/api/canvases/${target.id}`, { headers: ha })
      ).json()
    ).objects as CanvasObject[];
  const openPanel = async () =>
    owner
      .getByRole("button", { name: "변수와 테마 관리", exact: true })
      .click();
  const panel = owner.locator(".library-panel");
  owner.setDefaultTimeout(15000);
  member.setDefaultTimeout(15000);
  const fontPath =
      "reference/desigma/crates/desigma-fonts/assets/inter/Inter[opsz,wght].ttf",
    hasFont = existsSync(fontPath);
  try {
    const png = Buffer.from(
      await owner.evaluate(() => {
        const c = document.createElement("canvas");
        c.width = c.height = 2;
        const ctx = c.getContext("2d")!;
        ctx.fillStyle = "#ff9900";
        ctx.fillRect(0, 0, 2, 2);
        return c.toDataURL().split(",")[1];
      }),
      "base64",
    );
    const uploaded = await (
      await request.post(`/api/projects/${sourceProject.id}/assets`, {
        headers: hb,
        multipart: {
          file: {
            name: "library-source.png",
            mimeType: "image/png",
            buffer: png,
          },
        },
      })
    ).json();
    const sourceAsset = uploaded.asset.url;
    if (hasFont) {
      const license = await readFile(
        "reference/desigma/crates/desigma-fonts/assets/inter/OFL.txt",
        "utf8",
      );
      expect(license).toContain("SIL OPEN FONT LICENSE Version 1.1");
      const uploadedFont = await (
        await request.post(`/api/projects/${sourceProject.id}/assets`, {
          headers: hb,
          multipart: {
            file: {
              name: "Inter.ttf",
              mimeType: "font/ttf",
              buffer: await readFile(fontPath),
            },
          },
        })
      ).json();
      await command(b.token, source.id, [
        {
          type: "create",
          object: base("font", "font", "Library Inter", {
            font: {
              family: "LibraryInter",
              url: uploadedFont.asset.url,
              license,
            },
          }),
        },
        {
          type: "create",
          object: base("font-name", "variable", "font family", {
            variable: {
              name: "font family",
              type: "string",
              value: "LibraryInter",
            },
          }),
        },
        {
          type: "patch",
          id: "label",
          changes: {
            data: {
              design: {
                typography: { size: 18 },
                bindings: { "design.typography.family": "font-name" },
              },
            },
          },
        },
      ]);
    }
    await command(b.token, source.id, [
      {
        type: "create",
        object: {
          ...base(
            "image",
            "image",
            "Library image",
            { url: sourceAsset },
            "button",
          ),
          x: 220,
          y: 10,
          width: 20,
          height: 20,
        },
      },
    ]);
    for (const [page, auth] of [
      [owner, a],
      [member, b],
    ] as const) {
      page.on("pageerror", (e) => failures.push(e.message));
      await page.addInitScript(
        (auth) =>
          localStorage.setItem("workanything.auth.v1", JSON.stringify(auth)),
        auth,
      );
      await page.goto(`${baseURL}/#canvas=${target.id}`);
      await expect(page.locator(".save-status")).toContainText("서버에 저장됨");
    }
    await openPanel();
    await panel.getByText("라이브러리 가져오기", { exact: true }).click();
    await panel
      .getByRole("button", { name: "접근 가능한 프로젝트 조회", exact: true })
      .click();
    await owner
      .getByLabel("라이브러리 원본 프로젝트", { exact: true })
      .selectOption(sourceProject.id);
    await owner
      .getByLabel("라이브러리 원본 캔버스", { exact: true })
      .selectOption(source.id);
    await panel
      .getByRole("button", { name: "라이브러리 문서 읽기", exact: true })
      .click();
    await owner.getByLabel("라이브러리 이름", { exact: true }).fill("team");
    await panel
      .getByRole("button", { name: "라이브러리 diff 확인", exact: true })
      .click();
    await expect(panel.locator(".library-preview")).toContainText(
      "추가 · team / Card",
    );
    await panel
      .getByRole("button", { name: "확인한 라이브러리 적용", exact: true })
      .click();
    await expect(panel.locator(".library-installed")).toContainText("team");
    expect((await state()).filter((o) => o.data.libraryMember)).toHaveLength(
      6 + (hasFont ? 2 : 0),
    );
    await expect(member.locator(".canvas-object")).toHaveCount(0);
    await panel
      .getByRole("button", { name: "team / Button 연결 인스턴스", exact: true })
      .click();
    await panel
      .getByRole("button", { name: "team / Button 독립 복사", exact: true })
      .click();
    await expect(member.locator(".object-instance")).toHaveCount(1);
    await expect(member.locator(".object-frame")).toHaveCount(1);
    if (hasFont) {
      await expect
        .poll(() =>
          member.evaluate(() =>
            Array.from(document.fonts).some(
              (face) =>
                face.family === "team/LibraryInter" && face.status === "loaded",
            ),
          ),
        )
        .toBe(true);
      await expect(
        member.locator(".object-instance .design-text").first(),
      ).toHaveCSS("font-family", '"team/LibraryInter"');
    }
    await writeFile(
      artifactPath("library-font-verification.json"),
      JSON.stringify(
        {
          executed: hasFont,
          source: fontPath,
          license: "SIL OFL 1.1",
          scope:
            "Actual bundled font upload/copy, font-name variable resolution and FontFace loaded status; missing checkout is not a font pass.",
        },
        null,
        2,
      ),
      { flag: "wx" },
    );
    await expect
      .poll(async () =>
        member
          .locator(".object-instance img")
          .evaluate((image: HTMLImageElement) => image.naturalWidth),
      )
      .toBe(2);
    const copiedAsset = String(
      (await state()).find((o) => o.kind === "image" && o.data.libraryMember)!
        .data.url,
    );
    expect(copiedAsset).not.toBe(sourceAsset);
    expect(
      await (await request.get(copiedAsset, { headers: ha })).body(),
    ).toEqual(png);
    const linked = member.locator(".object-instance .design-node").first(),
      copy = member.locator(".object-frame .design-node").first();
    const color = async (locator: typeof linked) =>
      locator.evaluate((n) => getComputedStyle(n).backgroundColor);
    await expect.poll(() => color(linked)).toBe("rgb(18, 52, 86)");
    await expect.poll(() => color(copy)).toBe("rgb(18, 52, 86)");
    const own = (await state()).find(
      (o) => o.kind === "instance" && !o.data.libraryMember,
    )!;
    await command(a.token, target.id, [
      {
        type: "patch",
        id: own.id,
        changes: {
          data: {
            ...own.data,
            instance: {
              ...(own.data.instance as object),
              overrideFields: { "label|text": "내 인스턴스 문구" },
            },
          },
        },
      },
    ]);
    // Consumer overrides use remapped source paths, so set the exact local child ID.
    const record = (await state()).find((o) => o.kind === "library")!.data
      .library as { mapping: Record<string, string> };
    await command(a.token, target.id, [
      {
        type: "patch",
        id: own.id,
        changes: {
          data: {
            instance: {
              ...(own.data.instance as object),
              overrideFields: {
                [`${record.mapping.label}|text`]: "내 인스턴스 문구",
              },
            },
          },
        },
      },
    ]);
    await expect(member.locator(".object-instance")).toContainText(
      "내 인스턴스 문구",
    );
    await command(b.token, source.id, [
      {
        type: "patch",
        id: "brand",
        changes: {
          data: {
            variable: { name: "brand", type: "color", value: "#cc3300" },
          },
        },
      },
    ]);
    await expect.poll(() => color(linked)).toBe("rgb(18, 52, 86)");
    await panel
      .getByRole("button", { name: "원본 갱신 확인", exact: true })
      .click();
    await expect(panel.locator(".library-preview")).toContainText(
      "변경 · brand",
    );
    await panel
      .getByRole("button", { name: "확인한 라이브러리 적용", exact: true })
      .click();
    await expect.poll(() => color(linked)).toBe("rgb(204, 51, 0)");
    await expect.poll(() => color(copy)).toBe("rgb(18, 52, 86)");
    await expect(member.locator(".object-instance")).toContainText(
      "내 인스턴스 문구",
    );
    await panel
      .getByRole("button", { name: "team / Card 연결 인스턴스", exact: true })
      .click();
    await expect(member.locator(".object-instance")).toHaveCount(2);
    const instances = (await state()).filter(
        (o) => o.kind === "instance" && !o.data.libraryMember,
      ),
      card = instances.find(
        (o) =>
          (o.data.instance as { sourceId: string }).sourceId ===
          record.mapping.card,
      )!;
    await expect(member.locator(`[data-object-id="${card.id}"]`)).toContainText(
      "라이브러리 버튼",
    );
    await command(b.token, source.id, [{ type: "delete", id: "card" }]);
    await panel
      .getByRole("button", { name: "원본 갱신 확인", exact: true })
      .click();
    await expect(panel.locator(".library-preview")).toContainText(
      "누락 · team / Card",
    );
    await panel
      .getByRole("button", { name: "확인한 라이브러리 적용", exact: true })
      .click();
    await expect(panel.locator(".library-installed")).toContainText(
      "누락 정의 2개",
    );
    await expect(member.locator(`[data-object-id="${card.id}"]`)).toContainText(
      "라이브러리 버튼",
    );
    await request.post(`/api/projects/${sourceProject.id}/members`, {
      headers: hb,
      data: { email: a.user.email, role: "none" },
    });
    await panel
      .getByRole("button", { name: "원본 갱신 확인", exact: true })
      .click();
    await expect(panel.getByRole("alert")).toBeVisible();
    await expect.poll(() => color(linked)).toBe("rgb(204, 51, 0)");
    expect((await request.get(sourceAsset, { headers: ha })).status()).toBe(
      403,
    );
    expect((await request.get(copiedAsset, { headers: ha })).ok()).toBeTruthy();
    await panel.scrollIntoViewIfNeeded();
    await owner.screenshot({
      path: artifactPath("libraries-pinned-and-revoked.png"),
    });
    expect(failures).toEqual([]);
    await owner.getByRole("button", { name: "닫기", exact: true }).click();
    await owner
      .getByRole("button", { name: "가져오기/내보내기", exact: true })
      .click();
    const transfer = owner.getByRole("region", { name: "가져오기와 내보내기" });
    await transfer
      .getByRole("button", { name: "내보내기", exact: true })
      .click();
    await transfer.getByLabel("출력 형식").selectOption("bundle");
    const download = owner.waitForEvent("download");
    await transfer
      .getByRole("button", { name: "파일 내보내기", exact: true })
      .click();
    const bundle = await readFile((await (await download).path())!);
    const restored = await createCanvas(ha, targetProject.id, "휴대 사본");
    await owner.goto(`${baseURL}/#canvas=${restored.id}`);
    await owner.reload();
    await expect(owner.locator(".save-status")).toContainText("서버에 저장됨");
    await owner
      .getByRole("button", { name: "가져오기/내보내기", exact: true })
      .click();
    await transfer
      .getByRole("button", { name: "가져오기", exact: true })
      .click();
    await transfer.getByLabel("문서·이미지·HTML·SVG·Figma JSON").setInputFiles({
      name: "library.wa.zip",
      mimeType: "application/zip",
      buffer: bundle,
    });
    await transfer
      .getByRole("button", { name: "파일 분석", exact: true })
      .click();
    await transfer
      .getByRole("button", { name: "캔버스에 추가", exact: true })
      .click();
    await transfer
      .getByRole("button", { name: "입출력 닫기", exact: true })
      .click();
    await expect(owner.locator(".object-instance")).toHaveCount(2);
    await expect
      .poll(async () =>
        owner
          .locator(".object-instance img")
          .first()
          .evaluate((image: HTMLImageElement) => image.naturalWidth),
      )
      .toBe(2);
    await request.post(`/api/projects/${sourceProject.id}/members`, {
      headers: hb,
      data: { email: a.user.email, role: "viewer" },
    });
    await openPanel();
    await panel
      .getByRole("button", { name: "원본 갱신 확인", exact: true })
      .click();
    await expect(panel.locator(".library-preview")).toContainText(
      "정의 변경이 없습니다",
    );
    await expect(panel.locator(".library-preview")).not.toContainText(
      "로컬 수정 있음",
    );
    await owner.screenshot({
      path: artifactPath("libraries-portable-reconnected.png"),
    });
    await panel
      .getByRole("button", { name: "미리보기 닫기", exact: true })
      .click();
    const moved = await createCanvas(
      hb,
      sourceProject.id,
      "이동한 디자인 시스템",
    );
    const original = (
      await (
        await request.get(`/api/canvases/${source.id}`, { headers: hb })
      ).json()
    ).objects as CanvasObject[];
    const movedObjects = [
      ...original,
      defs.find((object) => object.id === "card")!,
    ];
    const movedBrand = movedObjects.find((object) => object.id === "brand")!;
    movedBrand.data.variable = {
      name: "brand",
      type: "color",
      value: "#22bbaa",
    };
    await command(
      b.token,
      moved.id,
      movedObjects.map((object) => ({ type: "create", object })),
    );
    await panel
      .getByRole("button", { name: "원본 다시 연결", exact: true })
      .click();
    await panel
      .getByRole("button", { name: "접근 가능한 프로젝트 조회", exact: true })
      .click();
    await owner
      .getByLabel("라이브러리 원본 프로젝트", { exact: true })
      .selectOption(sourceProject.id);
    await owner
      .getByLabel("라이브러리 원본 캔버스", { exact: true })
      .selectOption(moved.id);
    await panel
      .getByRole("button", { name: "라이브러리 문서 읽기", exact: true })
      .click();
    await panel
      .getByRole("button", { name: "라이브러리 diff 확인", exact: true })
      .click();
    await panel
      .getByRole("button", { name: "확인한 라이브러리 적용", exact: true })
      .click();
    await expect(panel.locator(".library-installed")).toContainText(
      "이동한 디자인 시스템",
    );
    await expect(panel.locator(".library-installed")).toContainText(
      "누락 정의 0개",
    );
    const readRestored = async () =>
      (
        await (
          await request.get(`/api/canvases/${restored.id}`, { headers: ha })
        ).json()
      ).objects as CanvasObject[];
    const restoredRecord = (await readRestored()).find(
      (o) => o.kind === "library",
    )!.data.library as {
      mapping: Record<string, string>;
      source: { canvasId: string };
    };
    expect(restoredRecord.source.canvasId).toBe(moved.id);
    // Detect local definition changes and require an explicit overwrite choice.
    await command(b.token, restored.id, [
      {
        type: "patch",
        id: restoredRecord.mapping.button,
        changes: { width: 321 },
      },
    ]);
    await expect
      .poll(
        async () =>
          (await readRestored()).find(
            (o) => o.id === restoredRecord.mapping.button,
          )?.width,
      )
      .toBe(321);
    await panel
      .getByRole("button", { name: "원본 갱신 확인", exact: true })
      .click();
    await expect(panel.locator(".library-preview")).toContainText(
      "로컬 수정 있음",
    );
    await expect(
      panel.getByRole("button", {
        name: "확인한 라이브러리 적용",
        exact: true,
      }),
    ).toBeDisabled();
    await panel
      .getByLabel("현재 문서에서 수정한 정의를 위 버전으로 덮어쓰기", {
        exact: true,
      })
      .check();
    await panel
      .getByRole("button", { name: "확인한 라이브러리 적용", exact: true })
      .click();
    await expect
      .poll(
        async () =>
          (await readRestored()).find(
            (o) => o.id === restoredRecord.mapping.button,
          )?.width,
      )
      .toBe(260);
    // A duplicate namespace and missing source dependency never create a second library.
    await panel.getByText("라이브러리 가져오기", { exact: true }).click();
    await panel
      .getByLabel("UI 라이브러리 파일", { exact: true })
      .setInputFiles({
        name: "duplicate.wa-library.json",
        mimeType: "application/json",
        buffer: Buffer.from(
          JSON.stringify({
            format: "workanything.library.v1",
            title: "team",
            revision: "fixture",
            objects: defs,
          }),
        ),
      });
    await panel
      .getByRole("button", { name: "라이브러리 diff 확인", exact: true })
      .click();
    await expect(panel.getByRole("alert")).toContainText(
      "같은 라이브러리 이름",
    );
    await panel
      .getByLabel("UI 라이브러리 파일", { exact: true })
      .setInputFiles({
        name: "missing.wa-library.json",
        mimeType: "application/json",
        buffer: Buffer.from(
          JSON.stringify({
            format: "workanything.library.v1",
            title: "missing",
            revision: "fixture",
            objects: defs.filter((o) => o.id !== "brand"),
          }),
        ),
      });
    await expect(panel.getByRole("alert")).toContainText(
      "문서 의존성을 찾지 못했습니다",
    );
    expect(
      (await readRestored()).filter((o) => o.kind === "library"),
    ).toHaveLength(1);
    await panel.getByRole("button", { name: "연결 해제", exact: true }).click();
    await panel
      .getByRole("button", { name: "정의 보존 후 연결 해제", exact: true })
      .click();
    await expect(panel.locator(".library-installed")).toHaveCount(0);
    expect(
      (await readRestored()).filter((o) => o.kind === "component").length,
    ).toBeGreaterThan(0);
    await expect(owner.locator(".object-instance")).toHaveCount(2);
    if (hasFont)
      await expect(
        owner.locator(".object-instance .design-text").first(),
      ).toHaveCSS("font-family", '"team/LibraryInter"');
    expect(failures).toEqual([]);
  } finally {
    await ac.close();
    await bc.close();
  }
});

test("기본 shadcn 고정 소스·MIT package를 외부 요청 없이 설치하고 테마를 렌더한다", async ({
  page,
  request,
  baseURL,
}) => {
  const auth = await (
    await request.post("/api/register", {
      data: {
        name: "패키지 검증",
        email: `package-${randomUUID()}@example.test`,
        password: "library-test-password-123",
      },
    })
  ).json();
  const headers = { Authorization: `Bearer ${auth.token}` };
  const { project } = await (
    await request.post("/api/projects", {
      headers,
      data: { title: "고정 라이브러리" },
    })
  ).json();
  const { canvas } = await (
    await request.post(`/api/projects/${project.id}/canvases`, {
      headers,
      data: { title: "shadcn" },
    })
  ).json();
  const requests: string[] = [];
  page.on("request", (r) => {
    if (/^https?:/.test(r.url()) && !r.url().startsWith(baseURL!))
      requests.push(r.url());
  });
  await page.addInitScript(
    (auth) =>
      localStorage.setItem("workanything.auth.v1", JSON.stringify(auth)),
    auth,
  );
  await page.goto(`/#canvas=${canvas.id}`);
  await expect(page.locator(".save-status")).toContainText("서버에 저장됨");
  await page
    .getByRole("button", { name: "변수와 테마 관리", exact: true })
    .click();
  const panel = page.locator(".library-panel");
  await panel
    .getByRole("button", { name: "기본 라이브러리 보기", exact: true })
    .click();
  await expect(panel.locator(".library-catalog-entry")).toHaveCount(4);
  await expect(panel).toContainText("원본 확인 대기");
  await panel
    .getByRole("button", { name: "shadcn/ui 설치 diff", exact: true })
    .click();
  await expect(panel.locator(".library-preview")).toContainText(
    "Button / default",
  );
  await panel
    .getByRole("button", { name: "확인한 라이브러리 적용", exact: true })
    .click();
  await expect(panel.locator(".library-installed")).toContainText("MIT");
  await expect(panel.locator(".library-installed")).toContainText(
    "ba1503c64472",
  );
  await panel
    .getByRole("button", {
      name: "shadcn-ui / Button / default 연결 인스턴스",
      exact: true,
    })
    .click();
  await page.getByRole("button", { name: "닫기", exact: true }).click();
  const button = page.locator(".object-instance .design-node").first();
  await expect(button).toHaveCSS("height", "36px");
  await expect(button).toContainText("Button");
  const light = await button.evaluate(
    (n) => getComputedStyle(n).backgroundColor,
  );
  expect(light).toBe("oklch(0 0 0)");
  await page
    .getByRole("button", { name: "변수와 테마 관리", exact: true })
    .click();
  await page.getByLabel("문서 테마 mode", { exact: true }).selectOption("dark");
  await page.getByRole("button", { name: "닫기", exact: true }).click();
  await expect
    .poll(() => button.evaluate((n) => getComputedStyle(n).backgroundColor))
    .toBe("oklch(0.922 0 0)");
  const document = await (
    await request.get(`/api/canvases/${canvas.id}`, { headers })
  ).json();
  const library = document.objects.find(
    (o: CanvasObject) => o.kind === "library",
  ).data.library;
  expect(library.source.provenance.notice).toContain(
    "Copyright (c) 2023 shadcn",
  );
  expect(Object.keys(library.source.provenance.sourceFiles)).toHaveLength(6);
  expect(requests).toEqual([]);
  await page.screenshot({ path: artifactPath("library-shadcn-dark.png") });
});
