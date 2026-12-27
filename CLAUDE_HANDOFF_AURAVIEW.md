# AuraView — 轻量级本地图片查看与 AI 编辑器完整开发交付文档

> 本文档与同目录下的 `CLAUDE.md` 及完整 `src/` 前端原型代码配套交付，要求 **100% 保留当前已验证的界面视觉与全部体验功能**，在此基础上通过 Tauri v2 完成 Windows 本地轻量 `.exe` 封装。

## 1. 当前原型已实现的 100% 功能清单（必须完整继承）
- **品牌与图标**：产品定名 **AuraView**，内置深色玻璃光学光圈图标（`src/assets/images/auraview_app_icon_1796288971431.jpg`、`public/auraview-icon.svg`、`src/components/AuraViewIcon.tsx`）。
- **图片查看与管理**：支持本地拖拽/按钮多图导入、滚轮焦点缩放（10%–800%）、抓手平移、1:1 / 适应窗口、透明背景棋盘格切换、底部胶片缩略图切换、键盘 `← / →` 翻页、`Ctrl+Z / Ctrl+Y` 多步撤销重做、原图/效果图拖拽对比滑块（Before/After）。
- **调色与几何编辑**：左/右 90° 旋转、水平/垂直翻转、交互式裁剪（自由/1:1/4:3/16:9/3:4 + 三分线网格）、亮度/对比度/饱和度/色温/模糊/锐化/暗角/灰度滑块与预设、实时 RGB + 亮度直方图。
- **尺寸、DPI 与多格式导出**：宽高像素修改与锁定比例、百分比与常用尺寸预设（4K/2K/1080P/电商 800/一寸照）、真实物理 DPI 写入（72/150/300/600 DPI，支持 PNG `pHYs` 与 JPEG `JFIF APP0`）、PNG/JPEG/WebP/AVIF/BMP/ICO 导出与体积实时预估。
- **批量处理工作台**：多图统一改尺寸、改格式、改质量与改 DPI，一键导出单文件或批量 ZIP。
- **智能编辑（本地 + 云端混合引擎）**：
  - 智能抠图（支持本地 ONNX 模型 / 云端精修；支持透明 PNG、纯白、证件蓝、证件红、棚拍灰）；
  - 一键换底（透明 PNG 约 10ms 零损秒换底色；普通照片先本地 ONNX 分离再换底）；
  - 去水印（本地画笔涂抹纹理块修补 / 云端涂抹或全图智能去水印）；
  - 图片文字原位翻译（多语种）；
  - AI 提示词直接重绘（含风格预设）；
  - AI 画质增强 / 超分（1K/2K/4K）。

## 2. 交付正式 Windows `.exe` 的核心技术指标
1. **技术栈**：Tauri v2（Rust + Windows 系统 WebView2 + 现有 React 19 / Vite / Tailwind v4 前端），**最终 NSIS `.exe` 安装包控制在 5–11 MB**。
2. **默认看图软件体验**：
   - NSIS 安装自动注册 `png / jpg / jpeg / webp / bmp / gif / ico / avif / tiff / svg` 文件关联与 AuraView 图标；
   - `tauri-plugin-single-instance` 单实例接管 + 命令行双击秒开目标图 + 后台线程扫描同目录构建底部缩略图实现无缝翻页；
   - 设置面板内置「设为系统默认看图软件」引导按钮（打开 `ms-settings:defaultapps`）。
3. **本地离线小模型升级（替代浏览器 WASM）**：
   - Rust 侧采用 `ort`（ONNX Runtime + DirectML Windows GPU 加速），**严禁打包 Python `rembg`，也不使用易糊块的 `OpenCV inpainting`**；
   - 首次使用时按需下载 `RMBG-1.4` / `BiRefNet-lite`（抠图）与 `LaMa-FP16`（画笔去水印）至 `%APPDATA%\AuraView\models\`（不撑大主安装包，支持国内镜像与 SHA-256 校验）；
   - 推理空闲 **60 秒自动卸载 ONNX Session** 释放内存，确保看图常驻内存 < 80 MB。
4. **桌面版自定义 AI 服务商、模型与 Key 管理**：
   - 桌面设置面板支持自由配置服务商（Gemini / OpenAI 兼容自定义 Base URL / 本地 ComfyUI）、按任务分配模型、测试连通性；
   - 用户填写的 API Key 通过 Rust `keyring` 存入 Windows 系统凭据管理器加密保管，严禁明文落盘，由 Rust `reqwest` 直接发起网络请求。
5. **不卡顿、不闪退**：
   - Rust 侧零 `.unwrap()` / `.expect()`，所有错误统一经 `Result<T, String>` 友好反馈前端；
   - Rust `image` + `fast_image_resize` + `rayon` 异步多线程处理大图与批量任务。

## 3. 交付目录说明
- `CLAUDE.md`：Claude Code 自动读取的最高优先级开发总规；
- `PROMPT_FOR_CLAUDE.txt`：可直接复制发给 Claude 的首条启动指令；
- `src/` & `public/`：100% 完整前端代码与内置 AuraView 图标资产；
- `server.ts`：开发预览期本地 Node/Express 调试服务（桌面版阶段 2 将由 Rust Commands 替代）；
- `tauri-templates/`：`Cargo.toml` 极小体积优化模板与 `tauri.conf.json` 打包配置参考。
