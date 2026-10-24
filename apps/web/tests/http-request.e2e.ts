import { expect, test } from "@playwright/test";
import { artifactPath } from "./artifacts";

test("실행 호스트 실제 HTTP: 로컬 비밀정보 격리와 명시적 결과 공유", async ({
  page,
  request,
  baseURL,
}) => {
  test.skip(
    !process.env.WA_RUNTIME_OPERATOR_TOKEN &&
      (!process.env.WA_HTTP_OPERATOR_EMAIL ||
        !process.env.WA_HTTP_OPERATOR_PASSWORD),
    "격리 실행 호스트의 테스트 운영자 로그인 환경변수가 필요합니다. 실제 HTTP 성공으로 간주하지 않습니다.",
  );
  const operatorToken = process.env.WA_RUNTIME_OPERATOR_TOKEN;
  const auth = operatorToken
    ? {
        token: operatorToken,
        user: (
          await (
            await request.get("/api/me", {
              headers: { Authorization: `Bearer ${operatorToken}` },
            })
          ).json()
        ).user,
      }
    : await (
        await request.post("/api/login", {
          data: {
            email: process.env.WA_HTTP_OPERATOR_EMAIL,
            password: process.env.WA_HTTP_OPERATOR_PASSWORD,
          },
        })
      ).json();
  expect(auth.user.serverAdmin).toBe(true);
  const headers = { Authorization: `Bearer ${auth.token}` },
    project = (
      await (
        await request.post("/api/projects", {
          headers,
          data: { title: `명시적 HTTP 검증 ${Date.now()}` },
        })
      ).json()
    ).project,
    canvas = (
      await (
        await request.post(`/api/projects/${project.id}/canvases`, {
          headers,
          data: { title: "로컬·공유 경계" },
        })
      ).json()
    ).canvas;
  await page.goto(`/#canvas=${canvas.id}`);
  await page.evaluate(
    (auth) =>
      localStorage.setItem("workanything.auth.v1", JSON.stringify(auth)),
    auth,
  );
  await page.reload();
  await expect(page.locator(".save-status")).toContainText("서버에 저장됨");
  await page
    .getByRole("button", { name: "오브젝트 더 보기", exact: true })
    .click();
  await page
    .locator(".object-menu")
    .getByRole("button", { name: "API 요청", exact: true })
    .click();
  const view = page.getByTestId("object-request"),
    secret = `local-only-${Date.now()}`,
    url = `${baseURL}/api/health?private=${secret}`;
  await view.getByLabel("실제 요청 URL").fill(url);
  await view.getByText("로컬 헤더·요청 본문", { exact: true }).click();
  await view
    .getByLabel("로컬 요청 헤더")
    .fill(JSON.stringify({ "X-WA-Test-Secret": secret }));
  await view.getByLabel("HTTP 메서드").selectOption("POST");
  await expect(
    view.getByRole("button", { name: "요청 실행", exact: true }),
  ).toBeDisabled();
  await view.getByLabel("HTTP 메서드").selectOption("GET");
  await view.getByRole("button", { name: "요청 실행", exact: true }).click();
  await expect(
    view.getByRole("region", { name: "로컬 HTTP 응답" }),
  ).toContainText("HTTP 200");
  const read = async () =>
    await (await request.get(`/api/canvases/${canvas.id}`, { headers })).json();
  expect(JSON.stringify((await read()).objects)).not.toContain(secret);
  expect(JSON.stringify((await read()).objects)).not.toContain(
    "protocolVersion",
  );
  await view.getByText("검토한 결과만 문서에 공유", { exact: true }).click();
  await expect(view.getByLabel("공유 스냅샷 URL")).toHaveValue(
    `${baseURL}/api/health?private={private}`,
  );
  await view
    .getByRole("button", { name: "검토한 스냅샷 공유", exact: true })
    .click();
  await expect
    .poll(async () => JSON.stringify((await read()).objects))
    .toContain("protocolVersion");
  expect(JSON.stringify((await read()).objects)).not.toContain(secret);
  expect(JSON.stringify((await read()).objects)).not.toContain(
    "X-WA-Test-Secret",
  );
  await page.screenshot({
    path: artifactPath("http-local-and-shared-boundary.png"),
  });
});
