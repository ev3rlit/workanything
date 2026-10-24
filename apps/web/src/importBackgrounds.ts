import { useEffect, useState } from "react";
import { readAsset } from "./assetSource";
import { designCss } from "./design";
import type { CanvasObject } from "./document";
import { cssAssetReferences, replaceCssAssetReferences } from "./cssAssets";
export function useImportedBackgrounds(
  objects: CanvasObject[],
  token?: string,
) {
  const refs = [
    ...new Set(
      objects.flatMap((object) =>
        Object.values(designCss(object)).flatMap((value) =>
          typeof value === "string" ? cssAssetReferences(value) : [],
        ),
      ),
    ),
  ].sort();
  const key = JSON.stringify(refs),
    [mapped, setMapped] = useState<Record<string, string>>({}),
    [errors, setErrors] = useState<string[]>([]);
  useEffect(() => {
    let active = true;
    const abort = new AbortController(),
      created: string[] = [];
    setMapped({});
    setErrors([]);
    if (!refs.length)
      return () => {
        active = false;
      };
    void Promise.all(
      refs.map(async (ref) => {
        try {
          const blob = await readAsset(ref, token ?? "", abort.signal);
          if (!blob.type.startsWith("image/") || blob.size > 64 * 1024 * 1024)
            throw new Error("이미지 형식·크기 확인 필요");
          const url = URL.createObjectURL(blob);
          created.push(url);
          return [ref, url] as const;
        } catch (error) {
          if (
            active &&
            !(error instanceof DOMException && error.name === "AbortError")
          )
            setErrors((previous) => [
              ...previous,
              "가져온 CSS 배경 첨부를 읽지 못했습니다. 권한과 원본 자산을 확인하세요.",
            ]);
          return null;
        }
      }),
    ).then((results) => {
      if (active)
        setMapped(
          Object.fromEntries(results.filter((result) => result !== null)),
        );
    });
    return () => {
      active = false;
      abort.abort();
      for (const url of created) URL.revokeObjectURL(url);
    };
    // key is the normalized resource list; the source object list changes on text edits too.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, token]);
  return {
    pending: refs.some((ref) => !mapped[ref]) && errors.length === 0,
    errors: [...new Set(errors)],
    resolve: (value: string) =>
      replaceCssAssetReferences(value, (ref) => mapped[ref] ?? "about:blank"),
  };
}
