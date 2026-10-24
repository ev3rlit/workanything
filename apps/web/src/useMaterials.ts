import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import type { CanvasObject } from "./document";
import { designOf, ordered } from "./design";
import {
  acquireMaterialLease,
  bitmapPng,
  isRasterPaint,
  materialInput,
  renderMaterial,
} from "./materials";
import { MATERIAL_LIMITS, shaderInputs } from "./shaderPolicy";

export function useMaterials(nodes: CanvasObject[], objects: CanvasObject[]) {
  const [images, setImages] = useState<Record<string, Record<string, string>>>(
      {},
    ),
    [errors, setErrors] = useState<string[]>([]);
  const [renderedKey, setRenderedKey] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const listener = () => setRetry((value) => value + 1);
    window.addEventListener("workanything:materials-retry", listener);
    return () =>
      window.removeEventListener("workanything:materials-retry", listener);
  }, []);
  const pointer = useRef<[number, number] | undefined>(undefined),
    root = nodes[0],
    key = JSON.stringify(
      nodes.map((node) => [
        node.id,
        node.width,
        node.height,
        node.x - root.x,
        node.y - root.y,
        designOf(node).fills,
        node.data.__resolvedTheme,
      ]),
    );
  const sourceKey = JSON.stringify(
    objects
      .filter((item) => ["shader", "variable", "theme"].includes(item.kind))
      .map((item) => [item.id, item.text, item.data]),
  );
  const frameKey = key + sourceKey + retry;
  const rasterCount = nodes.reduce(
    (count, node) =>
      count + ordered(designOf(node).fills).filter(isRasterPaint).length,
    0,
  );
  const imageSignature = useRef("");
  useLayoutEffect(() => {
    const signature = JSON.stringify(images);
    if (signature === imageSignature.current) return;
    imageSignature.current = signature;
    if (Object.keys(images).length)
      window.dispatchEvent(
        new CustomEvent("workanything:material-frame", {
          detail: { id: root.id, type: "paint" },
        }),
      );
  }, [images]);
  useEffect(() => {
    const paints = nodes.flatMap((node) =>
      ordered(designOf(node).fills)
        .filter(isRasterPaint)
        .map((paint) => ({ node, paint })),
    );
    setErrors([]);
    if (paints.length > MATERIAL_LIMITS.maxRasterPaints) {
      setErrors([
        "한 오브젝트 트리의 고급 채우기는 8개 이내입니다. 원문은 보존됩니다.",
      ]);
      setRenderedKey(frameKey);
      return;
    }
    if (!paints.length) {
      setImages({});
      setErrors([]);
      return;
    }
    let release: () => void;
    try {
      release = acquireMaterialLease();
    } catch (error) {
      setErrors([String(error)]);
      setRenderedKey(frameKey);
      return;
    }
    let alive = true,
      timer: ReturnType<typeof setTimeout> | undefined,
      visible = true;
    const animated = paints.some(({ paint }) => {
      if (paint.type !== "shader") return false;
      const input = shaderInputs(
        objects.find((item) => item.id === paint.shaderId)?.text ?? "",
      );
      return input.time || input.pointer;
    });
    const usesTime = paints.some(
      ({ paint }) =>
        paint.type === "shader" &&
        shaderInputs(
          objects.find((item) => item.id === paint.shaderId)?.text ?? "",
        ).time,
    );
    let lastPointer = "",
      renderedOnce = false;
    const run = async () => {
      if (!alive) return;
      if (document.visibilityState !== "visible" || !visible) {
        timer = setTimeout(run, 500);
        return;
      }
      const pointerKey = JSON.stringify(pointer.current ?? [0.5, 0.5]);
      if (animated && !usesTime && renderedOnce && pointerKey === lastPointer) {
        timer = setTimeout(run, 1000 / MATERIAL_LIMITS.fps);
        return;
      }
      const next: Record<string, Record<string, string>> = {},
        issues: string[] = [];
      for (const { node, paint } of paints) {
        if (!alive) break;
        try {
          const bitmap = await renderMaterial(
            materialInput(
              paint,
              node,
              objects,
              animated ? performance.now() / 1000 : 0,
              pointer.current
                ? [
                    (root.x + root.width * pointer.current[0] - node.x) /
                      node.width,
                    (root.y + root.height * pointer.current[1] - node.y) /
                      node.height,
                  ]
                : [0.5, 0.5],
            ),
          );
          if (!alive) {
            bitmap.close();
            break;
          }
          (next[node.id] ??= {})[paint.id] = bitmapPng(bitmap);
        } catch (error) {
          issues.push(error instanceof Error ? error.message : String(error));
        }
      }
      if (alive) {
        renderedOnce = true;
        lastPointer = pointerKey;
        setImages(next);
        setRenderedKey(frameKey);
        setErrors([...new Set(issues)]);
        if (animated && !issues.length)
          timer = setTimeout(run, 1000 / MATERIAL_LIMITS.fps);
      }
    };
    const element = document.querySelector(
        `[data-design-source="${CSS.escape(root.id)}"]`,
      ),
      observer = element
        ? new IntersectionObserver((entries) => {
            visible = entries.some((entry) => entry.isIntersecting);
          })
        : undefined;
    if (element) observer?.observe(element);
    void run();
    return () => {
      alive = false;
      clearTimeout(timer);
      observer?.disconnect();
      release();
    };
  }, [key, sourceKey, retry]);
  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    pointer.current = [
      Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
    ];
  };
  return {
    images,
    errors,
    onPointerMove,
    pending: rasterCount > 0 && renderedKey !== frameKey,
  };
}
