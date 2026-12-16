import { z } from "zod";
import type { DocumentSession } from "../../document";
import { assertExecution } from "../model";
import { allowedAsset, digestFile, reference } from "../assets";

const id = z.string().min(1).max(144);
export const annotation = z.object({
  id,
  page: z.number().int().positive(),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  note: z.string().trim().min(1).max(4000),
  actor: id,
});
export const relationNames = {
  cites: "인용",
  extends: "확장",
  questions: "반론",
  reproduces: "재현",
};
export const relation = z.object({
  target: id,
  type: z.enum(["cites", "extends", "questions", "reproduces"]),
  page: z.number().int().positive(),
});
export const paper = z.object({
  id,
  title: z.string().trim().min(1).max(220),
  author: z.string().max(320).default(""),
  doi: z.string().max(180).default(""),
  count: z.number().int().min(1).max(3500),
  file: z.object({
    url: z.string().max(2048),
    mime: z.string().max(160),
    bytes: z
      .number()
      .int()
      .positive()
      .max(32 * 1024 * 1024),
    digest: z.string().regex(/^[a-f0-9]{64}$/),
    name: z.string().max(280),
  }),
  notes: z.array(annotation).max(500),
  citations: z.array(relation).max(50),
  studies: z.array(id).max(48),
});
export const library = z
  .array(paper)
  .max(60)
  .refine((rows) => {
    const ids = new Set(rows.map((x) => x.id));
    return (
      rows.length === ids.size &&
      new Set(rows.map((x) => x.file.digest)).size === rows.length &&
      rows.every(
        (row) =>
          row.notes.every((n) => n.page <= row.count) &&
          new Set(row.notes.map((n) => n.id)).size === row.notes.length &&
          new Set(row.citations.map((c) => c.target)).size ===
            row.citations.length &&
          row.citations.every(
            (c) =>
              c.target !== row.id && ids.has(c.target) && c.page <= row.count,
          ) &&
          new Set(row.studies).size === row.studies.length,
      ) &&
      rows.reduce((sum, row) => sum + row.citations.length, 0) <= 300
    );
  });
export type Paper = z.infer<typeof paper>;
export type Note = z.infer<typeof annotation>;
export type Citation = z.infer<typeof relation>;
export async function openPdf(data: Uint8Array, signal: AbortSignal) {
  signal.throwIfAborted();
  if (!new TextDecoder().decode(data.slice(0, 7)).startsWith("%PDF-"))
    throw Error("PDF 헤더를 확인하세요.");
  const [pdf, worker] = await Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]);
  signal.throwIfAborted();
  pdf.GlobalWorkerOptions.workerSrc = worker.default;
  const base = "/pdfjs/" + pdf.version + "/";
  const task = pdf.getDocument({
    data,
    cMapUrl: base + "cmaps/",
    cMapPacked: true,
    standardFontDataUrl: base + "standard_fonts/",
    wasmUrl: base + "wasm/",
    iccUrl: base + "iccs/",
    enableXfa: false,
    stopAtErrors: true,
    maxImageSize: 32 * 1024 * 1024,
  });
  const dispose = () => {
    void task.destroy().catch(() => {});
  };
  signal.addEventListener("abort", dispose, { once: true });
  try {
    const doc = await task.promise;
    signal.throwIfAborted();
    if (doc.numPages > 3500) throw Error("논문은 3,500쪽까지 열 수 있습니다.");
    return doc;
  } catch (e) {
    signal.removeEventListener("abort", dispose);
    dispose();
    throw e;
  }
}
export async function readPaper(
  session: DocumentSession,
  entry: Paper,
  signal: AbortSignal,
) {
  const blob = await allowedAsset(session, entry.file.url, signal);
  signal.throwIfAborted();
  if (
    blob.size !== entry.file.bytes ||
    (await digestFile(blob)) !== entry.file.digest
  )
    throw Error("보관된 PDF가 바뀌었습니다. 원본을 확인하세요.");
  const pdf = await openPdf(new Uint8Array(await blob.arrayBuffer()), signal);
  if (pdf.numPages !== entry.count) throw Error("보관된 쪽 수가 바뀌었습니다.");
  return pdf;
}
function metadata(raw: unknown, limit: number) {
  return typeof raw === "string"
    ? raw.replace(/\s+/g, " ").trim().slice(0, limit)
    : "";
}
export async function importPaper(
  session: DocumentSession,
  object: string,
  project: string | undefined,
  blob: File,
  existing: Paper[],
  signal: AbortSignal,
) {
  assertExecution(session, object);
  if (
    blob.size > 32 * 1024 * 1024 ||
    blob.name.length > 280 ||
    !blob.name.toLowerCase().endsWith(".pdf")
  )
    throw Error("32 MiB 이하의 PDF 파일을 선택하세요.");
  const digest = await digestFile(blob);
  if (existing.some((x) => x.file.digest === digest))
    throw Error("이미 읽고 있는 논문입니다.");
  const temporary = new AbortController();
  const doc = await openPdf(
    new Uint8Array(await blob.arrayBuffer()),
    AbortSignal.any([temporary.signal, signal]),
  );
  try {
    const meta = (await doc.getMetadata()).info as {
      Title?: unknown;
      Author?: unknown;
    };
    const page = await doc.getPage(1);
    await page.getTextContent();
    const title =
      metadata(meta.Title, 220) ||
      blob.name.slice(0, -4).slice(0, 220) ||
      "PDF";
    signal.throwIfAborted();
    const file = await reference(session, object, project, blob, blob.name);
    signal.throwIfAborted();
    return paper.parse({
      id: crypto.randomUUID(),
      file,
      count: doc.numPages,
      title,
      author: metadata(meta.Author, 320),
      doi: "",
      notes: [],
      citations: [],
      studies: [],
    });
  } finally {
    temporary.abort();
  }
}
