//! Offline windowed-sinc resampler. Works for any ratio and filters out
//! everything that would alias.

use super::Audio;

const ZERO_CROSSINGS: usize = 32;
const STEPS: usize = 512;
const KAISER_BETA: f64 = 9.0;
/// Leaves a little room for the filter to roll off before the new limit.
const PASSBAND: f64 = 0.95;

fn bessel_i0(x: f64) -> f64 {
    let mut sum = 1.0;
    let mut term = 1.0;
    for k in 1..40 {
        term *= (x / (2.0 * k as f64)).powi(2);
        sum += term;
    }
    sum
}

fn kernel() -> Vec<f32> {
    let length = ZERO_CROSSINGS * STEPS;
    (0..=length + 1)
        .map(|i| {
            let x = i as f64 / STEPS as f64;
            let position = (x / ZERO_CROSSINGS as f64).min(1.0);
            let window = bessel_i0(KAISER_BETA * (1.0 - position * position).sqrt()) / bessel_i0(KAISER_BETA);
            let sinc = if i == 0 { 1.0 } else { (std::f64::consts::PI * x).sin() / (std::f64::consts::PI * x) };
            (sinc * window) as f32
        })
        .collect()
}

pub fn resample(audio: &Audio, rate: u32) -> Audio {
    if rate == audio.rate {
        return audio.clone();
    }
    let table = kernel();
    let ratio = audio.rate as f64 / rate as f64;
    let cutoff = (1.0 / ratio).min(1.0) * PASSBAND;
    let reach = ZERO_CROSSINGS as f64 / cutoff;
    let frames = audio.frames();
    let out_frames = ((frames as f64 / ratio).round() as usize).max(1);
    let channels = audio.channels;
    let mut samples = vec![0.0f32; out_frames * channels];

    for (index, frame) in samples.chunks_exact_mut(channels).enumerate() {
        let centre = index as f64 * ratio;
        let first = (centre - reach).ceil().max(0.0) as usize;
        let last = ((centre + reach).floor() as usize).min(frames.saturating_sub(1));
        for source in first..=last {
            let position = (source as f64 - centre).abs() * cutoff * STEPS as f64;
            let step = position as usize;
            if step >= table.len() - 1 {
                continue;
            }
            let fraction = (position - step as f64) as f32;
            let weight = (table[step] + (table[step + 1] - table[step]) * fraction) * cutoff as f32;
            for (channel, value) in frame.iter_mut().enumerate() {
                *value += audio.samples[source * channels + channel] * weight;
            }
        }
    }
    Audio { samples, channels, rate }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(hz: f64, rate: u32) -> Audio {
        let samples = (0..rate).map(|i| (i as f64 * hz * std::f64::consts::TAU / rate as f64).sin() as f32 * 0.5).collect();
        Audio { samples, channels: 1, rate }
    }

    fn level(audio: &Audio) -> f32 {
        let middle = &audio.samples[audio.samples.len() / 4..audio.samples.len() * 3 / 4];
        (middle.iter().map(|s| s * s).sum::<f32>() / middle.len() as f32).sqrt()
    }

    #[test]
    fn keeps_what_fits_and_removes_what_would_alias() {
        let expected = 0.5 / 2f32.sqrt();
        let kept = resample(&tone(1000.0, 44_100), 21_000);
        assert_eq!(kept.frames(), 21_000);
        assert!((level(&kept) - expected).abs() < 0.002);
        assert!(level(&resample(&tone(15_000.0, 44_100), 21_000)) < 0.0005);
    }

    #[test]
    fn upsamples_cleanly() {
        assert!((level(&resample(&tone(5000.0, 44_100), 46_875)) - 0.5 / 2f32.sqrt()).abs() < 0.002);
    }
}
