import { useEffect, useRef } from 'react';
import type { HistogramData } from '../types/editor';

interface HistogramChartProps {
  data: HistogramData | null;
  isDark: boolean;
}

export function HistogramChart({ data, isDark }: HistogramChartProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !data) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const width = 276;
    const height = 88;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.scale(dpr, dpr);

    ctx.clearRect(0, 0, width, height);

    // Subtle quarter guide lines
    ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.08)';
    ctx.lineWidth = 1;
    for (let q = 1; q <= 3; q++) {
      const x = Math.round((width / 4) * q) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }

    const drawChannel = (bins: Uint32Array, fill: string, stroke: string) => {
      ctx.beginPath();
      ctx.moveTo(0, height);
      for (let i = 0; i < 256; i++) {
        const x = (i / 255) * width;
        const norm = Math.min(1, bins[i] / Math.max(1, data.maxVal));
        const y = height - norm * (height - 6);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(width, height);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    };

    ctx.globalCompositeOperation = isDark ? 'screen' : 'multiply';
    drawChannel(data.r, 'rgba(239, 68, 68, 0.28)', 'rgba(239, 68, 68, 0.72)');
    drawChannel(data.g, 'rgba(34, 197, 94, 0.26)', 'rgba(34, 197, 94, 0.72)');
    drawChannel(data.b, 'rgba(59, 130, 246, 0.28)', 'rgba(59, 130, 246, 0.75)');

    ctx.globalCompositeOperation = 'source-over';
    ctx.beginPath();
    for (let i = 0; i < 256; i++) {
      const x = (i / 255) * width;
      const norm = Math.min(1, data.luma[i] / Math.max(1, data.maxVal));
      const y = height - norm * (height - 6);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = isDark ? 'rgba(244, 244, 245, 0.65)' : 'rgba(24, 24, 27, 0.65)';
    ctx.lineWidth = 1.1;
    ctx.stroke();
  }, [data, isDark]);

  return (
    <div className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#0D1015] p-2">
      <div className="flex items-center justify-between mb-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
        <span>RGB 亮度直方图</span>
        <span className="font-mono tabular-nums">0 · 128 · 255</span>
      </div>
      <canvas
        ref={canvasRef}
        className="w-full h-[88px] block rounded"
        aria-label="图像 RGB 与亮度直方图"
      />
    </div>
  );
}
