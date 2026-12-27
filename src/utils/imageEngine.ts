import type { CropRect, ExportFormat, HistogramData, ImageAdjustments } from '../types/editor';
import { saveBlob } from '../bridge/nativeBridge';

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('无法解码该图片，请确认文件未损坏。'));
    img.src = src;
  });
}

export async function urlToDataUrl(url: string): Promise<{ dataUrl: string; sizeBytes: number; width: number; height: number }> {
  const res = await fetch(url);
  const blob = await res.blob();
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('读取图片数据失败'));
    reader.readAsDataURL(blob);
  });
  const img = await loadImageElement(dataUrl);
  return {
    dataUrl,
    sizeBytes: blob.size,
    width: img.naturalWidth,
    height: img.naturalHeight,
  };
}

export function fileToDataUrl(file: File): Promise<{ dataUrl: string; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const dataUrl = String(reader.result);
        const img = await loadImageElement(dataUrl);
        resolve({ dataUrl, width: img.naturalWidth, height: img.naturalHeight });
      } catch (err) {
        reject(err);
      }
    };
    reader.onerror = () => reject(new Error(`无法读取文件 ${file.name}`));
    reader.readAsDataURL(file);
  });
}

export function isAdjustmentsDirty(adj: ImageAdjustments): boolean {
  return (
    adj.brightness !== 0 ||
    adj.contrast !== 0 ||
    adj.saturation !== 0 ||
    adj.warmth !== 0 ||
    adj.blur !== 0 ||
    adj.sharpen !== 0 ||
    adj.vignette !== 0 ||
    adj.grayscale !== 0
  );
}

export function buildCssFilter(adj: ImageAdjustments): string {
  const filters: string[] = [];
  if (adj.brightness !== 0) {
    filters.push(`brightness(${(1 + adj.brightness / 100).toFixed(3)})`);
  }
  if (adj.contrast !== 0) {
    filters.push(`contrast(${(1 + adj.contrast / 100).toFixed(3)})`);
  }
  if (adj.saturation !== 0) {
    filters.push(`saturate(${(1 + adj.saturation / 100).toFixed(3)})`);
  }
  if (adj.warmth > 0) {
    filters.push(`sepia(${(adj.warmth / 160).toFixed(3)})`);
  } else if (adj.warmth < 0) {
    filters.push(`hue-rotate(${Math.round(adj.warmth * 0.25)}deg)`);
  }
  if (adj.grayscale > 0) {
    filters.push(`grayscale(${(adj.grayscale / 100).toFixed(3)})`);
  }
  if (adj.blur > 0) {
    filters.push(`blur(${adj.blur.toFixed(1)}px)`);
  }
  return filters.length > 0 ? filters.join(' ') : 'none';
}

function applyUnsharpMask(ctx: CanvasRenderingContext2D, width: number, height: number, amount: number) {
  if (amount <= 0) return;
  const strength = (amount / 100) * 1.4;
  const srcData = ctx.getImageData(0, 0, width, height);
  const src = srcData.data;
  const out = new Uint8ClampedArray(src.length);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) {
        out[idx] = src[idx];
        out[idx + 1] = src[idx + 1];
        out[idx + 2] = src[idx + 2];
        out[idx + 3] = src[idx + 3];
        continue;
      }
      const up = ((y - 1) * width + x) * 4;
      const down = ((y + 1) * width + x) * 4;
      const left = (y * width + (x - 1)) * 4;
      const right = (y * width + (x + 1)) * 4;

      for (let c = 0; c < 3; c++) {
        const center = src[idx + c];
        const neighbors = (src[up + c] + src[down + c] + src[left + c] + src[right + c]) * 0.25;
        const val = center + (center - neighbors) * strength;
        out[idx + c] = val < 0 ? 0 : val > 255 ? 255 : val;
      }
      out[idx + 3] = src[idx + 3];
    }
  }
  ctx.putImageData(new ImageData(out, width, height), 0, 0);
}

export async function renderAdjustedImage(
  srcDataUrl: string,
  adj: ImageAdjustments,
  options?: {
    targetWidth?: number;
    targetHeight?: number;
    rotateDeg?: number;
    flipH?: boolean;
    flipV?: boolean;
    crop?: CropRect;
  }
): Promise<HTMLCanvasElement> {
  const img = await loadImageElement(srcDataUrl);
  const sx = options?.crop ? Math.round(options.crop.x * img.naturalWidth) : 0;
  const sy = options?.crop ? Math.round(options.crop.y * img.naturalHeight) : 0;
  const sw = options?.crop ? Math.max(1, Math.round(options.crop.w * img.naturalWidth)) : img.naturalWidth;
  const sh = options?.crop ? Math.max(1, Math.round(options.crop.h * img.naturalHeight)) : img.naturalHeight;

  const rotate = (((options?.rotateDeg ?? 0) % 360) + 360) % 360;
  const swapped = rotate === 90 || rotate === 270;

  const baseW = swapped ? sh : sw;
  const baseH = swapped ? sw : sh;

  const outW = Math.max(1, Math.round(options?.targetWidth ?? baseW));
  const outH = Math.max(1, Math.round(options?.targetHeight ?? baseH));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D 上下文初始化失败');

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.filter = buildCssFilter(adj);

  ctx.save();
  ctx.translate(outW / 2, outH / 2);
  if (rotate !== 0) {
    ctx.rotate((rotate * Math.PI) / 180);
  }
  ctx.scale(options?.flipH ? -1 : 1, options?.flipV ? -1 : 1);

  const drawW = swapped ? outH : outW;
  const drawH = swapped ? outW : outH;
  ctx.drawImage(img, sx, sy, sw, sh, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();
  ctx.filter = 'none';

  if (adj.sharpen > 0) {
    applyUnsharpMask(ctx, outW, outH, adj.sharpen);
  }

  if (adj.vignette > 0) {
    const grad = ctx.createRadialGradient(
      outW / 2,
      outH / 2,
      Math.min(outW, outH) * 0.28,
      outW / 2,
      outH / 2,
      Math.hypot(outW / 2, outH / 2)
    );
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, `rgba(0,0,0,${(adj.vignette / 115).toFixed(3)})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, outW, outH);
  }

  return canvas;
}

/**
 * Converts a solid #FF00FF magenta studio cutout into a clean transparent PNG
 * with soft edge anti-aliasing and magenta spill suppression.
 */
export async function applyMagentaChromaKey(dataUrl: string, tolerance = 58): Promise<string> {
  const img = await loadImageElement(dataUrl);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return dataUrl;

  ctx.drawImage(img, 0, 0);
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = imageData.data;

  const feather = 42;
  const lowThresh = tolerance;
  const highThresh = tolerance + feather;

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];

    // Distance in RGB space to pure magenta (255, 0, 255)
    const dr = 255 - r;
    const dg = g;
    const db = 255 - b;
    const dist = Math.sqrt(dr * dr + dg * dg * 1.45 + db * db);

    // Also measure magenta dominance (high R & B, very low G)
    const magentaScore = Math.min(r, b) - g;

    if (dist < lowThresh || (magentaScore > 145 && g < 75 && Math.abs(r - b) < 55)) {
      data[i + 3] = 0;
    } else if (dist < highThresh || (magentaScore > 95 && g < 110 && Math.abs(r - b) < 65)) {
      const alphaFactor = Math.min(1, Math.max(0, (dist - lowThresh) / feather));
      data[i + 3] = Math.round(data[i + 3] * alphaFactor);
      // Spill suppression: pull excess purple/magenta fringe toward neutral luminance
      const maxRB = Math.max(r, b);
      if (maxRB > g + 30) {
        const neutral = Math.min(255, Math.round(g * 1.08 + 12));
        const blend = 1 - alphaFactor;
        data[i] = Math.round(r * (1 - blend * 0.75) + neutral * (blend * 0.75));
        data[i + 2] = Math.round(b * (1 - blend * 0.75) + neutral * (blend * 0.75));
      }
    }
  }

  refineChromaEdges(data, canvas.width, canvas.height, 4);

  ctx.putImageData(imageData, 0, 0);
  return canvas.toDataURL('image/png');
}

/**
 * 边缘去品红：只处理距离透明区域 band 像素（4 px）以内的像素。
 * 品红的强度 = min(R,B) - G。深色描边与品红混合后会偏紫，去掉这部分成分即可消除紫色描边；
 * 偏紫很重的边缘像素直接透明化。远离边缘的像素不做任何改动。
 */
function refineChromaEdges(data: Uint8ClampedArray, w: number, h: number, band: number) {
  const n = w * h;
  let near = new Uint8Array(n);
  for (let i = 0; i < n; i++) near[i] = data[i * 4 + 3] === 0 ? 1 : 0;
  for (let pass = 0; pass < band; pass++) {
    const next = new Uint8Array(near);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (near[idx]) continue;
        if (
          (x > 0 && near[idx - 1]) ||
          (x < w - 1 && near[idx + 1]) ||
          (y > 0 && near[idx - w]) ||
          (y < h - 1 && near[idx + w])
        ) {
          next[idx] = 1;
        }
      }
    }
    near = next;
  }

  for (let i = 0; i < n; i++) {
    const p = i * 4;
    if (!near[i] || data[p + 3] === 0) continue;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const magenta = Math.min(r, b) - g;
    if (magenta <= 12) continue;
    if (magenta > 45) {
      data[p + 3] = 0;
      continue;
    }
    data[p] = Math.round(r - magenta);
    data[p + 2] = Math.round(b - magenta);
  }
}

// --- CRC32 Table for PNG pHYs DPI chunk and ZIP builder ---
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Injects or updates the PNG pHYs chunk with exact pixels-per-meter for the target DPI.
 */
export function injectPngDpi(pngBytes: Uint8Array, dpi: number): Uint8Array {
  if (pngBytes.length < 33 || pngBytes[0] !== 0x89 || pngBytes[1] !== 0x50) {
    return pngBytes;
  }
  const ppm = Math.round(dpi / 0.0254);
  const chunk = new Uint8Array(21);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, 9, false); // chunk data length
  chunk[4] = 0x70; // p
  chunk[5] = 0x48; // H
  chunk[6] = 0x59; // Y
  chunk[7] = 0x73; // s
  view.setUint32(8, ppm, false);
  view.setUint32(12, ppm, false);
  chunk[16] = 1; // unit = meter
  const crc = crc32(chunk.subarray(4, 17));
  view.setUint32(17, crc, false);

  // Insert right after IHDR chunk (bytes 0..32)
  const out = new Uint8Array(pngBytes.length + chunk.length);
  out.set(pngBytes.subarray(0, 33), 0);
  out.set(chunk, 33);
  out.set(pngBytes.subarray(33), 33 + chunk.length);
  return out;
}

/**
 * Injects DPI density into JPEG JFIF APP0 header.
 */
export function injectJpegDpi(jpegBytes: Uint8Array, dpi: number): Uint8Array {
  if (jpegBytes.length < 20 || jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) {
    return jpegBytes;
  }
  const copy = new Uint8Array(jpegBytes);
  // Check if APP0 JFIF marker already exists at byte 2
  if (
    copy[2] === 0xff &&
    copy[3] === 0xe0 &&
    copy[6] === 0x4a &&
    copy[7] === 0x46 &&
    copy[8] === 0x49 &&
    copy[9] === 0x46
  ) {
    copy[13] = 1; // units: dots per inch
    copy[14] = (dpi >> 8) & 0xff;
    copy[15] = dpi & 0xff;
    copy[16] = (dpi >> 8) & 0xff;
    copy[17] = dpi & 0xff;
    return copy;
  }
  // Insert fresh JFIF APP0 block right after SOI (FF D8)
  const app0 = new Uint8Array([
    0xff, 0xe0, 0x00, 0x10,
    0x4a, 0x46, 0x49, 0x46, 0x00,
    0x01, 0x01,
    0x01, // DPI units
    (dpi >> 8) & 0xff, dpi & 0xff,
    (dpi >> 8) & 0xff, dpi & 0xff,
    0x00, 0x00,
  ]);
  const out = new Uint8Array(copy.length + app0.length);
  out.set(copy.subarray(0, 2), 0);
  out.set(app0, 2);
  out.set(copy.subarray(2), 2 + app0.length);
  return out;
}

/**
 * Encodes RGBA canvas data into a genuine 24-bit Windows BMP file.
 */
export function encodeBmp(imageData: ImageData, dpi = 96): Uint8Array {
  const { width, height, data } = imageData;
  const rowSize = Math.floor((24 * width + 31) / 32) * 4;
  const pixelArraySize = rowSize * height;
  const fileSize = 54 + pixelArraySize;
  const buffer = new ArrayBuffer(fileSize);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const ppm = Math.round(dpi / 0.0254);

  // BITMAPFILEHEADER
  bytes[0] = 0x42; // B
  bytes[1] = 0x4d; // M
  view.setUint32(2, fileSize, true);
  view.setUint32(10, 54, true);

  // BITMAPINFOHEADER
  view.setUint32(14, 40, true);
  view.setInt32(18, width, true);
  view.setInt32(22, height, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 24, true);
  view.setUint32(34, pixelArraySize, true);
  view.setInt32(38, ppm, true);
  view.setInt32(42, ppm, true);

  // Pixel data (bottom-up BGR, composite alpha over white)
  for (let y = 0; y < height; y++) {
    const srcRow = height - 1 - y;
    const dstOffset = 54 + y * rowSize;
    for (let x = 0; x < width; x++) {
      const si = (srcRow * width + x) * 4;
      const a = data[si + 3] / 255;
      const r = Math.round(data[si] * a + 255 * (1 - a));
      const g = Math.round(data[si + 1] * a + 255 * (1 - a));
      const b = Math.round(data[si + 2] * a + 255 * (1 - a));
      const di = dstOffset + x * 3;
      bytes[di] = b;
      bytes[di + 1] = g;
      bytes[di + 2] = r;
    }
  }
  return bytes;
}

/**
 * Encodes canvas into a genuine Windows ICO container (256px + 64px PNG-in-ICO frames).
 */
export async function encodeIco(sourceCanvas: HTMLCanvasElement): Promise<Uint8Array> {
  const sizes = [256, 64];
  const pngFrames: Array<{ size: number; bytes: Uint8Array }> = [];

  for (const size of sizes) {
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');
    if (!ctx) continue;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const scale = Math.min(size / sourceCanvas.width, size / sourceCanvas.height);
    const dw = sourceCanvas.width * scale;
    const dh = sourceCanvas.height * scale;
    ctx.drawImage(sourceCanvas, (size - dw) / 2, (size - dh) / 2, dw, dh);
    const blob = await new Promise<Blob>((resolve, reject) =>
      c.toBlob((b) => (b ? resolve(b) : reject(new Error('ICO 编码失败'))), 'image/png')
    );
    pngFrames.push({ size, bytes: new Uint8Array(await blob.arrayBuffer()) });
  }

  const headerSize = 6 + pngFrames.length * 16;
  const totalSize = headerSize + pngFrames.reduce((acc, f) => acc + f.bytes.length, 0);
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);

  view.setUint16(0, 0, true); // reserved
  view.setUint16(2, 1, true); // type = ICO
  view.setUint16(4, pngFrames.length, true);

  let offset = headerSize;
  pngFrames.forEach((frame, idx) => {
    const entryPos = 6 + idx * 16;
    out[entryPos] = frame.size >= 256 ? 0 : frame.size;
    out[entryPos + 1] = frame.size >= 256 ? 0 : frame.size;
    out[entryPos + 2] = 0;
    out[entryPos + 3] = 0;
    view.setUint16(entryPos + 4, 1, true);
    view.setUint16(entryPos + 6, 32, true);
    view.setUint32(entryPos + 8, frame.bytes.length, true);
    view.setUint32(entryPos + 12, offset, true);
    out.set(frame.bytes, offset);
    offset += frame.bytes.length;
  });

  return out;
}

export async function exportCanvasToBlob(
  canvas: HTMLCanvasElement,
  format: ExportFormat,
  quality = 0.92,
  dpi = 96
): Promise<{ blob: Blob; actualFormat: ExportFormat; fallbackNote?: string }> {
  if (format === 'bmp') {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('无法获取图像像素数据');
    const bytes = encodeBmp(ctx.getImageData(0, 0, canvas.width, canvas.height), dpi);
    return { blob: new Blob([bytes.buffer as ArrayBuffer], { type: 'image/bmp' }), actualFormat: 'bmp' };
  }

  if (format === 'ico') {
    const bytes = await encodeIco(canvas);
    return { blob: new Blob([bytes.buffer as ArrayBuffer], { type: 'image/x-icon' }), actualFormat: 'ico' };
  }

  const mimeMap: Record<Exclude<ExportFormat, 'bmp' | 'ico'>, string> = {
    png: 'image/png',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    avif: 'image/avif',
  };

  let targetCanvas = canvas;
  if (format === 'jpeg') {
    // Flatten alpha onto crisp white background for JPEG
    const flat = document.createElement('canvas');
    flat.width = canvas.width;
    flat.height = canvas.height;
    const fctx = flat.getContext('2d');
    if (fctx) {
      fctx.fillStyle = '#ffffff';
      fctx.fillRect(0, 0, flat.width, flat.height);
      fctx.drawImage(canvas, 0, 0);
      targetCanvas = flat;
    }
  }

  const mime = mimeMap[format];
  const rawBlob = await new Promise<Blob>((resolve, reject) => {
    targetCanvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error(`导出 ${format.toUpperCase()} 失败`))),
      mime,
      format === 'png' ? undefined : quality
    );
  });

  let actualFormat: ExportFormat = format;
  let fallbackNote: string | undefined;

  // Browser canvas.toBlob silently falls back to image/png if AVIF isn't natively supported
  if (format === 'avif' && rawBlob.type !== 'image/avif') {
    const webpBlob = await new Promise<Blob>((resolve, reject) => {
      targetCanvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('回退 WebP 导出失败'))),
        'image/webp',
        quality
      );
    });
    return {
      blob: webpBlob,
      actualFormat: 'webp',
      fallbackNote: '当前浏览器内核不支持原生 AVIF 编码，已自动以高压缩 WebP 导出（打包为 Tauri EXE 后由 Rust ravif 原生支持）。',
    };
  }

  if (actualFormat === 'png') {
    const bytes = new Uint8Array(await rawBlob.arrayBuffer());
    const withDpi = injectPngDpi(bytes, dpi);
    return { blob: new Blob([withDpi.buffer as ArrayBuffer], { type: 'image/png' }), actualFormat: 'png' };
  }

  if (actualFormat === 'jpeg') {
    const bytes = new Uint8Array(await rawBlob.arrayBuffer());
    const withDpi = injectJpegDpi(bytes, dpi);
    return { blob: new Blob([withDpi.buffer as ArrayBuffer], { type: 'image/jpeg' }), actualFormat: 'jpeg' };
  }

  return { blob: rawBlob, actualFormat, fallbackNote };
}

/**
 * 保存导出文件。浏览器走 <a download>，桌面版走系统另存为对话框（见 bridge/nativeBridge.ts）。
 */
export function triggerBlobDownload(blob: Blob, filename: string) {
  void saveBlob(blob, filename).catch((err: unknown) => {
    console.error('[save] 保存失败', err);
  });
}

/**
 * Pure TypeScript uncompressed ZIP archive builder for zero-dependency batch export.
 */
export function buildZipArchive(files: Array<{ name: string; data: Uint8Array }>): Blob {
  const encoder = new TextEncoder();
  const localChunks: Uint8Array[] = [];
  const centralChunks: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const fileCrc = crc32(file.data);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // store (no compression, images are already compressed)
    lv.setUint32(14, fileCrc, true);
    lv.setUint32(18, file.data.length, true);
    lv.setUint32(22, file.data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    localHeader.set(nameBytes, 30);

    localChunks.push(localHeader, file.data);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(16, fileCrc, true);
    cv.setUint32(20, file.data.length, true);
    cv.setUint32(24, file.data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralChunks.push(centralHeader);
    offset += localHeader.length + file.data.length;
  }

  const centralSize = centralChunks.reduce((acc, c) => acc + c.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  const parts: BlobPart[] = [
    ...localChunks.map((c) => c.buffer as ArrayBuffer),
    ...centralChunks.map((c) => c.buffer as ArrayBuffer),
    eocd.buffer as ArrayBuffer,
  ];
  return new Blob(parts, { type: 'application/zip' });
}

export async function computeHistogramFromDataUrl(dataUrl: string): Promise<HistogramData> {
  const img = await loadImageElement(dataUrl);
  const maxDim = 320;
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));

  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const r = new Uint32Array(256);
  const g = new Uint32Array(256);
  const b = new Uint32Array(256);
  const luma = new Uint32Array(256);
  if (!ctx) return { r, g, b, luma, maxVal: 1 };

  ctx.drawImage(img, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);

  let maxVal = 1;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 10) continue;
    const rv = data[i];
    const gv = data[i + 1];
    const bv = data[i + 2];
    const lv = Math.min(255, Math.round(0.299 * rv + 0.587 * gv + 0.114 * bv));
    r[rv]++;
    g[gv]++;
    b[bv]++;
    luma[lv]++;
  }
  // Ignore extreme 0/255 clipping spikes for cleaner histogram scaling
  for (let i = 2; i < 254; i++) {
    if (r[i] > maxVal) maxVal = r[i];
    if (g[i] > maxVal) maxVal = g[i];
    if (b[i] > maxVal) maxVal = b[i];
    if (luma[i] > maxVal) maxVal = luma[i];
  }
  return { r, g, b, luma, maxVal };
}

export function stripExtension(filename: string): string {
  return filename.replace(/\.[^/.]+$/, '');
}

export function extractBase64Payload(dataUrl: string): { base64: string; mimeType: string } {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) {
    return { base64: dataUrl, mimeType: 'image/png' };
  }
  return { mimeType: match[1], base64: match[2] };
}

/**
 * Checks whether an image already has meaningful alpha transparency.
 */
function hasTransparentPixels(data: Uint8ClampedArray): boolean {
  let transparentCount = 0;
  const totalPixels = data.length / 4;
  const step = Math.max(1, Math.floor(totalPixels / 8000));
  for (let p = 0; p < totalPixels; p += step) {
    if (data[p * 4 + 3] < 245) {
      transparentCount++;
      if (transparentCount > 25) return true;
    }
  }
  return false;
}

/**
 * Computes a border-connected foreground alpha mask in pure JS (< 50ms)
 * by sampling edge background colors and running perceptual-distance BFS flood-fill.
 */
function computeBorderConnectedAlpha(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  tolerance: number
): Uint8Array {
  // 1. Sample representative background seeds around the 4 borders
  const seeds: Array<[number, number, number]> = [];
  const sampleCount = 24;
  const addSeed = (x: number, y: number) => {
    const idx = (y * width + x) * 4;
    if (data[idx + 3] < 20) return;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    // Deduplicate very close colors so seed list stays compact
    for (const s of seeds) {
      if (Math.abs(s[0] - r) + Math.abs(s[1] - g) + Math.abs(s[2] - b) < 24) {
        return;
      }
    }
    if (seeds.length < 12) seeds.push([r, g, b]);
  };

  for (let i = 0; i < sampleCount; i++) {
    const x = Math.min(width - 1, Math.floor((i / (sampleCount - 1)) * (width - 1)));
    const y = Math.min(height - 1, Math.floor((i / (sampleCount - 1)) * (height - 1)));
    addSeed(x, 0);
    addSeed(x, height - 1);
    addSeed(0, y);
    addSeed(width - 1, y);
  }

  const colorDist = (r1: number, g1: number, b1: number, r2: number, g2: number, b2: number) => {
    const rmean = (r1 + r2) * 0.5;
    const dr = r1 - r2;
    const dg = g1 - g2;
    const db = b1 - b2;
    return Math.sqrt(
      (((512 + rmean) * dr * dr) >> 8) + 4 * dg * dg + (((767 - rmean) * db * db) >> 8)
    );
  };

  const minSeedDist = (idx: number) => {
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    let best = 9999;
    for (let s = 0; s < seeds.length; s++) {
      const d = colorDist(r, g, b, seeds[s][0], seeds[s][1], seeds[s][2]);
      if (d < best) best = d;
    }
    return best;
  };

  // Scale tolerance (10..90) into perceptual color threshold
  const hardThresh = tolerance * 2.15;
  const softBand = Math.max(24, tolerance * 0.75);
  const visited = new Uint8Array(width * height);
  const bgMask = new Uint8Array(width * height); // 255 = foreground, 0 = background
  bgMask.fill(255);

  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;

  const enqueueBorder = (x: number, y: number) => {
    const pos = y * width + x;
    if (visited[pos]) return;
    const idx = pos * 4;
    if (data[idx + 3] < 20 || minSeedDist(idx) <= hardThresh + softBand * 0.6) {
      visited[pos] = 1;
      queue[tail++] = pos;
    }
  };

  for (let x = 0; x < width; x++) {
    enqueueBorder(x, 0);
    enqueueBorder(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    enqueueBorder(0, y);
    enqueueBorder(width - 1, y);
  }

  // BFS flood fill from borders across smoothly varying background regions
  while (head < tail) {
    const pos = queue[head++];
    const idx = pos * 4;
    const dSeed = minSeedDist(idx);

    if (data[idx + 3] < 20 || dSeed <= hardThresh) {
      bgMask[pos] = 0;
    } else if (dSeed < hardThresh + softBand) {
      const factor = (dSeed - hardThresh) / softBand;
      bgMask[pos] = Math.round(factor * 255);
    } else {
      continue;
    }

    const x = pos % width;
    const y = (pos - x) / width;
    const pr = data[idx];
    const pg = data[idx + 1];
    const pb = data[idx + 2];

    const tryNeighbor = (nx: number, ny: number) => {
      const npos = ny * width + nx;
      if (visited[npos]) return;
      const nidx = npos * 4;
      const dNeighbor = colorDist(pr, pg, pb, data[nidx], data[nidx + 1], data[nidx + 2]);
      const dToSeed = minSeedDist(nidx);
      if (
        data[nidx + 3] < 20 ||
        (dToSeed <= hardThresh + softBand && dNeighbor <= hardThresh * 0.72)
      ) {
        visited[npos] = 1;
        queue[tail++] = npos;
      }
    };

    if (x > 0) tryNeighbor(x - 1, y);
    if (x < width - 1) tryNeighbor(x + 1, y);
    if (y > 0) tryNeighbor(x, y - 1);
    if (y < height - 1) tryNeighbor(x, y + 1);
  }

  // 1-pass 3x3 edge alpha smoothing to eliminate jagged stair-stepping
  const smooth = new Uint8Array(bgMask);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const pos = y * width + x;
      const c = bgMask[pos];
      if (c > 0 && c < 255) {
        const sum =
          bgMask[pos - width - 1] +
          bgMask[pos - width] * 2 +
          bgMask[pos - width + 1] +
          bgMask[pos - 1] * 2 +
          c * 4 +
          bgMask[pos + 1] * 2 +
          bgMask[pos + width - 1] +
          bgMask[pos + width] * 2 +
          bgMask[pos + width + 1];
        smooth[pos] = Math.round(sum / 16);
      }
    }
  }
  return smooth;
}

/**
 * Local millisecond cutout (no cloud API call).
 * Ideal for solid/clean studio backgrounds, product photos, logos, and documents.
 */
export async function localFastCutout(
  srcDataUrl: string,
  tolerance = 36,
  bgHex: string | null = null
): Promise<{ dataUrl: string; elapsedMs: number; width: number; height: number }> {
  const t0 = performance.now();
  const img = await loadImageElement(srcDataUrl);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 初始化失败');

  ctx.drawImage(img, 0, 0);
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = imageData.data;

  const alphaMask = computeBorderConnectedAlpha(data, canvas.width, canvas.height, tolerance);

  for (let p = 0; p < alphaMask.length; p++) {
    const idx = p * 4;
    data[idx + 3] = Math.round((data[idx + 3] * alphaMask[p]) / 255);
  }
  ctx.putImageData(imageData, 0, 0);

  if (bgHex) {
    const out = document.createElement('canvas');
    out.width = canvas.width;
    out.height = canvas.height;
    const octx = out.getContext('2d');
    if (octx) {
      octx.fillStyle = bgHex;
      octx.fillRect(0, 0, out.width, out.height);
      octx.drawImage(canvas, 0, 0);
      return {
        dataUrl: out.toDataURL('image/png'),
        elapsedMs: Math.max(1, Math.round(performance.now() - t0)),
        width: out.width,
        height: out.height,
      };
    }
  }

  return {
    dataUrl: canvas.toDataURL('image/png'),
    elapsedMs: Math.max(1, Math.round(performance.now() - t0)),
    width: canvas.width,
    height: canvas.height,
  };
}

/**
 * Instant local background color replacement (< 20ms).
 * If image already has alpha transparency, composites directly with zero pixel loss.
 * If opaque, runs border-connected segmentation first then replaces the backdrop.
 */
export async function localSwapBackground(
  srcDataUrl: string,
  bgHex: string,
  tolerance = 36
): Promise<{
  dataUrl: string;
  elapsedMs: number;
  usedExistingAlpha: boolean;
  width: number;
  height: number;
}> {
  const t0 = performance.now();
  const img = await loadImageElement(srcDataUrl);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 初始化失败');

  ctx.drawImage(img, 0, 0);
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const alreadyTransparent = hasTransparentPixels(imageData.data);

  if (!alreadyTransparent) {
    const alphaMask = computeBorderConnectedAlpha(
      imageData.data,
      canvas.width,
      canvas.height,
      tolerance
    );
    for (let p = 0; p < alphaMask.length; p++) {
      imageData.data[p * 4 + 3] = Math.round((imageData.data[p * 4 + 3] * alphaMask[p]) / 255);
    }
    ctx.putImageData(imageData, 0, 0);
  }

  const out = document.createElement('canvas');
  out.width = canvas.width;
  out.height = canvas.height;
  const octx = out.getContext('2d');
  if (!octx) throw new Error('Canvas 输出初始化失败');

  octx.fillStyle = bgHex;
  octx.fillRect(0, 0, out.width, out.height);
  octx.drawImage(canvas, 0, 0);

  return {
    dataUrl: out.toDataURL('image/png'),
    elapsedMs: Math.max(1, Math.round(performance.now() - t0)),
    usedExistingAlpha: alreadyTransparent,
    width: out.width,
    height: out.height,
  };
}

/**
 * Local Exemplar Patch-Copy Inpainting (Criminisi-inspired texture synthesis, ~80-280ms).
 * Copies real matching background texture patches (grass, water, stone, sky) from surrounding
 * unmasked pixels instead of blurring colors together like basic harmonic diffusion.
 */
export async function localInpaintMask(
  srcDataUrl: string,
  maskOnlyDataUrl: string
): Promise<{ dataUrl: string; elapsedMs: number; repairedPixels: number; width: number; height: number }> {
  const t0 = performance.now();
  const [srcImg, maskImg] = await Promise.all([
    loadImageElement(srcDataUrl),
    loadImageElement(maskOnlyDataUrl),
  ]);

  const width = srcImg.naturalWidth;
  const height = srcImg.naturalHeight;

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = width;
  srcCanvas.height = height;
  const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
  if (!srcCtx) throw new Error('Canvas 初始化失败');
  srcCtx.drawImage(srcImg, 0, 0, width, height);

  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = width;
  maskCanvas.height = height;
  const maskCtx = maskCanvas.getContext('2d', { willReadFrequently: true });
  if (!maskCtx) throw new Error('Mask Canvas 初始化失败');
  maskCtx.drawImage(maskImg, 0, 0, width, height);

  const imgData = srcCtx.getImageData(0, 0, width, height);
  const maskData = maskCtx.getImageData(0, 0, width, height).data;
  const pixels = imgData.data;

  // Build binary mask & locate bounding box
  const rawMask = new Uint8Array(width * height);
  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      if (maskData[p * 4 + 3] > 20) {
        rawMask[p] = 1;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (minX > maxX || minY > maxY) {
    throw new Error('请先使用红色画笔在图片上涂抹需要消除的水印区域。');
  }

  // Dilate mask by 2px so anti-aliased watermark halo is fully included
  const dilatePad = 3;
  const bx0 = Math.max(2, minX - dilatePad);
  const by0 = Math.max(2, minY - dilatePad);
  const bx1 = Math.min(width - 3, maxX + dilatePad);
  const by1 = Math.min(height - 3, maxY + dilatePad);

  const filled = new Uint8Array(width * height);
  filled.fill(1);
  const origUnknown = new Uint8Array(width * height);
  let remaining = 0;

  for (let y = by0; y <= by1; y++) {
    for (let x = bx0; x <= bx1; x++) {
      const p = y * width + x;
      if (
        rawMask[p] ||
        rawMask[p - 1] ||
        rawMask[p + 1] ||
        rawMask[p - width] ||
        rawMask[p + width] ||
        rawMask[p - 2] ||
        rawMask[p + 2] ||
        rawMask[p - width * 2] ||
        rawMask[p + width * 2]
      ) {
        filled[p] = 0;
        origUnknown[p] = 1;
        remaining++;
      }
    }
  }

  const repairedPixels = remaining;

  // Keep a pristine read-only copy for clean source patch sampling
  const sourceCopy = new Uint8ClampedArray(pixels);
  const patchRadius = 4; // 9x9 patches
  const searchRadius = Math.min(54, Math.max(28, Math.round(Math.max(bx1 - bx0, by1 - by0) * 0.65)));

  // Precompute valid unmasked candidate source patch centers in an expanded ring around bbox
  const ringX0 = Math.max(patchRadius + 1, bx0 - searchRadius);
  const ringY0 = Math.max(patchRadius + 1, by0 - searchRadius);
  const ringX1 = Math.min(width - patchRadius - 2, bx1 + searchRadius);
  const ringY1 = Math.min(height - patchRadius - 2, by1 + searchRadius);

  const candidates: Array<{ x: number; y: number }> = [];
  const stride = (ringX1 - ringX0) * (ringY1 - ringY0) > 45000 ? 3 : 2;

  for (let cy = ringY0; cy <= ringY1; cy += stride) {
    for (let cx = ringX0; cx <= ringX1; cx += stride) {
      let clean = true;
      for (let dy = -patchRadius; dy <= patchRadius && clean; dy += 2) {
        const row = (cy + dy) * width;
        for (let dx = -patchRadius; dx <= patchRadius; dx += 2) {
          if (origUnknown[row + cx + dx]) {
            clean = false;
            break;
          }
        }
      }
      if (clean) {
        candidates.push({ x: cx, y: cy });
      }
    }
  }

  // Exemplar patch-filling loop (highest-confidence boundary pixel first)
  let guard = 0;
  const maxSteps = Math.max(400, Math.ceil(repairedPixels / 6));

  while (remaining > 0 && guard < maxSteps && candidates.length > 0) {
    guard++;

    // Find boundary pixel with highest number of known neighbors (confidence priority)
    let bestX = -1;
    let bestY = -1;
    let bestScore = -1;

    for (let y = by0; y <= by1; y++) {
      const row = y * width;
      for (let x = bx0; x <= bx1; x++) {
        const p = row + x;
        if (filled[p]) continue;
        // Must touch at least one filled neighbor
        if (!(filled[p - 1] || filled[p + 1] || filled[p - width] || filled[p + width])) {
          continue;
        }
        let knownCount = 0;
        for (let dy = -patchRadius; dy <= patchRadius; dy += 2) {
          const r = (y + dy) * width;
          for (let dx = -patchRadius; dx <= patchRadius; dx += 2) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx >= 0 && nx < width && ny >= 0 && ny < height && filled[r + nx]) {
              knownCount++;
            }
          }
        }
        if (knownCount > bestScore) {
          bestScore = knownCount;
          bestX = x;
          bestY = y;
        }
      }
    }

    if (bestX < 0) break;

    // Search best matching real texture patch from candidates
    let bestCand = candidates[0];
    let bestErr = Number.POSITIVE_INFINITY;

    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      // Favor spatially nearby textures with a gentle distance prior
      const distPenalty =
        ((cand.x - bestX) * (cand.x - bestX) + (cand.y - bestY) * (cand.y - bestY)) * 0.015;
      if (distPenalty >= bestErr) continue;

      let err = distPenalty;
      let count = 0;

      for (let dy = -patchRadius; dy <= patchRadius; dy += 2) {
        const ty = bestY + dy;
        if (ty < 0 || ty >= height) continue;
        const tRow = ty * width;
        const sRow = (cand.y + dy) * width;
        for (let dx = -patchRadius; dx <= patchRadius; dx += 2) {
          const tx = bestX + dx;
          if (tx < 0 || tx >= width) continue;
          const tp = tRow + tx;
          if (!filled[tp]) continue;

          const tIdx = tp * 4;
          const sIdx = (sRow + cand.x + dx) * 4;
          const dr = pixels[tIdx] - sourceCopy[sIdx];
          const dg = pixels[tIdx + 1] - sourceCopy[sIdx + 1];
          const db = pixels[tIdx + 2] - sourceCopy[sIdx + 2];
          err += dr * dr + dg * dg + db * db;
          count++;
        }
        if (err >= bestErr * Math.max(1, count)) break;
      }

      const normErr = count > 0 ? err / count : Number.POSITIVE_INFINITY;
      if (normErr < bestErr) {
        bestErr = normErr;
        bestCand = cand;
      }
    }

    // Copy crisp real pixels from the winning exemplar patch into unfilled pixels
    for (let dy = -patchRadius; dy <= patchRadius; dy++) {
      const ty = bestY + dy;
      if (ty < 0 || ty >= height) continue;
      const sy = bestCand.y + dy;
      for (let dx = -patchRadius; dx <= patchRadius; dx++) {
        const tx = bestX + dx;
        if (tx < 0 || tx >= width) continue;
        const tp = ty * width + tx;
        if (filled[tp]) continue;
        const sx = bestCand.x + dx;
        const sIdx = (sy * width + sx) * 4;
        const tIdx = tp * 4;
        pixels[tIdx] = sourceCopy[sIdx];
        pixels[tIdx + 1] = sourceCopy[sIdx + 1];
        pixels[tIdx + 2] = sourceCopy[sIdx + 2];
        pixels[tIdx + 3] = 255;
        filled[tp] = 1;
        remaining--;
      }
    }
  }

  // Gentle 1-pass seam feather strictly along the original mask perimeter
  const copyPost = new Uint8ClampedArray(pixels);
  for (let y = by0; y <= by1; y++) {
    for (let x = bx0; x <= bx1; x++) {
      const p = y * width + x;
      if (!origUnknown[p]) continue;
      const isPerimeter =
        !origUnknown[p - 1] ||
        !origUnknown[p + 1] ||
        !origUnknown[p - width] ||
        !origUnknown[p + width];
      if (!isPerimeter) continue;
      const idx = p * 4;
      for (let c = 0; c < 3; c++) {
        pixels[idx + c] = Math.round(
          (copyPost[idx + c] * 4 +
            copyPost[(p - 1) * 4 + c] +
            copyPost[(p + 1) * 4 + c] +
            copyPost[(p - width) * 4 + c] +
            copyPost[(p + width) * 4 + c]) /
            8
        );
      }
    }
  }

  srcCtx.putImageData(imgData, 0, 0);
  return {
    dataUrl: srcCanvas.toDataURL('image/png'),
    elapsedMs: Math.max(1, Math.round(performance.now() - t0)),
    repairedPixels,
    width,
    height,
  };
}

