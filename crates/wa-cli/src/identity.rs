use crate::api::{Api, Failure, Result};
use clap::Subcommand;
use reqwest::Method;
use serde_json::{json, Value};

#[derive(Subcommand)]
pub enum IdentityAction {
    /// OIDC·공개 가입 허용 상태만 조회합니다. provider secret은 반환하지 않습니다.
    Config,
    /// 개인 CLI token의 metadata 조회·일회 발급·회수. 일반 프로젝트 ACL을 그대로 사용합니다.
    #[command(subcommand)]
    Token(TokenAction),
}
#[derive(Subcommand)]
pub enum TokenAction {
    List,
    /// token 원문은 이 생성 결과에서만 출력합니다. 로그·공유 문서에 저장하지 마세요.
    Create {
        #[arg(long)]
        label: String,
        #[arg(long,default_value_t=168,value_parser=clap::value_parser!(u32).range(1..=720))]
        ttl_hours: u32,
    },
    Revoke {
        id: String,
    },
}
#[derive(Subcommand)]
pub enum AdminAction {
    Users,
    User {
        id: String,
        #[arg(long,action=clap::ArgAction::Set)]
        disabled: Option<bool>,
        #[arg(long,action=clap::ArgAction::Set)]
        server_admin: Option<bool>,
    },
    Projects,
    Member {
        project: String,
        #[arg(long)]
        user: String,
        #[arg(long,value_parser=["admin","editor","viewer","none"])]
        role: String,
    },
    #[command(subcommand)]
    Invite(InviteAction),
    /// 플래그 없이 조회합니다. 서버 운영자의 public signup 정책이 우선합니다.
    Settings {
        #[arg(long,action=clap::ArgAction::Set)]
        public_signup: Option<bool>,
    },
}
#[derive(Subcommand)]
pub enum InviteAction {
    List,
    /// token은 생성 결과에서 한 번만 출력합니다. 일반 초대 목록에는 포함되지 않습니다.
    Create {
        #[arg(long)]
        email: String,
        #[arg(long)]
        project: Option<String>,
        #[arg(long,value_parser=["admin","editor","viewer"])]
        role: Option<String>,
        #[arg(long)]
        expires_hours: Option<u32>,
    },
    Revoke {
        id: String,
    },
}
pub fn identity(api: &Api, action: IdentityAction) -> Result<Value> {
    match action {
        IdentityAction::Config => {
            api.request(Method::GET, &["api", "identity", "config"], None, false)
        }
        IdentityAction::Token(action) => match action {
            TokenAction::List => {
                api.request(Method::GET, &["api", "identity", "cli-tokens"], None, true)
            }
            TokenAction::Create { label, ttl_hours } => api.request(
                Method::POST,
                &["api", "identity", "cli-tokens"],
                Some(&json!({"label":label,"ttlHours":ttl_hours})),
                true,
            ),
            TokenAction::Revoke { id } => api.request(
                Method::DELETE,
                &["api", "identity", "cli-tokens", &id],
                None,
                true,
            ),
        },
    }
}
pub fn admin(api: &Api, action: AdminAction) -> Result<Value> {
    match action {
        AdminAction::Users => api.request(Method::GET, &["api", "admin", "users"], None, true),
        AdminAction::User {
            id,
            disabled,
            server_admin,
        } => {
            let mut body = json!({});
            if let Some(disabled) = disabled {
                body["disabled"] = json!(disabled);
            }
            if let Some(admin) = server_admin {
                body["serverAdmin"] = json!(admin);
            }
            if body.as_object().unwrap().is_empty() {
                return Err(Failure::input(
                    "--disabled 또는 --server-admin 값을 지정하세요",
                ));
            }
            api.request(
                Method::PATCH,
                &["api", "admin", "users", &id],
                Some(&body),
                true,
            )
        }
        AdminAction::Projects => {
            api.request(Method::GET, &["api", "admin", "projects"], None, true)
        }
        AdminAction::Member {
            project,
            user,
            role,
        } => api.request(
            Method::POST,
            &["api", "admin", "projects", &project, "members"],
            Some(&json!({"userId":user,"role":role})),
            true,
        ),
        AdminAction::Invite(action) => match action {
            InviteAction::List => {
                api.request(Method::GET, &["api", "admin", "invites"], None, true)
            }
            InviteAction::Create {
                email,
                project,
                role,
                expires_hours,
            } => {
                let mut body = json!({"email":email});
                if let Some(project) = project {
                    body["projectId"] = json!(project);
                }
                if let Some(role) = role {
                    body["role"] = json!(role);
                }
                if let Some(hours) = expires_hours {
                    body["expiresHours"] = json!(hours);
                }
                api.request(
                    Method::POST,
                    &["api", "admin", "invites"],
                    Some(&body),
                    true,
                )
            }
            InviteAction::Revoke { id } => api.request(
                Method::DELETE,
                &["api", "admin", "invites", &id],
                None,
                true,
            ),
        },
        AdminAction::Settings { public_signup } => {
            if let Some(public_signup) = public_signup {
                api.request(
                    Method::PATCH,
                    &["api", "admin", "settings"],
                    Some(&json!({"publicSignup":public_signup})),
                    true,
                )
            } else {
                api.request(Method::GET, &["api", "admin", "settings"], None, true)
            }
        }
    }
}
