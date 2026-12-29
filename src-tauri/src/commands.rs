use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::{Duration, Instant, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::ipc::Response;
use tauri::{AppHandle, Emitter, Runtime, State};

use crate::audio::process::{self, Settings};
use crate::audio::wav;
use crate::backup::{self, Backup};
use crate::device::client::{space_for, Slot, SoundInfo, Storage, Upload};
use crate::device::transport;
use crate::error::{AppError, Result};
use crate::library::{Library, Listing};
use crate::state::AppState;
use crate::sync::{self, Plan, Report};

const MAX_SECONDS: f32 = 40.0;
const MAX_BACKUP_DAYS: u64 = 7;
const WAVE_COLUMNS: usize = 160;
const NAME_LENGTH: usize = crate::device::client::NAME_LIMIT;

// ---- library

#[tauri::command(async)]
pub fn library_scan(state: State<AppState>, roots: Vec<String>) -> usize {
    let library = Library::scan(&roots);
    let count = library.len();
    *state.library.write().unwrap() = library;
    count
}

#[tauri::command(async)]
pub fn library_browse(state: State<AppState>, folder: String, query: String, kind: Option<String>) -> Listing {
    state.library.read().unwrap().browse(&folder, &query, kind.as_deref())
}

// ---- sounds

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreparedInfo {
    name: String,
    settings: Settings,
    suggested: Settings,
    bytes: usize,
    seconds: f32,
    gain_db: f32,
    source_rate: u32,
    source_stereo: bool,
    /// Size with nothing done to it beyond the device's own limits.
    full_bytes: usize,
    too_long: bool,
    wave: Vec<f32>,
}

#[tauri::command(async)]
pub fn sample_original(state: State<AppState>, path: String) -> Result<Response> {
    Ok(Response::new(wav::from_audio(&*state.decoded(&path)?)))
}

#[tauri::command(async)]
pub fn sample_prepare(
    state: State<AppState>,
    path: String,
    is_loop: bool,
    settings: Option<Settings>,
) -> Result<PreparedInfo> {
    let source = state.decoded(&path)?;
    let suggested = process::suggest(&source, is_loop);
    let settings = settings.unwrap_or(suggested);
    let ready = state.prepared(&path, settings)?;
    let full_rate = source.rate.min(process::FULL_RATE) as f32;
    Ok(PreparedInfo {
        name: short_name(&path),
        settings,
        suggested,
        bytes: ready.pcm.len(),
        seconds: ready.audio.seconds(),
        gain_db: ready.gain_db,
        source_rate: source.rate,
        source_stereo: source.channels == 2,
        full_bytes: (source.seconds() * full_rate) as usize * source.channels * 2,
        too_long: ready.audio.seconds() > MAX_SECONDS,
        wave: process::waveform(&ready.audio, WAVE_COLUMNS),
    })
}

#[tauri::command(async)]
pub fn sample_prepared(state: State<AppState>, path: String, settings: Settings) -> Result<Response> {
    let ready = state.prepared(&path, settings)?;
    Ok(Response::new(wav::write(&ready.pcm, ready.audio.channels as u16, ready.audio.rate)))
}

/// Plays from the copy on this Mac, so listening never touches the device.
#[tauri::command(async)]
pub fn sound_preview(state: State<AppState>, crc: u32, bytes: u32) -> Result<Response> {
    if state.copies.has(crc, bytes) {
        return Ok(Response::new(state.copies.load(crc, bytes)?));
    }
    let backup = state.backup.read().unwrap().clone();
    let found = backup.as_ref().and_then(|b| b.sounds.iter().find(|(_, s)| s.info.crc == crc).map(|(slot, _)| *slot));
    match (backup, found) {
        (Some(backup), Some(slot)) => Ok(Response::new(backup.wav(slot)?)),
        _ => Err(AppError::msg("No copy of this sound on your Mac yet")),
    }
}

fn short_name(path: &str) -> String {
    let file = path.rsplit('/').next().unwrap_or(path);
    tidy_name(file.rsplit_once('.').map_or(file, |(stem, _)| stem))
}

/// The device refuses names over 16 characters. Pack names usually come first, so keep the end.
fn tidy_name(name: &str) -> String {
    let clean: String = name.chars().map(|c| if c.is_ascii_alphanumeric() || "#+&'".contains(c) { c } else { ' ' }).collect();
    let mut words: Vec<&str> = clean.split_whitespace().collect();
    while words.len() > 1 && words.join(" ").len() > NAME_LENGTH {
        words.remove(0);
    }
    let name: String = words.join(" ").chars().take(NAME_LENGTH).collect();
    if name.is_empty() { "sample".into() } else { name }
}

// ---- what's on the device

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceSound {
    slot: u16,
    bytes: u32,
    #[serde(flatten)]
    info: SoundInfo,
    projects: Vec<u8>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    live: bool,
    firmware: String,
    capacity: u64,
    free: u64,
    sounds: Vec<DeviceSound>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    name: String,
    modified_ms: u64,
    age_days: u64,
    snapshot: Snapshot,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceStatus {
    plugged_in: bool,
    needs_restart: bool,
}

/// What a 128 MB KO II reports, for estimates before the device is connected.
const ESTIMATED_CAPACITY: u64 = 127_801_344;

type KnownSounds = BTreeMap<u16, (u32, SoundInfo)>;

fn projects(backup: Option<&Backup>, slot: u16) -> Vec<u8> {
    backup.and_then(|b| b.used_by.get(&slot)).map(|p| p.iter().copied().collect()).unwrap_or_default()
}

/// Only looks for the USB port. Unplugging or restarting clears a fault.
#[tauri::command(async)]
pub fn device_status(state: State<AppState>) -> DeviceStatus {
    let plugged_in = state.simulated.is_some() || transport::is_plugged_in();
    if !plugged_in {
        state.needs_restart.store(false, Ordering::SeqCst);
    }
    DeviceStatus { plugged_in, needs_restart: state.needs_restart.load(Ordering::SeqCst) }
}

#[tauri::command(async)]
pub fn backup_load(state: State<AppState>, folder: String) -> Result<Option<BackupInfo>> {
    let Some(path) = backup::newest(folder.as_ref()) else { return Ok(None) };
    let backup = Arc::new(backup::read(&path)?);
    let sounds: Vec<DeviceSound> = backup
        .sounds
        .iter()
        .map(|(slot, s)| DeviceSound {
            slot: *slot,
            bytes: s.bytes,
            info: s.info.clone(),
            projects: projects(Some(&backup), *slot),
        })
        .collect();
    let used: u64 = sounds.iter().map(|s| space_for(s.bytes as u64)).sum();
    let info = BackupInfo {
        name: path.file_name().unwrap_or_default().to_string_lossy().into_owned(),
        modified_ms: backup.modified.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64),
        age_days: backup.age_days(),
        snapshot: Snapshot {
            live: false,
            firmware: String::new(),
            capacity: ESTIMATED_CAPACITY,
            free: ESTIMATED_CAPACITY.saturating_sub(used),
            sounds,
        },
    };
    *state.backup.write().unwrap() = Some(backup);
    Ok(Some(info))
}

#[tauri::command(async)]
pub fn device_connect(state: State<AppState>) -> Result<Snapshot> {
    let _busy = state.claim_device()?;
    let result = read_device(&state);
    state.watch(result)
}

fn cache_path(state: &AppState, serial: &str) -> PathBuf {
    state.data_folder.join(format!("device-{serial}.json"))
}

fn read_cache(path: &Path) -> KnownSounds {
    fs::read(path).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default()
}

/// Read-only. Names already known from the backup or last time aren't asked for again.
fn read_device(state: &AppState) -> Result<Snapshot> {
    let backup = state.backup.read().unwrap().clone();
    let (mut client, identity) = state.open_device()?;
    let cache = cache_path(state, &identity.serial);
    let mut known = read_cache(&cache);
    if let Some(backup) = &backup {
        let cached_at = fs::metadata(&cache).and_then(|m| m.modified()).unwrap_or(UNIX_EPOCH);
        let from_backup = backup.sounds.iter().map(|(slot, s)| (*slot, (s.bytes, s.info.clone())));
        // Whichever saw the device last knows best.
        if backup.modified > cached_at {
            known.extend(from_backup);
        } else {
            from_backup.for_each(|(slot, sound)| {
                known.entry(slot).or_insert(sound);
            });
        }
    }
    let Storage { capacity, free } = client.storage()?;
    let mut current = KnownSounds::new();
    for listed in client.list()? {
        let slot: u16 = listed.slot.into();
        let info = match known.get(&slot) {
            Some((bytes, info)) if *bytes == listed.bytes => info.clone(),
            _ => client.info(listed.slot)?,
        };
        current.insert(slot, (listed.bytes, info));
    }
    let _ = serde_json::to_vec(&current).map(|bytes| fs::write(&cache, bytes));
    let sounds = current
        .into_iter()
        .map(|(slot, (bytes, info))| DeviceSound { slot, bytes, info, projects: projects(backup.as_deref(), slot) })
        .collect();
    Ok(Snapshot { live: true, firmware: identity.firmware, capacity, free, sounds })
}

// ---- sending

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Addition {
    slot: Slot,
    path: String,
    name: String,
    settings: Settings,
}

/// Stops the Mac sleeping half-way through a transfer.
struct StayAwake(Option<Child>);

impl StayAwake {
    fn start() -> Self {
        let pid = std::process::id().to_string();
        Self(Command::new("caffeinate").args(["-i", "-w", &pid]).spawn().ok())
    }
}

impl Drop for StayAwake {
    fn drop(&mut self) {
        if let Some(child) = &mut self.0 {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

#[tauri::command(async)]
pub fn sync_start<R: Runtime>(
    app: AppHandle<R>,
    state: State<AppState>,
    remove: Vec<Slot>,
    add: Vec<Addition>,
    expected: BTreeMap<u16, u32>,
) -> Result<Report> {
    let backup = state.backup.read().unwrap().clone();
    if backup.as_ref().is_none_or(|b| b.age_days() > MAX_BACKUP_DAYS) {
        return Err(AppError::msg("Make a fresh backup in PatchStudio first. The last one is over a week old or missing"));
    }
    let add = add
        .into_iter()
        .map(|item| {
            let ready = state.prepared(&item.path, item.settings)?;
            if ready.audio.seconds() > MAX_SECONDS {
                return Err(AppError::msg(format!("{} is longer than 40 seconds", item.name)));
            }
            let bank = u16::from(item.slot) / 100;
            let upload = Upload {
                name: tidy_name(&item.name),
                channels: ready.audio.channels as u16,
                rate: ready.audio.rate,
                pcm: ready.pcm.clone(),
                keys: matches!(bank, 4 | 5),
            };
            Ok((item.slot, upload))
        })
        .collect::<Result<Vec<_>>>()?;

    let _busy = state.claim_device()?;
    let _awake = StayAwake::start();
    state.cancel.store(false, Ordering::SeqCst);
    let (mut client, identity) = state.open_device()?;
    let plan = Plan { remove, add, expected };
    let mut last = Instant::now() - Duration::from_secs(1);
    let mut last_step = (String::new(), None);
    let report = sync::run(
        &mut client,
        &plan,
        &state.copies,
        backup.as_deref(),
        || state.cancel.load(Ordering::SeqCst),
        |progress| {
            let step = (progress.stage.to_string(), progress.slot);
            if step != last_step || last.elapsed() > Duration::from_millis(80) {
                last = Instant::now();
                last_step = step;
                let _ = app.emit("sync-progress", progress);
            }
        },
    );
    let cache = cache_path(&state, &identity.serial);
    let mut known = read_cache(&cache);
    for (slot, sound) in plan.add.iter().filter(|(slot, _)| report.added.contains(&(*slot).into())) {
        let info = SoundInfo {
            name: sound.name.clone(),
            channels: sound.channels,
            rate: sound.rate,
            crc: crc32fast::hash(&sound.pcm),
        };
        known.insert((*slot).into(), (sound.pcm.len() as u32, info));
    }
    let _ = serde_json::to_vec(&known).map(|bytes| fs::write(&cache, bytes));
    if report.needs_restart {
        state.needs_restart.store(true, Ordering::SeqCst);
    }
    Ok(report)
}

#[tauri::command]
pub fn sync_cancel(state: State<AppState>) {
    state.cancel.store(true, Ordering::SeqCst);
}

#[cfg(test)]
mod tests {
    use super::short_name;

    #[test]
    fn names_fit_the_device_and_keep_the_useful_end() {
        assert_eq!(short_name("/a/SM101_-_Hard_Kick_04.wav"), "Hard Kick 04");
        assert_eq!(short_name("/a/Dropgun_UKG_Vocal_Chop_Smooth_12.wav"), "Chop Smooth 12");
        assert_eq!(short_name("/a/averyveryverylongsinglename.aif"), "averyveryverylon");
        assert_eq!(short_name("/a/日本.wav"), "sample");
        assert_eq!(super::tidy_name("kick no.4 a/b"), "kick no 4 a b");
    }
}
