import { useState, useEffect, useRef } from "react";
import { Download, Upload, AlertCircle } from "lucide-react";
import type { CanvasObject, DocumentSession } from "./document";
import { api } from "./api";
import { cssAssetReferences } from "./cssAssets";
import { selectedSlides } from "./teamModel";
import { slidesPdf } from "./presentation";
import {
  applyImported,
  bounds,
  exportHtml,
  exportRaster,
  importFigma,
  importHtml,
  mapStrings,
  portableBundle,
  readBundle,
  selectedObjects,
  uploadAsset,
  validateImport,
  zipFiles,
  TRANSFER_LIMIT,
  type TransferReport,
} from "./importExport";
import "./transfer.css";

export default function TransferPanel({
  session,
  objects,
  selected,
  projectId,
  title,
  presentationSelection = null,
}: {
  session: DocumentSession;
  objects: CanvasObject[];
  selected: string[];
  projectId: string;
  title: string;
  presentationSelection?: string[] | null;
}) {
  const [tab, setTab] = useState<"import" | "export">("export"),
    [format, setFormat] = useState("bundle"),
    [scope, setScope] = useState(selected.length ? "selected" : "all"),
    [scale, setScale] = useState(1),
    [separate, setSeparate] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [report, setReport] = useState<TransferReport | null>(null),
    [messages, setMessages] = useState<string[]>([]),
    [url, setUrl] = useState(""),
    [selector, setSelector] = useState("body"),
    [html, setHtml] = useState(""),
    [files, setFiles] = useState<File[]>([]),
    [assetFiles, setAssetFiles] = useState<File[]>([]);
  const [prepared, setPrepared] = useState<{
    url: string;
    name: string;
    bytes: number;
    createdAt: string;
  } | null>(null);
  const preparedUrl = useRef<string | null>(null),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (preparedUrl.current) URL.revokeObjectURL(preparedUrl.current);
    };
  }, []);
  const downloadFile = (content: BlobPart, name: string, type: string) => {
    if (!alive.current)
      throw Error("입출력 창을 닫아 파일 요청을 취소했습니다.");
    const blob = new Blob([content], { type });
    if (blob.size > TRANSFER_LIMIT)
      throw Error(
        "내보내기 파일은 64MiB까지 만들 수 있습니다. 선택 범위를 나눠주세요.",
      );
    const url = URL.createObjectURL(blob);
    if (preparedUrl.current) URL.revokeObjectURL(preparedUrl.current);
    preparedUrl.current = url;
    setPrepared({
      url,
      name,
      bytes: blob.size,
      createdAt: new Date().toLocaleTimeString("ko"),
    });
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
  };
  const context = { session, projectId, title };
  const presentationFrames = selectedSlides(objects, presentationSelection);
  async function action(fn: () => Promise<void>) {
    setError("");
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function doExport() {
    if (format === "pdf" && scope === "presentation") {
      const result = await slidesPdf(
        presentationFrames,
        session,
        projectId,
        title,
        separate,
        scale,
      );
      downloadFile(
        result.file.bytes as Uint8Array<ArrayBuffer>,
        result.file.name,
        result.file.type,
      );
      setMessages(result.warnings);
      return;
    }
    const chosen = selectedObjects(
      objects,
      scope === "selected" ? selected : [],
    );
    if (!chosen.length) throw new Error("내보낼 오브젝트를 선택하세요.");
    if (format === "bundle") {
      downloadFile(
        (await portableBundle(chosen, context)) as Uint8Array<ArrayBuffer>,
        `${title}.wa.zip`,
        "application/zip",
      );
      setMessages([
        "문서 JSON, 원본 CRDT 이력, 첨부 자산과 SHA-256 manifest의 다운로드를 요청했습니다.",
      ]);
    } else if (format === "json") {
      downloadFile(
        JSON.stringify({ schemaVersion: 1, title, objects: chosen }, null, 2),
        `${title}.wa.json`,
        "application/json",
      );
      setMessages([
        "JSON은 조회·복사용 형식입니다. 오프라인 병합 이력과 첨부 파일은 Bundle을 사용하세요.",
      ]);
    } else if (format === "html" || format === "tailwind") {
      const result = await exportHtml(chosen, context, format === "tailwind");
      downloadFile(result.html, `${title}.html`, "text/html");
      setMessages([
        ...result.warnings,
        "실행 JavaScript 없이 독립 HTML 문서를 만들었습니다. 서버 첨부는 내장 data URI로 보존합니다.",
      ]);
    } else {
      const result = await exportRaster(
        chosen,
        context,
        format as "png" | "jpeg" | "webp" | "pdf",
        scale,
        separate,
      );
      if (result.files.length === 1) {
        const f = result.files[0];
        downloadFile(f.bytes as Uint8Array<ArrayBuffer>, f.name, f.type);
      } else
        downloadFile(
          zipFiles(result.files) as Uint8Array<ArrayBuffer>,
          `${title}-${format}.zip`,
          "application/zip",
        );
      setMessages(
        result.warnings.length
          ? result.warnings
          : [`${result.files.length}개 파일의 다운로드를 요청했습니다.`],
      );
    }
  }
  async function inspectFiles() {
    const file = files[0];
    if (!file) throw new Error("파일을 선택하세요.");
    if (file.size > 64 * 1024 * 1024)
      throw new Error("파일은 최대 64MiB입니다.");
    if (/\.fig$/i.test(file.name))
      throw new Error(
        ".fig 바이너리는 변환하지 않습니다. Figma REST 파일 또는 선택 레이어 JSON을 사용하세요.",
      );
    if (/\.zip$/i.test(file.name))
      setReport(
        await readBundle(new Uint8Array(await file.arrayBuffer()), context),
      );
    else if (/\.(html?|svg)$/i.test(file.name)) {
      const body = await file.text();
      setReport(
        await importHtml(
          /\.svg$/i.test(file.name) ? `<body>${body}</body>` : body,
          file.webkitRelativePath || file.name,
          /\.svg$/i.test(file.name) ? "svg" : selector,
          [...files.slice(1), ...assetFiles],
        ),
      );
    } else if (
      file.type.startsWith("image/") ||
      /\.(png|jpe?g|webp)$/i.test(file.name)
    ) {
      const bitmap = await createImageBitmap(file),
        asset = await uploadAsset(file, file.name, context);
      const o: CanvasObject = {
        id: crypto.randomUUID(),
        kind: "image",
        title: file.name,
        x: 80,
        y: 80,
        width: bitmap.width,
        height: bitmap.height,
        z: 0,
        color: "transparent",
        text: "",
        data: { url: asset, alt: file.name },
        contentVersion: 1,
      };
      bitmap.close();
      setReport({ objects: [o], source: file.name, warnings: [] });
    } else {
      const value = JSON.parse(await file.text());
      if (value.schemaVersion !== undefined && value.schemaVersion !== 1)
        throw new Error("지원하지 않는 스키마 버전입니다. 원본을 보존하세요.");
      setReport(
        value.objects
          ? {
              objects: validateImport(value.objects),
              source: file.name,
              warnings: [],
            }
          : importFigma(value),
      );
    }
  }
  async function importUrl() {
    const response = await api<{
      html: string;
      url: string;
      warnings: string[];
    }>(
      `/canvases/${session.canvasId}/runtime/html`,
      session.auth.token,
      "POST",
      { url },
    );
    const result = await importHtml(response.html, response.url, selector);
    setReport({
      ...result,
      warnings: [...response.warnings, ...result.warnings],
    });
  }
  async function apply() {
    if (!report) return;
    const prepared = await Promise.all(
      report.objects.map((object) => session.prepareImage(object)),
    );
    const replacements = new Map<string, string>();
    mapStrings(prepared, (s) => {
      if (s.startsWith("data:image/")) replacements.set(s, "");
      for (const resource of report.resources ?? [])
        if (s.includes(resource.url)) replacements.set(resource.url, "");
      return s;
    });
    for (const [source] of replacements) {
      const blob = await (await fetch(source)).blob();
      replacements.set(
        source,
        await uploadAsset(
          blob,
          report.resources?.find((resource) => resource.url === source)
            ?.filename ?? "imported-image",
          context,
        ),
      );
    }
    const values = mapStrings(prepared, (s) => {
      for (const [source, target] of replacements)
        s = s.replaceAll(source, target);
      return s;
    }) as CanvasObject[];
    for (const object of values) {
      const format = (
        object.data.importSource as { format?: string } | undefined
      )?.format;
      if (format !== "html-static" && format !== "svg-subpath") continue;
      const refs = new Set<string>();
      mapStrings(object, (value) => {
        if (/^\/api\/assets\/[a-zA-Z0-9-]+$/.test(value)) refs.add(value);
        for (const ref of cssAssetReferences(value)) refs.add(ref);
        return value;
      });
      if (refs.size)
        object.data.importAssets = {
          namespace: "workanything.import-assets.v1",
          refs: [...refs],
        };
    }
    await applyImported(session, values);
    setMessages([
      `${values.length}개 오브젝트를 캔버스에 추가했습니다. 서버 저장 상태를 확인하세요.`,
    ]);
    setReport(null);
  }
  return (
    <section className="transfer-panel" aria-label="가져오기와 내보내기">
      <nav aria-label="입출력 모드">
        <button
          aria-pressed={tab === "import"}
          onClick={() => setTab("import")}
        >
          <Upload size={16} />
          가져오기
        </button>
        <button
          aria-pressed={tab === "export"}
          onClick={() => setTab("export")}
        >
          <Download size={16} />
          내보내기
        </button>
      </nav>
      {tab === "export" ? (
        <div className="transfer-fields">
          <label>
            출력 형식
            <select
              aria-label="출력 형식"
              value={format}
              onChange={(e) => {
                setFormat(e.target.value);
                if (e.target.value !== "pdf" && scope === "presentation")
                  setScope(selected.length ? "selected" : "all");
              }}
            >
              <option value="bundle">WorkAnything Bundle · 자산 포함</option>
              <option value="json">문서 JSON</option>
              <option value="html">HTML + CSS</option>
              <option value="tailwind">HTML + Tailwind 유틸리티</option>
              <option value="png">PNG</option>
              <option value="jpeg">JPEG</option>
              <option value="webp">WebP</option>
              <option value="pdf">PDF</option>
            </select>
          </label>
          <label>
            대상
            <select
              aria-label="대상"
              value={scope}
              onChange={(e) => setScope(e.target.value)}
            >
              <option value="all">캔버스 전체 ({objects.length})</option>
              <option value="selected" disabled={!selected.length}>
                선택 영역 ({selected.length})
              </option>
              {format === "pdf" ? (
                <option
                  value="presentation"
                  disabled={!presentationFrames.length}
                >
                  발표 화면 ({presentationFrames.length})
                </option>
              ) : null}
            </select>
          </label>
          {["png", "jpeg", "webp", "pdf"].includes(format) && (
            <>
              <label>
                출력 배율
                <input
                  type="number"
                  min="0.25"
                  max="4"
                  step="0.25"
                  value={scale}
                  onChange={(e) => setScale(Number(e.target.value))}
                />
              </label>
              <label className="transfer-check">
                <input
                  type="checkbox"
                  checked={separate}
                  onChange={(e) => setSeparate(e.target.checked)}
                />
                {format === "pdf" && scope === "presentation"
                  ? "화면별 PDF를 ZIP으로 저장"
                  : "최상위 프레임을 개별 파일·페이지로 출력"}
              </label>
              {format === "pdf" ? (
                <p>
                  PDF는 렌더링한 이미지 페이지입니다. 텍스트 검색·벡터 편집은
                  HTML 출력을 이용하세요.
                </p>
              ) : null}
            </>
          )}
          <button
            className="primary"
            disabled={busy}
            onClick={() => void action(doExport)}
          >
            {busy ? "파일 생성 중…" : "파일 내보내기"}
          </button>
        </div>
      ) : (
        <div className="transfer-fields">
          <label>
            문서·이미지·HTML·SVG·Figma JSON
            <input
              type="file"
              multiple
              accept=".zip,.json,.html,.htm,.svg,image/*,.css,.woff,.woff2,.ttf"
              onChange={(e) => {
                setFiles([...(e.target.files ?? [])]);
                setReport(null);
              }}
            />
          </label>
          <p>
            HTML은 첫 파일로 선택하고 상대 자산을 함께 선택하세요. .fig
            바이너리는 지원하지 않습니다.
          </p>
          <label>
            HTML 자산 폴더
            <input
              type="file"
              multiple
              {...{ webkitdirectory: "" }}
              onChange={(event) => {
                setAssetFiles([...(event.target.files ?? [])]);
                setReport(null);
              }}
            />
          </label>
          {assetFiles.length > 0 && (
            <p>
              선택한 폴더의 {assetFiles.length}개 파일 중 HTML·CSS가 참조한
              자산만 분석합니다. 적용하면 자체 서버에 복사합니다.
            </p>
          )}
          <button
            disabled={busy || !files.length || !session.editable}
            onClick={() => void action(inspectFiles)}
          >
            파일 분석
          </button>
          <hr />
          <label>
            페이지 URL
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com 또는 실행 host의 localhost"
            />
          </label>
          <label>
            요소 선택자
            <input
              value={selector}
              onChange={(e) => setSelector(e.target.value)}
            />
          </label>
          <button
            disabled={busy || !url || !session.editable}
            onClick={() => void action(importUrl)}
          >
            URL에서 정적 레이어 분석
          </button>
          <p>
            운영자가 실행 host를 활성화한 경우 관리자가 사용할 수 있습니다. 원본
            JavaScript·브라우저 세션은 실행하지 않습니다.
          </p>
          <details>
            <summary>HTML 직접 입력</summary>
            <textarea
              aria-label="가져올 HTML"
              value={html}
              onChange={(e) => setHtml(e.target.value)}
              rows={6}
            />
            <button
              disabled={busy || !html || !session.editable}
              onClick={() =>
                void action(async () =>
                  setReport(
                    await importHtml(html, "직접 입력", selector, [
                      ...files,
                      ...assetFiles,
                    ]),
                  ),
                )
              }
            >
              HTML 분석
            </button>
          </details>
        </div>
      )}
      {error && (
        <p role="alert" className="transfer-error">
          <AlertCircle size={16} />
          {error}
        </p>
      )}
      {report && (
        <div className="transfer-report">
          <h3>{report.source}</h3>
          <p>
            {report.objects.length}개 편집 가능한 오브젝트 ·{" "}
            {report.objects.length
              ? `${Math.round(bounds(report.objects).width)} × ${Math.round(bounds(report.objects).height)}`
              : "비어 있음"}
          </p>
          <ul>
            {report.warnings.map((message, i) => (
              <li key={i}>{message}</li>
            ))}
          </ul>
          <button
            className="primary"
            disabled={busy || !session.editable || !report.objects.length}
            onClick={() => void action(apply)}
          >
            캔버스에 추가
          </button>
        </div>
      )}
      {prepared && (
        <div className="transfer-report" aria-label="생성한 내보내기 파일">
          <p>
            {prepared.createdAt} 생성 · {prepared.name} ·{" "}
            {Math.ceil(prepared.bytes / 1024).toLocaleString("ko")} KiB
          </p>
          <a href={prepared.url} download={prepared.name}>
            생성한 파일 다시 다운로드
          </a>
          <p className="fine-print">
            브라우저가 다운로드를 차단했다면 위 링크를 직접 선택하세요. 저장
            완료는 브라우저의 다운로드 목록에서 확인합니다. 다음 파일을 만들거나
            이 창을 닫으면 이 링크는 해제됩니다.
          </p>
        </div>
      )}
      {!!messages.length && (
        <div role="status" className="transfer-report">
          <ul>
            {messages.map((message, i) => (
              <li key={i}>{message}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
