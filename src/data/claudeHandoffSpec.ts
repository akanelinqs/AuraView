export interface ArchitectureComparisonRow {
  framework: string;
  installerSize: string;
  idleMemory: string;
  coldStart: string;
  imagePerf: string;
  verdict: string;
  recommended?: boolean;
}

export const ARCHITECTURE_COMPARISON: ArchitectureComparisonRow[] = [
  {
    framework: 'Tauri v2 (Rust + 系统 WebView2 + React)',
    installerSize: '5 – 11 MB (NSIS .exe)',
    idleMemory: '45 – 85 MB',
    coldStart: '< 0.4 秒',
    imagePerf: 'Rust SIMD 多线程编解码，40MB 大图秒开不卡顿',
    verdict: '首选推荐',
    recommended: true,
  },
  {
    framework: 'Electron (Chromium + Node.js)',
    installerSize: '95 – 160 MB',
    idleMemory: '220 – 450 MB',
    coldStart: '1.5 – 2.8 秒',
    imagePerf: '依赖 Node Sharp/WASM，内存峰值高',
    verdict: '体积过大',
  },
  {
    framework: 'PyQt6 / PySide6 + PyInstaller',
    installerSize: '70 – 140 MB',
    idleMemory: '110 – 200 MB',
    coldStart: '2.0 – 4.0 秒',
    imagePerf: 'UI 自定义与 GPU 画布交互开发成本较高',
    verdict: '启动偏慢',
  },
  {
    framework: 'C++ / Qt6 原生开发',
    installerSize: '18 – 35 MB',
    idleMemory: '30 – 60 MB',
    coldStart: '< 0.3 秒',
    imagePerf: '极致性能，但 Claude 迭代开发与测试周期长',
    verdict: '研发周期长',
  },
];

export const DEV_TEST_PHASES = [
  {
    phase: '01. 浏览器极速开发与测试阶段（当前原型方案）',
    duration: '日常开发与 UI / AI 联调',
    command: 'npm run dev',
    summary:
      '前端 React + Canvas 与 AI 代理接口完全运行在本地浏览器（毫秒级热重载），无需等待 Rust 编译即可验证所有查看、缩放、裁剪、调色、格式转换、AI 抠图/翻译/去水印/重绘交互逻辑。',
    checkpoints: [
      '通过抽象 StorageAdapter / ImageBridge 层隔离浏览器 File API 与本地文件系统',
      '使用 Vitest 跑通编解码、DPI 写入、尺寸缩放、历史栈撤销的自动化单元测试',
      'AI 接口走统一 HTTP 适配器，支持切换 Gemini / OpenAI / 本地 ONNX 模型',
    ],
  },
  {
    phase: '02. Tauri 本地桥接联调阶段',
    duration: '功能定型后接入本地能力',
    command: 'npx tauri dev',
    summary:
      '一键套壳 Tauri v2，接入 Rust 高性能图像管线（image + fast_image_resize + kamadak-exif + resvg），实现文件夹前后翻页、Windows 右键“打开方式”关联、无感读写 HEIC/RAW/TIFF/PSD/AVIF。',
    checkpoints: [
      'Rust 侧采用异步线程池 (rayon) 处理批量转换与大图缩略图预缓存，确保主线程零卡顿',
      '所有 Rust Command 使用 Result<T, AppError> 统一错误返回，杜绝 unwrap() 防止闪退',
      '大尺寸图片自动生成 GPU 友好级联 mipmap 纹理，防止显存溢出',
    ],
  },
  {
    phase: '03. 最小体积 EXE 打包交付阶段',
    duration: '最终发布打包',
    command: 'npx tauri build --bundles nsis',
    summary:
      '开启 Cargo LTO + strip 符号裁剪 + NSIS LZMA 压缩，生成单文件轻量级 Windows 安装包（约 5–11 MB），复用 Windows 10/11 内置 Edge WebView2 运行时，免额外打包百兆浏览器内核。',
    checkpoints: [
      '输出轻量 NSIS 安装程序（支持一键安装/卸载与默认图片格式文件关联）',
      '可选输出绿色免安装单文件 Portable .exe，拷贝即用',
      '支持可选插件化按需下载本地离线抠图模型（RMBG/BiRefNet ONNX），不撑大主安装包体积',
    ],
  },
];

export interface HybridEngineTier {
  tier: string;
  latency: string;
  installerImpact: string;
  tasks: string;
  techStack: string;
}

export const HYBRID_ENGINE_TIERS: HybridEngineTier[] = [
  {
    tier: 'Tier 1 · 纯本地毫秒算法（内置）',
    latency: '10 – 120 ms（零等待）',
    installerImpact: '0 MB（纯代码内置）',
    tasks: '透明 PNG 零损秒换底色、涂抹消除角标/日期水印（纹理块匹配修补）、裁剪/旋转/调色/DPI 与批量格式转换',
    techStack: 'Rust image / fast_image_resize + 前端 Canvas Exemplar 纹理块修补 & Alpha 合成',
  },
  {
    tier: 'Tier 2 · 本地轻量 ONNX 离线模型（首次按需下载）',
    latency: '0.3 – 1.5 秒（DirectML GPU / WASM）',
    installerImpact: '主 .exe +0 MB（首次下载至 %APPDATA%，空闲 60s 自动卸载释放内存）',
    tasks: '复杂背景发丝级离线抠图（替代 Python rembg）、复杂纹理离线去水印（LaMa 远优于 OpenCV 模糊涂抹）、本地 2×/4× 超分',
    techStack: 'Rust ort (ONNX Runtime + DirectML) + RMBG-1.4 / BiRefNet-lite / LaMa-FP16（支持国内镜像与 SHA-256 校验）',
  },
  {
    tier: 'Tier 3 · 云端多模态大模型（按需调用）',
    latency: '4 – 12 秒',
    installerImpact: '0 MB',
    tasks: '图片文字原位排版翻译、自然语言提示词自由重绘、风格迁移与大面积语义补全',
    techStack: 'Gemini Image Editing API（通过统一 Adapter 支持按需切换供应商）',
  },
];

export const DESKTOP_REQUIREMENTS_CHECKLIST = [
  {
    title: '100% 保留当前前端界面',
    detail:
      '直接复用现有 src/ 中的 React + Tailwind + Canvas 代码，严禁重画布局或简化现有交互，仅通过 src/bridge/nativeBridge.ts 将文件读写、目录扫描和导出切换为 Rust 原生指令。',
  },
  {
    title: 'Windows 系统默认看图软件',
    detail:
      'NSIS 安装包自动注册 PNG/JPG/WebP/GIF/BMP/AVIF/SVG/ICO/TIFF 关联，并在应用设置内提供一键打开 Windows 默认应用设置（ms-settings:defaultapps）的快捷引导。',
  },
  {
    title: '双击秒开、单实例与同目录翻页',
    detail:
      '集成 tauri-plugin-single-instance，双击图片时由 Rust 读取启动路径毫秒级首屏渲染，同时后台异步扫描所在文件夹构建缩略图序列，连续双击多图复用当前窗口不重复弹窗。',
  },
  {
    title: '桌面版自定义 AI 模型与多服务商',
    detail:
      '在最终本地 .exe 中提供「模型设置」面板，支持切换服务商（Gemini / OpenAI 兼容 / 自定义 Base URL / 本地 ComfyUI）、按任务分别指定模型名称与连通性测试，用户凭证经 Rust keyring 写入 Windows 系统凭据管理器加密保存。',
  },
];

export const CARGO_OPTIMIZATION_SNIPPET = `[profile.release]
panic = "abort"        # 移除 unwind 展开表，显著减小体积
codegen-units = 1      # 最大化跨模块编译优化
lto = true             # 开启链接时优化 (Link-Time Optimization)
opt-level = "z"        # 针对最小二进制体积优化
strip = true           # 自动剥离调试符号

[dependencies]
tauri = { version = "2", features = ["protocol-asset"] }
tauri-plugin-dialog = "2"
tauri-plugin-fs = "2"
tauri-plugin-single-instance = "2"
serde = { version = "1", features = ["derive"] }
reqwest = { version = "0.12", default-features = false, features = ["json", "rustls-tls"] }
keyring = "3"          # 调用 Windows 系统凭据管理器安全加密保存用户模型凭证
image = { version = "0.25", default-features = false, features = ["png", "jpeg", "webp", "bmp", "ico", "gif", "tiff", "avif"] }
fast_image_resize = { version = "5", features = ["image"] }
rayon = "1.10"
# 可选本地离线 AI 推理（DirectML 调用 Windows 集显/独显，模型文件按需下载不打进 .exe）：
# ort = { version = "2.0.0-rc", features = ["directml", "download-binaries"] }`;

export const TAURI_CONF_SNIPPET = `{
  "$schema": "https://schema.tauri.app/config/2",
  "productName": "AuraView",
  "version": "1.0.0",
  "identifier": "com.auraview.studio",
  "build": {
    "beforeDevCommand": "npm run dev",
    "devUrl": "http://localhost:3000",
    "beforeBuildCommand": "npm run build",
    "frontendDist": "../dist"
  },
  "app": {
    "windows": [
      {
        "title": "AuraView",
        "width": 1360,
        "height": 860,
        "minWidth": 980,
        "minHeight": 640,
        "dragDropEnabled": true
      }
    ]
  },
  "bundle": {
    "active": true,
    "targets": ["nsis"],
    "icon": [
      "icons/32x32.png",
      "icons/128x128.png",
      "icons/128x128@2x.png",
      "icons/icon.ico"
    ],
    "windows": {
      "webviewInstallMode": { "type": "downloadBootstrapper" },
      "nsis": {
        "compression": "lzma",
        "languages": ["SimpChinese", "English"],
        "installMode": "currentUser"
      }
    },
    "fileAssociations": [
      {
        "ext": ["png", "jpg", "jpeg", "webp", "bmp", "gif", "ico", "avif", "tiff", "svg"],
        "name": "AuraView Image",
        "role": "Editor"
      }
    ]
  }
}`;

export const FULL_CLAUDE_HANDOFF_MARKDOWN = `# AuraView — 轻量级本地图片查看与 AI 编辑器开发交付文档 (For Claude)

## 1. 项目目标与核心约束
开发一款面向 Windows 的本地轻量级图片查看与 AI 图像编辑器（最终交付本地 \`.exe\` 安装包），满足以下硬性指标：
- **安装包极致轻量**：采用 **Tauri v2 (Rust + 系统原生 WebView2 + React + Vite + TypeScript)**，最终 NSIS \`.exe\` 安装包控制在 **5–11 MB**（远小于 Electron 的 120MB+）。
- **操作流畅、不卡顿、不闪退**：
  - 所有 Rust 命令严格禁止 \`.unwrap()\` / \`.expect()\`，统一使用 \`thiserror\` + \`Result<T, String>\` 返回可恢复错误。
  - 大图（>20MP）采用 Rust \`fast_image_resize\` SIMD 缩放与 \`rayon\` 后台线程池解码，前端画布使用 GPU 合成（\`transform: translate3d / scale\`）保证 60fps 缩放拖拽。
  - 严格限制单张预览图内存缓存与历史栈上限（默认最近 20 步并支持磁盘临时快照），防止 OOM 闪退。
- **开发期极简测试方案**：
  - 阶段 1：纯 Web 模式（\`npm run dev\`）在浏览器中毫秒级热重载调试 UI、画布交互、调色/格式转换与 AI 接口；
  - 阶段 2：通过 \`window.__TAURI_INTERNALS__\` 环境检测自动切换至 Rust 原生指令（\`npx tauri dev\`）；
  - 阶段 3：功能验收完成后执行 \`npx tauri build --bundles nsis\` 一键打包最终 \`.exe\`。

---

## 2. 功能需求清单

### 2.1 基础图片查看与常规编辑（全部离线本地处理）
1. **多格式查看与浏览**：
   - 支持格式：\`PNG / JPG / JPEG / WebP / GIF / BMP / SVG / AVIF / ICO / TIFF\`（后续可扩展 \`HEIC\`）。
   - 查看交互：滚轮围绕鼠标焦点缩放（10%–800%）、拖拽平移、适应窗口 / 1:1 原始像素、左右 90° 旋转、水平/垂直翻转、文件夹内方向键上下张切换、底部胶片缩略图条、拖拽打开与 Windows 文件关联双击打开。
   - 实时信息检查：分辨率、像素总量、文件大小、DPI、实时 RGB + 亮度直方图、编辑前后对比滑块（Before/After Split View）。
2. **基础调色与裁剪**：
   - 亮度、对比度、饱和度、色温、模糊、锐化（Unsharp Mask）、暗角、灰度滤镜。
   - 自由裁剪与固定比例裁剪（1:1、4:3、16:9、3:4、9:16）及三分线辅助网格。
   - 多步撤销/重做（\`Ctrl+Z\` / \`Ctrl+Y\`）。
3. **改尺寸、改分辨率（DPI）与格式转换**：
   - 自定义宽高像素（支持锁定纵横比）、百分比缩放、常用尺寸预设（4K / 2K / 1080P / 电商主图 / 一寸证件照）。
   - 真实写入物理分辨率 DPI（72 / 150 / 300 / 600 DPI，支持 PNG \`pHYs\` 块与 JPEG \`JFIF APP0\` 头注入）。
   - 格式转换导出：\`PNG / JPEG / WebP / AVIF / BMP / ICO\`，支持压缩质量调节与导出体积实时预估。
   - **批量处理模式**：支持多图一次性统一改尺寸、改格式、改 DPI 并导出至目标目录或 ZIP。

### 2.2 智能编辑模块：三级混合引擎架构（兼顾画质、极小体积与低内存）
为了解决纯像素算法在复杂背景上效果差、而云端大模型等待久的问题，同时避免引入臃肿的 Python 运行时或撑大 \`.exe\` 安装包，采用 **三级分层执行架构**：
1. **Tier 1 · 纯本地毫秒算法（内置，10–120 ms，+0 MB 体积）**：
   - **透明 PNG 一键换底色**：已抠图透明结果约 10ms 零损耗合成纯白/证件蓝/证件红/任意色值。
   - **轻量纹理块修补去水印（Exemplar Patch-Copy）**：针对日期戳、小角标直接采样周边像素纹理无缝修补。
2. **Tier 2 · 本地轻量 ONNX 离线模型（首次按需下载至 \`%APPDATA%\\AuraView\\models\\\`，主 .exe +0 MB）**：
   - **严禁打包 Python \`rembg\`（会导致安装包暴涨至 150–300 MB）**，改由 Rust 侧直接集成 \`ort\`（ONNX Runtime + DirectML Windows 集显/独显通用加速）。
   - **本地抠图**：按需下载 \`RMBG-1.4\` 或 \`BiRefNet-lite\` 量化 ONNX（约 40–80 MB，精度高于老旧 \`U²-Net\`，处理石材、草地、发丝边缘干净利落）。
   - **本地去水印**：**明确弃用传统 \`OpenCV inpainting\`（在复杂纹理上极易产生明显涂抹糊块）**，改用按需下载的 \`LaMa-FP16\` ONNX（约 50–80 MB）配合用户画笔蒙版，1 秒内高质量重建背景纹理。
   - **防卡顿与防内存驻留硬性要求**：
     - 推理任务必须在后台工作线程执行，严禁阻塞 UI 主线程；
     - 推理完成后启动 **60 秒空闲自动卸载计时器**，超时主动释放 ONNX Session 占用的 300–600 MB 内存/显存，保证日常看图时常驻内存始终 < 80 MB；
     - 模型下载器必须支持可配置国内镜像源、断点续传、可视化进度条与 **SHA-256 哈希完整性校验**，损坏文件自动重下防止推理崩溃。
3. **Tier 3 · 云端多模态大模型（按需调用，处理强语义任务）**：
   - **图片文字原位翻译**：识别图中多语种文字并按原始字体、透视与光照自然重绘替换。
   - **AI 提示词直接重绘（Img2Img）**：支持自然语言风格化重绘、光影改造与复杂场景编辑。
   - **复杂场景兜底精修**：当本地模型难以处理大面积遮挡或全图平铺水印时，一键切换云端精修。

### 2.3 Windows 系统默认看图器体验规范（必做）
1. **100% 复用当前 UI**：必须直接基于随本规格书交付的 \`src/\` 前端原型工程构建，完整保留当前深浅双主题、三栏工作台、GPU 画布缩放/对比滑块、直方图与批量转换界面，禁止重做低配界面。
2. **系统默认看图 \`.exe\` 关联**：
   - 在 \`tauri.conf.json\` 中配置 \`bundle.fileAssociations\` 覆盖 \`png / jpg / jpeg / webp / gif / bmp / avif / ico / tiff / svg\`，打包 NSIS 安装程序注册文件图标与右键「打开方式」。
   - 在应用设置中提供一个「设为系统默认看图软件」引导按钮，点击后调用系统命令打开 \`ms-settings:defaultapps\`，方便用户一键完成 Windows 10/11 默认应用确认。
3. **命令行秒开与同目录翻页**：
   - Rust 入口读取 \`std::env::args()\` 中的双击图片路径，优先把该文件送入前端画布首屏渲染（目标 < 300ms），随后由后台线程异步扫描同文件夹内的其余图片并按系统自然排序填充底部胶片条，支持键盘 \`← / →\` 与鼠标滚轮翻页。
4. **单实例接管（Single Instance）**：
   - 接入 \`tauri-plugin-single-instance\`，当应用已运行时用户再次双击其他图片，直接向已有窗口发送 \`open-file\` 事件并聚焦窗口，避免弹出多个重复窗口造成内存飙升。

### 2.4 桌面版自定义 AI 服务商、模型选择与凭证管理（仅限最终本地 .exe）
1. **多供应商统一适配器（Rust \`ai_client.rs\`）**：
   - 支持用户在桌面端「模型设置」面板中自由添加、切换与测试 AI 服务商，内置预设协议：
     - **Google Gemini 原生协议**（支持自定义模型 ID 与 1K/2K/4K 输出档位）
     - **OpenAI 图像编辑兼容协议**（支持填写任意第三方中转 / 聚合平台的 \`Base URL\` 与自定义模型名）
     - **本地自建服务**（支持对接本机 ComfyUI / SD WebUI API）
   - 支持按任务维度独立绑定模型（例如：文字翻译指定模型 A、提示词重绘指定模型 B、超分走本地 ONNX），并内置「测试连通性」与超时重试机制。
2. **凭证安全存储**：
   - 用户在本地 \`.exe\` 中配置的个人服务凭证必须通过 Rust \`keyring\`（Windows 系统凭据管理器 / DPAPI）加密保存，严禁以明文写入普通 JSON/INI 文件，也不在日志中打印；所有模型网络请求统一由 Rust \`reqwest\` 后端直发，彻底规避前端跨域问题。

---

## 3. 推荐工程目录结构（复用当前 React + Vite 代码）

\`\`\`text
auraview/
├── public/
│   └── auraview-icon.svg       # 矢量 Favicon 与托盘图标源文件
├── src/                        # 前端 React + TypeScript + Tailwind v4（100% 复用当前原型）
│   ├── assets/images/          # 内置高分辨率 AuraView 应用图标原稿（用于 npx tauri icon 生成 .ico）
│   ├── bridge/
│   │   └── nativeBridge.ts     # 自动适配 Web File API 与 Tauri Rust Commands
│   ├── components/
│   │   ├── AuraViewIcon.tsx    # 内置品牌图标组件与透明圆角 PNG/ICO 导出工具
│   │   ├── StudioCanvas.tsx    # GPU 缩放/平移/裁剪/涂抹蒙版/前后对比画布
│   │   ├── InspectorPanel.tsx  # 智能编辑（本地模型 + 云端精修）/ 调色 / 导出 / 历史
│   │   ├── BatchProcessor.tsx  # 多图批量尺寸格式转换
│   │   └── DesktopSettings.tsx # 阶段 2 新增：默认看图引导 + 自定义 AI 模型与服务商配置
│   ├── utils/
│   │   ├── imageEngine.ts      # Canvas 管线 + Exemplar 纹理修补去水印 + DPI/BMP/ICO 引擎
│   │   └── localOnnxEngine.ts  # 浏览器测试期本地 ONNX 抠图/换底引擎（Tauri 下切至 Rust ort）
├── src-tauri/                  # 阶段 2 引入的 Rust 桌面壳
│   ├── icons/                  # 由 AuraView 图标生成的 icon.ico 与多尺寸 PNG（EXE/任务栏/文件关联图标）
│   ├── Cargo.toml              # 开启 lto=true, opt-level="z", strip=true 极小体积配置
│   ├── tauri.conf.json         # NSIS LZMA 安装包与图片文件格式关联配置
│   └── src/
│       ├── main.rs             # 单实例插件注册 + 启动命令行图片路径接收
│       ├── commands/
│       │   ├── fs_io.rs        # 扫描同目录图片列表、异步读取元数据与缩略图
│       │   ├── image_ops.rs    # Rust SIMD 高速缩放、格式转码、AVIF/TIFF/DPI 写入
│       │   ├── onnx_runner.rs  # 按需下载(镜像+SHA256)运行 RMBG/LaMa ONNX + 60s 空闲自动卸载
│       │   └── ai_client.rs    # 多供应商模型路由 + keyring 加密凭证管理 + 请求转发
│       └── error.rs            # 统一 AppError，杜绝 panic 闪退
└── package.json
\`\`\`

---

## 4. 给 Claude Code 的直接开发指令（复制即用）

\`\`\`text
请严格基于以上 AuraView 规格书与当前目录中已有的 src/ 前端代码，按三阶段交付最终 Windows 轻量级 .exe：
1. 【保留界面、图标与本地测试】100% 保留当前 src/ 全部视觉样式、内置 AuraView 应用图标与交互体验，抽象 src/bridge/nativeBridge.ts 使文件打开、目录翻页、保存导出在浏览器 (npm run dev) 与 Tauri 下自动切换，并通过 npm run lint && npm run build。
2. 【Tauri v2 桌面化与默认看图】初始化 src-tauri/，并基于内置 AuraView 图标生成 src-tauri/icons/icon.ico 及多尺寸 PNG（用于 .exe、任务栏与安装向导），同时实现：
   - tauri-plugin-single-instance 单实例接管 + 启动参数秒开双击图片 + 后台扫描同目录实现左右键无缝翻页；
   - Rust image + fast_image_resize + rayon 异步编解码与批量导出（禁止任何 unwrap()，统一返回中文可恢复错误）；
   - 设置面板新增「设为系统默认看图软件（跳转 ms-settings:defaultapps）」引导及「自定义 AI 服务商与模型配置」（支持 Gemini / OpenAI 兼容自定义 Base URL / 按任务选模型 / 测试连通性，凭证使用 Rust keyring 写入 Windows 凭据管理器加密保存）；
   - 集成 Rust ort (ONNX Runtime + DirectML) 实现本地离线小模型推理（严禁引入 Python rembg，亦不用模糊的 OpenCV inpainting）：首次使用时按需下载 RMBG-1.4/BiRefNet-lite（抠图）与 LaMa-FP16（画笔去水印）至 %APPDATA%\\AuraView\\models\\（支持国内镜像与 SHA-256 校验），并在推理空闲 60 秒后自动卸载释放内存；
3. 【最小体积打包验证】在 Cargo.toml 开启 lto=true, opt-level="z", strip=true, panic="abort"，在 tauri.conf.json 配置 NSIS LZMA 压缩与常见图片格式 fileAssociations，执行 npx tauri build --bundles nsis 并确认最终安装包控制在 5–11 MB 且高分辨率大图操作流畅无闪退。
\`\`\`
`;

export const CLAUDE_STARTER_PROMPT = `请先完整阅读项目根目录的 CLAUDE.md 和 CLAUDE_HANDOFF_AURAVIEW.md，再检查当前目录中已有的 src/ 前端代码与内置 AuraView 图标资产。

你的任务是基于当前代码将其开发并打包为 Windows 本地轻量级 .exe 安装包（Tauri v2 + Rust），核心要求如下：
1. 【100% 还原界面与体验】直接复用现有 src/ 全部界面、深浅双主题、AuraView 名称与内置图标、画布交互（缩放/拖拽/裁剪/涂抹/前后对比/直方图/批量转换）及所有已实现功能，绝对不要重画或简化界面。
2. 【开发期保持简便测试】先抽象 src/bridge/nativeBridge.ts，保证浏览器 npm run dev 仍可正常快速测试，同时在 Tauri 模式下自动切换至 Rust 原生能力。
3. 【系统默认看图 + 秒开不卡顿】接入 Tauri v2、单实例接管、命令行双击秒开与同目录左右键无缝翻页、文件格式关联、应用内一键跳转 Windows 默认应用设置（ms-settings:defaultapps），并用内置 AuraView 图标生成 .exe / 任务栏 / 文件关联所需的 icon.ico 与 PNG。
4. 【本地离线 ONNX 小模型】使用 Rust ort (DirectML) 实现按需下载至 %APPDATA%\\AuraView\\models\\（支持国内镜像与 SHA-256 校验）：抠图用 RMBG-1.4 / BiRefNet-lite，去水印用 LaMa-FP16（不要打包 Python rembg，也不要用模糊的 OpenCV inpainting），并在推理空闲 60 秒后自动卸载释放内存。
5. 【桌面版自定义 AI 模型与 Key】在桌面设置面板中支持用户自由选择服务商（Gemini / OpenAI 兼容自定义 Base URL / 本地服务）、自定义模型名、测试连通性，并使用 Rust keyring 加密保存 Key 到 Windows 凭据管理器。
6. 【极小体积稳定打包】Rust 严禁 unwrap() 防止闪退，开启 lto / opt-level="z" / strip / NSIS LZMA 压缩，最终输出 5–11 MB 轻量级 .exe 安装包。

请先向我汇报你的分步实施计划并确认环境依赖，然后再开始按阶段编码与验证。`;

export const CLAUDE_SUBMISSION_STEPS = [
  {
    step: '第 1 步',
    title: '一键下载完整交付包并解压',
    detail:
      '点击本页右上角「一键打包下载完整交付包 (.zip)」，解压得到 AuraView_Claude_Handoff_Kit 文件夹（已内置 100% 当前前端源码、AuraView 图标原稿、CLAUDE.md、交付规格书、Tauri 配置模板，且自动排除任何私密密钥）。',
  },
  {
    step: '第 2 步',
    title: '用 Claude Code 打开解压后的文件夹',
    detail:
      '最推荐方式：在解压目录中打开终端输入 claude（Claude Code CLI），或用 Cursor / Claude Desktop 打开整个文件夹。Claude Code 启动时会自动读取根目录的 CLAUDE.md 总规。',
  },
  {
    step: '第 3 步',
    title: '粘贴首条启动指令并分阶段验收',
    detail:
      '把「复制发给 Claude 的启动指令」（或压缩包里的 PROMPT_FOR_CLAUDE.txt）原样发给 Claude。先让它跑通 npx tauri dev 确认界面与功能 100% 一致，最后再执行 npx tauri build --bundles nsis 生成轻量 .exe 安装包。',
  },
];

