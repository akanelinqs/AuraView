import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import {
  CARGO_OPTIMIZATION_SNIPPET,
  TAURI_CONF_SNIPPET,
} from './src/data/claudeHandoffSpec.ts';
import { buildInstruction, type AiEditPayload } from './src/utils/aiPrompt.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/bmp',
]);

const ALLOWED_OPERATIONS = new Set([
  'cutout',
  'recolor',
  'translate',
  'watermark',
  'redraw',
  'upscale',
]);

const ALLOWED_ASPECT_RATIOS = new Set([
  '1:1',
  '3:4',
  '4:3',
  '9:16',
  '16:9',
]);

const ALLOWED_RESOLUTIONS = new Set(['1K', '2K', '4K']);



function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('MISSING_API_KEY');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function startServer() {
  const app = express();

  app.use(express.json({ limit: '24mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      service: 'AuraView AI Engine',
      hasApiKey: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  // Allowlisted full-project handoff ZIP bundler (strictly excludes .env, secrets, node_modules, dist, symlinks)
  app.get('/api/export-handoff-zip', (_req: Request, res: Response) => {
    try {
      const zipBuffer = buildHandoffKitZip(__dirname);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="AuraView_Claude_Handoff_Kit.zip"'
      );
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Length', String(zipBuffer.length));
      res.send(zipBuffer);
    } catch (err) {
      console.error('[Handoff ZIP Error]', err);
      res.status(500).json({ error: '打包交付压缩包失败，请稍后重试。' });
    }
  });

  app.post('/api/ai-edit', async (req: Request, res: Response) => {
    try {
      const body = req.body as Partial<AiEditPayload>;

      if (!body || typeof body !== 'object') {
        res.status(400).json({ error: '无效的请求体。' });
        return;
      }

      const operation = body.operation;
      if (!operation || !ALLOWED_OPERATIONS.has(operation)) {
        res.status(400).json({ error: '不支持的 AI 编辑操作类型。' });
        return;
      }

      if (!body.imageBase64 || typeof body.imageBase64 !== 'string') {
        res.status(400).json({ error: '缺少源图片数据。' });
        return;
      }

      if (body.imageBase64.length > 18 * 1024 * 1024) {
        res.status(413).json({ error: '图片体积过大，请缩小分辨率后重试（建议 12MB 以内）。' });
        return;
      }

      const mimeType =
        typeof body.mimeType === 'string' && ALLOWED_MIME_TYPES.has(body.mimeType)
          ? body.mimeType
          : 'image/png';

      if (operation === 'redraw' && (!body.prompt || !body.prompt.trim())) {
        res.status(400).json({ error: '请输入 AI 重绘提示词。' });
        return;
      }

      const ai = getAiClient();
      const useHdModel = body.qualityTier === 'hd' || operation === 'upscale';
      const model = useHdModel ? 'gemini-nano-banana-2.1' : 'gemini-3.1-flash-lite-image';

      const instruction = buildInstruction({
        operation,
        imageBase64: body.imageBase64,
        mimeType,
        maskOverlayBase64: body.maskOverlayBase64,
        prompt: body.prompt,
        targetLang: body.targetLang,
        cutoutBg: body.cutoutBg,
        customBgHex: body.customBgHex,
        qualityTier: body.qualityTier,
        resolution: body.resolution,
        aspectRatio: body.aspectRatio,
      });

      const parts: Array<
        | { inlineData: { data: string; mimeType: string } }
        | { text: string }
      > = [
        {
          inlineData: {
            data: body.imageBase64,
            mimeType,
          },
        },
      ];

      if (
        operation === 'watermark' &&
        typeof body.maskOverlayBase64 === 'string' &&
        body.maskOverlayBase64.length > 0 &&
        body.maskOverlayBase64.length <= 18 * 1024 * 1024
      ) {
        parts.push({
          inlineData: {
            data: body.maskOverlayBase64,
            mimeType: 'image/png',
          },
        });
      }

      parts.push({ text: instruction });

      const config: {
        imageConfig?: {
          aspectRatio?: string;
          imageSize?: string;
        };
      } = {};

      if (useHdModel) {
        const imageSize =
          body.resolution && ALLOWED_RESOLUTIONS.has(body.resolution)
            ? body.resolution
            : '2K';
        const imageConfig: { aspectRatio?: string; imageSize?: string } = { imageSize };
        if (body.aspectRatio && ALLOWED_ASPECT_RATIOS.has(body.aspectRatio)) {
          imageConfig.aspectRatio = body.aspectRatio;
        }
        config.imageConfig = imageConfig;
      } else if (body.aspectRatio && ALLOWED_ASPECT_RATIOS.has(body.aspectRatio)) {
        config.imageConfig = { aspectRatio: body.aspectRatio };
      }

      const response = await ai.models.generateContent({
        model,
        contents: { parts },
        ...(Object.keys(config).length > 0 ? { config } : {}),
      });

      let outputImageBase64: string | null = null;
      let outputMimeType = 'image/png';
      const notes: string[] = [];

      const responseParts = response.candidates?.[0]?.content?.parts ?? [];
      for (const part of responseParts) {
        if (part.inlineData?.data && !outputImageBase64) {
          outputImageBase64 = part.inlineData.data;
          outputMimeType = part.inlineData.mimeType ?? 'image/png';
        } else if (part.text) {
          notes.push(part.text.trim());
        }
      }

      if (!outputImageBase64) {
        res.status(502).json({
          error:
            notes.join(' ') ||
            'AI 模型未返回编辑后的图像，请调整提示词或换一张图片再试。',
        });
        return;
      }

      res.json({
        imageDataUrl: `data:${outputMimeType};base64,${outputImageBase64}`,
        mimeType: outputMimeType,
        modelUsed: model,
        requiresChromaKey: operation === 'cutout' && (body.cutoutBg ?? 'transparent') === 'transparent',
        note: notes.join('\n').trim() || undefined,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      if (message === 'MISSING_API_KEY') {
        res.status(500).json({
          error: '服务器未检测到 GEMINI_API_KEY，请在 Settings > Secrets 面板配置 API Key。',
        });
        return;
      }
      if (message.includes('PERMISSION_DENIED') || message.includes('API_KEY_INVALID') || message.includes('403')) {
        res.status(403).json({
          error: 'API Key 权限不足或无效，请在 Settings > Secrets 面板检查并选择有效的付费 API Key。',
        });
        return;
      }
      if (message.includes('RESOURCE_EXHAUSTED') || message.includes('429')) {
        res.status(429).json({
          error: 'AI 图像编辑配额已用尽或频率受限，请稍后重试或切换至已启用结算的 API Key。',
        });
        return;
      }
      console.error('[AI Edit Error]', message);
      res.status(500).json({
        error: `AI 图像处理失败：${message.slice(0, 220)}`,
      });
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AuraView server running on http://0.0.0.0:${PORT}`);
  });
}

// ============================================================
// Pure-Node UTF-8 ZIP Builder (Zero shell execution, allowlist only)
// ============================================================
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeCrc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZipBuffer(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const normalizedName = entry.name.replace(/\\/g, '/');
    const nameBuf = Buffer.from(normalizedName, 'utf8');
    const crc = computeCrc32(entry.data);
    const size = entry.data.length;

    // Local File Header (UTF-8 flag 0x0800)
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8); // STORE
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(size, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    localChunks.push(local, entry.data);

    // Central Directory Header
    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(size, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    centralChunks.push(central);
    offset += local.length + entry.data.length;
  }

  const centralDirSize = centralChunks.reduce((acc, b) => acc + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, ...centralChunks, eocd]);
}

function buildHandoffKitZip(projectRoot: string): Buffer {
  const baseDir = path.resolve(projectRoot);
  const rootPrefix = 'AuraView_Claude_Handoff_Kit/';
  const entries: Array<{ name: string; data: Buffer }> = [];

  const allowlistedFiles = [
    'CLAUDE.md',
    'CLAUDE_HANDOFF_AURAVIEW.md',
    'PROMPT_FOR_CLAUDE.txt',
    'index.html',
    'package.json',
    'tsconfig.json',
    'vite.config.ts',
    '.env.example',
    '.gitignore',
    'server.ts',
    'public/auraview-icon.svg',
  ];

  for (const rel of allowlistedFiles) {
    const abs = path.resolve(baseDir, rel);
    if (!abs.startsWith(baseDir + path.sep)) continue;
    if (!fs.existsSync(abs)) continue;
    const stat = fs.lstatSync(abs);
    if (!stat.isFile() || stat.isSymbolicLink()) continue;
    entries.push({
      name: `${rootPrefix}${rel}`,
      data: fs.readFileSync(abs),
    });
  }

  // Recursively collect all files inside src/ (strictly confined, no dotfiles or symlinks)
  const srcRoot = path.resolve(baseDir, 'src');
  const walkSrc = (currentDir: string) => {
    if (!fs.existsSync(currentDir)) return;
    const dirEntries = fs.readdirSync(currentDir);
    for (const item of dirEntries) {
      if (item.startsWith('.')) continue;
      const abs = path.resolve(currentDir, item);
      if (!abs.startsWith(srcRoot + path.sep)) continue;
      const stat = fs.lstatSync(abs);
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        walkSrc(abs);
      } else if (stat.isFile()) {
        const rel = path.relative(baseDir, abs).replace(/\\/g, '/');
        entries.push({
          name: `${rootPrefix}${rel}`,
          data: fs.readFileSync(abs),
        });
      }
    }
  };
  walkSrc(srcRoot);

  // Include ready-to-use Tauri v2 minimal-size configuration references
  entries.push({
    name: `${rootPrefix}tauri-templates/Cargo.toml.reference`,
    data: Buffer.from(CARGO_OPTIMIZATION_SNIPPET, 'utf8'),
  });
  entries.push({
    name: `${rootPrefix}tauri-templates/tauri.conf.json.reference`,
    data: Buffer.from(TAURI_CONF_SNIPPET, 'utf8'),
  });

  return buildZipBuffer(entries);
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
