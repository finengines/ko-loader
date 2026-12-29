//! Everything this app is able to say to the KO II.
//!
//! Safety comes from what is missing. There is no way here to write a project,
//! touch firmware or format. The only calls that change anything take a `Slot`,
//! which can only be 1 to 999, and they run strictly one at a time.

use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::frame::{self, Incoming, CMD_FILE, CMD_GREET};
use super::transport::Transport;
use crate::error::{AppError, Result};

const SOUNDS: u16 = 1000;
const FLAG_READABLE_FILE: u8 = 0x05;
/// What the official tool sends per page for the device's 512-byte chunk size.
const PUT_PAGE: usize = 433;
/// The device stores sounds in whole blocks, so 100 small ones take more than they add up to.
const BLOCK: u64 = 4096;
/// The device refuses longer names, but only after the whole sound has been sent.
pub const NAME_LIMIT: usize = 16;
const EXPECTED_CHUNK: u32 = 512;
/// A crashed device repeats its debug message about once a second.
const PREFLIGHT: Duration = Duration::from_millis(1200);
const SETTLE: Duration = Duration::from_millis(50);
const REPLY_TIMEOUT: Duration = Duration::from_secs(5);
const SLOW_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(try_from = "u16", into = "u16")]
pub struct Slot(u16);

impl TryFrom<u16> for Slot {
    type Error = AppError;
    fn try_from(number: u16) -> Result<Self> {
        if (1..=999).contains(&number) {
            Ok(Self(number))
        } else {
            Err(AppError::msg(format!("{number} isn't a sound slot (1 to 999)")))
        }
    }
}

impl From<Slot> for u16 {
    fn from(slot: Slot) -> u16 {
        slot.0
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Identity {
    pub serial: String,
    pub firmware: String,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Storage {
    pub capacity: u64,
    pub free: u64,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Listed {
    pub slot: Slot,
    pub bytes: u32,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SoundInfo {
    pub name: String,
    pub channels: u16,
    pub rate: u32,
    pub crc: u32,
}

/// A finished sound, ready for the device: raw 16-bit little-endian PCM.
#[derive(Debug, Clone)]
pub struct Upload {
    pub name: String,
    pub channels: u16,
    pub rate: u32,
    pub pcm: Vec<u8>,
    pub keys: bool,
}

pub struct Client<T: Transport> {
    transport: T,
    next_id: u16,
}

impl<T: Transport> Client<T> {
    /// Listens first, and refuses to send anything to a device that has crashed.
    pub fn open(transport: T) -> Result<(Self, Identity)> {
        let mut client = Self { transport, next_id: 0x300 };
        client.preflight()?;
        let greeting = client.call(CMD_GREET, &[], REPLY_TIMEOUT)?;
        let greeting = String::from_utf8_lossy(&greeting).trim_end_matches('\0').to_string();
        let field = |key: &str| {
            greeting
                .split(';')
                .find_map(|pair| pair.split_once(':').filter(|(k, _)| *k == key))
                .map(|(_, value)| value.to_string())
                .unwrap_or_default()
        };
        if field("product") != "EP-133" {
            return Err(AppError::msg("That isn't an EP-133, so I've left it alone"));
        }
        if field("mode") != "normal" {
            return Err(AppError::msg("The KO II isn't in its normal mode. Restart it and try again"));
        }
        let identity = Identity { serial: field("serial"), firmware: field("os_version") };
        client.init()?;
        Ok((client, identity))
    }

    fn preflight(&mut self) -> Result<()> {
        let deadline = Instant::now() + PREFLIGHT;
        while let Some(left) = deadline.checked_duration_since(Instant::now()) {
            if let Some(bytes) = self.transport.receive(left) {
                if let Incoming::Debug(text) = frame::parse(&bytes) {
                    return Err(AppError::DeviceFault(text));
                }
            }
        }
        Ok(())
    }

    fn call(&mut self, command: u8, payload: &[u8], timeout: Duration) -> Result<Vec<u8>> {
        let request_id = self.next_id & 0x0fff;
        self.next_id = self.next_id.wrapping_add(1);
        self.transport.send(&frame::request(request_id, command, payload))?;
        let deadline = Instant::now() + timeout;
        while let Some(left) = deadline.checked_duration_since(Instant::now()) {
            let Some(bytes) = self.transport.receive(left) else { break };
            match frame::parse(&bytes) {
                Incoming::Debug(text) => return Err(AppError::DeviceFault(text)),
                Incoming::Reply { id, command: replied, status, payload }
                    if id == request_id && replied == command =>
                {
                    return if status == 0 {
                        Ok(payload)
                    } else {
                        Err(AppError::Rejected(
                            String::from_utf8_lossy(&payload).trim_matches(['\0', ' ']).to_string(),
                        ))
                    };
                }
                _ => {}
            }
        }
        Err(AppError::Timeout)
    }

    fn file(&mut self, payload: &[u8]) -> Result<Vec<u8>> {
        self.call(CMD_FILE, payload, REPLY_TIMEOUT)
    }

    fn init(&mut self) -> Result<()> {
        let reply = self.file(&[0x01, 0x01, 0x00, 0x40, 0x00, 0x00])?;
        let chunk = reply.get(1..5).map(|b| u32::from_be_bytes(b.try_into().unwrap()));
        if chunk != Some(EXPECTED_CHUNK) {
            return Err(AppError::msg(
                "This KO II firmware uses a transfer size I don't know, so I've stopped before changing anything",
            ));
        }
        Ok(())
    }

    fn metadata(&mut self, fid: u16) -> Result<Value> {
        let mut text = Vec::new();
        for page in 0..64u16 {
            let reply = self.file(&[&[0x07, 0x02][..], &fid.to_be_bytes(), &page.to_be_bytes()].concat())?;
            if reply.len() <= 2 {
                break;
            }
            expect_page(&reply, page)?;
            text.extend_from_slice(&reply[2..]);
            if text.last() == Some(&0) {
                break;
            }
        }
        let end = text.iter().position(|b| *b == 0).unwrap_or(text.len());
        if end == 0 {
            return Ok(json!({}));
        }
        serde_json::from_slice(&text[..end])
            .map_err(|_| AppError::msg("The KO II sent sound details I couldn't read"))
    }

    pub fn storage(&mut self) -> Result<Storage> {
        let info = self.metadata(SOUNDS)?;
        match (info["max_capacity"].as_u64(), info["free_space_in_bytes"].as_u64()) {
            (Some(capacity), Some(free)) => Ok(Storage { capacity, free }),
            _ => Err(AppError::msg("The KO II didn't say how much space is free")),
        }
    }

    pub fn list(&mut self) -> Result<Vec<Listed>> {
        let mut sounds = Vec::new();
        for page in 0..1000u16 {
            let reply = self.file(&[&[0x04][..], &page.to_be_bytes(), &SOUNDS.to_be_bytes()].concat())?;
            if reply.len() <= 2 {
                break;
            }
            expect_page(&reply, page)?;
            let mut rest = &reply[2..];
            while rest.len() > 7 {
                let fid = u16::from_be_bytes([rest[0], rest[1]]);
                let bytes = u32::from_be_bytes([rest[3], rest[4], rest[5], rest[6]]);
                if let Ok(slot) = Slot::try_from(fid) {
                    sounds.push(Listed { slot, bytes });
                }
                let name_end = rest[7..].iter().position(|b| *b == 0).map_or(rest.len(), |i| i + 8);
                rest = &rest[name_end..];
            }
        }
        sounds.sort_by_key(|sound| sound.slot);
        Ok(sounds)
    }

    pub fn info(&mut self, slot: Slot) -> Result<SoundInfo> {
        let data = self.metadata(slot.0)?;
        Ok(SoundInfo {
            name: data["name"].as_str().unwrap_or_default().to_string(),
            channels: data["channels"].as_u64().unwrap_or(1) as u16,
            rate: data["samplerate"].as_u64().unwrap_or(46_875) as u32,
            crc: data["crc"].as_u64().unwrap_or(0) as u32,
        })
    }

    /// Reads exactly the advertised size. Reading past the end upsets the firmware.
    pub fn download(&mut self, slot: Slot) -> Result<Vec<u8>> {
        let open = self.file(&[&[0x03, 0x00][..], &slot.0.to_be_bytes(), &[0; 4]].concat())?;
        let size = open
            .get(3..7)
            .map(|b| u32::from_be_bytes(b.try_into().unwrap()) as usize)
            .ok_or_else(|| AppError::msg("The KO II wouldn't open that sound").half_open())?;
        self.read_pages(size).map_err(AppError::half_open)
    }

    fn read_pages(&mut self, size: usize) -> Result<Vec<u8>> {
        let mut data = Vec::with_capacity(size);
        let mut page = 0u16;
        while data.len() < size {
            let reply = self.file(&[&[0x03, 0x01][..], &page.to_be_bytes()].concat())?;
            expect_page(&reply, page)?;
            if reply.len() <= 2 {
                return Err(AppError::msg("The KO II ended a download early"));
            }
            data.extend_from_slice(&reply[2..]);
            page = page.wrapping_add(1);
        }
        data.truncate(size);
        self.init()?;
        Ok(data)
    }

    pub fn delete(&mut self, slot: Slot) -> Result<()> {
        let [high, low] = slot.0.to_be_bytes();
        self.call(CMD_FILE, &[0x06, high, low], SLOW_TIMEOUT).map(drop)
    }

    /// Same order as the official Sample Tool, then checks the device's own checksum.
    pub fn upload(&mut self, slot: Slot, sound: &Upload, mut progress: impl FnMut(usize)) -> Result<SoundInfo> {
        if sound.pcm.is_empty() || sound.pcm.len() / PUT_PAGE >= u16::MAX as usize {
            return Err(AppError::msg(format!("{} is empty or too long to send", sound.name)));
        }
        if sound.name.is_empty() || sound.name.len() > NAME_LIMIT || !sound.name.is_ascii() {
            return Err(AppError::msg(format!("\"{}\" needs a plain name of up to {NAME_LIMIT} characters", sound.name)));
        }
        if !matches!(sound.channels, 1 | 2) || sound.pcm.len() % (2 * sound.channels as usize) != 0 {
            return Err(AppError::msg(format!("{} isn't whole 16-bit audio", sound.name)));
        }
        self.init()?;
        // From here until the last `init`, stopping leaves a half-open transfer. The next
        // write could crash the firmware, so any failure means: restart the device first.
        // A refusal to open is the exception: nothing has started yet.
        let opened = self.call(CMD_FILE, &open_request(slot, sound), SLOW_TIMEOUT)?;
        self.transfer(&opened, slot, sound, &mut progress).map_err(AppError::half_open)?;

        let stored = self.info(slot)?;
        let expected = crc32fast::hash(&sound.pcm);
        if stored.crc != expected || stored.channels != sound.channels || stored.rate != sound.rate {
            return Err(AppError::msg(format!("{} didn't arrive intact in slot {}", sound.name, slot.0)));
        }
        Ok(stored)
    }

    fn transfer(
        &mut self,
        opened: &[u8],
        slot: Slot,
        sound: &Upload,
        progress: &mut impl FnMut(usize),
    ) -> Result<()> {
        if opened.get(..2).is_some_and(|fid| fid != slot.0.to_be_bytes()) {
            return Err(AppError::msg("The KO II opened a different slot than the one asked for"));
        }
        let mut page = 0u16;
        for (index, chunk) in sound.pcm.chunks(PUT_PAGE).enumerate() {
            self.call(CMD_FILE, &page_request(page, chunk), SLOW_TIMEOUT)?;
            page += 1;
            progress(((index + 1) * PUT_PAGE).min(sound.pcm.len()));
        }
        self.call(CMD_FILE, &page_request(page, &[]), SLOW_TIMEOUT)?;
        // The reference client gives the filesystem a moment to finish the file.
        std::thread::sleep(SETTLE);
        self.call(CMD_FILE, &details_request(slot, sound), SLOW_TIMEOUT)?;
        self.init()
    }
}

fn expect_page(reply: &[u8], page: u16) -> Result<()> {
    if reply.len() >= 2 && reply[..2] == page.to_be_bytes() {
        Ok(())
    } else {
        Err(AppError::Timeout)
    }
}

/// Space a sound really takes on the device.
pub fn space_for(bytes: u64) -> u64 {
    bytes.next_multiple_of(BLOCK)
}

pub fn open_request(slot: Slot, sound: &Upload) -> Vec<u8> {
    let format = format!("{{\"channels\":{},\"samplerate\":{}}}", sound.channels, sound.rate);
    [
        &[0x02, 0x00, FLAG_READABLE_FILE][..],
        &slot.0.to_be_bytes(),
        &SOUNDS.to_be_bytes(),
        &(sound.pcm.len() as u32).to_be_bytes(),
        sound.name.as_bytes(),
        &[0],
        format.as_bytes(),
    ]
    .concat()
}

pub fn page_request(page: u16, chunk: &[u8]) -> Vec<u8> {
    [&[0x02, 0x01][..], &page.to_be_bytes(), chunk].concat()
}

/// Sets every playback field, because a reused slot can keep its old sound's settings.
/// Device volume stays at the factory 100: levelling belongs in the audio.
pub fn details_request(slot: Slot, sound: &Upload) -> Vec<u8> {
    let frames = sound.pcm.len() / 2 / sound.channels as usize;
    let details = json!({
        "name": sound.name,
        "channels": sound.channels,
        "samplerate": sound.rate,
        "sound.amplitude": 100,
        "sound.playmode": if sound.keys { "key" } else { "oneshot" },
        "envelope.attack": 0,
        "envelope.release": if sound.keys { 15 } else { 255 },
        "sound.pitch": 0,
        "sound.pan": 0,
        "sound.rootnote": 60,
        "sound.loopstart": -1,
        "sound.loopend": -1,
        "time.mode": "off",
        "sample.start": 0,
        "sample.end": frames,
    });
    [&[0x07, 0x01][..], &slot.0.to_be_bytes(), details.to_string().as_bytes(), &[0]].concat()
}
