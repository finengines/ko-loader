//! A pretend KO II, so the app and its tests can run without the real one.

use std::collections::{BTreeMap, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Map, Value};

use super::frame::{pack7, unpack7};
use super::transport::Transport;
use crate::error::Result;

const CAPACITY: u64 = 127_801_344;

#[derive(Default)]
pub struct SimState {
    pub sounds: BTreeMap<u16, (Vec<u8>, Map<String, Value>)>,
    /// Every file command received, for asserting on what was sent.
    pub log: Vec<Vec<u8>>,
    pub crash_on_page: Option<u16>,
    pub refuse_page: Option<u16>,
    pub corrupt_uploads: bool,
    pub page_delay: Duration,
    upload: Option<(u16, usize, Vec<u8>)>,
    download: Vec<u8>,
}

#[derive(Clone, Default)]
pub struct SimDevice {
    pub state: Arc<Mutex<SimState>>,
    inbox: VecDeque<Vec<u8>>,
}

impl SimDevice {
    pub fn add(&self, slot: u16, name: &str, channels: u16, rate: u32, pcm: Vec<u8>) {
        let details = json!({"name": name, "channels": channels, "samplerate": rate, "crc": crc32fast::hash(&pcm)});
        let details = details.as_object().unwrap().clone();
        self.state.lock().unwrap().sounds.insert(slot, (pcm, details));
    }

    fn debug(&mut self, text: &str) {
        self.inbox.push_back([&[0xf0, 0, 0x20, 0x76, 0x33, 0x33][..], text.as_bytes(), &[0xf7]].concat());
    }
}

fn paged(text: String, page: u16) -> Vec<u8> {
    let mut bytes = text.into_bytes();
    bytes.push(0);
    let part = bytes.chunks(320).nth(page as usize).unwrap_or_default();
    [&page.to_be_bytes()[..], part].concat()
}

impl SimState {
    fn handle(&mut self, body: &[u8]) -> std::result::Result<Vec<u8>, String> {
        let word = |at: usize| u16::from_be_bytes([body[at], body[at + 1]]);
        match (body[0], body.get(1).copied()) {
            (0x01, _) => Ok(vec![0x0c, 0, 0, 2, 0]),
            (0x02, Some(0)) => {
                let size = u32::from_be_bytes(body[7..11].try_into().unwrap()) as usize;
                if body[2] != 0x05 || word(5) != 1000 {
                    return Err("can only create files".into());
                }
                self.upload = Some((word(3), size, Vec::new()));
                Ok(word(3).to_be_bytes().to_vec())
            }
            (0x02, _) => {
                std::thread::sleep(self.page_delay);
                if self.refuse_page == Some(word(2)) {
                    return Err("no space".into());
                }
                if body.len() > 4 {
                    self.upload.as_mut().ok_or("not open")?.2.extend_from_slice(&body[4..]);
                } else {
                    let (slot, size, mut pcm) = self.upload.take().ok_or("not open")?;
                    if pcm.len() != size {
                        return Err("wrong size".into());
                    }
                    if self.corrupt_uploads {
                        pcm[0] ^= 1;
                    }
                    let crc = json!(crc32fast::hash(&pcm));
                    self.sounds.insert(slot, (pcm, Map::from_iter([("crc".to_string(), crc)])));
                }
                Ok(vec![])
            }
            (0x03, Some(0)) => {
                let (pcm, _) = self.sounds.get(&word(2)).ok_or("invalid id")?;
                self.download = pcm.clone();
                Ok([&body[2..4], &[0x1d], &(pcm.len() as u32).to_be_bytes()[..], b"x\0"].concat())
            }
            (0x03, _) => {
                let part = self.download.chunks(324).nth(word(2) as usize).ok_or("past the end")?;
                Ok([&body[2..4], part].concat())
            }
            (0x04, _) => {
                let entries: Vec<_> = self.sounds.iter().collect();
                let page = entries.chunks(20).nth(word(1) as usize).unwrap_or_default();
                let mut out = body[1..3].to_vec();
                for (slot, (pcm, _)) in page {
                    out.extend(slot.to_be_bytes());
                    out.push(0x1d);
                    out.extend((pcm.len() as u32).to_be_bytes());
                    out.extend(format!("{slot:03}.pcm\0").bytes());
                }
                Ok(out)
            }
            (0x06, _) if body.len() == 3 => {
                self.sounds.remove(&word(1)).map(|_| vec![]).ok_or_else(|| "failed to delete".into())
            }
            (0x07, Some(1)) => {
                let text = &body[4..body.len() - 1];
                let new: Map<String, Value> = serde_json::from_slice(text).map_err(|e| e.to_string())?;
                if new.get("name").and_then(Value::as_str).is_some_and(|name| name.len() > 16) {
                    return Err("invalid length".into());
                }
                self.sounds.get_mut(&word(2)).ok_or("invalid id")?.1.extend(new);
                Ok(vec![])
            }
            (0x07, Some(2)) if word(2) == 1000 => {
                let used: u64 = self.sounds.values().map(|(pcm, _)| super::client::space_for(pcm.len() as u64)).sum();
                let info = json!({"max_capacity": CAPACITY, "free_space_in_bytes": CAPACITY - used});
                Ok(paged(info.to_string(), word(4)))
            }
            (0x07, Some(2)) => {
                let (_, details) = self.sounds.get(&word(2)).ok_or("invalid id")?;
                Ok(paged(Value::Object(details.clone()).to_string(), word(4)))
            }
            _ => Err("unknown command".into()),
        }
    }
}

impl Transport for SimDevice {
    fn send(&mut self, frame: &[u8]) -> Result<()> {
        let body = unpack7(&frame[9..frame.len() - 1]);
        let mut reply = frame[..9].to_vec();
        reply[6] = 0x20 | (frame[6] & 0x1f);
        if frame[8] == 0x01 {
            reply.push(0);
            reply.extend(pack7(b"product:EP-133;mode:normal;os_version:2.5.1;serial:SIMULATED"));
        } else {
            let mut state = self.state.lock().unwrap();
            state.log.push(body.clone());
            let is_page = body.starts_with(&[0x02, 0x01]);
            if is_page && state.crash_on_page == Some(u16::from_be_bytes([body[2], body[3]])) {
                drop(state);
                self.debug("main[331]: err 8200 2_5_1");
                return Ok(());
            }
            match state.handle(&body) {
                Ok(payload) => {
                    reply.push(0);
                    reply.extend(pack7(&payload));
                }
                Err(reason) => {
                    reply.push(1);
                    reply.extend(pack7(reason.as_bytes()));
                }
            }
        }
        reply.push(0xf7);
        self.inbox.push_back(reply);
        Ok(())
    }

    fn receive(&mut self, timeout: Duration) -> Option<Vec<u8>> {
        let frame = self.inbox.pop_front();
        if frame.is_none() {
            std::thread::sleep(timeout.min(Duration::from_millis(20)));
        }
        frame
    }
}
