export type WorkspaceView = 'studio' | 'batch' | 'handoff';

export type InspectorTab = 'ai' | 'adjust' | 'export' | 'info';

export type CanvasTool = 'pan' | 'crop' | 'mask';

export type ExportFormat = 'png' | 'jpeg' | 'webp' | 'avif' | 'bmp' | 'ico';

export type AiOperation = 'cutout' | 'recolor' | 'watermark' | 'translate' | 'redraw' | 'upscale';

export type EngineMode = 'local' | 'cloud';

export type CutoutBgOption = 'transparent' | 'white' | 'blue' | 'red' | 'gray';

export type QualityTier = 'fast' | 'hd';

export type HdResolution = '1K' | '2K' | '4K';

export interface ImageAdjustments {
  brightness: number; // -100 to 100
  contrast: number;   // -100 to 100
  saturation: number; // -100 to 100
  warmth: number;     // -100 to 100
  blur: number;       // 0 to 10
  sharpen: number;    // 0 to 100
  vignette: number;   // 0 to 100
  grayscale: number;  // 0 to 100
}

export const DEFAULT_ADJUSTMENTS: ImageAdjustments = {
  brightness: 0,
  contrast: 0,
  saturation: 0,
  warmth: 0,
  blur: 0,
  sharpen: 0,
  vignette: 0,
  grayscale: 0,
};

export interface HistoryEntry {
  id: string;
  label: string;
  dataUrl: string;
  width: number;
  height: number;
  timestamp: number;
  note?: string;
}

export interface StudioImage {
  id: string;
  name: string;
  originalFormat: string;
  originalSizeBytes: number;
  width: number;
  height: number;
  dpi: number;
  dataUrl: string;
  originalDataUrl: string;
  history: HistoryEntry[];
  historyIndex: number;
  recommendedFeature?: string;
  /** 桌面版：原始磁盘路径，用于复用已打开的图片 */
  sourcePath?: string;
  /** 桌面版：同目录占位项，尚未解码全图 */
  pending?: boolean;
}

export interface CropRect {
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  w: number; // normalized 0..1
  h: number; // normalized 0..1
}

export interface HistogramData {
  r: Uint32Array;
  g: Uint32Array;
  b: Uint32Array;
  luma: Uint32Array;
  maxVal: number;
}
