import { useState } from 'react';
import { Archive, Check, Copy, Download, Terminal } from 'lucide-react';
import {
  ARCHITECTURE_COMPARISON,
  CARGO_OPTIMIZATION_SNIPPET,
  CLAUDE_STARTER_PROMPT,
  CLAUDE_SUBMISSION_STEPS,
  DESKTOP_REQUIREMENTS_CHECKLIST,
  DEV_TEST_PHASES,
  FULL_CLAUDE_HANDOFF_MARKDOWN,
  HYBRID_ENGINE_TIERS,
  TAURI_CONF_SNIPPET,
} from '../data/claudeHandoffSpec';
import { triggerBlobDownload } from '../utils/imageEngine';
import { fetchHandoffZip } from '../bridge/nativeBridge';
import { AuraViewIcon, exportAuraViewIconBlob } from './AuraViewIcon';

export function ClaudeHandoffView() {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [configTab, setConfigTab] = useState<'markdown' | 'cargo' | 'tauri'>('markdown');
  const [downloadingIcon, setDownloadingIcon] = useState<'png' | 'ico' | null>(null);
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [zipError, setZipError] = useState<string | null>(null);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Fallback copy via temporary textarea
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    }
  };

  const downloadMarkdown = () => {
    const blob = new Blob([FULL_CLAUDE_HANDOFF_MARKDOWN], {
      type: 'text/markdown;charset=utf-8',
    });
    triggerBlobDownload(blob, 'CLAUDE_HANDOFF_AURAVIEW.md');
  };

  const handleDownloadIcon = async (format: 'png' | 'ico') => {
    try {
      setDownloadingIcon(format);
      const blob = await exportAuraViewIconBlob(format, format === 'ico' ? 256 : 1024);
      triggerBlobDownload(
        blob,
        format === 'ico' ? 'auraview-icon.ico' : 'auraview-icon-1024.png'
      );
    } finally {
      setDownloadingIcon(null);
    }
  };

  const handleDownloadFullZip = async () => {
    try {
      setDownloadingZip(true);
      setZipError(null);
      const resp = await fetchHandoffZip();
      if (!resp.ok) {
        const body = await resp.json().catch(() => null);
        throw new Error(body?.error || '打包服务响应失败，请稍后重试');
      }
      const blob = await resp.blob();
      triggerBlobDownload(blob, 'AuraView_Claude_Handoff_Kit.zip');
    } catch (err) {
      setZipError(err instanceof Error ? err.message : '导出压缩包失败');
    } finally {
      setDownloadingZip(false);
    }
  };

  const activeSnippet =
    configTab === 'markdown'
      ? FULL_CLAUDE_HANDOFF_MARKDOWN
      : configTab === 'cargo'
        ? CARGO_OPTIMIZATION_SNIPPET
        : TAURI_CONF_SNIPPET;

  return (
    <div className="flex-1 overflow-y-auto bg-zinc-50 dark:bg-[#0B0D10]">
      <div className="max-w-[1140px] mx-auto px-6 py-10 space-y-12">
        {/* Header Summary */}
        <section className="flex flex-wrap items-end justify-between gap-6 pb-8 border-b border-zinc-200 dark:border-zinc-800">
          <div className="max-w-2xl space-y-2.5">
            <p className="text-xs font-medium text-blue-600 dark:text-blue-400">
              Claude 开发交付规范 · Windows 轻量级 EXE 架构方案
            </p>
            <h1 className="text-3xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 text-balance">
              先用 Web 极速测试验证，再一键打包 5–11 MB 原生 EXE
            </h1>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
              本工作台的前端代码与图像管线可直接复用至 Tauri v2 (Rust + 系统 WebView2) 桌面工程。开发期间全程浏览器热重载调试，确认功能与流畅度无误后，交付 Claude 接入 Rust 本地文件引擎并打包极小体积安装包。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              disabled={downloadingZip}
              onClick={handleDownloadFullZip}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium transition-colors whitespace-nowrap"
            >
              <Archive className="w-4 h-4" />
              <span>
                {downloadingZip
                  ? '正在打包源码与交付文档...'
                  : '一键打包下载完整交付包 (.zip)'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => copyText('starter', CLAUDE_STARTER_PROMPT)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#141820] text-zinc-800 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-xs font-medium transition-colors whitespace-nowrap"
            >
              {copiedKey === 'starter' ? (
                <>
                  <Check className="w-4 h-4 text-emerald-500" />
                  <span>已复制启动指令</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4" />
                  <span>复制发给 Claude 的启动指令</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={downloadMarkdown}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#141820] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-xs font-medium transition-colors whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              <span>仅下载 .md</span>
            </button>
          </div>
          {zipError && (
            <p className="w-full text-xs text-red-500">{zipError}</p>
          )}
        </section>

        {/* How to Hand Over to Claude (3 Simple Steps) */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                如何正确提交给 Claude 开发（3 步极简流程）
              </h2>
              <p className="text-sm text-zinc-500 dark:text-zinc-400">
                压缩包里已包含当前 100% 前端代码、图标原稿与 CLAUDE.md 总规，确保 Claude 直接在现有界面上封装 .exe 而不重画走样。
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {CLAUDE_SUBMISSION_STEPS.map((item) => (
              <div
                key={item.step}
                className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101318] p-5 space-y-2"
              >
                <span className="text-xs font-mono font-semibold text-blue-600 dark:text-blue-400">
                  {item.step}
                </span>
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  {item.title}
                </h3>
                <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                  {item.detail}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Built-in AuraView App Icon Asset Preview & Windows EXE Icon Export */}
        <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101318] p-5 flex flex-wrap items-center justify-between gap-6">
          <div className="flex items-center gap-5">
            <AuraViewIcon size={68} />
            <div className="space-y-1">
              <div className="flex items-center gap-3">
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  AuraView 内置应用图标资产
                </h2>
                <div className="flex items-center gap-2 pl-2 border-l border-zinc-200 dark:border-zinc-800">
                  <AuraViewIcon size={24} />
                  <AuraViewIcon size={16} />
                </div>
              </div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed max-w-xl">
                已内置至软件顶栏与浏览器标签页。导出 1024px 透明圆角 PNG 或 Windows .ICO 后，可在 Tauri 打包时直接生成桌面快捷方式、任务栏与文件关联图标。
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={downloadingIcon !== null}
              onClick={() => handleDownloadIcon('png')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#141820] text-xs font-medium text-zinc-800 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{downloadingIcon === 'png' ? '导出中...' : '导出 1024px PNG'}</span>
            </button>
            <button
              type="button"
              disabled={downloadingIcon !== null}
              onClick={() => handleDownloadIcon('ico')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{downloadingIcon === 'ico' ? '生成中...' : '导出 Windows .ICO'}</span>
            </button>
          </div>
        </section>

        {/* Section 1: Desktop Packaging Architecture Comparison */}
        <section className="space-y-4">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
              01. 本地 EXE 打包技术选型对比
            </h2>
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              针对「安装包体积尽可能小、流畅不卡顿不闪退、便于 Claude 快速迭代」的核心诉求，Tauri v2 是目前综合表现最优的方案。
            </p>
          </div>

          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101318] overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[760px]">
              <thead>
                <tr className="border-b border-zinc-200 dark:border-zinc-800 text-xs text-zinc-500 dark:text-zinc-400">
                  <th className="py-3 px-4 font-medium">技术栈方案</th>
                  <th className="py-3 px-4 font-medium">安装包体积</th>
                  <th className="py-3 px-4 font-medium">常规内存占用</th>
                  <th className="py-3 px-4 font-medium">冷启动速度</th>
                  <th className="py-3 px-4 font-medium">大图处理与流畅度</th>
                  <th className="py-3 px-4 font-medium text-right">评估结论</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800/80 text-xs">
                {ARCHITECTURE_COMPARISON.map((row) => (
                  <tr
                    key={row.framework}
                    className={
                      row.recommended
                        ? 'bg-blue-500/[0.05] dark:bg-blue-500/[0.08]'
                        : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/30'
                    }
                  >
                    <td className="py-3.5 px-4 font-medium text-zinc-900 dark:text-zinc-100">
                      {row.framework}
                    </td>
                    <td className="py-3.5 px-4 font-mono tabular-nums text-zinc-700 dark:text-zinc-300">
                      {row.installerSize}
                    </td>
                    <td className="py-3.5 px-4 font-mono tabular-nums text-zinc-700 dark:text-zinc-300">
                      {row.idleMemory}
                    </td>
                    <td className="py-3.5 px-4 font-mono tabular-nums text-zinc-700 dark:text-zinc-300">
                      {row.coldStart}
                    </td>
                    <td className="py-3.5 px-4 text-zinc-600 dark:text-zinc-400">
                      {row.imagePerf}
                    </td>
                    <td
                      className={`py-3.5 px-4 text-right font-medium whitespace-nowrap ${
                        row.recommended
                          ? 'text-blue-600 dark:text-blue-400'
                          : 'text-zinc-500 dark:text-zinc-400'
                      }`}
                    >
                      {row.verdict}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Section 2: Hybrid 3-Tier Engine Strategy (Local Fast + On-Demand ONNX + Cloud AI) */}
        <section className="space-y-4">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
              02. 高频小操作提速方案：三级混合推理引擎（秒级本地 + 按需插件）
            </h2>
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              换底色、抠图、去水印无需每次苦等云端大模型；按任务复杂度分三级调度，既保证毫秒级响应，又避免把数百兆模型塞进 .exe 安装包。
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {HYBRID_ENGINE_TIERS.map((item) => (
              <div
                key={item.tier}
                className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101318] p-5 space-y-3"
              >
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  {item.tier}
                </h3>
                <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-blue-600 dark:text-blue-400">
                  <span>耗时 {item.latency}</span>
                  <span aria-hidden="true">·</span>
                  <span>{item.installerImpact}</span>
                </div>
                <p className="text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed">
                  {item.tasks}
                </p>
                <p className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 pt-2 border-t border-zinc-200 dark:border-zinc-800/80 leading-relaxed">
                  {item.techStack}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Section 3: Desktop Default Viewer & Custom Model Handoff Checklist */}
        <section className="space-y-4">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
              03. 默认看图软件与自定义 AI 模型交付要点
            </h2>
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              以下 4 项桌面端关键细节已完整写入交付文档，直接发给 Claude 即可避免漏做或界面重画走样。
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {DESKTOP_REQUIREMENTS_CHECKLIST.map((item) => (
              <div
                key={item.title}
                className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101318] p-5 space-y-2"
              >
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  {item.title}
                </h3>
                <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                  {item.detail}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Section 4: Three-Phase Dev & Testing Plan */}
        <section className="space-y-4">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
              04. 开发期简便测试方案与打包路径
            </h2>
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              通过前端 Bridge 抽象，将「功能测试」与「桌面打包」解耦，日常修改秒级预览，最终定版才编译打包 .exe。
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {DEV_TEST_PHASES.map((item) => (
              <div
                key={item.phase}
                className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101318] p-5 flex flex-col justify-between space-y-4"
              >
                <div className="space-y-3">
                  <div className="text-xs text-zinc-500 dark:text-zinc-400">
                    {item.duration}
                  </div>
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 leading-snug">
                    {item.phase}
                  </h3>
                  <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                    {item.summary}
                  </p>
                  <ul className="space-y-1.5 pt-2 border-t border-zinc-200 dark:border-zinc-800/80 text-xs text-zinc-700 dark:text-zinc-300">
                    {item.checkpoints.map((cp) => (
                      <li key={cp} className="flex items-start gap-2 leading-relaxed">
                        <span className="text-blue-500 mt-0.5 shrink-0">·</span>
                        <span>{cp}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-zinc-100 dark:bg-[#0B0D10] border border-zinc-200 dark:border-zinc-800 text-xs font-mono text-zinc-800 dark:text-zinc-200">
                  <Terminal className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                  <span className="truncate">{item.command}</span>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Section 5: Ready-to-Use Specs & Config Files for Claude */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                05. 交付给 Claude 的完整规范与最小体积打包配置
              </h2>
              <p className="text-sm text-zinc-500 dark:text-zinc-400">
                直接复制下方 Markdown 规格书或对应配置文件发送给 Claude Code，即可基于当前原型无缝完成本地 EXE 构建。
              </p>
            </div>

            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1 p-1 rounded-lg bg-zinc-200/70 dark:bg-[#141820] border border-zinc-200 dark:border-zinc-800">
                {[
                  { id: 'markdown', label: 'CLAUDE_HANDOFF.md' },
                  { id: 'cargo', label: 'Cargo.toml' },
                  { id: 'tauri', label: 'tauri.conf.json' },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setConfigTab(t.id as 'markdown' | 'cargo' | 'tauri')}
                    className={`px-3 py-1.5 rounded-md text-xs font-mono transition-colors whitespace-nowrap ${
                      configTab === t.id
                        ? 'bg-white dark:bg-[#1F2530] text-zinc-900 dark:text-zinc-100 shadow-xs'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => copyText(configTab, activeSnippet)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#141820] text-xs font-medium text-zinc-800 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap"
              >
                {copiedKey === configTab ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                    <span>已复制</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>复制当前内容</span>
                  </>
                )}
              </button>
            </div>
          </div>

          <pre className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-950 text-zinc-200 text-xs font-mono leading-relaxed overflow-x-auto max-h-[540px] overflow-y-auto whitespace-pre-wrap">
            {activeSnippet}
          </pre>
        </section>
      </div>
    </div>
  );
}
