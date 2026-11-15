import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { cropTools, openImageCrop, dragCropHandle } from "./imageCropControls";

test("자르기 초안 중 다른 참여자의 변경·잠금을 덮어쓰지 않는다", async ({
  page,
  request,
}) => {
  const account = async (name: string) =>
    await (
      await request.post("/api/register", {
        data: {
          name,
          email: `${name}-${randomUUID()}@crop.test`,
          password: "Crop-isolated-2026!",
        },
      })
    ).json();
  const owner = await account("crop-owner"),
    peer = await account("crop-peer");
  const headers = { Authorization: `Bearer ${owner.token}` };
  const { project } = await (
    await request.post("/api/projects", {
      headers,
      data: { title: "Crop conflict" },
    })
  ).json();
  const { canvas } = await (
    await request.post(`/api/projects/${project.id}/canvases`, {
      headers,
      data: { title: "Crop" },
    })
  ).json();
  await request.post(`/api/projects/${project.id}/members`, {
    headers,
    data: { email: peer.user.email, role: "editor" },
  });
  const { asset } = await (
    await request.post(`/api/projects/${project.id}/assets`, {
      headers,
      multipart: {
        file: {
          name: "pixel.png",
          mimeType: "image/png",
          buffer: Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
            "base64",
          ),
        },
      },
    })
  ).json();
  const id = randomUUID();
  const command = async (token: string, operations: unknown[]) => {
    const result = await request.post(`/api/canvases/${canvas.id}/commands`, {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        protocolVersion: 1,
        schemaVersion: 1,
        idempotencyKey: randomUUID(),
        operations,
      },
    });
    expect(result.ok(), await result.text()).toBe(true);
  };
  const peerData = async (patch: Record<string, unknown>) => {
    const snapshot = await (
      await request.get(`/api/canvases/${canvas.id}`, { headers })
    ).json();
    const data = snapshot.objects.find(
      (object: { id: string }) => object.id === id,
    ).data;
    await command(peer.token, [
      { type: "patch", id, changes: { data: { ...data, ...patch } } },
    ]);
  };
  await command(owner.token, [
    {
      type: "create",
      object: {
        id,
        kind: "image",
        title: "Conflict image",
        x: 80,
        y: 80,
        width: 300,
        height: 300,
        z: 1,
        color: "transparent",
        text: "",
        contentVersion: 1,
        data: { url: asset.url },
      },
    },
  ]);
  await page.goto(`/#canvas=${canvas.id}`);
  await page.evaluate(
    (auth) =>
      localStorage.setItem("workanything.auth.v1", JSON.stringify(auth)),
    owner,
  );
  await page.reload();
  await expect(page.locator(".save-status")).toHaveClass(/status-online/);
  await page.locator(`[data-object-id="${id}"]`).click();
  await page
    .getByRole("button", { name: "상세 속성 열기", exact: true })
    .click();
  let editor = await openImageCrop(page);
  await dragCropHandle(page, "e", { x: 0.5, y: 0.5 });
  const imageView = {
    namespace: "workanything.image-view.v1",
    sourceUrl: asset.url,
    sourceWidth: 1,
    sourceHeight: 1,
    crop: { x: 0.5, y: 0, width: 0.5, height: 1 },
  };
  await peerData({ imageView });
  await expect(cropTools(page).getByRole("alert")).toContainText(
    "다른 곳에서 변경",
  );
  await expect(
    cropTools(page).getByRole("button", { name: "적용", exact: true }),
  ).toBeDisabled();
  await cropTools(page)
    .getByRole("button", { name: "취소", exact: true })
    .click();
  await expect(
    page.locator(`[data-object-id="${id}"] svg[role=img]`),
  ).toHaveAttribute("viewBox", "0.5 0 0.5 1");
  editor = await openImageCrop(page);
  await command(peer.token, [{ type: "patch", id, changes: { x: 120 } }]);
  await expect(cropTools(page).getByRole("alert")).toContainText(
    "다른 곳에서 변경",
  );
  await expect(
    cropTools(page).getByRole("button", { name: "적용", exact: true }),
  ).toBeDisabled();
  await cropTools(page)
    .getByRole("button", { name: "취소", exact: true })
    .click();
  editor = await openImageCrop(page);
  await peerData({ locked: true });
  await expect(
    cropTools(page).getByRole("button", { name: "적용", exact: true }),
  ).toBeDisabled();
  await expect(cropTools(page).getByRole("status")).toContainText("읽기 전용");
  await cropTools(page)
    .getByRole("button", { name: "취소", exact: true })
    .click();
});
