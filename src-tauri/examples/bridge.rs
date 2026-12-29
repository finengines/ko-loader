//! Serves the real commands over HTTP so the interface can be tested in a
//! browser. Always simulated: it refuses to start without `KO_SIM`.
//!
//! `KO_SIM=<backup.pak> cargo run --example bridge`
use std::sync::{Arc, Mutex};

use ko_loader_lib::{handler, simulated_device, state::AppState};
use tauri::ipc::{CallbackFn, InvokeBody, InvokeResponseBody};
use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, INVOKE_KEY};
use tauri::webview::InvokeRequest;
use tauri::{Listener, Manager, WebviewWindowBuilder};
use tiny_http::{Header, Response, Server};

fn main() {
    let device = simulated_device().expect("set KO_SIM to a backup file");
    let folder = std::env::temp_dir().join("ko-loader-bridge");
    let app = mock_builder().invoke_handler(handler()).build(mock_context(noop_assets())).unwrap();
    app.manage(AppState::new(folder, Some(device)).unwrap());
    let window = WebviewWindowBuilder::new(&app, "main", Default::default()).build().unwrap();

    let events: Arc<Mutex<Vec<String>>> = Arc::default();
    let log = events.clone();
    app.listen_any("sync-progress", move |event| log.lock().unwrap().push(event.payload().to_string()));

    let server = Arc::new(Server::http("127.0.0.1:1421").unwrap());
    println!("bridge ready");
    let workers: Vec<_> = (0..8)
        .map(|_| {
            let (server, window, events) = (server.clone(), window.clone(), events.clone());
            std::thread::spawn(move || loop {
                let mut request = server.recv().unwrap();
                let command = request.url().trim_start_matches("/ipc/").to_string();
                if command == "events" {
                    let list = std::mem::take(&mut *events.lock().unwrap()).join(",");
                    let _ = request.respond(Response::from_string(format!("[{list}]")));
                    continue;
                }
                let mut body = String::new();
                request.as_reader().read_to_string(&mut body).unwrap();
                let invoke = InvokeRequest {
                    cmd: command,
                    callback: CallbackFn(0),
                    error: CallbackFn(1),
                    url: "tauri://localhost".parse().unwrap(),
                    body: InvokeBody::Json(serde_json::from_str(&body).unwrap_or_default()),
                    headers: Default::default(),
                    invoke_key: INVOKE_KEY.to_string(),
                };
                let kind = |value: &str| Header::from_bytes("Content-Type", value).unwrap();
                let _ = match get_ipc_response(&window, invoke) {
                    Ok(InvokeResponseBody::Json(json)) => {
                        request.respond(Response::from_string(json).with_header(kind("application/json")))
                    }
                    Ok(InvokeResponseBody::Raw(bytes)) => {
                        request.respond(Response::from_data(bytes).with_header(kind("application/octet-stream")))
                    }
                    Err(error) => {
                        request.respond(Response::from_string(error.to_string()).with_status_code(500))
                    }
                };
            })
        })
        .collect();
    workers.into_iter().for_each(|worker| worker.join().unwrap());
}
