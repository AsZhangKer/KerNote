#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
use std::path::{Path, PathBuf};
use tao::{
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopProxy},
    platform::windows::WindowBuilderExtWindows,
    window::{ResizeDirection, WindowBuilder},
};
use wry::{DragDropEvent, WebViewBuilder};

const TEMPLATE: &str = include_str!("../web/index.html");
const CSS: &str = include_str!("../web/styles.css");
const JS_ICONS: &str = include_str!("../web/icons.js");
const JS_MD: &str = include_str!("../web/markdown.js");
const JS_APP: &str = include_str!("../web/app.js");

enum UserEvent {
    Ipc { id: u64, op: String, payload: String },
    Dropped { paths: Vec<PathBuf>, x: i32, y: i32 },
    TrayShow,
    TrayExit,
}

fn data_dir() -> PathBuf {
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    base.join("KerNote")
}

fn autosave_path() -> PathBuf {
    data_dir().join("autosave.json")
}

fn base64_encode(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for chunk in data.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = *chunk.get(1).unwrap_or(&0) as u32;
        let b2 = *chunk.get(2).unwrap_or(&0) as u32;
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(T[((n >> 18) & 63) as usize] as char);
        out.push(T[((n >> 12) & 63) as usize] as char);
        if chunk.len() > 1 {
            out.push(T[((n >> 6) & 63) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(T[(n & 63) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

fn js_string(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn mime_for(path: &Path) -> &'static str {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "ogv" => "video/ogg",
        "mov" => "video/quicktime",
        "mkv" => "video/x-matroska",
        "md" | "markdown" => "text/markdown",
        "txt" | "log" | "text" => "text/plain",
        "json" => "text/plain",
        "csv" => "text/csv",
        "tsv" => "text/plain",
        "c" | "h" | "cpp" | "cc" | "cxx" | "hpp" | "hh" | "cs" | "java" | "kt" | "kts"
        | "js" | "jsx" | "mjs" | "cjs" | "ts" | "tsx" | "yaml" | "yml" | "toml" | "ini"
        | "cfg" | "bat" | "cmd" | "sh" | "bash" | "zsh" | "m" | "mm" | "cmake" | "d"
        | "diff" | "patch" | "gcode" | "nc" | "go" | "jsp" | "lua" | "php" | "py" | "ps1"
        | "rb" | "rs" | "tex" | "vb" | "sql" => "text/plain",
        "css" => "text/css",
        "html" | "htm" => "text/html",
        "xml" => "text/xml",
        _ => "application/octet-stream",
    }
}

fn file_kind(path: &Path) -> &'static str {
    let m = mime_for(path);
    if m.starts_with("image/") {
        "image"
    } else if m.starts_with("video/") {
        "video"
    } else if m == "text/markdown" {
        "markdown"
    } else if m.starts_with("text/") {
        "text"
    } else {
        "other"
    }
}

/// Read a local file into a data URL. 32 MB cap for text-like embeds, 256 MB for media.
fn read_as_data_url(path: &Path) -> Result<String, String> {
    let meta = fs::metadata(path).map_err(|e| format!("无法读取文件: {e}"))?;
    let mime = mime_for(path);
    let cap: u64 = if mime.starts_with("image/") || mime.starts_with("video/") {
        256 * 1024 * 1024
    } else {
        8 * 1024 * 1024
    };
    if meta.len() > cap {
        return Err(format!("文件超过 {} MB 限制", cap / 1024 / 1024));
    }
    let bytes = fs::read(path).map_err(|e| format!("读取失败: {e}"))?;
    let mut url = String::with_capacity(bytes.len().div_ceil(3) * 4 + 64);
    url.push_str("data:");
    url.push_str(mime);
    url.push_str(";base64,");
    url.push_str(&base64_encode(&bytes));
    Ok(url)
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn percent_decode(s: &str) -> Vec<u8> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let (Some(h), Some(l)) = (hex_val(b[i + 1]), hex_val(b[i + 2])) {
                out.push((h << 4) | l);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    out
}

/// 本地媒体文件服务：http://kasset.localhost/<encodeURIComponent(绝对路径)>
/// 支持 Range 请求，视频可正常跳转进度；不把文件内容复制进文档
fn serve_asset(
    request: wry::http::Request<Vec<u8>>,
) -> wry::http::Response<std::borrow::Cow<'static, [u8]>> {
    use std::io::{Read, Seek, SeekFrom};
    use wry::http::{header, Response, StatusCode};
    let fail = |code: StatusCode, msg: &'static str| {
        Response::builder()
            .status(code)
            .header(header::CONTENT_TYPE, "text/plain")
            .body(std::borrow::Cow::Borrowed(msg.as_bytes()))
            .unwrap()
    };
    let raw = request.uri().path().trim_start_matches('/');
    let decoded = percent_decode(raw);
    let path = PathBuf::from(String::from_utf8_lossy(&decoded).into_owned());
    let meta = match fs::metadata(&path) {
        Ok(m) if m.is_file() => m,
        _ => return fail(StatusCode::NOT_FOUND, "not found"),
    };
    let total = meta.len();
    let mime = mime_for(&path);
    let range = request
        .headers()
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.strip_prefix("bytes="))
        .and_then(|s| {
            let mut it = s.split('-');
            let a = it.next().unwrap_or("").trim();
            let b = it.next().unwrap_or("").trim();
            let start = a.parse::<u64>().ok()?;
            let end = if b.is_empty() {
                total.saturating_sub(1)
            } else {
                b.parse::<u64>().ok()?.min(total.saturating_sub(1))
            };
            if start > end || start >= total {
                return None;
            }
            Some((start, end))
        });
    let (start, end, status) = match range {
        Some((s, e)) => (s, e, StatusCode::PARTIAL_CONTENT),
        None => (0, total.saturating_sub(1), StatusCode::OK),
    };
    let len = if total == 0 { 0 } else { end - start + 1 };
    let mut buf = vec![0u8; len as usize];
    if len > 0 {
        let mut f = match fs::File::open(&path) {
            Ok(f) => f,
            Err(_) => return fail(StatusCode::NOT_FOUND, "not found"),
        };
        if f.seek(SeekFrom::Start(start)).is_err() || f.read_exact(&mut buf).is_err() {
            return fail(StatusCode::INTERNAL_SERVER_ERROR, "read error");
        }
    }
    let mut resp = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, len.to_string());
    if status == StatusCode::PARTIAL_CONTENT {
        resp = resp.header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{total}"));
    }
    resp.body(std::borrow::Cow::Owned(buf)).unwrap()
}

fn base64_decode(s: &str) -> Result<Vec<u8>, String> {
    let val = |c: u8| -> Option<u8> {
        match c {
            b'A'..=b'Z' => Some(c - b'A'),
            b'a'..=b'z' => Some(c - b'a' + 26),
            b'0'..=b'9' => Some(c - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    };
    let mut out = Vec::with_capacity(s.len() * 3 / 4 + 3);
    let mut buf: u32 = 0;
    let mut bits: u32 = 0;
    for &c in s.as_bytes() {
        if c == b'=' || c == b'\n' || c == b'\r' || c == b' ' {
            continue;
        }
        let v = val(c).ok_or("base64 解码失败")? as u32;
        buf = (buf << 6) | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xFF) as u8);
        }
    }
    Ok(out)
}

// ============ 资源备份（防 KerNote.File / 原文件丢失） ============
// 备份按「原文件完整路径的哈希」命名：每个路径对应唯一一份备份，绝不串图。
fn backup_dir() -> PathBuf {
    data_dir().join("asset-backup")
}

fn fnv_hash(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for &b in bytes {
        h ^= b as u64;
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    h
}

fn backup_file_for(path: &Path) -> PathBuf {
    let norm = path.to_string_lossy().replace(std::path::MAIN_SEPARATOR, "/").to_ascii_lowercase();
    backup_dir().join(format!("{:016x}.bak", fnv_hash(norm.as_bytes())))
}

/// 有变化才写：内容（长度+哈希）与现有备份一致就不动
fn backup_asset_bytes_for(path: &Path, bytes: &[u8]) {
    let dir = backup_dir();
    let _ = fs::create_dir_all(&dir);
    let target = backup_file_for(path);
    if let Ok(ex) = fs::read(&target) {
        if ex.len() == bytes.len() && fnv_hash(&ex) == fnv_hash(bytes) {
            return;
        }
    }
    let _ = fs::write(&target, bytes);
}

/// 校验/恢复一个资源文件：
///  - 文件在：顺手把内容同步到该路径的备份，返回 "ok"
///  - 文件丢了但该路径有备份：复制回原路径，返回 "restored"
///  - 都没有：返回 "missing"
fn restore_asset_file(path_str: &str) -> &'static str {
    let p = Path::new(path_str);
    if let Ok(bytes) = fs::read(p) {
        backup_asset_bytes_for(p, &bytes);
        return "ok";
    }
    let bak = backup_file_for(p);
    if bak.is_file() {
        if let Some(parent) = p.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if fs::copy(&bak, p).is_ok() {
            return "restored";
        }
    }
    "missing"
}

/// KerNote.File 的基准目录：给了 dir（.knf 所在目录）就用它，否则用 exe 所在目录
fn asset_base_dir(dir: &str) -> PathBuf {
    if !dir.trim().is_empty() {
        return PathBuf::from(dir);
    }
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|x| x.to_path_buf()))
        .unwrap_or_else(data_dir)
}

fn save_asset_from_data_url(dir: &str, name: &str, data_url: &str) -> Result<String, String> {
    let (meta, b64) = data_url.split_once(',').ok_or("数据格式错误")?;
    let ext = if meta.contains("image/png") {
        "png"
    } else if meta.contains("image/jpeg") {
        "jpg"
    } else if meta.contains("image/gif") {
        "gif"
    } else if meta.contains("image/webp") {
        "webp"
    } else if meta.contains("image/bmp") {
        "bmp"
    } else if meta.contains("video/mp4") {
        "mp4"
    } else if meta.contains("video/webm") {
        "webm"
    } else {
        "bin"
    };
    let bytes = base64_decode(b64.trim())?;
    let base_dir = asset_base_dir(dir);
    let folder = base_dir.join("KerNote.File");
    fs::create_dir_all(&folder).map_err(|e| format!("无法创建目录: {e}"))?;
    let clean: String = name
        .chars()
        .map(|c| if "\\/:*?\"<>|\0".contains(c) { '_' } else { c })
        .collect();
    let clean = clean.trim().to_string();
    let (stem, has_ext) = match clean.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() && !e.is_empty() => (s.to_string(), true),
        _ => (if clean.is_empty() { "clipboard".to_string() } else { clean }, false),
    };
    let fname = if has_ext { format!("{stem}.{ext}") } else { format!("{stem}.{ext}") };
    let mut target = folder.join(&fname);
    let mut n = 2u32;
    while target.exists() {
        target = folder.join(format!("{stem}_{n}.{ext}"));
        n += 1;
    }
    fs::write(&target, &bytes).map_err(|e| format!("写入失败: {e}"))?;
    backup_asset_bytes_for(&target, &bytes);
    Ok(target.to_string_lossy().into_owned().replace('\\', "/"))
}

/// 把外部文件复制进 <dir>/KerNote.File/（用于剪贴板临时文件等），返回新路径
fn import_asset_to_folder(dir: &str, src: &str) -> Result<String, String> {
    let srcp = Path::new(src);
    if !srcp.is_file() {
        return Err("源文件不存在".into());
    }
    let base_dir = asset_base_dir(dir);
    let folder = base_dir.join("KerNote.File");
    fs::create_dir_all(&folder).map_err(|e| format!("无法创建目录: {e}"))?;
    let raw = srcp.file_name().and_then(|s| s.to_str()).unwrap_or("file").to_string();
    let clean: String = raw
        .chars()
        .map(|c| if "\\/:*?\"<>|\0".contains(c) { '_' } else { c })
        .collect();
    let (stem, ext) = match clean.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() && !e.is_empty() => (s.to_string(), format!(".{e}")),
        _ => (clean.clone(), String::new()),
    };
    let mut target = folder.join(format!("{stem}{ext}"));
    let mut n = 2u32;
    while target.exists() {
        target = folder.join(format!("{stem}_{n}{ext}"));
        n += 1;
    }
    fs::copy(srcp, &target).map_err(|e| format!("复制失败: {e}"))?;
    if let Ok(bytes) = fs::read(&target) {
        backup_asset_bytes_for(&target, &bytes);
    }
    Ok(target.to_string_lossy().into_owned().replace('\\', "/"))
}

fn read_text_capped(path: &Path) -> Result<String, String> {
    let meta = fs::metadata(path).map_err(|e| format!("无法读取文件: {e}"))?;
    if meta.len() > 4 * 1024 * 1024 {
        return Err("文件超过 4 MB".into());
    }
    let bytes = fs::read(path).map_err(|e| format!("读取失败: {e}"))?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

fn file_name_of(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "未命名".into())
}

/// 通过 Win32 CF_HDROP 读取资源管理器里复制到剪贴板的文件路径列表（不引入额外依赖）
fn clipboard_files() -> Vec<String> {
    use std::ffi::c_void;
    #[repr(C)]
    struct DropFiles {
        p_files: u32,
        pt: [i32; 2],
        f_nc: i32,
        f_wide: i32,
    }
    #[link(name = "user32")]
    unsafe extern "system" {
        fn IsClipboardFormatAvailable(format: u32) -> i32;
        fn OpenClipboard(hwnd: *mut c_void) -> i32;
        fn CloseClipboard() -> i32;
        fn GetClipboardData(format: u32) -> *mut c_void;
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GlobalLock(hmem: *mut c_void) -> *mut c_void;
        fn GlobalUnlock(hmem: *mut c_void) -> i32;
    }
    let mut out = Vec::new();
    const CF_HDROP: u32 = 15;
    unsafe {
        if IsClipboardFormatAvailable(CF_HDROP) == 0 {
            return out;
        }
        if OpenClipboard(std::ptr::null_mut()) == 0 {
            return out;
        }
        let handle = GetClipboardData(CF_HDROP);
        if !handle.is_null() {
            let base = GlobalLock(handle) as *const u8;
            if !base.is_null() {
                let df = base as *const DropFiles;
                let wide = (*df).f_wide != 0;
                let data = base.add((*df).p_files as usize);
                if wide {
                    let mut cur = data as *const u16;
                    loop {
                        let mut len = 0usize;
                        while *cur.add(len) != 0 {
                            len += 1;
                        }
                        if len == 0 {
                            break;
                        }
                        let slice = std::slice::from_raw_parts(cur, len);
                        out.push(String::from_utf16_lossy(slice));
                        cur = cur.add(len + 1);
                    }
                } else {
                    let mut cur = data;
                    loop {
                        let mut len = 0usize;
                        while *cur.add(len) != 0 {
                            len += 1;
                        }
                        if len == 0 {
                            break;
                        }
                        let slice = std::slice::from_raw_parts(cur, len);
                        out.push(String::from_utf8_lossy(slice).into_owned());
                        cur = cur.add(len + 1);
                    }
                }
                GlobalUnlock(handle);
            }
        }
        CloseClipboard();
    }
    out
}

#[repr(C)]
struct OpenFileNameW {
    l_struct_size: u32,
    hwnd_owner: *mut std::ffi::c_void,
    h_instance: *mut std::ffi::c_void,
    lpstr_filter: *const u16,
    lpstr_custom_filter: *mut u16,
    n_max_cust_filter: u32,
    n_filter_index: u32,
    lpstr_file: *mut u16,
    n_max_file: u32,
    lpstr_file_title: *mut u16,
    n_max_file_title: u32,
    lpstr_initial_dir: *const u16,
    lpstr_title: *const u16,
    flags: u32,
    n_file_offset: u16,
    n_file_extension: u16,
    lpstr_def_ext: *const u16,
    l_cust_data: isize,
    lpfn_hook: isize,
    lp_template_name: *const u16,
    pv_reserved: *mut std::ffi::c_void,
    dw_reserved: u32,
    flags_ex: u32,
}

#[link(name = "comdlg32")]
unsafe extern "system" {
    fn GetOpenFileNameW(ofn: *mut OpenFileNameW) -> i32;
    fn GetSaveFileNameW(ofn: *mut OpenFileNameW) -> i32;
}

/// 系统原生文件对话框，仅用于 .knf 文件
fn knf_dialog(save: bool, default_name: &str) -> Option<String> {
    const OFN_OVERWRITEPROMPT: u32 = 0x0000_0002;
    const OFN_HIDEREADONLY: u32 = 0x0000_0004;
    const OFN_NOCHANGEDIR: u32 = 0x0000_0008;
    const OFN_PATHMUSTEXIST: u32 = 0x0000_0800;
    const OFN_FILEMUSTEXIST: u32 = 0x0000_1000;
    const OFN_EXPLORER: u32 = 0x0008_0000;
    let filter: Vec<u16> = "KerNote 文件 (*.knf)\0*.knf\0所有文件 (*.*)\0*.*\0\0"
        .encode_utf16()
        .collect();
    let title_text = if save { "导出 KerNote 文件" } else { "打开 KerNote 文件" };
    let title: Vec<u16> = title_text.encode_utf16().chain(std::iter::once(0)).collect();
    let def_ext: Vec<u16> = "knf\0".encode_utf16().collect();
    let mut file_buf: Vec<u16> = vec![0u16; 4096];
    if save && !default_name.is_empty() {
        for (i, c) in default_name.encode_utf16().enumerate() {
            if i >= file_buf.len() - 1 {
                break;
            }
            file_buf[i] = c;
        }
    }
    let mut ofn: OpenFileNameW = unsafe { std::mem::zeroed() };
    ofn.l_struct_size = std::mem::size_of::<OpenFileNameW>() as u32;
    ofn.lpstr_filter = filter.as_ptr();
    ofn.n_filter_index = 1;
    ofn.lpstr_file = file_buf.as_mut_ptr();
    ofn.n_max_file = file_buf.len() as u32;
    ofn.lpstr_title = title.as_ptr();
    ofn.lpstr_def_ext = def_ext.as_ptr();
    ofn.flags = OFN_EXPLORER
        | OFN_NOCHANGEDIR
        | OFN_HIDEREADONLY
        | OFN_PATHMUSTEXIST
        | if save { OFN_OVERWRITEPROMPT } else { OFN_FILEMUSTEXIST };
    let ok = unsafe {
        if save {
            GetSaveFileNameW(&mut ofn)
        } else {
            GetOpenFileNameW(&mut ofn)
        }
    };
    if ok == 0 {
        return None;
    }
    let len = file_buf.iter().position(|&c| c == 0).unwrap_or(0);
    if len == 0 {
        return None;
    }
    let mut path = String::from_utf16_lossy(&file_buf[..len]);
    if save && !path.to_ascii_lowercase().ends_with(".knf") {
        path.push_str(".knf");
    }
    Some(path)
}

/// 选择媒体文件的系统对话框（按类型过滤），返回绝对路径
fn media_dialog(kind: &str) -> Option<String> {
    let (filter_text, title_text): (&str, &str) = match kind {
        "image" => (
            "图片 (*.png;*.jpg;*.jpeg;*.gif;*.webp;*.bmp;*.svg;*.avif)\0*.png;*.jpg;*.jpeg;*.gif;*.webp;*.bmp;*.svg;*.avif\0所有文件 (*.*)\0*.*\0\0",
            "选择图片",
        ),
        "video" => (
            "视频 (*.mp4;*.webm;*.mov;*.mkv;*.m4v;*.avi)\0*.mp4;*.webm;*.mov;*.mkv;*.m4v;*.avi\0所有文件 (*.*)\0*.*\0\0",
            "选择视频",
        ),
        _ => (
            "音频 (*.mp3;*.wav;*.ogg;*.flac;*.m4a;*.aac)\0*.mp3;*.wav;*.ogg;*.flac;*.m4a;*.aac\0所有文件 (*.*)\0*.*\0\0",
            "选择音频",
        ),
    };
    let OFN_HIDEREADONLY: u32 = 0x0000_0004;
    let OFN_NOCHANGEDIR: u32 = 0x0000_0008;
    let OFN_PATHMUSTEXIST: u32 = 0x0000_0800;
    let OFN_FILEMUSTEXIST: u32 = 0x0000_1000;
    let OFN_EXPLORER: u32 = 0x0008_0000;
    let filter: Vec<u16> = filter_text.encode_utf16().collect();
    let title: Vec<u16> = title_text.encode_utf16().chain(std::iter::once(0)).collect();
    let mut file_buf: Vec<u16> = vec![0u16; 4096];
    let mut ofn: OpenFileNameW = unsafe { std::mem::zeroed() };
    ofn.l_struct_size = std::mem::size_of::<OpenFileNameW>() as u32;
    ofn.lpstr_filter = filter.as_ptr();
    ofn.n_filter_index = 1;
    ofn.lpstr_file = file_buf.as_mut_ptr();
    ofn.n_max_file = file_buf.len() as u32;
    ofn.lpstr_title = title.as_ptr();
    ofn.flags = OFN_EXPLORER | OFN_NOCHANGEDIR | OFN_HIDEREADONLY | OFN_PATHMUSTEXIST | OFN_FILEMUSTEXIST;
    let ok = unsafe { GetOpenFileNameW(&mut ofn) };
    if ok == 0 {
        return None;
    }
    let len = file_buf.iter().position(|&c| c == 0).unwrap_or(0);
    if len == 0 {
        return None;
    }
    Some(String::from_utf16_lossy(&file_buf[..len]))
}

/// 读取剪贴板纯文本（CF_UNICODETEXT）
fn clipboard_text() -> String {
    use std::ffi::c_void;
    #[link(name = "user32")]
    unsafe extern "system" {
        fn IsClipboardFormatAvailable(format: u32) -> i32;
        fn OpenClipboard(hwnd: *mut c_void) -> i32;
        fn CloseClipboard() -> i32;
        fn GetClipboardData(format: u32) -> *mut c_void;
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GlobalLock(hmem: *mut c_void) -> *mut c_void;
        fn GlobalUnlock(hmem: *mut c_void) -> i32;
    }
    const CF_UNICODETEXT: u32 = 13;
    unsafe {
        if IsClipboardFormatAvailable(CF_UNICODETEXT) == 0 {
            return String::new();
        }
        if OpenClipboard(std::ptr::null_mut()) == 0 {
            return String::new();
        }
        let handle = GetClipboardData(CF_UNICODETEXT);
        let mut out = String::new();
        if !handle.is_null() {
            let p = GlobalLock(handle) as *const u16;
            if !p.is_null() {
                let mut len = 0usize;
                while *p.add(len) != 0 {
                    len += 1;
                }
                out = String::from_utf16_lossy(std::slice::from_raw_parts(p, len));
                GlobalUnlock(handle);
            }
        }
        CloseClipboard();
        out
    }
}

/// 把一组文件路径按资源管理器「复制文件」的方式放进剪贴板（CF_HDROP）
fn clipboard_set_files(paths: &[String]) -> bool {
    use std::ffi::c_void;
    #[repr(C)]
    struct DropFiles {
        p_files: u32,
        pt: [i32; 2],
        f_nc: i32,
        f_wide: i32,
    }
    #[link(name = "user32")]
    unsafe extern "system" {
        fn OpenClipboard(hwnd: *mut c_void) -> i32;
        fn EmptyClipboard() -> i32;
        fn CloseClipboard() -> i32;
        fn SetClipboardData(format: u32, hmem: *mut c_void) -> *mut c_void;
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GlobalAlloc(flags: u32, bytes: usize) -> *mut c_void;
        fn GlobalLock(hmem: *mut c_void) -> *mut c_void;
        fn GlobalUnlock(hmem: *mut c_void) -> i32;
    }
    const GMEM_MOVEABLE: u32 = 0x0002;
    const CF_HDROP: u32 = 15;
    let mut wide: Vec<u16> = Vec::new();
    for p in paths {
        wide.extend(p.encode_utf16());
        wide.push(0);
    }
    wide.push(0);
    let header = 20usize;
    let bytes = header + wide.len() * 2;
    unsafe {
        let h = GlobalAlloc(GMEM_MOVEABLE, bytes);
        if h.is_null() {
            return false;
        }
        let base = GlobalLock(h) as *mut u8;
        if base.is_null() {
            return false;
        }
        std::ptr::write_bytes(base, 0, bytes);
        let df = base as *mut DropFiles;
        (*df).p_files = header as u32;
        (*df).f_wide = 1;
        std::ptr::copy_nonoverlapping(wide.as_ptr() as *const u8, base.add(header), wide.len() * 2);
        GlobalUnlock(h);
        if OpenClipboard(std::ptr::null_mut()) == 0 {
            return false;
        }
        EmptyClipboard();
        let ok = !SetClipboardData(CF_HDROP, h).is_null();
        CloseClipboard();
        ok
    }
}

/// 导出文件对话框：default_name 带扩展名（如 note.md）
fn save_as_dialog(default_name: &str) -> Option<String> {
    const OFN_OVERWRITEPROMPT: u32 = 0x0000_0002;
    const OFN_HIDEREADONLY: u32 = 0x0000_0004;
    const OFN_NOCHANGEDIR: u32 = 0x0000_0008;
    const OFN_PATHMUSTEXIST: u32 = 0x0000_0800;
    const OFN_EXPLORER: u32 = 0x0008_0000;
    let ext = Path::new(default_name)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("txt")
        .to_ascii_lowercase();
    let filter_text = format!("(*.{ext})\0*.{ext}\0所有文件 (*.*)\0*.*\0\0");
    let filter: Vec<u16> = filter_text.encode_utf16().collect();
    let title: Vec<u16> = "导出文件".encode_utf16().chain(std::iter::once(0)).collect();
    let def_ext: Vec<u16> = format!("{ext}\0").encode_utf16().collect();
    let mut file_buf: Vec<u16> = vec![0u16; 4096];
    for (i, c) in default_name.encode_utf16().enumerate() {
        if i >= file_buf.len() - 1 {
            break;
        }
        file_buf[i] = c;
    }
    let mut ofn: OpenFileNameW = unsafe { std::mem::zeroed() };
    ofn.l_struct_size = std::mem::size_of::<OpenFileNameW>() as u32;
    ofn.lpstr_filter = filter.as_ptr();
    ofn.n_filter_index = 1;
    ofn.lpstr_file = file_buf.as_mut_ptr();
    ofn.n_max_file = file_buf.len() as u32;
    ofn.lpstr_title = title.as_ptr();
    ofn.lpstr_def_ext = def_ext.as_ptr();
    ofn.flags = OFN_EXPLORER | OFN_NOCHANGEDIR | OFN_HIDEREADONLY | OFN_PATHMUSTEXIST | OFN_OVERWRITEPROMPT;
    let ok = unsafe { GetSaveFileNameW(&mut ofn) };
    if ok == 0 {
        return None;
    }
    let len = file_buf.iter().position(|&c| c == 0).unwrap_or(0);
    if len == 0 {
        return None;
    }
    Some(String::from_utf16_lossy(&file_buf[..len]))
}

// ============ 系统托盘 ============
static TRAY_PROXY: std::sync::Mutex<Option<EventLoopProxy<UserEvent>>> = std::sync::Mutex::new(None);
static TRAY_HWND: std::sync::atomic::AtomicIsize = std::sync::atomic::AtomicIsize::new(0);
static TRAY_NID: std::sync::Mutex<Option<NotifyIconDataW>> = std::sync::Mutex::new(None);
static TASKBAR_CREATED_MSG: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

/// 注册托盘图标（NIM_ADD + 版本 4），成功返回 true
fn tray_register(nid: &NotifyIconDataW) -> bool {
    #[link(name = "shell32")]
    unsafe extern "system" {
        fn Shell_NotifyIconW(msg: u32, data: *const NotifyIconDataW) -> i32;
    }
    let ok = unsafe { Shell_NotifyIconW(0, nid) };
    if ok == 0 {
        return false;
    }
    let mut v4 = *nid;
    v4.u_version = 4;
    unsafe { Shell_NotifyIconW(4, &v4) }; // NIM_SETVERSION
    true
}

/// 退出前移除托盘图标，避免任务栏留下“幽灵图标”
fn tray_remove() {
    let hwnd = TRAY_HWND.load(std::sync::atomic::Ordering::Relaxed);
    if hwnd == 0 {
        return;
    }
    #[link(name = "shell32")]
    unsafe extern "system" {
        fn Shell_NotifyIconW(msg: u32, data: *const NotifyIconDataW) -> i32;
    }
    let nid = NotifyIconDataW {
        cb_size: std::mem::size_of::<NotifyIconDataW>() as u32,
        hwnd,
        u_id: 1,
        u_flags: 0,
        u_callback_message: 0,
        h_icon: 0,
        sz_tip: [0; 128],
        dw_state: 0,
        dw_state_mask: 0,
        sz_info: [0; 256],
        u_version: 0,
        sz_info_title: [0; 64],
        dw_info_flags: 0,
        guid_item: [0; 16],
        h_balloon_icon: 0,
    };
    unsafe { Shell_NotifyIconW(2, &nid) }; // NIM_DELETE
    TRAY_HWND.store(0, std::sync::atomic::Ordering::Relaxed);
}

#[repr(C)]
#[allow(non_snake_case)]
struct WndClassExW {
    cbSize: u32,
    style: u32,
    lpfnWndProc: isize,
    cbClsExtra: i32,
    cbWndExtra: i32,
    hInstance: isize,
    hIcon: isize,
    hCursor: isize,
    hbrBackground: isize,
    lpszMenuName: *const u16,
    lpszClassName: *const u16,
    hIconSm: isize,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct NotifyIconDataW {
    cb_size: u32,
    hwnd: isize,
    u_id: u32,
    u_flags: u32,
    u_callback_message: u32,
    h_icon: isize,
    sz_tip: [u16; 128],
    dw_state: u32,
    dw_state_mask: u32,
    sz_info: [u16; 256],
    u_version: u32,
    sz_info_title: [u16; 64],
    dw_info_flags: u32,
    guid_item: [u8; 16],
    h_balloon_icon: isize,
}

const TRAY_MSG: u32 = 0x8000 + 1; // WM_APP + 1
static ACTIVATE_MSG: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

/// 把主窗口拉到前台（必要时借前台线程输入队列权限）
fn force_foreground(hwnd: isize) {
    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetForegroundWindow() -> isize;
        fn GetWindowThreadProcessId(hwnd: isize, pid: *mut u32) -> u32;
        fn AttachThreadInput(attach: u32, attach_to: u32, on: i32) -> i32;
        fn SetForegroundWindow(hwnd: isize) -> i32;
        fn BringWindowToTop(hwnd: isize) -> i32;
        fn ShowWindow(hwnd: isize, cmd: i32) -> i32;
        fn SwitchToThisWindow(hwnd: isize, alt_tab: i32);
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetCurrentThreadId() -> u32;
    }
    unsafe {
        let fg = GetForegroundWindow();
        let fg_tid = if fg != 0 {
            GetWindowThreadProcessId(fg, std::ptr::null_mut())
        } else {
            0
        };
        let cur = GetCurrentThreadId();
        let attached = fg_tid != 0 && fg_tid != cur && AttachThreadInput(cur, fg_tid, 1) != 0;
        ShowWindow(hwnd, 9); // SW_RESTORE
        BringWindowToTop(hwnd);
        SetForegroundWindow(hwnd);
        if attached {
            AttachThreadInput(cur, fg_tid, 0);
        }
        // 兜底：系统拒绝 SetForegroundWindow 时用 SwitchToThisWindow 强制切换
        SwitchToThisWindow(hwnd, 1);
    }
}

/// 已有实例在跑时通知它显示窗口；成功通知返回 true
fn notify_existing_instance() -> bool {
    #[link(name = "user32")]
    unsafe extern "system" {
        fn RegisterWindowMessageW(name: *const u16) -> u32;
        fn FindWindowW(class: *const u16, title: *const u16) -> isize;
        fn PostMessageW(hwnd: isize, msg: u32, wp: usize, lp: isize) -> i32;
        fn AllowSetForegroundWindow(pid: i32) -> i32;
    }
    // 允许已有实例把窗口切到前台（否则 Windows 会拦下它的 SetForegroundWindow）
    unsafe { AllowSetForegroundWindow(-1) }; // ASFW_ANY
    let act: Vec<u16> = "KerNoteActivate\0".encode_utf16().collect();
    let class: Vec<u16> = "KerNoteTrayWnd\0".encode_utf16().collect();
    unsafe {
        let msg = RegisterWindowMessageW(act.as_ptr());
        for _ in 0..40 {
            let hwnd = FindWindowW(class.as_ptr(), std::ptr::null());
            if hwnd != 0 {
                PostMessageW(hwnd, msg.max(1), 0, 0);
                return true;
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
    }
    false
}

fn tray_log(_line: &str) {}

fn tray_send(ev: UserEvent) {
    if let Some(p) = TRAY_PROXY.lock().unwrap().as_ref() {
        let _ = p.send_event(ev);
    }
}

unsafe extern "system" fn tray_wndproc(hwnd: isize, msg: u32, wparam: usize, lparam: isize) -> isize {
    #[link(name = "user32")]
    unsafe extern "system" {
        fn CreatePopupMenu() -> isize;
        fn AppendMenuW(menu: isize, flags: u32, id: usize, text: *const u16) -> i32;
        fn TrackPopupMenu(menu: isize, flags: u32, x: i32, y: i32, reserved: i32, hwnd: isize, rect: *const std::ffi::c_void) -> i32;
        fn DestroyMenu(menu: isize) -> i32;
        fn GetCursorPos(pt: *mut PointI) -> i32;
        fn SetForegroundWindow(hwnd: isize) -> i32;
        fn GetForegroundWindow() -> isize;
        fn GetWindowThreadProcessId(hwnd: isize, pid: *mut u32) -> u32;
        fn AttachThreadInput(attach: u32, attach_to: u32, on: i32) -> i32;
        fn DefWindowProcW(hwnd: isize, msg: u32, wp: usize, lp: isize) -> isize;
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetCurrentThreadId() -> u32;
    }
    if msg == 0x0083 {
        tray_log("wndproc start");
    }
    // 第二次启动的程序发来激活请求：把主窗口拉到前台
    if msg != 0 && msg == ACTIVATE_MSG.load(std::sync::atomic::Ordering::Relaxed) {
        tray_send(UserEvent::TrayShow);
        return 0;
    }
    // 任务栏重启（explorer 崩溃/重启）后会广播 TaskbarCreated，需要重新添加图标
    if msg != 0 && msg == TASKBAR_CREATED_MSG.load(std::sync::atomic::Ordering::Relaxed) {
        if let Some(nid) = *TRAY_NID.lock().unwrap() {
            tray_register(&nid);
            tray_log("tray re-added after TaskbarCreated");
        }
        return 0;
    }
    if msg == TRAY_MSG {
        // 兼容两种回调格式：
        // 旧版（未 SetVersion）：wParam = uID，lParam LOWORD = 鼠标消息
        // 版本 4：wParam LOWORD = NIN_* 事件，lParam = 坐标
        let wp_lo = (wparam as u32) & 0xFFFF;
        let lp_lo = (lparam as u32) & 0xFFFF;
        tray_log(&format!("tray msg wp=0x{wp_lo:04x} lp=0x{lp_lo:04x}"));
        // 不同 Windows 版本/回调格式里事件码可能出现在 wParam 低字或 lParam 低字，两处都认
        let hit = |codes: &[u32]| codes.contains(&wp_lo) || codes.contains(&lp_lo);
        // 左键单击 / 双击 / NIN_SELECT / NIN_KEYSELECT -> 显示主窗口
        if hit(&[0x0202, 0x0203, 0x0400, 0x0401]) {
            tray_send(UserEvent::TrayShow);
            return 0;
        }
        // 右键抬起 / 上下文菜单键 -> 弹出菜单
        if hit(&[0x0205, 0x007B]) {
            unsafe {
                let menu = CreatePopupMenu();
                let show_text: Vec<u16> = "显示主窗口\0".encode_utf16().collect();
                let exit_text: Vec<u16> = "退出\0".encode_utf16().collect();
                AppendMenuW(menu, 0, 1, show_text.as_ptr());
                AppendMenuW(menu, 0x0800, 0, std::ptr::null());
                AppendMenuW(menu, 0, 2, exit_text.as_ptr());
                let mut pt = PointI { x: 0, y: 0 };
                GetCursorPos(&mut pt);
                // 弹出菜单前必须把本窗口切到前台，否则 TrackPopupMenu 会立刻返回；
                // 用 AttachThreadInput 借一下前台线程的输入队列权限
                let fg = GetForegroundWindow();
                let fg_tid = GetWindowThreadProcessId(fg, std::ptr::null_mut());
                let cur_tid = GetCurrentThreadId();
                let attached = fg_tid != 0 && fg_tid != cur_tid && AttachThreadInput(cur_tid, fg_tid, 1) != 0;
                SetForegroundWindow(hwnd);
                // TPM_RETURNCMD：直接拿到选中的菜单项 id
                let cmd = TrackPopupMenu(menu, 0x0002 | 0x0100 | 0x0020, pt.x, pt.y, 0, hwnd, std::ptr::null());
                if attached {
                    AttachThreadInput(cur_tid, fg_tid, 0);
                }
                DestroyMenu(menu);
                if cmd == 1 {
                    tray_send(UserEvent::TrayShow);
                } else if cmd == 2 {
                    tray_send(UserEvent::TrayExit);
                }
            }
            return 0;
        }
        return 0;
    }
    if msg == 0x0111 {
        // WM_COMMAND（菜单若不走 TPM_RETURNCMD 会走这里）
        match wparam & 0xFFFF {
            1 => tray_send(UserEvent::TrayShow),
            2 => tray_send(UserEvent::TrayExit),
            _ => {}
        }
        return 0;
    }
    unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) }
}

/// 在独立线程创建托盘图标（自己的隐藏窗口和消息循环）
fn spawn_tray(proxy: EventLoopProxy<UserEvent>) {
    *TRAY_PROXY.lock().unwrap() = Some(proxy);
    std::thread::spawn(move || {
        use std::ffi::c_void;
        #[link(name = "kernel32")]
        unsafe extern "system" {
            fn GetModuleHandleW(name: *const u16) -> isize;
        }
        #[link(name = "user32")]
        unsafe extern "system" {
            fn RegisterClassExW(wc: *const WndClassExW) -> u16;
            fn CreateWindowExW(
                ex_style: u32, class: *const u16, title: *const u16, style: u32,
                x: i32, y: i32, w: i32, h: i32,
                parent: isize, menu: isize, inst: isize, param: *mut c_void,
            ) -> isize;
            fn CreateIconFromResourceEx(
                bits: *const u8, size: u32, is_icon: i32, ver: u32,
                cx: i32, cy: i32, flags: u32,
            ) -> isize;
            fn LoadIconW(inst: isize, name: *const u16) -> isize;
            fn Shell_NotifyIconW(msg: u32, data: *const NotifyIconDataW) -> i32;
            fn GetMessageW(msg: *mut Msg, hwnd: isize, min: u32, max: u32) -> i32;
            fn TranslateMessage(msg: *const Msg) -> i32;
            fn DispatchMessageW(msg: *const Msg) -> isize;
        }
        #[repr(C)]
        struct Msg {
            hwnd: isize,
            msg: u32,
            wparam: usize,
            lparam: isize,
            time: u32,
            pt: PointI,
            lprivate: u32,
        }
        static ICON_BYTES: &[u8] = include_bytes!("trayicon.bin");
        unsafe {
            let hinst = GetModuleHandleW(std::ptr::null());
            let class_name: Vec<u16> = "KerNoteTrayWnd\0".encode_utf16().collect();
            let wc = WndClassExW {
                cbSize: std::mem::size_of::<WndClassExW>() as u32,
                style: 0,
                lpfnWndProc: tray_wndproc as usize as isize,
                cbClsExtra: 0,
                cbWndExtra: 0,
                hInstance: hinst,
                hIcon: 0,
                hCursor: 0,
                hbrBackground: 0,
                lpszMenuName: std::ptr::null(),
                lpszClassName: class_name.as_ptr(),
                hIconSm: 0,
            };
            let atom = RegisterClassExW(&wc);
            // 普通顶层隐藏窗口（不用 HWND_MESSAGE：消息窗口弹出菜单会立刻关闭）
            let hwnd = CreateWindowExW(0, class_name.as_ptr(), class_name.as_ptr(), 0, 0, 0, 0, 0, 0, 0, hinst, std::ptr::null_mut());
            if hwnd == 0 {
                tray_log(&format!("CreateWindowExW failed atom={atom} err={}", std::io::Error::last_os_error()));
                return;
            }
            TRAY_HWND.store(hwnd, std::sync::atomic::Ordering::Relaxed);
            let mut hicon = CreateIconFromResourceEx(
                ICON_BYTES.as_ptr(),
                ICON_BYTES.len() as u32,
                1,
                0x0003_0000,
                32,
                32,
                0,
            );
            if hicon == 0 {
                hicon = LoadIconW(0, 32512 as *const u16); // IDI_APPLICATION
            }
            let mut tip: [u16; 128] = [0; 128];
            for (i, c) in "KerNote".encode_utf16().enumerate() {
                tip[i] = c;
            }
            let nid = NotifyIconDataW {
                cb_size: std::mem::size_of::<NotifyIconDataW>() as u32,
                hwnd,
                u_id: 1,
                u_flags: 0x0000_0001 | 0x0000_0002 | 0x0000_0004, // NIF_MESSAGE | NIF_ICON | NIF_TIP
                u_callback_message: TRAY_MSG,
                h_icon: hicon,
                sz_tip: tip,
                dw_state: 0,
                dw_state_mask: 0,
                sz_info: [0; 256],
                u_version: 0,
                sz_info_title: [0; 64],
                dw_info_flags: 0,
                guid_item: [0; 16],
                h_balloon_icon: 0,
            };
            {
                #[link(name = "user32")]
                unsafe extern "system" {
                    fn RegisterWindowMessageW(name: *const u16) -> u32;
                }
                let name: Vec<u16> = "TaskbarCreated\0".encode_utf16().collect();
                TASKBAR_CREATED_MSG.store(unsafe { RegisterWindowMessageW(name.as_ptr()) }, std::sync::atomic::Ordering::Relaxed);
                let act: Vec<u16> = "KerNoteActivate\0".encode_utf16().collect();
                ACTIVATE_MSG.store(unsafe { RegisterWindowMessageW(act.as_ptr()) }, std::sync::atomic::Ordering::Relaxed);
            }
            *TRAY_NID.lock().unwrap() = Some(nid);
            // 任务栏可能还没就绪（刚开机 / explorer 刚重启），重试直到添加成功
            let mut added = 0;
            for _ in 0..40 {
                added = Shell_NotifyIconW(0, &nid);
                if added != 0 {
                    let mut nid4 = nid;
                    nid4.u_version = 4;
                    Shell_NotifyIconW(4, &nid4); // NIM_SETVERSION
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(500));
            }
            tray_log(&format!("tray add ok={added} hicon={hicon} hwnd={hwnd} cb={}", nid.cb_size));
            let _ = hwnd;
            let mut msg: Msg = std::mem::zeroed();
            loop {
                let r = GetMessageW(&mut msg, 0, 0, 0);
                if r <= 0 {
                    tray_log(&format!("tray loop exit r={r}"));
                    break;
                }
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
    });
}

/// 开关开机自启：在 HKCU\Software\Microsoft\Windows\CurrentVersion\Run 写入/删除 KerNote 项
fn set_autostart(enable: bool) -> Result<(), String> {
    #[link(name = "advapi32")]
    unsafe extern "system" {
        fn RegOpenKeyExW(hkey: isize, sub: *const u16, opts: u32, sam: u32, out: *mut isize) -> i32;
        fn RegSetValueExW(hkey: isize, name: *const u16, reserved: u32, ty: u32, data: *const u8, cb: u32) -> i32;
        fn RegDeleteValueW(hkey: isize, name: *const u16) -> i32;
        fn RegCloseKey(hkey: isize) -> i32;
    }
    const HKCU: isize = 0x80000001u32 as i32 as isize;
    const KEY_SET_VALUE: u32 = 0x0002;
    let sub: Vec<u16> = "Software\\Microsoft\\Windows\\CurrentVersion\\Run\0".encode_utf16().collect();
    let name: Vec<u16> = "KerNote\0".encode_utf16().collect();
    unsafe {
        let mut hk: isize = 0;
        if RegOpenKeyExW(HKCU, sub.as_ptr(), 0, KEY_SET_VALUE, &mut hk) != 0 {
            return Err("无法打开注册表启动项".into());
        }
        let ok = if enable {
            let exe = std::env::current_exe().map_err(|e| format!("取程序路径失败: {e}"))?;
            let cmd = format!("\"{}\" --tray", exe.to_string_lossy());
            let wide: Vec<u16> = cmd.encode_utf16().chain(std::iter::once(0)).collect();
            RegSetValueExW(hk, name.as_ptr(), 0, 1, wide.as_ptr() as *const u8, (wide.len() * 2) as u32) == 0
        } else {
            // 不存在也视为成功
            RegDeleteValueW(hk, name.as_ptr()) == 0 || true
        };
        RegCloseKey(hk);
        if ok { Ok(()) } else { Err("写入开机启动项失败".into()) }
    }
}

/// 自绘标题栏拖动时保存的「光标 - 窗口左上角」偏移（物理像素）
static GRAB: std::sync::Mutex<Option<(i32, i32)>> = std::sync::Mutex::new(None);

#[repr(C)]
#[derive(Clone, Copy)]
struct PointI {
    x: i32,
    y: i32,
}
#[repr(C)]
struct RectI {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}
#[repr(C)]
struct MonitorInfoW {
    cb_size: u32,
    rc_monitor: RectI,
    rc_work: RectI,
    dw_flags: u32,
}

fn cursor_pos() -> Option<(i32, i32)> {
    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetCursorPos(point: *mut PointI) -> i32;
    }
    let mut pt = PointI { x: 0, y: 0 };
    let ok = unsafe { GetCursorPos(&mut pt) };
    if ok == 0 {
        None
    } else {
        Some((pt.x, pt.y))
    }
}

/// 光标所在显示器的工作区（不含任务栏）：(left, top, right, bottom)
fn monitor_work_area(x: i32, y: i32) -> Option<(i32, i32, i32, i32)> {
    #[link(name = "user32")]
    unsafe extern "system" {
        fn MonitorFromPoint(pt: PointI, flags: u32) -> *mut std::ffi::c_void;
        fn GetMonitorInfoW(hmon: *mut std::ffi::c_void, mi: *mut MonitorInfoW) -> i32;
    }
    let hmon = unsafe { MonitorFromPoint(PointI { x, y }, 2) }; // MONITOR_DEFAULTTONEAREST
    if hmon.is_null() {
        return None;
    }
    let mut mi = MonitorInfoW {
        cb_size: std::mem::size_of::<MonitorInfoW>() as u32,
        rc_monitor: RectI { left: 0, top: 0, right: 0, bottom: 0 },
        rc_work: RectI { left: 0, top: 0, right: 0, bottom: 0 },
        dw_flags: 0,
    };
    let ok = unsafe { GetMonitorInfoW(hmon, &mut mi) };
    if ok == 0 {
        None
    } else {
        Some((mi.rc_work.left, mi.rc_work.top, mi.rc_work.right, mi.rc_work.bottom))
    }
}

/// DWM 隐形边框厚度（左、上、右、下）= 窗口矩形 - 可见（扩展帧）矩形
fn window_insets(window: &tao::window::Window) -> (i32, i32, i32, i32) {
    use tao::platform::windows::WindowExtWindows;
    #[link(name = "dwmapi")]
    unsafe extern "system" {
        fn DwmGetWindowAttribute(
            hwnd: isize,
            attr: u32,
            pv: *mut std::ffi::c_void,
            cb: u32,
        ) -> i32;
    }
    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetWindowRect(hwnd: isize, rect: *mut RectI) -> i32;
    }
    let hwnd = window.hwnd();
    let mut gr = RectI { left: 0, top: 0, right: 0, bottom: 0 };
    let mut vis = RectI { left: 0, top: 0, right: 0, bottom: 0 };
    let ok1 = unsafe { GetWindowRect(hwnd, &mut gr) };
    let ok2 = unsafe {
        DwmGetWindowAttribute(
            hwnd,
            9, // DWMWA_EXTENDED_FRAME_BOUNDS
            &mut vis as *mut RectI as *mut std::ffi::c_void,
            std::mem::size_of::<RectI>() as u32,
        )
    };
    if ok1 == 0 || ok2 != 0 {
        return (0, 0, 0, 0);
    }
    (vis.left - gr.left, vis.top - gr.top, gr.right - vis.right, gr.bottom - vis.bottom)
}

/// 把一个窗口的「可见矩形」摆到指定位置和尺寸（自动补偿 DWM 隐形边框，贴边后与原生一致）
fn window_apply_rect(window: &tao::window::Window, x: i32, y: i32, w: i32, h: i32) {
    let _ = window.set_maximized(false);
    let (il, it, ir, ib) = window_insets(window);
    let outer_x = x - il;
    let outer_y = y - it;
    let outer_w = w + il + ir;
    let outer_h = h + it + ib;
    let dw = window.outer_size().width as i32 - window.inner_size().width as i32;
    let dh = window.outer_size().height as i32 - window.inner_size().height as i32;
    let iw = (outer_w - dw).max(200) as u32;
    let ih = (outer_h - dh).max(150) as u32;
    window.set_inner_size(tao::dpi::PhysicalSize::new(iw, ih));
    window.set_outer_position(tao::dpi::PhysicalPosition::new(outer_x, outer_y));
}

/// 读取当前桌面壁纸并转成 data URL（供“莫奈取色”）
fn wallpaper_data_url() -> Result<String, String> {
    #[link(name = "user32")]
    unsafe extern "system" {
        fn SystemParametersInfoW(
            action: u32,
            ui_param: u32,
            pv_param: *mut std::ffi::c_void,
            f_win_ini: u32,
        ) -> i32;
    }
    let mut buf = vec![0u16; 1024];
    let ok = unsafe {
        SystemParametersInfoW(0x0014, buf.len() as u32, buf.as_mut_ptr() as *mut std::ffi::c_void, 0)
    };
    if ok == 0 {
        return Err("无法获取壁纸路径".into());
    }
    let len = buf.iter().position(|&c| c == 0).unwrap_or(0);
    let mut path = if len > 0 {
        String::from_utf16_lossy(&buf[..len])
    } else {
        String::new()
    };
    if path.trim().is_empty() {
        // 某些系统下 SPI 返回空串，退回注册表读取
        if let Ok(out) = std::process::Command::new("reg")
            .args(["query", r"HKCU\Control Panel\Desktop", "/v", "WallPaper"])
            .output()
        {
            let text = String::from_utf8_lossy(&out.stdout);
            for line in text.lines() {
                if let Some(idx) = line.find("REG_SZ") {
                    let p = line[idx + 6..].trim();
                    if !p.is_empty() {
                        path = p.to_string();
                    }
                }
            }
        }
    }
    if path.trim().is_empty() {
        return Err("壁纸是纯色或未设置".into());
    }
    read_as_data_url(Path::new(path.trim()))
}

fn save_autosave(content: &str) -> Result<(), String> {
    let dir = data_dir();
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建数据目录: {e}"))?;
    let tmp = dir.join("autosave.json.tmp");
    fs::write(&tmp, content).map_err(|e| format!("写入失败: {e}"))?;
    fs::rename(&tmp, autosave_path()).map_err(|e| format!("保存失败: {e}"))?;
    Ok(())
}

fn build_html() -> String {
    let js = format!("{JS_ICONS}\n{JS_MD}\n{JS_APP}");
    TEMPLATE
        .replace("/*__CSS__*/", CSS)
        .replace("/*__JS__*/", &js)
}

fn main() {
    // 单实例：命名互斥锁。已有实例在跑 → 通知它把窗口拉到前台，然后本进程直接退出
    {
        #[link(name = "kernel32")]
        unsafe extern "system" {
            fn CreateMutexW(attrs: *const std::ffi::c_void, initial_owner: i32, name: *const u16) -> isize;
        }
        let name: Vec<u16> = "Local\\KerNote_SingleInstance\0".encode_utf16().collect();
        let already = unsafe {
            let h = CreateMutexW(std::ptr::null(), 0, name.as_ptr());
            let err = std::io::Error::last_os_error().raw_os_error().unwrap_or(0);
            let _ = h; // 句柄不关闭，随进程存活
            err == 183 // ERROR_ALREADY_EXISTS
        };
        if already {
            notify_existing_instance();
            return;
        }
    }
    let initial = fs::read_to_string(autosave_path()).unwrap_or_default();

    let event_loop = tao::event_loop::EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy: EventLoopProxy<UserEvent> = event_loop.create_proxy();
    spawn_tray(proxy.clone());

    let icon_rgba = include_bytes!("icon.rgba").to_vec();
    let window_icon = tao::window::Icon::from_rgba(icon_rgba, 128, 128).ok();
    // 开机自启时带 --tray 参数：直接挂在托盘，不显示主窗口
    let start_hidden = std::env::args().any(|a| a == "--tray");
    let window = WindowBuilder::new()
        .with_title("KerNote")
        .with_window_icon(window_icon)
        .with_visible(!start_hidden)
        .with_decorations(false)
        .with_undecorated_shadow(true)
        .with_inner_size(tao::dpi::LogicalSize::new(1320.0, 860.0))
        .with_min_inner_size(tao::dpi::LogicalSize::new(900.0, 600.0))
        .build(&event_loop)
        .expect("无法创建窗口");

    let init_script = format!(
        "window.__INITIAL_STATE__ = {};",
        if initial.trim().is_empty() { "null".into() } else { initial }
    );

    let ipc_proxy = proxy.clone();
    let drop_proxy = proxy.clone();

    let webview = WebViewBuilder::new()
        .with_custom_protocol("kasset".into(), |_webview, request| serve_asset(request))
        .with_html(build_html())
        .with_initialization_script(&init_script)
        .with_ipc_handler(move |req: wry::http::Request<String>| {
            let body = req.body().clone();
            let mut parts = body.splitn(3, '|');
            let id = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
            let op = parts.next().unwrap_or("").to_string();
            let payload = parts.next().unwrap_or("").to_string();
            let _ = ipc_proxy.send_event(UserEvent::Ipc { id, op, payload });
        })
        .with_drag_drop_handler(move |ev: DragDropEvent| {
            if let DragDropEvent::Drop { paths, position } = ev {
                let _ = drop_proxy.send_event(UserEvent::Dropped {
                    paths,
                    x: position.0,
                    y: position.1,
                });
            }
            true
        })
        .build(&window)
        .expect("无法创建 WebView");

    event_loop.run(move |event, _elwt, control_flow| {
        *control_flow = ControlFlow::Wait;
        match event {
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => {
                // 关闭改为最小化到托盘（托盘菜单的“退出”才是真正退出）
                let _ = webview.evaluate_script(
                    "window.__onHideToTray && window.__onHideToTray()",
                );
            }
            Event::UserEvent(UserEvent::TrayShow) => {
                use tao::platform::windows::WindowExtWindows;
                let _ = window.set_minimized(false);
                window.set_visible(true);
                force_foreground(window.hwnd());
            }
            Event::UserEvent(UserEvent::TrayExit) => {
                let _ = webview
                    .evaluate_script("window.__onCloseRequest && window.__onCloseRequest()");
            }
            Event::UserEvent(UserEvent::Ipc { id, op, payload }) => {
                match op.as_str() {
                    "save" => match save_autosave(&payload) {
                        Ok(_) => {
                            let _ = webview.evaluate_script(&format!(
                                "window.__ipcResolve && window.__ipcResolve({id}, true, '')"
                            ));
                        }
                        Err(e) => {
                            let _ = webview.evaluate_script(&format!(
                                "window.__ipcResolve && window.__ipcResolve({id}, false, {})",
                                js_string(&e)
                            ));
                        }
                    },
                    "log" => {
                        eprintln!("[js] {payload}");
                    }
                    "title" => {
                        window.set_title(&format!("{} - KerNote", payload));
                        let _ = webview.evaluate_script(&format!(
                            "window.__ipcResolve && window.__ipcResolve({id}, true, '')"
                        ));
                    }
                    "readfile" => match read_as_data_url(Path::new(&payload)) {
                        Ok(url) => {
                            let _ = webview.evaluate_script(&format!(
                                "window.__ipcResolve && window.__ipcResolve({id}, true, {})",
                                js_string(&url)
                            ));
                        }
                        Err(e) => {
                            let _ = webview.evaluate_script(&format!(
                                "window.__ipcResolve && window.__ipcResolve({id}, false, {})",
                                js_string(&e)
                            ));
                        }
                    },
                    "readtext" => match read_text_capped(Path::new(&payload)) {
                        Ok(text) => {
                            let _ = webview.evaluate_script(&format!(
                                "window.__ipcResolve && window.__ipcResolve({id}, true, {})",
                                js_string(&text)
                            ));
                        }
                        Err(e) => {
                            let _ = webview.evaluate_script(&format!(
                                "window.__ipcResolve && window.__ipcResolve({id}, false, {})",
                                js_string(&e)
                            ));
                        }
                    },
                    "wallpaper" => match wallpaper_data_url() {
                        Ok(url) => {
                            let _ = webview.evaluate_script(&format!(
                                "window.__ipcResolve && window.__ipcResolve({id}, true, {})",
                                js_string(&url)
                            ));
                        }
                        Err(e) => {
                            let _ = webview.evaluate_script(&format!(
                                "window.__ipcResolve && window.__ipcResolve({id}, false, {})",
                                js_string(&e)
                            ));
                        }
                    },
                    "dlgmedia" => {
                        let path = media_dialog(&payload).unwrap_or_default();
                        let _ = webview.evaluate_script(&format!(
                            "window.__ipcResolve && window.__ipcResolve({id}, true, {})",
                            js_string(&path)
                        ));
                    }
                    "winhidetray" => {
                        window.set_visible(false);
                    }
                    "clipboardfileset" => {
                        let paths: Vec<String> = payload
                            .lines()
                            .filter(|s| !s.is_empty())
                            .map(|s| s.to_string())
                            .collect();
                        let ok = clipboard_set_files(&paths);
                        let _ = webview.evaluate_script(&format!(
                            "window.__ipcResolve && window.__ipcResolve({id}, true, {})",
                            if ok { "'true'" } else { "'false'" }
                        ));
                    }
                    "clipboardread" => {
                        let text = clipboard_text();
                        let files = clipboard_files();
                        let list: Vec<String> = files.iter().map(|p| js_string(p)).collect();
                        let json = format!("{{\"text\":{},\"files\":[{}]}}", js_string(&text), list.join(","));
                        let _ = webview.evaluate_script(&format!(
                            "window.__ipcResolve && window.__ipcResolve({id}, true, {})",
                            js_string(&json)
                        ));
                    }
                    "reveal" => {
                        // 资源路径里存的是正斜杠，explorer 只认反斜杠；用 raw_arg 传原始命令行，
                        // 避免命令行被再包一层引号导致 /select 解析失败、打开成默认文件夹
                        use std::os::windows::process::CommandExt;
                        let native = payload.replace('/', "\\");
                        let p = Path::new(&native);
                        let status = if p.is_file() {
                            let _ = std::process::Command::new("explorer")
                                .raw_arg(format!("/select,\"{}\"", native))
                                .spawn();
                            "ok"
                        } else if let Some(parent) = p.parent() {
                            if parent.is_dir() {
                                // 文件确实不在了：打开它应该所在的文件夹，而不是跳去别处
                                let _ = std::process::Command::new("explorer")
                                    .raw_arg(format!("\"{}\"", parent.to_string_lossy()))
                                    .spawn();
                                "missing"
                            } else {
                                "missing"
                            }
                        } else {
                            "missing"
                        };
                        let _ = webview.evaluate_script(&format!(
                            "window.__ipcResolve && window.__ipcResolve({id}, true, {})",
                            js_string(status)
                        ));
                    }
                    "saveasset" => {
                        let mut it = payload.splitn(3, '\n');
                        let dir = it.next().unwrap_or("");
                        let name = it.next().unwrap_or("");
                        let url = it.next().unwrap_or("");
                        match save_asset_from_data_url(dir, name, url) {
                            Ok(p) => {
                                let _ = webview.evaluate_script(&format!(
                                    "window.__ipcResolve && window.__ipcResolve({id}, true, {})",
                                    js_string(&p)
                                ));
                            }
                            Err(e) => {
                                let _ = webview.evaluate_script(&format!(
                                    "window.__ipcResolve && window.__ipcResolve({id}, false, {})",
                                    js_string(&e)
                                ));
                            }
                        }
                    }
                    "importasset" => {
                        let mut it = payload.splitn(2, '\n');
                        let dir = it.next().unwrap_or("");
                        let src = it.next().unwrap_or("");
                        match import_asset_to_folder(dir, src) {
                            Ok(p) => {
                                let _ = webview.evaluate_script(&format!(
                                    "window.__ipcResolve && window.__ipcResolve({id}, true, {})",
                                    js_string(&p)
                                ));
                            }
                            Err(e) => {
                                let _ = webview.evaluate_script(&format!(
                                    "window.__ipcResolve && window.__ipcResolve({id}, false, {})",
                                    js_string(&e)
                                ));
                            }
                        }
                    }
                    "restoreasset" => {
                        let st = restore_asset_file(&payload);
                        let _ = webview.evaluate_script(&format!(
                            "window.__ipcResolve && window.__ipcResolve({id}, true, {})",
                            js_string(st)
                        ));
                    }
                    "deleteasset" => {
                        // 只允许删除 KerNote.File 目录内的文件
                        let p = Path::new(&payload);
                        let inside = p
                            .components()
                            .any(|c| c.as_os_str().to_string_lossy().eq_ignore_ascii_case("KerNote.File"));
                        if inside {
                            let _ = fs::remove_file(p);
                        }
                        let _ = webview.evaluate_script(&format!(
                            "window.__ipcResolve && window.__ipcResolve({id}, true, '')"
                        ));
                    }
                    "setautostart" => {
                        let res = set_autostart(payload.trim() == "1");
                        match res {
                            Ok(_) => {
                                let _ = webview.evaluate_script(&format!(
                                    "window.__ipcResolve && window.__ipcResolve({id}, true, '')"
                                ));
                            }
                            Err(e) => {
                                let _ = webview.evaluate_script(&format!(
                                    "window.__ipcResolve && window.__ipcResolve({id}, false, {})",
                                    js_string(&e)
                                ));
                            }
                        }
                    }
                    "dlgsaveas" => {
                        let path = save_as_dialog(&payload).unwrap_or_default();
                        let _ = webview.evaluate_script(&format!(
                            "window.__ipcResolve && window.__ipcResolve({id}, true, {})",
                            js_string(&path)
                        ));
                    }
                    "clipboardseq" => {
                        #[link(name = "user32")]
                        unsafe extern "system" {
                            fn GetClipboardSequenceNumber() -> u32;
                        }
                        let seq = unsafe { GetClipboardSequenceNumber() };
                        let _ = webview.evaluate_script(&format!(
                            "window.__ipcResolve && window.__ipcResolve({id}, true, {})",
                            js_string(&seq.to_string())
                        ));
                    }
                    "clipboardfiles" => {
                        let files = clipboard_files();
                        let list: Vec<String> = files.iter().map(|p| js_string(p)).collect();
                        let json = format!("[{}]", list.join(","));
                        let _ = webview.evaluate_script(&format!(
                            "window.__ipcResolve && window.__ipcResolve({id}, true, {})",
                            js_string(&json)
                        ));
                    }
                    "dlgsave" => {
                        let path = knf_dialog(true, &payload).unwrap_or_default();
                        let _ = webview.evaluate_script(&format!(
                            "window.__ipcResolve && window.__ipcResolve({id}, true, {})",
                            js_string(&path)
                        ));
                    }
                    "dlgopen" => {
                        let path = knf_dialog(false, "").unwrap_or_default();
                        let _ = webview.evaluate_script(&format!(
                            "window.__ipcResolve && window.__ipcResolve({id}, true, {})",
                            js_string(&path)
                        ));
                    }
                    "writeknf" => {
                        let res = match payload.split_once('\n') {
                            Some((path, content)) => fs::write(path, content).map_err(|e| format!("写入失败: {e}")),
                            None => Err("参数错误".to_string()),
                        };
                        match res {
                            Ok(_) => {
                                let _ = webview.evaluate_script(&format!(
                                    "window.__ipcResolve && window.__ipcResolve({id}, true, '')"
                                ));
                            }
                            Err(e) => {
                                let _ = webview.evaluate_script(&format!(
                                    "window.__ipcResolve && window.__ipcResolve({id}, false, {})",
                                    js_string(&e)
                                ));
                            }
                        }
                    }
                    "loadautosave" => {
                        let text = fs::read_to_string(autosave_path()).unwrap_or_default();
                        let _ = webview.evaluate_script(&format!(
                            "window.__ipcResolve && window.__ipcResolve({id}, true, {})",
                            js_string(&text)
                        ));
                    }
                    "readknf" => match fs::read_to_string(&payload) {
                        Ok(text) => {
                            let _ = webview.evaluate_script(&format!(
                                "window.__ipcResolve && window.__ipcResolve({id}, true, {})",
                                js_string(&text)
                            ));
                        }
                        Err(e) => {
                            let _ = webview.evaluate_script(&format!(
                                "window.__ipcResolve && window.__ipcResolve({id}, false, {})",
                                js_string(&format!("读取失败: {e}"))
                            ));
                        }
                    },
                    "winmovegrab" => {
                        // 开始拖动：记录光标相对窗口左上角的偏移（物理像素）
                        *GRAB.lock().unwrap() = None;
                        if let Some((cx, cy)) = cursor_pos() {
                            if window.is_maximized() {
                                // 从最大化拖出：先还原尺寸，再按原比例把窗口摆到光标下并继续拖动
                                let _ = window.set_maximized(false);
                                let outer = window.outer_size();
                                let mut new_x = cx - (outer.width as i32) / 2;
                                if let Some((wl, _wt, wr, _wb)) = monitor_work_area(cx, cy) {
                                    let ratio = ((cx - wl) as f32 / (wr - wl).max(1) as f32)
                                        .clamp(0.05, 0.95);
                                    new_x = cx - (outer.width as f32 * ratio) as i32;
                                }
                                let new_y = cy - 16;
                                window.set_outer_position(tao::dpi::PhysicalPosition::new(
                                    new_x, new_y,
                                ));
                                *GRAB.lock().unwrap() = Some((cx - new_x, cy - new_y));
                            } else {
                                let pos = window
                                    .outer_position()
                                    .unwrap_or(tao::dpi::PhysicalPosition::new(0, 0));
                                *GRAB.lock().unwrap() = Some((cx - pos.x, cy - pos.y));
                            }
                        }
                    }
                    "winmovehover" => {
                        // 拖动中：窗口左上角 = 真实光标位置 - 抓取偏移
                        let off = *GRAB.lock().unwrap();
                        if let Some((ox, oy)) = off {
                            if let Some((cx, cy)) = cursor_pos() {
                                window.set_outer_position(tao::dpi::PhysicalPosition::new(
                                    cx - ox,
                                    cy - oy,
                                ));
                            }
                        }
                    }
                    "winmoveend" => {
                        *GRAB.lock().unwrap() = None;
                        // 松开时按光标位置判断贴边吸附：顶部最大化、左右半屏、上角四分之一
                        if let Some((cx, cy)) = cursor_pos() {
                            if let Some((wl, wt, wr, wb)) = monitor_work_area(cx, cy) {
                                let t = 6;
                                let at_left = cx <= wl + t;
                                let at_right = cx >= wr - 1 - t;
                                let at_top = cy <= wt + t;
                                let ww = wr - wl;
                                let wh = wb - wt;
                                if at_top && at_left {
                                    window_apply_rect(&window, wl, wt, ww / 2, wh / 2);
                                } else if at_top && at_right {
                                    window_apply_rect(&window, wl + ww / 2, wt, ww / 2, wh / 2);
                                } else if at_top {
                                    let _ = window.set_maximized(true);
                                } else if at_left {
                                    window_apply_rect(&window, wl, wt, ww / 2, wh);
                                } else if at_right {
                                    window_apply_rect(&window, wl + ww / 2, wt, ww / 2, wh);
                                }
                            }
                        }
                    }
                    "windrag" => {
                        let _ = window.drag_window();
                        let _ = webview.evaluate_script(&format!(
                            "window.__ipcResolve && window.__ipcResolve({id}, true, '')"
                        ));
                    }
                    "winmin" => {
                        window.set_minimized(true);
                    }
                    "winmax" => {
                        window.set_maximized(!window.is_maximized());
                        let _ = webview.evaluate_script(&format!(
                            "window.__ipcResolve && window.__ipcResolve({id}, true, '')"
                        ));
                    }
                    "winclose" => {
                        tray_remove();
                        *control_flow = ControlFlow::Exit;
                    }
                    "winresize" => {
                        let d = match payload.as_str() {
                            "n" => Some(ResizeDirection::North),
                            "s" => Some(ResizeDirection::South),
                            "e" => Some(ResizeDirection::East),
                            "w" => Some(ResizeDirection::West),
                            "ne" => Some(ResizeDirection::NorthEast),
                            "nw" => Some(ResizeDirection::NorthWest),
                            "se" => Some(ResizeDirection::SouthEast),
                            "sw" => Some(ResizeDirection::SouthWest),
                            _ => None,
                        };
                        if let Some(dir) = d {
                            let _ = window.drag_resize_window(dir);
                        }
                        let _ = webview.evaluate_script(&format!(
                            "window.__ipcResolve && window.__ipcResolve({id}, true, '')"
                        ));
                    }
                    _ => {
                        let _ = webview.evaluate_script(&format!(
                            "window.__ipcResolve && window.__ipcResolve({id}, false, {})",
                            js_string("未知操作")
                        ));
                    }
                }
            }
            Event::UserEvent(UserEvent::Dropped { paths, x, y }) => {
                let mut items = Vec::new();
                for p in &paths {
                    let kind = file_kind(p);
                    let name = file_name_of(p);
                    let path_str = p.to_string_lossy().into_owned();
                    match kind {
                        "image" | "video" => items.push(format!(
                            "{{\"name\":{},\"path\":{},\"kind\":{}}}",
                            js_string(&name),
                            js_string(&path_str),
                            js_string(kind)
                        )),
                        "markdown" | "text" => match read_text_capped(p) {
                            Ok(text) => items.push(format!(
                                "{{\"name\":{},\"path\":{},\"kind\":{},\"text\":{}}}",
                                js_string(&name),
                                js_string(&path_str),
                                js_string(kind),
                                js_string(&text)
                            )),
                            Err(e) => {
                                items.push(format!(
                                    "{{\"name\":{},\"path\":{},\"kind\":\"error\",\"error\":{}}}",
                                    js_string(&name),
                                    js_string(&path_str),
                                    js_string(&e)
                                ));
                            }
                        },
                        _ => items.push(format!(
                            "{{\"name\":{},\"path\":{},\"kind\":\"other\"}}",
                            js_string(&name),
                            js_string(&path_str)
                        )),
                    }
                }
                let payload = format!("[{}]", items.join(","));
                let _ = webview.evaluate_script(&format!(
                    "window.__onFilesDropped && window.__onFilesDropped({payload}, {x}, {y})"
                ));
            }
            _ => {}
        }
    });
}
