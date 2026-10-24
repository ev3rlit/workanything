//! Ordered private persistence on one worker. Only durable completions release
//! outgoing edits; a newer save may coalesce metadata, never CRDT deltas.
use crate::{
    cache::{Cache, Saved},
    Error, Result,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use std::sync::{mpsc, Arc, Condvar, Mutex};
use yrs::{updates::decoder::Decode, Doc, ReadTxn, StateVector, Transact, Update};

pub(crate) struct Metadata {
    pub role: String,
    pub revision: String,
    pub pending: usize,
    pub commands: Vec<wa_core::Command>,
    pub server_state: Vec<u8>,
}
struct Pending {
    updates: Vec<Vec<u8>>,
    bytes: usize,
    generation: u64,
    metadata: Metadata,
}
#[derive(Default)]
struct Shared {
    pending: Option<Pending>,
    stop: bool,
}
pub(crate) struct AsyncCache {
    shared: Arc<(Mutex<Shared>, Condvar)>,
    rx: mpsc::Receiver<(u64, std::result::Result<(), String>)>,
    vector: StateVector,
    pub generation: u64,
    pub completed: u64,
    pub error: Option<String>,
    attempted: u64,
    worker: Option<std::thread::JoinHandle<()>>,
}
impl AsyncCache {
    pub fn new(cache: Cache, doc: &Doc, wake: Arc<dyn Fn() + Send + Sync>) -> Self {
        let initial = wa_core::state(doc);
        let shared = Arc::new((Mutex::new(Shared::default()), Condvar::new()));
        let state = shared.clone();
        let (tx, rx) = mpsc::channel();
        let worker = std::thread::Builder::new()
            .name("wa-local-storage".into())
            .spawn(move || {
                let mirror = wa_core::load(&initial);
                loop {
                    let job = {
                        let (lock, cv) = &*state;
                        let mut shared = lock.lock().unwrap();
                        while shared.pending.is_none() && !shared.stop {
                            shared = cv.wait(shared).unwrap();
                        }
                        match shared.pending.take() {
                            Some(job) => job,
                            None => break,
                        }
                    };
                    let result = (|| -> std::result::Result<(), String> {
                        let mirror = mirror.as_ref().map_err(ToString::to_string)?;
                        for bytes in job.updates {
                            let update =
                                Update::decode_v1(&bytes).map_err(|error| error.to_string())?;
                            mirror
                                .transact_mut()
                                .apply_update(update)
                                .map_err(|error| error.to_string())?;
                        }
                        let bytes = wa_core::state(mirror);
                        if bytes.len() > wa_core::MAX_STATE_BYTES {
                            return Err(
                                "기기 저장 크기 제한 초과; 메모리 원문을 보존했습니다".into()
                            );
                        }
                        let m = job.metadata;
                        cache
                            .save(&Saved {
                                version: 1,
                                state: STANDARD.encode(bytes),
                                role: m.role,
                                revision: m.revision,
                                pending: m.pending,
                                commands: m.commands,
                                server_state: STANDARD.encode(m.server_state),
                            })
                            .map_err(|error| error.to_string())
                    })();
                    if tx.send((job.generation, result)).is_err() {
                        break;
                    }
                    wake();
                }
            })
            .expect("private persistence worker");
        Self {
            shared,
            rx,
            vector: doc.transact().state_vector(),
            generation: 0,
            completed: 0,
            error: None,
            attempted: 0,
            worker: Some(worker),
        }
    }
    pub fn submit(&mut self, doc: &Doc, metadata: Metadata) -> Result<()> {
        let update = wa_core::diff(doc, &self.vector);
        let (lock, cv) = &*self.shared;
        let mut state = lock.lock().unwrap();
        if state.pending.as_ref().map_or(0, |pending| pending.bytes) + update.len()
            > wa_core::MAX_STATE_BYTES * 2
        {
            return Err(Error::Message(
                "기기 저장 대기 한도 초과; 변경을 메모리에 보존했습니다. 저장 상태를 확인하세요"
                    .into(),
            ));
        }
        self.generation += 1;
        if let Some(pending) = &mut state.pending {
            pending.bytes += update.len();
            pending.updates.push(update);
            pending.metadata = metadata;
            pending.generation = self.generation;
        } else {
            state.pending = Some(Pending {
                bytes: update.len(),
                updates: vec![update],
                generation: self.generation,
                metadata,
            });
        }
        self.vector = doc.transact().state_vector();
        cv.notify_one();
        Ok(())
    }
    fn complete(&mut self, (generation, result): (u64, std::result::Result<(), String>)) {
        self.attempted = generation;
        match result {
            Ok(()) => {
                self.completed = generation;
                self.error = None;
            }
            Err(error) => self.error = Some(error),
        }
    }
    pub fn poll(&mut self) -> bool {
        let mut changed = false;
        while let Ok(result) = self.rx.try_recv() {
            self.complete(result);
            changed = true;
        }
        changed
    }
    pub fn wait(&mut self) -> Result<()> {
        self.poll();
        while self.completed < self.generation {
            if self.attempted == self.generation {
                if let Some(error) = &self.error {
                    return Err(Error::Message(error.clone()));
                }
            }
            let result = self
                .rx
                .recv()
                .map_err(|_| Error::Message("기기 저장 worker가 종료됐습니다".into()))?;
            self.complete(result);
        }
        Ok(())
    }
}
impl Drop for AsyncCache {
    fn drop(&mut self) {
        let (lock, cv) = &*self.shared;
        lock.lock().unwrap().stop = true;
        cv.notify_one();
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}
