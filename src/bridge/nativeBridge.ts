/**
 * AuraView 原生桥接层
 *
 * - 浏览器模式（npm run dev / 普通网页）：走 Web API 与 /api 服务端，保证快速预览测试。
 * - 桌面模式（npx tauri dev / tauri build）：自动切换到 Rust 原生命令与 Tauri 插件。
 *
 * 界面组件只调用本文件导出的函数，不直接依赖任何平台 API。
 * 所有 @tauri-apps 包都使用动态 import，浏览器模式不会加载它们。
 */

/** 判断当前是否运行在 Tauri 桌面壳中 */
export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

async function invokeNative<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

/* ---------- Base64 工具 ---------- */

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/* ---------- 启动参数 / 双击打开 ---------- */

/** 启动时由命令行传入的图片路径（双击关联文件时 Windows 会传入）。浏览器模式恒为空。 */
export async function getStartupImagePaths(): Promise<string[]> {
  if (!isTauriRuntime()) return [];
  try {
    return await invokeNative<string[]>('startup_paths');
  } catch (err) {
    console.error('[bridge] startup_paths 失败', err);
    return [];
  }
}

/** 监听“再次双击图片”时由单实例插件转发来的路径。返回取消订阅函数。 */
export async function subscribeOpenPaths(handler: (paths: string[]) => void): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<string[]>('open-paths', (event) => handler(event.payload));
}

function mimeFromName(name: string): string {
  const ext = (name.split('.').pop() || '').toLowerCase();
  const map: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    bmp: 'image/bmp',
    gif: 'image/gif',
    ico: 'image/x-icon',
    avif: 'image/avif',
    tif: 'image/tiff',
    tiff: 'image/tiff',
    svg: 'image/svg+xml',
  };
  return map[ext] ?? 'application/octet-stream';
}

/** 读取本地图片为 File（Rust 以二进制返回，无 base64 开销） */
export async function readDesktopImage(path: string): Promise<File> {
  const buffer = await invokeNative<ArrayBuffer>('read_image_file', { path });
  const name = path.split(/[\\/]/).pop() || 'image';
  return new File([buffer], name, { type: mimeFromName(name) });
}

/** 列出目录内同级图片路径（已按文件名自然排序），用于 ← / → 翻页胶片条 */
export async function listSiblingImagePaths(path: string): Promise<string[]> {
  if (!isTauriRuntime()) return [];
  try {
    return await invokeNative<string[]>('list_sibling_images', { path });
  } catch (err) {
    console.error('[bridge] list_sibling_images 失败', err);
    return [];
  }
}

/* ---------- 保存 / 导出 ---------- */

/**
 * 保存二进制结果。
 * - 浏览器：触发 <a download>。
 * - 桌面：弹出系统“另存为”对话框并写入磁盘。
 * 返回 false 表示用户取消。
 */
export async function saveBlob(blob: Blob, filename: string): Promise<boolean> {
  if (!isTauriRuntime()) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  }

  const { save } = await import('@tauri-apps/plugin-dialog');
  const dot = filename.lastIndexOf('.');
  const ext = dot >= 0 ? filename.slice(dot + 1).toLowerCase() : '';
  const path = await save({
    defaultPath: filename,
    filters: ext ? [{ name: ext.toUpperCase(), extensions: [ext] }] : undefined,
  });
  if (!path) return false;

  const bytes = new Uint8Array(await blob.arrayBuffer());
  await invokeNative<void>('write_file_bytes', { path, content: bytesToBase64(bytes) });
  return true;
}

/* ---------- 系统集成 ---------- */

/** 打开 Windows“默认应用”设置页（ms-settings:defaultapps）。仅桌面版有效。 */
export async function openDefaultAppsSettings(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  await invokeNative<void>('open_default_apps_settings');
  return true;
}

/* ---------- 云端 AI 接口 ---------- */

/**
 * 云端 AI 编辑请求。
 * - 浏览器：沿用 server.ts 的 /api/ai-edit（开发期行为完全不变）。
 * - 桌面：阶段 5 由 Rust reqwest + keyring 接管；当前返回明确的 501 提示，界面按既有错误流程显示。
 */
export function callAiEdit(body: unknown): Promise<Response> {
  if (!isTauriRuntime()) {
    return fetch('/api/ai-edit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }
  return callDesktopAiEdit(body);
}

/** 桌面版云端 AI：提示词与开发版共用同一构造函数，请求由 Rust 直接发出，密钥不经过前端 */
async function callDesktopAiEdit(body: unknown): Promise<Response> {
  const { buildInstruction } = await import('../utils/aiPrompt');
  const instruction = buildInstruction(body as Parameters<typeof buildInstruction>[0]);
  try {
    const result = await invokeNative<Record<string, unknown>>('cloud_ai_edit', {
      payload: body,
      instruction,
    });
    return new Response(JSON.stringify(result), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err) {
    const message = typeof err === 'string' ? err : err instanceof Error ? err.message : String(err);
    return new Response(JSON.stringify({ error: message }), {
      status: 502,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}

/**
 * 交付压缩包（完整项目 ZIP）。该功能依赖开发服务器打包源码，仅在浏览器开发模式可用。
 */
export function fetchHandoffZip(): Promise<Response> {
  if (!isTauriRuntime()) return fetch('/api/export-handoff-zip');
  return Promise.resolve(
    new Response(JSON.stringify({ error: '交付压缩包仅可在开发模式（npm run dev）下生成。' }), {
      status: 501,
      headers: { 'Content-Type': 'application/json' },
    })
  );
}

/** 生成缩略图并返回可用于 <img> 的 blob URL。仅桌面版可用，在 Rust 后台线程解码。 */
export async function fetchImageThumbnail(path: string, size = 200): Promise<string> {
  const buffer = await invokeNative<ArrayBuffer>('image_thumbnail', { path, size });
  return URL.createObjectURL(new Blob([buffer], { type: 'image/png' }));
}

/* ---------- 本地 AI 模型（阶段 2） ---------- */

export const NATIVE_BIREFNET_ID = 'birefnet-lite';
export const NATIVE_BIREFNET_FP32_ID = 'birefnet-lite-fp32';

export interface NativeModelStatus {
  id: string;
  installed: boolean;
  sizeBytes: number;
  path: string;
}

export async function getNativeModelStatus(id: string): Promise<NativeModelStatus> {
  if (!isTauriRuntime()) return { id, installed: false, sizeBytes: 0, path: '' };
  return invokeNative<NativeModelStatus>('model_status', { id });
}

/** 按需下载模型，进度回调为已下载字节与总字节 */
export async function downloadNativeModel(
  id: string,
  onProgress: (downloaded: number, total: number) => void
): Promise<void> {
  const { listen } = await import('@tauri-apps/api/event');
  const unlisten = await listen<{ id: string; downloaded: number; total: number }>(
    'model-progress',
    (event) => {
      if (event.payload.id === id) onProgress(event.payload.downloaded, event.payload.total);
    }
  );
  try {
    await invokeNative<void>('download_model', { id });
  } finally {
    unlisten();
  }
}

/** 本地抠图：传入 dataURL，返回透明背景 PNG 的 dataURL */
export async function nativeLocalCutout(imageDataUrl: string, quality: 'light' | 'refine'): Promise<string> {
  const buffer = await invokeNative<ArrayBuffer>('local_cutout', { imageBase64: imageDataUrl, quality });
  const blob = new Blob([buffer], { type: 'image/png' });
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('无法读取抠图结果'));
    reader.readAsDataURL(blob);
  });
}

/* ---------- 去水印（LaMa） ---------- */

export const NATIVE_LAMA_ID = 'lama';

/** 本地去水印：传入原图与涂抹遮罩 dataURL，返回修复后的 PNG dataURL */
export async function nativeLocalInpaint(imageDataUrl: string, maskDataUrl: string): Promise<string> {
  const buffer = await invokeNative<ArrayBuffer>('local_inpaint', {
    imageBase64: imageDataUrl,
    maskBase64: maskDataUrl,
  });
  const blob = new Blob([buffer], { type: 'image/png' });
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('无法读取去水印结果'));
    reader.readAsDataURL(blob);
  });
}

/* ---------- 桌面版云端 AI 设置（阶段 5） ---------- */

export type CloudProvider = 'gemini' | 'openai' | 'local';

export interface CloudSettings {
  provider: CloudProvider;
  baseUrl: string;
  geminiFastModel: string;
  geminiHdModel: string;
  openaiModel: string;
}

export async function getCloudSettings(): Promise<CloudSettings> {
  return invokeNative<CloudSettings>('cloud_settings_get');
}

export async function saveCloudSettings(settings: CloudSettings): Promise<void> {
  await invokeNative<void>('cloud_settings_save', { settings });
}

/** 只返回“是否已配置”，永远不返回密钥明文 */
export async function getCloudKeyStatus(provider: CloudProvider): Promise<boolean> {
  return invokeNative<boolean>('cloud_key_status', { provider });
}

export async function saveCloudKey(provider: CloudProvider, key: string): Promise<void> {
  await invokeNative<void>('cloud_key_save', { provider, key });
}

export async function deleteCloudKey(provider: CloudProvider): Promise<void> {
  await invokeNative<void>('cloud_key_delete', { provider });
}

export async function testCloudProvider(provider: CloudProvider): Promise<string> {
  return invokeNative<string>('cloud_test', { provider });
}

