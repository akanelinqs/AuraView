# AuraView — Windows 本地构建说明（阶段 1）

## 环境
- Windows 11，Node.js 22 LTS，Rust stable（MSVC），Visual Studio Build Tools（C++ 工作负载 + Windows SDK），WebView2 运行时（Win11 通常已自带）。

## 步骤
```bash
npm install                 # 安装前端与 @tauri-apps 依赖
npm run lint                # tsc --noEmit 类型检查
npm run build               # 生成 dist/（桌面版前端产物）
npm run dev                 # 浏览器开发模式（http://localhost:3000），行为与阶段 0 完全一致
npm run desktop:dev         # Tauri 桌面开发模式（自动启动 npm run dev）
npm run desktop:build       # 生成 NSIS 安装包：src-tauri/target/release/bundle/nsis/
```

## 阶段 1 已实现
- `src/bridge/nativeBridge.ts`：浏览器 / 桌面自动切换（`isTauriRuntime()`）。
- 双击图片：单实例接管；首屏优先加载被双击的图片，随后后台加载同目录图片并按文件名自然排序，支持 ← / → 翻页。
- 再次双击其他图片：复用现有窗口，已打开的图片直接切换。
- 桌面版顶栏左侧新增「设为系统默认看图软件」按钮，打开 `ms-settings:defaultapps`。
- 另存为：桌面版通过系统对话框保存导出结果（浏览器仍为直接下载）。
- 文件关联：NSIS 安装时注册 png / jpg / jpeg / webp / bmp / gif / ico / avif / tiff / svg。
- 图标：由内置 AuraView 图标生成 `src-tauri/icons/`（PNG 全套 + 多尺寸 `icon.ico`）。

## 尚未实现（后续阶段）
- 阶段 2：ONNX 本地抠图 / 去水印（ort + DirectML，模型按需下载）。当前桌面版仍使用浏览器内 ISNet 方案。
- 阶段 5：桌面版云端 AI 设置（Rust reqwest + keyring）。当前桌面版调用云端 AI 会收到明确的 501 提示。

## 已知注意事项
- `dragDropEnabled` 已关闭：拖拽仍由 WebView 原生处理，保证与浏览器版拖拽导入行为一致。
- Google Fonts 在离线时会回退到系统字体。
- 桌面版启动时若带有图片路径，将不加载示例图片。

## 打包前必须执行：复制 DirectML.dll
安装包需要随附 DirectML.dll（否则 GPU 推理不可用，会静默回退 CPU）。
构建前在项目根目录执行一次：

```powershell
New-Item -ItemType Directory -Force src-tauri\resources | Out-Null
Copy-Item src-tauri\target\debug\build\DirectML.dll src-tauri\resources\DirectML.dll
```

若该文件不存在，`npm run desktop:build` 会报错找不到资源。
