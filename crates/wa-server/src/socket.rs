use crate::routes::{apply_update, UpdateInput};
use crate::*;
use axum::extract::{
    ws::{Message, WebSocket, WebSocketUpgrade},
    Path, State,
};
use futures_util::SinkExt;
use std::sync::atomic::Ordering;
use std::{collections::VecDeque, time::Instant};

const MAX_PENDING_APPLIED: usize = 128;
#[derive(Default)]
struct AppliedTracker(VecDeque<(String, &'static str, Instant)>);
impl AppliedTracker {
    fn sent(&mut self, revision: &str, phase: &'static str, at: Instant) {
        if self.0.iter().any(|entry| entry.0 == revision) {
            return;
        }
        if self.0.len() == MAX_PENDING_APPLIED {
            self.0.pop_front();
        }
        self.0.push_back((revision.into(), phase, at));
    }
    fn applied(&mut self, revision: &str) -> Option<(&'static str, std::time::Duration)> {
        let index = self.0.iter().position(|entry| entry.0 == revision)?;
        let (_, phase, at) = self.0.remove(index)?;
        // A browser may coalesce intermediate revisions before its next paint.
        // Retire them without inventing individual application observations.
        self.0.drain(..index);
        Some((phase, at.elapsed()))
    }
}
async fn send_document(socket: &mut WebSocket, value: Value, applied: &mut AppliedTracker) -> bool {
    let phase = if value["type"] == "sync" {
        "sync"
    } else {
        "update"
    };
    let revision = value["revision"].as_str().map(str::to_owned);
    let at = Instant::now();
    if !send(socket, value).await {
        return false;
    }
    if let Some(revision) = revision {
        applied.sent(&revision, phase, at);
    }
    true
}
pub(crate) async fn ws(
    State(app): State<App>,
    Path(id): Path<String>,
    upgrade: WebSocketUpgrade,
) -> Response {
    upgrade
        .max_message_size(24 * 1024 * 1024)
        .on_upgrade(move |socket| session(app, id, socket))
}
async fn send(socket: &mut WebSocket, value: Value) -> bool {
    socket
        .send(Message::Text(value.to_string().into()))
        .await
        .is_ok()
}
fn access(app: &App, token: &str, canvas: &str) -> ApiResult<(String, String)> {
    let s = app.store.lock().unwrap();
    let user = s.authenticate(token)?;
    let role = s.role(&user, &s.canvas_project(canvas)?, false)?;
    Ok((user, role))
}
async fn session(app: App, canvas: String, mut socket: WebSocket) {
    let first = tokio::time::timeout(std::time::Duration::from_secs(10), socket.recv()).await;
    let Ok(Some(Ok(Message::Text(first)))) = first else {
        return;
    };
    let Ok(first) = serde_json::from_str::<Value>(&first) else {
        return;
    };
    if first["type"] != "auth" {
        send(&mut socket, ApiError::unauthorized().value()).await;
        return;
    }
    let token = first["token"].as_str().unwrap_or_default().to_owned();
    let (user, role) = match access(&app, &token, &canvas) {
        Ok(v) => v,
        Err(e) => {
            send(&mut socket, e.value()).await;
            return;
        }
    };
    let client = store::id();
    let mut rx = app.events.subscribe();
    let snapshot = {
        let s = app.store.lock().unwrap();
        s.canvas(&user,&canvas).map(|v|json!({"type":"sync","state":v["state"],"revision":v["revision"],"role":role,"userId":user,"clientId":client}))
    };
    let snapshot = match snapshot {
        Ok(v) => v,
        Err(e) => {
            send(&mut socket, e.value()).await;
            return;
        }
    };
    let mut applied = AppliedTracker::default();
    if !send_document(&mut socket, snapshot, &mut applied).await {
        return;
    }
    app.connections.fetch_add(1, Ordering::Relaxed);
    let mut heartbeat = tokio::time::interval(std::time::Duration::from_secs(15));
    let mut last_message = std::time::Instant::now();
    loop {
        tokio::select! {
            incoming=socket.recv()=>{
                let Some(Ok(incoming))=incoming else{break;};
                let (_,current_role)=match access(&app,&token,&canvas){Ok(v)=>v,Err(e)=>{send(&mut socket,e.value()).await;break;}};
                last_message=std::time::Instant::now();
                match incoming{
                    Message::Text(text)=>{
                        let value:Value=match serde_json::from_str(&text){Ok(v)=>v,Err(_)=>{send(&mut socket,ApiError::bad("VALIDATION_FAILED","JSON 형식 오류").value()).await;continue;}};
                        match value["type"].as_str(){
                            Some("command")=>{
                                let request_id=value["command"]["idempotencyKey"].as_str().unwrap_or_default().to_owned();
                                let command=serde_json::from_value::<wa_core::Command>(value["command"].clone());
                                let outcome=match command {
                                    Ok(command)=>{
                                        let mut store=app.store.lock().unwrap();
                                        store.apply(&user,&canvas,store::ApplyRequest{
                                            key:&command.idempotency_key,payload:&value["command"],expected:command.expected_revision.as_deref(),command:Some(&command),update:None,
                                        })
                                    },
                                    Err(_)=>Err(ApiError::bad("VALIDATION_FAILED","공통 명령 형식 오류")),
                                };
                                match outcome {
                                    Ok((result,event))=>{
                                        // Deliver this user's CRDT origin before its ACK. The
                                        // ordinary broadcast also reaches all existing clients;
                                        // duplicate application of its update is idempotent.
                                        let result=publish(&app,(result,event.clone()));
                                        if let Some(event)=event {if !send_document(&mut socket,event,&mut applied).await{break;}}
                                        if !send(&mut socket,json!({"type":"ack","command":true,"requestId":request_id,"revision":result["revision"],"storage":result["storage"],"replayed":result["replayed"]})).await{break;}
                                    },
                                    Err(error)=>{let mut value=error.value();value["requestId"]=json!(request_id);if !send(&mut socket,value).await{break;}}
                                }
                            }
                            Some("update")=>{
                                if current_role=="viewer"{send(&mut socket,ApiError::forbidden().value()).await;continue;}
                                let input=UpdateInput{update:value["update"].as_str().unwrap_or_default().into(),idempotency_key:value["idempotencyKey"].as_str().unwrap_or_default().into()};
                                match apply_update(&app,&user,&canvas,&input){
                                    Ok(v)=>{if !send(&mut socket,json!({"type":"ack","requestId":input.idempotency_key,"revision":v["revision"],"storage":v["storage"]})).await{break;}},
                                    Err(e)=>{if !send(&mut socket,e.value()).await{break;}}
                                }
                            }
                            Some("presence")=>{
                                if text.len()>16_384{continue;}
                                if let Some(revision)=value["appliedRevision"].as_str() {
                                    if let Some((phase,elapsed))=applied.applied(revision) {
                                        metrics::get().peer_applied.with_label_values(&[phase]).observe(elapsed.as_secs_f64());
                                    }
                                }
                                let mut presence=value;
                                presence["userId"]=json!(user);presence["clientId"]=json!(client);presence["canvasId"]=json!(canvas);
                                presence["name"]=app.store.lock().unwrap().user(&user).unwrap_or(Value::Null)["name"].clone();
                                let _=app.events.send(presence);
                            }
                            Some("ping")=>{send(&mut socket,json!({"type":"pong"})).await;}
                            _=>{send(&mut socket,ApiError::bad("PROTOCOL_ERROR","알 수 없는 메시지").value()).await;}
                        }
                    }
                    Message::Ping(bytes)=>{if socket.send(Message::Pong(bytes)).await.is_err(){break;}}
                    Message::Pong(_)=>{}
                    Message::Close(_)=>break,
                    _=>{}
                }
            }
            event=rx.recv()=>{
                match event{
                    Ok(event)=>{
                        let (_,current_role)=match access(&app,&token,&canvas){Ok(v)=>v,Err(e)=>{send(&mut socket,e.value()).await;break;}};
                        if event["type"]=="permissions"{
                            if !send(&mut socket,json!({"type":"role","role":current_role})).await{break;}
                        }else if event["type"]=="update" && event["canvasId"]==canvas{
                            if !send_document(&mut socket,event,&mut applied).await{break;}
                        }else if (event["type"]=="plugins" || event["canvasId"]==canvas) && !send(&mut socket,event).await{break;}
                    }
                    Err(broadcast::error::RecvError::Lagged(_))=>{send(&mut socket,ApiError::conflict("RESYNC_REQUIRED","최신 상태로 재연결하세요").value()).await;break;}
                    Err(_)=>break
                }
            }
            _=heartbeat.tick()=>{
                if last_message.elapsed()>std::time::Duration::from_secs(45){break;}
                if let Err(e)=access(&app,&token,&canvas){send(&mut socket,e.value()).await;break;}
                if socket.send(Message::Ping(vec![].into())).await.is_err(){break;}
            }
        }
    }
    app.connections.fetch_sub(1, Ordering::Relaxed);
    let _ = app.events.send(
        json!({"type":"presence","canvasId":canvas,"userId":user,"clientId":client,"left":true}),
    );
    let _ = socket.close().await;
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn application_tracker_is_bounded_and_only_counts_known_once_acknowledged_revisions() {
        let mut tracker = AppliedTracker::default();
        let started = Instant::now() - std::time::Duration::from_millis(50);
        tracker.sent("initial", "sync", started);
        tracker.sent("initial", "update", Instant::now());
        assert!(tracker.applied("invented").is_none());
        let (phase, duration) = tracker.applied("initial").unwrap();
        assert_eq!(phase, "sync");
        assert!(duration >= std::time::Duration::from_millis(50));
        assert!(tracker.applied("initial").is_none());
        for index in 0..130 {
            tracker.sent(&index.to_string(), "update", Instant::now());
        }
        assert_eq!(tracker.0.len(), MAX_PENDING_APPLIED);
        assert!(tracker.applied("0").is_none());
        assert_eq!(tracker.applied("128").unwrap().0, "update");
        assert_eq!(tracker.0.len(), 1);
        assert!(tracker.applied("127").is_none());
        assert!(tracker.applied("129").is_some());
    }
}
