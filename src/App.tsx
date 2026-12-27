import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Crop,
  Download,
  Eraser,
  FolderPlus,
  Hand,
  Moon,
  Plus,
  Sun,
  X,
  AppWindow,
  Sparkles,
} from 'lucide-react';
import { AuraViewIcon } from './components/AuraViewIcon';
import { BatchProcessor } from './components/BatchProcessor';
import { ClaudeHandoffView } from './components/ClaudeHandoffView';
import { DesktopAiSettings } from './components/DesktopAiSettings';
import { InspectorPanel } from './components/InspectorPanel';
import { StudioCanvas } from './components/StudioCanvas';
import { SAMPLE_ASSETS } from './data/samples';
import type {
  AiOperation,
  CanvasTool,
  CropRect,
  CutoutBgOption,
  EngineMode,
  ExportFormat,
  HdResolution,
  HistogramData,
  ImageAdjustments,
  InspectorTab,
  QualityTier,
  StudioImage,
  WorkspaceView,
} from './types/editor';
import { DEFAULT_ADJUSTMENTS } from './types/editor';
import {
  callAiEdit,
  getStartupImagePaths,
  isTauriRuntime,
  fetchImageThumbnail,
  listSiblingImagePaths,
  openDefaultAppsSettings,
  readDesktopImage,
  subscribeOpenPaths,
} from './bridge/nativeBridge';
import {
  applyMagentaChromaKey,
  computeHistogramFromDataUrl,
  exportCanvasToBlob,
  extractBase64Payload,
  fileToDataUrl,
  isAdjustmentsDirty,
  loadImageElement,
  localInpaintMask,
  renderAdjustedImage,
  stripExtension,
  triggerBlobDownload,
  urlToDataUrl,
} from './utils/imageEngine';
import {
  runLocalOnnxCutout,
  runLocalOnnxRecolor,
  runNativeLamaInpaint,
  type LocalOnnxModelQuality,
} from './utils/localOnnxEngine';

const INITIAL_CROP: CropRect = { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };

/** 把 File 解码为工作区图片对象（浏览器导入与桌面端打开共用） */
async function buildStudioImageFromFile(file: File): Promise<StudioImage> {
  const { dataUrl, width, height } = await fileToDataUrl(file);
  const ext = file.name.split('.').pop()?.toUpperCase() || 'IMG';
  const id = `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  return {
    id,
    name: file.name,
    originalFormat: ext,
    originalSizeBytes: file.size,
    width,
    height,
    dpi: 96,
    dataUrl,
    originalDataUrl: dataUrl,
    historyIndex: 0,
    history: [
      {
        id: `${id}-init`,
        label: '导入原图',
        dataUrl,
        width,
        height,
        timestamp: Date.now(),
      },
    ],
  };
}

/** 占位图（1x1 透明 GIF）：同目录图片在切换到之前只占位，不解码 */
const PENDING_IMAGE_URL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

/** 桌面版：为尚未加载的同目录图片创建占位项 */
function buildPendingItem(path: string): StudioImage {
  const name = path.split(/[\\/]/).pop() || 'image';
  const parts = name.split('.');
  const ext = parts.length > 1 ? (parts.pop() ?? 'IMG').toUpperCase() : 'IMG';
  const id = `pending-${Math.random().toString(36).slice(2, 10)}`;
  return {
    id,
    name,
    originalFormat: ext,
    originalSizeBytes: 0,
    width: 1,
    height: 1,
    dpi: 96,
    dataUrl: PENDING_IMAGE_URL,
    originalDataUrl: PENDING_IMAGE_URL,
    sourcePath: path,
    pending: true,
    historyIndex: 0,
    history: [
      {
        id: `${id}-init`,
        label: '导入原图',
        dataUrl: PENDING_IMAGE_URL,
        width: 1,
        height: 1,
        timestamp: Date.now(),
      },
    ],
  };
}

/** 桌面版：按磁盘路径读取并解码图片 */
async function loadDesktopItem(path: string): Promise<StudioImage> {
  const file = await readDesktopImage(path);
  return { ...(await buildStudioImageFromFile(file)), sourcePath: path };
}

export default function App() {
  const [view, setView] = useState<WorkspaceView>('studio');
  const [isDark, setIsDark] = useState(true);
  const [showAiSettings, setShowAiSettings] = useState(false);
  // 批量转换队列：默认为空，只包含用户在批量页主动添加的文件
  const [batchIds, setBatchIds] = useState<Set<string>>(() => new Set());

  const [images, setImages] = useState<StudioImage[]>([]);
  const batchImages = useMemo(() => images.filter((img) => batchIds.has(img.id)), [images, batchIds]);
  const imagesRef = useRef<StudioImage[]>([]);
  useEffect(() => {
    imagesRef.current = images;
  }, [images]);
  const [activeId, setActiveId] = useState<string | null>(null);

  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('ai');
  const [tool, setTool] = useState<CanvasTool>('pan');
  const [zoom, setZoom] = useState(1);
  const [compareMode, setCompareMode] = useState(false);
  const [showCheckerboard, setShowCheckerboard] = useState(true);

  const [adjustments, setAdjustments] = useState<ImageAdjustments>(DEFAULT_ADJUSTMENTS);
  const [cropRect, setCropRect] = useState<CropRect>(INITIAL_CROP);
  const [cropAspect, setCropAspect] = useState<number | null>(null);

  const [brushSize, setBrushSize] = useState(32);
  const [hasMask, setHasMask] = useState(false);
  const [maskStrokesCount, setMaskStrokesCount] = useState(0);
  const [clearMaskSignal, setClearMaskSignal] = useState(0);
  const maskExportRef = useRef<(() => Promise<string | null>) | null>(null);
  const maskOnlyExportRef = useRef<(() => string | null) | null>(null);

  const [isAiProcessing, setIsAiProcessing] = useState(false);
  const [aiStatusText, setAiStatusText] = useState('');
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiSuccessNote, setAiSuccessNote] = useState<string | null>(null);

  const [histogram, setHistogram] = useState<HistogramData | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeImage = images.find((img) => img.id === activeId) ?? images[0] ?? null;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3200);
  }, []);

  // Sync dark theme class on document root
  useEffect(() => {
    const root = document.documentElement;
    if (isDark) root.classList.add('dark');
    else root.classList.remove('dark');
  }, [isDark]);

  // Load curated studio sample images on startup
  useEffect(() => {
    let cancelled = false;
    (async () => {
      // 桌面版双击图片启动时，由下方的桌面打开流程接管，不加载示例图
      const startupPaths = await getStartupImagePaths();
      if (startupPaths.length > 0) return;
      const loaded: StudioImage[] = [];
      for (const sample of SAMPLE_ASSETS) {
        try {
          const { dataUrl, sizeBytes, width, height } = await urlToDataUrl(sample.src);
          loaded.push({
            id: sample.id,
            name: sample.name,
            originalFormat: sample.originalFormat,
            originalSizeBytes: sizeBytes,
            width,
            height,
            dpi: 96,
            dataUrl,
            originalDataUrl: dataUrl,
            recommendedFeature: sample.recommendedFeature,
            historyIndex: 0,
            history: [
              {
                id: `${sample.id}-init`,
                label: '原始原图',
                dataUrl,
                width,
                height,
                timestamp: Date.now(),
              },
            ],
          });
        } catch {
          // Ignore individual sample load error
        }
      }
      if (!cancelled && loaded.length > 0) {
        setImages(loaded);
        setActiveId(loaded[0].id);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Compute live RGB histogram whenever active image data changes
  useEffect(() => {
    if (!activeImage) {
      setHistogram(null);
      return;
    }
    let cancelled = false;
    computeHistogramFromDataUrl(activeImage.dataUrl)
      .then((h) => {
        if (!cancelled) setHistogram(h);
      })
      .catch(() => {
        if (!cancelled) setHistogram(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeImage?.id, activeImage?.dataUrl]);

  // Push a new version onto the active image's history stack
  const pushHistory = useCallback(
    (
      targetId: string,
      newDataUrl: string,
      width: number,
      height: number,
      label: string,
      options?: { dpi?: number; note?: string }
    ) => {
      setImages((prev) =>
        prev.map((img) => {
          if (img.id !== targetId) return img;
          const sliced = img.history.slice(0, img.historyIndex + 1);
          const nextEntry = {
            id: `${targetId}-${Date.now()}`,
            label,
            dataUrl: newDataUrl,
            width,
            height,
            timestamp: Date.now(),
            note: options?.note,
          };
          const trimmed = [...sliced, nextEntry].slice(-20);
          return {
            ...img,
            dataUrl: newDataUrl,
            width,
            height,
            dpi: options?.dpi ?? img.dpi,
            history: trimmed,
            historyIndex: trimmed.length - 1,
          };
        })
      );
    },
    []
  );

  const handleJumpHistory = useCallback(
    (index: number) => {
      if (!activeImage) return;
      const target = activeImage.history[index];
      if (!target) return;
      setImages((prev) =>
        prev.map((img) =>
          img.id === activeImage.id
            ? {
                ...img,
                dataUrl: target.dataUrl,
                width: target.width,
                height: target.height,
                historyIndex: index,
              }
            : img
        )
      );
      setAdjustments(DEFAULT_ADJUSTMENTS);
    },
    [activeImage]
  );

  const canUndo = Boolean(activeImage && activeImage.historyIndex > 0);
  const canRedo = Boolean(
    activeImage && activeImage.historyIndex < activeImage.history.length - 1
  );

  const handleUndo = useCallback(() => {
    if (activeImage && activeImage.historyIndex > 0) {
      handleJumpHistory(activeImage.historyIndex - 1);
    }
  }, [activeImage, handleJumpHistory]);

  const handleRedo = useCallback(() => {
    if (activeImage && activeImage.historyIndex < activeImage.history.length - 1) {
      handleJumpHistory(activeImage.historyIndex + 1);
    }
  }, [activeImage, handleJumpHistory]);

  // Keyboard shortcuts: Ctrl+Z / Ctrl+Y / Arrow Left & Right
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      } else if (view === 'studio' && images.length > 1 && activeImage) {
        const curIdx = images.findIndex((i) => i.id === activeImage.id);
        if (e.key === 'ArrowRight') {
          const next = images[(curIdx + 1) % images.length];
          setActiveId(next.id);
          setAdjustments(DEFAULT_ADJUSTMENTS);
          setCompareMode(false);
        } else if (e.key === 'ArrowLeft') {
          const prev = images[(curIdx - 1 + images.length) % images.length];
          setActiveId(prev.id);
          setAdjustments(DEFAULT_ADJUSTMENTS);
          setCompareMode(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo, view, images, activeImage]);

  // Local file import：浏览器 File 与桌面端读取的 File 共用同一流程
  const handleAddFiles = useCallback(
    async (
      fileList: FileList | File[],
      opts: { activate?: boolean; append?: boolean; replace?: boolean; silent?: boolean } = {}
    ): Promise<StudioImage[]> => {
      const { activate = true, append = false, replace = false, silent = false } = opts;
      const newItems: StudioImage[] = [];
      for (const file of Array.from(fileList)) {
        if (!file.type.startsWith('image/') && !/\.(png|jpe?g|webp|gif|bmp|svg|avif|ico)$/i.test(file.name)) {
          continue;
        }
        try {
          newItems.push(await buildStudioImageFromFile(file));
        } catch {
          showToast(`跳过无法解析的文件：${file.name}`);
        }
      }
      if (newItems.length > 0) {
        if (replace) setImages(newItems);
        else if (append) setImages((prev) => [...prev, ...newItems]);
        else setImages((prev) => [...newItems, ...prev]);
        if (activate) {
          setActiveId(newItems[0].id);
          setAdjustments(DEFAULT_ADJUSTMENTS);
          setZoom(1);
          setCompareMode(false);
        }
        if (!silent) showToast(`已导入 ${newItems.length} 张本地图片`);
      }
      return newItems;
    },
    [showToast]
  );

  // 桌面版：缩略图任务代号，换目录时作废旧任务
  const thumbRunRef = useRef(0);

  // 批量页添加文件：仅加入批量队列，不改变当前编辑的图片
  const handleBatchAdd = useCallback(
    async (fileList: FileList) => {
      const items = await handleAddFiles(fileList, { activate: false, append: true });
      if (items.length > 0) {
        setBatchIds((prev) => new Set([...prev, ...items.map((i) => i.id)]));
      }
    },
    [handleAddFiles]
  );

  const handleBatchRemove = useCallback((id: string) => {
    setBatchIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);

  // 桌面版：双击图片秒开 + 同目录胶片翻页；已打开过的图片直接切换，不重复加载
  const openDesktopPaths = useCallback(
    async (paths: string[]) => {
      const primary = paths[0];
      if (!primary) return;

      const existing = imagesRef.current.find((img) => img.sourcePath === primary);
      if (existing) {
        setActiveId(existing.id);
        setAdjustments(DEFAULT_ADJUSTMENTS);
        setZoom(1);
        setCompareMode(false);
        return;
      }

      // 1) 先解码被双击的图片，保证首屏尽快出现
      const primaryItem = await loadDesktopItem(primary).catch((err: unknown) => {
        showToast(`无法打开该图片：${err instanceof Error ? err.message : String(err)}`);
        return null;
      });
      if (!primaryItem) return;
      setImages([primaryItem]);
      setActiveId(primaryItem.id);
      setAdjustments(DEFAULT_ADJUSTMENTS);
      setZoom(1);
      setCompareMode(false);

      // 2) 同目录图片只建立占位项，切换到哪张才解码，避免一次性占满内存与界面
      const siblingPaths = await listSiblingImagePaths(primary);
      const order = siblingPaths.includes(primary) ? siblingPaths : [primary, ...siblingPaths];
      const primaryIndex = order.indexOf(primary);
      const before = order.slice(0, primaryIndex).map(buildPendingItem);
      const after = order.slice(primaryIndex + 1).map(buildPendingItem);
      setImages((prev) => {
        const current = prev.find((img) => img.id === primaryItem.id);
        if (!current) return prev; // 用户已切换到其他打开操作
        const others = prev.filter((img) => img.id !== primaryItem.id);
        return [...before, current, ...after, ...others];
      });

      // 3) 后台依次生成同目录缩略图（Rust 端解码，不阻塞界面）；换目录时旧任务自动停止
      const runId = ++thumbRunRef.current;
      const pendingItems = [...before, ...after];
      void (async () => {
        for (const item of pendingItems) {
          if (thumbRunRef.current !== runId || !item.sourcePath) return;
          try {
            const url = await fetchImageThumbnail(item.sourcePath);
            if (thumbRunRef.current !== runId) return;
            setImages((prev) =>
              prev.map((img) =>
                img.id === item.id && img.pending
                  ? {
                      ...img,
                      dataUrl: url,
                      originalDataUrl: url,
                      history: img.history.map((h) => (h.id === `${img.id}-init` ? { ...h, dataUrl: url } : h)),
                    }
                  : img
              )
            );
          } catch {
            // 无法生成缩略图的格式（如 AVIF、ICO）保留占位，切换时仍会尝试加载全图
          }
        }
      })();
    },
    [showToast]
  );

  // 桌面版：切换到占位图片时才解码加载全图
  const pendingLoadsRef = useRef(new Set<string>());
  useEffect(() => {
    if (!activeImage?.sourcePath || !activeImage.pending) return;
    const target = activeImage;
    if (pendingLoadsRef.current.has(target.id)) return;
    pendingLoadsRef.current.add(target.id);
    loadDesktopItem(target.sourcePath as string)
      .then((loaded) => {
        setImages((prev) =>
          prev.map((img) =>
            img.id === target.id
              ? {
                  ...loaded,
                  id: target.id,
                  history: [{ ...loaded.history[0], id: `${target.id}-init` }],
                }
              : img
          )
        );
      })
      .catch((err: unknown) => {
        pendingLoadsRef.current.delete(target.id);
        showToast(`无法加载图片：${err instanceof Error ? err.message : String(err)}`);
      });
  }, [activeImage, showToast]);

  // 桌面版：启动参数打开 + 单实例转发（已运行时再次双击图片）
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    (async () => {
      const startup = await getStartupImagePaths();
      if (startup.length > 0) await openDesktopPaths(startup);
      const off = await subscribeOpenPaths((paths) => {
        void openDesktopPaths(paths);
      });
      if (cancelled) off();
      else unlisten = off;
    })().catch((err: unknown) => {
      console.error('[desktop] 启动打开流程失败', err);
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [openDesktopPaths]);

  const handleRemoveImage = useCallback(
    (id: string) => {
      setImages((prev) => {
        const filtered = prev.filter((img) => img.id !== id);
        if (activeId === id) {
          setActiveId(filtered[0]?.id ?? null);
        }
        return filtered;
      });
    },
    [activeId]
  );

  // Geometric transforms & Adjustments commit
  const handleCommitAdjustments = useCallback(async () => {
    if (!activeImage || !isAdjustmentsDirty(adjustments)) return;
    const canvas = await renderAdjustedImage(activeImage.dataUrl, adjustments);
    const outUrl = canvas.toDataURL('image/png');
    pushHistory(activeImage.id, outUrl, canvas.width, canvas.height, '色彩与滤镜调整');
    setAdjustments(DEFAULT_ADJUSTMENTS);
    showToast('已将色彩调整应用到画布');
  }, [activeImage, adjustments, pushHistory, showToast]);

  const handleRotate = useCallback(
    async (deg: number) => {
      if (!activeImage) return;
      const canvas = await renderAdjustedImage(activeImage.dataUrl, adjustments, {
        rotateDeg: deg,
      });
      const outUrl = canvas.toDataURL('image/png');
      pushHistory(
        activeImage.id,
        outUrl,
        canvas.width,
        canvas.height,
        deg > 0 ? '顺时针旋转 90°' : '逆时针旋转 90°'
      );
      setAdjustments(DEFAULT_ADJUSTMENTS);
    },
    [activeImage, adjustments, pushHistory]
  );

  const handleFlip = useCallback(
    async (dir: 'h' | 'v') => {
      if (!activeImage) return;
      const canvas = await renderAdjustedImage(activeImage.dataUrl, adjustments, {
        flipH: dir === 'h',
        flipV: dir === 'v',
      });
      const outUrl = canvas.toDataURL('image/png');
      pushHistory(
        activeImage.id,
        outUrl,
        canvas.width,
        canvas.height,
        dir === 'h' ? '水平翻转' : '垂直翻转'
      );
      setAdjustments(DEFAULT_ADJUSTMENTS);
    },
    [activeImage, adjustments, pushHistory]
  );

  const handleApplyCrop = useCallback(async () => {
    if (!activeImage) return;
    const canvas = await renderAdjustedImage(activeImage.dataUrl, adjustments, {
      crop: cropRect,
    });
    const outUrl = canvas.toDataURL('image/png');
    pushHistory(activeImage.id, outUrl, canvas.width, canvas.height, '裁剪画布');
    setAdjustments(DEFAULT_ADJUSTMENTS);
    setCropRect(INITIAL_CROP);
    setTool('pan');
    showToast(`已裁剪为 ${canvas.width} × ${canvas.height} px`);
  }, [activeImage, adjustments, cropRect, pushHistory, showToast]);

  // 切换裁剪比例时，按当前图片像素比例重新生成居中的裁剪框
  const handleCropAspectChange = useCallback(
    (ratio: number | null) => {
      setCropAspect(ratio);
      if (ratio && activeImage) {
        const k = ratio / (activeImage.width / Math.max(1, activeImage.height)); // 归一化 w/h
        const size = 0.8;
        const w = k >= 1 ? size : size * k;
        const h = k >= 1 ? size / k : size;
        setCropRect({ x: (1 - w) / 2, y: (1 - h) / 2, w, h });
      }
    },
    [activeImage]
  );

  const handleApplyResizeDpi = useCallback(
    async (width: number, height: number, dpi: number) => {
      if (!activeImage) return;
      const canvas = await renderAdjustedImage(activeImage.dataUrl, adjustments, {
        targetWidth: width,
        targetHeight: height,
      });
      const outUrl = canvas.toDataURL('image/png');
      pushHistory(activeImage.id, outUrl, width, height, `尺寸调整 ${width}×${height} (${dpi} DPI)`, {
        dpi,
      });
      setAdjustments(DEFAULT_ADJUSTMENTS);
      showToast(`已应用尺寸 ${width} × ${height} px · ${dpi} DPI`);
    },
    [activeImage, adjustments, pushHistory, showToast]
  );

  const handleExportCurrent = useCallback(
    async (opts?: {
      width: number;
      height: number;
      dpi: number;
      format: ExportFormat;
      quality: number;
    }) => {
      if (!activeImage) return;
      const width = opts?.width ?? activeImage.width;
      const height = opts?.height ?? activeImage.height;
      const dpi = opts?.dpi ?? activeImage.dpi;
      const format = opts?.format ?? 'png';
      const quality = opts?.quality ?? 0.92;

      const canvas = await renderAdjustedImage(activeImage.dataUrl, adjustments, {
        targetWidth: width,
        targetHeight: height,
      });
      const { blob, actualFormat, fallbackNote } = await exportCanvasToBlob(
        canvas,
        format,
        quality,
        dpi
      );
      const filename = `${stripExtension(activeImage.name)}_${width}x${height}.${actualFormat}`;
      triggerBlobDownload(blob, filename);
      showToast(fallbackNote || `已导出 ${filename}`);
    },
    [activeImage, adjustments, showToast]
  );

  // Hybrid Local ONNX / Texture Engine + Server-Side Gemini AI Editing
  const handleRunAiEdit = useCallback(
    async (params: {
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
    }) => {
      if (!activeImage) return;
      setAiError(null);
      setAiSuccessNote(null);

      try {
        // Bake any pending local adjustments first so engine sees exact canvas state
        let sourceDataUrl = activeImage.dataUrl;
        if (isAdjustmentsDirty(adjustments)) {
          const baked = await renderAdjustedImage(activeImage.dataUrl, adjustments);
          sourceDataUrl = baked.toDataURL('image/png');
        }

        // ============ TIER 1 & 2: LOCAL IN-BROWSER ONNX & TEXTURE PATCH ENGINE ============
        if (params.engine === 'local') {
          if (params.operation === 'cutout') {
            const bgHexMap: Record<CutoutBgOption, string | null> = {
              transparent: null,
              white: '#FFFFFF',
              blue: '#2563EB',
              red: '#DC2626',
              gray: '#E5E7EB',
            };
            const bgHex = bgHexMap[params.cutoutBg];
            setIsAiProcessing(true);
            setAiStatusText('正在准备本地 ONNX 抠图引擎...');
            const res = await runLocalOnnxCutout(sourceDataUrl, {
              model: params.localOnnxModel,
              bgHex,
              onProgress: (p) => setAiStatusText(p.detail),
            });
            if (!bgHex) setShowCheckerboard(true);
            pushHistory(
              activeImage.id,
              res.dataUrl,
              res.width,
              res.height,
              bgHex ? '本地 ONNX 抠图换底' : '本地 ONNX 抠图 (透明 PNG)'
            );
            setAdjustments(DEFAULT_ADJUSTMENTS);
            setCompareMode(true);
            const sec = (res.elapsedMs / 1000).toFixed(1);
            setAiSuccessNote(
              `${res.modelName} 抠图已完成（耗时 ${sec}s，已缓存至本地浏览器，下次无需重新下载），已开启原图对比滑块。`
            );
            return;
          }

          if (params.operation === 'recolor') {
            const safeHex = /^#[0-9A-Fa-f]{6}$/.test(params.customBgHex)
              ? params.customBgHex
              : '#FFFFFF';
            setIsAiProcessing(true);
            setAiStatusText('正在检测透明通道并准备本地换底...');
            const res = await runLocalOnnxRecolor(sourceDataUrl, safeHex, {
              model: params.localOnnxModel,
              onProgress: (p) => setAiStatusText(p.detail),
            });
            pushHistory(
              activeImage.id,
              res.dataUrl,
              res.width,
              res.height,
              `本地一键换底 (${safeHex.toUpperCase()})`
            );
            setAdjustments(DEFAULT_ADJUSTMENTS);
            setCompareMode(true);
            setAiSuccessNote(
              res.usedExistingAlpha
                ? `已基于透明通道无损瞬时换底 ${safeHex.toUpperCase()}（耗时 ${res.elapsedMs} ms）。`
                : `已通过本地 ONNX 精准分离主体并更换底色 ${safeHex.toUpperCase()}（耗时 ${(res.elapsedMs / 1000).toFixed(1)}s）。`
            );
            return;
          }

          if (params.operation === 'watermark') {
            const rawMask = maskOnlyExportRef.current?.();
            if (!rawMask) {
              setAiError('请先在左侧画布上用红色画笔涂抹需要消除的水印区域。');
              return;
            }
            setIsAiProcessing(true);
            // 桌面版：LaMa 神经网络修复；浏览器版：保留原有纹理块匹配修补
            const useNative = isTauriRuntime();
            setAiStatusText(
              useNative
                ? '正在准备本地 LaMa 去水印引擎...'
                : '本地纹理块匹配引擎正在采样周边纹理并重建涂抹区域...'
            );
            // Allow UI loading state to paint before running heavy work
            await new Promise((resolve) => setTimeout(resolve, 20));
            if (useNative) {
              const res = await runNativeLamaInpaint(sourceDataUrl, rawMask, {
                onProgress: (detail) => setAiStatusText(detail),
              });
              pushHistory(activeImage.id, res.dataUrl, res.width, res.height, 'LaMa 深度修补去水印');
              setAdjustments(DEFAULT_ADJUSTMENTS);
              setClearMaskSignal((n) => n + 1);
              setCompareMode(true);
              setAiSuccessNote(
                `LaMa 深度修补完成（耗时 ${res.elapsedMs} ms）。修复仅作用于涂抹区域，请对比检查边缘。`
              );
              return;
            }
            const res = await localInpaintMask(sourceDataUrl, rawMask);
            pushHistory(
              activeImage.id,
              res.dataUrl,
              res.width,
              res.height,
              '本地纹理修补去水印'
            );
            setAdjustments(DEFAULT_ADJUSTMENTS);
            setClearMaskSignal((n) => n + 1);
            setCompareMode(true);
            setAiSuccessNote(
              `本地纹理修补完成（耗时 ${res.elapsedMs} ms，重建 ${res.repairedPixels.toLocaleString()} 像素）。若遇大面积复杂遮挡水印，可切换「云端精修」。`
            );
            return;
          }
        }

        // ============ TIER 3: SERVER-SIDE GEMINI AI MODEL ============
        setIsAiProcessing(true);
        const statusLabels: Record<AiOperation, string> = {
          cutout: 'AI 正在识别主体边缘并分离背景...',
          recolor: `AI 正在精修发丝边缘并融合目标底色 ${params.customBgHex.toUpperCase()}...`,
          translate: `AI 正在识别图中文字并原位重绘为 ${params.targetLang}...`,
          watermark: params.useMask
            ? 'AI 正在按涂抹蒙版无痕消除并重建背景纹理...'
            : 'AI 正在检测全图水印并无缝修复画面...',
          redraw: 'AI 正在按提示词重绘图像...',
          upscale: `AI 正在执行 ${params.resolution} 超分辨率纹理修复...`,
        };
        setAiStatusText(statusLabels[params.operation]);

        // Downscale extreme images only for API payload safety while keeping high clarity
        const sourceImg = await loadImageElement(sourceDataUrl);
        if (Math.max(sourceImg.naturalWidth, sourceImg.naturalHeight) > 2048) {
          const scale = 2048 / Math.max(sourceImg.naturalWidth, sourceImg.naturalHeight);
          const c = document.createElement('canvas');
          c.width = Math.round(sourceImg.naturalWidth * scale);
          c.height = Math.round(sourceImg.naturalHeight * scale);
          c.getContext('2d')?.drawImage(sourceImg, 0, 0, c.width, c.height);
          sourceDataUrl = c.toDataURL('image/jpeg', 0.94);
        }

        const { base64: imageBase64, mimeType } = extractBase64Payload(sourceDataUrl);

        let maskOverlayBase64: string | undefined;
        if (params.useMask && maskExportRef.current) {
          const overlayUrl = await maskExportRef.current();
          if (overlayUrl) {
            maskOverlayBase64 = extractBase64Payload(overlayUrl).base64;
          }
        }

        const response = await callAiEdit({
            operation: params.operation,
            imageBase64,
            mimeType,
            maskOverlayBase64,
            prompt: params.prompt,
            targetLang: params.targetLang,
            cutoutBg: params.cutoutBg,
            customBgHex: params.customBgHex,
            qualityTier: params.qualityTier,
            resolution: params.resolution,
        });

        const data = await response.json();
        if (!response.ok) {
          throw new Error(data?.error || 'AI 服务响应异常，请稍后重试。');
        }

        let finalDataUrl: string = data.imageDataUrl;
        if (data.requiresChromaKey) {
          setAiStatusText('正在进行透明通道抠边与溢色抑制处理...');
          finalDataUrl = await applyMagentaChromaKey(finalDataUrl, params.chromaTolerance);
          setShowCheckerboard(true);
        }

        const outImg = await loadImageElement(finalDataUrl);
        const opNameMap: Record<AiOperation, string> = {
          cutout: params.cutoutBg === 'transparent' ? 'AI 智能抠图 (透明 PNG)' : 'AI 换底抠图',
          recolor: `AI 融合换底 (${params.customBgHex.toUpperCase()})`,
          translate: `AI 文字翻译 (${params.targetLang})`,
          watermark: params.useMask ? 'AI 涂抹消除' : 'AI 智能去水印',
          redraw: 'AI 提示词重绘',
          upscale: `AI 超分增强 (${params.resolution})`,
        };

        pushHistory(
          activeImage.id,
          finalDataUrl,
          outImg.naturalWidth,
          outImg.naturalHeight,
          opNameMap[params.operation],
          { note: data.note }
        );
        setAdjustments(DEFAULT_ADJUSTMENTS);
        setClearMaskSignal((n) => n + 1);
        setCompareMode(true);
        setAiSuccessNote(
          `${opNameMap[params.operation]}已完成（${outImg.naturalWidth} × ${outImg.naturalHeight} px），已自动开启原图对比滑块。`
        );
      } catch (err: unknown) {
        const rawMsg =
          err instanceof Error ? err.message : typeof err === 'string' ? err : '图像处理发生未知错误';
        const msg =
          params.engine === 'local' && params.operation !== 'watermark'
            ? `本地 ONNX 模型运行失败（${rawMsg}）。若首次下载模型受网络限制，可重试或直接切换「云端精修」。`
            : rawMsg;
        setAiError(msg);
      } finally {
        setIsAiProcessing(false);
        setAiStatusText('');
      }
    },
    [activeImage, adjustments, pushHistory]
  );

  const handleMaskChange = useCallback((nextHasMask: boolean, count: number) => {
    setHasMask(nextHasMask);
    setMaskStrokesCount(count);
  }, []);

  const stepActiveImage = (delta: number) => {
    if (!activeImage || images.length <= 1) return;
    const idx = images.findIndex((i) => i.id === activeImage.id);
    const next = images[(idx + delta + images.length) % images.length];
    setActiveId(next.id);
    setAdjustments(DEFAULT_ADJUSTMENTS);
    setCompareMode(false);
    setAiError(null);
    setAiSuccessNote(null);
  };

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-white dark:bg-[#0B0D10] text-zinc-900 dark:text-zinc-100">
      {/* Hidden Global Local File Picker */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,.ico,.bmp,.avif,.svg,.webp"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) {
            handleAddFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {/* 桌面版云端 AI 设置面板（浏览器版不显示） */}
      {isTauriRuntime() && (
        <DesktopAiSettings open={showAiSettings} onClose={() => setShowAiSettings(false)} />
      )}

      {/* Strict 3-Zone Top Navigation Bar */}
      <header className="h-14 px-6 border-b border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101318] flex items-center justify-between gap-8 shrink-0 z-30">
        {/* Zone 1: Brand Lockup (Built-in Icon + Wordmark) */}
        <button
          type="button"
          onClick={() => setView('studio')}
          className="inline-flex items-center gap-2.5 text-base font-bold tracking-tight text-zinc-900 dark:text-zinc-100 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <AuraViewIcon size={28} />
          <span>AuraView</span>
        </button>

        {/* Zone 2: Clean Single-Line Text Navigation Links */}
        <nav className="flex items-center gap-7 text-sm font-medium">
          {(
            [
              { id: 'studio', label: '查看编辑' },
              { id: 'batch', label: '批量转换' },
            ] as Array<{ id: WorkspaceView; label: string }>
          ).map((item) => {
            const active = view === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setView(item.id)}
                className={`relative py-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'text-zinc-950 dark:text-white'
                    : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                }`}
              >
                {item.label}
                {active && (
                  <span className="absolute inset-x-0 bottom-0 h-0.5 bg-blue-600 dark:bg-blue-500 rounded-full" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single Primary CTA */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            disabled={!activeImage}
            onClick={() => {
              if (view !== 'studio') {
                setView('studio');
                setInspectorTab('export');
              } else {
                handleExportCurrent();
              }
            }}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>导出保存</span>
          </button>
        </div>
      </header>

      {/* Main Workspace Area */}
      {view === 'studio' && (
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* Left Compact Vertical Tool Rail */}
          <aside className="w-13 border-r border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101318] flex flex-col items-center justify-between py-3 shrink-0 z-20">
            <div className="flex flex-col items-center gap-1.5">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title="导入本地图片"
                className="w-9 h-9 rounded-lg flex items-center justify-center text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors"
              >
                <FolderPlus className="w-4 h-4" />
              </button>

              <div className="w-6 h-px bg-zinc-200 dark:bg-zinc-800 my-1" />

              <button
                type="button"
                onClick={() => setTool('pan')}
                title="抓手平移查看"
                className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors ${
                  tool === 'pan'
                    ? 'bg-blue-600 text-white'
                    : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                }`}
              >
                <Hand className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setTool(tool === 'crop' ? 'pan' : 'crop');
                  setInspectorTab('adjust');
                }}
                title="裁剪工具"
                className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors ${
                  tool === 'crop'
                    ? 'bg-blue-600 text-white'
                    : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                }`}
              >
                <Crop className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setTool(tool === 'mask' ? 'pan' : 'mask');
                  setInspectorTab('ai');
                }}
                title="AI 涂抹消除画笔"
                className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors ${
                  tool === 'mask'
                    ? 'bg-blue-600 text-white'
                    : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                }`}
              >
                <Eraser className="w-4 h-4" />
              </button>
            </div>

            {isTauriRuntime() && (
              <button
                type="button"
                onClick={() => {
                  openDefaultAppsSettings()
                    .then(() => showToast('已打开 Windows 默认应用设置，请将 AuraView 设为图片查看器'))
                    .catch((err: unknown) =>
                      showToast(`无法打开默认应用设置：${err instanceof Error ? err.message : String(err)}`)
                    );
                }}
                title="设为系统默认看图软件"
                className="w-9 h-9 rounded-lg flex items-center justify-center text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors"
              >
                <AppWindow className="w-4 h-4" />
              </button>
            )}

            {isTauriRuntime() && (
              <button
                type="button"
                onClick={() => setShowAiSettings(true)}
                title="云端 AI 设置（服务商 / 模型 / API Key）"
                className="w-9 h-9 rounded-lg flex items-center justify-center text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors"
              >
                <Sparkles className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setIsDark((d) => !d)}
              title={isDark ? '切换至浅色界面' : '切换至深色暗房界面'}
              className="w-9 h-9 rounded-lg flex items-center justify-center text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </aside>

          {/* Center Canvas + Bottom Filmstrip */}
          <div className="flex-1 flex flex-col min-w-0 min-h-0">
            <StudioCanvas
              image={activeImage}
              adjustments={adjustments}
              tool={tool}
              zoom={zoom}
              onZoomChange={setZoom}
              compareMode={compareMode}
              onToggleCompare={() => setCompareMode((v) => !v)}
              showCheckerboard={showCheckerboard}
              onToggleCheckerboard={() => setShowCheckerboard((v) => !v)}
              brushSize={brushSize}
              maskStrokesCount={maskStrokesCount}
              onMaskChange={handleMaskChange}
              maskExportRef={maskExportRef}
              maskOnlyExportRef={maskOnlyExportRef}
              clearMaskSignal={clearMaskSignal}
              cropRect={cropRect}
              cropAspect={cropAspect}
              onCropRectChange={setCropRect}
              onApplyCrop={handleApplyCrop}
              onCancelCrop={() => {
                setTool('pan');
                setCropRect(INITIAL_CROP);
              }}
              canUndo={canUndo}
              canRedo={canRedo}
              onUndo={handleUndo}
              onRedo={handleRedo}
              isAiProcessing={isAiProcessing}
              aiStatusText={aiStatusText}
              onFilesDrop={handleAddFiles}
              onOpenFilePicker={() => fileInputRef.current?.click()}
              isDark={isDark}
            />

            {/* Bottom Filmstrip Thumbnail Strip */}
            <div className="h-[84px] border-t border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101318] px-3 flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => stepActiveImage(-1)}
                disabled={images.length <= 1}
                aria-label="上一张图片"
                className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-30 shrink-0 transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <div className="flex-1 flex items-center gap-2 overflow-x-auto py-1">
                {images.map((img) => {
                  const selected = activeImage?.id === img.id;
                  return (
                    <div key={img.id} className="relative group shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveId(img.id);
                          setAdjustments(DEFAULT_ADJUSTMENTS);
                          setCompareMode(false);
                          setAiError(null);
                          setAiSuccessNote(null);
                        }}
                        className={`relative block w-[84px] h-[58px] rounded-md overflow-hidden border-2 transition-all ${
                          selected
                            ? 'border-blue-500 ring-2 ring-blue-500/25'
                            : 'border-zinc-200 dark:border-zinc-800 opacity-75 hover:opacity-100'
                        }`}
                      >
                        <img
                          src={img.dataUrl}
                          alt={img.name}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-1.5 py-0.5 text-[10px] text-white truncate text-left">
                          {img.name}
                        </span>
                      </button>
                      {images.length > 1 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRemoveImage(img.id);
                          }}
                          aria-label={`关闭 ${img.name}`}
                          className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-zinc-900 text-white border border-zinc-700 hidden group-hover:flex items-center justify-center hover:bg-red-600 transition-colors"
                        >
                          <X className="w-2.5 h-2.5" />
                        </button>
                      )}
                    </div>
                  );
                })}

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-[74px] h-[58px] rounded-md border border-dashed border-zinc-300 dark:border-zinc-700 hover:border-blue-500 flex flex-col items-center justify-center gap-0.5 text-[11px] text-zinc-500 hover:text-blue-500 shrink-0 transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  <span>导入</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => stepActiveImage(1)}
                disabled={images.length <= 1}
                aria-label="下一张图片"
                className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-30 shrink-0 transition-colors"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Right Precision Inspector Panel */}
          <InspectorPanel
            image={activeImage}
            activeTab={inspectorTab}
            onTabChange={setInspectorTab}
            tool={tool}
            onToolChange={setTool}
            adjustments={adjustments}
            onAdjustmentsChange={setAdjustments}
            onCommitAdjustments={handleCommitAdjustments}
            onRotate={handleRotate}
            onFlip={handleFlip}
            cropAspect={cropAspect}
            onCropAspectChange={handleCropAspectChange}
            brushSize={brushSize}
            onBrushSizeChange={setBrushSize}
            hasMask={hasMask}
            onClearMask={() => setClearMaskSignal((n) => n + 1)}
            onRunAiEdit={handleRunAiEdit}
            isAiProcessing={isAiProcessing}
            aiError={aiError}
            aiSuccessNote={aiSuccessNote}
            onApplyResizeDpi={handleApplyResizeDpi}
            onExportCurrent={handleExportCurrent}
            histogram={histogram}
            onJumpHistory={handleJumpHistory}
            isDark={isDark}
          />
        </div>
      )}

      {view === 'batch' && (
        <BatchProcessor
          images={batchImages}
          onAddFiles={handleBatchAdd}
          onRemoveImage={handleBatchRemove}
        />
      )}

      {view === 'handoff' && <ClaudeHandoffView />}

      {/* Subtle Transient Toast Feedback */}
      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 px-4 py-2 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-medium shadow-xl z-50">
          {toast}
        </div>
      )}
    </div>
  );
}
