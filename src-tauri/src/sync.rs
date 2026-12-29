//! Applies a load to the device. The rules:
//! - stop if the device changed since you last looked
//! - never remove a sound without a copy of it on this Mac
//! - finish the current sound before cancelling
//! - stop at the first problem

use std::collections::BTreeMap;

use serde::Serialize;

use crate::backup::Backup;
use crate::copies::Copies;
use crate::device::client::{space_for, Client, Slot, Upload};
use crate::device::transport::Transport;
use crate::error::{AppError, Result};

/// Room for the device's own bookkeeping.
const SPARE_BYTES: u64 = 256 * 1024;

pub struct Plan {
    pub remove: Vec<Slot>,
    pub add: Vec<(Slot, Upload)>,
    /// What each slot held when the plan was made.
    pub expected: BTreeMap<u16, u32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub stage: &'static str,
    pub slot: Option<u16>,
    pub sent: u64,
    pub total: u64,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub added: Vec<u16>,
    pub removed: Vec<u16>,
    pub cancelled: bool,
    pub problem: Option<String>,
    #[serde(skip)]
    pub needs_restart: bool,
}

pub fn run<T: Transport>(
    client: &mut Client<T>,
    plan: &Plan,
    copies: &Copies,
    backup: Option<&Backup>,
    cancelled: impl Fn() -> bool,
    mut progress: impl FnMut(Progress),
) -> Report {
    let mut report = Report::default();
    if let Err(error) = apply(client, plan, copies, backup, cancelled, &mut progress, &mut report) {
        report.needs_restart = error.needs_restart();
        report.problem = Some(error.to_string());
    }
    report
}

fn apply<T: Transport>(
    client: &mut Client<T>,
    plan: &Plan,
    copies: &Copies,
    backup: Option<&Backup>,
    cancelled: impl Fn() -> bool,
    progress: &mut impl FnMut(Progress),
    report: &mut Report,
) -> Result<()> {
    let total: u64 = plan.add.iter().map(|(_, sound)| sound.pcm.len() as u64).sum();
    progress(Progress { stage: "checking", slot: None, sent: 0, total });

    let current: BTreeMap<u16, u32> = client.list()?.iter().map(|s| (s.slot.into(), s.bytes)).collect();
    if current != plan.expected {
        return Err(AppError::msg("The KO II has changed since you last looked. Reconnect and check your load"));
    }
    let old_size = |slot: Slot| current.get(&slot.into()).copied().unwrap_or(0) as u64;
    let replaced = plan.add.iter().map(|(slot, _)| *slot).filter(|slot| old_size(*slot) > 0);
    let mut outgoing: Vec<Slot> = plan.remove.iter().copied().filter(|slot| old_size(*slot) > 0).collect();
    outgoing.extend(replaced);
    outgoing.sort();
    outgoing.dedup();

    let freed: u64 = outgoing.iter().map(|slot| space_for(old_size(*slot))).sum();
    let needed: u64 = plan.add.iter().map(|(_, sound)| space_for(sound.pcm.len() as u64)).sum();
    if needed + SPARE_BYTES > client.storage()?.free + freed && total > 0 {
        return Err(AppError::msg("This load doesn't fit. Remove something or lower the quality of a few sounds"));
    }

    for slot in &outgoing {
        if cancelled() {
            report.cancelled = true;
            return Ok(());
        }
        progress(Progress { stage: "copying", slot: Some((*slot).into()), sent: 0, total });
        keep_copy(client, *slot, old_size(*slot) as u32, copies, backup)?;
    }
    for (_, sound) in &plan.add {
        copies.save(&sound.pcm, sound.channels, sound.rate)?;
    }

    let is_replaced = |slot: &Slot| plan.add.iter().any(|(added, _)| added == slot);
    for slot in outgoing.iter().filter(|slot| !is_replaced(slot)) {
        if cancelled() {
            report.cancelled = true;
            return Ok(());
        }
        progress(Progress { stage: "removing", slot: Some((*slot).into()), sent: 0, total });
        client.delete(*slot)?;
        report.removed.push((*slot).into());
    }

    // Swaps that free the most go first, so the device never runs out part-way.
    let mut additions: Vec<&(Slot, Upload)> = plan.add.iter().collect();
    additions.sort_by_key(|(slot, sound)| sound.pcm.len() as i64 - old_size(*slot) as i64);
    let mut sent = 0u64;
    for (slot, sound) in additions {
        if cancelled() {
            report.cancelled = true;
            return Ok(());
        }
        if old_size(*slot) > 0 {
            client.delete(*slot)?;
        }
        let number = Some((*slot).into());
        client.upload(*slot, sound, |bytes| {
            progress(Progress { stage: "sending", slot: number, sent: sent + bytes as u64, total })
        })?;
        sent += sound.pcm.len() as u64;
        report.added.push((*slot).into());
    }
    Ok(())
}

fn keep_copy<T: Transport>(
    client: &mut Client<T>,
    slot: Slot,
    bytes: u32,
    copies: &Copies,
    backup: Option<&Backup>,
) -> Result<()> {
    let info = client.info(slot)?;
    let in_backup = backup.is_some_and(|b| b.sounds.values().any(|s| s.info.crc == info.crc));
    if in_backup || copies.has(info.crc, bytes) {
        return Ok(());
    }
    let pcm = client.download(slot)?;
    if crc32fast::hash(&pcm) != info.crc {
        return Err(AppError::msg(format!(
            "Couldn't make a safe copy of slot {}, so nothing was removed",
            u16::from(slot)
        )));
    }
    copies.save(&pcm, info.channels.max(1), info.rate)
}
