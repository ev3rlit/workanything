use crate::{
    api::{Api, Result},
    plugins::write,
};
use clap::Subcommand;
use reqwest::Method;
use serde_json::{json, Value};
use std::path::PathBuf;

#[derive(Subcommand)]
pub enum SnapshotAction {
    /// 자체 서버에 고정 버전을 발행합니다. ticket 공유의 읽기 token은 이 결과에서만 출력합니다.
    Publish {
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        revision: Option<String>,
        #[arg(long,default_value="members",value_parser=["members","ticket"])]
        visibility: String,
        #[arg(long)]
        title: Option<String>,
    },
    List {
        #[arg(long)]
        canvas: String,
    },
    View {
        id: String,
        #[arg(long)]
        generation: u32,
        #[arg(long, env = "WA_SNAPSHOT_TICKET", hide_env_values = true)]
        ticket: Option<String>,
    },
    Download {
        id: String,
        #[arg(long)]
        generation: u32,
        #[arg(long, env = "WA_SNAPSHOT_TICKET", hide_env_values = true)]
        ticket: Option<String>,
        #[arg(long)]
        output: PathBuf,
    },
    /// 이전 고정 버전을 보존하며 새 generation을 발행합니다.
    Update {
        id: String,
        #[arg(long)]
        expected_generation: u32,
        #[arg(long)]
        revision: Option<String>,
        #[arg(long)]
        title: Option<String>,
    },
    Revoke {
        id: String,
    },
    /// 이전 읽기 token을 즉시 무효화하고 새 token을 한번 출력합니다.
    RotateTicket {
        id: String,
    },
}
pub fn run(api: &Api, action: SnapshotAction) -> Result<Value> {
    match action{
    SnapshotAction::Publish{canvas,revision,visibility,title}=>api.request(Method::POST,&["api","canvases",&canvas,"snapshots"],Some(&json!({"revision":revision,"visibility":visibility,"title":title})),true),
    SnapshotAction::List{canvas}=>api.request(Method::GET,&["api","canvases",&canvas,"snapshots"],None,true),
    SnapshotAction::View{id,generation,ticket}=>api.snapshot_request(&["api","snapshots",&id,"versions",&generation.to_string()],ticket.as_deref()),
    SnapshotAction::Download{id,generation,ticket,output}=>{
        let value=api.snapshot_request(&["api","snapshots",&id,"versions",&generation.to_string(),"download"],ticket.as_deref())?;write(&output,&value)?;Ok(json!({"output":output,"snapshot":value["snapshot"],"assetsIncluded":true}))
    },
    SnapshotAction::Update{id,expected_generation,revision,title}=>api.request(Method::PATCH,&["api","snapshots",&id],Some(&json!({"expectedGeneration":expected_generation,"revision":revision,"title":title})),true),
    SnapshotAction::Revoke{id}=>api.request(Method::DELETE,&["api","snapshots",&id],None,true),
    SnapshotAction::RotateTicket{id}=>api.request(Method::POST,&["api","snapshots",&id,"ticket"],Some(&json!({})),true),
}
}
