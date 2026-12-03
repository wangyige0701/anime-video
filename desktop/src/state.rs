use crate::cli::{RuntimeConfig, Snapshot};
use std::sync::{Arc, Mutex, MutexGuard};

#[derive(Clone)]
pub struct CachedState {
    inner: Arc<Mutex<CachedStateInner>>,
}

#[derive(Clone)]
pub struct CachedData {
    pub snapshot: Snapshot,
    pub snapshot_loaded: bool,
    pub runtime: Option<RuntimeConfig>,
}

struct CachedStateInner {
    snapshot: Snapshot,
    snapshot_loaded: bool,
    runtime: Option<RuntimeConfig>,
}

impl CachedState {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(Mutex::new(CachedStateInner {
                snapshot: Snapshot::stopped(),
                snapshot_loaded: false,
                runtime: None,
            })),
        }
    }

    pub fn read(&self) -> CachedData {
        let state = self.lock();
        CachedData {
            snapshot: state.snapshot.clone(),
            snapshot_loaded: state.snapshot_loaded,
            runtime: state.runtime.clone(),
        }
    }

    pub fn update_snapshot(&self, snapshot: Snapshot) {
        let mut state = self.lock();
        state.snapshot = snapshot;
        state.snapshot_loaded = true;
    }

    pub fn update_runtime(&self, runtime: RuntimeConfig) {
        self.lock().runtime = Some(runtime);
    }

    fn lock(&self) -> MutexGuard<'_, CachedStateInner> {
        self.inner.lock().unwrap_or_else(|error| error.into_inner())
    }
}

impl Default for CachedState {
    fn default() -> Self {
        Self::new()
    }
}
