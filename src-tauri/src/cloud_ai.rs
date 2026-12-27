// AuraView 桌面版云端 AI（阶段 5）
//
// - 设置（服务商、Base URL、模型名）保存在 %APPDATA%\AuraView\settings.json，不含任何密钥。
// - API Key 保存在 Windows 凭据管理器（keyring），前端只能查询“是否已配置”，无法读回明文。
// - 请求逻辑与开发版 server.ts 保持一致：Gemini 使用 generateContent；
//   OpenAI 兼容接口（含本地服务）使用 /images/edits。
// - 严禁 unwrap()/expect()，错误以中文字符串返回前端。

use std::fs;
use std::path::PathBuf;
use std::time::Duration;

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const KEYRING_SERVICE: &str = "AuraView";
const GEMINI_BASE: &str = "https://generativelanguage.googleapis.com/v1beta";
const MAX_MASK_BASE64: usize = 18 * 1024 * 1024;
const ALLOWED_ASPECT_RATIOS: &[&str] = &["1:1", "3:4", "4:3", "9:16", "16:9"];
const ALLOWED_RESOLUTIONS: &[&str] = &["1K", "2K", "4K"];

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CloudSettings {
    /// gemini | openai | local
    pub provider: String,
    /// openai / local 使用的接口根地址，例如 https://api.openai.com/v1
    pub base_url: String,
    pub gemini_fast_model: String,
    pub gemini_hd_model: String,
    /// openai / local 使用的图像编辑模型名
    pub openai_model: String,
}

impl Default for CloudSettings {
    fn default() -> Self {
        Self {
            provider: "gemini".to_string(),
            base_url: "https://api.openai.com/v1".to_string(),
            gemini_fast_model: "gemini-3.1-flash-lite-image".to_string(),
            gemini_hd_model: "gemini-nano-banana-2.1".to_string(),
            openai_model: "gpt-image-1".to_string(),
        }
    }
}

fn settings_path() -> Result<PathBuf, String> {
    let appdata = std::env::var("APPDATA").map_err(|_| "无法读取 APPDATA 环境变量".to_string())?;
    Ok(PathBuf::from(appdata).join("AuraView").join("settings.json"))
}

fn validate_provider(provider: &str) -> Result<(), String> {
    match provider {
        "gemini" | "openai" | "local" => Ok(()),
        _ => Err(format!("不支持的服务商：{provider}")),
    }
}

fn load_settings() -> Result<CloudSettings, String> {
    let path = settings_path()?;
    if !path.is_file() {
        return Ok(CloudSettings::default());
    }
    let text = fs::read_to_string(&path).map_err(|e| format!("读取设置失败：{e}"))?;
    serde_json::from_str::<CloudSettings>(&text).or_else(|_| Ok(CloudSettings::default()))
}

/// 读取 API Key：不存在返回 None，其他错误向上报告
fn load_key(provider: &str) -> Result<Option<String>, String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, &format!("api-key:{provider}"))
        .map_err(|e| format!("无法访问 Windows 凭据管理器：{e}"))?;
    match entry.get_password() {
        Ok(key) if !key.trim().is_empty() => Ok(Some(key)),
        Ok(_) | Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(format!("读取 API Key 失败：{e}")),
    }
}

fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("AuraView/1.0")
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|e| format!("无法初始化网络客户端：{e}"))
}

/// 从错误响应体中提取可读信息
async fn read_error(resp: reqwest::Response) -> String {
    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    let detail = serde_json::from_str::<Value>(&text)
        .ok()
        .and_then(|v| {
            v.get("error")
                .and_then(|e| e.get("message").and_then(|m| m.as_str()).or_else(|| e.as_str()))
                .map(|s| s.to_string())
        })
        .unwrap_or_else(|| text.chars().take(300).collect());
    match status.as_u16() {
        401 | 403 => format!("API Key 无效或权限不足（{status}）：{detail}"),
        429 => format!("请求过于频繁或配额已用尽（{status}）：{detail}"),
        _ => format!("服务返回错误（{status}）：{detail}"),
    }
}

// ---------------- 设置与密钥命令 ----------------

#[tauri::command]
pub fn cloud_settings_get() -> Result<CloudSettings, String> {
    load_settings()
}

#[tauri::command]
pub fn cloud_settings_save(settings: CloudSettings) -> Result<(), String> {
    validate_provider(&settings.provider)?;
    let path = settings_path()?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| format!("无法创建设置目录：{e}"))?;
    }
    let text = serde_json::to_string_pretty(&settings).map_err(|e| format!("设置序列化失败：{e}"))?;
    fs::write(&path, text).map_err(|e| format!("保存设置失败：{e}"))
}

#[tauri::command]
pub fn cloud_key_status(provider: String) -> Result<bool, String> {
    validate_provider(&provider)?;
    Ok(load_key(&provider)?.is_some())
}

#[tauri::command]
pub fn cloud_key_save(provider: String, key: String) -> Result<(), String> {
    validate_provider(&provider)?;
    let key = key.trim();
    if key.is_empty() {
        return Err("API Key 不能为空".to_string());
    }
    let entry = keyring::Entry::new(KEYRING_SERVICE, &format!("api-key:{provider}"))
        .map_err(|e| format!("无法访问 Windows 凭据管理器：{e}"))?;
    entry
        .set_password(key)
        .map_err(|e| format!("保存 API Key 失败：{e}"))
}

#[tauri::command]
pub fn cloud_key_delete(provider: String) -> Result<(), String> {
    validate_provider(&provider)?;
    let entry = keyring::Entry::new(KEYRING_SERVICE, &format!("api-key:{provider}"))
        .map_err(|e| format!("无法访问 Windows 凭据管理器：{e}"))?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("删除 API Key 失败：{e}")),
    }
}

// ---------------- 连通性测试 ----------------

/// 测试当前服务商的连通性（使用已保存的设置与密钥）
#[tauri::command]
pub async fn cloud_test(provider: String) -> Result<String, String> {
    validate_provider(&provider)?;
    let settings = load_settings()?;
    let client = http_client()?;

    if provider == "gemini" {
        let key = load_key("gemini")?.ok_or_else(|| "尚未配置 Gemini API Key".to_string())?;
        let resp = client
            .get(format!("{GEMINI_BASE}/models"))
            .header("x-goog-api-key", key)
            .send()
            .await
            .map_err(|e| format!("网络请求失败：{e}"))?;
        if !resp.status().is_success() {
            return Err(read_error(resp).await);
        }
        let body: Value = resp.json().await.map_err(|e| format!("响应解析失败：{e}"))?;
        let count = body.get("models").and_then(|m| m.as_array()).map_or(0, |a| a.len());
        return Ok(format!("Gemini 连接成功，可用模型 {count} 个"));
    }

    let base = settings.base_url.trim_end_matches('/').to_string();
    if !base.starts_with("http://") && !base.starts_with("https://") {
        return Err("接口地址必须以 http:// 或 https:// 开头".to_string());
    }
    let mut req = client.get(format!("{base}/models"));
    if let Some(key) = load_key(&provider)? {
        req = req.bearer_auth(key);
    }
    let resp = req.send().await.map_err(|e| format!("网络请求失败：{e}"))?;
    if !resp.status().is_success() {
        return Err(read_error(resp).await);
    }
    Ok(format!("{} 接口连接成功", if provider == "local" { "本地服务" } else { "OpenAI 兼容" }))
}

// ---------------- 图像编辑 ----------------

fn strip_base64(data: &str) -> &str {
    data.split_once(',').map(|(_, b)| b).unwrap_or(data)
}

fn str_field<'a>(payload: &'a Value, key: &str) -> Option<&'a str> {
    payload.get(key).and_then(|v| v.as_str())
}

/// Gemini generateContent，结构与 server.ts 的 /api/ai-edit 一致
async fn gemini_edit(
    client: &reqwest::Client,
    settings: &CloudSettings,
    key: &str,
    payload: &Value,
    instruction: &str,
) -> Result<Value, String> {
    let operation = str_field(payload, "operation").unwrap_or("");
    let image_b64 = str_field(payload, "imageBase64").ok_or_else(|| "缺少源图片数据".to_string())?;
    let mime = match str_field(payload, "mimeType") {
        Some(m) if ["image/png", "image/jpeg", "image/webp", "image/gif", "image/bmp"].contains(&m) => m,
        _ => "image/png",
    };
    let hd = str_field(payload, "qualityTier") == Some("hd") || operation == "upscale";
    let model = if hd {
        settings.gemini_hd_model.as_str()
    } else {
        settings.gemini_fast_model.as_str()
    };

    let mut parts: Vec<Value> = vec![json!({
        "inlineData": { "data": strip_base64(image_b64), "mimeType": mime }
    })];
    if operation == "watermark" {
        if let Some(mask) = str_field(payload, "maskOverlayBase64") {
            if !mask.is_empty() && mask.len() <= MAX_MASK_BASE64 {
                parts.push(json!({
                    "inlineData": { "data": strip_base64(mask), "mimeType": "image/png" }
                }));
            }
        }
    }
    parts.push(json!({ "text": instruction }));

    let aspect = str_field(payload, "aspectRatio").filter(|a| ALLOWED_ASPECT_RATIOS.contains(a));
    let mut generation_config = json!({});
    if hd {
        let size = str_field(payload, "resolution")
            .filter(|r| ALLOWED_RESOLUTIONS.contains(r))
            .unwrap_or("2K");
        let mut image_config = json!({ "imageSize": size });
        if let Some(a) = aspect {
            image_config["aspectRatio"] = json!(a);
        }
        generation_config["imageConfig"] = image_config;
    } else if let Some(a) = aspect {
        generation_config["imageConfig"] = json!({ "aspectRatio": a });
    }

    let mut body = json!({ "contents": [{ "parts": parts }] });
    if generation_config.as_object().is_some_and(|o| !o.is_empty()) {
        body["generationConfig"] = generation_config;
    }

    let resp = client
        .post(format!("{GEMINI_BASE}/models/{model}:generateContent"))
        .header("x-goog-api-key", key)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("网络请求失败：{e}"))?;
    if !resp.status().is_success() {
        return Err(read_error(resp).await);
    }
    let data: Value = resp.json().await.map_err(|e| format!("响应解析失败：{e}"))?;

    let mut output: Option<(String, String)> = None;
    let mut notes: Vec<String> = Vec::new();
    let resp_parts = data
        .pointer("/candidates/0/content/parts")
        .and_then(|p| p.as_array())
        .cloned()
        .unwrap_or_default();
    for part in resp_parts {
        if output.is_none() {
            if let Some(inline) = part.get("inlineData") {
                if let Some(d) = inline.get("data").and_then(|v| v.as_str()) {
                    let m = inline.get("mimeType").and_then(|v| v.as_str()).unwrap_or("image/png");
                    output = Some((d.to_string(), m.to_string()));
                    continue;
                }
            }
        }
        if let Some(t) = part.get("text").and_then(|v| v.as_str()) {
            notes.push(t.trim().to_string());
        }
    }

    finish_output(output, notes, model, operation, payload)
}

/// OpenAI 兼容 /images/edits（multipart）。本地接口不支持涂抹蒙版，去水印时按整图处理。
async fn openai_edit(
    client: &reqwest::Client,
    settings: &CloudSettings,
    key: Option<String>,
    payload: &Value,
    instruction: &str,
) -> Result<Value, String> {
    let operation = str_field(payload, "operation").unwrap_or("");
    let image_b64 = str_field(payload, "imageBase64").ok_or_else(|| "缺少源图片数据".to_string())?;
    let image_bytes = base64::engine::general_purpose::STANDARD
        .decode(strip_base64(image_b64).as_bytes())
        .map_err(|e| format!("图片数据解码失败：{e}"))?;

    let mut notes: Vec<String> = Vec::new();
    if operation == "watermark" && str_field(payload, "maskOverlayBase64").is_some() {
        notes.push("当前接口不支持涂抹蒙版，已按整图自动去水印处理。".to_string());
    }

    let file_part = reqwest::multipart::Part::bytes(image_bytes)
        .file_name("image.png")
        .mime_str("image/png")
        .map_err(|e| format!("图片封装失败：{e}"))?;
    let form = reqwest::multipart::Form::new()
        .text("model", settings.openai_model.clone())
        .text("prompt", instruction.to_string())
        .part("image", file_part);

    let base = settings.base_url.trim_end_matches('/').to_string();
    if !base.starts_with("http://") && !base.starts_with("https://") {
        return Err("接口地址必须以 http:// 或 https:// 开头".to_string());
    }
    let mut req = client.post(format!("{base}/images/edits")).multipart(form);
    if let Some(k) = key {
        req = req.bearer_auth(k);
    }
    let resp = req.send().await.map_err(|e| format!("网络请求失败：{e}"))?;
    if !resp.status().is_success() {
        return Err(read_error(resp).await);
    }
    let data: Value = resp.json().await.map_err(|e| format!("响应解析失败：{e}"))?;
    let output = data
        .pointer("/data/0/b64_json")
        .and_then(|v| v.as_str())
        .map(|d| (d.to_string(), "image/png".to_string()));

    finish_output(output, notes, &settings.openai_model, operation, payload)
}

fn finish_output(
    output: Option<(String, String)>,
    notes: Vec<String>,
    model: &str,
    operation: &str,
    payload: &Value,
) -> Result<Value, String> {
    let (data, mime) = match output {
        Some(v) => v,
        None => {
            let msg = if notes.is_empty() {
                "AI 模型未返回编辑后的图像，请调整提示词或换一张图片再试。".to_string()
            } else {
                notes.join(" ")
            };
            return Err(msg);
        }
    };
    let cutout_bg = str_field(payload, "cutoutBg").unwrap_or("transparent");
    let requires_chroma_key = operation == "cutout" && cutout_bg == "transparent";
    let note_text = notes.join("\n").trim().to_string();
    Ok(json!({
        "imageDataUrl": format!("data:{mime};base64,{data}"),
        "mimeType": mime,
        "modelUsed": model,
        "requiresChromaKey": requires_chroma_key,
        "note": if note_text.is_empty() { Value::Null } else { Value::String(note_text) },
    }))
}

/// 云端 AI 编辑入口。payload 为前端原有请求体，instruction 由前端根据同一套提示词生成。
#[tauri::command]
pub async fn cloud_ai_edit(payload: Value, instruction: String) -> Result<Value, String> {
    let operation = str_field(&payload, "operation").unwrap_or("");
    const OPS: &[&str] = &["cutout", "recolor", "translate", "watermark", "redraw", "upscale"];
    if !OPS.contains(&operation) {
        return Err("不支持的 AI 编辑操作类型".to_string());
    }
    let image_len = str_field(&payload, "imageBase64").map_or(0, |s| s.len());
    if image_len == 0 {
        return Err("缺少源图片数据".to_string());
    }
    if image_len > 18 * 1024 * 1024 {
        return Err("图片体积过大，请缩小分辨率后重试（建议 12MB 以内）".to_string());
    }

    let settings = load_settings()?;
    let client = http_client()?;
    match settings.provider.as_str() {
        "gemini" => {
            let key = load_key("gemini")?.ok_or_else(|| {
                "尚未配置 Gemini API Key，请在「AI 设置」中填写。".to_string()
            })?;
            gemini_edit(&client, &settings, &key, &payload, &instruction).await
        }
        "openai" => {
            let key = load_key("openai")?;
            if key.is_none() {
                return Err("尚未配置 OpenAI 兼容接口的 API Key，请在「AI 设置」中填写。".to_string());
            }
            openai_edit(&client, &settings, key, &payload, &instruction).await
        }
        "local" => {
            let key = load_key("local")?;
            openai_edit(&client, &settings, key, &payload, &instruction).await
        }
        other => Err(format!("不支持的服务商：{other}")),
    }
}
