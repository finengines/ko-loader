use std::collections::BTreeMap;
use std::sync::atomic::{AtomicU32, AtomicUsize, Ordering};

use ko_loader_lib::copies::Copies;
use ko_loader_lib::device::client::{Client, Slot, Upload};
use ko_loader_lib::device::sim::SimDevice;
use ko_loader_lib::sync::{run, Plan, Report};

static NEXT: AtomicU32 = AtomicU32::new(0);

fn copies() -> Copies {
    let unique = format!("ko-loader-test-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed));
    Copies::new(std::env::temp_dir().join(unique)).unwrap()
}

fn slot(number: u16) -> Slot {
    Slot::try_from(number).unwrap()
}

fn sound(name: &str, bytes: usize) -> Upload {
    let pcm = (0..bytes).map(|i| (i * 31 % 251) as u8).collect();
    Upload { name: name.into(), channels: 1, rate: 25_000, pcm, keys: false }
}

fn device() -> SimDevice {
    let device = SimDevice::default();
    device.add(1, "old kick", 1, 46_875, vec![1; 9000]);
    device.add(2, "keep me", 1, 46_875, vec![2; 5000]);
    device
}

fn expected(device: &SimDevice) -> BTreeMap<u16, u32> {
    device.state.lock().unwrap().sounds.iter().map(|(slot, (pcm, _))| (*slot, pcm.len() as u32)).collect()
}

fn sync(device: &SimDevice, plan: &Plan, copies: &Copies, cancel_after: usize) -> Report {
    let (mut client, _) = Client::open(device.clone()).unwrap();
    let checks = AtomicUsize::new(0);
    run(&mut client, plan, copies, None, || checks.fetch_add(1, Ordering::Relaxed) >= cancel_after, |_| {})
}

#[test]
fn adds_replaces_and_removes() {
    let (device, copies) = (device(), copies());
    let plan = Plan {
        remove: vec![slot(2)],
        add: vec![(slot(1), sound("new kick", 1300)), (slot(150), sound("snare", 866))],
        expected: expected(&device),
    };
    let report = sync(&device, &plan, &copies, usize::MAX);
    assert_eq!(report.problem, None);
    assert_eq!(report.removed, [2]);

    let state = device.state.lock().unwrap();
    assert_eq!(state.sounds.keys().copied().collect::<Vec<_>>(), [1, 150]);
    assert_eq!(state.sounds[&1].0, sound("", 1300).pcm);
    assert_eq!(state.sounds[&1].1["name"], "new kick");
    assert_eq!(state.sounds[&1].1["sound.amplitude"], 100);
    // Both sounds that left the device were copied first.
    assert!(copies.has(crc32fast::hash(&[1; 9000]), 9000));
    assert!(copies.has(crc32fast::hash(&[2; 5000]), 5000));
}

#[test]
fn touches_nothing_if_the_device_changed() {
    let device = device();
    let plan = Plan { remove: vec![slot(1)], add: vec![], expected: BTreeMap::from([(1, 9000)]) };
    let report = sync(&device, &plan, &copies(), usize::MAX);
    assert!(report.problem.unwrap().contains("has changed"));
    assert_eq!(device.state.lock().unwrap().sounds.len(), 2);
}

#[test]
fn touches_nothing_if_it_would_not_fit() {
    let device = device();
    let plan = Plan {
        remove: vec![slot(1)],
        add: vec![(slot(5), sound("huge", 27_000_000)); 5],
        expected: expected(&device),
    };
    let report = sync(&device, &plan, &copies(), usize::MAX);
    assert!(report.problem.unwrap().contains("doesn't fit"));
    assert_eq!(device.state.lock().unwrap().sounds.len(), 2);
}

#[test]
fn stops_dead_when_the_firmware_faults() {
    let device = device();
    device.state.lock().unwrap().crash_on_page = Some(1);
    let plan = Plan {
        remove: vec![],
        add: vec![(slot(10), sound("a", 2000)), (slot(11), sound("b", 3000))],
        expected: expected(&device),
    };
    let report = sync(&device, &plan, &copies(), usize::MAX);
    assert!(report.needs_restart);
    assert!(report.added.is_empty());
    let state = device.state.lock().unwrap();
    assert_eq!(state.log.last().unwrap()[..4], [0x02, 0x01, 0x00, 0x01], "nothing is sent after the fault");
}

#[test]
fn asks_for_a_restart_when_a_transfer_stops_part_way() {
    let device = device();
    device.state.lock().unwrap().refuse_page = Some(1);
    let plan = Plan { remove: vec![], add: vec![(slot(10), sound("a", 2000))], expected: expected(&device) };
    let report = sync(&device, &plan, &copies(), usize::MAX);
    assert!(report.needs_restart);
    assert!(report.problem.unwrap().contains("no space"));
}

#[test]
fn notices_a_damaged_upload() {
    let device = device();
    device.state.lock().unwrap().corrupt_uploads = true;
    let plan = Plan { remove: vec![], add: vec![(slot(10), sound("a", 2000))], expected: expected(&device) };
    let report = sync(&device, &plan, &copies(), usize::MAX);
    assert!(report.problem.unwrap().contains("didn't arrive intact"));
    assert!(!report.needs_restart);
}

#[test]
fn cancelling_never_cuts_a_sound_in_half() {
    let device = device();
    let plan = Plan {
        remove: vec![],
        add: vec![(slot(10), sound("a", 2000)), (slot(11), sound("b", 3000))],
        expected: expected(&device),
    };
    let report = sync(&device, &plan, &copies(), 1);
    assert!(report.cancelled);
    assert_eq!(report.added, [10]);
    assert_eq!(device.state.lock().unwrap().sounds[&10].0.len(), 2000);
}

#[test]
fn only_real_slots_exist() {
    for bad in [0, 1000, 2000, 3000] {
        assert!(Slot::try_from(bad).is_err());
    }
}

#[test]
fn reads_a_full_library_across_pages() {
    let device = SimDevice::default();
    for number in 1..=999 {
        device.add(number, &format!("sound {number}"), 1, 21_000, vec![number as u8; 700]);
    }
    let (mut client, identity) = Client::open(device).unwrap();
    assert_eq!(identity.firmware, "2.5.1");
    assert_eq!(client.list().unwrap().len(), 999);
    assert_eq!(client.info(slot(999)).unwrap().name, "sound 999");
    assert_eq!(client.download(slot(7)).unwrap(), vec![7; 700]);
}

#[test]
fn counts_whole_blocks_when_checking_the_fit() {
    let device = SimDevice::default();
    // Leaves 512 KB: enough for the audio alone, but not for the blocks it takes.
    device.add(999, "filler", 1, 46_875, vec![0; 127_801_344 - 512 * 1024]);
    let plan = Plan {
        remove: vec![],
        add: (1..=100).map(|n| (slot(n), sound("tiny", 2050))).collect(),
        expected: expected(&device),
    };
    let report = sync(&device, &plan, &copies(), usize::MAX);
    assert!(report.problem.unwrap().contains("doesn't fit"));
    assert!(report.added.is_empty());
}
