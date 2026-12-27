# CLAUDE.md — AuraView 桌面端交付开发总规（必读）

本仓库包含 **AuraView**（轻量级 Windows 本地图片查看与 AI 图像编辑器）的 **100% 可运行完整前端原型与开发预览服务**。
你的任务是基于当前代码库将其升级并打包为 **轻量级 Windows 原生 `.exe` 安装包（目标体积 5–11 MB）**。

---

## 铁律 1：100% 保留当前界面与交互体验（最高优先级）
1. **严禁重画 UI、严禁更换样式框架、严禁删减或简化当前任何已实现功能**。必须直接复用本仓库 `src/` 中的 React 19 + TypeScript + Tailwind CSS v4 代码。
2. 必须 100% 保持以下已验收的视觉与交互细节：
   - **品牌与内置图标**：应用名称为 **AuraView**，保留左上角内置 `AuraViewIcon` 与深色玻璃光学光圈图标资产（`src/assets/images/auraview_app_icon_1796288971431.jpg` 与 `public/auraview-icon.svg`），并基于该图标生成 `src-tauri/icons/icon.ico` 及多尺寸 PNG 用作 `.exe`、任务栏、安装向导和图片文件关联图标。
   - **三区顶栏 + 三工作区布局**：顶栏严格保持左（图标+AuraView）、中（查看编辑 / 批量转换 / 交付文档或设置）、右（导出保存）；暗房深色/浅色双主题切换。
   - **专业画布（`StudioCanvas.tsx`）**：滚轮以鼠标为焦点缩放（10%–800%）、抓手拖拽、1:1 / 适应窗口、透明棋盘格开关、可拖拽原图/效果图分割对比滑块（Before/After）、交互式裁剪框（含自由/1:1/4:3/16:9/3:4 比例与三分网格）、红色涂抹去水印画笔、拖拽导入图片、底部胶片缩略图条与键盘 `← / →`、`Ctrl+Z / Ctrl+Y` 快捷键。
   - **右侧四标签检查器（`InspectorPanel.tsx`）**：
     - `智能编辑`：智能抠图、一键换底、去水印、文字翻译、提示词重绘、画质增强；支持「本地模型 / 本地修补」与「云端精修」双引擎切换。
     - `调色裁剪`：左旋/右旋 90°、水平/垂直翻转、裁剪、亮度/对比度/饱和度/色温/模糊/锐化/暗角/灰度与快速预设。
     - `尺寸格式`：像素尺寸与纵横比锁定、预设尺寸、真实物理 DPI（72/150/300/600）、PNG/JPEG/WebP/AVIF/BMP/ICO 导出与体积实时预估。
     - `信息历史`：实时 RGB + 亮度直方图（`HistogramChart.tsx`）、分辨率/文件信息与多步可视化历史版本点击回溯。
   - **批量转换工作台（`BatchProcessor.tsx`）**：多图统一尺寸/格式/质量/DPI 批量导出与打包。

---

## 铁律 2：架构选型与防卡顿/防闪退底线
1. **桌面框架**：使用 **Tauri v2（Rust + Windows 系统 WebView2）**，复用 Windows 10/11 自带 WebView2 运行时，严禁改用 Electron 或打包 Python 运行时。
2. **安装包体积控制（目标 5–11 MB）**：
   - `src-tauri/Cargo.toml` 必须配置：`lto = true`, `opt-level = "z"`, `strip = true`, `panic = "abort"`, `codegen-units = 1`。
   - `src-tauri/tauri.conf.json` 使用 NSIS + LZMA 压缩，禁止将任何 AI 模型权重打进主 `.exe` 安装包。
3. **稳定性与流畅度**：
   - Rust 侧严禁使用 `.unwrap()` / `.expect()`，所有 `#[tauri::command]` 统一返回 `Result<T, String>`（中文友好错误提示）。
   - 大图编解码、缩略图生成、批量转码必须在 Rust `rayon` 后台线程池执行，严禁阻塞 UI 主线程。
   - 保持前端 `src/bridge/nativeBridge.ts` 抽象层：浏览器 `npm run dev` 模式下继续可独立运行测试，Tauri 环境下自动走 Rust 原生指令。

---

## 铁律 3：桌面端原生扩展能力（全部必做）
1. **Windows 默认看图软件与秒开体验**：
   - `tauri.conf.json` 配置 `bundle.fileAssociations` 关联 `png / jpg / jpeg / webp / bmp / gif / ico / avif / tiff / svg`。
   - 接入 `tauri-plugin-single-instance`：双击图片时优先首屏秒开目标图（目标 < 300ms），后台异步扫描同目录所有图片填充底部胶片条以支持 `← / →` 翻页；再次双击其他图片直接复用现有窗口不重复弹窗。
   - 在桌面设置面板中提供「设为系统默认看图软件」一键引导按钮（调用系统打开 `ms-settings:defaultapps`）。
2. **本地轻量 ONNX 模型（按需下载 + 60 秒空闲自动卸载）**：
   - Rust 侧使用 `ort`（ONNX Runtime + DirectML 加速 Windows 集显/独显），**严禁引入 Python `rembg`，亦不得使用传统模糊的 `OpenCV inpainting`**。
   - 首次使用时按需下载并缓存至 `%APPDATA%\AuraView\models\`（提供可视化进度条、可配置国内镜像源与 SHA-256 校验）：
     - 离线抠图：`RMBG-1.4` 或 `BiRefNet-lite` 量化 ONNX；
     - 离线去水印：`LaMa-FP16` ONNX 配合画笔蒙版。
   - 推理空闲 **60 秒后自动卸载 ONNX Session**，释放 300–600 MB 内存/显存，确保日常看图内存常驻 < 80 MB。
3. **桌面版自定义 AI 服务商、模型选择与 Key 加密保存**：
   - 在桌面端设置面板中新增「AI 模型与接口设置」，支持用户自由配置：
     - Google Gemini 原生接口（可自定义模型 ID 与 1K/2K/4K 档位）
     - OpenAI 兼容协议（支持自定义 `Base URL` 与任意模型名）
     - 本地自建服务（如本机 ComfyUI / SD WebUI）
     - 按任务维度独立绑定模型 + 一键「测试连通性」
   - 所有用户录入的 API Key 必须通过 Rust `keyring` 加密写入 Windows 系统凭据管理器（DPAPI），严禁明文写入 JSON/INI 或打印到日志；所有云端请求由 Rust `reqwest` 直发。

---

## 推荐开发与验收顺序
1. 先运行 `npm install && npm run lint && npm run build`，确认当前前端原型 100% 正常。
2. 抽象 `src/bridge/nativeBridge.ts` 保持 Web 模式测试能力不退化。
3. 初始化 `src-tauri/`、生成 AuraView `.ico` 图标、接入 Rust 文件浏览/编解码/单实例/默认看图设置/自定义 AI 设置/`ort` 按需模型下载。
4. 执行 `npx tauri dev` 完成全功能验收后，再运行 `npx tauri build --bundles nsis` 输出最终轻量级 `.exe` 安装包。
