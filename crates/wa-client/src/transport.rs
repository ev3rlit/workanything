use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::{sync::mpsc, time::Duration};
use tokio::sync::mpsc as channel;
use tokio_tungstenite::{connect_async, tungstenite::Message};

pub(crate) enum Control {
    Send(Value),
    Online(bool),
    Retry,
    Stop,
}
pub(crate) enum Event {
    Connecting,
    Offline,
    ConnectionError(String),
    Message(Value),
}
pub(crate) fn spawn(
    url: String,
    token: String,
    initially_online: bool,
) -> (channel::UnboundedSender<Control>, mpsc::Receiver<Event>) {
    let (tx, mut input) = channel::unbounded_channel();
    let (output, rx) = mpsc::channel();
    std::thread::Builder::new().name("wa-collaboration".into()).spawn(move || {
        let Ok(runtime) = tokio::runtime::Builder::new_current_thread().enable_all().build() else { return; };
        runtime.block_on(async move {
            let mut enabled = initially_online;
            let mut delay = 500;
            loop {
                while !enabled {
                    match input.recv().await {
                        Some(Control::Online(true) | Control::Retry) => enabled = true,
                        None | Some(Control::Stop) => return,
                        _ => {},
                    }
                }
                if output.send(Event::Connecting).is_err() { return; }
                let connect = tokio::time::timeout(Duration::from_secs(10), connect_async(&url));
                let socket = tokio::select! {
                    value = connect => match value {
                        Ok(Ok((socket,_)))=>Some(socket),
                        Ok(Err(error))=>{let message=format!("WebSocket 연결 실패: {error}").chars().take(512).collect();let _=output.send(Event::ConnectionError(message));None},
                        Err(_)=>{let _=output.send(Event::ConnectionError("WebSocket 연결 시간이 초과됐습니다".into()));None},
                    },
                    control = input.recv() => {
                        match control { None | Some(Control::Stop) => return, Some(Control::Online(value)) => enabled = value, _ => {} }
                        None
                    }
                };
                if let Some(mut socket) = socket {
                    if socket.send(Message::Text(json!({"type":"auth","token":token}).to_string().into())).await.is_ok() {
                        delay = 500;
                        let mut heartbeat = tokio::time::interval(Duration::from_secs(15));
                        loop {
                            tokio::select! {
                                control = input.recv() => match control {
                                    Some(Control::Send(value)) => { if socket.send(Message::Text(value.to_string().into())).await.is_err() { break; } },
                                    Some(Control::Online(value)) => { enabled = value; let _ = socket.close(None).await; break; },
                                    Some(Control::Retry) => { let _ = socket.close(None).await; break; },
                                    None | Some(Control::Stop) => { let _ = socket.close(None).await; return; },
                                },
                                incoming = socket.next() => match incoming {
                                    Some(Ok(Message::Text(text))) => {
                                        if text.len() > 24 * 1024 * 1024 { break; }
                                        if let Ok(value) = serde_json::from_str(&text) { if output.send(Event::Message(value)).is_err() { return; } }
                                    },
                                    Some(Ok(Message::Ping(bytes))) => { if socket.send(Message::Pong(bytes)).await.is_err() { break; } },
                                    Some(Ok(Message::Pong(_))) => {},
                                    Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                                    _ => {},
                                },
                                _ = heartbeat.tick() => { if socket.send(Message::Text(json!({"type":"ping"}).to_string().into())).await.is_err() { break; } },
                            }
                        }
                    }
                }
                if output.send(Event::Offline).is_err() { return; }
                tokio::select! {
                    _ = tokio::time::sleep(Duration::from_millis(delay)) => {},
                    control = input.recv() => match control {
                        None | Some(Control::Stop) => return,
                        Some(Control::Online(value)) => enabled = value,
                        _ => {},
                    },
                }
                delay = (delay * 17 / 10).min(10_000);
            }
        });
    }).expect("collaboration thread creation");
    (tx, rx)
}
