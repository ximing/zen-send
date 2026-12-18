use std::collections::HashMap;
use std::sync::atomic::Ordering;
use std::sync::{Mutex, OnceLock};

use crate::state::{app_url, save_config, DesktopState};
use tauri::webview::{DownloadEvent, NewWindowResponse, PageLoadEvent};
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_opener::OpenerExt;

pub fn show_main(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    {
        let _ = app.show();
    }
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

fn remember_window(app: &AppHandle, window: &tauri::WebviewWindow) {
    let Some(state) = app.try_state::<DesktopState>() else {
        return;
    };
    let mut config = state.config.lock().expect("config");
    let maximized = window.is_maximized().unwrap_or(false);
    config.window.is_maximized = maximized;
    if !maximized {
        if let (Ok(position), Ok(size), Ok(scale)) = (
            window.outer_position(),
            window.outer_size(),
            window.scale_factor(),
        ) {
            let position = position.to_logical::<f64>(scale);
            let size = size.to_logical::<f64>(scale);
            config.window.x = Some(position.x);
            config.window.y = Some(position.y);
            config.window.width = size.width;
            config.window.height = size.height;
        }
    }
    let snapshot = config.clone();
    drop(config);
    save_config(app, &snapshot);
}

pub fn bridge_script(server_url: &str, version: &str, platform: &str) -> String {
    include_str!("../scripts/zen-bridge.js")
        .replace(
            "__ZEN_SERVER_URL__",
            &serde_json::to_string(server_url).unwrap_or_else(|_| "\"\"".into()),
        )
        .replace(
            "__ZEN_VERSION__",
            &serde_json::to_string(version).unwrap_or_else(|_| "\"\"".into()),
        )
        .replace(
            "__ZEN_PLATFORM__",
            &serde_json::to_string(platform).unwrap_or_else(|_| "\"\"".into()),
        )
}

/// Dev uses `devUrl`. Release uses `frontendDist` when it is a URL.
fn configured_page(app: &AppHandle) -> String {
    let build = &app.config().build;
    let url = if cfg!(debug_assertions) {
        build.dev_url.clone()
    } else {
        match &build.frontend_dist {
            Some(tauri::utils::config::FrontendDist::Url(url)) => Some(url.clone()),
            _ => None,
        }
    };
    url.map(|url| url.as_str().trim_end_matches('/').to_string())
        .unwrap_or_default()
}

pub fn create_main_window(app: &AppHandle) -> tauri::Result<()> {
    let page = app_url();
    let state = app.state::<DesktopState>();
    let (saved, server_url) = {
        let config = state.config.lock().expect("config");
        (config.window.clone(), config.server_url.clone())
    };
    let version = app.package_info().version.to_string();
    let script = bridge_script(&server_url, &version, crate::state::electron_platform());

    let window_config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == "main")
        .cloned()
        .expect("main window config");
    let configured = configured_page(app);
    let mut builder = if page.trim_end_matches('/') == configured {
        WebviewWindowBuilder::from_config(app, &window_config)?
    } else {
        let parsed: Url = page.parse().expect("invalid ZEN_SEND_WEB_URL");
        WebviewWindowBuilder::new(app, "main", WebviewUrl::External(parsed))
            .title("Zen Send")
            .min_inner_size(460.0, 600.0)
    };

    builder = builder
        .inner_size(saved.width, saved.height)
        .visible(false)
        .initialization_script(script)
        .on_page_load(|window, payload| {
            if payload.event() == PageLoadEvent::Finished {
                let _ = window.show();
            }
        })
        .on_navigation(|url| url.scheme() != "file")
        .on_new_window({
            let app_handle = app.clone();
            move |url, _features| {
                if url.scheme() == "https" {
                    let _ = app_handle.opener().open_url(url.as_str(), None::<&str>);
                }
                NewWindowResponse::Deny
            }
        })
        .on_download(|webview, event| {
            handle_download(&webview, event);
            true
        });

    if let (Some(x), Some(y)) = (saved.x, saved.y) {
        if position_is_visible(app, x, y) {
            builder = builder.position(x, y);
        }
    }
    if saved.is_maximized {
        builder = builder.maximized(true);
    }
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone())?;
    }

    let window = builder.build()?;
    let app_handle = app.clone();
    let watched = window.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::CloseRequested { api, .. } => {
            remember_window(&app_handle, &watched);
            let quitting = app_handle
                .try_state::<DesktopState>()
                .map(|state| state.quitting.load(Ordering::SeqCst))
                .unwrap_or(false);
            if !quitting {
                api.prevent_close();
                let _ = watched.hide();
            }
        }
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
            remember_window(&app_handle, &watched);
        }
        WindowEvent::DragDrop(tauri::DragDropEvent::Enter { .. }) => {
            let _ = watched.eval(
                "window.__zenEmitFileDragState&&window.__zenEmitFileDragState(true)",
            );
        }
        WindowEvent::DragDrop(tauri::DragDropEvent::Leave) => {
            let _ = watched.eval(
                "window.__zenEmitFileDragState&&window.__zenEmitFileDragState(false)",
            );
        }
        WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) => {
            let _ = watched.eval(
                "window.__zenEmitFileDragState&&window.__zenEmitFileDragState(false)",
            );
            let mut files = Vec::new();
            for path in paths {
                collect_dropped_files(path, 0, &mut files);
            }
            if files.is_empty() {
                return;
            }
            if let Ok(json) = serde_json::to_string(&files) {
                let _ = watched.eval(format!(
                    "window.__zenEmitFileDrop&&window.__zenEmitFileDrop({json})"
                ));
            }
        }
        _ => {}
    });

    Ok(())
}

fn collect_dropped_files(path: &std::path::Path, depth: usize, out: &mut Vec<String>) {
    if depth > 10 {
        return;
    }
    if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
        if name.starts_with('.') {
            return;
        }
    }
    if path.is_file() {
        out.push(path.display().to_string());
        return;
    }
    if path.is_dir() {
        if let Ok(entries) = std::fs::read_dir(path) {
            for entry in entries.flatten() {
                collect_dropped_files(&entry.path(), depth + 1, out);
            }
        }
    }
}

fn pending_downloads() -> &'static Mutex<HashMap<String, std::path::PathBuf>> {
    static PENDING: OnceLock<Mutex<HashMap<String, std::path::PathBuf>>> = OnceLock::new();
    PENDING.get_or_init(|| Mutex::new(HashMap::new()))
}

fn handle_download<R: tauri::Runtime>(webview: &tauri::Webview<R>, event: DownloadEvent<'_>) {
    match event {
        DownloadEvent::Requested { url, destination } => {
            let Some(dir) = download_directory(webview) else {
                return;
            };
            let path = unique_download_path(&dir, &suggested_file_name(&url));
            if let Ok(mut pending) = pending_downloads().lock() {
                pending.insert(url.to_string(), path.clone());
            }
            *destination = path;
        }
        DownloadEvent::Finished { url, path, success } => {
            let saved = pending_downloads()
                .lock()
                .ok()
                .and_then(|mut pending| pending.remove(url.as_str()))
                .or(path);
            if success {
                if let Some(saved) = saved {
                    let _ = webview.opener().reveal_item_in_dir(saved);
                }
            }
        }
        _ => {}
    }
}

fn download_directory<R: tauri::Runtime>(webview: &tauri::Webview<R>) -> Option<std::path::PathBuf> {
    webview
        .path()
        .download_dir()
        .ok()
        .or_else(|| webview.path().home_dir().ok())
}

fn suggested_file_name(url: &Url) -> String {
    if let Some((_, value)) = url
        .query_pairs()
        .find(|(key, _)| key == "response-content-disposition")
    {
        if let Some(name) = filename_from_disposition(&value) {
            return name;
        }
    }

    let fallback = url
        .path_segments()
        .and_then(|mut segments| segments.next_back())
        .filter(|segment| !segment.is_empty())
        .unwrap_or("download");
    sanitize_file_name(&percent_decode_lossy(fallback))
}

fn filename_from_disposition(value: &str) -> Option<String> {
    let lower = value.to_ascii_lowercase();
    let start = lower.find("filename=")? + "filename=".len();
    let rest = value[start..].trim();
    let raw = if let Some(stripped) = rest.strip_prefix('"') {
        stripped.split('"').next().unwrap_or("")
    } else {
        rest.split(';').next().unwrap_or("").trim()
    };
    if raw.trim().is_empty() {
        return None;
    }
    Some(sanitize_file_name(&percent_decode_lossy(raw)))
}

fn sanitize_file_name(name: &str) -> String {
    let base = name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(name)
        .trim()
        .trim_matches('.');
    let cleaned: String = base
        .chars()
        .map(|ch| if ch.is_control() { '_' } else { ch })
        .collect();
    if cleaned.is_empty() {
        "download".to_string()
    } else {
        cleaned
    }
}

fn percent_decode_lossy(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            if let Ok(byte) = u8::from_str_radix(
                std::str::from_utf8(&bytes[index + 1..index + 3]).unwrap_or(""),
                16,
            ) {
                out.push(byte);
                index += 3;
                continue;
            }
        }
        out.push(bytes[index]);
        index += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn unique_download_path(dir: &std::path::Path, file_name: &str) -> std::path::PathBuf {
    let candidate = dir.join(file_name);
    if !candidate.exists() {
        return candidate;
    }
    let path = std::path::Path::new(file_name);
    let stem = path.file_stem().and_then(|value| value.to_str()).unwrap_or(file_name);
    let extension = path.extension().and_then(|value| value.to_str());
    for index in 1..1000 {
        let name = match extension {
            Some(extension) => format!("{stem} ({index}).{extension}"),
            None => format!("{stem} ({index})"),
        };
        let path = dir.join(name);
        if !path.exists() {
            return path;
        }
    }
    candidate
}

#[cfg(test)]
mod tests {
    use super::suggested_file_name;
    use tauri::Url;

    #[test]
    fn reads_the_attachment_file_name() {
        let url = Url::parse(
            "https://files.example/transfers/1?response-content-disposition=attachment%3B%20filename%3D%22report%2520a.txt%22",
        )
        .unwrap();
        assert_eq!(suggested_file_name(&url), "report a.txt");
    }
}

fn position_is_visible(app: &AppHandle, x: f64, y: f64) -> bool {
    let Ok(monitors) = app.available_monitors() else {
        return true;
    };
    monitors.iter().any(|monitor| {
        let scale = monitor.scale_factor();
        let origin = monitor.position().to_logical::<f64>(scale);
        let size = monitor.size().to_logical::<f64>(scale);
        x >= origin.x - size.width
            && x <= origin.x + size.width
            && y >= origin.y - size.height
            && y <= origin.y + size.height
    })
}
