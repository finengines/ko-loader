//! `cargo run --release --example survey -- <folder> [count]`
//! Shows what the app would suggest for a spread of real samples.
use ko_loader_lib::audio::{decode::decode, process::{prepare, suggest, FULL_RATE}};
use ko_loader_lib::library::Library;
use rayon::prelude::*;
use std::collections::BTreeMap;
use std::time::Instant;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let count: usize = args.get(2).and_then(|n| n.parse().ok()).unwrap_or(1500);
    let started = Instant::now();
    let library = Library::scan(&args[1..2]);
    println!("indexed {} files in {:?}", library.len(), started.elapsed());
    for query in ["", "kick", "hat open", "zzzz"] {
        let started = Instant::now();
        let hits = library.browse(&args[1], query, if query.is_empty() { Some("snares") } else { None });
        println!("search {query:?}: {} hits in {:?}", hits.total, started.elapsed());
    }
    for kind in ["kicks", "snares", "hats", "bass", "melodic", "loops", "vocals"] {
        let files = library.browse(&args[1], "", Some(kind)).files;
        let step = (files.len() / (count / 7)).max(1);
        let started = Instant::now();
        let results: Vec<_> = files.par_iter().step_by(step).filter_map(|e| {
            let audio = decode(e.path.as_ref()).ok()?;
            if audio.seconds() > 40.0 { return None; }
            let settings = suggest(&audio, e.is_loop);
            let out = prepare(&audio, settings);
            let full = audio.frames() as f64 * (FULL_RATE.min(audio.rate) as f64 / audio.rate as f64) * audio.channels as f64 * 2.0;
            Some((settings, out.pcm.len() as f64, full, out.gain_db, audio.channels))
        }).collect();
        let tried = files.len().div_ceil(step);
        let mut rates = BTreeMap::new();
        results.iter().for_each(|r| *rates.entry(r.0.rate).or_insert(0) += 1);
        let stereo = results.iter().filter(|r| r.0.stereo).count();
        let was = results.iter().filter(|r| r.4 == 2).count();
        let (size, full): (f64, f64) = results.iter().fold((0.0, 0.0), |a, r| (a.0 + r.1, a.1 + r.2));
        println!("{kind}: read {}/{tried} rates {rates:?} stereo kept {stereo}/{was} size {:.0}% avg {:.0} KB, {:?}", results.len(), 100.0 * size / full, size / 1000.0 / results.len() as f64, started.elapsed());
    }
}
