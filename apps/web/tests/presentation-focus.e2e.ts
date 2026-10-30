import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { PDFDocument } from "pdf-lib";
import { unzipSync } from "fflate";
import { artifactPath } from "./artifacts";

const surface = (page: Page) =>
  page.getByRole("region", { name: "편집 캔버스", exact: true });
const config = (page: Page) =>
  page.locator(".presentation-config:popover-open");
async function start(page: Page) {
  await page.goto("/");
  await page
    .getByRole("button", { name: "빈 캔버스로 시작", exact: true })
    .click();
  await expect(surface(page)).toBeVisible();
}
async function configure(page: Page) {
  await page.getByRole("button", { name: "보기", exact: true }).click();
  await page.getByRole("button", { name: "발표 구성", exact: true }).click();
  await expect(config(page)).toBeVisible();
}
async function addArea(page: Page, title: string, width: number) {
  await page
    .getByRole("button", { name: "오브젝트 더 보기", exact: true })
    .click();
  await page
    .getByRole("textbox", { name: "추가할 오브젝트 검색" })
    .fill("섹션");
  await page
    .getByRole("region", { name: "오브젝트 더 보기", exact: true })
    .getByRole("button", { name: "섹션", exact: true })
    .click();
  await page
    .getByRole("button", { name: "상세 속성 열기", exact: true })
    .click();
  await page.getByLabel("오브젝트 이름", { exact: true }).fill(title);
  await page.locator(".inspector-placement > summary").click();
  const size = page.getByRole("spinbutton", { name: "너비", exact: true });
  await size.fill(String(width));
  await size.press("Tab");
  await page.getByRole("button", { name: "보기", exact: true }).click();
  await page
    .getByRole("button", { name: "캔버스에 집중", exact: true })
    .click();
}
async function exportDialog(page: Page) {
  await page.getByRole("button", { name: "문서 메뉴", exact: true }).click();
  await page
    .getByRole("button", { name: "가져오기/내보내기", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "문서 입출력", exact: true });
  await dialog.getByLabel("출력 형식", { exact: true }).selectOption("pdf");
  await dialog.getByLabel("대상", { exact: true }).selectOption("presentation");
  return dialog;
}
async function download(page: Page, name: string) {
  const waiting = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "파일 내보내기", exact: true })
    .click();
  const file = await waiting;
  const path = artifactPath(name);
  await file.saveAs(path);
  return readFile(path);
}

test("빈 발표 버튼은 팝업 없이 이유만 제공하고 구성에서 영역을 추가한다", async ({
  page,
}) => {
  await start(page);
  const present = page.getByRole("button", { name: "발표 시작", exact: true });
  await expect(present).toBeDisabled();
  await expect(present).toHaveAttribute("title", "발표할 화면 없음");
  await expect(config(page)).toHaveCount(0);
  await configure(page);
  await expect(
    config(page).getByText("발표할 화면이 없습니다.", { exact: true }),
  ).toBeVisible();
  await expect(config(page).getByText(/PDF|ZIP|최상위|실행 취소/)).toHaveCount(
    0,
  );
  await expect(
    config(page).getByRole("button", { name: "선택한 화면 발표", exact: true }),
  ).toHaveCount(0);
  await config(page)
    .getByRole("button", { name: "발표 영역 추가", exact: true })
    .click();
  await expect(config(page)).toHaveCount(0);
  await expect(present).toBeEnabled();
  await present.click();
  await expect(page.getByRole("region", { name: "프레임 발표" })).toBeVisible();
  await page.getByRole("button", { name: "발표 종료", exact: true }).click();
  await expect(present).toBeFocused();
  await surface(page).press("ControlOrMeta+z");
  await expect(present).toBeDisabled();
});

test("발표는 바로 시작하고 선택·순서는 구성에서만 바꾼다", async ({ page }) => {
  await start(page);
  await addArea(page, "A", 240);
  await addArea(page, "B", 480);
  await configure(page);
  await config(page)
    .getByRole("button", { name: "B 위로", exact: true })
    .click();
  await expect(config(page).locator(".presentation-frame-name")).toHaveText([
    "B",
    "A",
  ]);
  await config(page).getByLabel("A 발표 선택", { exact: true }).uncheck();
  await config(page)
    .getByRole("button", { name: "발표 구성 닫기", exact: true })
    .click();
  await page.getByRole("button", { name: "발표 시작", exact: true }).click();
  const stage = page.getByRole("region", { name: "프레임 발표" });
  await expect(stage.locator("header strong")).toHaveText("B");
  await expect(stage.locator("header")).toContainText("1 / 1");
  await expect(
    stage.getByRole("button", { name: "이전 슬라이드", exact: true }),
  ).toHaveCount(0);
  await expect(
    stage.getByRole("button", { name: "다음 슬라이드", exact: true }),
  ).toHaveCount(0);
  await expect(config(page)).toHaveCount(0);
  await page.getByRole("button", { name: "발표 종료", exact: true }).click();
  await configure(page);
  await config(page).getByLabel("B 발표 선택", { exact: true }).uncheck();
  await config(page)
    .getByRole("button", { name: "발표 구성 닫기", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "발표 시작", exact: true }),
  ).toBeDisabled();
});

test("PDF는 내보내기에서 실제 순서·선택과 단일 PDF/ZIP을 보존한다", async ({
  page,
}) => {
  test.setTimeout(120000);
  await start(page);
  await addArea(page, "A", 240);
  await addArea(page, "B", 480);
  await configure(page);
  await config(page)
    .getByRole("button", { name: "B 위로", exact: true })
    .click();
  await config(page).getByLabel("A 발표 선택", { exact: true }).uncheck();
  await config(page)
    .getByRole("button", { name: "발표 구성 닫기", exact: true })
    .click();
  let dialog = await exportDialog(page);
  const single = await PDFDocument.load(
    await download(page, "selected-slide.pdf"),
  );
  expect(single.getPageCount()).toBe(1);
  await dialog.getByRole("button", { name: "닫기", exact: true }).click();
  await configure(page);
  await config(page).getByLabel("A 발표 선택", { exact: true }).check();
  await config(page)
    .getByRole("button", { name: "발표 구성 닫기", exact: true })
    .click();
  dialog = await exportDialog(page);
  const all = await PDFDocument.load(
    await download(page, "ordered-slides.pdf"),
  );
  expect(all.getPageCount()).toBe(2);
  expect(all.getPage(0).getWidth()).toBeGreaterThan(all.getPage(1).getWidth());
  await dialog.getByLabel("화면별 PDF를 ZIP으로 저장", { exact: true }).check();
  const files = unzipSync(await download(page, "ordered-slides.zip"));
  expect(Object.keys(files).sort()).toEqual(["001-B.pdf", "002-A.pdf"]);
  for (const bytes of Object.values(files))
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
  await dialog.getByLabel("출력 형식", { exact: true }).selectOption("png");
  await expect(dialog.getByLabel("대상", { exact: true })).not.toHaveValue(
    "presentation",
  );
  await expect(dialog.getByText(/PDF는 렌더링한 이미지/)).toHaveCount(0);
});

test("모바일에서도 구성은 보기 메뉴에서 열고 화면 안에 표시한다", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await start(page);
  await configure(page);
  let box = (await config(page).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await page.keyboard.press("Escape");
  await expect(config(page)).toHaveCount(0);
  await configure(page);
  await config(page)
    .getByRole("button", { name: "발표 영역 추가", exact: true })
    .click();
  await configure(page);
  box = (await config(page).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await expect(config(page).getByText(/PDF|ZIP/)).toHaveCount(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
  ).toBe(false);
});
