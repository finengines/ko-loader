use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, RwLock};

use crate::audio::process::{self, Prepared, Settings};
use crate::audio::{decode, Audio};
use crate::backup::Backup;
use crate::copies::Copies;
use crate::device::client::{Client, Identity};
use crate::device::sim::SimDevice;
use crate::device::transport::{Transport, UsbTransport};
use crate::error::{AppError, Result};
use crate::library::Library;

const DECODED_KEPT: usize = 4;
const PREPARED_LIMIT: usize = 400 * 1024 * 1024;

pub struct AppState {
    pub library: RwLock<Library>,
    pub backup: RwLock<Option<Arc<Backup>>>,
    pub copies: Copies,
    pub data_folder: PathBuf,
    pub cancel: AtomicBool,
    pub needs_restart: AtomicBool,
    pub simulated: Option<SimDevice>,
    busy: AtomicBool,
    decoded: Mutex<VecDeque<(String, Arc<Audio>)>>,
    prepared: Mutex<HashMap<(String, Settings), Arc<Prepared>>>,
}

/// Held for as long as something is talking to the device.
pub struct Busy<'a>(&'a AtomicBool);

impl Drop for Busy<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

impl AppState {
    pub fn new(data_folder: PathBuf, simulated: Option<SimDevice>) -> Result<Self> {
        Ok(Self {
            library: RwLock::default(),
            backup: RwLock::default(),
            copies: Copies::new(data_folder.join("copies"))?,
            data_folder,
            cancel: AtomicBool::new(false),
            needs_restart: AtomicBool::new(false),
            simulated,
            busy: AtomicBool::new(false),
            decoded: Mutex::default(),
            prepared: Mutex::default(),
        })
    }

    pub fn is_busy(&self) -> bool {
        self.busy.load(Ordering::SeqCst)
    }

    pub fn claim_device(&self) -> Result<Busy<'_>> {
        if self.needs_restart.load(Ordering::SeqCst) {
            return Err(AppError::msg("Turn the KO II off and on again first"));
        }
        if self.busy.swap(true, Ordering::SeqCst) {
            return Err(AppError::msg("Already talking to the KO II"));
        }
        Ok(Busy(&self.busy))
    }

    pub fn open_device(&self) -> Result<(Client<Box<dyn Transport>>, Identity)> {
        let transport: Box<dyn Transport> = match &self.simulated {
            Some(device) => Box::new(device.clone()),
            None => Box::new(UsbTransport::open()?),
        };
        self.watch(Client::open(transport))
    }

    /// Remembers faults, so nothing is sent again until the device restarts.
    pub fn watch<T>(&self, result: Result<T>) -> Result<T> {
        if result.as_ref().is_err_and(|error| error.needs_restart()) {
            self.needs_restart.store(true, Ordering::SeqCst);
        }
        result
    }

    pub fn decoded(&self, path: &str) -> Result<Arc<Audio>> {
        if let Some((_, audio)) = self.decoded.lock().unwrap().iter().find(|(p, _)| p == path) {
            return Ok(audio.clone());
        }
        let audio = Arc::new(decode::decode(path.as_ref())?);
        let mut recent = self.decoded.lock().unwrap();
        recent.push_front((path.to_string(), audio.clone()));
        recent.truncate(DECODED_KEPT);
        Ok(audio)
    }

    pub fn prepared(&self, path: &str, settings: Settings) -> Result<Arc<Prepared>> {
        let key = (path.to_string(), settings);
        if let Some(ready) = self.prepared.lock().unwrap().get(&key) {
            return Ok(ready.clone());
        }
        let ready = Arc::new(process::prepare(&*self.decoded(path)?, settings));
        let mut cache = self.prepared.lock().unwrap();
        if cache.values().map(|p| p.pcm.len() * 3).sum::<usize>() > PREPARED_LIMIT {
            cache.clear();
        }
        cache.insert(key, ready.clone());
        Ok(ready)
    }
}

impl Transport for Box<dyn Transport> {
    fn send(&mut self, frame: &[u8]) -> Result<()> {
        (**self).send(frame)
    }

    fn receive(&mut self, timeout: std::time::Duration) -> Option<Vec<u8>> {
        (**self).receive(timeout)
    }
}
