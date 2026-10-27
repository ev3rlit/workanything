import { useEffect, useRef, useState } from "react";
import { importedUiDraft } from "./uiExternalGeneration";
import type { UiDraft, UiReviewedRequest } from "./progressiveSession";

export default function UiExternalResultInput({
  review,
  disabled,
  onImport,
  fileLabel = "외부 UI 완성본 가져오기",
}: {
  review: UiReviewedRequest;
  disabled?: boolean;
  onImport: (draft: UiDraft) => Promise<void>;
  fileLabel?: string;
}) {
  const [variant, setVariant] = useState(
    review.request.resultCount === 1 ? "1" : "",
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [failed, setFailed] = useState<File>();
  const live = useRef(true),
    operation = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const receive = async (file: File) => {
    if (disabled || operation.current) return;
    operation.current = true;
    setBusy(true);
    setError("");
    setFailed(file);
    try {
      if (file.size > 900_000)
        throw Error(
          "외부 결과는 900000바이트 이내로 가져오세요. 원본 파일은 변경하지 않았습니다.",
        );
      const raw = new TextDecoder("utf-8", {
        fatal: true,
        ignoreBOM: true,
      }).decode(await file.arrayBuffer());
      if (!live.current) return;
      await onImport(importedUiDraft(review, raw, file.name, Number(variant)));
      if (live.current) setFailed(undefined);
    } catch (failure) {
      if (live.current)
        setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      operation.current = false;
      if (live.current) setBusy(false);
    }
  };
  return (
    <div aria-busy={busy}>
      {review.request.resultCount > 1 ? (
        <label className="field-label">
          파일에 해당하는 시안
          <select
            aria-label="가져올 외부 시안 순서"
            value={variant}
            disabled={disabled || busy}
            onChange={(event) => setVariant(event.target.value)}
          >
            <option value="">시안 순서를 선택하세요</option>
            {Array.from({ length: review.request.resultCount }, (_, index) => (
              <option key={index} value={index + 1}>
                {index + 1}번 시안
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <label className="field-label">
        선택한 요청의 외부 완성본 가져오기
        <input
          type="file"
          accept="application/json,.json"
          aria-label={fileLabel}
          disabled={disabled || busy || !variant}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void receive(file);
          }}
        />
      </label>
      <p className="fine-print">
        검토 당시 기준과 연결합니다. 이후 원본 변경은 적용할 때 충돌로
        비교합니다. UTF-8 JSON·최대 900000바이트이며 가져온 결과는 개인 초안에만
        저장합니다.
      </p>
      {busy ? <p role="status">선택 요청에 결과를 보존하고 있습니다.</p> : null}
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
      {failed ? (
        <button
          className="secondary"
          onClick={() => {
            const url = URL.createObjectURL(failed),
              link = document.createElement("a");
            link.href = url;
            link.download = failed.name;
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          }}
        >
          가져오기 실패 원문 저장
        </button>
      ) : null}
    </div>
  );
}
