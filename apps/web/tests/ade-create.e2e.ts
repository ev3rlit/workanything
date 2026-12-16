import { test, expect, type Page } from "@playwright/test";
import { startPersonalCanvas } from "./personal-project";
import { attemptArtifact } from "./artifacts";
const surface = (p: Page) => p.getByTestId("canvas-surface");
const prompt = (p: Page) =>
  p.getByRole("combobox", { name: "오브젝트 만들기" });
const objects = (p: Page) =>
  surface(p).locator(".canvas-object[data-object-id]");
async function start(p: Page) {
  await p.goto("/");
  await startPersonalCanvas(p);
  await expect(surface(p)).toBeVisible();
}
async function create(p: Page, text: string, x: number, y: number) {
  await surface(p).dblclick({ position: { x, y } });
  await expect(prompt(p)).toBeFocused({ timeout: 3200 });
  await prompt(p).fill(text);
  await prompt(p).press("Enter");
  await expect(prompt(p)).toHaveCount(0);
}
test.use({
  viewport: { width: 1440, height: 900 },
  // Chromium shares its video stream with trace screenshots. Tracing limits
  // the captured viewport to 800 px, even in a full resolution recording.
  trace: process.env.WA_ADE_CAPTURE === "1" ? "off" : "retain-on-failure",
});
test("빈 곳에서 식, 범위, 숫자, 색을 만들고 직접 조작", async ({ page: p }) => {
  await start(p);
  await create(p, "0..100", 260, 214);
  const range = p.locator("[data-ade=parameter] input[type=range]");
  await expect(range).toHaveValue("50");
  const box = (await surface(p).boundingBox())!;
  const b = (await range.boundingBox())!;
  expect(Math.abs(b.x + b.width / 2 - box.x - 260)).toBeLessThan(18);
  await create(p, "42", 250, 528);
  const n = p.getByRole("slider", { name: "숫자" });
  await expect(n).toHaveAttribute("aria-valuenow", "42");
  const rect = (await n.boundingBox())!;
  await p.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await p.mouse.down();
  await p.mouse.move(rect.x + rect.width / 2 + 68, rect.y + rect.height / 2, {
    steps: 6,
  });
  await expect(n).not.toHaveAttribute("aria-valuenow", "42");
  await p.keyboard.press("Escape");
  await p.mouse.up();
  await expect(n).toHaveAttribute("aria-valuenow", "42");
  await n.focus();
  await n.press("ArrowRight");
  await expect(n).toHaveAttribute("aria-valuenow", "43");
  await surface(p).focus();
  await p.keyboard.press("Control+z");
  await expect(n).toHaveAttribute("aria-valuenow", "42");
  await create(p, "sin(x)", 615, 218);
  await expect(p.locator(".signal-function .katex")).toBeVisible();
  await create(p, "y = x²", 1015, 430);
  await expect(p.getByRole("img", { name: /201개 값/ })).toBeVisible();
  await create(p, "#FF5533", 604, 524);
  await expect(p.getByTestId("object-shape")).toHaveCSS(
    "background-color",
    "rgb(255, 85, 51)",
  );
  await surface(p).click({ position: { x: 822, y: 682 } });
  await p.screenshot({ path: attemptArtifact("canvas-created.png") });
  await expect(objects(p)).toHaveCount(5);
  await p.keyboard.press("Control+z");
  await expect(objects(p)).toHaveCount(4);
});
test("열린 위치, 빠른 검색, 오류 취소와 기존 더블클릭", async ({ page: p }) => {
  await start(p);
  const box = (await surface(p).boundingBox())!;
  await surface(p).dblclick({
    position: { x: box.width - 23, y: box.height - 100 },
  });
  await expect(prompt(p)).toBeFocused({ timeout: 3200 });
  await prompt(p).fill("원");
  await expect(
    p.getByRole("option", { name: "원", exact: true }),
  ).toBeInViewport();
  await p.screenshot({ path: attemptArtifact("canvas-find.png") });
  await prompt(p).press("Enter");
  await expect(p.getByTestId("object-shape")).toHaveCSS("border-radius", "50%");
  await surface(p).dblclick({ position: { x: 365, y: 242 } });
  await prompt(p).fill("y = x +");
  await prompt(p).press("Enter");
  await expect(p.getByRole("alert")).toBeVisible();
  await prompt(p).press("Escape");
  await expect(objects(p)).toHaveCount(1);
  await create(p, "슬라이더", 390, 300);
  await expect(p.locator(".signal-control input")).toBeVisible();
  await p.locator(".signal-control input").dblclick();
  await expect(prompt(p)).toHaveCount(0);
  await expect(objects(p)).toHaveCount(2);
});

async function paste(p: Page, text?: string) {
  await surface(p).focus();
  await surface(p).evaluate(async (node, t) => {
    const data = new DataTransfer();
    if (t) data.setData("text/plain", t);
    else {
      const art = document.createElement("canvas");
      art.width = 100;
      art.height = 64;
      const ctx = art.getContext("2d")!;
      ctx.fillStyle = "#334cee";
      ctx.arc(50, 32, 25, 0, Math.PI * 2);
      ctx.fill();
      const png = await new Promise<Blob>((r) => art.toBlob((b) => r(b!)));
      data.items.add(new File([png], "circle.png", { type: "image/png" }));
    }
    node.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, text);
}
test("붙여넣은 표, TS, PNG와 웹 주소를 저장하되 실행하지 않는다", async ({
  page: p,
}) => {
  await start(p);
  const title = await p.locator(".canvas-title > span").innerText();
  let external = 0;
  await p.route("https://example.org/**", (route) => {
    external++;
    return route.abort();
  });
  await paste(p, "id,hp,atk\nkeeper,1200,150\necho,980,162");
  await expect(p.getByRole("cell", { name: "1200" })).toBeVisible();
  await expect(
    surface(p).locator(".object-table .object-body button"),
  ).toHaveCount(0);
  await paste(p, "const value: number = 42;\nthrow Error('demo-only-code');");
  await expect(p.getByTestId("object-code")).toContainText("demo-only-code");
  await paste(p);
  await expect(p.getByTestId("object-image").locator("img")).toBeVisible();
  await paste(p, "https://example.org/guide");
  await expect(p.getByTestId("object-browser")).toContainText("example.org");
  await expect(objects(p)).toHaveCount(4);
  expect(external).toBe(0);
  await p.getByRole("button", { name: "문서함으로", exact: true }).click();
  await p
    .locator(".personal-recent-grid")
    .getByRole("button", { name: new RegExp(title) })
    .click();
  await expect(objects(p)).toHaveCount(4);
  await expect(p.getByTestId("object-image").locator("img")).toBeVisible();
  expect(external).toBe(0);
});
test("작은 화면에서 IME 확정과 키보드 접근, 선택 위치", async ({ page: p }) => {
  await p.setViewportSize({ width: 390, height: 844 });
  await start(p);
  await surface(p).focus();
  await p.keyboard.press("Enter");
  await expect(prompt(p)).toBeFocused();
  await prompt(p).fill("원");
  await prompt(p).dispatchEvent("keydown", {
    bubbles: true,
    key: "Enter",
    isComposing: true,
  });
  await expect(prompt(p)).toBeFocused();
  await expect(objects(p)).toHaveCount(0);
  await expect(
    p.getByRole("option", { name: "원", exact: true }),
  ).toBeInViewport();
  await prompt(p).press("Escape");
  await expect(surface(p)).toBeFocused();
  await create(p, "7", 126, 545);
  await expect(p.getByRole("slider", { name: "숫자" })).toBeInViewport();
});
test("코드와 표를 확대해도 위치·편집 내용과 카메라가 유지된다", async ({
  page: p,
}) => {
  await start(p);
  await paste(p, "const value: number = 24;");
  const code = p.getByTestId("object-code");
  await expect(code).toContainText("value");
  const before = await code.boundingBox();
  const camera = () =>
    p.locator(".canvas-world").evaluate((el) => getComputedStyle(el).transform);
  const original = await camera();
  await code.click({ position: { x: 36, y: 88 } });
  await p
    .getByRole("button", { name: "전체 화면", exact: true })
    .click({ timeout: 2800 });
  await expect(code.locator(".object-body:popover-open")).toBeVisible();
  await expect
    .poll(async () => code.locator(".object-body").boundingBox())
    .toEqual({ x: 0, y: 0, width: 1440, height: 900 });
  const editor = code.locator(".cm-content");
  await expect(editor).toBeFocused();
  await editor.press("Control+End");
  await editor.press("Enter");
  await p.keyboard.insertText("const d = value * 2;");
  await p.keyboard.press("Escape");
  await expect(code.locator(".object-body:popover-open")).toHaveCount(0);
  await expect(code).toContainText("const d = value");
  expect(await camera()).toBe(original);
  expect(await code.boundingBox()).toEqual(before);
  await paste(p, "name,hp\nleaf,45");
  const table = p.getByTestId("object-table");
  await table.hover();
  await table.getByRole("button", { name: "표 이동" }).click();
  await p.getByRole("button", { name: "전체 화면", exact: true }).click();
  await expect(table.locator(".object-body:popover-open")).toBeVisible();
  await table.getByLabel(/^셀 /).last().fill("65");
  await p
    .getByRole("button", { name: "전체 화면 나가기", exact: true })
    .click();
  await expect(table.getByRole("cell", { name: "65" })).toBeVisible();
});
async function pointerDrag(
  p: Page,
  handle: import("@playwright/test").Locator,
  dx: number,
) {
  const box = (await handle.boundingBox())!;
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await p.mouse.move(x, y);
  await p.mouse.down();
  await p.mouse.move(x + dx, y, { steps: 9 });
}
test("평면도에서 바로 벽을 움직이고 취소·실행 취소한다", async ({
  page: p,
}) => {
  await start(p);
  await create(p, "평면도", 620, 398);
  const object = p.locator('.canvas-object[data-ade="architecture"]');
  const wall = object.locator('[data-floor-handle][data-axis="x"]').first();
  await expect(wall).toBeVisible();
  await p.keyboard.press("Escape");
  await expect(object).not.toHaveClass(/editing/);
  await surface(p).click({ position: { x: 156, y: 136 } });
  await expect(wall).toBeVisible();
  const drawing = object.getByRole("group", { name: "평면도", exact: true });
  const room = drawing.getByRole("img", {
    name: "작업실 35.2 m²",
    exact: true,
  });
  await expect(room).toBeVisible();
  await expect(drawing.getByRole("img")).toHaveCount(3);
  await expect(drawing.getByRole("button")).toHaveCount(0);
  const initial = await wall.getAttribute("aria-valuenow");
  const box = await object.boundingBox();
  await pointerDrag(p, wall, 29);
  await expect(wall).not.toHaveAttribute("aria-valuenow", initial!);
  await expect(room).toHaveCount(0);
  await p.keyboard.press("Escape");
  await p.mouse.up();
  await expect(wall).toHaveAttribute("aria-valuenow", initial!);
  await pointerDrag(p, wall, -24);
  await p.mouse.up();
  await expect(wall).not.toHaveAttribute("aria-valuenow", initial!);
  expect(await object.boundingBox()).toEqual(box);
  await surface(p).focus();
  await p.keyboard.press("Control+z");
  await expect(wall).toHaveAttribute("aria-valuenow", initial!);
  await expect(room).toBeVisible();
  await room.dblclick({ position: { x: 18, y: 18 } });
  const editRoom = drawing.getByRole("button", {
    name: "작업실 35.2 m²",
    exact: true,
  });
  await expect(editRoom).toBeVisible();
  await editRoom.press("Enter");
  await expect(editRoom).toHaveAttribute("aria-pressed", "true");
  await expect(object.getByLabel("방 이름", { exact: true })).toHaveValue(
    "작업실",
  );
  await p.keyboard.press("Escape");
  await expect(room).toBeVisible();
});

test("3D 모델의 시점만 직접 회전하고 Esc로 복원한다", async ({ page: p }) => {
  await start(p);
  await p.emulateMedia({ reducedMotion: "reduce" });
  await create(p, "3D", 610, 349);
  const object = p.locator('.canvas-object[data-ade="model"]');
  await object
    .getByRole("button", { name: "예제로 시작" })
    .click({ timeout: 5500 });
  const view = object.locator("canvas[data-ready=true]").first();
  await expect(view).toBeVisible({ timeout: 14000 });
  await p.keyboard.press("Escape");
  await expect(object).not.toHaveClass(/editing/);
  await surface(p).click({ position: { x: 157, y: 138 } });
  const initial = await view.getAttribute("data-angle");
  const box = await object.boundingBox();
  await pointerDrag(p, view, 72);
  await expect(view).not.toHaveAttribute("data-angle", initial!);
  await p.keyboard.press("Escape");
  await p.mouse.up();
  await expect(view).toHaveAttribute("data-angle", initial!, { timeout: 2700 });
  await pointerDrag(p, view, -90);
  await p.mouse.up();
  await expect(view).not.toHaveAttribute("data-angle", initial!);
  expect(await object.boundingBox()).toEqual(box);
  await expect(object).not.toHaveClass(/editing|selected/);
  await p.screenshot({ path: attemptArtifact("model-rotate.png") });
});
test("떠 있는 설정에서 값과 범위를 한 번에 검증하고 되돌린다", async ({
  page: p,
}) => {
  await start(p);
  await create(p, "0..100", 637, 387);
  const obj = p.locator(".canvas-object[data-ade=parameter]");
  const slider = obj.getByRole("slider");
  await obj.hover();
  await obj.getByRole("button", { name: "슬라이더 이동" }).click();
  const menu = p.getByRole("button", { name: "값과 범위", exact: true });
  await menu.click({ timeout: 2800 });
  const form = p.getByRole("region", { name: "값과 범위" });
  const value = form.getByRole("spinbutton", { name: "값", exact: true });
  await expect(value).toBeFocused();
  await value.fill("142");
  await value.press("Enter");
  await expect(form.getByRole("alert")).toBeVisible();
  await expect(slider).toHaveValue("50");
  await form.getByLabel("최댓값").fill("180");
  await form.getByLabel("단위").fill("Hz");
  await p.screenshot({ path: attemptArtifact("slider-settings.png") });
  await form.getByRole("button", { name: "적용" }).click();
  await expect(slider).toHaveValue("142");
  await expect(slider).toHaveAttribute("aria-valuetext", "142 Hz");
  await expect(obj).not.toHaveClass(/editing/);
  await menu.click();
  await value.fill("151");
  await value.press("Escape");
  await expect(form).toBeHidden();
  await expect(slider).toHaveValue("142");
  await menu.click();
  await expect(value).toHaveValue("142");
  await value.press("Escape");
  await surface(p).focus();
  await p.keyboard.press("Control+z");
  await expect(slider).toHaveValue("50");
  await expect(slider).toHaveAttribute("max", "100");
});
test("빈 캔버스에서 슬라이더와 그래프를 만들고 포트로 연결해 연속 조절", async ({
  page: p,
}) => {
  const capture = process.env.WA_ADE_CAPTURE === "1";
  await start(p);
  const root = surface(p);
  const pause = async (ms: number) => {
    if (capture) await p.waitForTimeout(ms);
  };
  const input = async (s: string, x: number, y: number) => {
    await root.dblclick({ position: { x, y } });
    await expect(prompt(p)).toBeFocused();
    await pause(270);
    await prompt(p).pressSequentially(s, { delay: capture ? 94 : 0 });
    await pause(450);
    await prompt(p).press("Enter");
    await expect(prompt(p)).toHaveCount(0);
    await pause(420);
  };
  if (capture) {
    await p.screencast.start({
      path: attemptArtifact("connect.webm"),
      size: { width: 1440, height: 900 },
      fps: 60,
      quality: 95,
    });
    await p.screencast.showActions({
      cursor: "pointer",
      duration: 270,
      style: { title: "display:none" },
    });
  }
  try {
    await pause(360);
    await input("0.5..4", 393, 365);
    const knob = p.getByRole("slider", { name: "슬라이더", exact: true });
    await expect(knob).toHaveValue("2.25");
    await input("y = sin(a*x)", 938, 365);
    const graph = p.locator(".signal-function"),
      path = graph.locator(".signal-plot path").last();
    await expect(path).toBeVisible();
    const unlinked = await path.getAttribute("d");
    await knob.hover();
    const port = p.getByRole("button", { name: "출력 연결", exact: true });
    await expect(port).toBeVisible();
    await pause(380);
    const b = (await port.boundingBox())!,
      tg = (await graph.boundingBox())!;
    await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
    await p.mouse.down();
    await p.mouse.move(tg.x + 16, tg.y + tg.height / 2, {
      steps: capture ? 60 : 14,
    });
    await pause(260);
    await p.mouse.up();
    const a = p
      .locator(".ade-drop-menu:popover-open")
      .getByRole("button", { name: /→ a$/ });
    await expect(a).toBeVisible({ timeout: 3400 });
    await pause(560);
    await a.click();
    await expect(p.locator("g[data-channel]")).toHaveCount(1);
    await expect(graph.locator(".signal-arg")).toContainText("2.25");
    await expect(path).not.toHaveAttribute("d", unlinked!);
    const coupled = await path.getAttribute("d");
    await root.click({ position: { x: 681, y: 161 } });
    await p.getByRole("button", { name: "보기", exact: true }).click();
    await p.getByRole("button", { name: "도구 숨기기", exact: true }).click();
    await pause(480);
    const bar = (await knob.boundingBox())!;
    const move = (fraction: number, steps: number) =>
      p.mouse.move(bar.x + bar.width * fraction, bar.y + bar.height / 2, {
        steps,
      });
    await move(0.5, 10);
    await p.mouse.down();
    for (const fraction of [0.96, 0.04, 0.76]) {
      await move(fraction, capture ? 96 : 14);
      await expect(graph.locator(".signal-arg")).toContainText(
        await knob.inputValue(),
      );
      await expect(path).not.toHaveAttribute("d", coupled!);
    }
    await p.mouse.up();
    await pause(350);
    await p.mouse.move(770, 170, { steps: 18 });
    await pause(620);
    await p.screenshot({ path: attemptArtifact("from-blank.png") });
    await root.focus();
    await p.keyboard.press("ControlOrMeta+z");
    await expect(knob).toHaveValue("2.25");
    await expect(path).toHaveAttribute("d", coupled!);
    await pause(520);
    await p.keyboard.press("ControlOrMeta+z");
    await expect(p.locator("g[data-channel]")).toHaveCount(0);
    await expect(path).toHaveAttribute("d", unlinked!);
  } finally {
    if (capture) {
      await p.screencast.hideActions();
      await p.screencast.stop();
    }
  }
});
