// Simple — Tauri backend. Replaces Electron's main.js + preload.js:
// window, folder dialog, folder scan, recents, saved covers and settings live here.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod share;

use std::collections::HashMap;
use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::{json, Map, Value};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;

const AUDIO: &[&str] = &["mp3", "flac", "wav", "ogg", "oga", "m4a", "aac", "opus", "weba"];
const COVER_NAMES: &[&str] = &["cover", "folder", "front", "album", "art"];
const COVER_EXTS: &[&str] = &["jpg", "jpeg", "png", "webp"];
const IDENTIFIER: &str = "com.simple.music";

// whether hardware acceleration is active in this run (decided at startup)
struct HwActive(bool);

fn ext_of(name: &str) -> Option<String> {
    let (_, ext) = name.rsplit_once('.')?;
    if ext.is_empty() {
        return None;
    }
    Some(ext.to_ascii_lowercase())
}

fn is_audio(name: &str) -> bool {
    ext_of(name).map_or(false, |e| AUDIO.contains(&e.as_str()))
}

fn is_lrc(name: &str) -> bool {
    ext_of(name).as_deref() == Some("lrc")
}

fn is_cover(name: &str) -> bool {
    let Some((stem, ext)) = name.rsplit_once('.') else {
        return false;
    };
    COVER_EXTS.contains(&ext.to_ascii_lowercase().as_str())
        && COVER_NAMES.contains(&stem.to_ascii_lowercase().as_str())
}

fn file_name(p: &str) -> String {
    Path::new(p)
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default()
}

// Same location Tauri's app.path().app_data_dir() uses, available before the app exists
// (needed to read the hardware acceleration setting before the webview is created).
fn data_dir() -> PathBuf {
    dirs::data_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(IDENTIFIER)
}

fn read_json<T: DeserializeOwned + Default>(f: &str) -> T {
    fs::read(data_dir().join(f))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn write_json<T: Serialize>(f: &str, v: &T) {
    let dir = data_dir();
    let _ = fs::create_dir_all(&dir);
    if let Ok(s) = serde_json::to_string(v) {
        let _ = fs::write(dir.join(f), s);
    }
}

fn settings() -> Map<String, Value> {
    match read_json::<Value>("settings.json") {
        Value::Object(m) => m,
        _ => Map::new(),
    }
}

fn save_settings(patch: Map<String, Value>) {
    let mut s = settings();
    s.extend(patch);
    write_json("settings.json", &Value::Object(s));
}

fn hw_accel_pref() -> bool {
    settings()
        .get("hwAccel")
        .and_then(Value::as_bool)
        .unwrap_or(true)
}

fn zoom_value() -> f64 {
    settings()
        .get("zoom")
        .and_then(Value::as_f64)
        .filter(|z| z.is_finite() && *z > 0.0)
        .unwrap_or(1.0)
}

fn walk(dir: &Path, rel: &mut Vec<String>, out: &mut Vec<String>) {
    let Ok(ents) = fs::read_dir(dir) else { return };
    for e in ents.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        if e.path().is_dir() {
            rel.push(name);
            walk(&e.path(), rel, out);
            rel.pop();
        } else if is_audio(&name) || is_cover(&name) || is_lrc(&name) {
            let mut parts = rel.clone();
            parts.push(name);
            out.push(parts.join("/"));
        }
    }
}

#[tauri::command]
async fn pick_folder(app: AppHandle) -> Option<String> {
    app.dialog()
        .file()
        .blocking_pick_folder()
        .map(|p| p.to_string())
}

#[tauri::command]
async fn scan(root: String) -> Vec<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut out = Vec::new();
        walk(Path::new(&root), &mut Vec::new(), &mut out);
        out
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
fn size(p: String) -> u64 {
    if !is_audio(&file_name(&p)) {
        return 0;
    }
    fs::metadata(&p).map(|m| m.len()).unwrap_or(0)
}

#[tauri::command]
async fn read(p: String, a: u64, b: u64) -> tauri::ipc::Response {
    let data = tauri::async_runtime::spawn_blocking(move || {
        if !is_audio(&file_name(&p)) {
            return Vec::new();
        }
        let want = b.saturating_sub(a) as usize;
        let mut buf = vec![0u8; want];
        let Ok(mut f) = fs::File::open(&p) else { return Vec::new() };
        if f.seek(SeekFrom::Start(a)).is_err() {
            return Vec::new();
        }
        let mut got = 0;
        while got < want {
            match f.read(&mut buf[got..]) {
                Ok(0) | Err(_) => break,
                Ok(n) => got += n,
            }
        }
        buf.truncate(got);
        buf
    })
    .await
    .unwrap_or_default();
    tauri::ipc::Response::new(data)
}

#[tauri::command]
async fn read_text(p: String) -> String {
    tauri::async_runtime::spawn_blocking(move || {
        if !is_lrc(&file_name(&p)) {
            return String::new();
        }
        let Ok(bytes) = fs::read(&p) else { return String::new() };
        let cut = bytes.len().min(1 << 20);
        String::from_utf8_lossy(&bytes[..cut]).into_owned()
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
fn sources() -> Vec<String> {
    let mut list: Vec<String> = read_json("sources.json");
    list.retain(|p| Path::new(p).exists());
    list
}

#[tauri::command]
fn set_sources(list: Vec<String>) {
    write_json("sources.json", &list);
}

#[tauri::command]
fn recents() -> Vec<Value> {
    let mut list: Vec<Value> = read_json("recents.json");
    list.retain(|r| {
        r.get("path")
            .and_then(Value::as_str)
            .map_or(false, |p| Path::new(p).exists())
    });
    list.truncate(8);
    list
}

#[tauri::command]
fn add_recent(name: String, p: String) {
    let mut list: Vec<Value> = read_json("recents.json");
    list.retain(|r| r.get("path").and_then(Value::as_str) != Some(p.as_str()));
    let at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    list.insert(0, json!({ "name": name, "path": p, "at": at }));
    list.truncate(20);
    write_json("recents.json", &list);
}

#[tauri::command]
fn save_cover(key: String, fname: String, data: Vec<u8>) -> String {
    let dir = data_dir().join("covers");
    let _ = fs::create_dir_all(&dir);
    let mut ext = Path::new(&fname)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    if !matches!(ext.as_str(), "jpg" | "jpeg" | "png" | "webp") {
        ext = "jpg".into();
    }
    use sha1::{Digest, Sha1};
    let mut h = Sha1::new();
    h.update(key.as_bytes());
    let hash: String = h.finalize().iter().map(|b| format!("{b:02x}")).collect();
    let file = dir.join(format!("{hash}.{ext}"));
    let _ = fs::write(&file, &data);
    let mut idx = match read_json::<Value>("covers.json") {
        Value::Object(m) => m,
        _ => Map::new(),
    };
    idx.insert(key, Value::String(file.to_string_lossy().into_owned()));
    write_json("covers.json", &Value::Object(idx));
    file.to_string_lossy().into_owned()
}

#[tauri::command]
fn covers() -> HashMap<String, String> {
    let idx = match read_json::<Value>("covers.json") {
        Value::Object(m) => m,
        _ => Map::new(),
    };
    idx.into_iter()
        .filter_map(|(k, v)| {
            let p = v.as_str()?.to_string();
            Path::new(&p).exists().then_some((k, p))
        })
        .collect()
}

#[tauri::command]
fn get_settings(hw: tauri::State<HwActive>) -> Value {
    json!({ "hwAccel": hw_accel_pref(), "hwActive": hw.0 })
}

#[tauri::command]
fn set_hw_accel(on: bool) {
    let mut patch = Map::new();
    patch.insert("hwAccel".into(), Value::Bool(on));
    save_settings(patch);
}

// d: 1 = bigger, -1 = smaller, 0 = reset, None = just read
#[tauri::command]
fn zoom(d: Option<f64>, app: AppHandle) -> f64 {
    let mut z = zoom_value();
    if let Some(d) = d {
        z = if d == 0.0 {
            1.0
        } else {
            (((z + d * 0.1) * 10.0).round() / 10.0).clamp(0.6, 1.8)
        };
        let mut patch = Map::new();
        patch.insert("zoom".into(), json!(z));
        save_settings(patch);
        if let Some(win) = app.get_webview_window("main") {
            let _ = win.set_zoom(z);
        }
        let _ = app.emit("zoomed", z);
    }
    z
}

#[tauri::command]
fn relaunch(app: AppHandle) {
    // AppImages run from a temp mount, so restart the original file instead
    #[cfg(target_os = "linux")]
    if let Ok(appimage) = std::env::var("APPIMAGE") {
        if let Ok(child) = std::process::Command::new(appimage).spawn() {
            let _ = child;
            app.exit(0);
            return;
        }
    }
    app.restart();
}

fn main() {
    // must be decided before the app is ready, so changing it needs a restart
    let hw_active = hw_accel_pref();
    if !hw_active {
        #[cfg(target_os = "linux")]
        {
            std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
            std::env::set_var("WEBKIT_DISABLE_COMPOSITING_MODE", "1");
        }
        #[cfg(target_os = "windows")]
        {
            std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "--disable-gpu");
        }
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(HwActive(hw_active))
        .invoke_handler(tauri::generate_handler![
            pick_folder,
            scan,
            size,
            read,
            read_text,
            sources,
            set_sources,
            recents,
            add_recent,
            save_cover,
            covers,
            get_settings,
            set_hw_accel,
            zoom,
            relaunch,
            share::share_start,
            share::share_stop,
            share::share_status,
            share::share_download,
            share::save_settings
        ])
        .setup(|app| {
            if let Some(win) = app.get_webview_window("main") {
                let z = zoom_value();
                if (z - 1.0).abs() > f64::EPSILON {
                    let _ = win.set_zoom(z);
                }
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_media_by_name() {
        assert!(is_audio("song.MP3"));
        assert!(is_audio("a.b.flac"));
        assert!(!is_audio("song.mp3.bak"));
        assert!(!is_audio("cover.jpg"));
        assert!(is_cover("Cover.JPG"));
        assert!(is_cover("folder.jpeg"));
        assert!(!is_cover("my-cover.png"));
        assert!(!is_cover("cover.gif"));
        assert!(is_lrc("Song.LRC"));
        assert!(!is_lrc("song.txt"));
    }

    #[test]
    fn walks_folders_and_skips_hidden() {
        let root = std::env::temp_dir().join(format!("simple-walk-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("Album/Sub")).unwrap();
        fs::create_dir_all(root.join(".hidden")).unwrap();
        fs::write(root.join("Album/one.mp3"), b"x").unwrap();
        fs::write(root.join("Album/Sub/two.flac"), b"x").unwrap();
        fs::write(root.join("Album/cover.jpg"), b"x").unwrap();
        fs::write(root.join("Album/one.lrc"), b"x").unwrap();
        fs::write(root.join("Album/notes.txt"), b"x").unwrap();
        fs::write(root.join(".hidden/secret.mp3"), b"x").unwrap();

        let mut out = Vec::new();
        walk(&root, &mut Vec::new(), &mut out);
        out.sort();
        assert_eq!(
            out,
            vec![
                "Album/Sub/two.flac",
                "Album/cover.jpg",
                "Album/one.lrc",
                "Album/one.mp3"
            ]
        );
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn saves_and_lists_covers() {
        let tmp = std::env::temp_dir().join(format!("simple-data-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        std::env::set_var("XDG_DATA_HOME", &tmp);

        let p = save_cover("album-key".into(), "art.PNG".into(), vec![1, 2, 3]);
        assert!(p.ends_with(".png"));
        assert_eq!(fs::read(&p).unwrap(), vec![1, 2, 3]);
        assert_eq!(covers().get("album-key").map(String::as_str), Some(p.as_str()));

        // unknown image types fall back to jpg
        let p2 = save_cover("other-key".into(), "file.exe".into(), vec![9]);
        assert!(p2.ends_with(".jpg"));
        assert_eq!(covers().len(), 2);

        std::env::remove_var("XDG_DATA_HOME");
        let _ = fs::remove_dir_all(&tmp);
    }
}
