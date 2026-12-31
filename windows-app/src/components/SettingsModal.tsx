import React, { useState } from 'react';
import { FolderSearch, KeyRound, Loader2, PlugZap, Save, Shield, X } from 'lucide-react';
import type {
  AiProviderMode,
  AppSettingsPublic,
  AppSettingsUpdate,
  ConnectionTestResult,
} from '../../shared/types';

interface SettingsModalProps {
  settings: AppSettingsPublic;
  onClose: () => void;
  onSave: (patch: AppSettingsUpdate) => Promise<AppSettingsPublic>;
  onTestConnection: () => Promise<ConnectionTestResult>;
  onPickDirectory: () => Promise<string | null>;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  onClose,
  onSave,
  onTestConnection,
  onPickDirectory,
}) => {
  const [provider, setProvider] = useState<AiProviderMode>(settings.provider);
  const [workingDirectory, setWorkingDirectory] = useState(settings.workingDirectory);
  const [geminiModel, setGeminiModel] = useState(settings.geminiModel);
  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [clearGeminiKey, setClearGeminiKey] = useState(false);

  const [openaiBaseUrl, setOpenaiBaseUrl] = useState(settings.openaiBaseUrl);
  const [openaiModel, setOpenaiModel] = useState(settings.openaiModel);
  const [openaiApiKey, setOpenaiApiKey] = useState('');
  const [clearOpenaiKey, setClearOpenaiKey] = useState(false);

  const [system2810Url, setSystem2810Url] = useState(settings.system2810Url);
  const [system2810Token, setSystem2810Token] = useState('');
  const [clearSystem2810Token, setClearSystem2810Token] = useState(false);

  const [minimizeToTray, setMinimizeToTray] = useState(settings.minimizeToTray);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);

  const buildPatch = (): AppSettingsUpdate => {
    const patch: AppSettingsUpdate = {
      provider,
      workingDirectory,
      geminiModel,
      openaiBaseUrl,
      openaiModel,
      system2810Url,
      minimizeToTray,
    };
    if (clearGeminiKey) patch.geminiApiKey = '';
    else if (geminiApiKey.trim()) patch.geminiApiKey = geminiApiKey.trim();

    if (clearOpenaiKey) patch.openaiApiKey = '';
    else if (openaiApiKey.trim()) patch.openaiApiKey = openaiApiKey.trim();

    if (clearSystem2810Token) patch.system2810Token = '';
    else if (system2810Token.trim()) patch.system2810Token = system2810Token.trim();

    return patch;
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave(buildPatch());
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      await onSave(buildPatch());
      const res = await onTestConnection();
      setTestResult(res);
    } finally {
      setTesting(false);
    }
  };

  const handleBrowse = async () => {
    const picked = await onPickDirectory();
    if (picked) setWorkingDirectory(picked);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2 className="modal-title">Ustawienia Bastilla Mitek Desktop</h2>
          <button type="button" className="icon-btn" onClick={onClose} style={{ padding: '5px 8px' }}>
            <X size={15} />
          </button>
        </div>

        <div className="field">
          <span className="field-label">Silnik AI / tryb połączenia</span>
          <div className="provider-tabs">
            <button
              type="button"
              className={`provider-tab ${provider === 'gemini' ? 'active' : ''}`}
              onClick={() => setProvider('gemini')}
            >
              Google Gemini API
            </button>
            <button
              type="button"
              className={`provider-tab ${provider === 'openai' ? 'active' : ''}`}
              onClick={() => setProvider('openai')}
            >
              OpenAI / vLLM / Ollama
            </button>
            <button
              type="button"
              className={`provider-tab ${provider === 'system2810' ? 'active' : ''}`}
              onClick={() => setProvider('system2810')}
            >
              Most SYSTEM 2810
            </button>
          </div>
        </div>

        {provider === 'gemini' && (
          <>
            <div className="field">
              <span className="field-label">
                <span>
                  <KeyRound size={12} style={{ marginRight: 5, verticalAlign: -1 }} />
                  Klucz Google Gemini API
                </span>
                <span style={{ color: settings.hasGeminiApiKey && !clearGeminiKey ? '#6ee7b7' : '#94a3b8' }}>
                  {settings.hasGeminiApiKey && !clearGeminiKey ? 'Zapisany (szyfrowany)' : 'Nie ustawiono'}
                </span>
              </span>
              <div className="field-row">
                <input
                  type="password"
                  className="field-input"
                  value={geminiApiKey}
                  onChange={(e) => {
                    setGeminiApiKey(e.target.value);
                    setClearGeminiKey(false);
                  }}
                  placeholder={
                    settings.hasGeminiApiKey
                      ? '•••••••• (pozostaw puste, aby zachować zapisany klucz)'
                      : 'AIza...'
                  }
                />
                {settings.hasGeminiApiKey && (
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => {
                      setGeminiApiKey('');
                      setClearGeminiKey(true);
                    }}
                  >
                    Wyczyść
                  </button>
                )}
              </div>
            </div>

            <div className="field">
              <span className="field-label">Model Gemini</span>
              <input
                type="text"
                className="field-input"
                value={geminiModel}
                onChange={(e) => setGeminiModel(e.target.value)}
                placeholder="gemini-2.5-flash"
              />
            </div>
          </>
        )}

        {provider === 'openai' && (
          <>
            <div className="field">
              <span className="field-label">Base URL (OpenAI / vLLM / Ollama / LM Studio)</span>
              <input
                type="text"
                className="field-input"
                value={openaiBaseUrl}
                onChange={(e) => setOpenaiBaseUrl(e.target.value)}
                placeholder="http://127.0.0.1:11434/v1"
              />
            </div>

            <div className="field">
              <span className="field-label">Nazwa modelu</span>
              <input
                type="text"
                className="field-input"
                value={openaiModel}
                onChange={(e) => setOpenaiModel(e.target.value)}
                placeholder="gpt-4o-mini / qwen2.5:14b / openai/gpt-oss-20b"
              />
            </div>

            <div className="field">
              <span className="field-label">
                <span>Klucz API (opcjonalny dla lokalnej Ollamy)</span>
                <span style={{ color: settings.hasOpenaiApiKey && !clearOpenaiKey ? '#6ee7b7' : '#94a3b8' }}>
                  {settings.hasOpenaiApiKey && !clearOpenaiKey ? 'Zapisany (szyfrowany)' : 'Brak'}
                </span>
              </span>
              <div className="field-row">
                <input
                  type="password"
                  className="field-input"
                  value={openaiApiKey}
                  onChange={(e) => {
                    setOpenaiApiKey(e.target.value);
                    setClearOpenaiKey(false);
                  }}
                  placeholder={settings.hasOpenaiApiKey ? '•••••••• (pozostaw puste, aby zachować)' : 'sk-...'}
                />
                {settings.hasOpenaiApiKey && (
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => {
                      setOpenaiApiKey('');
                      setClearOpenaiKey(true);
                    }}
                  >
                    Wyczyść
                  </button>
                )}
              </div>
            </div>
          </>
        )}

        {provider === 'system2810' && (
          <>
            <div className="field">
              <span className="field-label">URL serwera SYSTEM 2810</span>
              <input
                type="text"
                className="field-input"
                value={system2810Url}
                onChange={(e) => setSystem2810Url(e.target.value)}
                placeholder="http://127.0.0.1:3000"
              />
            </div>

            <div className="field">
              <span className="field-label">
                <span>Operator Token (Bearer / X-Operator-Token)</span>
                <span style={{ color: settings.hasSystem2810Token && !clearSystem2810Token ? '#6ee7b7' : '#94a3b8' }}>
                  {settings.hasSystem2810Token && !clearSystem2810Token ? 'Zapisany (szyfrowany)' : 'Brak'}
                </span>
              </span>
              <div className="field-row">
                <input
                  type="password"
                  className="field-input"
                  value={system2810Token}
                  onChange={(e) => {
                    setSystem2810Token(e.target.value);
                    setClearSystem2810Token(false);
                  }}
                  placeholder={settings.hasSystem2810Token ? '•••••••• (pozostaw puste, aby zachować)' : 'Token operatora'}
                />
                {settings.hasSystem2810Token && (
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => {
                      setSystem2810Token('');
                      setClearSystem2810Token(true);
                    }}
                  >
                    Wyczyść
                  </button>
                )}
              </div>
            </div>
          </>
        )}

        <div className="field">
          <span className="field-label">Domyślny katalog roboczy dla poleceń</span>
          <div className="field-row">
            <input
              type="text"
              className="field-input"
              value={workingDirectory}
              onChange={(e) => setWorkingDirectory(e.target.value)}
            />
            <button type="button" className="icon-btn" onClick={handleBrowse}>
              <FolderSearch size={14} />
              Wybierz
            </button>
          </div>
        </div>

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={minimizeToTray}
            onChange={(e) => setMinimizeToTray(e.target.checked)}
          />
          <span>Minimalizuj do zasobnika systemowego (Tray) przy zamykaniu okna (skrót Ctrl+Shift+B)</span>
        </label>

        <div style={{ fontSize: 11.5, color: '#94a3b8', display: 'flex', alignItems: 'center', gap: 6 }}>
          <Shield size={13} color={settings.dpapiAvailable ? '#10b981' : '#f59e0b'} />
          {settings.dpapiAvailable
            ? 'Szyfrowanie kluczy API: aktywne Windows DPAPI (Electron safeStorage).'
            : 'Szyfrowanie kluczy API: aktywny szyfr lokalny AES-256-GCM (fallback).'}
        </div>

        {testResult && (
          <div className={`test-result ${testResult.ok ? 'ok' : 'fail'}`}>
            <strong>{testResult.ok ? 'Połączenie zweryfikowane:' : 'Test nieudany:'}</strong> {testResult.message}
          </div>
        )}

        <div className="modal-footer">
          <button type="button" className="icon-btn" disabled={testing} onClick={handleTest}>
            {testing ? <Loader2 size={14} className="spin" /> : <PlugZap size={14} />}
            Testuj połączenie
          </button>

          <div className="field-row">
            <button type="button" className="icon-btn" onClick={onClose}>
              Anuluj
            </button>
            <button type="button" className="btn-send" disabled={saving} onClick={handleSave}>
              <Save size={14} />
              Zapisz ustawienia
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
