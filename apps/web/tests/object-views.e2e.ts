import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { randomUUID, createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { artifactPath } from "./artifacts";

const execute = promisify(execFile),
  password = "Object-reference-fixture-2026!";
type Auth = {
  token: string;
  user: { id: string; email: string; name: string };
};
async function fixture(request: APIRequestContext) {
  const stamp = randomUUID();
  const register = async (name: string): Promise<Auth> =>
    (
      await request.post("/api/register", {
        data: { name, email: `${name}-${stamp}@objects.test`, password },
      })
    ).json();
  const alice = await register("image-owner"),
    bob = await register("image-peer"),
    headers = { Authorization: `Bearer ${alice.token}` };
  const { project } = await (
    await request.post("/api/projects", {
      headers,
      data: { title: "Image and code references" },
    })
  ).json();
  const { canvas } = await (
    await request.post(`/api/projects/${project.id}/canvases`, {
      headers,
      data: { title: "Original coordinates" },
    })
  ).json();
  await request.post(`/api/projects/${project.id}/members`, {
    headers,
    data: { email: bob.user.email, role: "editor" },
  });
  return { alice, bob, headers, project, canvas };
}
async function open(page: Page, base: string, canvas: string, auth: Auth) {
  await page.goto(`${base}/#canvas=${canvas}`);
  await page.evaluate(
    (auth) =>
      localStorage.setItem("workanything.auth.v1", JSON.stringify(auth)),
    auth,
  );
  await page.reload();
  await expect(page.locator(".save-status")).toContainText("서버에 저장됨");
}
const object = (
  id: string,
  kind: string,
  data: Record<string, unknown> = {},
  text = "",
) => ({
  id,
  kind,
  title: id,
  x: 30,
  y: 40,
  width: 260,
  height: 300,
  z: 1,
  color: kind === "image" ? "transparent" : "#fff",
  text,
  contentVersion: 1,
  data,
});
const command = (operations: unknown[]) => ({
  protocolVersion: 1,
  schemaVersion: 1,
  idempotencyKey: randomUUID(),
  operations,
});
async function select(page: Page, title: string) {
  await page
    .getByRole("listbox", { name: "캔버스 오브젝트", exact: true })
    .getByRole("option", { name: title, exact: true })
    .click();
}
async function pixel(page: Page, bytes: Buffer, x: number, y: number) {
  return page.evaluate(
    async ({ encoded, x, y }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${encoded}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(image, 0, 0);
      return [
        ...ctx.getImageData(
          Math.floor(canvas.width * x),
          Math.floor(canvas.height * y),
          1,
          1,
        ).data,
      ];
    },
    { encoded: bytes.toString("base64"), x, y },
  );
}

test("실제 두 사용자 이미지crop·픽셀·원본좌표의견·확대·개인undo·HTML", async ({
  page,
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(120000);
  const f = await fixture(request),
    context = await browser.newContext({
      viewport: { width: 1520, height: 1100 },
    }),
    peer = await context.newPage();
  const read = async () =>
    (
      await request.get(`/api/canvases/${f.canvas.id}`, { headers: f.headers })
    ).json();
  try {
    await page.goto(baseURL!);
    const png = Buffer.from(
      await page.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = 400;
        canvas.height = 200;
        const ctx = canvas.getContext("2d")!;
        for (const [x, y, color] of [
          [0, 0, "rgb(220,20,30)"],
          [200, 0, "rgb(0,180,0)"],
          [0, 100, "rgb(0,40,220)"],
          [200, 100, "rgb(245,210,0)"],
        ] as const) {
          ctx.fillStyle = color;
          ctx.fillRect(x, y, 200, 100);
        }
        return canvas.toDataURL("image/png").split(",")[1];
      }),
      "base64",
    );
    const uploaded = await request.post(
      `/api/projects/${f.project.id}/assets`,
      {
        headers: f.headers,
        multipart: {
          file: {
            name: "quadrant-original.png",
            mimeType: "image/png",
            buffer: png,
          },
        },
      },
    );
    expect(uploaded.ok()).toBe(true);
    const { asset } = await uploaded.json();
    const image = object("coordinate-image", "image", { url: asset.url });
    await request.post(`/api/canvases/${f.canvas.id}/commands`, {
      headers: f.headers,
      data: command([{ type: "create", object: image }]),
    });
    await open(page, baseURL!, f.canvas.id, f.alice);
    await open(peer, baseURL!, f.canvas.id, f.bob);
    await select(page, image.title);
    const panel = page.getByRole("region", {
      name: "이미지 crop와 좌표 의견",
      exact: true,
    });
    await expect(
      panel.getByRole("button", { name: "검토한 crop 적용", exact: true }),
    ).toBeEnabled();
    await panel.getByLabel("Crop 왼쪽", { exact: true }).fill("50");
    await panel.getByLabel("Crop 너비", { exact: true }).fill("50");
    await panel
      .getByRole("button", { name: "검토한 crop 적용", exact: true })
      .click();
    const view = peer.locator(`[data-object-id="${image.id}"] .object-body`);
    await expect(view.locator("svg[role=img]")).toHaveAttribute(
      "viewBox",
      "200 0 200 200",
    );
    let shot = await view.screenshot();
    expect(await pixel(peer, shot, 0.5, 0.25)).toEqual([0, 180, 0, 255]);
    expect(await pixel(peer, shot, 0.5, 0.75)).toEqual([245, 210, 0, 255]);
    await request.post(`/api/canvases/${f.canvas.id}/commands`, {
      headers: { Authorization: `Bearer ${f.bob.token}` },
      data: command([
        {
          type: "patch",
          id: image.id,
          changes: { title: "Peer preserved title" },
        },
      ]),
    });
    await expect(
      page.getByRole("option", { name: "Peer preserved title", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "실행 취소", exact: true }).click();
    await expect(view.locator("svg[role=img]")).toHaveCount(0);
    expect(
      (await read()).objects.find((o: { id: string }) => o.id === image.id)
        .title,
    ).toBe("Peer preserved title");
    await page.getByRole("button", { name: "다시 실행", exact: true }).click();
    await expect(view.locator("svg[role=img]")).toHaveAttribute(
      "viewBox",
      "200 0 200 200",
    );
    await panel
      .getByRole("button", { name: "이미지에서 의견 위치 선택", exact: true })
      .click();
    const viewport = page.locator(
        `[data-object-id="${image.id}"] .image-viewport`,
      ),
      bounds = await viewport.boundingBox();
    await viewport.click({
      position: { x: bounds!.width / 2, y: bounds!.height / 2 },
    });
    await panel
      .getByLabel("좌표 의견 내용", { exact: true })
      .fill("원본 우측 중앙 확인");
    await panel
      .getByRole("button", {
        name: "선택한 원본 좌표에 의견 남기기",
        exact: true,
      })
      .click();
    let stored = (await read()).objects.find(
      (o: { id: string }) => o.id === image.id,
    );
    const comment = Object.values(stored.data.review.comments)[0] as {
      anchor: {
        kind: string;
        x: number;
        y: number;
        sourceRef: string;
        sourceWidth: number;
        sourceHeight: number;
      };
    };
    expect(comment.anchor.kind).toBe("image-point");
    expect(comment.anchor.x).toBeCloseTo(0.75, 2);
    expect(comment.anchor.y).toBeCloseTo(0.5, 2);
    expect(comment.anchor.sourceRef).toBe(asset.url);
    expect(comment.anchor.sourceWidth).toBe(400);
    expect(comment.anchor.sourceHeight).toBe(200);
    await expect(view.locator(".image-point-marker")).toHaveCount(1);
    await request.post(`/api/canvases/${f.canvas.id}/commands`, {
      headers: { Authorization: `Bearer ${f.bob.token}` },
      data: command([
        { type: "patch", id: image.id, changes: { width: 390, height: 450 } },
      ]),
    });
    await expect(view.locator(".image-point-marker")).toHaveAttribute(
      "cx",
      String(comment.anchor.x * 400),
    );
    await page
      .locator(".data-comments")
      .getByRole("button", { name: /^원본 좌표/ })
      .click();
    const dialog = page.getByRole("dialog", {
      name: "이미지 원본 확대",
      exact: true,
    });
    await expect(dialog).toBeVisible();
    await dialog
      .getByLabel("이미지 확대 배율", { exact: true })
      .selectOption("2");
    await expect
      .poll(() =>
        dialog
          .locator(".image-zoom-scroll")
          .evaluate((node) => node.scrollWidth / node.clientWidth),
      )
      .toBeGreaterThan(1.8);
    await page.screenshot({
      path: artifactPath("image-original-coordinate-zoom.png"),
    });
    await dialog.getByRole("button", { name: "닫기", exact: true }).click();
    const downloaded = await request.get(asset.url, { headers: f.headers });
    expect(
      createHash("sha256")
        .update(await downloaded.body())
        .digest("hex"),
    ).toBe(createHash("sha256").update(png).digest("hex"));
    const before = (await read()).revision;
    const invalid = await request.post(
      `/api/canvases/${f.canvas.id}/commands`,
      {
        headers: f.headers,
        data: command([
          {
            type: "patch",
            id: image.id,
            changes: {
              data: {
                ...stored.data,
                imageView: {
                  ...stored.data.imageView,
                  crop: { x: 0.8, y: 0, width: 0.5, height: 1 },
                },
              },
            },
          },
        ]),
      },
    );
    expect(invalid.status()).toBe(400);
    expect((await read()).revision).toBe(before);
    await page
      .getByRole("button", { name: "가져오기/내보내기", exact: true })
      .click();
    const transfer = page.getByRole("region", {
      name: "가져오기와 내보내기",
      exact: true,
    });
    await transfer
      .getByLabel("출력 형식", { exact: true })
      .selectOption("html");
    await transfer.getByLabel("대상", { exact: true }).selectOption("all");
    const pending = page.waitForEvent("download");
    await transfer
      .getByRole("button", { name: "파일 내보내기", exact: true })
      .click();
    const html = await readFile((await (await pending).path())!, "utf8");
    expect(html).toContain("200 0 200 200");
    const standalone = await context.newPage();
    await standalone.setContent(html);
    await standalone
      .locator(`[aria-label="Peer preserved title"] svg image`)
      .waitFor();
    const exported = await standalone
      .getByRole("img", { name: "Peer preserved title", exact: true })
      .screenshot();
    expect(await pixel(standalone, exported, 0.5, 0.25)).toEqual([
      0, 180, 0, 255,
    ]);
    expect(await pixel(standalone, exported, 0.5, 0.75)).toEqual([
      245, 210, 0, 255,
    ]);
    await standalone.close();
    await transfer
      .getByRole("button", { name: "입출력 닫기", exact: true })
      .click();
    await page.screenshot({ path: artifactPath("image-crop-owner.png") });
    await peer.screenshot({ path: artifactPath("image-crop-peer.png") });
    await writeFile(
      artifactPath("image-coordinate-summary.json"),
      JSON.stringify(
        {
          originalSha256: createHash("sha256").update(png).digest("hex"),
          crop: stored.data.imageView,
          anchor: comment.anchor,
          actualPeerAndStandalonePixels: true,
          undoPreservesOtherTitle: true,
          sourceUnchanged: true,
          invalidCropRejected: true,
        },
        null,
        2,
      ),
    );
  } finally {
    await context.close();
  }
});

test("코드 언어·저장소/상대파일/행 UI와 실제CLI·동시본문·거부·재열기", async ({
  page,
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(120000);
  const f = await fixture(request),
    context = await browser.newContext(),
    peer = await context.newPage(),
    root = await mkdtemp(join(tmpdir(), "wa-code-reference-"));
  const id = "source-code",
    code = object(id, "code", {}, 'print("shared")\n');
  const read = async () =>
    (
      await request.get(`/api/canvases/${f.canvas.id}`, { headers: f.headers })
    ).json();
  try {
    await request.post(`/api/canvases/${f.canvas.id}/commands`, {
      headers: f.headers,
      data: command([{ type: "create", object: code }]),
    });
    await open(page, baseURL!, f.canvas.id, f.alice);
    await open(peer, baseURL!, f.canvas.id, f.bob);
    await select(page, id);
    await select(peer, id);
    const panel = page.getByRole("region", {
      name: "코드 언어와 소스 참조",
      exact: true,
    });
    await panel.getByLabel("코드 언어", { exact: true }).selectOption("python");
    await panel
      .getByLabel("코드 저장소 식별자", { exact: true })
      .fill("https://example.test/team/repository");
    await panel
      .getByLabel("코드 상대 파일", { exact: true })
      .fill("src/main.py");
    await panel.getByLabel("코드 시작 행", { exact: true }).fill("12");
    await panel.getByLabel("코드 끝 행", { exact: true }).fill("20");
    await panel
      .getByRole("button", { name: "코드 참조 적용", exact: true })
      .click();
    await expect(
      peer.getByLabel("코드 소스 참조", { exact: true }),
    ).toContainText("src/main.py:12–20");
    await expect(
      peer
        .getByRole("region", { name: "코드 언어와 소스 참조", exact: true })
        .getByLabel("코드 언어", { exact: true }),
    ).toHaveValue("python");
    const editor = page.locator(".inspector-editor [contenteditable=true]"),
      other = peer.locator(".inspector-editor [contenteditable=true]");
    await editor.click();
    await editor.press("ControlOrMeta+End");
    await other.click();
    await other.press("ControlOrMeta+End");
    await Promise.all([
      editor.pressSequentially("# owner\n"),
      other.pressSequentially("# peer\n"),
    ]);
    for (const target of [page, peer]) {
      await expect(
        target.locator(`[data-object-id="${id}"] .code-preview`),
      ).toContainText("# owner");
      await expect(
        target.locator(`[data-object-id="${id}"] .code-preview`),
      ).toContainText("# peer");
    }
    await expect(
      page.locator(".inspector-editor .cm-lineNumbers"),
    ).toContainText("12");
    const revision = (await read()).revision;
    await panel
      .getByLabel("코드 상대 파일", { exact: true })
      .fill("/private/device/secret.py");
    await panel
      .getByRole("button", { name: "코드 참조 적용", exact: true })
      .click();
    await expect(panel.getByRole("alert")).toContainText("상대 파일");
    expect((await read()).revision).toBe(revision);
    await panel
      .getByRole("button", { name: "현재 참조 다시 읽기", exact: true })
      .click();
    const current = (await read()).objects.find(
      (o: { id: string }) => o.id === id,
    );
    const bad = await request.post(`/api/canvases/${f.canvas.id}/commands`, {
      headers: f.headers,
      data: command([
        {
          type: "patch",
          id,
          changes: {
            data: {
              ...current.data,
              codeReference: {
                ...current.data.codeReference,
                repository: "https://token@example.test/repo",
              },
            },
          },
        },
      ]),
    });
    expect(bad.status()).toBe(400);
    expect((await read()).revision).toBe(revision);
    const executable = process.env.WA_OBJECTS_CLI;
    expect(executable).toBeTruthy();
    const { stdout } = await execute(
      executable!,
      [
        "--server",
        baseURL!,
        "--config",
        join(root, "config.json"),
        "canvas",
        "show",
        f.canvas.id,
      ],
      { env: { ...process.env, WA_TOKEN: f.alice.token }, encoding: "utf8" },
    );
    const exported = JSON.parse(stdout);
    expect(exported.ok).toBe(true);
    const found = exported.result.objects.find(
      (o: { id: string }) => o.id === id,
    );
    expect(found.data.codeReference).toEqual(current.data.codeReference);
    expect(found.text).toContain("# peer");
    expect(stdout).not.toContain(f.alice.token);
    await peer.reload();
    await expect(
      peer.getByLabel("코드 소스 참조", { exact: true }),
    ).toContainText("src/main.py:12–20");
    await page.screenshot({
      path: artifactPath("code-reference-two-user.png"),
    });
    await writeFile(
      artifactPath("code-reference-summary.json"),
      JSON.stringify(
        {
          codeReference: found.data.codeReference,
          actualCliReadback: true,
          concurrentBody: true,
          devicePathAndCredentialRejected: true,
          reopened: true,
        },
        null,
        2,
      ),
    );
  } finally {
    await context.close();
    await rm(root, { recursive: true, force: true });
  }
});
