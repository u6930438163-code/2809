import React from 'react';
import { Download, Settings, ShieldCheck, Zap } from 'lucide-react';
import type { AppSettingsPublic, ExecutionMode } from '../../shared/types';

interface TopBarProps {
  settings: AppSettingsPublic | null;
  onChangeExecutionMode: (mode: ExecutionMode) => void;
  onOpenSettings: () => void;
  onExportMarkdown: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  settings,
  onChangeExecutionMode,
  onOpenSettings,
  onExportMarkdown,
}) => {
  const providerLabel = !settings
    ? 'Ładowanie...'
    : settings.provider === 'gemini'
      ? `Gemini • ${settings.geminiModel}`
      : settings.provider === 'openai'
        ? `OpenAI / vLLM • ${settings.openaiModel}`
        : `SYSTEM 2810 • ${settings.system2810Url}`;

  const isConfigured = !settings
    ? false
    : settings.provider === 'gemini'
      ? settings.hasGeminiApiKey
      : settings.provider === 'openai'
        ? Boolean(settings.openaiBaseUrl)
        : Boolean(settings.system2810Url);

  return (
    <header className="topbar">
      <div className="topbar-left">
        <span className="status-pill" title={isConfigured ? 'Gotowy do pracy AI' : 'Ustaw klucz API w Ustawieniach lub używaj komend /ps, /sysinfo'}>
          <span className={`status-dot ${isConfigured ? '' : 'warn'}`} />
          {providerLabel}
        </span>
        {settings && !isConfigured && (
          <span style={{ fontSize: 11.5, color: '#fcd34d' }}>
            Tryb lokalny (/ps, /cmd, /sysinfo) — dodaj klucz API w Ustawieniach
          </span>
        )}
      </div>

      <div className="topbar-right">
        <div className="mode-switch" title="Tryb kontroli wykonywania poleceń">
          <button
            type="button"
            className={`mode-btn ${settings?.executionMode === 'confirm' ? 'active-safe' : ''}`}
            onClick={() => onChangeExecutionMode('confirm')}
          >
            <ShieldCheck size={13} />
            Bezpieczny
          </button>
          <button
            type="button"
            className={`mode-btn ${settings?.executionMode === 'autonomous' ? 'active-auto' : ''}`}
            onClick={() => onChangeExecutionMode('autonomous')}
          >
            <Zap size={13} />
            Autonomiczny
          </button>
        </div>

        <button
          type="button"
          className="icon-btn"
          onClick={onExportMarkdown}
          title="Eksportuj bieżącą rozmowę do pliku Markdown"
        >
          <Download size={14} />
          Eksport MD
        </button>

        <button type="button" className="icon-btn" onClick={onOpenSettings}>
          <Settings size={14} />
          Ustawienia
        </button>
      </div>
    </header>
  );
};
