//! Reads `.pak` backups. Never writes them.

use std::collections::{BTreeMap, BTreeSet};
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use walkdir::WalkDir;

use crate::audio::wav;
use crate::device::client::SoundInfo;
use crate::error::{AppError, Result};

#[derive(Debug, Clone)]
pub struct BackupSound {
    pub info: SoundInfo,
    pub bytes: u32,
    pub entry: String,
}

#[derive(Debug, Clone)]
pub struct Backup {
    pub path: PathBuf,
    pub modified: SystemTime,
    pub sounds: BTreeMap<u16, BackupSound>,
    /// Slot number to the projects (1 to 9) with a pad using it.
    pub used_by: BTreeMap<u16, BTreeSet<u8>>,
}

pub fn newest(folder: &Path) -> Option<PathBuf> {
    if folder.as_os_str().is_empty() || !folder.is_dir() {
        return None;
    }
    WalkDir::new(folder)
        .max_depth(3)
        .into_iter()
        .filter_map(|item| item.ok())
        .filter(|item| item.path().extension().is_some_and(|e| e.eq_ignore_ascii_case("pak")))
        .max_by_key(|item| item.metadata().ok().and_then(|m| m.modified().ok()))
        .map(|item| item.into_path())
}

fn broken(error: impl std::fmt::Display) -> AppError {
    AppError::msg(format!("That backup couldn't be read: {error}"))
}

pub fn read(path: &Path) -> Result<Backup> {
    let file = File::open(path)?;
    let modified = file.metadata()?.modified()?;
    let mut archive = zip::ZipArchive::new(file).map_err(broken)?;
    let mut backup =
        Backup { path: path.to_path_buf(), modified, sounds: BTreeMap::new(), used_by: BTreeMap::new() };

    for index in 0..archive.len() {
        let mut item = archive.by_index(index).map_err(broken)?;
        let entry = item.name().to_string();
        let relative = entry.trim_start_matches('/').to_string();
        if let Some(file_name) = relative.strip_prefix("sounds/").filter(|n| n.to_lowercase().ends_with(".wav")) {
            let (slot, name) = slot_and_name(file_name)?;
            let mut bytes = Vec::with_capacity(item.size() as usize);
            item.read_to_end(&mut bytes)?;
            let sound = wav::parse(&bytes).ok_or_else(|| broken(format!("{file_name} can't be read")))?;
            let info = SoundInfo {
                name,
                channels: sound.channels,
                rate: sound.rate,
                crc: crc32fast::hash(sound.pcm),
            };
            backup.sounds.insert(slot, BackupSound { info, bytes: sound.pcm.len() as u32, entry });
        } else if let Some(project) = relative.strip_prefix("projects/P").and_then(|n| n.strip_suffix(".tar")) {
            let Ok(project) = project.parse::<u8>() else { continue };
            let mut bytes = Vec::new();
            item.read_to_end(&mut bytes)?;
            for slot in slots_used(&bytes)? {
                backup.used_by.entry(slot).or_default().insert(project);
            }
        }
    }
    if backup.sounds.is_empty() {
        return Err(AppError::msg("That backup has no sounds in it"));
    }
    Ok(backup)
}

/// "001 Kick 1.wav", or just "172.wav" for a sound that was never named.
fn slot_and_name(file_name: &str) -> Result<(u16, String)> {
    let stem = &file_name[..file_name.len() - 4];
    let (slot, name) = stem.split_once(' ').unwrap_or((stem, ""));
    let slot = slot.parse().map_err(|_| broken(format!("{file_name} has no slot number")))?;
    Ok((slot, name.to_string()))
}

const TAR_BLOCK: usize = 512;

/// Each pad file stores its sound slot in bytes 1 and 2. Anything unreadable is
/// an error, because guessing "unused" could cost someone a sound they need.
///
/// Read by hand because the KO II leaves the size of folders blank, which the
/// `tar` crate rejects.
fn slots_used(project: &[u8]) -> Result<BTreeSet<u16>> {
    let mut slots = BTreeSet::new();
    let mut at = 0;
    while let Some(header) = project.get(at..at + TAR_BLOCK).filter(|h| h[0] != 0) {
        let text = |range: std::ops::Range<usize>| {
            String::from_utf8_lossy(&header[range]).trim_matches(|c| c == '\0' || c == ' ').to_string()
        };
        let size = match text(124..136).as_str() {
            "" => 0,
            octal => usize::from_str_radix(octal, 8).map_err(broken)?,
        };
        let body = at + TAR_BLOCK..at + TAR_BLOCK + size;
        let content = project.get(body.clone()).ok_or_else(|| broken("a project is cut short"))?;
        let is_file = matches!(header[156], b'0' | 0);
        if is_file && text(0..100).trim_start_matches("./").starts_with("pads/") && size >= 3 {
            let slot = u16::from_le_bytes([content[1], content[2]]);
            if (1..=999).contains(&slot) {
                slots.insert(slot);
            }
        }
        at = body.end.next_multiple_of(TAR_BLOCK);
    }
    Ok(slots)
}

impl Backup {
    pub fn wav(&self, slot: u16) -> Result<Vec<u8>> {
        let sound = self.sounds.get(&slot).ok_or_else(|| AppError::msg("That sound isn't in the backup"))?;
        let mut archive = zip::ZipArchive::new(File::open(&self.path)?).map_err(broken)?;
        let mut bytes = Vec::new();
        archive.by_name(&sound.entry).map_err(broken)?.read_to_end(&mut bytes)?;
        Ok(bytes)
    }

    pub fn age_days(&self) -> u64 {
        self.modified.elapsed().map_or(0, |age| age.as_secs() / 86_400)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(name: &str, kind: u8, size: &str, content: &[u8]) -> Vec<u8> {
        let mut block = vec![0u8; TAR_BLOCK];
        block[..name.len()].copy_from_slice(name.as_bytes());
        block[124..124 + size.len()].copy_from_slice(size.as_bytes());
        block[156] = kind;
        block.extend_from_slice(content);
        block.resize(block.len().next_multiple_of(TAR_BLOCK), 0);
        block
    }

    #[test]
    fn finds_slots_past_folders_with_no_size() {
        let mut pad = [0u8; 27];
        pad[1..3].copy_from_slice(&702u16.to_le_bytes());
        let project = [
            entry("settings", b'0', "240", &[9; 160]),
            entry("pads", b'5', "", &[]),
            entry("pads/a/p01", b'0', "33", &pad),
            entry("pads/a/p02", b'0', "33", &[0; 27]),
            vec![0; TAR_BLOCK * 2],
        ]
        .concat();
        assert_eq!(slots_used(&project).unwrap(), BTreeSet::from([702]));
    }

    #[test]
    fn ignores_a_missing_backup_folder() {
        assert!(newest(Path::new("")).is_none());
        assert!(newest(Path::new("/no/such/ko-loader-backups")).is_none());
    }

    #[test]
    fn keeps_sounds_that_have_no_name() {
        assert_eq!(slot_and_name("001 Kick 1.wav").unwrap(), (1, "Kick 1".into()));
        assert_eq!(slot_and_name("172.wav").unwrap(), (172, String::new()));
        assert!(slot_and_name("kick.wav").is_err());
    }

    #[test]
    fn refuses_a_damaged_project_instead_of_calling_sounds_unused() {
        assert!(slots_used(&entry("pads/a/p01", b'0', "7777", &[0; 27])).is_err());
        assert!(slots_used(&entry("pads/a/p01", b'0', "zz", &[0; 27])).is_err());
    }
}
