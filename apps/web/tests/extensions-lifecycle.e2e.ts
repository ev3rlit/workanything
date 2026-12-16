import { test, expect, type Page } from "@playwright/test";
import { readFile, writeFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { artifactPath } from "./artifacts";

const execute = promisify(execFile);
const repository = fileURLToPath(new URL("../../../", import.meta.url));
type Auth = {
  token: string;
  user: { id: string; name: string; email: string };
};

test("실제 확장 lifecycle: 두 사용자 renderer·CLI·migration 검토·개인 undo·제거 복구", async ({
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(120000);
  const stamp = randomUUID().slice(0, 8),
    id = `org.workanything.counter.${stamp}`;
  const root = await mkdtemp(join(tmpdir(), "wa-plugin-cli-"));
  const ownerContext = await browser.newContext(),
    memberContext = await browser.newContext();
  const owner = await ownerContext.newPage(),
    member = await memberContext.newPage();
  owner.setDefaultTimeout(12000);
  member.setDefaultTimeout(12000);
  const failures: string[] = [];
  owner.on("pageerror", (error) => failures.push(`owner: ${error.message}`));
  member.on("pageerror", (error) => failures.push(`member: ${error.message}`));
  try {
    const register = async (name: string, email: string): Promise<Auth> =>
      (
        await request.post("/api/register", {
          data: { name, email, password: "Test-passphrase-2026!" },
        })
      ).json();
    const alice = await register(
      "확장 소유자",
      `extension-alice-${stamp}@example.test`,
    );
    const bob = await register(
      "확장 참여자",
      `extension-bob-${stamp}@example.test`,
    );
    const headers = { Authorization: `Bearer ${alice.token}` };
    const { project } = await (
      await request.post("/api/projects", {
        headers,
        data: { title: "확장 lifecycle" },
      })
    ).json();
    await request.post(`/api/projects/${project.id}/members`, {
      headers,
      data: { email: bob.user.email, role: "editor" },
    });
    const { canvas } = await (
      await request.post(`/api/projects/${project.id}/canvases`, {
        headers,
        data: { title: "버전과 공동 편집" },
      })
    ).json();
    const login = async (page: Page, auth: Auth) => {
      await page.goto(`${baseURL}/#canvas=${canvas.id}`);
      await page.evaluate(
        (value) =>
          localStorage.setItem("workanything.auth.v1", JSON.stringify(value)),
        auth,
      );
      await page.reload();
      await expect(page.locator(".save-status:visible")).toContainText(
        "팀 서버에 동기화됨",
      );
    };
    await login(owner, alice);
    await login(member, bob);
    const cli = async (auth: Auth, args: string[]) => {
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        WA_SERVER: baseURL!,
        WA_TOKEN: auth.token,
      };
      delete env.WA_PASSWORD;
      delete env.WA_CONFIG_HOME;
      const { stdout } = await execute(
        join(
          repository,
          "target/debug",
          process.platform === "win32" ? "wa.exe" : "wa",
        ),
        ["--config", join(root, "config.json"), ...args],
        { cwd: repository, env, encoding: "utf8" },
      );
      const envelope = JSON.parse(stdout);
      expect(envelope.ok).toBe(true);
      return envelope.result;
    };
    const fixtures = async (name: string) => {
      const value = JSON.parse(
        await readFile(
          new URL(
            `../../../crates/wa-server/tests/fixtures/${name}`,
            import.meta.url,
          ),
          "utf8",
        ),
      );
      value.id = id;
      value.title = `협업 카운터 ${stamp}`;
      return value;
    };
    const v1 = await fixtures("counter-v1.json"),
      v2 = await fixtures("counter-v2.json");
    const toggleProject = owner.getByRole("button", {
      name: "프로젝트 패널 열기/닫기",
      exact: true,
    });
    const extensions = owner.getByRole("button", { name: "확장", exact: true });
    const openExtensions = async () => {
      if (!(await extensions.isVisible())) await toggleProject.click();
      await extensions.click();
    };
    const closeExtensions = async () => {
      await owner
        .getByRole("dialog")
        .getByRole("button", { name: "닫기", exact: true })
        .click();
      if (await extensions.isVisible()) await toggleProject.click();
    };
    await openExtensions();
    await owner.getByLabel("확장 manifest JSON").fill(JSON.stringify(v1));
    await owner.getByRole("button", { name: "확장 등록", exact: true }).click();
    await expect(
      owner.getByRole("dialog").getByText(`${id}@1.0.0`, { exact: true }),
    ).toBeVisible();
    await closeExtensions();
    await owner
      .getByRole("button", { name: "오브젝트 더 보기", exact: true })
      .click();
    await owner.getByLabel("추가할 오브젝트 검색").fill(v1.title);
    await owner.getByRole("button", { name: v1.title, exact: true }).click();
    const object = owner.getByTestId(`object-plugin:${id}`);
    await expect(object).toHaveCount(1);
    const objectId = await object.getAttribute("data-object-id");
    const read = async () =>
      (
        await (
          await request.get(`/api/canvases/${canvas.id}`, { headers })
        ).json()
      ).objects.find((object: { id: string }) => object.id === objectId);
    const patchPath = join(root, "patch.json");
    await expect
      .poll(async () => Boolean(await read()), {
        message: "GUI 새 확장 오브젝트의 실제 서버 저장",
      })
      .toBe(true);
    const initial = await read();
    await writeFile(
      patchPath,
      JSON.stringify({
        data: { ...initial.data, opaque: ["한국어🙂", { preserved: true }] },
      }),
      "utf8",
    );
    await cli(alice, [
      "object",
      "patch",
      objectId!,
      "--canvas",
      canvas.id,
      "--input",
      patchPath,
      "--idempotency-key",
      randomUUID(),
    ]);
    const renderer = (page: Page) =>
      page
        .getByTestId(`object-plugin:${id}`)
        .frameLocator("iframe")
        .frameLocator("#renderer");
    const editCounter = async (page: Page) => {
      const target = page.getByTestId(`object-plugin:${id}`);
      if (await target.locator(".object-body[inert]").count()) {
        await target.dblclick({ position: { x: 28, y: 26 } });
      }
      await expect(target.locator(".object-body")).not.toHaveAttribute("inert");
    };
    await expect(renderer(owner).locator("#count")).toHaveText("0");
    await expect(renderer(member).locator("#count")).toHaveText("0");
    await editCounter(owner);
    await renderer(owner)
      .getByRole("button", { name: "카운터 1 증가" })
      .click();
    await expect(renderer(member).locator("#count")).toHaveText("1");
    await writeFile(patchPath, JSON.stringify({ x: 512 }), "utf8");
    await cli(bob, [
      "object",
      "patch",
      objectId!,
      "--canvas",
      canvas.id,
      "--input",
      patchPath,
      "--idempotency-key",
      randomUUID(),
    ]);
    await owner.getByRole("button", { name: "모두 보기", exact: true }).click();
    await member
      .getByRole("button", { name: "모두 보기", exact: true })
      .click();
    await owner.getByRole("button", { name: "실행 취소", exact: true }).click();
    await expect(renderer(member).locator("#count")).toHaveText("0");
    expect((await read()).x).toBe(512);
    await owner.getByRole("button", { name: "다시 실행", exact: true }).click();
    await expect(renderer(owner).locator("#count")).toHaveText("1");
    await editCounter(member);
    await renderer(member)
      .getByRole("button", { name: "카운터 1 증가" })
      .click();
    await expect(renderer(owner).locator("#count")).toHaveText("2");
    const v2Path = join(root, "v2.json");
    await writeFile(v2Path, JSON.stringify(v2), "utf8");
    await cli(alice, ["plugin", "install", "--input", v2Path]);
    await openExtensions();
    await owner
      .getByRole("dialog")
      .getByText(`${id}@2.0.0`, { exact: true })
      .locator("..")
      .getByRole("button", { name: "캔버스 변환 검토 2.0.0", exact: true })
      .click();
    await expect(
      owner.getByRole("region", { name: "확장 migration 검토" }),
    ).toContainText('"/total"');
    await owner
      .getByRole("button", { name: "검토한 변환 적용", exact: true })
      .click();
    await expect.poll(async () => (await read()).contentVersion).toBe(2);
    await closeExtensions();
    await expect(renderer(member).locator("#count")).toHaveText("2");
    await writeFile(
      patchPath,
      JSON.stringify({ title: "참여자가 남긴 검토" }),
      "utf8",
    );
    await cli(bob, [
      "object",
      "patch",
      objectId!,
      "--canvas",
      canvas.id,
      "--input",
      patchPath,
      "--idempotency-key",
      randomUUID(),
    ]);
    await owner.getByRole("button", { name: "실행 취소", exact: true }).click();
    await expect.poll(async () => (await read()).contentVersion).toBe(1);
    expect((await read()).title).toBe("참여자가 남긴 검토");
    expect((await read()).data.opaque).toEqual([
      "한국어🙂",
      { preserved: true },
    ]);
    const planPath = join(root, "migration.json");
    const preview = await cli(alice, [
      "plugin",
      "migration-preview",
      "--canvas",
      canvas.id,
      "--plugin",
      id,
      "--target-version",
      "2.0.0",
      "--output",
      planPath,
    ]);
    expect(preview.changes).toHaveLength(1);
    expect(preview.command.expectedRevision).toBeTruthy();
    await cli(alice, [
      "plugin",
      "migration-apply",
      "--canvas",
      canvas.id,
      "--input",
      planPath,
    ]);
    await expect.poll(async () => (await read()).contentVersion).toBe(2);
    await expect(renderer(member).locator("#count")).toHaveText("2");
    await openExtensions();
    await owner
      .getByRole("dialog")
      .getByText(`${id}@2.0.0`, { exact: true })
      .locator("..")
      .getByRole("button", { name: "제거 2.0.0", exact: true })
      .click();
    await closeExtensions();
    await expect(
      member.getByTestId(`object-plugin:${id}`).locator(".object-fallback"),
    ).toContainText('"total": 2');
    // Focus has returned to the project toggle, outside the canvas. Leave
    // counter editing from its own surface before inspecting the missing version.
    await owner.getByTestId("canvas-surface").press("Escape");
    await object.click({ position: { x: 24, y: 25 } });
    await expect(object.locator(".object-body")).toHaveAttribute("inert");
    await owner
      .getByRole("button", { name: "상세 속성 열기", exact: true })
      .click();
    await expect(owner.getByLabel("오브젝트 JSON 데이터")).toHaveJSProperty(
      "readOnly",
      true,
    );
    await owner.locator(".inspector-placement > summary").click();
    await owner.getByLabel("X", { exact: true }).fill("600");
    await owner.getByLabel("X", { exact: true }).press("Tab");
    await expect.poll(async () => (await read()).x).toBe(600);
    const opaque = (await read()).data;
    await object.click({ position: { x: 24, y: 25 } });
    await owner.getByRole("button", { name: "선택 삭제", exact: true }).click();
    await expect(member.getByTestId(`object-plugin:${id}`)).toHaveCount(0);
    await owner.getByRole("button", { name: "실행 취소", exact: true }).click();
    await expect(member.getByTestId(`object-plugin:${id}`)).toHaveCount(1);
    expect((await read()).data).toEqual(opaque);
    const exported = join(root, "portable.json");
    await cli(alice, [
      "plugin",
      "export",
      id,
      "--version",
      "2.0.0",
      "--output",
      exported,
    ]);
    const portableText = await readFile(exported, "utf8"),
      portable = JSON.parse(portableText);
    expect(portable.assets[0].base64).toBeTruthy();
    expect(portableText).not.toContain(alice.token);
    await cli(alice, ["plugin", "install", "--input", exported]);
    await expect(renderer(member).locator("#count")).toHaveText("2");
    await expect(renderer(owner).locator("#count")).toHaveText("2");
    await request.post(`/api/projects/${project.id}/members`, {
      headers,
      data: { email: bob.user.email, role: "viewer" },
    });
    await expect(
      renderer(member).getByRole("button", { name: "카운터 1 증가" }),
    ).toBeDisabled();
    const denied = await renderer(member)
      .locator("body")
      .evaluate(async () => {
        const sdk = (
          window as unknown as {
            workAnything: {
              read: () => Promise<{ revision: string }>;
              patch: (changes: unknown, revision: string) => Promise<unknown>;
            };
          }
        ).workAnything;
        try {
          await sdk.patch({ total: 999 }, (await sdk.read()).revision);
          return "unexpected success";
        } catch (error) {
          return (error as { code?: string }).code;
        }
      });
    expect(denied).toBe("NOT_AUTHORIZED");
    expect((await read()).data.total).toBe(2);
    await owner.screenshot({
      path: artifactPath("extension-owner.png"),
      fullPage: true,
    });
    await member.screenshot({
      path: artifactPath("extension-viewer.png"),
      fullPage: true,
    });
    await writeFile(
      artifactPath("extension-summary.json"),
      JSON.stringify(
        {
          pluginId: id,
          canvasId: canvas.id,
          objectId,
          versions: ["1.0.0", "2.0.0"],
          rendererUsers: 2,
          cliMigration: true,
          guiUndo: true,
          unavailableDataPreserved: true,
          packageAssetsPortable: true,
          viewerPatchDenied: denied,
          pageErrors: failures,
        },
        null,
        2,
      ),
      "utf8",
    );
    expect(failures).toEqual([]);
  } finally {
    await ownerContext.close();
    await memberContext.close();
    await rm(root, { recursive: true, force: true });
  }
});
