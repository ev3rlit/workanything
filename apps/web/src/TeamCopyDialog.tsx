import { useEffect, useRef, useState } from "react";
import { Check, Share2 } from "lucide-react";
import { Dialog } from "./App";
import { api, authScope, type Auth, type Canvas, type Project } from "./api";
import type { CanvasObject, DocumentSession } from "./document";
import { readUiDesign, uiDesignAssetReferences } from "./uiDesign";
import {
  remapUiDesignRuleAssets,
  uiDesignRuleAssetReferences,
} from "./uiDesignAssets";
import {
  deletePersonalTransfer,
  getPersonalTransfer,
  listPersonalAssets,
  setPersonalTransfer,
} from "./personalStore";

type Transfer = {
  requestId: string;
  title: string;
  objects: CanvasObject[];
  assets: { ref: string; name: string; mime: string; base64: string }[];
};
export function personalAssetReferences(value: unknown): Set<string> {
  const refs = new Set<string>();
  function visit(item: unknown) {
    if (typeof item === "string")
      for (const match of item.matchAll(/personal-asset:[\da-f-]{36}/gi))
        refs.add(match[0]);
    else if (Array.isArray(item)) item.forEach(visit);
    else if (item && typeof item === "object") {
      const object = item as Partial<CanvasObject>;
      if (object.kind === "ui-design" && object.data) {
        const design = readUiDesign(object as CanvasObject);
        if (design)
          for (const ref of uiDesignAssetReferences(design))
            if (ref.startsWith("personal-asset:")) refs.add(ref);
      }
      if (object.kind === "ui-screen" && object.data) {
        // Historical rule images are resolved through explicit aliases. Literal
        // asset-looking UI copy, frozen source text and old alias keys are not
        // generic attachment references.
        for (const ref of uiDesignRuleAssetReferences(object.data))
          refs.add(ref);
      }
      const sourceFile =
        object.kind === "html" ||
        (object.kind === "ide-file" &&
          (object.data?.ideFile as { namespace?: string } | undefined)
            ?.namespace === "workanything.ide-file.v1");
      for (const [key, value] of Object.entries(item)) {
        if (sourceFile && key === "text") continue;
        if (
          ["ui-screen", "ui-design"].includes(object.kind ?? "") &&
          key === "data" &&
          value &&
          typeof value === "object" &&
          !Array.isArray(value)
        ) {
          for (const [name, field] of Object.entries(value))
            if (
              ![
                "progressiveUi",
                "designContext",
                "designRuleAssets",
                "uiDesign",
              ].includes(name)
            )
              visit(field);
        } else visit(value);
      }
    }
  }
  visit(value);
  return refs;
}
async function base64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let content = "";
  for (let index = 0; index < bytes.length; index += 8192)
    content += String.fromCharCode(...bytes.subarray(index, index + 8192));
  return btoa(content);
}

export default function TeamCopyDialog({
  auth,
  canvas,
  session,
  onClose,
  onOpen,
}: {
  auth: Auth;
  canvas: Canvas;
  session: DocumentSession;
  onClose: () => void;
  onOpen: (canvas: Canvas) => void;
}) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("");
  const [result, setResult] = useState<Canvas | null>(null);
  const alive = useRef(true);
  const currentAuth = useRef(authScope(auth));
  const locked = useRef(false);
  useEffect(() => {
    alive.current = true;
    const scope = authScope(auth);
    currentAuth.current = scope;
    setLoading(true);
    setError("");
    setProjects([]);
    setProjectId("");
    void api<{ projects: Project[] }>("/projects", auth.token)
      .then((value) => {
        if (!alive.current || currentAuth.current !== scope) return;
        const editable = value.projects.filter(
          (project) => project.role === "admin" || project.role === "editor",
        );
        setProjects(editable);
        setProjectId(editable[0]?.id ?? "");
      })
      .catch((failure) => {
        if (alive.current && currentAuth.current === scope)
          setError(failure.message);
      })
      .finally(() => {
        if (alive.current && currentAuth.current === scope) setLoading(false);
      });
    return () => {
      alive.current = false;
    };
  }, [auth]);
  async function share() {
    if (locked.current || !projectId) return;
    locked.current = true;
    setBusy(true);
    setError("");
    const scope = authScope(auth),
      key = `${scope}:${projectId}:${canvas.id}`;
    const valid = () => alive.current && currentAuth.current === scope;
    try {
      let transfer = await getPersonalTransfer<Transfer>(key);
      if (transfer) {
        setProgress("이전 전송 결과 확인 중…");
        const receipt = await api<{ canvas: Canvas | null }>(
          `/projects/${projectId}/personal-copies/${transfer.requestId}`,
          auth.token,
        );
        if (!valid()) return;
        if (receipt.canvas) {
          setResult(receipt.canvas);
          return;
        }
      } else {
        setProgress("개인 문서와 첨부 준비 중…");
        await session.flushLocal();
        const objects = structuredClone(session.snapshot().objects).map(
          (object) =>
            object.kind === "ui-screen"
              ? {
                  ...object,
                  data: remapUiDesignRuleAssets(object.data, (ref) => ref),
                }
              : object,
        );
        const references = personalAssetReferences(objects);
        const storedAssets = await listPersonalAssets(canvas.id);
        const assets: Transfer["assets"] = [];
        for (const ref of references) {
          const asset = storedAssets.find((item) => item.url === ref);
          if (!asset)
            throw new Error(
              "문서에서 사용하는 개인 첨부를 찾지 못했습니다. 원본 첨부를 복원하고 다시 시도하세요.",
            );
          if (asset.blob.size > 16 * 1024 * 1024)
            throw new Error(
              "팀 사본의 첨부는 파일당 16MiB까지 보낼 수 있습니다.",
            );
          assets.push({
            ref,
            name: asset.name,
            mime: asset.mime,
            base64: await base64(asset.blob),
          });
        }
        transfer = {
          requestId: crypto.randomUUID(),
          title: canvas.title,
          objects,
          assets,
        };
        if (new Blob([JSON.stringify(transfer)]).size > 40 * 1024 * 1024)
          throw new Error(
            "팀 사본의 문서와 첨부 전송은 40MiB까지 가능합니다. 첨부를 나누고 다시 시도하세요.",
          );
        // Persist the frozen payload before sending. Retry never captures new edits into an old request.
        await setPersonalTransfer(key, transfer);
      }
      if (!valid()) return;
      // Validate known historical namespaces before a retry too, but never
      // rewrite an already frozen payload or reuse its request ID with new data.
      personalAssetReferences(transfer.objects);
      setProgress("팀 문서와 첨부 저장 중…");
      const response = await api<{ canvas: Canvas; reused: boolean }>(
        `/projects/${projectId}/personal-copies`,
        auth.token,
        "POST",
        transfer,
      );
      if (valid()) {
        setResult(response.canvas);
        setProgress("");
      }
    } catch (failure) {
      if (valid())
        setError(
          `${failure instanceof Error ? failure.message : "팀 사본을 저장하지 못했습니다."} 개인 원본은 보존됩니다. 다시 시도하면 이전 전송 상태를 확인하고 같은 사본을 이어서 저장합니다.`,
        );
    } finally {
      locked.current = false;
      if (valid()) {
        setBusy(false);
        setProgress("");
      }
    }
  }
  return (
    <Dialog title="팀에 사본 만들기" onClose={onClose}>
      <div className="team-copy">
        <p>
          「{canvas.title}」의 현재 본문과 첨부를 팀에 복사합니다. 개인 원본은
          이 기기에 남으며 이후 변경은 두 문서 사이에 자동으로 반영되지
          않습니다. 개인 기기 연결과 실행 자격정보는 공유하지 않습니다.
        </p>
        <div className="team-copy-target">
          <strong>
            {auth.user.name} · {auth.user.email}
          </strong>
          <p>{auth.serverUrl || location.origin}</p>
        </div>
        {result ? (
          <div className="team-copy-result">
            <p role="status">
              <Check size={18} />팀 문서와 첨부를 저장했습니다.
            </p>
            <p>팀 사본은 개인 원본과 독립된 문서입니다.</p>
            <div className="dialog-actions">
              <button className="secondary" onClick={onClose}>
                개인 작업 계속
              </button>
              <button
                className="secondary"
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  void deletePersonalTransfer(
                    `${authScope(auth)}:${projectId}:${canvas.id}`,
                  )
                    .then(() => {
                      if (alive.current) {
                        setResult(null);
                        setError("");
                      }
                    })
                    .catch((failure) => {
                      if (alive.current) setError(failure.message);
                    })
                    .finally(() => {
                      if (alive.current) setBusy(false);
                    });
                }}
              >
                새 팀 사본 만들기
              </button>
              <button className="primary" onClick={() => onOpen(result)}>
                팀 사본 열기
              </button>
            </div>
          </div>
        ) : (
          <>
            <label>
              대상 팀 프로젝트
              <select
                aria-label="공유 대상 팀 프로젝트"
                value={projectId}
                onChange={(event) => setProjectId(event.target.value)}
                disabled={busy || loading}
              >
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.title}
                  </option>
                ))}
              </select>
            </label>
            {loading ? (
              <p role="status">현재 공유 권한과 프로젝트 확인 중…</p>
            ) : !projects.length ? (
              <p>
                사본을 만들 수 있는 팀 프로젝트가 없습니다. 팀 문서함에서
                프로젝트를 만들거나 편집 권한을 요청하세요.
              </p>
            ) : null}
            {progress ? <p role="status">{progress}</p> : null}
            {error ? (
              <p className="field-error" role="alert">
                {error}
              </p>
            ) : null}
            <div className="dialog-actions">
              <button className="secondary" onClick={onClose}>
                {busy ? "전송 창 닫기" : "취소"}
              </button>
              <button
                className="primary"
                disabled={busy || loading || !projectId}
                onClick={() => void share()}
              >
                <Share2 size={16} />
                {busy
                  ? "사본 만드는 중…"
                  : error
                    ? "같은 사본 다시 시도"
                    : "팀에 사본 만들기"}
              </button>
            </div>
            {busy ? (
              <p className="fine-print">
                창을 닫아도 서버에서 저장이 끝날 수 있습니다. 같은 문서를 다시
                공유하면 전송 기록으로 결과를 확인합니다.
              </p>
            ) : null}
          </>
        )}
      </div>
    </Dialog>
  );
}
