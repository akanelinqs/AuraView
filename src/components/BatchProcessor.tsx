import { useState } from 'react';
import { Check, Download, FolderPlus, Loader2, PackageCheck, Trash2 } from 'lucide-react';
import type { ExportFormat, StudioImage } from '../types/editor';
import { DEFAULT_ADJUSTMENTS } from '../types/editor';
import {
  buildZipArchive,
  exportCanvasToBlob,
  formatBytes,
  renderAdjustedImage,
  stripExtension,
  triggerBlobDownload,
} from '../utils/imageEngine';

interface BatchProcessorProps {
  images: StudioImage[];
  onAddFiles: (files: FileList) => void;
  onRemoveImage: (id: string) => void;
}

interface BatchResultItem {
  id: string;
  outName: string;
  outWidth: number;
  outHeight: number;
  outBytes: number;
  originalBytes: number;
}

export function BatchProcessor({ images, onAddFiles, onRemoveImage }: BatchProcessorProps) {
  // 队列默认为空；新加入的文件默认勾选，这里只记录被取消勾选的文件
  const [excludedIds, setExcludedIds] = useState<Set<string>>(() => new Set());
  const selectedIds = new Set(images.filter((img) => !excludedIds.has(img.id)).map((img) => img.id));
  const [previewImg, setPreviewImg] = useState<StudioImage | null>(null);
  const [format, setFormat] = useState<ExportFormat>('webp');
  const [quality, setQuality] = useState(86);
  const [dpi, setDpi] = useState(96);
  const [resizeMode, setResizeMode] = useState<'keep' | 'maxEdge' | 'percent'>('keep');
  const [maxEdge, setMaxEdge] = useState(1920);
  const [scalePercent, setScalePercent] = useState(75);
  const [suffix, setSuffix] = useState('_converted');

  const [isRunning, setIsRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [results, setResults] = useState<BatchResultItem[]>([]);

  const toggleSelect = (id: string) => {
    setExcludedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAll = () => {
    if (images.length > 0 && selectedIds.size === images.length) {
      setExcludedIds(new Set(images.map((i) => i.id)));
    } else {
      setExcludedIds(new Set());
    }
  };

  const activeSelection = images.filter((img) => selectedIds.has(img.id));

  const runBatchExport = async () => {
    if (activeSelection.length === 0) return;
    setIsRunning(true);
    setProgress(0);
    setResults([]);

    const zipFiles: Array<{ name: string; data: Uint8Array }> = [];
    const batchResults: BatchResultItem[] = [];

    for (let i = 0; i < activeSelection.length; i++) {
      const item = activeSelection[i];
      let targetWidth = item.width;
      let targetHeight = item.height;

      if (resizeMode === 'maxEdge') {
        const longest = Math.max(item.width, item.height);
        if (longest > maxEdge) {
          const factor = maxEdge / longest;
          targetWidth = Math.max(1, Math.round(item.width * factor));
          targetHeight = Math.max(1, Math.round(item.height * factor));
        }
      } else if (resizeMode === 'percent') {
        const factor = scalePercent / 100;
        targetWidth = Math.max(1, Math.round(item.width * factor));
        targetHeight = Math.max(1, Math.round(item.height * factor));
      }

      const canvas = await renderAdjustedImage(item.dataUrl, DEFAULT_ADJUSTMENTS, {
        targetWidth,
        targetHeight,
      });
      const { blob, actualFormat } = await exportCanvasToBlob(
        canvas,
        format,
        quality / 100,
        dpi
      );
      const outName = `${stripExtension(item.name)}${suffix}.${actualFormat}`;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      zipFiles.push({ name: outName, data: bytes });

      batchResults.push({
        id: item.id,
        outName,
        outWidth: targetWidth,
        outHeight: targetHeight,
        outBytes: blob.size,
        originalBytes: item.originalSizeBytes,
      });

      setProgress(Math.round(((i + 1) / activeSelection.length) * 100));
    }

    setResults(batchResults);
    setIsRunning(false);

    if (zipFiles.length === 1) {
      triggerBlobDownload(
        new Blob([zipFiles[0].data.buffer as ArrayBuffer]),
        zipFiles[0].name
      );
    } else if (zipFiles.length > 1) {
      const zipBlob = buildZipArchive(zipFiles);
      triggerBlobDownload(zipBlob, `AuraView_Batch_${Date.now()}.zip`);
    }
  };

  return (
    <>
    {previewImg && (
      <div
        onClick={() => setPreviewImg(null)}
        className="fixed inset-0 z-[60] bg-black/80 flex items-center justify-center p-6 cursor-zoom-out"
      >
        <img
          src={previewImg.dataUrl}
          alt={previewImg.name}
          className="max-w-full max-h-full object-contain rounded-lg shadow-2xl"
        />
      </div>
    )}
    <div className="flex-1 overflow-y-auto bg-zinc-50 dark:bg-[#0B0D10]">
      <div className="max-w-[1200px] mx-auto px-6 py-8">
        <div className="flex flex-wrap items-end justify-between gap-4 pb-6 border-b border-zinc-200 dark:border-zinc-800">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
              批量格式转换与尺寸处理
            </h1>
            <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-1">
              一次性调整多张图片的格式、像素尺寸、压缩质量与物理 DPI，纯本地零上传高速打包导出。
            </p>
          </div>
          <label className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#141820] text-xs font-medium text-zinc-800 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer transition-colors whitespace-nowrap">
            <FolderPlus className="w-4 h-4" />
            <span>追加本地图片</span>
            <input
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) {
                  onAddFiles(e.target.files);
                  e.target.value = '';
                }
              }}
            />
          </label>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 pt-6">
          {/* Left 8 cols: Image Queue Table */}
          <div className="lg:col-span-8 space-y-3">
            <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
              <button
                type="button"
                onClick={selectAll}
                className="font-medium text-blue-600 dark:text-blue-400 hover:underline"
              >
                {selectedIds.size === images.length ? '取消全选' : '全选队列'}
              </button>
              <span className="font-mono tabular-nums">
                已勾选 {activeSelection.length} / {images.length} 张图片
              </span>
            </div>

            <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101318] overflow-hidden">
              {images.length === 0 ? (
                <div className="py-16 text-center text-sm text-zinc-500">
                  暂无待处理图片，请点击右上角追加本地图片。
                </div>
              ) : (
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-zinc-200 dark:border-zinc-800 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                      <th className="py-2.5 pl-4 w-10">选定</th>
                      <th className="py-2.5 px-3">图片文件</th>
                      <th className="py-2.5 px-3 text-right">原始尺寸</th>
                      <th className="py-2.5 px-3 text-right">原体积</th>
                      <th className="py-2.5 pr-4 text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800/70 text-xs">
                    {images.map((img) => {
                      const checked = selectedIds.has(img.id);
                      const done = results.find((r) => r.id === img.id);
                      return (
                        <tr
                          key={img.id}
                          onClick={() => toggleSelect(img.id)}
                          className={`cursor-pointer transition-colors ${
                            checked
                              ? 'bg-blue-500/[0.04] dark:bg-blue-500/[0.07]'
                              : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/40'
                          }`}
                        >
                          <td className="py-2.5 pl-4">
                            <span
                              className={`inline-flex items-center justify-center w-4 h-4 rounded border ${
                                checked
                                  ? 'bg-blue-600 border-blue-600 text-white'
                                  : 'border-zinc-300 dark:border-zinc-700'
                              }`}
                            >
                              {checked && <Check className="w-3 h-3" />}
                            </span>
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="flex items-center gap-3">
                              <img
                                src={img.dataUrl}
                                alt={img.name}
                                referrerPolicy="no-referrer"
                                title="点击放大"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setPreviewImg(img);
                                }}
                                className="w-10 h-10 rounded object-cover border border-zinc-200 dark:border-zinc-800 shrink-0 cursor-zoom-in hover:ring-2 hover:ring-blue-500/60"
                              />
                              <div className="min-w-0">
                                <div className="font-medium text-zinc-900 dark:text-zinc-100 truncate max-w-[220px]">
                                  {img.name}
                                </div>
                                <div className="text-[11px] text-zinc-500 font-mono tabular-nums">
                                  {done ? (
                                    <span className="text-emerald-600 dark:text-emerald-400">
                                      已转换 → {done.outName} ({formatBytes(done.outBytes)})
                                    </span>
                                  ) : (
                                    `${img.originalFormat} · ${img.dpi} DPI`
                                  )}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-zinc-600 dark:text-zinc-400">
                            {img.width} × {img.height}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-zinc-600 dark:text-zinc-400">
                            {formatBytes(img.originalSizeBytes)}
                          </td>
                          <td
                            className="py-2.5 pr-4 text-right"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() => onRemoveImage(img.id)}
                              aria-label={`移除 ${img.name}`}
                              className="p-1.5 rounded text-zinc-400 hover:text-red-500 hover:bg-red-500/10 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          {/* Right 4 cols: Unified Batch Settings */}
          <div className="lg:col-span-4 space-y-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101318] p-5 h-fit">
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              统一输出规则
            </h2>

            <div className="space-y-2">
              <label className="block text-xs text-zinc-500 dark:text-zinc-400">目标格式</label>
              <div className="grid grid-cols-3 gap-1.5">
                {(['png', 'jpeg', 'webp', 'avif', 'bmp', 'ico'] as ExportFormat[]).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setFormat(f)}
                    className={`py-1.5 rounded-md border text-xs font-mono uppercase transition-colors ${
                      format === f
                        ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                        : 'border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>

            {(format === 'jpeg' || format === 'webp' || format === 'avif') && (
              <div>
                <div className="flex justify-between text-xs mb-1.5">
                  <span className="text-zinc-500 dark:text-zinc-400">压缩质量</span>
                  <span className="font-mono tabular-nums text-zinc-800 dark:text-zinc-200">
                    {quality}%
                  </span>
                </div>
                <input
                  type="range"
                  min={25}
                  max={100}
                  value={quality}
                  onChange={(e) => setQuality(Number(e.target.value))}
                  className="w-full studio-slider"
                />
              </div>
            )}

            <div className="space-y-2">
              <label className="block text-xs text-zinc-500 dark:text-zinc-400">尺寸缩放策略</label>
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  { id: 'keep', label: '保持原样' },
                  { id: 'maxEdge', label: '限制长边' },
                  { id: 'percent', label: '等比缩放' },
                ].map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setResizeMode(m.id as 'keep' | 'maxEdge' | 'percent')}
                    className={`py-1.5 rounded-md border text-xs transition-colors ${
                      resizeMode === m.id
                        ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                        : 'border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {resizeMode === 'maxEdge' && (
                <div className="flex items-center gap-2 pt-1">
                  <span className="text-xs text-zinc-500 whitespace-nowrap">最大边长</span>
                  <input
                    type="number"
                    min={64}
                    max={8192}
                    value={maxEdge}
                    onChange={(e) => setMaxEdge(Number(e.target.value) || 1920)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#0B0D10] text-xs font-mono tabular-nums"
                  />
                  <span className="text-xs font-mono text-zinc-500">px</span>
                </div>
              )}

              {resizeMode === 'percent' && (
                <div className="pt-1">
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-zinc-500">缩放比例</span>
                    <span className="font-mono tabular-nums">{scalePercent}%</span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={200}
                    step={5}
                    value={scalePercent}
                    onChange={(e) => setScalePercent(Number(e.target.value))}
                    className="w-full studio-slider"
                  />
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">
                  目标 DPI
                </label>
                <select
                  value={dpi}
                  onChange={(e) => setDpi(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#0B0D10] text-xs font-mono"
                >
                  {[72, 96, 150, 300, 600].map((v) => (
                    <option key={v} value={v}>
                      {v} DPI
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">
                  文件名后缀
                </label>
                <input
                  type="text"
                  value={suffix}
                  onChange={(e) => setSuffix(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#0B0D10] text-xs font-mono"
                />
              </div>
            </div>

            <button
              type="button"
              disabled={activeSelection.length === 0 || isRunning}
              onClick={runBatchExport}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-45 disabled:pointer-events-none text-white text-sm font-medium transition-colors"
            >
              {isRunning ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span className="font-mono tabular-nums">转换打包中 {progress}%</span>
                </>
              ) : (
                <>
                  <Download className="w-4 h-4" />
                  <span>
                    批量转换并下载 ({activeSelection.length} 张)
                  </span>
                </>
              )}
            </button>

            {results.length > 0 && !isRunning && (
              <div className="flex items-center gap-2 pt-2 text-xs text-emerald-600 dark:text-emerald-400">
                <PackageCheck className="w-4 h-4 shrink-0" />
                <span>
                  已完成 {results.length} 张图片转换并触发本地下载
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
    </>
  );
}
