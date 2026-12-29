//! Turns a library file into something sized for the KO II.

use serde::{Deserialize, Serialize};

use super::resample::resample;
use super::Audio;

/// The device's own rate, so also the best quality worth sending.
pub const FULL_RATE: u32 = 46_875;
pub const RATES: [u32; 4] = [21_000, 25_000, 30_000, FULL_RATE];

/// A lower rate is only suggested if it loses less than this share of the sound.
const TREBLE_LOSS_LIMIT: f64 = 0.004;
/// Below this side/mid ratio, a stereo file sounds the same in mono.
const WIDTH_LIMIT: f64 = 0.02;
const SILENCE: f32 = 0.001; // -60 dB below the loudest point
const TARGET_LOUDNESS: f64 = -14.0;
const PEAK_CEILING: f32 = 0.891; // -1 dBFS
const MAX_BOOST: f64 = 18.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub stereo: bool,
    pub rate: u32,
    pub trim: bool,
    pub level: bool,
}

#[derive(Debug, Clone)]
pub struct Prepared {
    pub audio: Audio,
    pub pcm: Vec<u8>,
    pub gain_db: f32,
}

/// Measures the sound and picks the smallest settings that shouldn't be audible.
pub fn suggest(audio: &Audio, is_loop: bool) -> Settings {
    let stereo = audio.channels == 2 && width(audio) > WIDTH_LIMIT;
    let total = energy(&audio.samples) / audio.rate as f64;
    let ceiling = audio.rate.min(FULL_RATE);
    let rate = RATES
        .into_iter()
        .filter(|rate| *rate < ceiling)
        .find(|rate| {
            let kept = energy(&resample(audio, *rate).samples) / *rate as f64;
            total == 0.0 || 1.0 - kept / total < TREBLE_LOSS_LIMIT
        })
        .unwrap_or(ceiling);
    // Trimming a loop would change its length and break its timing.
    Settings { stereo, rate, trim: !is_loop, level: true }
}

pub fn prepare(source: &Audio, settings: Settings) -> Prepared {
    let mut audio = if settings.stereo { source.clone() } else { to_mono(source) };
    // Going above the source rate would add size without adding any sound.
    audio = resample(&audio, settings.rate.min(audio.rate).min(FULL_RATE));
    if settings.trim {
        trim(&mut audio);
    }
    let gain_db = if settings.level { gain_for(&audio) } else { 0.0 };
    let gain = 10f32.powf(gain_db / 20.0);
    let peak = peak(&audio.samples) * gain;
    // Filtering can push a full-scale file slightly over, which would clip.
    let gain = if peak > 1.0 { gain / peak } else { gain };
    audio.samples.iter_mut().for_each(|s| *s *= gain);
    let pcm = audio
        .samples
        .iter()
        .flat_map(|s| ((s * 32_767.0).round().clamp(-32_768.0, 32_767.0) as i16).to_le_bytes())
        .collect();
    Prepared { audio, pcm, gain_db: 20.0 * gain.log10() }
}

/// Highest and lowest point per column, for drawing.
pub fn waveform(audio: &Audio, columns: usize) -> Vec<f32> {
    let frames = audio.frames();
    (0..columns)
        .map(|column| {
            let start = column * frames / columns;
            let end = ((column + 1) * frames / columns).max(start + 1).min(frames);
            peak(&audio.samples[start.min(end) * audio.channels..end * audio.channels])
        })
        .collect()
}

fn energy(samples: &[f32]) -> f64 {
    samples.iter().map(|s| (*s as f64).powi(2)).sum()
}

fn peak(samples: &[f32]) -> f32 {
    samples.iter().fold(0.0, |max, s| max.max(s.abs()))
}

fn width(audio: &Audio) -> f64 {
    let (mut mid, mut side) = (0.0f64, 0.0f64);
    for frame in audio.samples.chunks_exact(2) {
        mid += ((frame[0] + frame[1]) as f64).powi(2);
        side += ((frame[0] - frame[1]) as f64).powi(2);
    }
    side / (mid + side).max(f64::MIN_POSITIVE)
}

fn to_mono(audio: &Audio) -> Audio {
    if audio.channels == 1 {
        return audio.clone();
    }
    let mixed: Vec<f32> = audio.samples.chunks_exact(2).map(|f| (f[0] + f[1]) * 0.5).collect();
    let side = |offset: usize| audio.samples.iter().skip(offset).step_by(2).copied().collect::<Vec<f32>>();
    let (left, right) = (side(0), side(1));
    let louder = if energy(&left) >= energy(&right) { left } else { right };
    // Out-of-phase sides cancel when mixed, so use the louder one instead.
    let samples = if energy(&mixed) < energy(&louder) * 0.25 { louder } else { mixed };
    Audio { samples, channels: 1, rate: audio.rate }
}

fn trim(audio: &mut Audio) {
    let threshold = peak(&audio.samples) * SILENCE;
    let channels = audio.channels;
    let loud = |frame: &[f32]| frame.iter().any(|s| s.abs() > threshold);
    let Some(first) = audio.samples.chunks_exact(channels).position(loud) else { return };
    let last = audio.samples.chunks_exact(channels).rposition(loud).unwrap_or(first);
    let start = first.saturating_sub(audio.rate as usize / 1000);
    let end = (last + 1 + audio.rate as usize / 200).min(audio.frames());
    audio.samples = audio.samples[start * channels..end * channels].to_vec();

    let frames = audio.frames();
    let fade = (audio.rate as usize / 200).min(frames);
    for (index, frame) in audio.samples.chunks_exact_mut(channels).skip(frames - fade).enumerate() {
        let gain = 1.0 - (index + 1) as f32 / fade as f32;
        frame.iter_mut().for_each(|s| *s *= gain);
    }
}

/// Matches loudness, not peaks, and never pushes a peak past -1 dB.
fn gain_for(audio: &Audio) -> f32 {
    let peak = peak(&audio.samples);
    if peak < 0.000_1 {
        return 0.0;
    }
    let headroom = 20.0 * (PEAK_CEILING / peak).log10() as f64;
    (TARGET_LOUDNESS - loudness(audio)).min(MAX_BOOST).min(headroom) as f32
}

/// Loudest 50 ms, weighted the way ears hear it (the ITU BS.1770 curve).
fn loudness(audio: &Audio) -> f64 {
    let rate = audio.rate as f64;
    let window = (audio.rate as usize / 20).max(1);
    let mut power = vec![0.0f64; audio.frames()];
    for channel in 0..audio.channels {
        let mut shelf = Biquad::high_shelf(rate);
        let mut highpass = Biquad::high_pass(rate);
        for (index, sample) in audio.samples.iter().skip(channel).step_by(audio.channels).enumerate() {
            power[index] += highpass.run(shelf.run(*sample as f64)).powi(2) / audio.channels as f64;
        }
    }
    let mut sum = 0.0;
    let mut loudest = 0.0f64;
    for index in 0..power.len() {
        sum += power[index];
        if index >= window {
            sum -= power[index - window];
        }
        loudest = loudest.max(sum / window as f64);
    }
    10.0 * loudest.max(1e-12).log10()
}

struct Biquad {
    b: [f64; 3],
    a: [f64; 2],
    z: [f64; 2],
}

impl Biquad {
    fn high_shelf(rate: f64) -> Self {
        let (freq, gain, q) = (1_681.974_450_955_533, 3.999_843_853_973_347, 0.707_175_236_955_419_6);
        let k = (std::f64::consts::PI * freq / rate).tan();
        let vh = 10f64.powf(gain / 20.0);
        let vb = vh.powf(0.499_666_774_154_541_6);
        let a0 = 1.0 + k / q + k * k;
        Self {
            b: [(vh + vb * k / q + k * k) / a0, 2.0 * (k * k - vh) / a0, (vh - vb * k / q + k * k) / a0],
            a: [2.0 * (k * k - 1.0) / a0, (1.0 - k / q + k * k) / a0],
            z: [0.0; 2],
        }
    }

    fn high_pass(rate: f64) -> Self {
        let (freq, q) = (38.135_470_876_024_44, 0.500_327_037_323_877_3);
        let k = (std::f64::consts::PI * freq / rate).tan();
        let a0 = 1.0 + k / q + k * k;
        Self { b: [1.0, -2.0, 1.0], a: [2.0 * (k * k - 1.0) / a0, (1.0 - k / q + k * k) / a0], z: [0.0; 2] }
    }

    fn run(&mut self, x: f64) -> f64 {
        let y = self.b[0] * x + self.z[0];
        self.z[0] = self.b[1] * x - self.a[0] * y + self.z[1];
        self.z[1] = self.b[2] * x - self.a[1] * y;
        y
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(hz: f64, gain: f32, seconds: f32) -> Vec<f32> {
        (0..(44_100.0 * seconds) as usize)
            .map(|i| (i as f64 * hz * std::f64::consts::TAU / 44_100.0).sin() as f32 * gain)
            .collect()
    }

    fn mono(samples: Vec<f32>) -> Audio {
        Audio { samples, channels: 1, rate: 44_100 }
    }

    fn stereo(left: &[f32], right: &[f32]) -> Audio {
        let samples = left.iter().zip(right).flat_map(|(l, r)| [*l, *r]).collect();
        Audio { samples, channels: 2, rate: 44_100 }
    }

    const PLAIN: Settings = Settings { stereo: true, rate: FULL_RATE, trim: false, level: false };

    #[test]
    fn suggests_low_rates_for_dull_sounds_and_high_rates_for_bright_ones() {
        assert_eq!(suggest(&mono(tone(80.0, 0.8, 0.3)), false).rate, 21_000);
        assert_eq!(suggest(&mono(tone(10_000.0, 0.8, 0.3)), false).rate, 25_000);
        assert_eq!(suggest(&mono(tone(17_000.0, 0.8, 0.3)), false).rate, 44_100);
    }

    #[test]
    fn suggests_stereo_only_when_the_sides_differ() {
        let (a, b) = (tone(200.0, 0.5, 0.2), tone(310.0, 0.5, 0.2));
        assert!(!suggest(&stereo(&a, &a), false).stereo);
        assert!(suggest(&stereo(&a, &b), false).stereo);
    }

    #[test]
    fn mono_survives_opposite_phase() {
        let left = tone(200.0, 0.5, 0.2);
        let right: Vec<f32> = left.iter().map(|s| -s).collect();
        let out = prepare(&stereo(&left, &right), Settings { stereo: false, ..PLAIN });
        assert!(peak(&out.audio.samples) > 0.45);
    }

    #[test]
    fn levelling_brings_loud_and_quiet_together_without_clipping() {
        let settings = Settings { level: true, ..PLAIN };
        let loud = prepare(&mono(tone(400.0, 0.99, 0.5)), settings);
        let quiet = prepare(&mono(tone(400.0, 0.08, 0.5)), settings);
        assert!(loud.gain_db < 0.0 && quiet.gain_db > 0.0);
        assert!((loudness(&loud.audio) - loudness(&quiet.audio)).abs() < 0.5);
        assert!(peak(&loud.audio.samples) <= PEAK_CEILING + 0.001);
    }

    #[test]
    fn trims_silence_but_leaves_loops_alone() {
        let mut samples = vec![0.0; 22_050];
        samples.extend(tone(400.0, 0.5, 0.25));
        samples.extend(vec![0.0; 44_100]);
        let audio = mono(samples);
        let trimmed = prepare(&audio, Settings { trim: true, ..PLAIN });
        assert!((trimmed.audio.seconds() - 0.25).abs() < 0.02);
        assert!(!suggest(&audio, true).trim);
        assert!((prepare(&audio, PLAIN).audio.seconds() - 1.75).abs() < 0.001);
    }

    #[test]
    fn mono_at_half_rate_is_about_a_quarter_of_the_size() {
        let audio = stereo(&tone(200.0, 0.5, 1.0), &tone(300.0, 0.5, 1.0));
        let small = prepare(&audio, Settings { stereo: false, rate: 21_000, ..PLAIN });
        assert_eq!(prepare(&audio, PLAIN).pcm.len(), 176_400);
        assert_eq!(small.pcm.len(), 42_000);
    }

    #[test]
    fn silence_is_handled() {
        let out = prepare(&mono(vec![0.0; 1000]), Settings { trim: true, level: true, ..PLAIN });
        assert_eq!(out.pcm.len(), 2000);
    }
}
