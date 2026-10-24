import { test, expect, type Page } from "@playwright/test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { artifactPath } from "./artifacts";
test.use({ trace: "off" });
const execute = promisify(execFile);
type Auth = {
  token: string;
  user: { id: string; email: string; name: string };
};
async function nameDialog(page: Page, title: string, value: string) {
  const dialog = page.getByRole("dialog", { name: title, exact: true });
  await dialog.getByLabel("이름", { exact: true }).fill(value);
  await dialog.getByRole("button", { name: "저장", exact: true }).click();
  await expect(dialog).toHaveCount(0);
}
const saved = async (page: Page) => {
  await expect(page.locator(".save-status")).toContainText("서버에 저장됨");
};
const layer = (page: Page) =>
  page.getByRole("option", { name: /동일 ID/, exact: false });
test("프로젝트·다중 캔버스의 앱/CLI CRUD·공유/회수·빠른 전환을 같은 ACL과 분리된 문서로 처리한다", async ({
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(120000);
  const temporary = await mkdtemp(join(tmpdir(), "wa-crud-cli-")),
    contexts = await Promise.all([browser.newContext(), browser.newContext()]),
    [p, q] = await Promise.all(contexts.map((c) => c.newPage()));
  const errors: string[] = [];
  p.setDefaultTimeout(10000);
  q.setDefaultTimeout(10000);
  p.on("pageerror", (e) => errors.push(e.message));
  q.on("pageerror", (e) => errors.push(e.message));
  try {
    const auths: Auth[] = [];
    for (const name of ["CRUD Alice", "CRUD Bob"]) {
      const response = await request.post("/api/register", {
        data: {
          name,
          email: `crud-${randomUUID()}@example.test`,
          password: "Private-CRUD-password-2026!",
        },
      });
      expect(response.ok()).toBe(true);
      auths.push(await response.json());
    }
    const [a, b] = auths,
      headers = { Authorization: `Bearer ${a.token}` };
    async function cli(auth: Auth, args: string[], expected = 0) {
      const env = Object.fromEntries(
        Object.entries(process.env).filter(([key]) => !key.startsWith("WA_")),
      );
      let result;
      try {
        result = await execute(
          process.env.WA_TEST_CLI!,
          [
            "--server",
            baseURL!,
            "--config",
            join(temporary, "private.json"),
            ...args,
          ],
          {
            env: { ...env, WA_TOKEN: auth.token },
            timeout: 10000,
            maxBuffer: 1024 * 1024,
          },
        );
      } catch (error) {
        result = error as unknown as {
          stdout: string;
          stderr: string;
          code: number;
        };
        expect(result.code).toBe(expected);
      }
      const value = JSON.parse(result.stdout);
      expect(value.ok).toBe(expected === 0);
      if (expected === 0) return value.result;
      expect(value.error.code).toMatch(/NOT_AUTHORIZED|NOT_FOUND/);
      return value.error;
    }
    for (const [page, auth] of [
      [p, a],
      [q, b],
    ] as const) {
      await page.addInitScript(
        (value) =>
          localStorage.setItem("workanything.auth.v1", JSON.stringify(value)),
        auth,
      );
      await page.goto(baseURL!);
    }
    // Actual GUI create/read/rename, discovered independently through the real CLI.
    await p.getByRole("button", { name: "새 프로젝트", exact: true }).click();
    await nameDialog(p, "새 프로젝트", "앱 프로젝트");
    const projectA = (await cli(a, ["project", "list"])).projects.find(
      (v: { title: string }) => v.title === "앱 프로젝트",
    );
    expect(projectA).toBeTruthy();
    await p.getByRole("button", { name: "새 캔버스", exact: true }).click();
    await nameDialog(p, "새 캔버스", "앱 캔버스 1");
    await saved(p);
    const canvas1 = (await cli(a, ["canvas", "list", "--project", projectA.id]))
      .canvases[0];
    await p.locator(".canvas-title").click();
    await nameDialog(p, "캔버스 이름 변경", "앱 캔버스 하나");
    await p.getByText("프로젝트 관리", { exact: true }).click();
    await p
      .locator(".project-management")
      .getByRole("button", { name: "이름 변경", exact: true })
      .click();
    await nameDialog(p, "프로젝트 이름 변경", "앱 프로젝트 변경");
    expect(
      (await cli(a, ["project", "list"])).projects.find(
        (v: { id: string }) => v.id === projectA.id,
      ).title,
    ).toBe("앱 프로젝트 변경");
    expect((await cli(a, ["canvas", "show", canvas1.id])).title).toBe(
      "앱 캔버스 하나",
    );
    await p.getByRole("button", { name: "새 캔버스", exact: true }).click();
    await nameDialog(p, "새 캔버스", "앱 캔버스 둘");
    await saved(p);
    const canvas2 = (
      await cli(a, ["canvas", "list", "--project", projectA.id])
    ).canvases.find((v: { id: string }) => v.id !== canvas1.id);
    // Actual CLI create/list/rename for another project and multiple canvases.
    const projectB = (
      await cli(a, ["project", "create", "--title", "CLI 프로젝트"])
    ).project;
    await cli(a, [
      "project",
      "rename",
      projectB.id,
      "--title",
      "CLI 프로젝트 변경",
    ]);
    const canvas3 = (
        await cli(a, [
          "canvas",
          "create",
          "--project",
          projectB.id,
          "--title",
          "CLI 셋",
        ])
      ).canvas,
      deleted = (
        await cli(a, [
          "canvas",
          "create",
          "--project",
          projectB.id,
          "--title",
          "CLI 삭제용",
        ])
      ).canvas;
    await cli(a, ["canvas", "rename", canvas3.id, "--title", "CLI 캔버스 셋"]);
    await cli(a, ["canvas", "delete", deleted.id]);
    expect(
      (await cli(a, ["canvas", "list", "--project", projectB.id])).canvases.map(
        (v: { id: string }) => v.id,
      ),
    ).toEqual([canvas3.id]);
    for (const [canvas, text] of [
      [canvas1, "ONE"],
      [canvas2, "TWO"],
      [canvas3, "THREE"],
    ] as const) {
      const input = join(temporary, canvas.id + ".json");
      await writeFile(
        input,
        JSON.stringify({
          protocolVersion: 1,
          schemaVersion: 1,
          idempotencyKey: randomUUID(),
          operations: [
            {
              type: "create",
              object: {
                id: "same-id",
                kind: "sticky",
                title: "동일 ID " + text,
                text,
                x: 60,
                y: 50,
                width: 240,
                height: 180,
                z: 0,
              },
            },
          ],
        }),
        { mode: 0o600 },
      );
      await cli(a, ["apply", "--canvas", canvas.id, "--input", input]);
    }
    // Creating another project while a document link is active must not reopen that old link.
    await p.getByRole("button", { name: "새 프로젝트", exact: true }).click();
    await nameDialog(p, "새 프로젝트", "열린 문서에서 새 프로젝트");
    const transient = (await cli(a, ["project", "list"])).projects.find(
      (v: { title: string }) => v.title === "열린 문서에서 새 프로젝트",
    );
    expect(new URL(p.url()).hash).toBe("");
    await p.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(p.getByLabel("현재 프로젝트", { exact: true })).toHaveValue(
      transient.id,
    );
    await cli(a, ["project", "delete", transient.id]);
    await p.reload();
    await expect(p.getByLabel("현재 프로젝트", { exact: true })).toHaveValue(
      projectA.id,
    );
    await p
      .getByLabel("현재 프로젝트", { exact: true })
      .selectOption(projectA.id);
    await p
      .getByRole("navigation", { name: "프로젝트 캔버스" })
      .getByRole("button", { name: "앱 캔버스 둘", exact: true })
      .click();
    await saved(p);
    await expect(p.locator('[data-object-id="same-id"]')).toContainText("TWO");
    await p.getByRole("button", { name: "공유", exact: true }).click();
    const share = p.getByRole("dialog", { name: "프로젝트 공유", exact: true });
    await share.getByLabel("팀원 이메일", { exact: true }).fill(b.user.email);
    await share.getByRole("button", { name: "추가", exact: true }).click();
    await expect(
      share.getByLabel("CRUD Bob 권한", { exact: true }),
    ).toHaveValue("editor");
    await share.getByRole("button", { name: "닫기", exact: true }).click();
    expect(
      (await cli(b, ["project", "list"])).projects.map(
        (v: { id: string }) => v.id,
      ),
    ).toEqual([projectA.id]);
    await q.goto(baseURL + "/#canvas=" + canvas1.id);
    await saved(q);
    await expect(q.locator('[data-object-id="same-id"]')).toContainText("ONE");
    await cli(b, [
      "canvas",
      "create",
      "--project",
      projectA.id,
      "--title",
      "편집자 초안",
    ]);
    const editorCanvas = (
      await cli(b, ["canvas", "list", "--project", projectA.id])
    ).canvases.find((v: { title: string }) => v.title === "편집자 초안");
    await cli(b, ["project", "delete", projectA.id], 3);
    await cli(
      b,
      [
        "project",
        "member",
        projectA.id,
        "--email",
        a.user.email,
        "--role",
        "none",
      ],
      3,
    );
    const before3 = await cli(a, ["canvas", "show", canvas3.id]);
    await cli(b, ["canvas", "show", canvas3.id], 3);
    // The same ID exists in every document. A switch must never reuse the previous DocumentSession.
    for (const [canvas, text] of [
      [canvas1, "ONE"],
      [canvas2, "TWO"],
      [canvas1, "ONE"],
    ] as const) {
      await p
        .getByRole("navigation", { name: "프로젝트 캔버스" })
        .getByRole("button", {
          name: canvas.id === canvas1.id ? "앱 캔버스 하나" : "앱 캔버스 둘",
          exact: true,
        })
        .click();
      await saved(p);
      await expect(p.locator('[data-object-id="same-id"]')).toContainText(text);
      await layer(p).click();
      await p
        .getByLabel("오브젝트 이름", { exact: true })
        .fill("동일 ID " + text + " 변경");
      await p.getByLabel("오브젝트 이름", { exact: true }).press("Tab");
      await saved(p);
    }
    expect(
      (await cli(a, ["canvas", "show", canvas1.id])).objects[0].title,
    ).toBe("동일 ID ONE 변경");
    expect(
      (await cli(a, ["canvas", "show", canvas2.id])).objects[0].title,
    ).toBe("동일 ID TWO 변경");
    expect((await cli(a, ["canvas", "show", canvas3.id])).revision).toBe(
      before3.revision,
    );
    // Project picker must discard another project's canvas hash, including after online revalidation.
    await p
      .getByLabel("현재 프로젝트", { exact: true })
      .selectOption(projectB.id);
    await saved(p);
    await expect(p.locator('[data-object-id="same-id"]')).toContainText(
      "THREE",
    );
    await p.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(p.locator(".header-project")).toHaveText("CLI 프로젝트 변경");
    await expect(p.locator('[data-object-id="same-id"]')).toContainText(
      "THREE",
    );
    await p
      .getByLabel("현재 프로젝트", { exact: true })
      .selectOption(projectA.id);
    await saved(p);
    await p
      .getByRole("navigation", { name: "프로젝트 캔버스" })
      .getByRole("button", { name: "앱 캔버스 하나", exact: true })
      .click();
    await saved(p);
    await p.getByRole("button", { name: "공유", exact: true }).click();
    await share
      .getByLabel("CRUD Bob 권한", { exact: true })
      .selectOption("viewer");
    await expect(
      q.getByRole("button", { name: "포스트잇 추가", exact: true }),
    ).toBeDisabled();
    await expect(
      q.getByRole("button", { name: "새 캔버스", exact: true }),
    ).toBeDisabled();
    await p.screenshot({ path: artifactPath("crud-shared-viewer.png") });
    await cli(b, ["canvas", "rename", canvas1.id, "--title", "권한우회"], 3);
    await cli(
      b,
      ["canvas", "create", "--project", projectA.id, "--title", "권한우회"],
      3,
    );
    await cli(b, ["canvas", "delete", editorCanvas.id], 3);
    await share
      .getByLabel("CRUD Bob 권한", { exact: true })
      .selectOption("none");
    await expect(q.locator(".editor-error")).toBeVisible();
    await cli(b, ["canvas", "show", canvas1.id], 3);
    await cli(b, ["canvas", "list", "--project", projectA.id], 3);
    await share.getByRole("button", { name: "닫기", exact: true }).click();
    // GUI deletes a selected canvas; remaining document stays open. CLI deletes another; actual GUI re-read reflects it.
    await p.getByText("프로젝트 관리", { exact: true }).click();
    p.once("dialog", (d) => d.accept());
    await p
      .getByRole("button", { name: "현재 캔버스 삭제", exact: true })
      .click();
    await expect(
      p
        .getByRole("navigation", { name: "프로젝트 캔버스" })
        .getByRole("button", { name: "앱 캔버스 하나", exact: true }),
    ).toHaveCount(0);
    await cli(a, ["canvas", "show", canvas1.id], 1);
    await p
      .getByRole("navigation", { name: "프로젝트 캔버스" })
      .getByRole("button", { name: "편집자 초안", exact: true })
      .click();
    await saved(p);
    await cli(a, ["canvas", "delete", editorCanvas.id]);
    await expect(p.locator(".editor-error")).toBeVisible();
    await p.reload();
    await expect(p.locator(".global-error")).toBeVisible();
    await p
      .getByRole("navigation", { name: "프로젝트 캔버스" })
      .getByRole("button", { name: "앱 캔버스 둘", exact: true })
      .click();
    await saved(p);
    await expect(p.locator('[data-object-id="same-id"]')).toContainText("TWO");
    expect(
      (await cli(a, ["canvas", "show", canvas2.id])).objects[0].title,
    ).toBe("동일 ID TWO 변경");
    await expect(p.locator(".global-error")).toHaveCount(0);
    await p.screenshot({
      path: artifactPath("crud-two-canvases-and-revoked.png"),
    });
    await p.getByText("프로젝트 관리", { exact: true }).click();
    p.once("dialog", (d) => d.accept());
    await p.getByRole("button", { name: "프로젝트 삭제", exact: true }).click();
    await expect(p.getByLabel("현재 프로젝트", { exact: true })).toHaveValue(
      projectB.id,
    );
    expect(
      (await cli(a, ["project", "list"])).projects.map(
        (v: { id: string }) => v.id,
      ),
    ).toEqual([projectB.id]);
    await expect(p.locator(".global-error")).toHaveCount(0);
    await cli(a, ["canvas", "show", canvas2.id], 1);
    await cli(a, ["canvas", "list", "--project", projectA.id], 3);
    await cli(a, ["project", "delete", projectB.id]);
    await p.reload();
    await expect(
      p.getByRole("heading", { name: "우리 팀의 작업 공간", exact: true }),
    ).toBeVisible();
    expect((await cli(a, ["project", "list"])).projects).toEqual([]);
    await cli(a, ["canvas", "show", canvas3.id], 1);
    expect(errors).toEqual([]);
    await writeFile(
      artifactPath("crud-summary.json"),
      JSON.stringify(
        {
          actualGuiProjectCreateRenameDelete: true,
          actualCliProjectCreateRenameDelete: true,
          multipleCanvasesCreateRenameOpenDelete: true,
          sharedEditorAndViewerAndRevoked: true,
          editorCannotAdmin: true,
          sameObjectIdAcrossThreeDocumentsIsolated: true,
          onlineRefreshPreservesSelectedProject: true,
          cascadeDeletionVerified: true,
          pageErrors: errors,
        },
        null,
        2,
      ),
    );
  } finally {
    await Promise.all(
      contexts.map((c) =>
        Promise.race([
          c.close().catch(() => {}),
          new Promise((resolve) => setTimeout(resolve, 5000)),
        ]),
      ),
    );
    await rm(temporary, { recursive: true, force: true });
  }
});
