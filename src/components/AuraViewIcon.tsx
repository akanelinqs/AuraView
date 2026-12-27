import { exportCanvasToBlob, loadImageElement } from '../utils/imageEngine';

export const AURAVIEW_ICON_ARTWORK_URL =
  '/src/assets/images/auraview_app_icon_1796288971431.jpg';

interface AuraViewIconProps {
  size?: number;
  className?: string;
}

/**
 * Renders the bespoke AuraView obsidian-glass optical aperture icon, tightly framed
 * to the squircle edge so it looks crisp across header lockups, taskbar previews, and docs.
 */
export function AuraViewIcon({ size = 28, className = '' }: AuraViewIconProps) {
  const radius = Math.max(6, Math.round(size * 0.24));
  return (
    <span
      style={{ width: size, height: size, borderRadius: radius }}
      className={`relative inline-flex items-center justify-center overflow-hidden shrink-0 shadow-sm ring-1 ring-black/15 dark:ring-white/15 bg-[#0C101A] ${className}`}
    >
      <img
        src={AURAVIEW_ICON_ARTWORK_URL}
        alt="AuraView 图标"
        referrerPolicy="no-referrer"
        draggable={false}
        className="w-full h-full object-cover scale-[1.47] select-none pointer-events-none"
      />
    </span>
  );
}

/**
 * Exports a production-ready transparent-corner squircle icon (1024px PNG or 256px Windows .ICO)
 * tightly cropped from the high-resolution AuraView icon artwork for Tauri `npx tauri icon`.
 */
export async function exportAuraViewIconBlob(
  format: 'png' | 'ico',
  size = format === 'ico' ? 256 : 1024
): Promise<Blob> {
  const img = await loadImageElement(AURAVIEW_ICON_ARTWORK_URL);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法初始化图标导出画布');

  // Rounded squircle clip with true transparent exterior corners
  const r = size * 0.225;
  ctx.beginPath();
  ctx.moveTo(r, 0);
  ctx.lineTo(size - r, 0);
  ctx.quadraticCurveTo(size, 0, size, r);
  ctx.lineTo(size, size - r);
  ctx.quadraticCurveTo(size, size, size - r, size);
  ctx.lineTo(r, size);
  ctx.quadraticCurveTo(0, size, 0, size - r);
  ctx.lineTo(0, r);
  ctx.quadraticCurveTo(0, 0, r, 0);
  ctx.closePath();
  ctx.clip();

  // Crop out the outer studio slate margin around the centered squircle
  const insetRatio = 0.163;
  const sx = img.naturalWidth * insetRatio;
  const sy = img.naturalHeight * insetRatio;
  const sw = img.naturalWidth * (1 - insetRatio * 2);
  const sh = img.naturalHeight * (1 - insetRatio * 2);

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, size, size);

  const { blob } = await exportCanvasToBlob(canvas, format, 1, 96);
  return blob;
}
