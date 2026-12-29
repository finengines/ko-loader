use std::fs::File;
use std::path::Path;

use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::{DecoderOptions, CODEC_TYPE_NULL};
use symphonia::core::errors::Error as DecodeError;
use symphonia::core::formats::FormatOptions;
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;

use super::Audio;
use crate::error::{AppError, Result};

/// Stops a stray DJ mix from filling memory. Nothing this long fits on the device anyway.
const MAX_SECONDS: usize = 180;

pub fn decode(path: &Path) -> Result<Audio> {
    let unreadable = || AppError::msg(format!("Can't read {}", path.file_name().unwrap_or_default().to_string_lossy()));
    let stream = MediaSourceStream::new(Box::new(File::open(path)?), Default::default());
    let mut hint = Hint::new();
    if let Some(extension) = path.extension().and_then(|e| e.to_str()) {
        hint.with_extension(extension);
    }
    let mut format = symphonia::default::get_probe()
        .format(&hint, stream, &FormatOptions::default(), &MetadataOptions::default())
        .map_err(|_| unreadable())?
        .format;
    let track = format
        .tracks()
        .iter()
        .find(|track| track.codec_params.codec != CODEC_TYPE_NULL)
        .ok_or_else(unreadable)?;
    let track_id = track.id;
    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(|_| unreadable())?;

    let mut audio = Audio { samples: Vec::new(), channels: 0, rate: 0 };
    while let Ok(packet) = format.next_packet() {
        if packet.track_id() != track_id {
            continue;
        }
        let decoded = match decoder.decode(&packet) {
            Ok(decoded) => decoded,
            Err(DecodeError::DecodeError(_)) => continue,
            Err(_) => break,
        };
        let spec = *decoded.spec();
        audio.channels = spec.channels.count();
        audio.rate = spec.rate;
        let mut buffer = SampleBuffer::<f32>::new(decoded.capacity() as u64, spec);
        buffer.copy_interleaved_ref(decoded);
        audio.samples.extend_from_slice(buffer.samples());
        if audio.frames() > MAX_SECONDS * audio.rate as usize {
            break;
        }
    }
    if audio.samples.is_empty() || audio.rate == 0 {
        return Err(unreadable());
    }
    Ok(keep_front_pair(audio))
}

fn keep_front_pair(audio: Audio) -> Audio {
    if audio.channels <= 2 {
        return audio;
    }
    let samples = audio.samples.chunks_exact(audio.channels).flat_map(|frame| [frame[0], frame[1]]).collect();
    Audio { samples, channels: 2, rate: audio.rate }
}
