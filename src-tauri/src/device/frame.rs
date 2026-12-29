//! SysEx framing for the EP-133. Checked byte for byte against a capture of
//! the official Sample Tool (see `tests/official_capture.rs`).

const TE: [u8; 3] = [0x00, 0x20, 0x76];
const EP133: u8 = 0x33;
const PROTOCOL: u8 = 0x40;
const DEBUG: u8 = 0x33;

pub const CMD_GREET: u8 = 0x01;
pub const CMD_FILE: u8 = 0x05;

#[derive(Debug, PartialEq)]
pub enum Incoming {
    Reply { id: u16, command: u8, status: u8, payload: Vec<u8> },
    /// Firmware debug text. Seeing one of these means: stop everything.
    Debug(String),
    Other,
}

/// MIDI data bytes are 7-bit, so each group of 7 bytes is prefixed with their high bits.
pub fn pack7(raw: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(raw.len() + raw.len() / 7 + 1);
    for group in raw.chunks(7) {
        let high = group.iter().enumerate().fold(0u8, |acc, (bit, byte)| acc | ((byte >> 7) << bit));
        out.push(high);
        out.extend(group.iter().map(|byte| byte & 0x7f));
    }
    out
}

pub fn unpack7(packed: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(packed.len());
    for group in packed.chunks(8) {
        let high = group[0];
        out.extend(group[1..].iter().enumerate().map(|(bit, byte)| byte | (((high >> bit) & 1) << 7)));
    }
    out
}

pub fn request(id: u16, command: u8, payload: &[u8]) -> Vec<u8> {
    let id = id & 0x0fff;
    let mut out = vec![0xf0];
    out.extend(TE);
    out.extend([EP133, PROTOCOL, 0x60 | (id >> 7) as u8, (id & 0x7f) as u8, command]);
    out.extend(pack7(payload));
    out.push(0xf7);
    out
}

pub fn parse(frame: &[u8]) -> Incoming {
    if frame.len() < 7 || frame[0] != 0xf0 || frame[1..4] != TE {
        return Incoming::Other;
    }
    let end = if frame.last() == Some(&0xf7) { frame.len() - 1 } else { frame.len() };
    if frame[5] == DEBUG {
        return Incoming::Debug(String::from_utf8_lossy(&frame[6..end]).trim().to_string());
    }
    let is_reply = frame[4] == EP133 && frame[5] == PROTOCOL && frame[6] & 0x60 == 0x20;
    if !is_reply || end < 10 {
        return Incoming::Other;
    }
    Incoming::Reply {
        id: (((frame[6] & 0x1f) as u16) << 7) | frame[7] as u16,
        command: frame[8],
        // The status byte sits outside the packed payload.
        status: frame[9],
        payload: unpack7(&frame[10..end]),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn packs_the_documented_example() {
        assert_eq!(pack7(&[0x07, 0xd0, 0x00, 0x2c]), [0x02, 0x07, 0x50, 0x00, 0x2c]);
    }

    #[test]
    fn round_trips_every_length_and_byte() {
        for len in 0..=600usize {
            let raw: Vec<u8> = (0..len).map(|i| (i * 37 % 256) as u8).collect();
            let packed = pack7(&raw);
            assert!(packed.iter().all(|b| *b < 0x80));
            assert_eq!(unpack7(&packed), raw);
        }
    }

    #[test]
    fn spots_debug_frames() {
        let frame = [&[0xf0, 0x00, 0x20, 0x76, 0x33, 0x33][..], b"err lfs 6327", &[0xf7]].concat();
        assert_eq!(parse(&frame), Incoming::Debug("err lfs 6327".into()));
    }

    #[test]
    fn ignores_unsolicited_events() {
        assert_eq!(parse(&[0xf0, 0, 0x20, 0x76, 0x33, 0x40, 0x40, 0, 5, 0, 8, 0xf7]), Incoming::Other);
    }
}
