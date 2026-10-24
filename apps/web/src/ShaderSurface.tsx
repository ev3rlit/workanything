import { useEffect, useRef, useState } from "react";
import type { CanvasObject, DocumentSession } from "./document";
import { designOf, ordered } from "./design";
import { Media } from "./content";
import {
  acquireMaterialLease,
  materialInput,
  renderMaterial,
} from "./materials";
import { effectFingerprint } from "./effectSnapshot";
import { captureDesignNode } from "./captureDesign";
import { MATERIAL_LIMITS, shaderInputs } from "./shaderPolicy";
export function ShaderEffectSurface({
  object,
  session,
}: {
  object: CanvasObject;
  session: DocumentSession;
}) {
  const ref = useRef<HTMLCanvasElement>(null),
    [error, setError] = useState(""),
    [pending, setPending] = useState(true),
    [retry, setRetry] = useState(0);
  useEffect(() => {
    const listen = () => setRetry((value) => value + 1);
    window.addEventListener("workanything:materials-retry", listen);
    return () =>
      window.removeEventListener("workanything:materials-retry", listen);
  }, []);
  const objects = session.snapshot().objects,
    effects = ordered(designOf(object).shaderEffects).filter(
      (effect) => effect.enabled !== false,
    ),
    key = JSON.stringify(
      [
        object,
        objects.filter((item) => item.kind === "shader"),
        objects.filter((item) =>
          ["font", "variable", "theme"].includes(item.kind),
        ),
      ],
      (key, value) => (key === "__materializedPaints" ? undefined : value),
    );
  useEffect(() => {
    const canvas = ref.current,
      parent = canvas?.closest<HTMLElement>(".design-node");
    if (!canvas || !parent) return;
    let release: () => void;
    try {
      release = acquireMaterialLease();
    } catch (reason) {
      setError(String(reason));
      return;
    }
    let alive = true,
      timer: ReturnType<typeof setTimeout> | undefined,
      frozen = false,
      visible = true,
      version = 0,
      baseVersion = -1,
      base: HTMLCanvasElement | undefined,
      fingerprint = "";
    const inputs = effects.map((effect) =>
        shaderInputs(
          objects.find((item) => item.id === effect.shaderId)?.text ?? "",
        ),
      ),
      usesTime = inputs.some((input) => input.time),
      usesPointer = inputs.some((input) => input.pointer);
    let lastPointer = "";
    let pointer: [number, number] = [0.5, 0.5];
    const markPending = () => {
      parent.dataset.effectReady = "false";
      parent.classList.remove("shader-effect-rendered");
    };
    markPending();
    setPending(true);
    setError("");
    const freeze = (event: Event) => {
      const detail = (event as CustomEvent<{ id: string; freeze: boolean }>)
        .detail;
      if (detail?.id === object.id) frozen = detail.freeze;
    };
    const move = (event: PointerEvent) => {
      const r = parent.getBoundingClientRect();
      pointer = [
        Math.max(0, Math.min(1, (event.clientX - r.left) / r.width)),
        Math.max(0, Math.min(1, (event.clientY - r.top) / r.height)),
      ];
    };
    const observer = new MutationObserver((records) => {
      if (
        records.some((record) => {
          const target =
            record.target instanceof Element
              ? record.target
              : record.target.parentElement;
          if (!target || target.closest(".shader-effect-surface")) return false;
          return !(target === parent && record.attributeName === "class");
        })
      )
        version++;
    });
    observer.observe(parent, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["src", "style", "class"],
    });
    const frame = (event: Event) => {
      const detail = (event as CustomEvent<{ id: string; type: string }>)
        .detail;
      if (!detail) return;
      if (detail.id === object.id) {
        if (detail.type === "paint") version++;
      } else if (
        [...parent.querySelectorAll<HTMLElement>("[data-design-node]")].some(
          (node) => node.dataset.designNode === detail.id,
        )
      )
        version++;
    };
    const intersection = new IntersectionObserver((entries) => {
      visible = entries.some((entry) => entry.isIntersecting);
    });
    intersection.observe(parent);
    window.addEventListener("workanything:effect-freeze", freeze);
    window.addEventListener("workanything:material-frame", frame);
    parent.addEventListener("pointermove", move);
    const run = async () => {
      if (!alive) return;
      if (
        frozen ||
        !visible ||
        document.visibilityState !== "visible" ||
        parent.dataset.materialPending === "true" ||
        parent.dataset.resourcesPending === "true"
      ) {
        timer = setTimeout(run, 250);
        return;
      }
      if (
        base &&
        baseVersion === version &&
        !usesTime &&
        (!usesPointer || lastPointer === JSON.stringify(pointer))
      ) {
        timer = setTimeout(run, 250);
        return;
      }
      let texture: ImageBitmap | undefined;
      try {
        if (baseVersion !== version || !base) {
          if (!base) {
            markPending();
            setPending(true);
          }
          const current = version;
          base = await captureDesignNode(parent, object, session, false);
          if (!alive) return;
          baseVersion = current;
          fingerprint = await effectFingerprint(object, objects);
        }
        if (!alive) return;
        parent.dataset.effectBusy = "true";
        const time = performance.now() / 1000;
        texture = await createImageBitmap(base);
        for (const effect of effects.slice(0, 4)) {
          const input = materialInput(
            {
              id: effect.id,
              order: effect.order,
              type: "shader",
              shaderId: effect.shaderId,
            },
            object,
            objects,
            time,
            pointer,
          );
          input.content = texture;
          texture = await renderMaterial(input);
        }
        if (!alive) {
          texture.close();
          texture = undefined;
          if (alive) timer = setTimeout(run, 50);
          return;
        }
        canvas.width = texture.width;
        canvas.height = texture.height;
        canvas.getContext("2d")!.drawImage(texture, 0, 0);
        texture.close();
        texture = undefined;
        canvas.dataset.time = String(time);
        canvas.dataset.pointer = JSON.stringify(pointer);
        lastPointer = JSON.stringify(pointer);
        parent.dataset.effectFingerprint = fingerprint;
        parent.dataset.effectReady = "true";
        parent.classList.add("shader-effect-rendered");
        setPending(false);
        window.dispatchEvent(
          new CustomEvent("workanything:material-frame", {
            detail: { id: object.id, type: "effect" },
          }),
        );
        timer = setTimeout(run, 1000 / MATERIAL_LIMITS.fps);
      } catch (reason) {
        texture?.close();
        markPending();
        if (alive) {
          setPending(false);
          setError(reason instanceof Error ? reason.message : String(reason));
        }
      } finally {
        parent.dataset.effectBusy = "false";
      }
    };
    void run();
    return () => {
      alive = false;
      clearTimeout(timer);
      observer.disconnect();
      intersection.disconnect();
      window.removeEventListener("workanything:effect-freeze", freeze);
      window.removeEventListener("workanything:material-frame", frame);
      parent.removeEventListener("pointermove", move);
      release();
      markPending();
    };
  }, [key, retry]);
  return (
    <div className="shader-effect-surface">
      {error && object.data.effectSnapshot ? (
        <div className="shader-static-fallback">
          <Media
            object={{
              ...object,
              kind: "image",
              data: {
                url: (object.data.effectSnapshot as { url: string }).url,
              },
            }}
            session={session}
          />
          <span>저장된 과거 캡처 · 현재 효과 미확인</span>
        </div>
      ) : null}
      <canvas ref={ref} aria-label="Shader 콘텐츠 효과" />
      {pending ? <span className="material-pending">효과 갱신 중</span> : null}
      {error ? (
        <p role="alert" className="shader-error">
          {error} · 원본 또는 저장 캡처를 표시합니다.
        </p>
      ) : null}
    </div>
  );
}
