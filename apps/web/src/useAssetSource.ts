import { useCallback, useEffect, useState } from "react";
import { isStoredAsset, readAsset } from "./assetSource";
import { decodeImageInput, isImageDataUrl } from "./imageInput";

/** Resolve private attachments without exposing a credential-bearing URL. */
export function useAssetSource(
  url: string | null,
  token: string,
  projectSession?: string | null,
  image = false,
) {
  const [source, setSource] = useState(""),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(false),
    [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  useEffect(() => {
    setSource("");
    setError("");
    setLoading(false);
    if (!url) return;
    const inlineImage = image && isImageDataUrl(url);
    if (!inlineImage && !isStoredAsset(url)) {
      setSource(url);
      return;
    }
    const controller = new AbortController();
    let active = true,
      blobUrl = "";
    setLoading(true);
    void (
      inlineImage
        ? decodeImageInput(url)
        : readAsset(url, token, controller.signal, projectSession)
    )
      .then((blob) => {
        blobUrl = URL.createObjectURL(blob);
        if (active) setSource(blobUrl);
        else URL.revokeObjectURL(blobUrl);
      })
      .catch((failure: unknown) => {
        if (
          active &&
          !(failure instanceof DOMException && failure.name === "AbortError")
        )
          setError(
            failure instanceof Error
              ? failure.message
              : "첨부를 불러올 수 없습니다",
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  }, [url, token, attempt, projectSession, image]);
  return { source, error, loading, retry, attempt };
}
