// AuraView 本地 AI 模块（阶段 2）
//
// - 模型按需下载到 %APPDATA%\AuraView\models\，支持多地址（镜像）依次尝试，并做 SHA-256 校验。
// - 推理使用 ONNX Runtime + DirectML（GPU），失败时自动回退 CPU。
// - 推理引擎空闲 60 秒后自动卸载，释放显存与内存。
// - 所有耗时计算都在 spawn_blocking 中执行，不阻塞界面。
// - 严禁 unwrap()/expect()，错误均转换为中文字符串返回前端。

use std::fs;
use std::io::{Cursor, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};

use base64::Engine as _;
use ort::ep::DirectML;
use ort::session::Session;
use ort::value::Tensor;
use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter};

/// 空闲多久后卸载推理引擎（秒）
const IDLE_UNLOAD_SECS: u64 = 60;
/// BiRefNet 固定输入边长
const INPUT_SIZE: u32 = 1024;

/// 一个可下载的本地模型
pub struct ModelSpec {
    pub id: &'static str,
    pub file_name: &'static str,
    pub sha256: &'static str,
    /// 下载地址按顺序尝试：第一个为官方源，后续为镜像
    pub urls: &'static [&'static str],
}

/// BiRefNet-lite 抠图模型（MIT 许可，onnx-community 发布，fp16 权重，约 115 MB）
pub const BIREFNET_LITE: ModelSpec = ModelSpec {
    id: "birefnet-lite",
    file_name: "birefnet_lite_fp16.onnx",
    sha256: "d39b897ceb16ae654c1731f3dba0cf9b368d9cae74b5a57459b455cc8bfec402",
    urls: &[
        "https://huggingface.co/onnx-community/BiRefNet_lite-ONNX/resolve/main/onnx/model_fp16.onnx",
        "https://hf-mirror.com/onnx-community/BiRefNet_lite-ONNX/resolve/main/onnx/model_fp16.onnx",
    ],
};

/// LaMa 去水印模型（Apache-2.0，Carve/LaMa-ONNX，固定 512×512，约 208 MB）
pub const LAMA: ModelSpec = ModelSpec {
    id: "lama",
    file_name: "lama_fp32.onnx",
    sha256: "1faef5301d78db7dda502fe59966957ec4b79dd64e16f03ed96913c7a4eb68d6",
    urls: &[
        "https://huggingface.co/Carve/LaMa-ONNX/resolve/a3ee2fca54baebec351b8fa7786154ffa7555aa6/lama_fp32.onnx",
        "https://hf-mirror.com/Carve/LaMa-ONNX/resolve/a3ee2fca54baebec351b8fa7786154ffa7555aa6/lama_fp32.onnx",
    ],
};

/// BiRefNet-lite fp32 精修模型（MIT，AssetFurnace 发布，原生 DeformConv，约 181 MB）
pub const BIREFNET_FP32: ModelSpec = ModelSpec {
    id: "birefnet-lite-fp32",
    file_name: "birefnet_lite_fp32.onnx",
    sha256: "a97176abb6fe55525b11113bf5bead5a9b5866b2c0d4ac058186cabb86cadfff",
    urls: &[
        "https://huggingface.co/AssetFurnace/birefnet-lite-onnx/resolve/7d8f1d2b2bb8ece3c6feeefc1a10682fd5de53b0/birefnet-lite-1024.onnx",
        "https://hf-mirror.com/AssetFurnace/birefnet-lite-onnx/resolve/7d8f1d2b2bb8ece3c6feeefc1a10682fd5de53b0/birefnet-lite-1024.onnx",
    ],
};

fn spec_by_id(id: &str) -> Result<&'static ModelSpec, String> {
    match id {
        "birefnet-lite" => Ok(&BIREFNET_LITE),
        "birefnet-lite-fp32" => Ok(&BIREFNET_FP32),
        "lama" => Ok(&LAMA),
        _ => Err(format!("未知的模型：{id}")),
    }
}

fn models_dir() -> Result<PathBuf, String> {
    let appdata = std::env::var("APPDATA").map_err(|_| "无法读取 APPDATA 环境变量".to_string())?;
    Ok(PathBuf::from(appdata).join("AuraView").join("models"))
}

fn model_path(spec: &ModelSpec) -> Result<PathBuf, String> {
    Ok(models_dir()?.join(spec.file_name))
}

#[derive(Serialize)]
pub struct ModelStatus {
    id: String,
    installed: bool,
    size_bytes: u64,
    path: String,
}

#[derive(Serialize, Clone)]
struct DownloadProgress {
    id: String,
    downloaded: u64,
    total: u64,
}

/// 计算文件 SHA-256（流式读取，返回小写十六进制）
fn sha256_hex(path: &Path) -> Result<String, String> {
    let mut file = fs::File::open(path).map_err(|e| format!("无法打开模型文件：{e}"))?;
    let mut hasher = Sha256::new();
    std::io::copy(&mut file, &mut hasher).map_err(|e| format!("校验时读取失败：{e}"))?;
    Ok(format!("{:x}", hasher.finalize()))
}

fn verify_sha256(path: &Path, expected: &str) -> Result<bool, String> {
    Ok(sha256_hex(path)?.eq_ignore_ascii_case(expected))
}

async fn try_download(
    app: &AppHandle,
    client: &reqwest::Client,
    id: &str,
    url: &str,
    tmp: &Path,
) -> Result<(), String> {
    let mut resp = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("网络请求失败：{e}"))?;
    if !resp.status().is_success() {
        return Err(format!("服务器返回状态 {}", resp.status()));
    }
    let total = resp.content_length().unwrap_or(0);
    let mut file = fs::File::create(tmp).map_err(|e| format!("无法创建临时文件：{e}"))?;
    let mut downloaded: u64 = 0;
    let mut last_emit = Instant::now();
    while let Some(chunk) = resp.chunk().await.map_err(|e| format!("下载中断：{e}"))? {
        file.write_all(&chunk)
            .map_err(|e| format!("写入模型文件失败：{e}"))?;
        downloaded += chunk.len() as u64;
        if last_emit.elapsed() >= Duration::from_millis(200) {
            let _ = app.emit(
                "model-progress",
                DownloadProgress {
                    id: id.to_string(),
                    downloaded,
                    total,
                },
            );
            last_emit = Instant::now();
        }
    }
    file.flush().map_err(|e| format!("写入模型文件失败：{e}"))?;
    let _ = app.emit(
        "model-progress",
        DownloadProgress {
            id: id.to_string(),
            downloaded,
            total: downloaded.max(total),
        },
    );
    Ok(())
}

/// 下载模型：依次尝试各地址，校验通过后替换到正式路径。
/// 校验不通过时保留文件为 *.unverified（不删除），并报告实际哈希，避免每次点击都重新下载。
async fn download(app: &AppHandle, spec: &'static ModelSpec) -> Result<(), String> {
    let dir = models_dir()?;
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建模型目录：{e}"))?;
    let final_path = dir.join(spec.file_name);
    let unverified = dir.join(format!("{}.unverified", spec.file_name));

    if final_path.is_file() && verify_sha256(&final_path, spec.sha256)? {
        return Ok(());
    }
    if unverified.is_file() && !final_path.is_file() {
        let actual = sha256_hex(&unverified)?;
        let size = fs::metadata(&unverified).map(|m| m.len()).unwrap_or(0);
        return Err(format!(
            "模型校验不一致：实际 SHA-256 为 {actual}，大小 {size} 字节。文件已保存在 {}，不会重复下载。",
            unverified.to_string_lossy()
        ));
    }

    let tmp = dir.join(format!("{}.part", spec.file_name));
    let client = reqwest::Client::builder()
        .user_agent("AuraView/1.0")
        .build()
        .map_err(|e| format!("无法初始化网络客户端：{e}"))?;

    let mut last_err = String::from("没有可用的下载地址");
    for &url in spec.urls {
        match try_download(app, &client, spec.id, url, &tmp).await {
            Ok(()) => {
                let actual = sha256_hex(&tmp)?;
                let size = fs::metadata(&tmp).map(|m| m.len()).unwrap_or(0);
                if actual.eq_ignore_ascii_case(spec.sha256) {
                    fs::rename(&tmp, &final_path).map_err(|e| format!("无法保存模型文件：{e}"))?;
                    log_ai(&format!("{}: 下载并校验通过", spec.file_name));
                    return Ok(());
                }
                let _ = fs::remove_file(&unverified);
                fs::rename(&tmp, &unverified).map_err(|e| format!("无法保存模型文件：{e}"))?;
                log_ai(&format!(
                    "{}: SHA-256 不匹配。实际 {} 期望 {} 大小 {}",
                    spec.file_name, actual, spec.sha256, size
                ));
                return Err(format!(
                    "模型校验不一致：实际 SHA-256 为 {actual}，大小 {size} 字节。文件已保存为 {}，不会重复下载。",
                    unverified.to_string_lossy()
                ));
            }
            Err(e) => {
                let _ = fs::remove_file(&tmp);
                last_err = e;
            }
        }
    }
    Err(format!("模型下载失败：{last_err}"))
}

/// 查询模型是否已安装
#[tauri::command]
pub fn model_status(id: String) -> Result<ModelStatus, String> {
    let spec = spec_by_id(&id)?;
    let path = model_path(spec)?;
    let (installed, size_bytes) = match fs::metadata(&path) {
        Ok(meta) if meta.is_file() => (true, meta.len()),
        _ => (false, 0),
    };
    Ok(ModelStatus {
        id,
        installed,
        size_bytes,
        path: path.to_string_lossy().into_owned(),
    })
}

/// 按需下载模型（进度通过 model-progress 事件推送）
#[tauri::command]
pub async fn download_model(app: AppHandle, id: String) -> Result<(), String> {
    let spec = spec_by_id(&id)?;
    download(&app, spec).await
}

// ---------------- 推理引擎 ----------------

/// 两个独立的推理槽位：抠图与去水印互不影响，各自按空闲时间卸载
#[derive(Clone, Copy)]
enum Slot {
    Birefnet,
    BirefnetFp32,
    Lama,
}

struct Loaded {
    session: Session,
    input_name: String,
    mask_name: String,
}

struct Engine {
    loaded: Option<Loaded>,
    last_used: Instant,
}

static BIREFNET_ENGINE: OnceLock<Mutex<Engine>> = OnceLock::new();
static LAMA_ENGINE: OnceLock<Mutex<Engine>> = OnceLock::new();
static BIREFNET_FP32_ENGINE: OnceLock<Mutex<Engine>> = OnceLock::new();

fn new_engine() -> Mutex<Engine> {
    Mutex::new(Engine {
        loaded: None,
        last_used: Instant::now(),
    })
}

fn slot_mutex(slot: Slot) -> &'static Mutex<Engine> {
    match slot {
        Slot::Birefnet => BIREFNET_ENGINE.get_or_init(new_engine),
        Slot::BirefnetFp32 => BIREFNET_FP32_ENGINE.get_or_init(new_engine),
        Slot::Lama => LAMA_ENGINE.get_or_init(new_engine),
    }
}

fn lock_slot(slot: Slot) -> MutexGuard<'static, Engine> {
    slot_mutex(slot)
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// 启动后台线程：任一槽位空闲超过 60 秒即卸载推理会话
pub fn start_idle_unloader() {
    let _ = std::thread::Builder::new()
        .name("model-idle-unloader".to_string())
        .spawn(|| loop {
            std::thread::sleep(Duration::from_secs(5));
            for slot in [Slot::Birefnet, Slot::BirefnetFp32, Slot::Lama] {
                let mut eng = lock_slot(slot);
                if eng.loaded.is_some()
                    && eng.last_used.elapsed() >= Duration::from_secs(IDLE_UNLOAD_SECS)
                {
                    eng.loaded = None;
                }
            }
        });
}

/// 推理期间降低进程优先级，让系统桌面与其他程序优先获得 CPU，避免整机卡死。
#[cfg(windows)]
mod priority {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetCurrentProcess() -> isize;
        fn GetPriorityClass(process: isize) -> u32;
        fn SetPriorityClass(process: isize, class: u32) -> i32;
    }
    const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x0000_4000;
    const NORMAL_PRIORITY_CLASS: u32 = 0x0000_0020;

    pub fn lower() -> u32 {
        // SAFETY: 调用的是 Win32 进程优先级 API，参数为当前进程句柄与合法的优先级常量。
        unsafe {
            let process = GetCurrentProcess();
            let previous = GetPriorityClass(process);
            let _ = SetPriorityClass(process, BELOW_NORMAL_PRIORITY_CLASS);
            if previous == 0 { NORMAL_PRIORITY_CLASS } else { previous }
        }
    }

    pub fn restore(previous: u32) {
        // SAFETY: 同上，恢复为进入推理前记录的优先级。
        unsafe {
            let _ = SetPriorityClass(GetCurrentProcess(), previous);
        }
    }
}

#[cfg(not(windows))]
mod priority {
    pub fn lower() -> u32 {
        0
    }
    pub fn restore(_previous: u32) {}
}

/// 在降低优先级的状态下执行推理，结束后恢复
fn with_low_priority<T>(task: impl FnOnce() -> T) -> T {
    let previous = priority::lower();
    let out = task();
    priority::restore(previous);
    out
}

/// 追加一行日志到 %APPDATA%\AuraView\ai.log，用于确认实际使用的推理设备
fn log_ai(msg: &str) {
    let Ok(appdata) = std::env::var("APPDATA") else {
        return;
    };
    let dir = PathBuf::from(appdata).join("AuraView");
    let _ = fs::create_dir_all(&dir);
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    if let Ok(mut file) = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("ai.log"))
    {
        let _ = writeln!(file, "[{secs}] {msg}");
    }
}

fn commit_session(path: &Path, use_directml: bool) -> Result<Session, String> {
    let mut builder = Session::builder().map_err(|e| format!("创建推理会话失败：{e}"))?;
    // 关闭线程忙等：空闲的推理线程会休眠，而不是持续占用 CPU
    builder = builder
        .with_config_entry("session.intra_op.allow_spinning", "0")
        .map_err(|e| format!("设置推理线程策略失败：{e}"))?;
    if use_directml {
        builder = builder
            .with_execution_providers([DirectML::default().build().error_on_failure()])
            .map_err(|e| format!("无法启用 DirectML：{e}"))?;
    }
    builder
        .commit_from_file(path)
        .map_err(|e| format!("加载模型失败：{e}"))
}

/// 优先 DirectML（GPU），失败回退 CPU
fn load_session(path: &Path) -> Result<Session, String> {
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    if std::env::var("AURAVIEW_FORCE_CPU").as_deref() == Ok("1") {
        let session = commit_session(path, false)?;
        log_ai(&format!("{name}: 已通过 AURAVIEW_FORCE_CPU=1 强制使用 CPU"));
        return Ok(session);
    }
    match commit_session(path, true) {
        Ok(session) => {
            log_ai(&format!("{name}: 使用 DirectML（GPU）推理"));
            Ok(session)
        }
        Err(e) => {
            log_ai(&format!("{name}: DirectML 不可用，已回退 CPU。原因：{e}"));
            let session = commit_session(path, false)?;
            log_ai(&format!("{name}: CPU 推理会话已创建"));
            Ok(session)
        }
    }
}

fn infer_f32(session: &mut Session, input_name: &str, pixels: &[f32]) -> Result<Vec<f32>, String> {
    let size = INPUT_SIZE as i64;
    let tensor = Tensor::from_array((vec![1i64, 3, size, size], pixels.to_vec()))
        .map_err(|e| format!("输入张量创建失败：{e}"))?;
    let outputs = session
        .run(ort::inputs![input_name => tensor])
        .map_err(|e| format!("推理失败：{e}"))?;
    let (_, data) = outputs[0]
        .try_extract_tensor::<f32>()
        .map_err(|e| format!("读取输出失败：{e}"))?;
    Ok(data.to_vec())
}

fn infer_f16(session: &mut Session, input_name: &str, pixels: &[f32]) -> Result<Vec<f32>, String> {
    let size = INPUT_SIZE as i64;
    let half_pixels: Vec<half::f16> = pixels.iter().map(|v| half::f16::from_f32(*v)).collect();
    let tensor = Tensor::from_array((vec![1i64, 3, size, size], half_pixels))
        .map_err(|e| format!("输入张量创建失败：{e}"))?;
    let outputs = session
        .run(ort::inputs![input_name => tensor])
        .map_err(|e| format!("推理失败：{e}"))?;
    let (_, data) = outputs[0]
        .try_extract_tensor::<half::f16>()
        .map_err(|e| format!("读取输出失败：{e}"))?;
    Ok(data.iter().map(|v| v.to_f32()).collect())
}

/// fp32 输入失败时自动改用 fp16（兼容不同导出方式）
fn infer(session: &mut Session, input_name: &str, pixels: &[f32]) -> Result<Vec<f32>, String> {
    match infer_f32(session, input_name, pixels) {
        Ok(v) => Ok(v),
        Err(_) => infer_f16(session, input_name, pixels),
    }
}

/// 图像预处理：缩放到 1024×1024，按 ImageNet 均值/方差归一化，输出 NCHW
fn preprocess(img: &image::DynamicImage) -> Vec<f32> {
    let rgb = img
        .resize_exact(INPUT_SIZE, INPUT_SIZE, image::imageops::FilterType::Triangle)
        .to_rgb8();
    let mean = [0.485f32, 0.456, 0.406];
    let std = [0.229f32, 0.224, 0.225];
    let n = (INPUT_SIZE * INPUT_SIZE) as usize;
    let mut out = vec![0f32; 3 * n];
    for (i, px) in rgb.pixels().enumerate() {
        for c in 0..3 {
            out[c * n + i] = (px[c] as f32 / 255.0 - mean[c]) / std[c];
        }
    }
    out
}

/// 将网络输出转换为 0–255 的 alpha 通道。
/// BiRefNet（fp16 与 fp32 两个版本）输出的都是 logits，统一做 sigmoid，不再靠数值范围猜测。
fn to_alpha(raw: &[f32]) -> Result<Vec<u8>, String> {
    let n = (INPUT_SIZE * INPUT_SIZE) as usize;
    if raw.len() < n {
        return Err(format!("模型输出尺寸异常：{} 个值", raw.len()));
    }
    Ok(raw[..n]
        .iter()
        .map(|v| {
            let p = 1.0 / (1.0 + (-*v).exp());
            (p.clamp(0.0, 1.0) * 255.0).round() as u8
        })
        .collect())
}

/// 在后台线程完成：解码 → 推理 → 合成透明 PNG
fn run_cutout(bytes: Vec<u8>, model: PathBuf, slot: Slot) -> Result<Vec<u8>, String> {
    let img = image::load_from_memory(&bytes).map_err(|e| format!("无法解析图片：{e}"))?;
    let pixels = preprocess(&img);

    let infer_start = Instant::now();
    let raw = {
        let mut guard = lock_slot(slot);
        if guard.loaded.is_none() {
            let session = load_session(&model)?;
            let input_name = session
                .inputs()
                .first()
                .map(|input| input.name().to_string())
                .ok_or_else(|| "模型没有输入节点".to_string())?;
            guard.loaded = Some(Loaded {
                session,
                input_name,
                mask_name: String::new(),
            });
        }
        guard.last_used = Instant::now();
        let loaded = guard
            .loaded
            .as_mut()
            .ok_or_else(|| "推理引擎未就绪".to_string())?;
        infer(&mut loaded.session, &loaded.input_name, &pixels)?
    };
    lock_slot(slot).last_used = Instant::now();
    log_ai(&format!("抠图推理耗时 {} ms", infer_start.elapsed().as_millis()));

    let alpha = to_alpha(&raw)?;
    let mask = image::GrayImage::from_raw(INPUT_SIZE, INPUT_SIZE, alpha)
        .ok_or_else(|| "无法构建遮罩图像".to_string())?;
    let mut rgba = img.to_rgba8();
    let (w, h) = rgba.dimensions();
    let mask_full = image::imageops::resize(&mask, w, h, image::imageops::FilterType::Triangle);
    for (px, m) in rgba.pixels_mut().zip(mask_full.pixels()) {
        px[3] = m[0];
    }

    let mut out: Vec<u8> = Vec::new();
    image::DynamicImage::ImageRgba8(rgba)
        .write_to(&mut Cursor::new(&mut out), image::ImageFormat::Png)
        .map_err(|e| format!("输出编码失败：{e}"))?;
    Ok(out)
}

/// 本地智能抠图（GPU 优先）。quality: "light" = fp16 轻量；"refine" = fp32 精修
#[tauri::command]
pub async fn local_cutout(
    image_base64: String,
    quality: String,
) -> Result<tauri::ipc::Response, String> {
    let bytes = decode_base64_payload(&image_base64)?;
    let (spec, slot) = if quality == "refine" {
        (&BIREFNET_FP32, Slot::BirefnetFp32)
    } else {
        (&BIREFNET_LITE, Slot::Birefnet)
    };
    let model = model_path(spec)?;
    if !model.is_file() {
        return Err(format!("{}模型尚未下载，请先下载", if quality == "refine" { "精修" } else { "轻量" }));
    }
    let png = tauri::async_runtime::spawn_blocking(move || with_low_priority(|| run_cutout(bytes, model, slot)))
        .await
        .map_err(|e| format!("后台任务异常：{e}"))??;
    Ok(tauri::ipc::Response::new(png))
}

// ---------------- 去水印（LaMa） ----------------

/// LaMa 固定输入边长
const LAMA_SIZE: u32 = 512;
/// 遮罩 alpha 阈值：与前端涂抹判定保持一致
const MASK_THRESHOLD: u8 = 20;
/// 涂抹区域向外膨胀像素数，覆盖抗锯齿边缘
const DILATE_RADIUS: usize = 3;

fn decode_base64_payload(data: &str) -> Result<Vec<u8>, String> {
    let payload = data.split_once(',').map(|(_, b)| b).unwrap_or(data);
    base64::engine::general_purpose::STANDARD
        .decode(payload.as_bytes())
        .map_err(|e| format!("图片数据解码失败：{e}"))
}

/// 布尔遮罩的可分离膨胀（先水平后垂直）
fn dilate(mask: &[bool], w: usize, h: usize, r: usize) -> Vec<bool> {
    if w == 0 || h == 0 {
        return Vec::new();
    }
    let mut horiz = vec![false; w * h];
    for y in 0..h {
        for x in 0..w {
            let x0 = x.saturating_sub(r);
            let x1 = (x + r).min(w - 1);
            horiz[y * w + x] = (x0..=x1).any(|xx| mask[y * w + xx]);
        }
    }
    let mut out = vec![false; w * h];
    for y in 0..h {
        let y0 = y.saturating_sub(r);
        let y1 = (y + r).min(h - 1);
        for x in 0..w {
            out[y * w + x] = (y0..=y1).any(|yy| horiz[yy * w + x]);
        }
    }
    out
}

/// 由已创建的会话构造 LaMa 槽位（读取输入节点名称）
fn lama_loaded_from(session: Session) -> Result<Loaded, String> {
    let names: Vec<String> = session
        .inputs()
        .iter()
        .map(|input| input.name().to_string())
        .collect();
    let input_name = names
        .iter()
        .find(|n| n.contains("image"))
        .cloned()
        .or_else(|| names.first().cloned())
        .ok_or_else(|| "模型没有输入节点".to_string())?;
    let mask_name = names
        .iter()
        .find(|n| n.contains("mask"))
        .cloned()
        .or_else(|| names.get(1).cloned())
        .ok_or_else(|| "模型缺少 mask 输入".to_string())?;
    Ok(Loaded {
        session,
        input_name,
        mask_name,
    })
}

/// 在已加载的 LaMa 会话上执行一次推理。image: [1,3,512,512] 0–1；mask: [1,1,512,512] 1=擦除
fn run_lama_once(eng: &mut Engine, image: &[f32], mask: &[f32]) -> Result<Vec<f32>, String> {
    let loaded = eng
        .loaded
        .as_mut()
        .ok_or_else(|| "推理引擎未就绪".to_string())?;
    let size = LAMA_SIZE as i64;
    let image_key = loaded.input_name.clone();
    let mask_key = loaded.mask_name.clone();
    let image_tensor = Tensor::from_array((vec![1i64, 3, size, size], image.to_vec()))
        .map_err(|e| format!("图像张量创建失败：{e}"))?;
    let mask_tensor = Tensor::from_array((vec![1i64, 1, size, size], mask.to_vec()))
        .map_err(|e| format!("遮罩张量创建失败：{e}"))?;
    let outputs = loaded
        .session
        .run(ort::inputs![image_key.as_str() => image_tensor, mask_key.as_str() => mask_tensor])
        .map_err(|e| format!("LaMa 推理失败：{e}"))?;
    let (_, data) = outputs[0]
        .try_extract_tensor::<f32>()
        .map_err(|e| format!("读取 LaMa 输出失败：{e}"))?;
    Ok(data.to_vec())
}

/// 执行修复。DirectML 推理失败时（部分算子不被 GPU 支持），回退 CPU 重试一次
fn run_lama(model: &Path, image: Vec<f32>, mask: Vec<f32>) -> Result<Vec<f32>, String> {
    let mut guard = lock_slot(Slot::Lama);
    if guard.loaded.is_none() {
        guard.loaded = Some(lama_loaded_from(load_session(model)?)?);
    }
    guard.last_used = Instant::now();
    match run_lama_once(&mut guard, &image, &mask) {
        Ok(v) => Ok(v),
        Err(first) => {
            guard.loaded = Some(lama_loaded_from(commit_session(model, false)?)?);
            guard.last_used = Instant::now();
            run_lama_once(&mut guard, &image, &mask)
                .map_err(|second| format!("{first}；CPU 回退也失败：{second}"))
        }
    }
}

/// 裁剪涂抹区域周围的上下文 → LaMa 修复 → 仅将涂抹区域像素贴回原图
fn run_inpaint(src_bytes: Vec<u8>, mask_bytes: Vec<u8>, model: PathBuf) -> Result<Vec<u8>, String> {
    let mut out_img = image::load_from_memory(&src_bytes)
        .map_err(|e| format!("无法解析原图：{e}"))?
        .to_rgba8();
    let (w, h) = out_img.dimensions();
    let (wu, hu) = (w as usize, h as usize);

    let mask_src = image::load_from_memory(&mask_bytes)
        .map_err(|e| format!("无法解析遮罩：{e}"))?
        .to_rgba8();
    let mask_resized = image::imageops::resize(&mask_src, w, h, image::imageops::FilterType::Nearest);
    let raw: Vec<bool> = mask_resized.pixels().map(|p| p[3] > MASK_THRESHOLD).collect();
    let mask = dilate(&raw, wu, hu, DILATE_RADIUS);

    // 涂抹区域包围盒
    let (mut min_x, mut min_y, mut max_x, mut max_y) = (wu, hu, 0usize, 0usize);
    let mut any = false;
    for (i, &on) in mask.iter().enumerate() {
        if on {
            any = true;
            let x = i % wu;
            let y = i / wu;
            min_x = min_x.min(x);
            max_x = max_x.max(x);
            min_y = min_y.min(y);
            max_y = max_y.max(y);
        }
    }
    if !any {
        return Err("请先用红色画笔涂抹需要消除的区域".to_string());
    }

    // 正方形上下文窗口（允许超出图像边界，越界处取边缘像素）
    let bw = max_x - min_x + 1;
    let bh = max_y - min_y + 1;
    let margin = (bw.max(bh) / 2).max(32);
    let side = (bw.max(bh) + 2 * margin).max(64);
    let center_x = ((min_x + max_x) / 2) as i64;
    let center_y = ((min_y + max_y) / 2) as i64;
    let x0 = center_x - (side as i64) / 2;
    let y0 = center_y - (side as i64) / 2;

    let s = LAMA_SIZE as usize;
    let n = s * s;
    let mut image_in = vec![0f32; 3 * n];
    let mut mask_in = vec![0f32; n];
    let sample = |x: i64, y: i64| -> (usize, usize) {
        let xx = x.clamp(0, wu as i64 - 1) as usize;
        let yy = y.clamp(0, hu as i64 - 1) as usize;
        (xx, yy)
    };
    for oy in 0..s {
        for ox in 0..s {
            let fx = x0 + ((ox as f64 + 0.5) * side as f64 / s as f64) as i64;
            let fy = y0 + ((oy as f64 + 0.5) * side as f64 / s as f64) as i64;
            let (sx, sy) = sample(fx, fy);
            let p = out_img.get_pixel(sx as u32, sy as u32);
            let idx = oy * s + ox;
            for c in 0..3 {
                image_in[c * n + idx] = p[c] as f32 / 255.0;
            }
            mask_in[idx] = if mask[sy * wu + sx] { 1.0 } else { 0.0 };
        }
    }

    let raw_out = run_lama(&model, image_in, mask_in)?;
    if raw_out.len() < 3 * n {
        return Err(format!("LaMa 输出尺寸异常：{} 个值", raw_out.len()));
    }
    let mut buf = vec![0u8; 3 * n];
    for i in 0..n {
        for c in 0..3 {
            buf[i * 3 + c] = raw_out[c * n + i].clamp(0.0, 255.0).round() as u8;
        }
    }
    let patch = image::RgbImage::from_raw(LAMA_SIZE, LAMA_SIZE, buf)
        .ok_or_else(|| "无法构建修复结果".to_string())?;
    let side_u32 = side as u32;
    let patch_full = image::imageops::resize(&patch, side_u32, side_u32, image::imageops::FilterType::Triangle);

    // 仅将涂抹区域（膨胀后）的像素贴回，其余像素保持原样
    for oy in 0..side_u32 {
        for ox in 0..side_u32 {
            let ix = x0 + ox as i64;
            let iy = y0 + oy as i64;
            if ix < 0 || iy < 0 || ix >= w as i64 || iy >= h as i64 {
                continue;
            }
            let (ux, uy) = (ix as usize, iy as usize);
            if !mask[uy * wu + ux] {
                continue;
            }
            let p = patch_full.get_pixel(ox, oy);
            let dst = out_img.get_pixel_mut(ux as u32, uy as u32);
            dst[0] = p[0];
            dst[1] = p[1];
            dst[2] = p[2];
        }
    }

    let mut out: Vec<u8> = Vec::new();
    image::DynamicImage::ImageRgba8(out_img)
        .write_to(&mut Cursor::new(&mut out), image::ImageFormat::Png)
        .map_err(|e| format!("输出编码失败：{e}"))?;
    Ok(out)
}

/// 本地去水印：输入原图与涂抹遮罩（dataURL），返回修复后的 PNG
#[tauri::command]
pub async fn local_inpaint(
    image_base64: String,
    mask_base64: String,
) -> Result<tauri::ipc::Response, String> {
    let src = decode_base64_payload(&image_base64)?;
    let mask = decode_base64_payload(&mask_base64)?;
    let model = model_path(&LAMA)?;
    if !model.is_file() {
        return Err("去水印模型尚未下载，请先下载模型".to_string());
    }
    let png = tauri::async_runtime::spawn_blocking(move || with_low_priority(|| run_inpaint(src, mask, model)))
        .await
        .map_err(|e| format!("后台任务异常：{e}"))??;
    Ok(tauri::ipc::Response::new(png))
}

