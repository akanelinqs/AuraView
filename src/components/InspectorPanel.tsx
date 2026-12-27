import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  Crop,
  Download,
  Eraser,
  FlipHorizontal2,
  FlipVertical2,
  History,
  Languages,
  Lock,
  PaintBucket,
  RotateCcw,
  RotateCw,
  Scissors,
  SlidersHorizontal,
  Sparkles,
  Unlock,
  Wand2,
  Zap,
} from 'lucide-react';
import type {
  AiOperation,
  CanvasTool,
  CutoutBgOption,
  EngineMode,
  ExportFormat,
  HdResolution,
  HistogramData,
  ImageAdjustments,
  InspectorTab,
  QualityTier,
  StudioImage,
} from '../types/editor';
import { DEFAULT_ADJUSTMENTS } from '../types/editor';
import {
  exportCanvasToBlob,
  formatBytes,
  isAdjustmentsDirty,
  renderAdjustedImage,
} from '../utils/imageEngine';
import { HistogramChart } from './HistogramChart';
import type { LocalOnnxModelQuality } from '../utils/localOnnxEngine';
import { isTauriRuntime } from '../bridge/nativeBridge';

/** 桌面版使用 Rust 原生引擎（BiRefNet / LaMa），界面文案据此区分 */
const NATIVE_DESKTOP = isTauriRuntime();

/** 翻译目标语言：界面显示中文名，发送给模型的是英文名 */
const TARGET_LANGS: { value: string; label: string }[] = [
  { value: '简体中文', label: '简体中文' },
  { value: 'English', label: '英语' },
  { value: 'Malay', label: '马来语' },
  { value: 'Thai', label: '泰语' },
  { value: 'Vietnamese', label: '越南语' },
  { value: 'Brazilian Portuguese', label: '葡语（巴西）' },
];
const targetLangLabel = (value: string) => TARGET_LANGS.find((l) => l.value === value)?.label ?? value;

interface InspectorPanelProps {
  image: StudioImage | null;
  activeTab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  tool: CanvasTool;
  onToolChange: (tool: CanvasTool) => void;
  adjustments: ImageAdjustments;
  onAdjustmentsChange: (adj: ImageAdjustments) => void;
  onCommitAdjustments: () => void;
  onRotate: (deg: number) => void;
  onFlip: (dir: 'h' | 'v') => void;
  cropAspect: number | null;
  onCropAspectChange: (ratio: number | null) => void;
  brushSize: number;
  onBrushSizeChange: (size: number) => void;
  hasMask: boolean;
  onClearMask: () => void;
  onRunAiEdit: (params: {
    operation: AiOperation;
    engine: EngineMode;
    prompt: string;
    targetLang: string;
    cutoutBg: CutoutBgOption;
    customBgHex: string;
    localOnnxModel: LocalOnnxModelQuality;
    qualityTier: QualityTier;
    resolution: HdResolution;
    useMask: boolean;
    chromaTolerance: number;
  }) => Promise<void>;
  isAiProcessing: boolean;
  aiError: string | null;
  aiSuccessNote: string | null;
  onApplyResizeDpi: (width: number, height: number, dpi: number) => Promise<void>;
  onExportCurrent: (opts: {
    width: number;
    height: number;
    dpi: number;
    format: ExportFormat;
    quality: number;
  }) => Promise<void>;
  histogram: HistogramData | null;
  onJumpHistory: (index: number) => void;
  isDark: boolean;
}

const REDRAW_PRESETS = [
  { label: '暖金黄昏', prompt: '将画面光影重绘为电影级金色黄昏逆光效果，保留主体结构与细节' },
  { label: '日系胶片', prompt: '转换为富士 Pro 400H 日系清透胶片质感，柔和微青高光与细腻颗粒' },
  { label: '赛博夜景', prompt: '重绘为雨夜赛博朋克都市霓虹氛围，地面增加真实湿润倒影' },
  { label: '水墨国风', prompt: '重绘为现代写意水墨国风插画风格，留白克制、笔触细腻' },
  { label: '商业棚拍', prompt: '优化为高端商业广告棚拍布光，提升金属与材质反光质感' },
  { label: '黑白徕卡', prompt: '转换为高反差黑白徕卡 Monochrom 纪实摄影风格，保留丰富暗部层次' },
];

const COLOR_PRESETS: Array<{ label: string; values: ImageAdjustments }> = [
  { label: '默认还原', values: DEFAULT_ADJUSTMENTS },
  {
    label: '通透明亮',
    values: { ...DEFAULT_ADJUSTMENTS, brightness: 8, contrast: 12, saturation: 10, sharpen: 18 },
  },
  {
    label: '暖调胶片',
    values: { ...DEFAULT_ADJUSTMENTS, contrast: 10, saturation: -8, warmth: 24, vignette: 22 },
  },
  {
    label: '黑白纪实',
    values: { ...DEFAULT_ADJUSTMENTS, contrast: 24, grayscale: 100, sharpen: 25, vignette: 28 },
  },
];

const SIZE_PRESETS = [
  { label: '原图', w: 0, h: 0 },
  { label: '4K UHD', w: 3840, h: 2160 },
  { label: '2K QHD', w: 2560, h: 1440 },
  { label: '1080P', w: 1920, h: 1080 },
  { label: '电商 800', w: 800, h: 800 },
  { label: '一寸照', w: 295, h: 413 },
];

export function InspectorPanel({
  image,
  activeTab,
  onTabChange,
  tool,
  onToolChange,
  adjustments,
  onAdjustmentsChange,
  onCommitAdjustments,
  onRotate,
  onFlip,
  cropAspect,
  onCropAspectChange,
  brushSize,
  onBrushSizeChange,
  hasMask,
  onClearMask,
  onRunAiEdit,
  isAiProcessing,
  aiError,
  aiSuccessNote,
  onApplyResizeDpi,
  onExportCurrent,
  histogram,
  onJumpHistory,
  isDark,
}: InspectorPanelProps) {
  // AI / Local Smart Edit state
  const [aiOp, setAiOp] = useState<AiOperation>('cutout');
  const [engineMode, setEngineMode] = useState<EngineMode>('local');
  const [cutoutBg, setCutoutBg] = useState<CutoutBgOption>('transparent');
  const [customBgHex, setCustomBgHex] = useState('#2563EB');
  const [localOnnxModel, setLocalOnnxModel] = useState<LocalOnnxModelQuality>('isnet_quint8');
  const [chromaTolerance, setChromaTolerance] = useState(58);
  const [targetLang, setTargetLang] = useState('简体中文');
  const [watermarkMode, setWatermarkMode] = useState<'auto' | 'brush'>('brush');
  const [aiPrompt, setAiPrompt] = useState('');
  const [qualityTier, setQualityTier] = useState<QualityTier>('fast');
  const [hdResolution, setHdResolution] = useState<HdResolution>('2K');

  const supportsLocal = aiOp === 'cutout' || aiOp === 'recolor' || aiOp === 'watermark';
  const effectiveEngine: EngineMode = supportsLocal ? engineMode : 'cloud';

  // Resize & Export state
  const [outW, setOutW] = useState(1920);
  const [outH, setOutH] = useState(1080);
  const [lockRatio, setLockRatio] = useState(true);
  const [dpi, setDpi] = useState(96);
  const [exportFormat, setExportFormat] = useState<ExportFormat>('png');
  const [quality, setQuality] = useState(90);
  const [estimatedBytes, setEstimatedBytes] = useState<number | null>(null);
  const [isEstimating, setIsEstimating] = useState(false);

  // Sync dimensions when image changes
  useEffect(() => {
    if (!image) return;
    setOutW(image.width);
    setOutH(image.height);
    setDpi(image.dpi);
  }, [image?.id, image?.width, image?.height, image?.dpi]);

  // Switch canvas brush automatically when user selects local watermark or cloud brush watermark removal
  useEffect(() => {
    const needBrush =
      activeTab === 'ai' &&
      aiOp === 'watermark' &&
      (effectiveEngine === 'local' || watermarkMode === 'brush');
    if (needBrush) {
      onToolChange('mask');
    } else if (tool === 'mask') {
      onToolChange('pan');
    }
  }, [activeTab, aiOp, effectiveEngine, watermarkMode, onToolChange, tool]);

  // Live debounced output file size estimation when on Export tab
  useEffect(() => {
    if (!image || activeTab !== 'export') return;
    let cancelled = false;
    setIsEstimating(true);
    const timer = setTimeout(async () => {
      try {
        const canvas = await renderAdjustedImage(image.dataUrl, adjustments, {
          targetWidth: Math.min(4096, Math.max(16, outW)),
          targetHeight: Math.min(4096, Math.max(16, outH)),
        });
        const { blob } = await exportCanvasToBlob(canvas, exportFormat, quality / 100, dpi);
        if (!cancelled) {
          setEstimatedBytes(blob.size);
          setIsEstimating(false);
        }
      } catch {
        if (!cancelled) {
          setEstimatedBytes(null);
          setIsEstimating(false);
        }
      }
    }, 280);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [image, activeTab, outW, outH, exportFormat, quality, dpi, adjustments]);

  const handleWidthInput = (nextW: number) => {
    const safeW = Math.max(1, Math.min(8192, nextW || 1));
    setOutW(safeW);
    if (lockRatio && image) {
      setOutH(Math.max(1, Math.round((safeW / image.width) * image.height)));
    }
  };

  const handleHeightInput = (nextH: number) => {
    const safeH = Math.max(1, Math.min(8192, nextH || 1));
    setOutH(safeH);
    if (lockRatio && image) {
      setOutW(Math.max(1, Math.round((safeH / image.height) * image.width)));
    }
  };

  const applyScalePct = (pct: number) => {
    if (!image) return;
    setOutW(Math.max(1, Math.round(image.width * pct)));
    setOutH(Math.max(1, Math.round(image.height * pct)));
  };

  const printWidthCm = ((outW / Math.max(1, dpi)) * 2.54).toFixed(1);
  const printHeightCm = ((outH / Math.max(1, dpi)) * 2.54).toFixed(1);
  const adjDirty = isAdjustmentsDirty(adjustments);

  const tabs: Array<{ id: InspectorTab; label: string }> = [
    { id: 'ai', label: '智能编辑' },
    { id: 'adjust', label: '调色裁剪' },
    { id: 'export', label: '尺寸格式' },
    { id: 'info', label: '信息历史' },
  ];

  const aiModes: Array<{ id: AiOperation; label: string; icon: typeof Scissors }> = [
    { id: 'cutout', label: '智能抠图', icon: Scissors },
    { id: 'recolor', label: '一键换底', icon: PaintBucket },
    { id: 'watermark', label: '去水印', icon: Eraser },
    { id: 'translate', label: '文字翻译', icon: Languages },
    { id: 'redraw', label: '提示词重绘', icon: Wand2 },
    { id: 'upscale', label: '画质增强', icon: Zap },
  ];

  return (
    <aside className="w-[324px] shrink-0 border-l border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101318] flex flex-col min-h-0">
      {/* Segmented Inspector Tabs */}
      <div className="p-2.5 border-b border-zinc-200 dark:border-zinc-800 shrink-0">
        <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-zinc-100 dark:bg-[#0B0D10]">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onTabChange(t.id)}
              className={`py-1.5 px-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                activeTab === t.id
                  ? 'bg-white dark:bg-[#1B202A] text-zinc-900 dark:text-zinc-100 shadow-xs'
                  : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Scrollable Inspector Content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {!image ? (
          <div className="py-12 text-center text-xs text-zinc-500 dark:text-zinc-400">
            请先打开或选择一张图片
          </div>
        ) : (
          <>
            {/* ================= TAB 1: AI EDIT ================= */}
            {activeTab === 'ai' && (
              <div className="space-y-4">
                {image.recommendedFeature && (
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                    {image.recommendedFeature}
                  </p>
                )}

                {/* 6 Smart Tools Selector */}
                <div className="grid grid-cols-2 gap-1.5">
                  {aiModes.map((mode) => {
                    const Icon = mode.icon;
                    const active = aiOp === mode.id;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => setAiOp(mode.id)}
                        className={`flex items-center gap-2 px-3 py-2.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                          active
                            ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                            : 'border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/60'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        <span>{mode.label}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Local vs Cloud Engine Switcher for Fast Operations */}
                {supportsLocal && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-zinc-700 dark:text-zinc-300">执行引擎</span>
                      <span className="font-mono tabular-nums text-[11px] text-zinc-500">
                        {effectiveEngine === 'local'
                          ? aiOp === 'watermark'
                            ? NATIVE_DESKTOP
                              ? 'LaMa 深度修补'
                              : '本地纹理修补'
                            : NATIVE_DESKTOP
                              ? 'BiRefNet 本地模型 (GPU)'
                              : '本地 ONNX 模型'
                          : '云端模型 · 精修'}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-zinc-100 dark:bg-[#0B0D10]">
                      <button
                        type="button"
                        onClick={() => setEngineMode('local')}
                        className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                          effectiveEngine === 'local'
                            ? 'bg-white dark:bg-[#1B202A] text-zinc-900 dark:text-zinc-100 shadow-xs'
                            : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                        }`}
                      >
                        <Cpu className="w-3.5 h-3.5" />
                        <span>{aiOp === 'watermark' ? '本地修补' : '本地模型'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setEngineMode('cloud')}
                        className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                          effectiveEngine === 'cloud'
                            ? 'bg-white dark:bg-[#1B202A] text-zinc-900 dark:text-zinc-100 shadow-xs'
                            : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                        }`}
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>云端精修</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Contextual Parameters per Operation */}
                <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 space-y-3.5">
                  {aiOp === 'cutout' && (
                    <>
                      <div>
                        <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-2">
                          抠图输出背景
                        </label>
                        <div className="grid grid-cols-3 gap-1.5">
                          {(
                            [
                              { id: 'transparent', label: '透明 PNG' },
                              { id: 'white', label: '纯白底' },
                              { id: 'blue', label: '证件蓝' },
                              { id: 'red', label: '证件红' },
                              { id: 'gray', label: '棚拍灰' },
                            ] as Array<{ id: CutoutBgOption; label: string }>
                          ).map((bg) => (
                            <button
                              key={bg.id}
                              type="button"
                              onClick={() => setCutoutBg(bg.id)}
                              className={`py-1.5 px-2 rounded-md border text-xs font-medium transition-colors whitespace-nowrap ${
                                cutoutBg === bg.id
                                  ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                                  : 'border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                              }`}
                            >
                              {bg.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {effectiveEngine === 'local' ? (
                        <>
                          <div>
                            <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                              {NATIVE_DESKTOP ? 'BiRefNet 本地抠图模型' : '本地 ONNX 抠图模型'}
                            </label>
                            <div className="grid grid-cols-2 gap-1.5">
                              <button
                                type="button"
                                onClick={() => setLocalOnnxModel('isnet_quint8')}
                                className={`py-1.5 px-2 rounded-md border text-xs font-medium transition-colors whitespace-nowrap ${
                                  localOnnxModel === 'isnet_quint8'
                                    ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                                    : 'border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                                }`}
                              >
                                {NATIVE_DESKTOP ? 'BiRefNet fp16' : 'ISNet 轻量 (~40MB)'}
                              </button>
{(
                              <button
                                type="button"
                                onClick={() => setLocalOnnxModel('isnet_fp16')}
                                className={`py-1.5 px-2 rounded-md border text-xs font-medium transition-colors whitespace-nowrap ${
                                  localOnnxModel === 'isnet_fp16'
                                    ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                                    : 'border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                                }`}
                              >
                                {NATIVE_DESKTOP ? 'BiRefNet fp32' : 'ISNet 精修 (~80MB)'}
                              </button>)}
                            </div>
                          </div>
                          <p className="text-[11px] text-zinc-500 leading-relaxed">
                            内置真实神经网络本地推理（非纯色容差）：首次使用自动按需下载并缓存至浏览器，后续离线直接运行，复杂石材、草地、发丝边缘均可精准分离。
                          </p>
                        </>
                      ) : (
                        <>
                          {cutoutBg === 'transparent' && (
                            <div>
                              <div className="flex items-center justify-between text-xs mb-1.5">
                                <span className="text-zinc-600 dark:text-zinc-400">
                                  边缘羽化与去边容差
                                </span>
                                <span className="font-mono tabular-nums text-zinc-500">
                                  {chromaTolerance}
                                </span>
                              </div>
                              <input
                                type="range"
                                min={32}
                                max={92}
                                value={chromaTolerance}
                                onChange={(e) => setChromaTolerance(Number(e.target.value))}
                                className="w-full studio-slider"
                              />
                            </div>
                          )}

                          <div>
                            <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                              保留主体说明（可选）
                            </label>
                            <input
                              type="text"
                              value={aiPrompt}
                              onChange={(e) => setAiPrompt(e.target.value)}
                              placeholder="例如：仅保留前景银色相机与背带"
                              className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#0B0D10] text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-blue-500"
                            />
                          </div>
                        </>
                      )}
                    </>
                  )}

                  {aiOp === 'recolor' && (
                    <>
                      <div>
                        <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-2">
                          选择目标底色
                        </label>
                        <div className="grid grid-cols-5 gap-2">
                          {[
                            { hex: '#FFFFFF', label: '纯白' },
                            { hex: '#2563EB', label: '证件蓝' },
                            { hex: '#DC2626', label: '证件红' },
                            { hex: '#E5E7EB', label: '棚拍灰' },
                            { hex: '#111827', label: '曜石黑' },
                          ].map((swatch) => (
                            <button
                              key={swatch.hex}
                              type="button"
                              onClick={() => setCustomBgHex(swatch.hex)}
                              className={`flex flex-col items-center gap-1 py-1.5 rounded-lg border transition-colors ${
                                customBgHex.toUpperCase() === swatch.hex
                                  ? 'border-blue-500 bg-blue-500/10'
                                  : 'border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-600'
                              }`}
                            >
                              <span
                                className="w-5 h-5 rounded-full border border-black/15 dark:border-white/15"
                                style={{ backgroundColor: swatch.hex }}
                              />
                              <span className="text-[10px] text-zinc-600 dark:text-zinc-400">
                                {swatch.label}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-3">
                        <span className="text-xs text-zinc-600 dark:text-zinc-400">自定义十六进制色值</span>
                        <div className="flex items-center gap-2">
                          <input
                            type="color"
                            value={customBgHex}
                            onChange={(e) => setCustomBgHex(e.target.value)}
                            className="w-7 h-7 rounded border border-zinc-300 dark:border-zinc-700 bg-transparent cursor-pointer"
                          />
                          <input
                            type="text"
                            value={customBgHex.toUpperCase()}
                            onChange={(e) => setCustomBgHex(e.target.value)}
                            className="w-20 px-2 py-1 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#0B0D10] text-xs font-mono text-zinc-900 dark:text-zinc-100"
                          />
                        </div>
                      </div>

                      {effectiveEngine === 'local' ? (
                        <>
                          <div>
                            <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                              未抠图时使用的本地模型
                            </label>
                            <div className="grid grid-cols-2 gap-1.5">
                              <button
                                type="button"
                                onClick={() => setLocalOnnxModel('isnet_quint8')}
                                className={`py-1.5 px-2 rounded-md border text-xs font-medium transition-colors whitespace-nowrap ${
                                  localOnnxModel === 'isnet_quint8'
                                    ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                                    : 'border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                                }`}
                              >
                                {NATIVE_DESKTOP ? 'BiRefNet fp16' : 'ISNet 轻量 (~40MB)'}
                              </button>
{(
                              <button
                                type="button"
                                onClick={() => setLocalOnnxModel('isnet_fp16')}
                                className={`py-1.5 px-2 rounded-md border text-xs font-medium transition-colors whitespace-nowrap ${
                                  localOnnxModel === 'isnet_fp16'
                                    ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                                    : 'border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                                }`}
                              >
                                {NATIVE_DESKTOP ? 'BiRefNet fp32' : 'ISNet 精修 (~80MB)'}
                              </button>)}
                            </div>
                          </div>
                          <p className="text-[11px] text-zinc-500 leading-relaxed">
                            若当前图已是透明 PNG，约 10ms 零损耗秒换底色；若为普通不透明照片，将先调用本地 ONNX 模型精准分离主体再无损合成新背景。
                          </p>
                        </>
                      ) : (
                        <p className="text-[11px] text-zinc-500 leading-relaxed">
                          云端模式会重新分离复杂人物/物体发丝边缘，并自然融合目标底色的环境光反射。
                        </p>
                      )}
                    </>
                  )}

                  {aiOp === 'translate' && (
                    <>
                      <div>
                        <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-2">
                          目标翻译语言
                        </label>
                        <div className="grid grid-cols-3 gap-1.5">
                          {TARGET_LANGS.map(
                            ({ value: lang, label }) => (
                              <button
                                key={lang}
                                type="button"
                                onClick={() => setTargetLang(lang)}
                                className={`py-1.5 px-2 rounded-md border text-xs font-medium transition-colors whitespace-nowrap ${
                                  targetLang === lang
                                    ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                                    : 'border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                                }`}
                              >
                                {label}
                              </button>
                            )
                          )}
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                          排版与术语要求（可选）
                        </label>
                        <input
                          type="text"
                          value={aiPrompt}
                          onChange={(e) => setAiPrompt(e.target.value)}
                          placeholder="例如：保留原有价格数字和黑板粉笔手写质感"
                          className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#0B0D10] text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-blue-500"
                        />
                      </div>
                    </>
                  )}

                  {aiOp === 'watermark' && (
                    <>
                      {effectiveEngine === 'cloud' && (
                        <div>
                          <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-2">
                            云端去水印模式
                          </label>
                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              onClick={() => setWatermarkMode('auto')}
                              className={`py-2 px-2.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                                watermarkMode === 'auto'
                                  ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                                  : 'border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400'
                              }`}
                            >
                              全图自动检测
                            </button>
                            <button
                              type="button"
                              onClick={() => setWatermarkMode('brush')}
                              className={`py-2 px-2.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                                watermarkMode === 'brush'
                                  ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                                  : 'border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400'
                              }`}
                            >
                              画笔涂抹消除
                            </button>
                          </div>
                        </div>
                      )}

                      {(effectiveEngine === 'local' || watermarkMode === 'brush') && (
                        <div className="space-y-2.5">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-zinc-600 dark:text-zinc-400">涂抹画笔直径</span>
                            <span className="font-mono tabular-nums text-zinc-500">{brushSize} px</span>
                          </div>
                          <input
                            type="range"
                            min={10}
                            max={96}
                            value={brushSize}
                            onChange={(e) => onBrushSizeChange(Number(e.target.value))}
                            className="w-full studio-slider"
                          />
                          <div className="flex items-center justify-between text-xs text-zinc-500">
                            <span>{hasMask ? '已标记消除区域' : '请在左侧图片上直接涂抹水印'}</span>
                            {hasMask && (
                              <button
                                type="button"
                                onClick={onClearMask}
                                className="text-red-500 hover:text-red-400 font-medium"
                              >
                                清空涂抹
                              </button>
                            )}
                          </div>
                          {effectiveEngine === 'local' && (
                            <p className="text-[11px] text-zinc-500 leading-relaxed">
                              {NATIVE_DESKTOP
                                ? '桌面版使用 LaMa 神经网络修复涂抹区域（DirectML 加速），仅修改涂抹部分；大面积复杂水印可切换「云端精修」。'
                                : '已升级为本地纹理块匹配修补（Exemplar Patch-Copy），从周围采样真实纹理填充而非模糊涂抹；大面积复杂水印可切换「云端精修」。'}
                            </p>
                          )}
                        </div>
                      )}

                      {effectiveEngine === 'cloud' && (
                        <div>
                          <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                            补充说明（可选）
                          </label>
                          <input
                            type="text"
                            value={aiPrompt}
                            onChange={(e) => setAiPrompt(e.target.value)}
                            placeholder="例如：移除右下角白色摄影师签名，保留草丛质感"
                            className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#0B0D10] text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-blue-500"
                          />
                        </div>
                      )}
                    </>
                  )}

                  {aiOp === 'redraw' && (
                    <>
                      <div>
                        <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                          AI 重绘提示词
                        </label>
                        <textarea
                          rows={4}
                          value={aiPrompt}
                          onChange={(e) => setAiPrompt(e.target.value)}
                          placeholder="描述想要重绘的风格、光影、材质或局部修改，例如：将黑白建筑庭院重绘为温暖的傍晚落日实景，橄榄树呈现自然翠绿色..."
                          className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#0B0D10] text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-blue-500 resize-none leading-relaxed"
                        />
                      </div>

                      <div>
                        <span className="block text-xs text-zinc-500 dark:text-zinc-400 mb-2">
                          快速灵感预设
                        </span>
                        <div className="grid grid-cols-2 gap-1.5">
                          {REDRAW_PRESETS.map((p) => (
                            <button
                              key={p.label}
                              type="button"
                              onClick={() => setAiPrompt(p.prompt)}
                              className="px-2.5 py-1.5 rounded-md border border-zinc-200 dark:border-zinc-800 text-left text-xs text-zinc-700 dark:text-zinc-300 hover:border-blue-500/60 hover:text-blue-500 transition-colors truncate"
                            >
                              {p.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </>
                  )}

                  {aiOp === 'upscale' && (
                    <>
                      <div>
                        <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-2">
                          超分输出分辨率
                        </label>
                        <div className="grid grid-cols-3 gap-1.5">
                          {(['1K', '2K', '4K'] as HdResolution[]).map((res) => (
                            <button
                              key={res}
                              type="button"
                              onClick={() => setHdResolution(res)}
                              className={`py-1.5 rounded-md border text-xs font-mono font-medium transition-colors ${
                                hdResolution === res
                                  ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                                  : 'border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400'
                              }`}
                            >
                              {res}
                            </button>
                          ))}
                        </div>
                      </div>
                      <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                        智能降噪、去除压缩伪影并重建清晰纹理，适合低清老照片、模糊截图和电商放大图修复。
                      </p>
                    </>
                  )}

                  {/* Cloud Quality Tier Toggle (only shown when using cloud model) */}
                  {effectiveEngine === 'cloud' && aiOp !== 'upscale' && (
                    <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                          云端生成档位
                        </span>
                        {qualityTier === 'hd' && (
                          <div className="flex items-center gap-1">
                            {(['2K', '4K'] as HdResolution[]).map((res) => (
                              <button
                                key={res}
                                type="button"
                                onClick={() => setHdResolution(res)}
                                className={`px-2 py-0.5 rounded text-[11px] font-mono ${
                                  hdResolution === res
                                    ? 'bg-blue-600 text-white'
                                    : 'text-zinc-500 hover:text-zinc-200'
                                }`}
                              >
                                {res}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => setQualityTier('fast')}
                          className={`py-1.5 px-2 rounded-md border text-xs font-medium transition-colors ${
                            qualityTier === 'fast'
                              ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                              : 'border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400'
                          }`}
                        >
                          标准极速 (1K)
                        </button>
                        <button
                          type="button"
                          onClick={() => setQualityTier('hd')}
                          className={`py-1.5 px-2 rounded-md border text-xs font-medium transition-colors ${
                            qualityTier === 'hd'
                              ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                              : 'border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400'
                          }`}
                        >
                          高清精修 (2K/4K)
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Execute CTA */}
                  <button
                    type="button"
                    disabled={
                      isAiProcessing ||
                      (aiOp === 'redraw' && !aiPrompt.trim()) ||
                      (aiOp === 'watermark' &&
                        (effectiveEngine === 'local' || watermarkMode === 'brush') &&
                        !hasMask)
                    }
                    onClick={() =>
                      onRunAiEdit({
                        operation: aiOp,
                        engine: effectiveEngine,
                        prompt: aiPrompt,
                        targetLang,
                        cutoutBg,
                        customBgHex,
                        localOnnxModel,
                        qualityTier: aiOp === 'upscale' ? 'hd' : qualityTier,
                        resolution: hdResolution,
                        useMask:
                          aiOp === 'watermark' &&
                          (effectiveEngine === 'local' || watermarkMode === 'brush') &&
                          hasMask,
                        chromaTolerance,
                      })
                    }
                    className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-45 disabled:pointer-events-none text-white text-sm font-medium transition-colors"
                  >
                    {effectiveEngine === 'local' ? (
                      <Cpu className="w-4 h-4" />
                    ) : (
                      <Sparkles className="w-4 h-4" />
                    )}
                    <span>
                      {aiOp === 'cutout' &&
                        (effectiveEngine === 'local' ? '本地 ONNX 智能抠图' : '云端 AI 精修抠图')}
                      {aiOp === 'recolor' &&
                        (effectiveEngine === 'local' ? '本地一键换底色' : '云端 AI 融合换底')}
                      {aiOp === 'translate' && `翻译图中文字为 ${targetLangLabel(targetLang)}`}
                      {aiOp === 'watermark' &&
                        (effectiveEngine === 'local'
                          ? NATIVE_DESKTOP
                            ? 'LaMa 智能去水印'
                            : '本地纹理修补消除'
                          : watermarkMode === 'brush'
                            ? '云端消除涂抹区域'
                            : '云端全图智能去水印')}
                      {aiOp === 'redraw' && '执行 AI 提示词重绘'}
                      {aiOp === 'upscale' && `执行 ${hdResolution} 超分画质增强`}
                    </span>
                  </button>

                  {aiError && (
                    <div className="flex items-start gap-2 p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-600 dark:text-red-400 leading-relaxed">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{aiError}</span>
                    </div>
                  )}

                  {aiSuccessNote && !aiError && (
                    <div className="flex items-start gap-2 p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-400 leading-relaxed">
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{aiSuccessNote}</span>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ================= TAB 2: ADJUST & CROP ================= */}
            {activeTab === 'adjust' && (
              <div className="space-y-5">
                {/* Geometric Transform & Crop */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                      旋转、翻转与裁剪
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    <button
                      type="button"
                      onClick={() => onRotate(-90)}
                      title="逆时针旋转 90°"
                      className="flex flex-col items-center gap-1 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 text-[11px] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/70 transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>左旋</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onRotate(90)}
                      title="顺时针旋转 90°"
                      className="flex flex-col items-center gap-1 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 text-[11px] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/70 transition-colors"
                    >
                      <RotateCw className="w-3.5 h-3.5" />
                      <span>右旋</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onFlip('h')}
                      title="水平镜像翻转"
                      className="flex flex-col items-center gap-1 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 text-[11px] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/70 transition-colors"
                    >
                      <FlipHorizontal2 className="w-3.5 h-3.5" />
                      <span>水平</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onFlip('v')}
                      title="垂直镜像翻转"
                      className="flex flex-col items-center gap-1 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 text-[11px] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/70 transition-colors"
                    >
                      <FlipVertical2 className="w-3.5 h-3.5" />
                      <span>垂直</span>
                    </button>
                  </div>

                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => onToolChange(tool === 'crop' ? 'pan' : 'crop')}
                      className={`w-full flex items-center justify-center gap-2 py-2 px-3 rounded-lg border text-xs font-medium transition-colors ${
                        tool === 'crop'
                          ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                          : 'border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/60'
                      }`}
                    >
                      <Crop className="w-3.5 h-3.5" />
                      <span>{tool === 'crop' ? '退出裁剪框' : '开启交互式裁剪'}</span>
                    </button>

                    {tool === 'crop' && (
                      <div className="grid grid-cols-5 gap-1 mt-2">
                        {[
                          { label: '自由', value: null },
                          { label: '1:1', value: 1 },
                          { label: '4:3', value: 4 / 3 },
                          { label: '16:9', value: 16 / 9 },
                          { label: '3:4', value: 3 / 4 },
                        ].map((r) => (
                          <button
                            key={r.label}
                            type="button"
                            onClick={() => onCropAspectChange(r.value)}
                            className={`py-1 rounded text-[11px] font-mono transition-colors ${
                              cropAspect === r.value
                                ? 'bg-blue-600 text-white'
                                : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400'
                            }`}
                          >
                            {r.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Color Presets */}
                <div className="pt-4 border-t border-zinc-200 dark:border-zinc-800 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                      色彩与滤镜调整
                    </span>
                    {adjDirty && (
                      <button
                        type="button"
                        onClick={() => onAdjustmentsChange(DEFAULT_ADJUSTMENTS)}
                        className="text-xs text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
                      >
                        全部重置
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-4 gap-1.5">
                    {COLOR_PRESETS.map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => onAdjustmentsChange(p.values)}
                        className="py-1.5 px-1 rounded-md border border-zinc-200 dark:border-zinc-800 text-[11px] text-zinc-700 dark:text-zinc-300 hover:border-blue-500/60 transition-colors whitespace-nowrap"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>

                  {/* Sliders */}
                  <div className="space-y-3 pt-1">
                    {(
                      [
                        { key: 'brightness', label: '亮度', min: -60, max: 60 },
                        { key: 'contrast', label: '对比度', min: -60, max: 60 },
                        { key: 'saturation', label: '饱和度', min: -100, max: 100 },
                        { key: 'warmth', label: '色温暖调', min: -50, max: 80 },
                        { key: 'sharpen', label: '边缘锐化', min: 0, max: 100 },
                        { key: 'vignette', label: '自然暗角', min: 0, max: 100 },
                        { key: 'blur', label: '柔焦模糊', min: 0, max: 10 },
                        { key: 'grayscale', label: '黑白浓度', min: 0, max: 100 },
                      ] as Array<{
                        key: keyof ImageAdjustments;
                        label: string;
                        min: number;
                        max: number;
                      }>
                    ).map((slider) => (
                      <div key={slider.key}>
                        <div className="flex items-center justify-between text-xs mb-1">
                          <span className="text-zinc-600 dark:text-zinc-400">{slider.label}</span>
                          <span className="font-mono tabular-nums text-zinc-500">
                            {adjustments[slider.key]}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={slider.min}
                          max={slider.max}
                          value={adjustments[slider.key]}
                          onChange={(e) =>
                            onAdjustmentsChange({
                              ...adjustments,
                              [slider.key]: Number(e.target.value),
                            })
                          }
                          className="w-full studio-slider"
                        />
                      </div>
                    ))}
                  </div>

                  <button
                    type="button"
                    disabled={!adjDirty}
                    onClick={onCommitAdjustments}
                    className="w-full flex items-center justify-center gap-2 py-2 px-4 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-medium disabled:opacity-35 disabled:pointer-events-none hover:opacity-90 transition-opacity"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>应用调色到当前图层</span>
                  </button>
                </div>
              </div>
            )}

            {/* ================= TAB 3: RESIZE, DPI & EXPORT ================= */}
            {activeTab === 'export' && (
              <div className="space-y-5">
                {/* Dimensions */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                      像素尺寸 (px)
                    </span>
                    <button
                      type="button"
                      onClick={() => setLockRatio((v) => !v)}
                      className="inline-flex items-center gap-1 text-xs text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
                    >
                      {lockRatio ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                      <span>{lockRatio ? '锁定比例' : '自由比例'}</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] text-zinc-500 mb-1">宽度 (W)</label>
                      <input
                        type="number"
                        min={1}
                        max={8192}
                        value={outW}
                        onChange={(e) => handleWidthInput(Number(e.target.value))}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#0B0D10] text-xs font-mono tabular-nums text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-zinc-500 mb-1">高度 (H)</label>
                      <input
                        type="number"
                        min={1}
                        max={8192}
                        value={outH}
                        onChange={(e) => handleHeightInput(Number(e.target.value))}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#0B0D10] text-xs font-mono tabular-nums text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                  </div>

                  {/* Percentage quick scale */}
                  <div className="grid grid-cols-5 gap-1">
                    {[
                      { label: '25%', v: 0.25 },
                      { label: '50%', v: 0.5 },
                      { label: '75%', v: 0.75 },
                      { label: '100%', v: 1 },
                      { label: '200%', v: 2 },
                    ].map((s) => (
                      <button
                        key={s.label}
                        type="button"
                        onClick={() => applyScalePct(s.v)}
                        className="py-1 rounded bg-zinc-100 dark:bg-zinc-800/80 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-[11px] font-mono tabular-nums text-zinc-700 dark:text-zinc-300 transition-colors"
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>

                  {/* Common Resolution Presets */}
                  <div className="grid grid-cols-3 gap-1.5 pt-1">
                    {SIZE_PRESETS.map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => {
                          if (p.w === 0) {
                            setOutW(image.width);
                            setOutH(image.height);
                          } else {
                            setLockRatio(false);
                            setOutW(p.w);
                            setOutH(p.h);
                          }
                        }}
                        className="py-1.5 px-2 rounded-md border border-zinc-200 dark:border-zinc-800 text-[11px] text-zinc-600 dark:text-zinc-400 hover:border-blue-500/60 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors whitespace-nowrap"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Physical Resolution DPI */}
                <div className="pt-4 border-t border-zinc-200 dark:border-zinc-800 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                      物理分辨率 (DPI)
                    </span>
                    <span className="text-[11px] font-mono tabular-nums text-zinc-500">
                      打印约 {printWidthCm} × {printHeightCm} cm
                    </span>
                  </div>
                  <div className="grid grid-cols-5 gap-1">
                    {[72, 96, 150, 300, 600].map((val) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setDpi(val)}
                        className={`py-1.5 rounded-md border text-xs font-mono tabular-nums transition-colors ${
                          dpi === val
                            ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                            : 'border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400'
                        }`}
                      >
                        {val}
                      </button>
                    ))}
                  </div>
                  <p className="text-[11px] text-zinc-500 leading-relaxed">
                    导出 PNG / JPEG / BMP 时真实写入标准 pHYs / JFIF DPI 头信息。
                  </p>
                </div>

                {/* Output Format & Compression */}
                <div className="pt-4 border-t border-zinc-200 dark:border-zinc-800 space-y-3">
                  <span className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                    目标导出格式
                  </span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'png', label: 'PNG 无损' },
                        { id: 'jpeg', label: 'JPEG' },
                        { id: 'webp', label: 'WebP 高压' },
                        { id: 'avif', label: 'AVIF' },
                        { id: 'bmp', label: 'BMP 位图' },
                        { id: 'ico', label: 'ICO 图标' },
                      ] as Array<{ id: ExportFormat; label: string }>
                    ).map((fmt) => (
                      <button
                        key={fmt.id}
                        type="button"
                        onClick={() => setExportFormat(fmt.id)}
                        className={`py-1.5 px-2 rounded-md border text-xs font-medium transition-colors whitespace-nowrap ${
                          exportFormat === fmt.id
                            ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                            : 'border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400'
                        }`}
                      >
                        {fmt.label}
                      </button>
                    ))}
                  </div>

                  {(exportFormat === 'jpeg' || exportFormat === 'webp' || exportFormat === 'avif') && (
                    <div>
                      <div className="flex items-center justify-between text-xs mb-1.5">
                        <span className="text-zinc-600 dark:text-zinc-400">图像质量</span>
                        <span className="font-mono tabular-nums text-zinc-500">{quality}%</span>
                      </div>
                      <input
                        type="range"
                        min={20}
                        max={100}
                        value={quality}
                        onChange={(e) => setQuality(Number(e.target.value))}
                        className="w-full studio-slider"
                      />
                    </div>
                  )}

                  {/* Real-time size estimate */}
                  <div className="flex items-center justify-between py-2 px-3 rounded-lg bg-zinc-50 dark:bg-[#0B0D10] border border-zinc-200 dark:border-zinc-800 text-xs">
                    <span className="text-zinc-500">预估导出体积</span>
                    <span className="font-mono tabular-nums font-medium text-zinc-900 dark:text-zinc-100">
                      {isEstimating
                        ? '计算中...'
                        : estimatedBytes !== null
                          ? formatBytes(estimatedBytes)
                          : '—'}
                    </span>
                  </div>

                  <div className="space-y-2 pt-1">
                    <button
                      type="button"
                      onClick={() =>
                        onExportCurrent({
                          width: outW,
                          height: outH,
                          dpi,
                          format: exportFormat,
                          quality: quality / 100,
                        })
                      }
                      className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium transition-colors"
                    >
                      <Download className="w-4 h-4" />
                      <span>导出为 .{exportFormat.toUpperCase()} 文件</span>
                    </button>

                    {(outW !== image.width || outH !== image.height || dpi !== image.dpi) && (
                      <button
                        type="button"
                        onClick={() => onApplyResizeDpi(outW, outH, dpi)}
                        className="w-full py-2 px-4 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/70 transition-colors"
                      >
                        仅将新尺寸与 DPI 应用到画布
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* ================= TAB 4: INFO & HISTORY ================= */}
            {activeTab === 'info' && (
              <div className="space-y-5">
                <HistogramChart data={histogram} isDark={isDark} />

                <div className="space-y-2">
                  <h3 className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                    图像属性
                  </h3>
                  <dl className="divide-y divide-zinc-200 dark:divide-zinc-800/80 text-xs">
                    <div className="flex justify-between py-2 gap-3">
                      <dt className="text-zinc-500">文件名</dt>
                      <dd className="text-zinc-900 dark:text-zinc-100 truncate max-w-[170px] font-medium">
                        {image.name}
                      </dd>
                    </div>
                    <div className="flex justify-between py-2">
                      <dt className="text-zinc-500">当前像素</dt>
                      <dd className="font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
                        {image.width} × {image.height} px
                      </dd>
                    </div>
                    <div className="flex justify-between py-2">
                      <dt className="text-zinc-500">像素总量</dt>
                      <dd className="font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
                        {((image.width * image.height) / 1_000_000).toFixed(2)} MP
                      </dd>
                    </div>
                    <div className="flex justify-between py-2">
                      <dt className="text-zinc-500">物理分辨率</dt>
                      <dd className="font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
                        {image.dpi} DPI
                      </dd>
                    </div>
                    <div className="flex justify-between py-2">
                      <dt className="text-zinc-500">源格式 / 体积</dt>
                      <dd className="font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
                        {image.originalFormat} · {formatBytes(image.originalSizeBytes)}
                      </dd>
                    </div>
                  </dl>
                </div>

                {/* History Timeline */}
                <div className="pt-3 border-t border-zinc-200 dark:border-zinc-800 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                      <History className="w-3.5 h-3.5" />
                      编辑历史栈
                    </span>
                    <span className="text-[11px] font-mono tabular-nums text-zinc-500">
                      {image.historyIndex + 1} / {image.history.length}
                    </span>
                  </div>
                  <div className="space-y-1">
                    {image.history.map((entry, idx) => {
                      const isCurrent = idx === image.historyIndex;
                      return (
                        <button
                          key={entry.id}
                          type="button"
                          onClick={() => onJumpHistory(idx)}
                          className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-left text-xs transition-colors ${
                            isCurrent
                              ? 'bg-blue-500/12 text-blue-600 dark:text-blue-400 font-medium'
                              : idx > image.historyIndex
                                ? 'text-zinc-400 dark:text-zinc-600 hover:bg-zinc-100 dark:hover:bg-zinc-800/40'
                                : 'text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800/60'
                          }`}
                        >
                          <span className="truncate">{entry.label}</span>
                          <span className="font-mono tabular-nums text-[11px] opacity-75 shrink-0 ml-2">
                            {entry.width}×{entry.height}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
