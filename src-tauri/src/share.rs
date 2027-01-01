// LAN / Tailscale sharing: host server and downloads. Same protocol as share-server.js and Plainsong.
use serde_json::{json, Value};
use std::fs;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::net::{TcpListener, TcpStream, UdpSocket};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const PORT: u16 = 47800;
static RUNNING: Mutex<Option<Arc<AtomicBool>>> = Mutex::new(None);

struct Host { info: String, library: String, password: String, files: Vec<String> }

fn mime(path: &str) -> Option<&'static str> {
    Some(match Path::new(path).extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "mp3" => "audio/mpeg", "flac" => "audio/flac", "wav" => "audio/wav", "ogg" | "oga" | "opus" => "audio/ogg",
        "m4a" => "audio/mp4", "aac" => "audio/aac", "weba" => "audio/webm", _ => return None,
    })
}

fn decode(s: &str) -> String {
    let b = s.as_bytes();
    let (mut out, mut i) = (Vec::new(), 0);
    while i < b.len() {
        let hex = if b[i] == b'%' { b.get(i + 1..i + 3).and_then(|h| std::str::from_utf8(h).ok()).and_then(|h| u8::from_str_radix(h, 16).ok()) } else { None };
        match hex {
            Some(v) => { out.push(v); i += 3 }
            None => { out.push(if b[i] == b'+' { b' ' } else { b[i] }); i += 1 }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn serve(c: TcpStream, host: &Host) -> std::io::Result<()> {
    c.set_read_timeout(Some(Duration::from_secs(15)))?;
    let mut input = BufReader::new((&c).take(16 * 1024));
    let mut first = String::new();
    input.read_line(&mut first)?;
    let (mut range, mut origin) = (String::new(), String::new());
    loop {
        let mut line = String::new();
        if input.read_line(&mut line)? == 0 || line.trim().is_empty() { break }
        if let Some((k, v)) = line.split_once(':') {
            if k.eq_ignore_ascii_case("range") { range = v.trim().into() }
            if k.eq_ignore_ascii_case("origin") { origin = v.trim().into() }
        }
    }
    let mut parts = first.split(' ');
    let (method, target) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let key = query.split('&').find_map(|p| p.strip_prefix("key=")).map(decode).unwrap_or_default();
    let ours = ["null", "tauri://localhost", "http://tauri.localhost", "https://tauri.localhost", "file://"].contains(&origin.as_str());
    let cors = if ours { format!("Access-Control-Allow-Origin: {origin}\r\n") } else { String::new() };
    let mut out = &c;
    let head = |status: &str, kind: &str, len: u64, extra: &str| {
        format!("HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {len}\r\nConnection: close\r\n{cors}{extra}\r\n")
    };
    let reply = |status: &str, body: &str| head(status, "application/json; charset=utf-8", body.len() as u64, "") + body;
    if method != "GET" { return out.write_all(reply("405 Method Not Allowed", "{}").as_bytes()) }
    if path == "/api/info" { return out.write_all(reply("200 OK", &host.info).as_bytes()) }
    if !host.password.is_empty() && key != host.password {
        std::thread::sleep(Duration::from_millis(500));
        return out.write_all(reply("401 Unauthorized", "{}").as_bytes());
    }
    if path == "/api/library" { return out.write_all(reply("200 OK", &host.library).as_bytes()) }
    let file = path.strip_prefix("/api/track/").and_then(|i| i.parse::<usize>().ok()).and_then(|i| host.files.get(i));
    let Some((name, mut f)) = file.and_then(|p| fs::File::open(p).ok().map(|f| (p, f))) else { return out.write_all(reply("404 Not Found", "{}").as_bytes()) };
    let size = f.metadata()?.len();
    let (mut from, mut to, mut partial) = (0, size.saturating_sub(1), false);
    if let Some((a, b)) = range.strip_prefix("bytes=").and_then(|r| r.split_once('-')) {
        match (a.parse::<u64>(), b.parse::<u64>()) {
            (Ok(a), b) => { from = a; partial = true; if let Ok(b) = b { to = to.min(b) } }
            (Err(_), Ok(n)) => { from = size.saturating_sub(n); partial = true }
            _ => {}
        }
    }
    let kind = mime(name).unwrap_or("audio/mpeg");
    if partial && from > to { return out.write_all(head("416 Range Not Satisfiable", kind, 0, &format!("Content-Range: bytes */{size}\r\n")).as_bytes()) }
    let len = if size == 0 { 0 } else { to - from + 1 };
    let mut extra = String::from("Accept-Ranges: bytes\r\n");
    if partial { extra += &format!("Content-Range: bytes {from}-{to}/{size}\r\n") }
    out.write_all(head(if partial { "206 Partial Content" } else { "200 OK" }, kind, len, &extra).as_bytes())?;
    f.seek(SeekFrom::Start(from))?;
    std::io::copy(&mut f.take(len), &mut out)?;
    Ok(())
}

// the address used to reach a target shows which interface that is, without sending anything
fn urls() -> Vec<String> {
    let mut out: Vec<String> = ["192.168.1.1:9", "100.100.100.100:9", "10.255.255.255:9"].iter().filter_map(|to| {
        let s = UdpSocket::bind("0.0.0.0:0").ok()?;
        s.connect(to).ok()?;
        let ip = s.local_addr().ok()?.ip();
        (!ip.is_loopback()).then(|| format!("{ip}:{PORT}"))
    }).collect();
    out.sort();
    out.dedup();
    out
}

fn stop() {
    if let Some(flag) = RUNNING.lock().unwrap().take() {
        flag.store(false, Ordering::SeqCst);
        let _ = TcpStream::connect(("127.0.0.1", PORT)); // wakes accept so the port is freed
        std::thread::sleep(Duration::from_millis(100));
    }
}

fn start(cfg: &Value) -> Result<Value, String> {
    stop();
    let text = |v: &Value, k: &str| v[k].as_str().unwrap_or("").to_string();
    let mut files = Vec::new();
    let mut tracks = Vec::new();
    for t in cfg["tracks"].as_array().ok_or("no tracks")? {
        let path = text(t, "path");
        if mime(&path).is_none() { continue }
        let ext = Path::new(&path).extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
        tracks.push(json!({"id": files.len().to_string(), "title": t["title"], "artist": t["artist"], "album": t["album"], "folder": t["folder"], "duration": t["duration"], "ext": ext}));
        files.push(path);
    }
    let playlists: Vec<Value> = cfg["playlists"].as_array().into_iter().flatten().map(|p| {
        let ids: Vec<String> = p["paths"].as_array().into_iter().flatten()
            .filter_map(|x| files.iter().position(|f| Some(f.as_str()) == x.as_str())).map(|i| i.to_string()).collect();
        json!({"name": p["name"], "ids": ids})
    }).collect();
    let password = text(cfg, "password");
    let name = std::env::var("HOSTNAME").or_else(|_| std::env::var("COMPUTERNAME")).unwrap_or_else(|_| "Simple".into());
    let host = Arc::new(Host { info: json!({"app": "plainsong", "v": 1, "name": name, "auth": !password.is_empty()}).to_string(),
        library: json!({"tracks": tracks, "playlists": playlists}).to_string(), password, files });
    let listener = TcpListener::bind(("0.0.0.0", PORT)).map_err(|e| e.to_string())?;
    let flag = Arc::new(AtomicBool::new(true));
    *RUNNING.lock().unwrap() = Some(flag.clone());
    std::thread::spawn(move || {
        for c in listener.incoming() {
            if !flag.load(Ordering::SeqCst) { break }
            let Ok(c) = c else { continue };
            let host = host.clone();
            std::thread::spawn(move || { let _ = serve(c, &host); });
        }
    });
    Ok(json!({"urls": urls()}))
}

/// saves into `dir`, skipping what is there; only audio names and plain http are accepted
fn fetch(url: &str, name: &str, dir: PathBuf) -> Result<String, String> {
    let clean: String = name.chars().map(|c| if "\\/:*?\"<>|".contains(c) || c.is_control() { '_' } else { c }).collect();
    if mime(&clean).is_none() { return Err("Not an audio download".into()) }
    let (host, path) = url.strip_prefix("http://").and_then(|r| r.split_once('/')).ok_or("Bad address")?;
    let err = |e: std::io::Error| e.to_string();
    let ready = dir.join(&clean);
    if ready.exists() { return Ok(ready.to_string_lossy().into_owned()) } // saved earlier
    let mut c = TcpStream::connect(host).map_err(err)?;
    c.set_read_timeout(Some(Duration::from_secs(30))).map_err(err)?;
    write!(c, "GET /{path} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n").map_err(err)?;
    let mut input = BufReader::new(c);
    let (mut line, mut len) = (String::new(), None);
    input.read_line(&mut line).map_err(err)?;
    if line.split(' ').nth(1) != Some("200") { return Err(format!("Host answered {}", line.trim())) }
    loop {
        line.clear();
        if input.read_line(&mut line).map_err(err)? == 0 || line.trim().is_empty() { break }
        if let Some((k, v)) = line.split_once(':') { if k.eq_ignore_ascii_case("content-length") { len = v.trim().parse::<u64>().ok() } }
    }
    fs::create_dir_all(&dir).map_err(err)?;
    let (_, ext) = clean.rsplit_once('.').ok_or("No extension")?;
    let file = dir.join(&clean);
    let part = file.with_extension(format!("{ext}.part"));
    let done = fs::File::create(&part).and_then(|mut f| std::io::copy(&mut input, &mut f));
    match done {
        Ok(got) if len.map_or(true, |l| l == got) => fs::rename(&part, &file).map_err(err)?,
        _ => { let _ = fs::remove_file(&part); return Err("Download was cut off".into()) }
    }
    Ok(file.to_string_lossy().into_owned())
}

/// writes a settings export into Downloads, without overwriting an earlier one
#[tauri::command]
pub fn save_settings(name: String, text: String) -> Result<String, String> {
    let stem = name.strip_suffix(".json").filter(|s| s.starts_with("simple-settings-") && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')).ok_or("Bad file name")?;
    let dir = dirs::download_dir().ok_or("No Downloads folder")?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut file = dir.join(&name);
    let mut n = 2;
    while file.exists() { file = dir.join(format!("{stem} ({n}).json")); n += 1 }
    fs::write(&file, text).map_err(|e| e.to_string())?;
    Ok(file.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn share_start(cfg: Value) -> Result<Value, String> { start(&cfg) }
#[tauri::command]
pub fn share_stop() { stop() }
#[tauri::command]
pub fn share_status() -> Option<Value> { RUNNING.lock().unwrap().as_ref().map(|_| json!({"urls": urls()})) }
#[tauri::command]
pub async fn share_download(url: String, name: String) -> Result<String, String> {
    let dir = dirs::audio_dir().ok_or("No Music folder")?.join("Simple");
    tauri::async_runtime::spawn_blocking(move || fetch(&url, &name, dir)).await.map_err(|e| e.to_string())?
}
