import assert from "node:assert/strict";
import { expect as base } from "@playwright/test";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { createHash } from "node:crypto";

const hash = (data) => createHash("sha256").update(data).digest("hex");
async function manuscript(title, rows) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  pdf.setAuthor("WorkAnything · Numerical Lab");
  const serif = await pdf.embedFont(StandardFonts.TimesRoman);
  const heading = await pdf.embedFont(StandardFonts.TimesRomanBold);
  const ink = rgb(0.09, 0.13, 0.21),
    accent = rgb(0.1, 0.31, 0.69);
  for (const [index, [topic, ...body]] of rows.entries()) {
    const p = pdf.addPage([560, 542]);
    const line = (text, x, y, size, font = serif, color = ink) =>
      p.drawText(text, { x, y, font, color, size });
    line("NUMERICAL METHODS   /   RESEARCH NOTE", 54, 490, 10, heading, accent);
    line(title, 54, 446, 27, heading);
    line(topic, 54, 411, 17, serif, accent);
    p.drawLine({
      start: { x: 54, y: 386 },
      end: { x: 506, y: 386 },
      color: rgb(0.8, 0.84, 0.89),
      thickness: 0.8,
    });
    body.forEach((label, i) => line(label, 54, 351 - i * 24, 14));
    line("WorkAnything     /     " + (index + 1), 54, 38, 11);
  }
  return {
    name: title + ".pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(await pdf.save()),
  };
}
export async function run(ctx) {
  const { add, button, shot, mark, reopen, read, focus, evidence } = ctx;
  const expect = base.configure({ timeout: 16000 });
  let page = ctx.page;
  const math = await add("math", "수학 · 연구");
  const body = () =>
    page.locator('[data-object-id="' + math.id + '"] .ade').first();
  const b = (name) => button(body(), name),
    f = (name) => body().getByLabel(name, { exact: true });
  const books = async () =>
    (await read()).objects.find((o) => o.id === math.id).data.ade.papers ?? [];
  await b("실험 기록 저장").click();
  const experiment = async () =>
    (await read()).objects.find(
      (o) => o.data.ade?.kind === "research-experiment",
    );
  await expect.poll(experiment).toBeTruthy();
  const record = await experiment();
  await f("수학 작업").selectOption("paper");
  const upload = (file) => f("논문 파일").setInputFiles(file);
  const a = await manuscript("Quadratic identities", [
    [
      "A one-dimensional family",
      "Consider the polynomial f(x) = ax^2 + bx + c.",
      "We vary one coefficient while holding the other two fixed.",
      "Samples can reveal a counterexample to a proposed inequality.",
    ],
    [
      "On numerical counterexamples",
      "Set a = 2, b = 0 and c = -1.",
      "At x = 0, f(0) = -1. Hence f is not everywhere nonnegative.",
      "A grid that omits zero may or may not reveal this sign change.",
      "See also the note on central differences.",
    ],
  ]);
  const second = await manuscript("Central differences", [
    [
      "Exact in real arithmetic",
      "For a quadratic and any h different from zero,",
      "(f(x+h) - f(x-h)) / (2h) = 2ax + b.",
      "Roundoff still affects finite precision arithmetic.",
    ],
  ]);
  await upload({ ...a, buffer: Buffer.from("not a PDF") });
  await expect(body().getByRole("alert")).toContainText("PDF 헤더");
  assert.equal((await books()).length, 0);
  await b("오류 닫기").click();
  await upload(a);
  const canvas = () => body().locator(".paper-page canvas");
  await expect(canvas()).toHaveAttribute(
    "aria-label",
    "Quadratic identities · 1쪽",
  );
  const hashes = [hash(await canvas().screenshot())];
  await f("PDF 본문").press("ArrowRight");
  await expect(canvas()).toHaveAttribute(
    "aria-label",
    "Quadratic identities · 2쪽",
  );
  hashes.push(hash(await canvas().screenshot()));
  assert.notEqual(hashes[0], hashes[1]);
  await body().locator(".paper-text>summary").click();
  await expect(body().locator(".paper-text pre")).toContainText("At x = 0");
  await body().locator(".paper-text>summary").click();
  await b("주석 작성").click();
  const pane = await canvas().boundingBox();
  await page.mouse.click(
    pane.x + pane.width * 0.46,
    pane.y + pane.height * 0.4,
  );
  const memo = "x = 0에서 음수가 된다";
  await f("새 주석").fill(memo);
  await f("새 주석").press("Control+Enter");
  await expect(f("주석 내용")).toHaveValue(memo);
  await b("PDF 확대").click();
  await expect
    .poll(async () => (await canvas().boundingBox()).width)
    .toBeGreaterThan(pane.width);
  await shot("research-paper");
  const first = (await books())[0];
  assert.equal(first.file.digest, hash(a.buffer));
  assert.equal(first.notes.length, 1);
  const note = first.notes[0];
  assert.equal(note.page, 2);
  assert.ok(Math.abs(note.x - 0.46) < 0.02 && Math.abs(note.y - 0.4) < 0.02);
  await upload(a);
  await expect(body().getByRole("alert")).toContainText("이미 읽고");
  await b("오류 닫기").click();
  await upload(second);
  await expect(canvas()).toHaveAttribute(
    "aria-label",
    "Central differences · 1쪽",
  );
  const next = (await books())[1];
  assert.equal(next.file.digest, hash(second.buffer));
  mark(
    "stored two original PDFs, invalid binary and duplicate rejected, rendered two distinct pages and matched extracted text, zoom and normalized page note",
  );
  await f("논문 선택").selectOption(first.id);
  await b("다음 쪽").click();
  await b("인용 그래프").click();
  await f("참고 논문 연결").selectOption(next.id);
  await f("연구 기록 연결").selectOption(record.id);
  await expect
    .poll(async () => (await books())[0].studies)
    .toEqual([record.id]);
  await expect
    .poll(async () => (await books())[0].citations)
    .toEqual([{ target: next.id, type: "cites", page: 2 }]);
  await expect(
    body().getByRole("group", { name: "인용 관계" }).getByRole("button"),
  ).toHaveCount(2);
  await shot("research-citations");
  await button(
    body().getByRole("group", { name: "인용 관계" }),
    second.name.slice(0, -4),
  ).click();
  await expect(f("논문 선택")).toHaveValue(next.id);
  await expect(body().getByText("이 논문을 참조한 자료")).toBeVisible();
  await b("논문 읽기").click();
  page = await reopen();
  await focus(math.id);
  await f("주석 목록").selectOption(note.id);
  await expect(canvas()).toHaveAttribute(
    "aria-label",
    "Quadratic identities · 2쪽",
  );
  await expect(f("주석 내용")).toHaveValue(memo);
  await expect(b("주석 " + memo)).toHaveAttribute("aria-pressed", "true");
  await b("전체 화면").click();
  await expect(body()).toHaveAttribute("data-zoom", "full");
  await shot("reader-highlight");
  await b("전체 화면 나가기").click();
  await b("인용 그래프").click();
  await b("인용 해제").click();
  await expect.poll(async () => (await books())[0].citations).toEqual([]);
  await button(page, "실행 취소").click();
  await expect.poll(async () => (await books())[0].citations.length).toBe(1);
  assert.equal((await books())[0].file.digest, hash(a.buffer));
  evidence.papers = {
    count: 2,
    first: first.file.digest,
    second: next.file.digest,
    pageImages: hashes,
    annotation: { x: note.x, y: note.y, page: note.page },
    citation: (await books())[0].citations[0],
  };
  mark(
    "citation source and reverse lookup, persisted study, .wa reopen page 2 and note, fullscreen, unlink and undo without changing original digest",
  );
}
