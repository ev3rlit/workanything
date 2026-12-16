import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { api } from "./api";
import { buildExtensionDocument } from "./extensionDocument";
import { rendererBridge } from "./ade/channels/rendererBridge";
import type { CanvasObject, DocumentSession } from "./document";
import type { Auth } from "./api";
import { personalPluginRevision } from "./personalPlugins";
import { EditorActivity } from "./EditorActivity";

export { buildExtensionDocument };

type Asset = { path: string; mime: string; base64: string };
type Package = {
  id: string;
  title: string;
  packageVersion: string;
  schemaVersion: number;
  permissions?: string[];
  channels?: unknown;
  renderer?: { kind: "iframe"; entry: string };
  fields: { key: string; label?: string }[];
  assets: Asset[];
};
type Resolved = {
  available: boolean;
  plugin?: Package;
  reason?: string;
  revision?: string;
};
function packageMatches(object: CanvasObject, plugin?: Package) {
  return Boolean(
    plugin &&
    plugin.id === object.kind.slice(7) &&
    plugin.schemaVersion === object.contentVersion &&
    (object.data.pluginVersion === undefined ||
      plugin.packageVersion === object.data.pluginVersion),
  );
}
function sourceOf(asset: Asset) {
  return new TextDecoder().decode(
    Uint8Array.from(atob(asset.base64), (c) => c.charCodeAt(0)),
  );
}

export const ExtensionView = memo(function ExtensionView({
  object,
  session,
  refreshKey,
  editing = false,
  onEndEdit,
}: {
  editing?: boolean;
  onEndEdit?: () => void;
  object: CanvasObject;
  session: DocumentSession;
  refreshKey?: unknown;
}) {
  const active = useContext(EditorActivity);
  const current = useSyncExternalStore(session.subscribe, session.snapshot);
  const resolvedKey = useRef("");
  const [resolved, setResolved] = useState<Resolved | null>(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const frame = useRef<HTMLIFrameElement>(null);
  const channelApi = useRef<ReturnType<typeof rendererBridge> | undefined>(
    undefined,
  );
  const latest = useRef({
    object,
    session,
    resolved,
    active,
    editing,
    onEndEdit,
  });
  latest.current = { object, session, resolved, active, editing, onEndEdit };
  const nonce = useMemo(
    () => crypto.randomUUID(),
    [object.id, object.contentVersion, object.data.pluginVersion, reload],
  );
  const version = String(object.data.pluginVersion ?? ""),
    resolveKey = JSON.stringify([
      object.id,
      object.contentVersion,
      version,
      session.canvasId,
      refreshKey,
      reload,
    ]);
  useEffect(() => {
    if (
      resolvedKey.current === resolveKey &&
      resolved?.available &&
      packageMatches(object, resolved.plugin)
    )
      return;
    if (resolvedKey.current !== resolveKey) setResolved(null);
    if (
      !active ||
      (session.personal ? !current.localStored : current.pending > 0)
    )
      return;
    let live = true;
    setError("");
    void api<Resolved>(
      `/canvases/${encodeURIComponent(session.canvasId)}/plugins/${encodeURIComponent(object.id)}/resolve`,
      session.auth.token,
    )
      .then((value) => {
        if (!live) return;
        const saved = session
          .snapshot()
          .objects.find((item) => item.id === object.id);
        if (
          !saved ||
          saved.contentVersion !== object.contentVersion ||
          saved.data.pluginVersion !== object.data.pluginVersion
        )
          return;
        if (value.available && !packageMatches(saved, value.plugin))
          throw Error(
            "확장 버전 응답이 현재 원문과 다릅니다. 기기 저장 후 다시 확인하세요.",
          );
        resolvedKey.current = resolveKey;
        setResolved(value);
      })
      .catch((failure) => {
        if (live)
          setError(
            failure instanceof Error
              ? failure.message
              : "확장을 불러올 수 없습니다",
          );
      });
    return () => {
      live = false;
    };
  }, [
    resolveKey,
    session,
    current.localStored,
    current.revision,
    current.pending,
    active,
  ]);
  useEffect(() => {
    const refresh = () => setReload((value) => value + 1);
    window.addEventListener("workanything:plugins-changed", refresh);
    return () =>
      window.removeEventListener("workanything:plugins-changed", refresh);
  }, []);

  const state = useCallback(() => {
    const { object, session, resolved, active, editing } = latest.current;
    const current = session.snapshot();
    const saved =
      current.objects.find((value) => value.id === object.id) ?? object;
    return {
      object: saved,
      revision: session.personal
        ? personalPluginRevision(session)
        : current.revision,
      editing,
      readOnly:
        session.viewOnly ||
        !active ||
        !packageMatches(saved, resolved?.plugin) ||
        !session.editable ||
        !!saved.data.locked ||
        !current.objects.some((item) => item.id === object.id) ||
        (!session.personal && current.connection !== "online") ||
        (session.personal && !current.localStored) ||
        current.pending > 0 ||
        !resolved?.plugin?.permissions?.includes("document.write"),
      hostApiVersion: 1,
    };
  }, []);
  const publish = useCallback(() => {
    frame.current?.contentWindow?.postMessage(
      { waExtension: 1, nonce, method: "state", state: state() },
      "*",
    );
  }, [nonce, state]);
  useEffect(() => session.subscribe(publish), [session, publish]);
  useEffect(() => {
    publish();
  }, [object, resolved, publish, active, editing]);

  useEffect(() => {
    const pkg = resolved?.plugin;
    if (
      !active ||
      error ||
      !resolved?.available ||
      !pkg?.channels ||
      !pkg.renderer ||
      resolvedKey.current !== resolveKey ||
      !packageMatches(object, pkg)
    )
      return;
    try {
      const bridge = rendererBridge(
        session,
        object.id,
        pkg,
        (message) => {
          frame.current?.contentWindow?.postMessage(
            { waExtension: 1, nonce, ...message },
            "*",
          );
        },
        () => state().readOnly,
      );
      channelApi.current = bridge;
      return () => {
        channelApi.current = undefined;
        bridge.dispose();
      };
    } catch {
      setError("확장의 포트와 문서 접근 권한을 확인하세요.");
    }
  }, [session, object.id, nonce, resolved, active, error, resolveKey, state]);
  useEffect(() => {
    let count = 0,
      since = Date.now(),
      closed = false;
    const seen = new Map<string, unknown>();
    const respond = (requestId: string, value: unknown) => {
      if (!closed)
        frame.current?.contentWindow?.postMessage(
          { waExtension: 1, nonce, requestId, ...(value as object) },
          "*",
        );
    };
    const receive = async (event: MessageEvent) => {
      if (
        event.source !== frame.current?.contentWindow ||
        event.origin !== "null"
      )
        return;
      const message = event.data;
      if (
        !message ||
        typeof message !== "object" ||
        message.waExtension !== 1 ||
        message.nonce !== nonce ||
        typeof message.requestId !== "string" ||
        message.requestId.length > 128
      )
        return;
      try {
        if (JSON.stringify(message).length > 65536) return;
      } catch {
        return;
      }
      if (Date.now() - since > 1000) {
        count = 0;
        since = Date.now();
      }
      if (++count > 20) {
        respond(message.requestId, {
          ok: false,
          error: {
            code: "RATE_LIMIT",
            message: "확장 요청은 초당 20개 이내입니다",
          },
        });
        return;
      }
      if (message.method === "renderer-error") {
        const detail =
          typeof message.message === "string"
            ? message.message.slice(0, 512)
            : "";
        setError(
          `확장 보기에서 오류가 발생했습니다. 원문은 보존했습니다.${detail ? " · " + detail : ""}`,
        );
        return;
      }
      if (message.method === "exit-edit") {
        if (latest.current.editing) latest.current.onEndEdit?.();
        return;
      }
      if (message.method === "ready") {
        publish();
        channelApi.current?.ready();
        return;
      }
      if (seen.has(message.requestId)) {
        respond(message.requestId, seen.get(message.requestId));
        return;
      }
      const { object, session, resolved } = latest.current;
      let response: unknown;
      try {
        let result: unknown;
        if (!resolved?.available || !resolved.plugin)
          throw Error("PLUGIN_UNAVAILABLE");
        if (!packageMatches(state().object, resolved.plugin))
          throw Error("PLUGIN_VERSION_MISMATCH");
        if (
          typeof message.method === "string" &&
          message.method.startsWith("channel.")
        ) {
          const bridge = channelApi.current;
          if (!bridge || !latest.current.active)
            throw Error("CAPABILITY_NOT_GRANTED");
          result = await bridge.receive(message);
        } else if (message.method === "read") result = state();
        else if (message.method === "asset") {
          const asset = resolved.plugin.assets.find(
            (asset) => asset.path === message.path,
          );
          if (!asset) throw Error("ASSET_NOT_FOUND");
          result = {
            path: asset.path,
            mime: asset.mime,
            dataUrl: `data:${asset.mime};base64,${asset.base64}`,
          };
        } else if (message.method === "patch") {
          const snapshot = state();
          if (snapshot.readOnly) throw Error("NOT_AUTHORIZED");
          if (
            typeof message.expectedRevision !== "string" ||
            message.expectedRevision !== snapshot.revision
          )
            throw Error("REVISION_CONFLICT");
          if (
            !message.changes ||
            typeof message.changes !== "object" ||
            Array.isArray(message.changes) ||
            Object.keys(message.changes).length > 128 ||
            Object.keys(message.changes).some((key) =>
              [
                "pluginId",
                "pluginVersion",
                "review",
                "__proto__",
                "prototype",
                "constructor",
              ].includes(key),
            )
          )
            throw Error("INVALID_CHANGES");
          session.undoManager.stopCapturing();
          const response = await api<{
            revision: string;
            objects: CanvasObject[];
          }>(
            `/canvases/${encodeURIComponent(session.canvasId)}/commands`,
            session.auth.token,
            "POST",
            {
              protocolVersion: 1,
              schemaVersion: 1,
              idempotencyKey: `${nonce}:${message.requestId}`,
              expectedRevision: snapshot.revision,
              operations: [
                {
                  type: "patch",
                  id: object.id,
                  changes: {
                    data: { ...snapshot.object.data, ...message.changes },
                  },
                },
              ],
            },
          );
          session.undoManager.stopCapturing();
          result = {
            revision: response.revision,
            object: response.objects.find((value) => value.id === object.id),
          };
        } else throw Error("CAPABILITY_NOT_GRANTED");
        response = { ok: true, result };
      } catch (failure) {
        const value = failure as { code?: string; message?: string };
        response = {
          ok: false,
          error: {
            code: value.code ?? value.message ?? "BRIDGE_ERROR",
            message: value.message ?? "확장 요청 실패",
          },
        };
      }
      if (seen.size >= 256) seen.delete(seen.keys().next().value!);
      seen.set(message.requestId, response);
      respond(message.requestId, response);
    };
    window.addEventListener("message", receive);
    return () => {
      closed = true;
      window.removeEventListener("message", receive);
    };
  }, [nonce, publish, state]);

  const entry = resolved?.plugin?.assets.find(
    (asset) => asset.path === resolved.plugin?.renderer?.entry,
  );
  const document = useMemo(
    () =>
      entry
        ? buildExtensionDocument(sourceOf(entry), nonce, location.origin)
        : "",
    [entry, nonce],
  );
  if (!active && resolved?.plugin?.channels) return null;
  if (error || resolved?.available === false)
    return (
      <div className="object-fallback extension-fallback">
        <strong>{object.title || object.kind.slice(7)}</strong>
        <span role={error ? "alert" : undefined}>
          {error ||
            "사용할 수 없는 확장 · " +
              object.kind.slice(7) +
              (typeof object.data.pluginVersion === "string"
                ? "@" + object.data.pluginVersion
                : "")}
        </span>
        {editing || error ? (
          <button onClick={() => setReload((value) => value + 1)}>
            다시 확인
          </button>
        ) : null}
        <details>
          <summary>보존된 원본</summary>
          {object.text ? (
            <pre aria-label="보존한 확장 본문">{object.text}</pre>
          ) : null}
          <pre aria-label="보존한 확장 데이터">
            {JSON.stringify(object.data, null, 2)}
          </pre>
        </details>
      </div>
    );
  if (
    !resolved ||
    (resolved.available && !packageMatches(object, resolved.plugin))
  )
    return (
      <div className="object-fallback" role="status">
        기기에 저장된 확장 버전을 확인하는 중…
      </div>
    );
  if (!entry)
    return (
      <div className="plugin-content">
        <strong>{resolved.plugin?.title}</strong>
        {resolved.plugin?.fields.map((field) => (
          <div className="plugin-field" key={field.key}>
            <span>{field.label ?? field.key}</span>
            <strong>{String(object.data[field.key] ?? "")}</strong>
          </div>
        ))}
      </div>
    );
  return (
    <iframe
      ref={frame}
      title={`${object.title || resolved.plugin?.title} 확장`}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'"
      srcDoc={document}
      onLoad={publish}
      style={{ width: "100%", height: "100%", border: 0, display: "block" }}
    />
  );
});

type InstalledPackage = Package & {
  enabled: boolean;
  installed: boolean;
  owner: string;
};
type MigrationPreview = {
  changes: unknown[];
  command: { operations: unknown[] };
  expectedRevision: string;
};

/** Lifecycle controls; installing package JSON stays in the surrounding settings flow. */
export function ExtensionManager({
  auth,
  canvasId,
  onChanged,
}: {
  auth: Auth;
  canvasId?: string;
  onChanged?: () => void;
}) {
  const [packages, setPackages] = useState<InstalledPackage[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<
    (MigrationPreview & { canvasId: string }) | null
  >(null);
  const load = useCallback(() => {
    void api<{ packages: InstalledPackage[] }>("/plugins", auth.token)
      .then((value) => setPackages(value.packages ?? []))
      .catch((failure) => setError(failure.message));
  }, [auth.token]);
  useEffect(() => {
    load();
    window.addEventListener("workanything:plugins-changed", load);
    return () =>
      window.removeEventListener("workanything:plugins-changed", load);
  }, [load]);
  useEffect(() => {
    setPreview(null);
  }, [canvasId, auth.user.id]);
  const changed = () => {
    window.dispatchEvent(new Event("workanything:plugins-changed"));
    onChanged?.();
  };
  const action = async (key: string, task: () => Promise<void>) => {
    setBusy(key);
    setError("");
    try {
      await task();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "확장 작업 실패");
    } finally {
      setBusy("");
    }
  };
  const path = (plugin: InstalledPackage) =>
    `/plugins/${encodeURIComponent(plugin.id)}/versions/${encodeURIComponent(plugin.packageVersion)}`;
  return (
    <section aria-label="확장 패키지 버전 관리">
      {error ? <p role="alert">{error}</p> : null}
      <div className="installed-plugins">
        {packages.map((plugin) => (
          <div
            key={`${plugin.id}@${plugin.packageVersion}`}
            style={{ flexWrap: "wrap" }}
          >
            <strong>{plugin.title}</strong>
            <code>
              {plugin.id}@{plugin.packageVersion}
            </code>
            <span>
              호스트 API {1} · 콘텐츠 {plugin.schemaVersion} ·{" "}
              {!plugin.installed
                ? "보관됨"
                : plugin.enabled
                  ? "활성"
                  : "비활성"}
            </span>
            {plugin.owner === auth.user.id && plugin.installed ? (
              <>
                <button
                  disabled={!!busy}
                  onClick={() =>
                    void action(plugin.id, async () => {
                      await api(path(plugin), auth.token, "POST", {
                        enabled: !plugin.enabled,
                      });
                      changed();
                    })
                  }
                >
                  {plugin.enabled ? "비활성화" : "활성화"}{" "}
                  {plugin.packageVersion}
                </button>
                <button
                  disabled={!!busy}
                  onClick={() =>
                    void action(plugin.id, async () => {
                      await api(path(plugin), auth.token, "DELETE");
                      changed();
                    })
                  }
                >
                  제거 {plugin.packageVersion}
                </button>
              </>
            ) : null}
            <button
              disabled={!!busy}
              onClick={() =>
                void action(plugin.id, async () => {
                  const value = await api(`${path(plugin)}/export`, auth.token);
                  const url = URL.createObjectURL(
                    new Blob([JSON.stringify(value, null, 2)], {
                      type: "application/json",
                    }),
                  );
                  const link = document.createElement("a");
                  link.href = url;
                  link.download = `${plugin.id}-${plugin.packageVersion}.json`;
                  link.click();
                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                })
              }
            >
              패키지 저장 {plugin.packageVersion}
            </button>
            {canvasId && plugin.installed && plugin.enabled ? (
              <button
                disabled={!!busy}
                onClick={() =>
                  void action(plugin.id, async () => {
                    const value = await api<MigrationPreview>(
                      `/canvases/${encodeURIComponent(canvasId)}/plugins/migrations/preview`,
                      auth.token,
                      "POST",
                      {
                        pluginId: plugin.id,
                        targetPackageVersion: plugin.packageVersion,
                      },
                    );
                    setPreview({ ...value, canvasId });
                  })
                }
              >
                캔버스 변환 검토 {plugin.packageVersion}
              </button>
            ) : null}
          </div>
        ))}
      </div>
      {preview ? (
        <div role="region" aria-label="확장 migration 검토">
          <strong>콘텐츠 변환 차이</strong>
          <p>
            검토한 리비전에서만 적용합니다. 다른 변경이 도착하면 다시
            검토하세요.
          </p>
          <pre style={{ maxHeight: 240, overflow: "auto" }}>
            {JSON.stringify(preview.changes, null, 2)}
          </pre>
          <button
            disabled={!!busy || preview.command.operations.length === 0}
            onClick={() =>
              void action("migration", async () => {
                await api(
                  `/canvases/${encodeURIComponent(preview.canvasId)}/commands`,
                  auth.token,
                  "POST",
                  preview.command,
                );
                setPreview(null);
                changed();
              })
            }
          >
            검토한 변환 적용
          </button>
          <button onClick={() => setPreview(null)}>검토 닫기</button>
        </div>
      ) : null}
      {!packages.length ? (
        <p>설치된 패키지가 없습니다. JSON 패키지를 추가하세요.</p>
      ) : null}
    </section>
  );
}
