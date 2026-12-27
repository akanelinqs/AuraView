import { loadImageElement } from './imageEngine';
import {
  downloadNativeModel,
  getNativeModelStatus,
  isTauriRuntime,
  nativeLocalCutout,
  nativeLocalInpaint,
  NATIVE_BIREFNET_ID,
  NATIVE_BIREFNET_FP32_ID,
  NATIVE_LAMA_ID,
} from '../bridge/nativeBridge';

export type LocalOnnxModelQuality = 'isnet_quint8' | 'isnet_fp16';

export interface LocalCutoutProgress {
  stage: 'downloading' | 'inferring' | 'compositing';
  percent: number;
  detail: string;
}

let modelCachedInSession = false;

export function isLocalOnnxModelCached(): boolean {
  return modelCachedInSession;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('无法读取本地模型输出的图像数据'));
    reader.readAsDataURL(blob);
  });
}

function hasExistingTransparency(canvas: HTMLCanvasElement): boolean {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return false;
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  let transparent = 0;
  const total = data.length / 4;
  const step = Math.max(1, Math.floor(total / 8000));
  for (let p = 0; p < total; p += step) {
    if (data[p * 4 + 3] < 240) {
      transparent++;
      if (transparent > 30) return true;
    }
  }
  return false;
}

/**
 * Runs a real quantized ISNet ONNX neural network 100% locally inside the browser
 * (via WebAssembly ONNX Runtime). Downloads weights automatically on first use and
 * caches them in the browser for fast offline-like reuse on subsequent runs.
 */
export async function runLocalOnnxCutout(
  srcDataUrl: string,
  options: {
    model?: LocalOnnxModelQuality;
    bgHex?: string | null;
    onProgress?: (progress: LocalCutoutProgress) => void;
  } = {}
): Promise<{
  dataUrl: string;
  elapsedMs: number;
  width: number;
  height: number;
  modelName: string;
}> {
  // 桌面构建中此分支恒成立，浏览器 ISNet 代码会被编译期移除
  if (__DESKTOP_BUILD__ || isTauriRuntime()) {
    return runNativeCutout(srcDataUrl, options);
  }

  const t0 = performance.now();
  const model: LocalOnnxModelQuality = options.model ?? 'isnet_quint8';

  options.onProgress?.({
    stage: modelCachedInSession ? 'inferring' : 'downloading',
    percent: 5,
    detail: modelCachedInSession
      ? '正在调用本地缓存的 ONNX 抠图模型...'
      : '首次使用：正在按需下载本地轻量 ONNX 抠图模型（约 40MB，下载后自动缓存）...',
  });

  // Dynamic import keeps initial page load fast and tiny
  const { removeBackground } = await import('@imgly/background-removal');

  const response = await fetch(srcDataUrl);
  const inputBlob = await response.blob();

  let lastStage: 'downloading' | 'inferring' = 'downloading';
  const resultBlob = await removeBackground(inputBlob, {
    model,
    device: 'cpu',
    output: {
      format: 'image/png',
      quality: 1,
    },
    progress: (key: string, current: number, total: number) => {
      const pct = total > 0 ? Math.min(99, Math.round((current / total) * 100)) : 0;
      if (key.includes('fetch')) {
        lastStage = 'downloading';
        options.onProgress?.({
          stage: 'downloading',
          percent: pct,
          detail: `首次下载本地 ONNX 模型权重 ${pct}%（完成后将永久缓存）...`,
        });
      } else if (key.includes('compute')) {
        lastStage = 'inferring';
        options.onProgress?.({
          stage: 'inferring',
          percent: Math.max(pct, 15),
          detail: `本地 ONNX 神经网络正在分离前景边缘 ${pct}%...`,
        });
      } else if (lastStage === 'downloading' && pct >= 99) {
        options.onProgress?.({
          stage: 'inferring',
          percent: 60,
          detail: '本地模型加载完成，正在执行主体抠图推理...',
        });
      }
    },
  });

  modelCachedInSession = true;

  const transparentDataUrl = await blobToDataUrl(resultBlob);
  const img = await loadImageElement(transparentDataUrl);

  if (options.bgHex) {
    options.onProgress?.({
      stage: 'compositing',
      percent: 96,
      detail: `正在无损合成目标底色 ${options.bgHex.toUpperCase()}...`,
    });
    const out = document.createElement('canvas');
    out.width = img.naturalWidth;
    out.height = img.naturalHeight;
    const ctx = out.getContext('2d');
    if (ctx) {
      ctx.fillStyle = options.bgHex;
      ctx.fillRect(0, 0, out.width, out.height);
      ctx.drawImage(img, 0, 0);
      return {
        dataUrl: out.toDataURL('image/png'),
        elapsedMs: Math.max(1, Math.round(performance.now() - t0)),
        width: out.width,
        height: out.height,
        modelName: model === 'isnet_fp16' ? 'ISNet-FP16 (本地 ONNX)' : 'ISNet-INT8 (本地轻量 ONNX)',
      };
    }
  }

  return {
    dataUrl: transparentDataUrl,
    elapsedMs: Math.max(1, Math.round(performance.now() - t0)),
    width: img.naturalWidth,
    height: img.naturalHeight,
    modelName: model === 'isnet_fp16' ? 'ISNet-FP16 (本地 ONNX)' : 'ISNet-INT8 (本地轻量 ONNX)',
  };
}

/**
 * 桌面版：Rust + ONNX Runtime（DirectML）运行 BiRefNet-lite。
 * 模型首次使用时按需下载，并在 Rust 端完成 SHA-256 校验。
 */
async function runNativeCutout(
  srcDataUrl: string,
  options: {
    bgHex?: string | null;
    onProgress?: (progress: LocalCutoutProgress) => void;
  }
): Promise<{
  dataUrl: string;
  elapsedMs: number;
  width: number;
  height: number;
  modelName: string;
}> {
  const t0 = performance.now();
  const refine = options.model === 'isnet_fp16';
  const modelId = refine ? NATIVE_BIREFNET_FP32_ID : NATIVE_BIREFNET_ID;
  const modelName = refine ? 'BiRefNet-lite 精修 fp32 (GPU)' : 'BiRefNet-lite 轻量 fp16 (GPU)';
  const sizeHint = refine ? '约 181MB' : '约 115MB';

  const status = await getNativeModelStatus(modelId);
  if (!status.installed) {
    options.onProgress?.({
      stage: 'downloading',
      percent: 0,
      detail: `首次使用：正在下载抠图模型（${sizeHint}，下载后自动校验并缓存）...`,
    });
    await downloadNativeModel(modelId, (downloaded, total) => {
      const pct = total > 0 ? Math.min(99, Math.round((downloaded / total) * 100)) : 0;
      options.onProgress?.({
        stage: 'downloading',
        percent: pct,
        detail: `下载抠图模型 ${pct}%...`,
      });
    });
  }

  options.onProgress?.({
    stage: 'inferring',
    percent: 30,
    detail: '本地 BiRefNet 神经网络正在分离前景（优先使用 GPU）...',
  });
  const transparentDataUrl = await nativeLocalCutout(srcDataUrl, refine ? 'refine' : 'light');
  const img = await loadImageElement(transparentDataUrl);

  if (options.bgHex) {
    options.onProgress?.({
      stage: 'compositing',
      percent: 96,
      detail: `正在无损合成目标底色 ${options.bgHex.toUpperCase()}...`,
    });
    const out = document.createElement('canvas');
    out.width = img.naturalWidth;
    out.height = img.naturalHeight;
    const ctx = out.getContext('2d');
    if (ctx) {
      ctx.fillStyle = options.bgHex;
      ctx.fillRect(0, 0, out.width, out.height);
      ctx.drawImage(img, 0, 0);
      return {
        dataUrl: out.toDataURL('image/png'),
        elapsedMs: Math.max(1, Math.round(performance.now() - t0)),
        width: out.width,
        height: out.height,
        modelName,
      };
    }
  }

  return {
    dataUrl: transparentDataUrl,
    elapsedMs: Math.max(1, Math.round(performance.now() - t0)),
    width: img.naturalWidth,
    height: img.naturalHeight,
    modelName,
  };
}

/**
 * 桌面版去水印：Rust + ONNX Runtime（DirectML）运行 LaMa。
 * 只修复涂抹区域，其余像素保持原样。
 */
export async function runNativeLamaInpaint(
  srcDataUrl: string,
  maskDataUrl: string,
  options: { onProgress?: (detail: string) => void } = {}
): Promise<{ dataUrl: string; elapsedMs: number; width: number; height: number }> {
  const t0 = performance.now();

  const status = await getNativeModelStatus(NATIVE_LAMA_ID);
  if (!status.installed) {
    options.onProgress?.('首次使用：正在下载 LaMa 去水印模型（约 208MB，下载后自动校验）...');
    await downloadNativeModel(NATIVE_LAMA_ID, (downloaded, total) => {
      const pct = total > 0 ? Math.min(99, Math.round((downloaded / total) * 100)) : 0;
      options.onProgress?.(`下载去水印模型 ${pct}%...`);
    });
  }

  options.onProgress?.('本地 LaMa 神经网络正在修复涂抹区域（优先使用 GPU）...');
  const dataUrl = await nativeLocalInpaint(srcDataUrl, maskDataUrl);
  const img = await loadImageElement(dataUrl);
  return {
    dataUrl,
    elapsedMs: Math.max(1, Math.round(performance.now() - t0)),
    width: img.naturalWidth,
    height: img.naturalHeight,
  };
}

/**
 * Smart local background color swap:
 * - If image already has transparent alpha (e.g. after cutout), composites in ~10ms instantly.
 * - If opaque, automatically runs local ONNX cutout first, then composites onto the new backdrop color.
 */
export async function runLocalOnnxRecolor(
  srcDataUrl: string,
  bgHex: string,
  options: {
    model?: LocalOnnxModelQuality;
    onProgress?: (progress: LocalCutoutProgress) => void;
  } = {}
): Promise<{
  dataUrl: string;
  elapsedMs: number;
  usedExistingAlpha: boolean;
  width: number;
  height: number;
}> {
  const t0 = performance.now();
  const img = await loadImageElement(srcDataUrl);
  const checkCanvas = document.createElement('canvas');
  checkCanvas.width = img.naturalWidth;
  checkCanvas.height = img.naturalHeight;
  const checkCtx = checkCanvas.getContext('2d', { willReadFrequently: true });
  if (checkCtx) {
    checkCtx.drawImage(img, 0, 0);
    if (hasExistingTransparency(checkCanvas)) {
      const out = document.createElement('canvas');
      out.width = img.naturalWidth;
      out.height = img.naturalHeight;
      const octx = out.getContext('2d');
      if (octx) {
        octx.fillStyle = bgHex;
        octx.fillRect(0, 0, out.width, out.height);
        octx.drawImage(img, 0, 0);
        return {
          dataUrl: out.toDataURL('image/png'),
          elapsedMs: Math.max(1, Math.round(performance.now() - t0)),
          usedExistingAlpha: true,
          width: out.width,
          height: out.height,
        };
      }
    }
  }

  const cutout = await runLocalOnnxCutout(srcDataUrl, {
    model: options.model,
    bgHex,
    onProgress: options.onProgress,
  });

  return {
    dataUrl: cutout.dataUrl,
    elapsedMs: cutout.elapsedMs,
    usedExistingAlpha: false,
    width: cutout.width,
    height: cutout.height,
  };
}
