import {
  lazy,
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { CircleAlert, LogIn, LogOut, Users } from "lucide-react";
import {
  api,
  ApiError,
  normalizeServerUrl,
  writeLocal,
  readLocal,
  type Auth,
} from "./api";
import { Dialog } from "./App";
import "./personal.css";
import Suspense from "./PanelBoundary";
const IdentityPanel = lazy(() => import("./IdentityPanel"));
const IdentityLogin = lazy(() =>
  import("./IdentityPanel").then((module) => ({
    default: module.IdentityLogin,
  })),
);

export default function AccountSettings({
  auth,
  initialServer,
  onAuth,
  onClose,
  onTeam,
}: {
  auth: Auth | null;
  initialServer?: string;
  onAuth: (auth: Auth | null) => void;
  onClose: () => void;
  onTeam: () => void;
}) {
  const [server, setServer] = useState(
    initialServer ??
      auth?.serverUrl ??
      readLocal("workanything.team-server.v1", location.origin),
  );
  useEffect(() => {
    if (initialServer) setServer(initialServer);
  }, [initialServer]);
  const [register, setRegister] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [connected, setConnected] = useState(false);
  const [managerOpen, setManagerOpen] = useState(false);
  const [connectionStatus, setConnectionStatus] =
    useState("계정 연결 확인 중…");
  useEffect(() => {
    if (!auth) return;
    let active = true;
    setConnectionStatus("계정 연결 확인 중…");
    void api("/me", auth.token)
      .then(() => {
        if (active)
          setConnectionStatus(
            "팀 계정이 연결되어 있습니다. 개인 문서는 업로드하지 않았습니다.",
          );
      })
      .catch((failure) => {
        if (!active) return;
        setConnected(false);
        setConnectionStatus(
          failure instanceof ApiError && [401, 403].includes(failure.status)
            ? "팀 계정 인증이 만료되었거나 접근이 제한되었습니다. 같은 계정으로 다시 로그인하면 보관한 미전송 변경의 권한을 확인합니다."
            : "팀 서버 연결을 확인하지 못했습니다. 개인 작업은 계속 사용할 수 있습니다.",
        );
      });
    return () => {
      active = false;
    };
  }, [auth]);
  const generation = useRef(0);
  const close = () => {
    generation.current++;
    onClose();
  };
  const identityAuth = useCallback(
    (value: Auth) => {
      onAuth({ ...value, scope: "team", serverUrl: location.origin });
      setConnected(true);
    },
    [onAuth],
  );
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const current = ++generation.current;
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const endpoint = normalizeServerUrl(server);
      const result = await api<Auth>(
        register ? "/register" : "/login",
        null,
        "POST",
        {
          email: fields.get("email"),
          password: fields.get("password"),
          ...(register
            ? {
                name: fields.get("name"),
                ...(fields.get("invite")
                  ? { invite: fields.get("invite") }
                  : {}),
              }
            : {}),
        },
        endpoint,
      );
      if (current !== generation.current) return;
      onAuth({ ...result, scope: "team", serverUrl: endpoint });
      writeLocal("workanything.team-server.v1", endpoint);
      setConnected(true);
    } catch (failure) {
      if (current === generation.current)
        setError(
          failure instanceof Error
            ? failure.message
            : "서버에 연결하지 못했습니다. 주소를 확인하고 다시 시도하세요.",
        );
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }
  return (
    <Dialog title="계정 및 협업" onClose={close}>
      <div className="account-settings">
        <p>
          개인 작업은 이 기기에 계속 보관됩니다. 로그인한 뒤 팀 문서를 열거나
          선택한 문서의 사본을 팀에 공유할 수 있습니다.
        </p>
        {auth ? (
          <div className="account-connection">
            <div>
              <strong>{auth.user.name}</strong>
              <span>{auth.user.email}</span>
              <small>{auth.serverUrl || location.origin}</small>
            </div>
            <p role="status">{connectionStatus}</p>
            <div className="button-row">
              <button className="primary" onClick={onTeam}>
                <Users size={16} />팀 문서 열기
              </button>
              <button
                className="secondary"
                onClick={() => setManagerOpen(true)}
              >
                계정·권한 관리
              </button>
              <button
                className="secondary"
                onClick={() => {
                  const previous = auth;
                  onAuth(null);
                  setConnected(false);
                  void api("/logout", previous.token, "POST").catch(
                    () => undefined,
                  );
                }}
              >
                <LogOut size={16} />
                로그아웃
              </button>
            </div>
            <p className="fine-print">
              로그아웃하면 팀 문서 연결을 닫습니다. 아직 보내지 못한 변경은 원래
              서버·계정의 복구 영역에 보관되며, 같은 계정으로 재로그인한 뒤
              권한을 확인합니다.
            </p>
          </div>
        ) : null}
        {!connected ? (
          <form onSubmit={(event) => void submit(event)}>
            <h3>
              {auth
                ? "다른 계정·서버에 연결"
                : register
                  ? "협업 계정 만들기"
                  : "협업 서버에 로그인"}
            </h3>
            <label>
              서버 주소
              <input
                name="server"
                aria-label="협업 서버 주소"
                type="url"
                value={server}
                onChange={(event) => setServer(event.target.value)}
                required
                placeholder="https://work.example.com"
                disabled={busy}
              />
            </label>
            {auth ? (
              <p className="fine-print">
                연결에 성공하면 이전 팀 연결을 닫습니다. 개인 작업 내용과 선택은
                유지됩니다.
              </p>
            ) : null}
            {register ? (
              <label>
                이름
                <input
                  name="name"
                  autoComplete="name"
                  required
                  maxLength={80}
                  disabled={busy}
                />
              </label>
            ) : null}
            <label>
              이메일
              <input
                type="email"
                name="email"
                autoComplete="username"
                required
                disabled={busy}
              />
            </label>
            <label>
              비밀번호
              <input
                type="password"
                name="password"
                autoComplete={register ? "new-password" : "current-password"}
                minLength={register ? 12 : undefined}
                required
                disabled={busy}
              />
            </label>
            {server === location.origin ? (
              <Suspense fallback={null}>
                <IdentityLogin
                  onAuth={identityAuth}
                  serverUrl={location.origin}
                />
              </Suspense>
            ) : null}
            {register ? (
              <label>
                초대 코드 (선택)
                <input name="invite" disabled={busy} />
              </label>
            ) : null}
            {managerOpen && auth ? (
              <Suspense fallback={<p role="status">계정 관리 여는 중…</p>}>
                <IdentityPanel
                  auth={auth}
                  onClose={() => setManagerOpen(false)}
                />
              </Suspense>
            ) : null}
            {error ? (
              <p className="field-error" role="alert">
                <CircleAlert size={16} />
                {error} 개인 작업은 그대로 열려 있습니다.
              </p>
            ) : null}
            <div className="dialog-actions">
              <button type="button" className="secondary" onClick={close}>
                취소
              </button>
              <button className="primary" disabled={busy}>
                <LogIn size={16} />
                {busy ? "연결 중…" : register ? "계정 만들기" : "로그인"}
              </button>
            </div>
            <button
              type="button"
              className="account-register"
              disabled={busy}
              onClick={() => {
                setRegister((value) => !value);
                setError("");
              }}
            >
              {register ? "기존 계정으로 로그인" : "이 서버에 계정 만들기"}
            </button>
          </form>
        ) : null}
      </div>
    </Dialog>
  );
}
