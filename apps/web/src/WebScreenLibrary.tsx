import { useEffect, useRef, useState } from "react";
import { Plus, Check, X, Link2, Orbit, Globe } from "lucide-react";
import type { Auth, Project } from "./api";
import {
  listPersonalProjects,
  desktopPersonalCall,
  hasDesktopPersonalStore,
  registerWebScreen,
} from "./personalStore";
import {
  checkedScreenUrl,
  screenBindingKey,
  SCREEN_DRAG,
  VFX_SCREEN,
  type WebScreen,
} from "./webScreens";
import "./web-screens.css";

export type ScreenRequest = {
  url?: string;
  position?: { x: number; y: number };
};
export default function WebScreenLibrary({
  auth,
  project,
  editable,
  onPlace,
  request,
}: {
  auth: Auth;
  project: string;
  editable: boolean;
  request: ScreenRequest | null;
  onPlace: (screen: WebScreen, position?: ScreenRequest["position"]) => void;
}) {
  const [screens, setScreens] = useState<WebScreen[]>([]);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [form, setForm] = useState<WebScreen | null>(null);
  const [title, setTitle] = useState(""),
    [url, setUrl] = useState("");
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [version, refresh] = useState(0);
  const [position, setPosition] = useState<ScreenRequest["position"]>();
  useEffect(() => {
    let current = true;
    const changed = () => refresh((n) => n + 1);
    window.addEventListener("wa-web-screen-catalog", changed);
    const projects = hasDesktopPersonalStore()
      ? desktopPersonalCall<Project[]>(
          "listPersonalProjects",
          {},
          auth.projectSession ?? null,
        )
      : listPersonalProjects();
    void projects
      .then((items) => {
        const found = items.find((item) => item.id === project);
        if (current)
          setScreens(
            Object.entries(found?.webScreens ?? {}).map(([id, title]) => ({
              id,
              title,
            })),
          );
      })
      .catch((e) => {
        if (current) setError(String(e));
      });
    return () => {
      current = false;
      window.removeEventListener("wa-web-screen-catalog", changed);
    };
  }, [auth.projectSession, project, version]);
  useEffect(() => {
    setPosition(request?.position);
    if (request?.url) {
      setForm({ id: crypto.randomUUID(), title: "" });
      setTitle("");
      setUrl(request.url);
    } else setForm(null);
    setError("");
  }, [request]);
  function edit(screen: WebScreen) {
    setTitle(screen.title);
    setError("");
    try {
      setUrl(
        localStorage.getItem(screenBindingKey(auth, project, screen.id)) ?? "",
      );
      setForm(screen);
    } catch {
      setError("이 기기의 연결 저장소에 접근할 수 없습니다.");
    }
  }
  async function save() {
    if (!form || busy || !editable) return;
    setBusy(true);
    setError("");
    try {
      const address = checkedScreenUrl(url);
      const screen = { id: form.id, title: title.trim() };
      if (!screen.title) throw Error("화면 이름을 입력하세요.");
      const key = screenBindingKey(auth, project, screen.id);
      const previous = localStorage.getItem(key);
      localStorage.setItem(key, address);
      try {
        await registerWebScreen(
          project,
          screen.id,
          screen.title,
          auth.projectSession ?? null,
        );
      } catch (e) {
        if (localStorage.getItem(key) === address) {
          if (previous === null) localStorage.removeItem(key);
          else localStorage.setItem(key, previous);
        }
        throw e;
      }
      window.dispatchEvent(new Event("wa-web-screen-catalog"));
      if (!mounted.current) return;
      setForm(null);
      if (!form.title) {
        onPlace(screen, position);
        setPosition(undefined);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="ws-library" aria-label="웹 화면 목록">
      <header>
        <strong>웹 화면</strong>
        <button
          title="새 화면 연결"
          aria-label="새 화면 연결"
          disabled={!editable || busy}
          onClick={() => edit({ id: crypto.randomUUID(), title: "" })}
        >
          <Plus size={17} />
        </button>
      </header>
      {form && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <input
            autoFocus
            required
            maxLength={120}
            aria-label="화면 이름"
            readOnly={!!form.title}
            placeholder="화면 이름"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <input
            required
            type="url"
            maxLength={8192}
            aria-label="이 기기의 URL"
            placeholder="https://"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <div>
            <button
              type="submit"
              aria-label="연결 저장"
              title="연결 저장"
              disabled={busy || !editable}
            >
              <Check size={16} />
            </button>
            <button
              type="button"
              aria-label="취소"
              title="취소"
              disabled={busy}
              onClick={() => setForm(null)}
            >
              <X size={16} />
            </button>
          </div>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {[...screens, VFX_SCREEN].map((screen) => (
        <div className="ws-row" key={screen.id}>
          <button
            disabled={!editable}
            draggable={editable}
            title={screen.title}
            onClick={() => {
              onPlace(screen, position);
              setPosition(undefined);
            }}
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = "copy";
              e.dataTransfer.setData(
                SCREEN_DRAG,
                JSON.stringify({ project, id: screen.id, title: screen.title }),
              );
            }}
          >
            {screen.id === VFX_SCREEN.id ? (
              <Orbit size={17} />
            ) : (
              <Globe size={17} />
            )}
            <span>{screen.title}</span>
          </button>
          {screen.id !== VFX_SCREEN.id && (
            <button
              disabled={!editable}
              title="연결 수정"
              aria-label={screen.title + " 연결 수정"}
              onClick={() => edit(screen)}
            >
              <Link2 size={14} />
            </button>
          )}
        </div>
      ))}
    </section>
  );
}
