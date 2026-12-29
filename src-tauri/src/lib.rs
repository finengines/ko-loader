pub mod audio;
pub mod backup;
mod commands;
pub mod copies;
pub mod device;
pub mod error;
pub mod library;
pub mod state;
pub mod sync;

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::ipc::Invoke;
use tauri::{Emitter, Manager, Runtime, WindowEvent};

use device::sim::SimDevice;
use state::AppState;

/// `KO_SIM=<backup.pak>` runs against a pretend KO II loaded from that backup.
pub fn simulated_device() -> Option<SimDevice> {
    let path = std::env::var("KO_SIM").ok()?;
    let device = SimDevice::default();
    device.state.lock().unwrap().page_delay = std::time::Duration::from_micros(7300);
    let backup = backup::read(path.as_ref()).expect("KO_SIM should point at a .pak backup");
    for (slot, sound) in &backup.sounds {
        let bytes = backup.wav(*slot).expect("readable sound");
        let parsed = audio::wav::parse(&bytes).expect("valid wav");
        device.add(*slot, &sound.info.name, parsed.channels, parsed.rate, parsed.pcm.to_vec());
    }
    Some(device)
}

pub fn handler<R: Runtime>() -> impl Fn(Invoke<R>) -> bool + Send + Sync + 'static {
    tauri::generate_handler![
        commands::library_scan,
        commands::library_browse,
        commands::sample_original,
        commands::sample_prepare,
        commands::sample_prepared,
        commands::sound_preview,
        commands::device_status,
        commands::backup_load,
        commands::device_connect,
        commands::sync_start,
        commands::sync_cancel,
    ]
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .menu(|app| {
            // A custom Quit, because the standard one would quit in the middle of a transfer.
            let quit = MenuItem::with_id(app, "quit", "Quit KO Loader", true, Some("CmdOrCtrl+Q"))?;
            let main = Submenu::with_items(app, "KO Loader", true, &[&PredefinedMenuItem::hide(app, None)?, &quit])?;
            let edit = Submenu::with_items(
                app,
                "Edit",
                true,
                &[
                    &PredefinedMenuItem::cut(app, None)?,
                    &PredefinedMenuItem::copy(app, None)?,
                    &PredefinedMenuItem::paste(app, None)?,
                    &PredefinedMenuItem::select_all(app, None)?,
                ],
            )?;
            Menu::with_items(app, &[&main, &edit])
        })
        .on_menu_event(|app, event| {
            if event.id() == "quit" {
                if app.state::<AppState>().is_busy() {
                    let _ = app.emit("quit-blocked", ());
                } else {
                    app.exit(0);
                }
            }
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.state::<AppState>().is_busy() {
                    api.prevent_close();
                    let _ = window.emit("quit-blocked", ());
                }
            }
        })
        .setup(|app| {
            // macOS only reports plugging and unplugging to a client made on the main thread.
            if let Ok(watcher) = midir::MidiInput::new("ko-loader-main") {
                Box::leak(Box::new(watcher));
            }
            let folder = app.path().app_data_dir()?;
            let simulated = simulated_device();
            // Pretend data must never mix with what's known about a real device.
            let folder = if simulated.is_some() { folder.join("simulated") } else { folder };
            app.manage(AppState::new(folder, simulated)?);
            Ok(())
        })
        .invoke_handler(handler())
        .run(tauri::generate_context!())
        .expect("KO Loader failed to start");
}
