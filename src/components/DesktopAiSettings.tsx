import { useEffect, useState } from 'react';
import { KeyRound, PlugZap, Save, Trash2, X } from 'lucide-react';
import {
  type CloudProvider,
  type CloudSettings,
  deleteCloudKey,
  getCloudKeyStatus,
  getCloudSettings,
  saveCloudKey,
  saveCloudSettings,
  testCloudProvider,
} from '../bridge/nativeBridge';

interface DesktopAiSettingsProps {
  open: boolean;
  onClose: () => void;
}

const PROVIDERS: { id: CloudProvider; label: string; hint: string }[] = [
  { id: 'gemini', label: 'Gemini', hint: 'Google 官方接口，需要 Gemini API Key' },
  { id: 'openai', label: 'OpenAI 兼容', hint: '任意兼容 /images/edits 的接口，需要 API Key' },
  { id: 'local', label: '本地服务', hint: '本机或局域网中的兼容服务，Key 可留空' },
];

function errorText(err: unknown): string {
  return typeof err === 'string' ? err : err instanceof Error ? err.message : String(err);
}

export function DesktopAiSettings({ open, onClose }: DesktopAiSettingsProps) {
  const [settings, setSettings] = useState<CloudSettings | null>(null);
  const [keyConfigured, setKeyConfigured] = useState(false);
  const [keyInput, setKeyInput] = useState('');
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setMessage(null);
    setKeyInput('');
    getCloudSettings()
      .then(setSettings)
      .catch((err: unknown) => setMessage({ kind: 'error', text: errorText(err) }));
  }, [open]);

  useEffect(() => {
    if (!open || !settings) return;
    getCloudKeyStatus(settings.provider)
      .then(setKeyConfigured)
      .catch((err: unknown) => setMessage({ kind: 'error', text: errorText(err) }));
  }, [open, settings?.provider]);

  if (!open || !settings) return null;

  const update = (patch: Partial<CloudSettings>) => setSettings({ ...settings, ...patch });

  const run = async (task: () => Promise<void>, okText: string) => {
    setBusy(true);
    setMessage(null);
    try {
      await task();
      if (okText) setMessage({ kind: 'ok', text: okText });
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSettings = () =>
    run(() => saveCloudSettings(settings), '设置已保存。');

  const handleSaveKey = () =>
    run(async () => {
      await saveCloudKey(settings.provider, keyInput);
      setKeyInput('');
      setKeyConfigured(await getCloudKeyStatus(settings.provider));
    }, 'API Key 已加密保存到 Windows 凭据管理器。');

  const handleDeleteKey = () =>
    run(async () => {
      await deleteCloudKey(settings.provider);
      setKeyConfigured(await getCloudKeyStatus(settings.provider));
    }, 'API Key 已删除。');

  const handleTest = () =>
    run(async () => {
      await saveCloudSettings(settings);
      const info = await testCloudProvider(settings.provider);
      setMessage({ kind: 'ok', text: info });
    }, '');

  const fieldClass =
    'w-full px-3 py-2 rounded-lg text-sm bg-zinc-50 dark:bg-[#0B0D10] border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-500';
  const labelClass = 'block text-xs font-medium text-zinc-500 dark:text-zinc-400 mb-1';
  const activeProvider = PROVIDERS.find((p) => p.id === settings.provider);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#101318] border border-zinc-200 dark:border-zinc-800 shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-200 dark:border-zinc-800">
          <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">云端 AI 设置</h2>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            aria-label="关闭"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          <div>
            <span className={labelClass}>服务商</span>
            <div className="grid grid-cols-3 gap-2">
              {PROVIDERS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => update({ provider: p.id })}
                  className={`px-3 py-2 rounded-lg text-sm border transition-colors ${
                    settings.provider === p.id
                      ? 'border-blue-500 bg-blue-50 dark:bg-blue-500/10 text-blue-600 dark:text-blue-400'
                      : 'border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-50 dark:hover:bg-zinc-800'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
            {activeProvider && (
              <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-500">{activeProvider.hint}</p>
            )}
          </div>

          {settings.provider === 'gemini' ? (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={labelClass} htmlFor="ai-fast-model">常规模型</label>
                <input
                  id="ai-fast-model"
                  className={fieldClass}
                  value={settings.geminiFastModel}
                  onChange={(e) => update({ geminiFastModel: e.target.value })}
                />
              </div>
              <div>
                <label className={labelClass} htmlFor="ai-hd-model">高清模型</label>
                <input
                  id="ai-hd-model"
                  className={fieldClass}
                  value={settings.geminiHdModel}
                  onChange={(e) => update({ geminiHdModel: e.target.value })}
                />
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={labelClass} htmlFor="ai-base-url">接口地址（Base URL）</label>
                <input
                  id="ai-base-url"
                  className={fieldClass}
                  placeholder="https://api.openai.com/v1"
                  value={settings.baseUrl}
                  onChange={(e) => update({ baseUrl: e.target.value })}
                />
              </div>
              <div>
                <label className={labelClass} htmlFor="ai-openai-model">图像编辑模型</label>
                <input
                  id="ai-openai-model"
                  className={fieldClass}
                  value={settings.openaiModel}
                  onChange={(e) => update({ openaiModel: e.target.value })}
                />
              </div>
            </div>
          )}

          <div>
            <label className={labelClass} htmlFor="ai-key">
              API Key{' '}
              <span className={keyConfigured ? 'text-emerald-600 dark:text-emerald-400' : 'text-zinc-400'}>
                {keyConfigured ? '（已保存）' : '（未配置）'}
              </span>
            </label>
            <div className="flex gap-2">
              <input
                id="ai-key"
                type="password"
                autoComplete="off"
                className={fieldClass}
                placeholder={keyConfigured ? '输入新 Key 可覆盖已保存的 Key' : '粘贴 API Key'}
                value={keyInput}
                onChange={(e) => setKeyInput(e.target.value)}
              />
              <button
                type="button"
                disabled={busy || !keyInput.trim()}
                onClick={handleSaveKey}
                className="shrink-0 px-3 rounded-lg text-sm bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-40 flex items-center gap-1.5"
              >
                <KeyRound className="w-4 h-4" />
                保存
              </button>
              <button
                type="button"
                disabled={busy || !keyConfigured}
                onClick={handleDeleteKey}
                className="shrink-0 px-3 rounded-lg text-sm border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-40 flex items-center gap-1.5"
              >
                <Trash2 className="w-4 h-4" />
                删除
              </button>
            </div>
            <p className="mt-1.5 text-xs text-zinc-500">
              Key 只写入 Windows 凭据管理器，界面不会再显示明文。
            </p>
          </div>

          {message && (
            <div
              className={`text-sm rounded-lg px-3 py-2 border ${
                message.kind === 'ok'
                  ? 'border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/30'
                  : 'border-red-300 dark:border-red-900 text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30'
              }`}
            >
              {message.text}
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 px-5 py-4 border-t border-zinc-200 dark:border-zinc-800">
          <button
            type="button"
            disabled={busy}
            onClick={handleTest}
            className="px-4 py-2 rounded-lg text-sm border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-40 flex items-center gap-1.5"
          >
            <PlugZap className="w-4 h-4" />
            测试连通性
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={handleSaveSettings}
            className="px-4 py-2 rounded-lg text-sm bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-40 flex items-center gap-1.5"
          >
            <Save className="w-4 h-4" />
            保存设置
          </button>
        </div>
      </div>
    </div>
  );
}
