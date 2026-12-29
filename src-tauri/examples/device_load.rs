//! Loads short sounds into empty unused slots, then checks them.
//! Leaves them on the device so they can be played.
//!
//! `cargo run --example device_load -- <backup.pak> <slot> <name> <wav> [...]`
//!
//! Stops before sending if the device doesn't match the backup, or if a chosen
//! slot isn't empty and unused.
use std::collections::BTreeMap;
use std::time::Instant;

use ko_loader_lib::audio::decode::decode;
use ko_loader_lib::audio::process::{prepare, suggest};
use ko_loader_lib::backup::{self};
use ko_loader_lib::copies::Copies;
use ko_loader_lib::device::client::{Client, Slot, Upload};
use ko_loader_lib::device::transport::UsbTransport;
use ko_loader_lib::sync::{run, Plan};

type Device = Client<UsbTransport>;
type Contents = BTreeMap<u16, u32>;

struct Job {
    path: String,
    slot: u16,
    name: String,
}

fn contents(device: &mut Device) -> Contents {
    device
        .list()
        .expect("sound list")
        .iter()
        .map(|s| (s.slot.into(), s.bytes))
        .collect()
}

fn upload(path: &str, name: &str) -> Upload {
    let audio = decode(path.as_ref()).expect("readable sample");
    let settings = suggest(&audio, false);
    let ready = prepare(&audio, settings);
    println!(
        "  {name}: {:.2}s  {}  {} Hz  {} bytes  from {path}",
        audio.seconds(),
        if settings.stereo { "stereo" } else { "mono" },
        settings.rate,
        ready.pcm.len()
    );
    Upload {
        name: name.into(),
        channels: ready.audio.channels as u16,
        rate: ready.audio.rate,
        pcm: ready.pcm,
        keys: false,
    }
}

fn jobs_from_args(args: &[String]) -> Vec<Job> {
    assert!(
        args.len() >= 5 && (args.len() - 2) % 3 == 0,
        "usage: device_load <backup.pak> <slot> <name> <wav> [<slot> <name> <wav>...]"
    );
    args[2..]
        .chunks(3)
        .map(|chunk| Job {
            slot: chunk[0].parse().expect("slot number"),
            name: chunk[1].clone(),
            path: chunk[2].clone(),
        })
        .collect()
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let jobs = jobs_from_args(&args);
    let backup = backup::read(args[1].as_ref()).expect("readable backup");
    let (mut device, identity) =
        Client::open(UsbTransport::open().expect("USB")).expect("healthy KO II");
    println!("EP-133 {} on {}", identity.serial, identity.firmware);

    let storage = device.storage().expect("storage");
    let before = contents(&mut device);
    println!(
        "capacity {}  free {}  sounds {}",
        storage.capacity,
        storage.free,
        before.len()
    );

    let saved: Contents = backup
        .sounds
        .iter()
        .map(|(slot, s)| (*slot, s.bytes))
        .collect();
    assert!(
        before == saved,
        "the device doesn't match the backup, so nothing was sent"
    );
    let empty: Vec<u16> = (1..=999)
        .filter(|s| !before.contains_key(s) && !backup.used_by.contains_key(s))
        .collect();
    for job in &jobs {
        assert!(
            empty.contains(&job.slot),
            "slot {} isn't safe to use",
            job.slot
        );
    }

    println!("preparing");
    let add: Vec<(Slot, Upload)> = jobs
        .iter()
        .map(|job| {
            (
                Slot::try_from(job.slot).unwrap(),
                upload(&job.path, &job.name),
            )
        })
        .collect();
    let copies = Copies::new(std::env::temp_dir().join("ko-loader-device-load")).unwrap();

    let started = Instant::now();
    let report = run(
        &mut device,
        &Plan {
            remove: vec![],
            add: add.clone(),
            expected: before.clone(),
        },
        &copies,
        Some(&backup),
        || false,
        |_| {},
    );
    let elapsed = started.elapsed();
    assert_eq!(report.problem, None, "stopped");
    let added: Vec<u16> = jobs.iter().map(|job| job.slot).collect();
    assert_eq!(report.added, added);

    let after = contents(&mut device);
    let mut expected = before.clone();
    for (slot, sound) in &add {
        expected.insert((*slot).into(), sound.pcm.len() as u32);
        let info = device.info(*slot).expect("details");
        assert_eq!(
            info.crc,
            crc32fast::hash(&sound.pcm),
            "slot {} checksum",
            u16::from(*slot)
        );
        assert_eq!(info.name, sound.name);
        println!("  stored {} as {}  crc ok", u16::from(*slot), info.name);
    }
    assert!(
        after == expected,
        "something other than the test slots changed"
    );

    let space = device.storage().expect("storage");
    let bytes: usize = add.iter().map(|(_, s)| s.pcm.len()).sum();
    println!(
        "sent {} sounds, {bytes} bytes in {:.2?}  ({:.1} KB/s including checks)",
        add.len(),
        elapsed,
        bytes as f64 / elapsed.as_secs_f64() / 1000.0
    );
    println!(
        "free {} (was {})  sounds {}",
        space.free,
        storage.free,
        after.len()
    );
    println!(
        "left on the device: {}",
        jobs.iter()
            .map(|job| format!("{} {}", job.slot, job.name))
            .collect::<Vec<_>>()
            .join(", ")
    );
}
