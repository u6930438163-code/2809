import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AgentEvent,
  AppSettingsPublic,
  AppSettingsUpdate,
  ChatSession,
  ExecutionMode,
  PendingApprovalPayload,
  RuntimeInfo,
} from '../shared/types';
import { ChatView } from './components/ChatView';
import { Composer } from './components/Composer';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';

export const App: React.FC = () => {
  const [runtimeInfo, setRuntimeInfo] = useState<RuntimeInfo | null>(null);
  const [settings, setSettings] = useState<AppSettingsPublic | null>(null);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string>('');
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [pendingApprovals, setPendingApprovals] = useState<Record<string, PendingApprovalPayload>>({});
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 3200);
  }, []);

  useEffect(() => {
    let mounted = true;
    const init = async () => {
      const [info, cfg, list] = await Promise.all([
        window.bastilla.getRuntimeInfo(),
        window.bastilla.getSettings(),
        window.bastilla.listSessions(),
      ]);
      if (!mounted) return;
      setRuntimeInfo(info);
      setSettings(cfg);
      setSessions(list);
      if (list.length > 0) {
        setActiveSessionId(list[0].id);
      }
    };
    void init();

    const unsubAgent = window.bastilla.onAgentEvent((event: AgentEvent) => {
      switch (event.type) {
        case 'run_started':
          setActiveRunId(event.runId);
          setStatusText('Bastilla uruchamia misję...');
          break;
        case 'session_updated':
          setSessions((prev) => {
            const exists = prev.some((s) => s.id === event.session.id);
            const next = exists
              ? prev.map((s) => (s.id === event.session.id ? event.session : s))
              : [event.session, ...prev];
            return [...next].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
          });
          break;
        case 'status_text':
          setStatusText(event.text);
          break;
        case 'tool_approval_required':
          setPendingApprovals((prev) => ({
            ...prev,
            [event.payload.approvalId]: event.payload,
          }));
          break;
        case 'run_finished':
          setActiveRunId((cur) => (cur === event.runId ? null : cur));
          setStatusText(null);
          setPendingApprovals((prev) => {
            const next: Record<string, PendingApprovalPayload> = {};
            for (const [k, v] of Object.entries(prev)) {
              if (v.runId !== event.runId) next[k] = v;
            }
            return next;
          });
          break;
        case 'run_error':
          showToast(`Błąd: ${event.message}`);
          break;
      }
    });

    const unsubNewMission = window.bastilla.onNewMissionRequest(() => {
      void window.bastilla.createSession('Nowa misja').then((created) => {
        setSessions((prev) => [created, ...prev]);
        setActiveSessionId(created.id);
      });
    });

    return () => {
      mounted = false;
      unsubAgent();
      unsubNewMission();
    };
  }, [showToast]);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) ?? sessions[0] ?? null,
    [sessions, activeSessionId]
  );

  const handleCreateSession = async () => {
    const created = await window.bastilla.createSession('Nowa misja');
    setSessions((prev) => [created, ...prev]);
    setActiveSessionId(created.id);
  };

  const handleDeleteSession = async (id: string) => {
    const remaining = await window.bastilla.deleteSession(id);
    setSessions(remaining);
    if (activeSessionId === id && remaining.length > 0) {
      setActiveSessionId(remaining[0].id);
    }
  };

  const handleSend = async (text: string) => {
    let targetSessionId = activeSession?.id;
    if (!targetSessionId) {
      const created = await window.bastilla.createSession('Nowa misja');
      setSessions((prev) => [created, ...prev]);
      setActiveSessionId(created.id);
      targetSessionId = created.id;
    }
    const { runId } = await window.bastilla.sendMessage(targetSessionId, text);
    setActiveRunId(runId);
  };

  const handleStop = async () => {
    if (!activeRunId) return;
    await window.bastilla.abortRun(activeRunId);
    setStatusText('Przerywanie misji...');
  };

  const handleResolveApproval = async (approvalId: string, approved: boolean) => {
    setPendingApprovals((prev) => {
      const next = { ...prev };
      delete next[approvalId];
      return next;
    });
    await window.bastilla.resolveApproval(approvalId, approved);
  };

  const handleChangeExecutionMode = async (mode: ExecutionMode) => {
    const updated = await window.bastilla.updateSettings({ executionMode: mode });
    setSettings(updated);
    showToast(
      mode === 'autonomous'
        ? 'Tryb autonomiczny włączony (destrukcyjne polecenia nadal wymagają zgody).'
        : 'Tryb bezpieczny włączony (potwierdzanie przed zmianami).'
    );
  };

  const handleSaveSettings = async (patch: AppSettingsUpdate) => {
    const updated = await window.bastilla.updateSettings(patch);
    setSettings(updated);
    showToast('Zapisano ustawienia.');
    return updated;
  };

  const handleExportMarkdown = async () => {
    if (!activeSession) return;
    const res = await window.bastilla.exportSessionMarkdown(activeSession.id);
    if (res.ok && res.filePath) {
      showToast(`Wyeksportowano rozmowę do: ${res.filePath}`);
    }
  };

  return (
    <div className="app-shell">
      <Sidebar
        sessions={sessions}
        activeSessionId={activeSession?.id ?? ''}
        runtimeInfo={runtimeInfo}
        onSelectSession={setActiveSessionId}
        onCreateSession={handleCreateSession}
        onDeleteSession={handleDeleteSession}
      />

      <main className="workspace">
        <TopBar
          settings={settings}
          onChangeExecutionMode={handleChangeExecutionMode}
          onOpenSettings={() => setSettingsOpen(true)}
          onExportMarkdown={handleExportMarkdown}
        />

        <ChatView
          session={activeSession}
          statusText={statusText}
          pendingApprovals={pendingApprovals}
          onQuickPrompt={handleSend}
          onApprove={(id) => handleResolveApproval(id, true)}
          onReject={(id) => handleResolveApproval(id, false)}
        />

        <Composer isRunning={Boolean(activeRunId)} onSend={handleSend} onStop={handleStop} />
      </main>

      {settingsOpen && settings && (
        <SettingsModal
          settings={settings}
          onClose={() => setSettingsOpen(false)}
          onSave={handleSaveSettings}
          onTestConnection={() => window.bastilla.testConnection()}
          onPickDirectory={() => window.bastilla.selectDirectory()}
        />
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
};
