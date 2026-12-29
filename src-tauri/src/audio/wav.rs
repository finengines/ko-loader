//! Minimal 16-bit WAV reading and writing for previews and safety copies.

use super::Audio;

pub fn write(pcm: &[u8], channels: u16, rate: u32) -> Vec<u8> {
    let block = channels * 2;
    let mut out = Vec::with_capacity(44 + pcm.len());
    out.extend(b"RIFF");
    out.extend((36 + pcm.len() as u32).to_le_bytes());
    out.extend(b"WAVEfmt ");
    out.extend(16u32.to_le_bytes());
    out.extend(1u16.to_le_bytes());
    out.extend(channels.to_le_bytes());
    out.extend(rate.to_le_bytes());
    out.extend((rate * block as u32).to_le_bytes());
    out.extend(block.to_le_bytes());
    out.extend(16u16.to_le_bytes());
    out.extend(b"data");
    out.extend((pcm.len() as u32).to_le_bytes());
    out.extend(pcm);
    out
}

pub fn from_audio(audio: &Audio) -> Vec<u8> {
    let pcm: Vec<u8> = audio
        .samples
        .iter()
        .flat_map(|s| ((s * 32_767.0).clamp(-32_768.0, 32_767.0) as i16).to_le_bytes())
        .collect();
    write(&pcm, audio.channels as u16, audio.rate)
}

pub struct Parsed<'a> {
    pub channels: u16,
    pub rate: u32,
    pub pcm: &'a [u8],
}

pub fn parse(bytes: &[u8]) -> Option<Parsed<'_>> {
    if bytes.get(..4)? != b"RIFF" || bytes.get(8..12)? != b"WAVE" {
        return None;
    }
    let (mut format, mut at) = (None, 12);
    while let Some(header) = bytes.get(at..at + 8) {
        let size = u32::from_le_bytes(header[4..8].try_into().ok()?) as usize;
        let end = (at + 8 + size).min(bytes.len());
        let body = &bytes[at + 8..end];
        match &header[..4] {
            b"fmt " => {
                let channels = u16::from_le_bytes(body.get(2..4)?.try_into().ok()?);
                format = Some((channels, u32::from_le_bytes(body.get(4..8)?.try_into().ok()?)));
            }
            b"data" => return format.map(|(channels, rate)| Parsed { channels, rate, pcm: body }),
            _ => {}
        }
        at = end + (size & 1);
    }
    None
}
