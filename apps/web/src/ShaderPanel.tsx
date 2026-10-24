import { useEffect, useRef, useState } from "react";
import { uploadSessionAsset } from "./api";
import { captureDesignNode } from "./captureDesign";
import type { CanvasObject, DocumentSession } from "./document";
import { CollaborativeText, Media } from "./content";
import { designOf, ordered, setSharedPath } from "./design";
import {
  acquireMaterialLease,
  bitmapPng,
  materialInput,
  renderMaterial,
  resetMaterials,
  type ShaderSpec,
  type ShaderUniform,
} from "./materials";
import { useMaterials } from "./useMaterials";
import {
  CONTENT_SHADER,
  DEFAULT_SHADER,
  MATERIAL_LIMITS,
} from "./shaderPolicy";
import "./shader.css";
import { effectFingerprint, effectSnapshotState } from "./effectSnapshot";
export function shaderWrite(
  session: DocumentSession,
  id: string,
  path: string,
  value: unknown,
) {
  session.undoManager.stopCapturing();
  session.transact(() => {
    const object = session.objects.get(id);
    if (object) setSharedPath(object, `data.${path}`, value);
  });
  session.undoManager.stopCapturing();
}
export function ShaderContent({
  object,
  session,
}: {
  object: CanvasObject;
  session: DocumentSession;
}) {
  const preview = {
    ...object,
    data: {
      ...object.data,
      design: {
        fills: {
          preview: {
            id: "preview",
            order: 0,
            type: "shader" as const,
            shaderId: object.id,
          },
        },
      },
    },
  };
  const result = useMaterials([preview], session.snapshot().objects);
  return (
    <div
      className="shader-preview"
      onPointerMove={result.onPointerMove}
      style={{
        backgroundImage: result.images[object.id]?.preview
          ? `url("${result.images[object.id].preview}")`
          : undefined,
      }}
    >
      <span className="shader-caption">{object.title} · 시간/포인터 입력</span>
      {result.errors.length ? (
        <p role="alert" className="object-error">
          {result.errors.join(" · ")}
        </p>
      ) : null}
    </div>
  );
}
export default function ShaderPanel({
  object,
  session,
}: {
  object: CanvasObject;
  session: DocumentSession;
}) {
  const spec = object.data.shader as ShaderSpec | undefined,
    [error, setError] = useState("");
  return (
    <section className="inspector-section shader-panel">
      <h3>Shader 원본 · GLSL ES 3.0</h3>
      <p className="fine-print">
        원문은 공동 편집됩니다. 시간과 포인터는 이 장치의 미리보기 입력입니다.
        반복문·배열·전처리·추가 함수는 사용할 수 없습니다.
      </p>
      <CollaborativeText
        session={session}
        objectId={object.id}
        code
        readOnly={!session.editable}
      />
      <p className="fine-print">
        u_resolution(픽셀), u_time(초), u_pointer(픽셀), u_content(콘텐츠
        텍스처)
      </p>
      <fieldset disabled={!session.editable}>
        <button
          className="secondary"
          onClick={() => {
            session.transact(() => {
              const text = session.objects.get(object.id)?.get("text");
              if (
                text &&
                typeof text === "object" &&
                "delete" in text &&
                "insert" in text
              ) {
                const shared = text as import("yjs").Text;
                shared.delete(0, shared.length);
                shared.insert(0, CONTENT_SHADER);
              }
            });
          }}
        >
          콘텐츠 효과 예제 적용
        </button>
        <div className="shader-uniforms">
          {Object.values(spec?.uniforms ?? {}).map((uniform) => (
            <div className="paint-entry" key={uniform.id}>
              <label className="field-label">
                GLSL 입력 이름
                <input
                  aria-label={`입력 ${uniform.id} 이름`}
                  defaultValue={uniform.name}
                  onBlur={(event) =>
                    shaderWrite(
                      session,
                      object.id,
                      `shader.uniforms.${uniform.id}.name`,
                      event.target.value,
                    )
                  }
                />
              </label>
              <label className="field-label">
                입력 타입
                <select
                  value={uniform.type}
                  onChange={(event) => {
                    const type = event.target.value as ShaderUniform["type"];
                    session.undoManager.stopCapturing();
                    session.transact(() => {
                      const shared = session.objects.get(object.id);
                      if (!shared) return;
                      setSharedPath(
                        shared,
                        `data.shader.uniforms.${uniform.id}.type`,
                        type,
                      );
                      setSharedPath(
                        shared,
                        `data.shader.uniforms.${uniform.id}.value`,
                        type === "number"
                          ? 0
                          : type === "boolean"
                            ? false
                            : "#2559d6",
                      );
                    });
                    session.undoManager.stopCapturing();
                  }}
                >
                  {["number", "color", "boolean"].map((type) => (
                    <option key={type}>{type}</option>
                  ))}
                </select>
              </label>
              <label className="field-label">
                {uniform.type === "boolean" ? "입력 활성" : "입력 값"}
                {uniform.type === "boolean" ? (
                  <input
                    type="checkbox"
                    checked={Boolean(uniform.value)}
                    onChange={(event) =>
                      shaderWrite(
                        session,
                        object.id,
                        `shader.uniforms.${uniform.id}.value`,
                        event.target.checked,
                      )
                    }
                  />
                ) : (
                  <input
                    aria-label={`입력 ${uniform.id} 값`}
                    type={uniform.type === "number" ? "number" : "text"}
                    defaultValue={String(uniform.value)}
                    onBlur={(event) =>
                      shaderWrite(
                        session,
                        object.id,
                        `shader.uniforms.${uniform.id}.value`,
                        uniform.type === "number"
                          ? Number(event.target.value)
                          : event.target.value,
                      )
                    }
                  />
                )}
              </label>
              <label className="field-label">
                문서 변수
                <select
                  aria-label={`입력 ${uniform.id} 변수`}
                  value={uniform.variableId ?? ""}
                  onChange={(event) =>
                    shaderWrite(
                      session,
                      object.id,
                      `shader.uniforms.${uniform.id}.variableId`,
                      event.target.value || undefined,
                    )
                  }
                >
                  <option value="">직접 입력</option>
                  {session
                    .snapshot()
                    .objects.filter(
                      (item) =>
                        item.kind === "variable" &&
                        (item.data.variable as { type?: string })?.type ===
                          uniform.type,
                    )
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.title}
                      </option>
                    ))}
                </select>
              </label>
              <button
                onClick={() =>
                  shaderWrite(
                    session,
                    object.id,
                    `shader.uniforms.${uniform.id}`,
                    undefined,
                  )
                }
              >
                입력 삭제
              </button>
            </div>
          ))}
        </div>
        <button
          className="secondary"
          onClick={() => {
            const id = crypto.randomUUID();
            shaderWrite(session, object.id, `shader.uniforms.${id}`, {
              id,
              name: `value${Object.keys(spec?.uniforms ?? {}).length + 1}`,
              type: "number",
              value: 1,
            });
          }}
        >
          입력 추가
        </button>
      </fieldset>
      <button
        className="secondary"
        onClick={() => {
          resetMaterials();
          window.dispatchEvent(new Event("workanything:materials-retry"));
          setError("");
        }}
      >
        GPU 효과 다시 시작
      </button>
      {error ? <p role="alert">{error}</p> : null}
      <p className="fine-print">
        단일 Worker · 최대 {MATERIAL_LIMITS.maxActive}개 가시 오브젝트 · 총 초당
        8개 GPU 작업 · 1024² 픽셀 · 프로그램 16개 · 작업 3초 제한. GPU 실패 시
        원문과 저장 캡처를 보존합니다.
      </p>
    </section>
  );
}
export { ShaderEffectSurface } from "./ShaderSurface";
export function EffectSnapshotButton({
  object,
  session,
  projectId,
}: {
  object: CanvasObject;
  session: DocumentSession;
  projectId: string;
}) {
  const [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [snapshotState, setSnapshotState] = useState("missing");
  const contentKey = JSON.stringify([object, session.snapshot().objects]);
  useEffect(() => {
    let active = true;
    void effectSnapshotState(object, session.snapshot().objects).then(
      (value) => {
        if (active) setSnapshotState(value);
      },
    );
    return () => {
      active = false;
    };
  }, [contentKey]);
  return (
    <>
      <button
        className="secondary"
        disabled={!session.editable || busy}
        onClick={() => {
          const element = [
            ...document.querySelectorAll<HTMLElement>("[data-design-node]"),
          ].find((node) => node.dataset.designNode === object.id);
          if (!element) {
            setMessage("캔버스에서 오브젝트를 화면 안으로 이동하세요.");
            return;
          }
          setBusy(true);
          void (async () => {
            const until = performance.now() + 10000;
            let currentFingerprint = await effectFingerprint(
              object,
              session.snapshot().objects,
            );
            const needsEffect = ordered(designOf(object).shaderEffects).some(
              (effect) => effect.enabled !== false,
            );
            while (
              element.dataset.materialPending === "true" ||
              element.dataset.resourcesPending === "true" ||
              (needsEffect &&
                (element.dataset.effectReady !== "true" ||
                  element.dataset.effectFingerprint !== currentFingerprint))
            ) {
              if (performance.now() > until)
                throw new Error(
                  "효과 프레임을 고정하지 못했습니다. 다시 시도하세요.",
                );
              await new Promise((resolve) => setTimeout(resolve, 20));
              currentFingerprint = await effectFingerprint(
                object,
                session.snapshot().objects,
              );
            }
            window.dispatchEvent(
              new CustomEvent("workanything:effect-freeze", {
                detail: { id: object.id, freeze: true },
              }),
            );
            while (element.dataset.effectBusy === "true") {
              if (performance.now() > until)
                throw new Error("현재 효과 프레임을 고정하지 못했습니다.");
              await new Promise((resolve) => setTimeout(resolve, 20));
            }
            const sourceObjects = session.snapshot().objects,
              target =
                sourceObjects.find((item) => item.id === object.id) ?? object,
              fingerprint = await effectFingerprint(object, sourceObjects),
              time = Number(
                element.querySelector<HTMLCanvasElement>(
                  ".shader-effect-surface canvas",
                )?.dataset.time ?? 0,
              ),
              pointer = JSON.parse(
                element.querySelector<HTMLCanvasElement>(
                  ".shader-effect-surface canvas",
                )?.dataset.pointer ?? "[0.5,0.5]",
              );
            if (element.querySelector(".cm-editor"))
              throw new Error("본문 편집을 마친 뒤 효과 프레임을 저장하세요.");
            const captured = await captureDesignNode(
              element,
              target,
              session,
              true,
            );
            if (
              (await effectFingerprint(object, session.snapshot().objects)) !==
              fingerprint
            )
              throw new Error(
                "캡처 도중 원문이 바뀌었습니다. 새 프레임을 확인한 뒤 다시 저장하세요.",
              );
            const blob = await new Promise<Blob | null>((resolve) =>
              captured.toBlob(resolve, "image/png"),
            );
            if (!blob) throw new Error("효과 캡처를 만들지 못했습니다.");
            const asset = await uploadSessionAsset(
              blob,
              "effect-snapshot.png",
              session,
              projectId,
            );
            if (!session.editable || !session.objects.has(object.id))
              throw new Error(
                "오브젝트 또는 편집 권한이 바뀌어 캡처를 연결하지 않았습니다.",
              );
            shaderWrite(session, object.id, "effectSnapshot", {
              namespace: "workanything.effect-snapshot.v1",
              fingerprintVersion: 2,
              url: asset.url,
              assetId: asset.id,
              observedAt: new Date().toISOString(),
              fingerprint,
              width: target.width,
              height: target.height,
              inputs: { time, pointer },
            });
            setMessage(
              "현재 프레임을 첨부로 저장했습니다. 내보내기에 이 고정 프레임을 사용할 수 있습니다.",
            );
          })()
            .catch((reason) =>
              setMessage(
                reason instanceof Error ? reason.message : String(reason),
              ),
            )
            .finally(() => {
              window.dispatchEvent(
                new CustomEvent("workanything:effect-freeze", {
                  detail: { id: object.id, freeze: false },
                }),
              );
              setBusy(false);
            });
        }}
      >
        효과 현재 프레임 저장
      </button>
      {snapshotState !== "missing" ? (
        <p className="fine-print" data-effect-snapshot-state={snapshotState}>
          {snapshotState === "fresh"
            ? "저장 캡처 · 현재 원문과 일치"
            : "저장 캡처 · 원문이 바뀌었습니다. 과거 프레임입니다."}
        </p>
      ) : null}
      {message ? (
        <p role="status" className="fine-print">
          {message}
        </p>
      ) : null}
    </>
  );
}
