import { test, expect } from "@playwright/test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { artifactPath } from "./artifacts";
const execute = promisify(execFile),
  repository = fileURLToPath(new URL("../../../", import.meta.url));
test("CLI·앱 문맥이 라이브러리 원본·별칭·범위 폰트·이미지 참조를 확장하고 명시 선택과 읽기 의존성을 구분", async ({
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(60000);
  const root = await mkdtemp(join(tmpdir(), "wa-agent-context-")),
    page = await browser.newPage();
  try {
    const auth = await (
        await request.post("/api/register", {
          data: {
            name: "Context Owner",
            email: `context-${randomUUID()}@example.test`,
            password: "Test-passphrase-2026!",
          },
        })
      ).json(),
      headers = { Authorization: `Bearer ${auth.token}` };
    const { project } = await (
        await request.post("/api/projects", {
          headers,
          data: { title: "의존성을 포함한 문맥" },
        })
      ).json(),
      { canvas } = await (
        await request.post(`/api/projects/${project.id}/canvases`, {
          headers,
          data: { title: "선택 범위와 원본 보존" },
        })
      ).json();
    const asset = await (
      await request.post(`/api/projects/${project.id}/assets`, {
        headers,
        multipart: {
          file: {
            name: "scope.png",
            mimeType: "image/png",
            buffer: Buffer.from(
              "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jPrEAAAAASUVORK5CYII=",
              "base64",
            ),
          },
        },
      })
    ).json();
    expect(asset.asset.url).toMatch(/^\/api\/assets\//);
    const member = {
        namespace: "workanything.library-member.v1",
        libraryId: "library",
        sourceId: "upstream",
      },
      make = (id: string, kind: string, data: unknown, parentId?: string) => ({
        id,
        kind,
        x: 40,
        y: 40,
        width: 240,
        height: 140,
        title: id,
        text: "",
        data,
        parentId,
      });
    const objects = [
      make("library", "library", {
        library: {
          source: {
            canvasId: "upstream-canvas",
            revision: "fixed-source-revision",
          },
          mapping: { upstream: "component" },
          hashes: { upstream: "kept" },
        },
      }),
      make("component", "component", { libraryMember: member }),
      make(
        "label",
        "text",
        {
          libraryMember: member,
          design: {
            typography: { family: "Inter" },
            bindings: { color: "alias" },
          },
        },
        "component",
      ),
      make(
        "illustration",
        "image",
        { libraryMember: member, url: asset.asset.url },
        "component",
      ),
      make("font", "font", {
        libraryMember: member,
        font: { family: "team/Inter", sourceFamily: "Inter" },
      }),
      make("alias", "variable", {
        variable: { name: "alias", type: "color", value: { alias: "base" } },
      }),
      make("base", "variable", {
        variable: { name: "base", type: "color", value: "#112233" },
      }),
      make("theme", "theme", { theme: { mode: "light" } }),
      make("instance", "instance", { instance: { sourceId: "component" } }),
      make("unrelated", "sticky", {
        privateLiteral: "must not enter selected context",
      }),
    ];
    const response = await request.post(`/api/canvases/${canvas.id}/commands`, {
      headers,
      data: {
        protocolVersion: 1,
        schemaVersion: 1,
        idempotencyKey: randomUUID(),
        expectedRevision: null,
        operations: objects.map((object) => ({ type: "create", object })),
      },
    });
    expect(response.ok()).toBe(true);
    const cli = async (args: string[]) => {
      const r = await execute(join(repository, "target/debug/wa"), args, {
        cwd: repository,
        env: {
          ...process.env,
          WA_SERVER: baseURL!,
          WA_TOKEN: auth.token,
          WA_CONFIG_HOME: root,
        },
        timeout: 30000,
      });
      const result = JSON.parse(r.stdout);
      expect(result.ok).toBe(true);
      return result.result;
    };
    const context = await cli([
      "context",
      "--canvas",
      canvas.id,
      "--ids",
      "instance",
    ]);
    expect(context.selectedIds).toEqual(["instance"]);
    expect(context.editableIds).toEqual(["instance"]);
    expect(context.objects.map((o: { id: string }) => o.id).sort()).toEqual(
      [
        "library",
        "component",
        "label",
        "illustration",
        "font",
        "alias",
        "base",
        "theme",
        "instance",
      ].sort(),
    );
    expect(context.assetRefs).toEqual([asset.asset.url]);
    expect(
      context.objects.find((o: { id: string }) => o.id === "library").data
        .library.source.revision,
    ).toBe("fixed-source-revision");
    const input = join(root, "profile.json");
    await writeFile(
      input,
      JSON.stringify({
        id: "context-boundary-only",
        label: "문맥 확인 전용 · 호출 안 함",
        model: "not executed by this boundary test",
        transport: "local-http",
        endpoint: "http://127.0.0.1:9/v1/chat/completions",
      }),
    );
    await cli(["agent", "adapter-register", "--input", input]);
    await page.goto(`${baseURL}/#canvas=${canvas.id}`);
    await page.evaluate(
      (a) => localStorage.setItem("workanything.auth.v1", JSON.stringify(a)),
      auth,
    );
    await page.reload();
    await expect(page.locator(".save-status:visible")).toContainText(
      "팀 서버에 동기화됨",
    );
    await page.getByRole("button", { name: "문서 메뉴", exact: true }).click();
    await page
      .getByRole("button", { name: "내 에이전트 작업", exact: true })
      .click();
    const panel = page.getByRole("dialog", {
      name: "내 에이전트 작업",
      exact: true,
    });
    await panel
      .getByRole("group", { name: "모델에 보낼 문맥" })
      .getByLabel("instance", { exact: false })
      .check();
    await expect(panel.locator(".agent-dependencies")).toContainText(
      "추가 문맥 8개",
    );
    await expect(panel.locator(".agent-dependencies")).toContainText(
      "라이브러리 출처",
    );
    await expect(panel.locator(".agent-dependencies")).toContainText(
      "폰트 정의",
    );
    await expect(panel.locator(".agent-dependencies")).toContainText(
      "읽기 전용",
    );
    await expect(
      panel.getByRole("group", { name: "모델에 보낼 문맥" }),
    ).toContainText("참조 첨부 1개");
    await panel.locator(".agent-dependencies").scrollIntoViewIfNeeded();
    await panel.screenshot({
      path: artifactPath("agent-dependency-context.png"),
    });
    await panel
      .getByLabel("요청 내용")
      .fill("문맥 경계 검증 전용. 모델을 호출하지 않고 대기 작업을 중지한다.");
    await panel.getByRole("button", { name: "이 모델로 변경안 요청" }).click();
    const job = (await cli(["agent", "list", "--canvas", canvas.id])).runs[0],
      saved = await cli(["agent", "show", job.id]);
    expect(saved.context.selectedIds).toEqual(context.selectedIds);
    expect(
      saved.context.objects.map((o: { id: string }) => o.id).sort(),
    ).toEqual(context.objects.map((o: { id: string }) => o.id).sort());
    await cli(["agent", "stop", job.id]);
    expect((await cli(["agent", "show", job.id])).status).toBe("stopped");
    await writeFile(
      artifactPath("agent-context-summary.json"),
      JSON.stringify(
        {
          realCliAndServer: true,
          modelExecuted: false,
          selectedIds: context.selectedIds,
          editableIds: context.editableIds,
          dependencyIds: context.dependencies.map((d: { id: string }) => d.id),
          assetRefs: context.assetRefs,
          sourceRevisionPreserved: true,
          sourceDefinitionsReadonly: true,
          unrelatedObjectExcluded: true,
          appPreviewBeforeQueue: true,
          queuedContextMatchesCli: true,
        },
        null,
        2,
      ),
    );
  } finally {
    await page.close();
    await rm(root, { recursive: true, force: true });
  }
});
