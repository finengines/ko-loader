//! Replays a capture of TE's own Sample Tool uploading a kick and checks that
//! we would send exactly the same bytes.
//! Fixture: icherniukh/ep133-krate (MIT).

use ko_loader_lib::device::client::{open_request, page_request, Slot, Upload};
use ko_loader_lib::device::frame::{parse, request, unpack7, Incoming, CMD_FILE};

fn official_requests() -> Vec<Vec<u8>> {
    include_str!("fixtures/sniffer-upload-kick-official.jsonl")
        .lines()
        .map(|line| serde_json::from_str::<serde_json::Value>(line).unwrap())
        .filter(|event| event["dir"] == "TX")
        .map(|event| {
            let hex = event["hex"].as_str().unwrap().replace(' ', "");
            (0..hex.len()).step_by(2).map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap()).collect()
        })
        .collect()
}

#[test]
fn upload_matches_the_official_tool_byte_for_byte() {
    let body = |frame: &Vec<u8>| unpack7(&frame[9..frame.len() - 1]);
    let puts: Vec<Vec<u8>> = official_requests()
        .into_iter()
        .filter(|f| f.len() > 10 && f[8] == CMD_FILE && body(f).first() == Some(&0x02))
        .collect();
    let pcm: Vec<u8> = puts[1..].iter().flat_map(|f| body(f)[4..].to_vec()).collect();
    assert_eq!(pcm.len(), 60_936);

    let sound = Upload { name: "kick-46875hz".into(), channels: 1, rate: 46_875, pcm, keys: false };
    let mut ours = vec![open_request(Slot::try_from(97).unwrap(), &sound)];
    ours.extend(sound.pcm.chunks(433).enumerate().map(|(i, c)| page_request(i as u16, c)));
    ours.push(page_request(ours.len() as u16 - 1, &[]));

    assert_eq!(ours.len(), puts.len());
    for (official, payload) in puts.iter().zip(&ours) {
        let id = (((official[6] & 0x1f) as u16) << 7) | official[7] as u16;
        assert_eq!(&request(id, CMD_FILE, payload), official);
    }
}

#[test]
fn reads_official_replies() {
    let line = include_str!("fixtures/sniffer-upload-kick-official.jsonl").lines().nth(3).unwrap();
    let event: serde_json::Value = serde_json::from_str(line).unwrap();
    let hex = event["hex"].as_str().unwrap();
    let bytes: Vec<u8> =
        (0..hex.len()).step_by(2).map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap()).collect();
    let Incoming::Reply { status, payload, .. } = parse(&bytes) else { panic!("not a reply") };
    assert_eq!(status, 0);
    assert!(String::from_utf8_lossy(&payload).starts_with("product:EP-133;mode:normal"));
}
