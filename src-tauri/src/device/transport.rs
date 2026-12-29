use std::fs::{File, OpenOptions};
use std::process::Command;
use std::sync::mpsc::{channel, Receiver};
use std::time::Duration;

use fs2::FileExt;
use midir::{MidiInput, MidiInputConnection, MidiOutput, MidiOutputConnection};

use crate::error::{AppError, Result};

const PORT_HINT: &str = "EP-133";
/// Shared with other community tools, so two of them can never talk at once.
const LOCK_PATH: &str = "/tmp/ep-device.lock";

pub trait Transport: Send {
    fn send(&mut self, frame: &[u8]) -> Result<()>;
    fn receive(&mut self, timeout: Duration) -> Option<Vec<u8>>;
}

pub struct UsbTransport {
    output: MidiOutputConnection,
    _input: MidiInputConnection<()>,
    inbox: Receiver<Vec<u8>>,
    _lock: File,
}

/// Looks for the USB port only. Sends nothing to the device.
pub fn is_plugged_in() -> bool {
    MidiInput::new("ko-loader-watch")
        .map(|midi| midi.ports().iter().any(|p| midi.port_name(p).is_ok_and(|n| n.contains(PORT_HINT))))
        .unwrap_or(false)
}

/// Other apps that talk to the KO II, by process name.
const OTHER_APPS: [(&str, &str); 2] = [("EP-PatchStudio", "PatchStudio"), ("eptoolkit", "EP Toolkit")];

fn other_open_apps() -> Vec<&'static str> {
    let is_open = |process: &str| {
        Command::new("pgrep").args(["-x", process]).output().is_ok_and(|out| out.status.success())
    };
    OTHER_APPS.into_iter().filter(|(process, _)| is_open(process)).map(|(_, name)| name).collect()
}

impl UsbTransport {
    pub fn open() -> Result<Self> {
        let open = other_open_apps();
        if !open.is_empty() {
            let names = open.join(" and ");
            return Err(AppError::msg(format!("Quit {names} first. Two apps talking to the KO II at once can freeze it")));
        }
        let lock = OpenOptions::new().create(true).append(true).open(LOCK_PATH)?;
        lock.try_lock_exclusive()
            .map_err(|_| AppError::msg("Another app is using the KO II. Close it and try again"))?;

        let input = MidiInput::new("ko-loader-in").map_err(midi_error)?;
        let output = MidiOutput::new("ko-loader-out").map_err(midi_error)?;
        let missing = || AppError::msg("KO II not found. Check the USB cable and that it's switched on");
        let in_port = input
            .ports()
            .into_iter()
            .find(|p| input.port_name(p).is_ok_and(|n| n.contains(PORT_HINT)))
            .ok_or_else(missing)?;
        let out_port = output
            .ports()
            .into_iter()
            .find(|p| output.port_name(p).is_ok_and(|n| n.contains(PORT_HINT)))
            .ok_or_else(missing)?;

        let (sender, inbox) = channel();
        let mut partial: Vec<u8> = Vec::new();
        let input = input
            .connect(
                &in_port,
                "ko-loader",
                move |_, bytes, _| {
                    // Long SysEx can arrive in pieces, so join until the end marker.
                    if bytes.first() == Some(&0xf0) {
                        partial.clear();
                    } else if partial.is_empty() {
                        return;
                    }
                    partial.extend_from_slice(bytes);
                    if partial.last() == Some(&0xf7) {
                        let _ = sender.send(std::mem::take(&mut partial));
                    }
                },
                (),
            )
            .map_err(midi_error)?;
        let output = output.connect(&out_port, "ko-loader").map_err(midi_error)?;
        Ok(Self { output, _input: input, inbox, _lock: lock })
    }
}

fn midi_error(error: impl std::fmt::Display) -> AppError {
    AppError::msg(format!("Couldn't open the KO II over USB: {error}"))
}

impl Transport for UsbTransport {
    fn send(&mut self, frame: &[u8]) -> Result<()> {
        self.output.send(frame).map_err(midi_error)
    }

    fn receive(&mut self, timeout: Duration) -> Option<Vec<u8>> {
        self.inbox.recv_timeout(timeout).ok()
    }
}
