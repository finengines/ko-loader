//! Checks the real KO II against a backup. Read-only unless you name an empty slot:
//! `cargo run --example device_check -- <backup.pak> [empty slot]`
//!
//! With a slot, it adds one short beep, checks it, removes it, and confirms
//! everything is as it was. It stops at the first surprise.
use std::collections::BTreeMap;
use std::time::Instant;

use ko_loader_lib::backup::{self, Backup};
use ko_loader_lib::copies::Copies;
use ko_loader_lib::device::client::{Client, Slot, Upload};
use ko_loader_lib::device::transport::UsbTransport;
use ko_loader_lib::sync::{run, Plan};

type Device = Client<UsbTransport>;
type Contents = BTreeMap<u16, u32>;

fn contents(device: &mut Device) -> Contents {
    device.list().expect("sound list").iter().map(|s| (s.slot.into(), s.bytes)).collect()
}

fn apply(device: &mut Device, copies: &Copies, backup: &Backup, plan: Plan) {
    let report = run(device, &plan, copies, Some(backup), || false, |_| {});
    assert_eq!(report.problem, None, "stopped");
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let backup = backup::read(args[1].as_ref()).expect("readable backup");
    let (mut device, identity) = Client::open(UsbTransport::open().expect("USB")).expect("healthy KO II");
    println!("EP-133 {} on {}", identity.serial, identity.firmware);

    let storage = device.storage().expect("storage");
    let before = contents(&mut device);
    let used: u64 = before.values().map(|b| *b as u64).sum();
    println!("capacity {}  free {}  sounds {}  sound bytes {used}", storage.capacity, storage.free, before.len());

    let saved: Contents = backup.sounds.iter().map(|(slot, s)| (*slot, s.bytes)).collect();
    println!("matches the backup: {}", before == saved);
    for slot in before.keys().chain(saved.keys()).filter(|s| before.get(s) != saved.get(s)) {
        println!("  slot {slot}: device {:?}, backup {:?}", before.get(slot), saved.get(slot));
    }
    let empty: Vec<u16> =
        (1..=999).filter(|s| !before.contains_key(s) && !backup.used_by.contains_key(s)).collect();
    println!("empty and not used by any project: {}, last {:?}", empty.len(), empty.iter().rev().take(5).collect::<Vec<_>>());

    let Some(slot) = args.get(2).map(|s| s.parse::<u16>().expect("slot number")) else { return };
    assert!(before == saved, "the device doesn't match the backup, so nothing was sent");
    assert!(empty.contains(&slot), "slot {slot} isn't safe to use");
    let target = Slot::try_from(slot).unwrap();
    let copies = Copies::new(std::env::temp_dir().join("ko-loader-device-check")).unwrap();

    const FRAMES: usize = 23_437;
    let pcm: Vec<u8> = (0..FRAMES)
        .flat_map(|i| {
            let fade = 1.0 - i as f32 / FRAMES as f32;
            let wave = (i as f32 * 440.0 * std::f32::consts::TAU / 46_875.0).sin();
            ((wave * fade * 12_000.0) as i16).to_le_bytes()
        })
        .collect();
    let size = pcm.len();
    let beep = Upload { name: "ko loader test".into(), channels: 1, rate: 46_875, pcm, keys: false };

    let started = Instant::now();
    apply(&mut device, &copies, &backup, Plan { remove: vec![], add: vec![(target, beep)], expected: before.clone() });
    println!("added {size} bytes to {slot} in {:.2?}, checksum matches", started.elapsed());
    println!("stored as {:?}", device.info(target).expect("details"));

    let during = contents(&mut device);
    let mut expected = before.clone();
    expected.insert(slot, size as u32);
    assert!(during == expected, "something other than slot {slot} changed");

    apply(&mut device, &copies, &backup, Plan { remove: vec![target], add: vec![], expected: during });
    let after = contents(&mut device);
    let space = device.storage().expect("storage");
    println!("removed. sounds exactly as before: {}  free {} (was {})", after == before, space.free, storage.free);
}
