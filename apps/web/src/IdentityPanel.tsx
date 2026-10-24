import { useEffect, useState, type FormEvent } from "react";
import { Dialog } from "./App";
import { api, type Auth, type User } from "./api";
import "./identity.css";

type Config = {
  oidcEnabled: boolean;
  publicSignup: boolean;
  operatorAllowsPublicSignup: boolean;
};
type Account = User & { serverAdmin: boolean; disabled: boolean };
type Project = { id: string; title: string; memberCount: number };
type Invite = {
  id: string;
  email: string;
  projectId: string | null;
  role: string;
  expiresAt: number;
  usedAt: number | null;
};
type CliToken = {
  id: string;
  label: string;
  fingerprint: string;
  createdAt: number;
  expiresAt: number;
};
type IssuedCliToken = { token: string; entry: CliToken };
let pendingFinish: Promise<Auth> | undefined;
const message = (error: unknown) =>
  error instanceof Error ? error.message : "요청을 완료하지 못했습니다.";

export function IdentityLogin({
  onAuth,
  register = false,
  invitation = "",
  onInvitationChange,
  serverUrl,
}: {
  onAuth: (value: Auth) => void;
  register?: boolean;
  invitation?: string;
  onInvitationChange?: (value: string) => void;
  serverUrl?: string;
}) {
  const [config, setConfig] = useState<Config>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void api<Config>("/identity/config", null, "GET", undefined, serverUrl)
      .then((value) => {
        if (active) setConfig(value);
      })
      .catch(() => {});
    const query = new URL(location.href);
    const status = query.searchParams.get("oidc");
    if (status) {
      query.searchParams.delete("oidc");
      history.replaceState({}, "", query.pathname + query.search + query.hash);
    }
    if (status === "complete" || pendingFinish) {
      setBusy(true);
      // React StrictMode must not consume the single-use completion cookie twice.
      pendingFinish ??= api<Auth>(
        "/identity/oidc/finish",
        null,
        "POST",
        undefined,
        serverUrl,
      );
      void pendingFinish
        .then((value) => {
          if (active) {
            pendingFinish = undefined;
            onAuth(value);
          }
        })
        .catch((error) => {
          if (active) {
            pendingFinish = undefined;
            setError(message(error));
          }
        })
        .finally(() => {
          if (active) setBusy(false);
        });
    } else if (status)
      setError("조직 로그인을 완료하지 못했습니다. 다시 시도해 주세요.");
    return () => {
      active = false;
    };
  }, [onAuth, serverUrl]);
  const signIn = async () => {
    setBusy(true);
    setError("");
    try {
      const value = await api<{ url: string }>(
        "/identity/oidc/start",
        null,
        "POST",
        { invitation, link: false },
        serverUrl,
      );
      location.assign(value.url);
    } catch (error) {
      setError(message(error));
      setBusy(false);
    }
  };
  return (
    <div className="identity-login">
      {register && (
        <label>
          초대 토큰 (선택)
          <input
            name="invite"
            type="password"
            autoComplete="off"
            value={invitation}
            onChange={(event) => onInvitationChange?.(event.target.value)}
            placeholder="관리자에게 받은 초대 토큰"
          />
        </label>
      )}
      {register && config && !config.publicSignup && (
        <p>이 서버는 초대된 사용자만 새 계정을 만들 수 있습니다.</p>
      )}
      {config?.oidcEnabled && (
        <button type="button" onClick={() => void signIn()} disabled={busy}>
          조직 계정으로 로그인
        </button>
      )}
      {busy && <p role="status">조직 인증을 확인하는 중입니다…</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

export default function IdentityPanel({
  auth,
  onClose,
}: {
  auth: Auth;
  onClose: () => void;
}) {
  const [me, setMe] = useState<Account>(auth.user as Account),
    [config, setConfig] = useState<Config>();
  const [users, setUsers] = useState<Account[]>([]),
    [projects, setProjects] = useState<Project[]>([]),
    [invites, setInvites] = useState<Invite[]>([]),
    [cliTokens, setCliTokens] = useState<CliToken[]>([]),
    [issued, setIssued] = useState<IssuedCliToken>(),
    [copied, setCopied] = useState(false);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [token, setToken] = useState("");
  const refresh = async () => {
    const [profile, configuration, personal] = await Promise.all([
      api<{ user: Account }>("/me", auth.token),
      api<Config>("/identity/config", null, "GET", undefined, auth.serverUrl),
      api<{ tokens: CliToken[] }>("/identity/cli-tokens", auth.token),
    ]);
    setMe(profile.user);
    setConfig(configuration);
    setCliTokens(personal.tokens);
    if (profile.user.serverAdmin) {
      const [people, spaces, invitations] = await Promise.all([
        api<{ users: Account[] }>("/admin/users", auth.token),
        api<{ projects: Project[] }>("/admin/projects", auth.token),
        api<{ invites: Invite[] }>("/admin/invites", auth.token),
      ]);
      setUsers(people.users);
      setProjects(spaces.projects);
      setInvites(invitations.invites);
    } else {
      setUsers([]);
      setProjects([]);
      setInvites([]);
    }
  };
  useEffect(() => {
    void refresh().catch((error) => setError(message(error)));
  }, [auth.token]);
  const perform = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await action();
      await refresh();
    } catch (error) {
      setError(message(error));
      // Restore canonical values after an optimistic change is rejected.
      await refresh().catch(() => {});
    } finally {
      setBusy(false);
    }
  };
  const updateUser = (
    id: string,
    flags: Partial<Pick<Account, "disabled" | "serverAdmin">>,
  ) => {
    setUsers((current) =>
      current.map((user) => (user.id === id ? { ...user, ...flags } : user)),
    );
    void perform(() => api(`/admin/users/${id}`, auth.token, "PATCH", flags));
  };
  const link = async () => {
    setBusy(true);
    setError("");
    try {
      const value = await api<{ url: string }>(
        "/identity/oidc/start",
        auth.token,
        "POST",
        { link: true },
      );
      location.assign(value.url);
    } catch (error) {
      setError(message(error));
      setBusy(false);
    }
  };
  const mintCliToken = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    void perform(async () => {
      const value = await api<IssuedCliToken>(
        "/identity/cli-tokens",
        auth.token,
        "POST",
        {
          label: values.get("label"),
          ttlHours: Number(values.get("ttlHours")),
        },
      );
      setIssued(value);
      setCopied(false);
    });
  };
  const copyCliToken = async () => {
    if (!issued) return;
    try {
      await navigator.clipboard.writeText(issued.token);
      setCopied(true);
    } catch {
      setError(
        "클립보드에 복사하지 못했습니다. 토큰 필드에서 직접 복사해 주세요.",
      );
    }
  };
  const membership = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    void perform(() =>
      api(
        `/admin/projects/${values.get("project")}/members`,
        auth.token,
        "POST",
        { userId: values.get("user"), role: values.get("role") },
      ),
    );
  };
  const invite = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    void perform(async () => {
      const value = await api<{ token: string }>(
        "/admin/invites",
        auth.token,
        "POST",
        {
          email: values.get("email"),
          projectId: values.get("project") || null,
          role: values.get("role"),
          expiresHours: 48,
        },
      );
      setToken(value.token);
    });
  };
  return (
    <Dialog title="계정·서버 관리" onClose={onClose}>
      <div className="identity-panel">
        <p className="identity-profile">
          {me.name} · {me.email}
        </p>
        {error && <p role="alert">{error}</p>}
        {config?.oidcEnabled && (
          <section>
            <h3>조직 계정 연결</h3>
            <p>
              현재 계정을 유지하면서 조직 인증을 직접 연결합니다. 같은
              이메일이라는 이유로 다른 계정을 합치지 않습니다.
            </p>
            <button onClick={() => void link()} disabled={busy}>
              현재 계정에 조직 로그인 연결
            </button>
          </section>
        )}
        <section>
          <h3>CLI·에이전트 연결</h3>
          <p>
            현재 계정이 접근 가능한 문서와 동일한 권한으로 조회·변경합니다.
            본인이 신뢰하는 CLI·에이전트에만 전달하세요.
          </p>
          <form onSubmit={mintCliToken}>
            <label>
              CLI 토큰 이름
              <input
                name="label"
                required
                maxLength={80}
                placeholder="예: 개인 노트북 에이전트"
              />
            </label>
            <label>
              CLI 토큰 유효 기간 (시간)
              <input
                name="ttlHours"
                type="number"
                min={1}
                max={720}
                step={1}
                defaultValue={168}
                required
              />
            </label>
            <button disabled={busy}>CLI 토큰 발급</button>
          </form>
          {issued && (
            <div className="identity-issued-token">
              <label>
                새 CLI 토큰 (다시 조회할 수 없음)
                <input
                  type="password"
                  autoComplete="off"
                  readOnly
                  value={issued.token}
                  onFocus={(event) => event.currentTarget.select()}
                />
              </label>
              <button type="button" onClick={() => void copyCliToken()}>
                CLI 토큰 복사
              </button>
              <p role="status">
                {copied
                  ? "복사했습니다. 신뢰하는 도구의 개인 환경에 전달하세요."
                  : "이 창을 닫으면 다시 표시하지 않습니다. 문서·대화·URL에 붙여 넣지 마세요."}
              </p>
            </div>
          )}
          {cliTokens.length === 0 ? (
            <p>발급한 CLI 토큰이 없습니다.</p>
          ) : (
            <ul className="identity-token-list">
              {cliTokens.map((entry) => (
                <li key={entry.id}>
                  <div>
                    <strong>{entry.label}</strong>
                    <small>
                      <code>{entry.fingerprint}</code> ·{" "}
                      {new Date(entry.expiresAt * 1000).toLocaleString("ko-KR")}{" "}
                      {entry.expiresAt * 1000 < Date.now() ? "만료" : "까지"}
                    </small>
                  </div>
                  <button
                    disabled={busy}
                    aria-label={`${entry.label} CLI 토큰 폐기`}
                    onClick={() =>
                      void perform(async () => {
                        await api(
                          `/identity/cli-tokens/${entry.id}`,
                          auth.token,
                          "DELETE",
                        );
                        setIssued((current) =>
                          current?.entry.id === entry.id ? undefined : current,
                        );
                      })
                    }
                  >
                    폐기
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        {me.serverAdmin ? (
          <>
            <section>
              <h3>가입 정책</h3>
              <label className="identity-checkbox">
                <input
                  type="checkbox"
                  checked={config?.publicSignup ?? false}
                  disabled={busy || !config?.operatorAllowsPublicSignup}
                  onChange={(event) => {
                    const publicSignup = event.target.checked;
                    setConfig((current) =>
                      current ? { ...current, publicSignup } : current,
                    );
                    void perform(() =>
                      api("/admin/settings", auth.token, "PATCH", {
                        publicSignup,
                      }),
                    );
                  }}
                />
                공개 계정 가입 허용
              </label>
              {config && !config.operatorAllowsPublicSignup && (
                <p>
                  운영자 환경 설정에서 공개 가입을 차단했습니다. 초대 토큰은
                  계속 사용할 수 있습니다.
                </p>
              )}
            </section>
            <section>
              <h3>사용자</h3>
              <p>비활성화하면 이 서버의 기존 로그인 세션도 회수됩니다.</p>
              <div className="identity-users">
                <table>
                  <thead>
                    <tr>
                      <th>이름·이메일</th>
                      <th>서버 관리자</th>
                      <th>비활성</th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((user) => (
                      <tr key={user.id}>
                        <td>
                          {user.name}
                          <br />
                          <small>{user.email}</small>
                        </td>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`${user.name} 서버 관리자`}
                            checked={user.serverAdmin}
                            disabled={busy}
                            onChange={(event) => {
                              const serverAdmin = event.target.checked;
                              updateUser(user.id, { serverAdmin });
                            }}
                          />
                        </td>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`${user.name} 비활성`}
                            checked={user.disabled}
                            disabled={busy}
                            onChange={(event) => {
                              const disabled = event.target.checked;
                              updateUser(user.id, { disabled });
                            }}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
            <section>
              <h3>공간 권한</h3>
              <form onSubmit={membership}>
                <label>
                  프로젝트
                  <select name="project" aria-label="프로젝트" required>
                    {projects.map((project) => (
                      <option key={project.id} value={project.id}>
                        {project.title}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  사용자
                  <select name="user" aria-label="사용자" required>
                    {users.map((user) => (
                      <option key={user.id} value={user.id}>
                        {user.name} · {user.email}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  역할
                  <select name="role" aria-label="역할" defaultValue="editor">
                    <option value="viewer">보기</option>
                    <option value="editor">편집</option>
                    <option value="admin">프로젝트 관리</option>
                    <option value="none">접근 회수</option>
                  </select>
                </label>
                <button disabled={busy || !projects.length}>
                  공간 권한 적용
                </button>
              </form>
            </section>
            <section>
              <h3>사용자 초대</h3>
              <form onSubmit={invite}>
                <label>
                  초대 이메일
                  <input name="email" type="email" required />
                </label>
                <label>
                  초대 프로젝트
                  <select name="project" aria-label="초대 프로젝트">
                    <option value="">서버 가입만</option>
                    {projects.map((project) => (
                      <option key={project.id} value={project.id}>
                        {project.title}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  초대 역할
                  <select
                    name="role"
                    aria-label="초대 역할"
                    defaultValue="editor"
                  >
                    <option value="viewer">보기</option>
                    <option value="editor">편집</option>
                    <option value="admin">프로젝트 관리</option>
                  </select>
                </label>
                <button disabled={busy}>48시간 초대 만들기</button>
              </form>
              {token && (
                <label>
                  새 초대 토큰 (한 번만 표시)
                  <textarea readOnly value={token} />
                  <small>
                    초대할 사용자에게 직접 전달하세요. 이 창을 닫으면 다시
                    조회할 수 없습니다.
                  </small>
                </label>
              )}
              <ul className="identity-invites">
                {invites.map((value) => (
                  <li key={value.id}>
                    {value.email} ·{" "}
                    {value.usedAt
                      ? "사용됨"
                      : new Date(value.expiresAt * 1000).toLocaleString(
                          "ko-KR",
                        )}
                    <button
                      disabled={busy}
                      onClick={() =>
                        void perform(() =>
                          api(
                            `/admin/invites/${value.id}`,
                            auth.token,
                            "DELETE",
                          ),
                        )
                      }
                    >
                      초대 회수
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          </>
        ) : (
          <p>
            서버 관리 기능은 운영자가 지정한 서버 관리자만 사용할 수 있습니다.
          </p>
        )}
      </div>
    </Dialog>
  );
}
