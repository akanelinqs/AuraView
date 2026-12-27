import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Columns2,
  Eraser,
  FolderOpen,
  Grid2x2,
  Loader2,
  Maximize2,
  Minus,
  Plus,
  Redo2,
  RotateCcw,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import type { CanvasTool, CropRect, ImageAdjustments, StudioImage } from '../types/editor';
import { buildCssFilter, formatBytes, loadImageElement } from '../utils/imageEngine';

interface StudioCanvasProps {
  image: StudioImage | null;
  adjustments: ImageAdjustments;
  tool: CanvasTool;
  zoom: number;
  onZoomChange: (z: number) => void;
  compareMode: boolean;
  onToggleCompare: () => void;
  showCheckerboard: boolean;
  onToggleCheckerboard: () => void;
  brushSize: number;
  maskStrokesCount: number;
  onMaskChange: (hasMask: boolean, count: number) => void;
  maskExportRef: React.MutableRefObject<(() => Promise<string | null>) | null>;
  maskOnlyExportRef: React.MutableRefObject<(() => string | null) | null>;
  clearMaskSignal: number;
  cropRect: CropRect;
  cropAspect: number | null;
  onCropRectChange: (rect: CropRect) => void;
  onApplyCrop: () => void;
  onCancelCrop: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  isAiProcessing: boolean;
  aiStatusText: string;
  onFilesDrop: (files: FileList) => void;
  onOpenFilePicker: () => void;
  isDark: boolean;
}

type DragHandle = 'move' | 'nw' | 'ne' | 'sw' | 'se';

export function StudioCanvas({
  image,
  adjustments,
  tool,
  zoom,
  onZoomChange,
  compareMode,
  onToggleCompare,
  showCheckerboard,
  onToggleCheckerboard,
  brushSize,
  maskStrokesCount,
  onMaskChange,
  maskExportRef,
  maskOnlyExportRef,
  clearMaskSignal,
  cropRect,
  cropAspect,
  onCropRectChange,
  onApplyCrop,
  onCancelCrop,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  isAiProcessing,
  aiStatusText,
  onFilesDrop,
  onOpenFilePicker,
  isDark,
}: StudioCanvasProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef({ x: 0, y: 0, panX: 0, panY: 0 });

  const [compareSplit, setCompareSplit] = useState(50);
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [imgError, setImgError] = useState(false);

  const isDrawingMaskRef = useRef(false);
  const lastMaskPtRef = useRef<{ x: number; y: number } | null>(null);
  const strokeCountRef = useRef(0);

  const cropDragRef = useRef<{
    handle: DragHandle;
    startX: number;
    startY: number;
    startRect: CropRect;
    stageW: number;
    stageH: number;
  } | null>(null);

  // Compute display dimensions fitting viewport comfortably
  const [viewportSize, setViewportSize] = useState({ w: 960, h: 640 });

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const update = () => {
      setViewportSize({ w: el.clientWidth, h: el.clientHeight });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Reset pan and mask when switching active image
  useEffect(() => {
    setPan({ x: 0, y: 0 });
    setImgError(false);
    strokeCountRef.current = 0;
    onMaskChange(false, 0);
    const mc = maskCanvasRef.current;
    if (mc) {
      const ctx = mc.getContext('2d');
      ctx?.clearRect(0, 0, mc.width, mc.height);
    }
  }, [image?.id, image?.dataUrl, onMaskChange]);

  // Clear mask when parent triggers clear signal
  useEffect(() => {
    strokeCountRef.current = 0;
    onMaskChange(false, 0);
    const mc = maskCanvasRef.current;
    if (mc) {
      const ctx = mc.getContext('2d');
      ctx?.clearRect(0, 0, mc.width, mc.height);
    }
  }, [clearMaskSignal, onMaskChange]);

  // Sync mask canvas resolution with active image
  useEffect(() => {
    if (!image || !maskCanvasRef.current) return;
    const mc = maskCanvasRef.current;
    mc.width = image.width;
    mc.height = image.height;
    const ctx = mc.getContext('2d');
    ctx?.clearRect(0, 0, mc.width, mc.height);
    strokeCountRef.current = 0;
  }, [image?.id, image?.width, image?.height]);

  // Expose helper to export image + red brush overlay for Gemini inpainting
  useEffect(() => {
    maskExportRef.current = async () => {
      if (!image || !maskCanvasRef.current || strokeCountRef.current === 0) {
        return null;
      }
      const imgEl = await loadImageElement(image.dataUrl);
      const out = document.createElement('canvas');
      out.width = image.width;
      out.height = image.height;
      const ctx = out.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(imgEl, 0, 0, image.width, image.height);
      ctx.drawImage(maskCanvasRef.current, 0, 0, image.width, image.height);
      return out.toDataURL('image/png');
    };
    maskOnlyExportRef.current = () => {
      if (!image || !maskCanvasRef.current || strokeCountRef.current === 0) {
        return null;
      }
      return maskCanvasRef.current.toDataURL('image/png');
    };
  }, [image, maskExportRef, maskOnlyExportRef]);

  const baseScale = image
    ? Math.min(
        (viewportSize.w - 64) / Math.max(1, image.width),
        (viewportSize.h - 88) / Math.max(1, image.height),
        1
      )
    : 1;

  const displayW = image ? Math.max(1, Math.round(image.width * baseScale * zoom)) : 0;
  const displayH = image ? Math.max(1, Math.round(image.height * baseScale * zoom)) : 0;

  const handleFit = useCallback(() => {
    onZoomChange(1);
    setPan({ x: 0, y: 0 });
  }, [onZoomChange]);

  const handleActualPixels = useCallback(() => {
    if (!image) return;
    const exactZoom = Number((1 / Math.max(0.05, baseScale)).toFixed(2));
    onZoomChange(Math.min(8, Math.max(0.2, exactZoom)));
    setPan({ x: 0, y: 0 });
  }, [image, baseScale, onZoomChange]);

  // 滚轮缩放：原生非被动监听 + 以光标为中心缩放，不依赖事件冒泡路径与过期状态
  const stageRef = useRef<HTMLDivElement>(null);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const panRef = useRef(pan);
  panRef.current = pan;
  const hasImageRef = useRef(false);
  hasImageRef.current = !!image;

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheelNative = (e: WheelEvent) => {
      if (!hasImageRef.current) return;
      e.preventDefault();
      const stage = stageRef.current;
      const rect = (stage ?? el).getBoundingClientRect();
      // 光标相对舞台中心的位置；图片框以舞台中心为基准 + pan 偏移
      const px = e.clientX - (rect.left + rect.width / 2);
      const py = e.clientY - (rect.top + rect.height / 2);
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      const oldZoom = zoomRef.current;
      const nextZoom = Math.min(8, Math.max(0.15, oldZoom * factor));
      const ratio = nextZoom / oldZoom;
      const oldPan = panRef.current;
      // 保持光标下的图像点不动
      const nextPan = {
        x: px - (px - oldPan.x) * ratio,
        y: py - (py - oldPan.y) * ratio,
      };
      zoomRef.current = nextZoom;
      panRef.current = nextPan;
      setPan(nextPan);
      onZoomChange(Number(nextZoom.toFixed(3)));
    };
    el.addEventListener('wheel', onWheelNative, { passive: false });
    return () => el.removeEventListener('wheel', onWheelNative);
  }, [onZoomChange]);

  // Panning handlers
  const handleStageMouseDown = (e: React.MouseEvent) => {
    if (tool !== 'pan' || isDraggingSplit || !image) return;
    if (e.button !== 0) return;
    setIsPanning(true);
    panStartRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
  };

  useEffect(() => {
    if (!isPanning) return;
    const onMove = (e: MouseEvent) => {
      setPan({
        x: panStartRef.current.panX + (e.clientX - panStartRef.current.x),
        y: panStartRef.current.panY + (e.clientY - panStartRef.current.y),
      });
    };
    const onUp = () => setIsPanning(false);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [isPanning]);

  // Mask Brush drawing handlers
  const getCanvasPoint = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const mc = maskCanvasRef.current;
    if (!mc) return null;
    const rect = mc.getBoundingClientRect();
    const scaleX = mc.width / Math.max(1, rect.width);
    const scaleY = mc.height / Math.max(1, rect.height);
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const paintMaskLine = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    const mc = maskCanvasRef.current;
    if (!mc || !image) return;
    const ctx = mc.getContext('2d');
    if (!ctx) return;
    const scaledBrush = Math.max(6, (brushSize / Math.max(1, displayW)) * image.width);
    ctx.strokeStyle = 'rgba(239, 68, 68, 0.72)';
    ctx.fillStyle = 'rgba(239, 68, 68, 0.72)';
    ctx.lineWidth = scaledBrush;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
  };

  const handleMaskMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (tool !== 'mask' || !image) return;
    e.stopPropagation();
    const pt = getCanvasPoint(e);
    if (!pt) return;
    isDrawingMaskRef.current = true;
    lastMaskPtRef.current = pt;
    paintMaskLine(pt, { x: pt.x + 0.1, y: pt.y + 0.1 });
  };

  const handleMaskMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!isDrawingMaskRef.current || !lastMaskPtRef.current) return;
    const pt = getCanvasPoint(e);
    if (!pt) return;
    paintMaskLine(lastMaskPtRef.current, pt);
    lastMaskPtRef.current = pt;
  };

  const finishMaskStroke = () => {
    if (!isDrawingMaskRef.current) return;
    isDrawingMaskRef.current = false;
    lastMaskPtRef.current = null;
    strokeCountRef.current += 1;
    onMaskChange(true, strokeCountRef.current);
  };

  // Crop dragging logic
  const startCropDrag = (handle: DragHandle, e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    cropDragRef.current = {
      handle,
      startX: e.clientX,
      startY: e.clientY,
      startRect: { ...cropRect },
      stageW: Math.max(1, displayW),
      stageH: Math.max(1, displayH),
    };

    const onMove = (ev: MouseEvent) => {
      const drag = cropDragRef.current;
      if (!drag) return;
      const dx = (ev.clientX - drag.startX) / drag.stageW;
      const dy = (ev.clientY - drag.startY) / drag.stageH;
      const r = { ...drag.startRect };
      const minSize = 0.08;

      if (drag.handle === 'move') {
        r.x = Math.min(1 - r.w, Math.max(0, r.x + dx));
        r.y = Math.min(1 - r.h, Math.max(0, r.y + dy));
      } else {
        if (drag.handle.includes('e')) {
          r.w = Math.min(1 - r.x, Math.max(minSize, r.w + dx));
        }
        if (drag.handle.includes('s')) {
          r.h = Math.min(1 - r.y, Math.max(minSize, r.h + dy));
        }
        if (drag.handle.includes('w')) {
          const nextX = Math.min(r.x + r.w - minSize, Math.max(0, r.x + dx));
          r.w = r.w + (r.x - nextX);
          r.x = nextX;
        }
        if (drag.handle.includes('n')) {
          const nextY = Math.min(r.y + r.h - minSize, Math.max(0, r.y + dy));
          r.h = r.h + (r.y - nextY);
          r.y = nextY;
        }
        if (cropAspect && image) {
          const imgRatio = image.width / Math.max(1, image.height);
          const targetNormH = (r.w * imgRatio) / cropAspect;
          if (r.y + targetNormH <= 1 && targetNormH >= minSize) {
            r.h = targetNormH;
          } else {
            r.h = Math.min(1 - r.y, Math.max(minSize, r.h));
            r.w = Math.min(1 - r.x, (r.h * cropAspect) / imgRatio);
          }
        }
      }
      onCropRectChange(r);
    };

    const onUp = () => {
      cropDragRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  // Drag & Drop local files
  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onFilesDrop(e.dataTransfer.files);
    }
  };

  const cssFilter = buildCssFilter(adjustments);
  const actualPercent = Math.round(baseScale * zoom * 100);

  return (
    <div
      ref={viewportRef}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={handleDrop}
      className="relative flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden bg-zinc-100 dark:bg-[#090B0E] select-none"
    >
      {/* Top Floating Action Bar inside Canvas (Undo/Redo, Zoom, Compare, Checkerboard) */}
      <div className="flex items-center justify-between gap-3 px-4 py-2 border-b border-zinc-200 dark:border-zinc-800/90 bg-white/90 dark:bg-[#101318]/90 backdrop-blur-sm z-20 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo || isAiProcessing}
            title="撤销 (Ctrl+Z)"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-35 disabled:pointer-events-none transition-colors whitespace-nowrap shrink-0"
          >
            <Undo2 className="w-3.5 h-3.5" />
            <span>撤销</span>
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo || isAiProcessing}
            title="重做 (Ctrl+Y)"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-35 disabled:pointer-events-none transition-colors whitespace-nowrap shrink-0"
          >
            <Redo2 className="w-3.5 h-3.5" />
            <span>重做</span>
          </button>

          {image && (
            <div className="hidden lg:flex items-center gap-2 ml-3 pl-3 border-l border-zinc-200 dark:border-zinc-800 text-xs text-zinc-500 dark:text-zinc-400 truncate">
              <span className="font-medium text-zinc-800 dark:text-zinc-200 truncate max-w-[200px]">
                {image.name}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {image.width} × {image.height}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{image.dpi} DPI</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{formatBytes(image.originalSizeBytes)}</span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {tool === 'mask' && maskStrokesCount > 0 && (
            <button
              type="button"
              onClick={() => {
                const mc = maskCanvasRef.current;
                mc?.getContext('2d')?.clearRect(0, 0, mc.width, mc.height);
                strokeCountRef.current = 0;
                onMaskChange(false, 0);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-500/10 transition-colors whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>清除涂抹</span>
            </button>
          )}

          <button
            type="button"
            onClick={onToggleCompare}
            disabled={!image}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              compareMode
                ? 'bg-blue-600 text-white'
                : 'text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
            }`}
          >
            <Columns2 className="w-3.5 h-3.5" />
            <span>原图对比</span>
          </button>

          <button
            type="button"
            onClick={onToggleCheckerboard}
            title="切换透明通道棋盘格背景"
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              showCheckerboard
                ? 'bg-zinc-200 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100'
                : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800'
            }`}
          >
            <Grid2x2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">透明网格</span>
          </button>

          <div className="flex items-center gap-0.5 ml-1 pl-2 border-l border-zinc-200 dark:border-zinc-800">
            <button
              type="button"
              onClick={() => onZoomChange(Math.max(0.15, Number((zoom * 0.85).toFixed(2))))}
              aria-label="缩小画布"
              className="p-1.5 rounded text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="w-12 text-center text-xs font-mono tabular-nums text-zinc-700 dark:text-zinc-300">
              {actualPercent}%
            </span>
            <button
              type="button"
              onClick={() => onZoomChange(Math.min(8, Number((zoom * 1.18).toFixed(2))))}
              aria-label="放大画布"
              className="p-1.5 rounded text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleFit}
              title="适应窗口"
              className="px-2 py-1 rounded text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleActualPixels}
              title="1:1 原始像素"
              className="px-2 py-1 rounded text-xs font-mono tabular-nums text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0"
            >
              1:1
            </button>
          </div>
        </div>
      </div>

      {/* Main GPU Stage */}
      <div
        ref={stageRef}
        onMouseDown={handleStageMouseDown}
        className={`relative flex-1 flex items-center justify-center overflow-hidden ${
          showCheckerboard
            ? isDark
              ? 'checkerboard-dark'
              : 'checkerboard-light'
            : 'bg-zinc-100 dark:bg-[#090B0E]'
        } ${
          tool === 'pan' ? (isPanning ? 'cursor-grabbing' : 'cursor-grab') : ''
        } ${tool === 'mask' ? 'cursor-crosshair' : ''}`}
      >
        {!image ? (
          <div className="flex flex-col items-center justify-center text-center max-w-md px-6">
            <div className="w-14 h-14 rounded-xl border border-zinc-300 dark:border-zinc-700 flex items-center justify-center mb-4 text-zinc-500">
              <FolderOpen className="w-6 h-6" />
            </div>
            <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100 mb-2">
              拖拽本地图片到此处，或点击导入
            </h2>
            <p className="text-sm text-zinc-500 dark:text-zinc-400 mb-5 leading-relaxed">
              支持 PNG、JPG、WebP、GIF、BMP、SVG、AVIF、ICO 等常见图片格式，纯本地高速渲染。
            </p>
            <button
              type="button"
              onClick={onOpenFilePicker}
              className="px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium transition-colors"
            >
              打开本地图片
            </button>
          </div>
        ) : (
          <div
            style={{
              width: `${displayW}px`,
              height: `${displayH}px`,
              transform: `translate3d(${pan.x}px, ${pan.y}px, 0)`,
            }}
            className={`relative shrink-0 shadow-2xl transition-shadow ${
              showCheckerboard
                ? isDark
                  ? 'checkerboard-dark'
                  : 'checkerboard-light'
                : 'bg-zinc-900'
            } ring-1 ring-black/15 dark:ring-white/10`}
          >
            {imgError ? (
              <div className="w-full h-full flex flex-col items-center justify-center bg-zinc-900 text-zinc-400 p-6 text-center">
                <RotateCcw className="w-6 h-6 mb-2" />
                <span className="text-sm font-medium">{image.name}</span>
                <span className="text-xs text-zinc-500 mt-1">图片预览加载失败，请重新导入</span>
              </div>
            ) : (
              <>
                {/* Active Edited Image */}
                <img
                  src={image.dataUrl}
                  alt={image.name}
                  referrerPolicy="no-referrer"
                  draggable={false}
                  onError={() => setImgError(true)}
                  style={{ filter: cssFilter }}
                  className="w-full h-full object-contain block pointer-events-none"
                />

                {/* Vignette Live Preview */}
                {adjustments.vignette > 0 && (
                  <div
                    className="absolute inset-0 pointer-events-none"
                    style={{
                      background: `radial-gradient(circle, rgba(0,0,0,0) 35%, rgba(0,0,0,${(
                        adjustments.vignette / 115
                      ).toFixed(3)}) 100%)`,
                    }}
                  />
                )}

                {/* Before/After Split Comparison Overlay */}
                {compareMode && (
                  <>
                    <div
                      className="absolute inset-0 overflow-hidden pointer-events-none"
                      style={{ clipPath: `inset(0 ${100 - compareSplit}% 0 0)` }}
                    >
                      <img
                        src={image.originalDataUrl}
                        alt={`${image.name} 原始图`}
                        referrerPolicy="no-referrer"
                        draggable={false}
                        className="w-full h-full object-contain block"
                      />
                    </div>
                    <div
                      style={{ left: `${compareSplit}%` }}
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        setIsDraggingSplit(true);
                        const stageRect = e.currentTarget.parentElement?.getBoundingClientRect();
                        if (!stageRect) return;
                        const onMove = (ev: MouseEvent) => {
                          const pct = ((ev.clientX - stageRect.left) / stageRect.width) * 100;
                          setCompareSplit(Math.min(98, Math.max(2, pct)));
                        };
                        const onUp = () => {
                          setIsDraggingSplit(false);
                          window.removeEventListener('mousemove', onMove);
                          window.removeEventListener('mouseup', onUp);
                        };
                        window.addEventListener('mousemove', onMove);
                        window.addEventListener('mouseup', onUp);
                      }}
                      className="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_12px_rgba(0,0,0,0.8)] cursor-ew-resize z-30"
                    >
                      <div className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-white text-zinc-900 shadow-lg flex items-center justify-center text-[10px] font-bold">
                        ↔
                      </div>
                    </div>
                    <div className="absolute top-3 left-3 px-2 py-1 rounded bg-black/70 text-white text-[11px] font-medium pointer-events-none z-20">
                      原图
                    </div>
                    <div className="absolute top-3 right-3 px-2 py-1 rounded bg-blue-600/90 text-white text-[11px] font-medium pointer-events-none z-20">
                      编辑后
                    </div>
                  </>
                )}

                {/* AI Watermark / Object Removal Mask Brush Canvas */}
                <canvas
                  ref={maskCanvasRef}
                  onMouseDown={handleMaskMouseDown}
                  onMouseMove={handleMaskMouseMove}
                  onMouseUp={finishMaskStroke}
                  onMouseLeave={finishMaskStroke}
                  className={`absolute inset-0 w-full h-full z-20 ${
                    tool === 'mask' ? 'pointer-events-auto' : 'pointer-events-none'
                  }`}
                />

                {/* Interactive Crop Overlay */}
                {tool === 'crop' && (
                  <div className="absolute inset-0 z-30">
                    {/* Dimmed outside regions */}
                    <div
                      className="absolute inset-x-0 top-0 bg-black/55 pointer-events-none"
                      style={{ height: `${cropRect.y * 100}%` }}
                    />
                    <div
                      className="absolute inset-x-0 bottom-0 bg-black/55 pointer-events-none"
                      style={{ height: `${(1 - cropRect.y - cropRect.h) * 100}%` }}
                    />
                    <div
                      className="absolute left-0 bg-black/55 pointer-events-none"
                      style={{
                        top: `${cropRect.y * 100}%`,
                        height: `${cropRect.h * 100}%`,
                        width: `${cropRect.x * 100}%`,
                      }}
                    />
                    <div
                      className="absolute right-0 bg-black/55 pointer-events-none"
                      style={{
                        top: `${cropRect.y * 100}%`,
                        height: `${cropRect.h * 100}%`,
                        width: `${(1 - cropRect.x - cropRect.w) * 100}%`,
                      }}
                    />

                    {/* Active Crop Frame */}
                    <div
                      onMouseDown={(e) => startCropDrag('move', e)}
                      style={{
                        left: `${cropRect.x * 100}%`,
                        top: `${cropRect.y * 100}%`,
                        width: `${cropRect.w * 100}%`,
                        height: `${cropRect.h * 100}%`,
                      }}
                      className="absolute border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.4)] cursor-move"
                    >
                      {/* Rule of Thirds Grid */}
                      <div className="absolute inset-0 grid grid-cols-3 grid-rows-3 pointer-events-none">
                        <div className="border-r border-b border-white/35" />
                        <div className="border-r border-b border-white/35" />
                        <div className="border-b border-white/35" />
                        <div className="border-r border-b border-white/35" />
                        <div className="border-r border-b border-white/35" />
                        <div className="border-b border-white/35" />
                        <div className="border-r border-white/35" />
                        <div className="border-r border-white/35" />
                        <div />
                      </div>

                      {/* Corner Resize Handles */}
                      {(['nw', 'ne', 'sw', 'se'] as DragHandle[]).map((corner) => (
                        <div
                          key={corner}
                          onMouseDown={(e) => startCropDrag(corner, e)}
                          className={`absolute w-3.5 h-3.5 bg-white border-2 border-blue-600 rounded-sm ${
                            corner === 'nw'
                              ? '-top-1.5 -left-1.5 cursor-nwse-resize'
                              : corner === 'ne'
                                ? '-top-1.5 -right-1.5 cursor-nesw-resize'
                                : corner === 'sw'
                                  ? '-bottom-1.5 -left-1.5 cursor-nesw-resize'
                                  : '-bottom-1.5 -right-1.5 cursor-nwse-resize'
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* Floating Contextual Banner for Active Modes */}
        {tool === 'crop' && image && (
          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex items-center gap-3 px-4 py-2 rounded-lg bg-zinc-900/95 text-white border border-zinc-700 shadow-xl z-40">
            <span className="text-xs font-mono tabular-nums text-zinc-300">
              裁剪区域：{Math.round(cropRect.w * image.width)} × {Math.round(cropRect.h * image.height)} px
            </span>
            <button
              type="button"
              onClick={onApplyCrop}
              className="inline-flex items-center gap-1 px-3 py-1 rounded bg-blue-600 hover:bg-blue-500 text-xs font-medium transition-colors whitespace-nowrap"
            >
              <Check className="w-3.5 h-3.5" />
              确认裁剪
            </button>
            <button
              type="button"
              onClick={onCancelCrop}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-200 transition-colors whitespace-nowrap"
            >
              <X className="w-3.5 h-3.5" />
              取消
            </button>
          </div>
        )}


        {/* AI Processing Overlay */}
        {isAiProcessing && (
          <div className="absolute inset-0 bg-black/55 backdrop-blur-[2px] flex items-center justify-center z-50">
            <div className="flex flex-col items-center px-7 py-5 rounded-xl bg-zinc-950/95 border border-zinc-800 text-center max-w-sm shadow-2xl">
              <Loader2 className="w-7 h-7 text-blue-400 animate-spin mb-3" />
              <p className="text-sm font-medium text-zinc-100">{aiStatusText || '正在调用 AI 模型处理图像...'}</p>
              <p className="text-xs text-zinc-400 mt-1">
                处理完成后将自动写入历史记录，并可随时对比原图
              </p>
            </div>
          </div>
        )}

        {/* Drag Over Drop Overlay */}
        {isDragOver && (
          <div className="absolute inset-4 rounded-xl border-2 border-dashed border-blue-500 bg-blue-500/10 backdrop-blur-xs flex items-center justify-center z-50 pointer-events-none">
            <div className="px-6 py-4 rounded-lg bg-zinc-950/90 text-white text-sm font-medium">
              松开鼠标即可导入本地图片到工作台
            </div>
          </div>
        )}
      </div>
        {tool === 'mask' && image && !isAiProcessing && (
          <div className="mx-auto mt-1 mb-2 flex w-fit items-center gap-2.5 px-4 py-2 rounded-lg bg-zinc-900/95 text-zinc-100 border border-zinc-700 shadow-xl text-xs shrink-0">
            <Eraser className="w-3.5 h-3.5 text-red-400 shrink-0" />
            <span>按住鼠标左键在图上涂抹水印或杂物，随后点击右侧「执行去水印」</span>
          </div>
        )}
    </div>
  );
}
