// AuraView 桌面端入口（Tauri v2）
//
// 设计约束（CLAUDE.md 铁律 2）：
// - 全部 #[tauri::command] 返回 Result<T, String>，错误信息为中文，前端直接展示。
// - 严禁 unwrap() / expect()，任何失败都通过 ? 或 map_err 向上传递，防止闪退。
// - 大文件读写在命令内同步完成；前端通过异步 invoke 调用，不阻塞 UI 线程。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use base64::Engine;
use std::cmp::Ordering;
use std::io::Cursor;
use std::iter::Peekable;
use std::path::{Path, PathBuf};
use tauri::{Emitter, Manager};

mod native_ai;
mod cloud_ai;

/// 支持双击打开与翻页的图片扩展名（与 tauri.conf.json 的文件关联保持一致）
const IMAGE_EXTENSIONS: &[&str] = &[
    "png", "jpg", "jpeg", "webp", "bmp", "gif", "ico", "avif", "tif", "tiff", "svg",
];

/// 单张图片读取上限，防止超大文件撑爆内存
const MAX_IMAGE_BYTES: u64 = 512 * 1024 * 1024;

fn is_image_path(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| IMAGE_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
}

fn path_to_string(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

fn file_name_of(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// 自然排序比较：让 img2 排在 img10 之前，与 Windows 资源管理器一致
fn natural_cmp(a: &str, b: &str) -> Ordering {
    let mut ai = a.chars().peekable();
    let mut bi = b.chars().peekable();
    loop {
        match (ai.peek().copied(), bi.peek().copied()) {
            (None, None) => return Ordering::Equal,
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(x), Some(y)) if x.is_ascii_digit() && y.is_ascii_digit() => {
                let na = take_digits(&mut ai);
                let nb = take_digits(&mut bi);
                let ta = na.trim_start_matches('0');
                let tb = nb.trim_start_matches('0');
                let ord = ta.len().cmp(&tb.len()).then_with(|| ta.cmp(tb));
                if ord != Ordering::Equal {
                    return ord;
                }
            }
            (Some(x), Some(y)) => {
                let ord = x.to_ascii_lowercase().cmp(&y.to_ascii_lowercase());
                if ord != Ordering::Equal {
                    return ord;
                }
                ai.next();
                bi.next();
            }
        }
    }
}

fn take_digits<I: Iterator<Item = char>>(it: &mut Peekable<I>) -> String {
    let mut out = String::new();
    while let Some(c) = it.peek().copied() {
        if !c.is_ascii_digit() {
            break;
        }
        out.push(c);
        it.next();
    }
    out
}

/// 从命令行参数中筛出存在的图片路径（跳过第 0 项：可执行文件自身）
fn collect_image_args(args: impl Iterator<Item = String>, base_dir: Option<&Path>) -> Vec<String> {
    args.filter_map(|arg| {
        let raw = PathBuf::from(&arg);
        let full = match base_dir {
            Some(dir) if raw.is_relative() => dir.join(raw),
            _ => raw,
        };
        (full.is_file() && is_image_path(&full)).then(|| path_to_string(&full))
    })
    .collect()
}

/// 启动时双击关联文件传入的图片路径
#[tauri::command]
fn startup_paths() -> Vec<String> {
    collect_image_args(std::env::args().skip(1), None)
}

/// 读取一张图片的原始字节，直接以二进制返回给前端。
/// async 命令在后台线程执行，不阻塞界面；二进制返回避免了 base64 与 JSON 编码开销。
#[tauri::command]
async fn read_image_file(path: String) -> Result<tauri::ipc::Response, String> {
    let file_path = PathBuf::from(&path);
    if !is_image_path(&file_path) {
        return Err("不支持的图片格式".to_string());
    }
    let meta = std::fs::metadata(&file_path).map_err(|e| format!("无法读取文件信息：{e}"))?;
    if !meta.is_file() {
        return Err("路径不是有效的图片文件".to_string());
    }
    if meta.len() > MAX_IMAGE_BYTES {
        return Err("图片体积超过 512MB 上限，请先压缩后再打开".to_string());
    }
    let bytes = std::fs::read(&file_path).map_err(|e| format!("读取图片失败：{e}"))?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// 生成缩略图（PNG 字节），用于胶片条预览。在后台线程解码与缩放，不加载全图到界面。
#[tauri::command]
async fn image_thumbnail(path: String, size: u32) -> Result<tauri::ipc::Response, String> {
    let file_path = PathBuf::from(&path);
    if !is_image_path(&file_path) {
        return Err("不支持的图片格式".to_string());
    }
    let reader = image::ImageReader::open(&file_path)
        .map_err(|e| format!("无法打开图片：{e}"))?
        .with_guessed_format()
        .map_err(|e| format!("无法识别图片格式：{e}"))?;
    let img = reader.decode().map_err(|e| format!("解码失败：{e}"))?;
    let edge = size.clamp(16, 512);
    let thumb = img.thumbnail(edge, edge);
    let mut buf: Vec<u8> = Vec::new();
    thumb
        .write_to(&mut Cursor::new(&mut buf), image::ImageFormat::Png)
        .map_err(|e| format!("生成缩略图失败：{e}"))?;
    Ok(tauri::ipc::Response::new(buf))
}

/// 列出与指定图片同目录的全部图片路径（自然排序），用于胶片条翻页
#[tauri::command]
async fn list_sibling_images(path: String) -> Result<Vec<String>, String> {
    let file_path = PathBuf::from(&path);
    let dir = file_path
        .parent()
        .ok_or_else(|| "无法定位图片所在目录".to_string())?;
    let entries = std::fs::read_dir(dir).map_err(|e| format!("无法读取所在目录：{e}"))?;

    let mut files: Vec<PathBuf> = entries
        .filter_map(|entry| entry.ok())
        .map(|entry| entry.path())
        .filter(|p| p.is_file() && is_image_path(p))
        .collect();
    files.sort_by(|a, b| natural_cmp(&file_name_of(a), &file_name_of(b)));
    Ok(files.iter().map(|p| path_to_string(p)).collect())
}

/// 将前端编码好的二进制结果写入用户选择的路径
#[tauri::command]
async fn write_file_bytes(path: String, content: String) -> Result<(), String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(content.as_bytes())
        .map_err(|e| format!("数据解码失败：{e}"))?;
    std::fs::write(&path, bytes).map_err(|e| format!("保存文件失败：{e}"))
}

/// 打开 Windows“默认应用”设置页，让用户把 AuraView 设为默认看图软件
#[tauri::command]
fn open_default_apps_settings() -> Result<(), String> {
    #[cfg(windows)]
    {
        std::process::Command::new("explorer.exe")
            .arg("ms-settings:defaultapps")
            .spawn()
            .map_err(|e| format!("无法打开 Windows 默认应用设置：{e}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        Err("该功能仅支持 Windows".to_string())
    }
}

fn main() {
    let result = tauri::Builder::default()
        .setup(|_app| {
            native_ai::start_idle_unloader();
            Ok(())
        })
        // 单实例：已运行时，再次双击图片会把路径转发给现有窗口，而不是再开一个进程
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            let base = PathBuf::from(&cwd);
            let paths = collect_image_args(args.into_iter().skip(1), Some(base.as_path()));
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
            if !paths.is_empty() {
                let _ = app.emit("open-paths", paths);
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            startup_paths,
            read_image_file,
            list_sibling_images,
            image_thumbnail,
            write_file_bytes,
            open_default_apps_settings,
            native_ai::model_status,
            native_ai::download_model,
            native_ai::local_cutout,
            native_ai::local_inpaint,
            cloud_ai::cloud_settings_get,
            cloud_ai::cloud_settings_save,
            cloud_ai::cloud_key_status,
            cloud_ai::cloud_key_save,
            cloud_ai::cloud_key_delete,
            cloud_ai::cloud_test,
            cloud_ai::cloud_ai_edit
        ])
        .run(tauri::generate_context!());
    if let Err(err) = result {
        eprintln!("AuraView 启动失败：{err}");
    }
}
