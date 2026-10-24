use serde_json::Value;
use std::sync::mpsc::{channel, Receiver, Sender};
use wa_client::{ApiClient, Auth};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DocumentScope {
    pub epoch: u64,
    pub canvas: String,
    pub project: String,
    pub subject: String,
}

pub enum ResultEvent {
    ImportReady {
        canvas: String,
        result: Result<wa_canvas::ImportedDocument, String>,
    },
    ImportAssets {
        canvas: String,
        result: Result<(Vec<wa_core::Object>, Vec<String>), String>,
    },
    WebAsset {
        canvas: String,
        object_id: String,
        source: String,
        source_identity: String,
        subject: String,
        request: u64,
        result: Result<(Vec<u8>, String), String>,
    },
    DeviceStart {
        canvas: String,
        generation: String,
        result: Result<wa_device::DeviceService, String>,
    },
    Auth(Result<(ApiClient, Auth), String>),
    Json {
        key: String,
        result: Result<Value, String>,
    },
    Asset {
        scope: DocumentScope,
        id: String,
        result: Result<Vec<u8>, String>,
    },
    Attachment {
        scope: DocumentScope,
        kind: String,
        result: Result<Value, String>,
    },
}

pub struct Jobs {
    sender: Sender<ResultEvent>,
    receiver: Receiver<ResultEvent>,
    pub pending: usize,
}
impl Default for Jobs {
    fn default() -> Self {
        let (sender, receiver) = channel();
        Self {
            sender,
            receiver,
            pending: 0,
        }
    }
}
impl Jobs {
    pub fn spawn(
        &mut self,
        ctx: &egui::Context,
        work: impl FnOnce() -> ResultEvent + Send + 'static,
    ) {
        self.pending += 1;
        let sender = self.sender.clone();
        let ctx = ctx.clone();
        std::thread::spawn(move || {
            let result = work();
            let _ = sender.send(result);
            ctx.request_repaint();
        });
    }
    pub fn poll(&mut self) -> Option<ResultEvent> {
        let event = self.receiver.try_recv().ok()?;
        self.pending = self.pending.saturating_sub(1);
        Some(event)
    }
    pub fn api(
        &mut self,
        ctx: &egui::Context,
        api: ApiClient,
        key: impl Into<String>,
        method: &str,
        path: String,
        body: Option<Value>,
    ) {
        let method = method.to_owned();
        let key = key.into();
        self.spawn(ctx, move || ResultEvent::Json {
            key,
            result: api
                .request(&method, &path, body.as_ref())
                .map_err(|e| e.to_string()),
        });
    }
}
