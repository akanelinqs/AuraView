# AuraView

Windows 本地轻量图片查看与 AI 编辑器（Tauri v2 + React + Rust）。

## 功能

- 图片查看：双击打开、同目录翻页、单实例复用
- 画布编辑：缩放、拖拽、裁剪、涂抹、前后对比、直方图、调色
- 本地 AI（GPU 优先，DirectML）：BiRefNet 抠图（fp16 轻量 / fp32 精修）、LaMa 去水印
- 云端 AI（可选）：Gemini、OpenAI 兼容接口、本地服务
- 批量格式转换、文字翻译（图片内文字）

## 环境要求

- Windows 10/11 64 位
- Node.js 22 LTS
- Rust stable（MSVC 工具链）
- Visual Studio Build Tools（C++ 工作负载 + Windows SDK）
- 推荐 NVIDIA 显卡（DirectX 12）；没有独显也能运行，只是更慢

## 快速开始

```powershell
npm install
npm run dev              # 浏览器开发模式（http://localhost:3000）
npm run desktop:dev      # Tauri 桌面开发模式
npm run desktop:build    # 生成 NSIS 安装包
```

### 打包前需要复制 DirectML.dll

GPU 推理需要 `DirectML.dll`。仓库不包含该文件，请自行获取后放到：

```
src-tauri/resources/DirectML.dll
```

该文件由 Microsoft DirectML 提供，分发时请遵守其官方许可条款。

## 模型

模型不包含在仓库和安装包中，首次使用时自动下载到 `%APPDATA%\AuraView\models\`，并做 SHA-256 校验。

| 用途 | 模型 | 许可证 |
|------|------|--------|
| 抠图（轻量） | BiRefNet-lite fp16 | MIT |
| 抠图（精修） | BiRefNet-lite fp32 | MIT |
| 去水印 | LaMa (Carve/LaMa-ONNX) | Apache-2.0 |

## API Key

- 云端 AI 的 API Key 保存在 Windows 凭据管理器中，不会写入项目文件。
- 仓库中的 `.env.example` 只是占位模板，请勿把真实密钥提交到仓库。

## 第三方许可证

- ONNX Runtime：MIT
- Tauri：MIT / Apache-2.0
- React：MIT
- 其余依赖的许可证见各自的 `package.json` 与 `Cargo.toml`。

## 许可证

本项目以 MIT 许可证发布，详见 [LICENSE](LICENSE)。

## 发布到 GitHub（维护者）

仓库根目录提供了 `publish_to_github.ps1`，会先扫描密钥，再提交并推送：

```powershell
gh auth login                              # 首次使用，在浏览器中登录
.\publish_to_github.ps1 -Visibility private
```

The script never reads or stores a token.
