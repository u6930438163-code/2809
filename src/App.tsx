import { useCallback, useEffect, useRef, useState } from 'react';
import type { SubagentStatusSnapshot } from '../server/subagentBridge';
import type { GitHubAutoSyncStatus } from '../server/githubAutoSync';
import type { GitHubAuditStatus } from '../server/migration';
import type { ProvisioningArtifact } from '../server/provisioning';
import type { EbonHawk28ResourcePlan } from '../server/resourcePlanner';
import type { VesselBridgeMode, VesselBridgeStatus } from '../server/vesselBridge';
import { AgentChatPanel } from './components/AgentChatPanel';
import { CommandCenterShell, type CommandSection } from './components/CommandCenterShell';
import { PrivateConversationPanel } from './components/PrivateConversationPanel';
import { PRIVATE_CONVERSATION_MODES, type PrivateConversationMode } from './lib/privateConversation';
import { Alex1AuditPanel } from './components/Alex1AuditPanel';
import { Ars360Panel } from './components/Ars360Panel';
import { FirebaseCloudPanel } from './components/FirebaseCloudPanel';
import { McpProvisioningPanel } from './components/McpProvisioningPanel';
import { type AuthMode, OperatorAuthGate } from './components/OperatorAuthGate';
import { OverviewPanel } from './components/OverviewPanel';
import { evaluateAcceptanceMatrix } from './lib/ars360';
import {
  apiFetch,
  getOperatorSessionToken,
  onOperatorUnauthorized,
  setOperatorSessionToken,
} from './lib/authClient';
import type {
  AcceptanceReportItem,
  AcceptanceSuiteResult,
  Ars360Report,
  Audit2809Report,
  ChatMessage,
  ChatEngine,
  InfrastructureProfile,
  Priorytet0Verification,
} from './lib/types';
import './command-center.css';

const CHAT_STORAGE_KEY = 'bastilla_system2810_chat_v1';

export default function App() {
  const [authChecking, setAuthChecking] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [authMode, setAuthMode] = useState<AuthMode>('env_token');
  const [authMinLength, setAuthMinLength] = useState(12);

  // Default view is the main Bastilla OS workspace ('Mostek i Czat'); Verification is a separate tab.
  const [section, setSection] = useState<CommandSection>('chat');
  const [chatEngine, setChatEngine] = useState<ChatEngine>('gemini');
  const [conversationMode, setConversationMode] = useState<'main' | PrivateConversationMode>('main');

  const [verification, setVerification] = useState<Priorytet0Verification | null>(null);
  const [subagentStatus, setSubagentStatus] = useState<SubagentStatusSnapshot | null>(null);
  const [infra, setInfra] = useState<InfrastructureProfile | null>(null);
  const [audit2809, setAudit2809] = useState<Audit2809Report | null>(null);
  const [resourcePlan, setResourcePlan] = useState<EbonHawk28ResourcePlan | null>(null);
  const [vesselBridge, setVesselBridge] = useState<VesselBridgeStatus | null>(null);
  const [testingBridge, setTestingBridge] = useState(false);
  const [acceptanceSuite, setAcceptanceSuite] = useState<AcceptanceSuiteResult | null>(null);
  const [arsReport, setArsReport] = useState<Ars360Report | null>(null);
  const [artifacts, setArtifacts] = useState<ProvisioningArtifact[]>([]);
  const [githubAudit, setGithubAudit] = useState<GitHubAuditStatus | null>(null);
  const [githubAutoSync, setGithubAutoSync] = useState<GitHubAutoSyncStatus | null>(null);
  const [syncingGithub, setSyncingGithub] = useState(false);
  const [novncUrl, setNovncUrl] = useState<string | null>(null);

  const [loadingVerification, setLoadingVerification] = useState(false);
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [runningAcceptance, setRunningAcceptance] = useState(false);
  const [runningArs, setRunningArs] = useState(false);
  const [sendingChat, setSendingChat] = useState(false);
  const sendingChatRef = useRef(false);
  const continuing = useRef<AbortController|null>(null);
  const [expanding,setExpanding]=useState(false);
  const [continuationNote,setContinuationNote]=useState('');
  useEffect(()=>()=>continuing.current?.abort(),[]);

  const [mcpTested, setMcpTested] = useState(false);

  const parseStoredChatMessages = (raw: string | null): ChatMessage[] => {
    if (!raw) return [];
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (item): item is ChatMessage =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as ChatMessage).content === 'string' &&
          ((item as ChatMessage).role === 'user' || (item as ChatMessage).role === 'assistant')
      );
    } catch {
      return [];
    }
  };

  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    try {
      return parseStoredChatMessages(localStorage.getItem(CHAT_STORAGE_KEY));
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(messages));
    } catch {
      // Ignore storage quota errors
    }
  }, [messages]);

  const loadAudit2809 = useCallback(async () => {
    setLoadingAudit(true);
    try {
      const resp = await apiFetch('/api/audit/2809');
      if (resp.ok) {
        setAudit2809((await resp.json()) as Audit2809Report);
      }
    } catch {
      // Ignore transient fetch failure
    } finally {
      setLoadingAudit(false);
    }
  }, []);

  const loadInitialState = useCallback(async (refreshVerify = false) => {
    setLoadingVerification(true);

    if (refreshVerify) {
      try {
        let localSnapshot: ChatMessage[] = [];
        try {
          localSnapshot = parseStoredChatMessages(localStorage.getItem(CHAT_STORAGE_KEY));
        } catch {
          localSnapshot = [];
        }
        const resp = await apiFetch('/api/system/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ clientMessages: localSnapshot }),
        });
        if (resp.ok) {
          const data = await resp.json();
          if (data.verification) setVerification(data.verification);
          if (data.vesselBridge) setVesselBridge(data.vesselBridge as VesselBridgeStatus);
          if (data.subagent) setSubagentStatus(data.subagent);
          if (data.infra) setInfra(data.infra);
          if (data.audit2809) setAudit2809(data.audit2809);
          if (data.githubAudit) setGithubAudit(data.githubAudit);
          if (data.githubAutoSync) setGithubAutoSync(data.githubAutoSync);
          if (Array.isArray(data.artifacts)) setArtifacts(data.artifacts);
          setNovncUrl(data.novncUrl || null);
          if (Array.isArray(data.chatMessages) && data.chatMessages.length > 0) {
            setMessages(data.chatMessages);
          }
          setLoadingVerification(false);
          return;
        }
      } catch {
        // Fall through to individual endpoints if sync fails
      }
    }

    const infraTask = apiFetch('/api/infra')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setInfra(d);
      })
      .catch(() => {});

    const provTask = apiFetch('/api/provisioning')
      .then((r) => (r.ok ? r.json() : null))
      .then((p) => {
        if (p) {
          setArtifacts(p.artifacts || []);
          setNovncUrl(p.novncUrl || null);
        }
      })
      .catch(() => {});

    const stateTask = apiFetch('/api/state')
      .then((r) => (r.ok ? r.json() : null))
      .then((st) => {
        if (st && Array.isArray(st.chatMessages) && st.chatMessages.length > 0) {
          setMessages(st.chatMessages);
        }
      })
      .catch(() => {});

    const auditTask = apiFetch('/api/github/sync/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.autoSync) setGithubAutoSync(d.autoSync);
        if (d?.audit) setGithubAudit(d.audit);
      })
      .catch(() => {
        apiFetch('/api/migration/github-audit')
          .then((r) => (r.ok ? r.json() : null))
          .then((a) => {
            if (a) setGithubAudit(a);
          })
          .catch(() => {});
      });

    const audit2809Task = loadAudit2809();

    const subagentTask = apiFetch('/api/subagent/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((s) => {
        if (s) setSubagentStatus(s);
      })
      .catch(() => {});

    const resourceTask = apiFetch('/api/ebon-hawk-28/resources')
      .then((r) => (r.ok ? r.json() : null))
      .then((plan) => {
        if (plan) setResourcePlan(plan as EbonHawk28ResourcePlan);
      })
      .catch(() => {});

    const bridgeTask = apiFetch(`/api/ebon-hawk-28/bridge/status${refreshVerify ? '?refresh=1' : ''}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((br) => {
        if (br) setVesselBridge(br as VesselBridgeStatus);
      })
      .catch(() => {});

    const verTask = apiFetch(`/api/verify${refreshVerify ? '?refresh=1' : ''}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((v) => {
        if (v) setVerification(v);
      })
      .catch(() => {})
      .finally(() => setLoadingVerification(false));

    await Promise.all([
      infraTask,
      provTask,
      stateTask,
      auditTask,
      audit2809Task,
      subagentTask,
      resourceTask,
      bridgeTask,
      verTask,
    ]);
  }, [loadAudit2809]);

  const handleTestVesselBridge = useCallback(async () => {
    setTestingBridge(true);
    try {
      const resp = await apiFetch('/api/ebon-hawk-28/bridge/test', { method: 'POST' });
      if (resp.ok) {
        const data = (await resp.json()) as {
          bridge?: VesselBridgeStatus;
          verification?: Priorytet0Verification;
        };
        if (data.bridge) setVesselBridge(data.bridge);
        if (data.verification) setVerification(data.verification);
      }
    } catch {
      // Keep previous bridge snapshot
    } finally {
      setTestingBridge(false);
    }
  }, []);

  const handleChangeVesselBridgeMode = useCallback(async (mode: VesselBridgeMode) => {
    setTestingBridge(true);
    try {
      const resp = await apiFetch('/api/ebon-hawk-28/bridge/mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as {
          bridge?: VesselBridgeStatus;
          verification?: Priorytet0Verification;
        };
        if (data.bridge) setVesselBridge(data.bridge);
        if (data.verification) setVerification(data.verification);
      }
    } catch {
      // Keep previous bridge snapshot
    } finally {
      setTestingBridge(false);
    }
  }, []);

  const checkAuthStatus = useCallback(async () => {
    setAuthChecking(true);
    try {
      const resp = await apiFetch('/api/auth/status');
      if (resp.ok) {
        const data = (await resp.json()) as {
          authenticated?: boolean;
          mode?: AuthMode;
          minLength?: number;
        };
        setAuthMode(data.mode || 'env_token');
        setAuthMinLength(typeof data.minLength === 'number' ? data.minLength : 12);
        setAuthenticated(Boolean(data.authenticated));
      } else {
        setAuthenticated(false);
      }
    } catch {
      setAuthenticated(false);
    } finally {
      setAuthChecking(false);
    }
  }, []);

  useEffect(() => {
    void checkAuthStatus();
    return onOperatorUnauthorized(() => {
      setAuthenticated(false);
      void checkAuthStatus();
    });
  }, [checkAuthStatus]);

  useEffect(() => {
    if (authenticated) {
      void loadInitialState(false);
    }
  }, [authenticated, loadInitialState]);

  const handleLogout = async () => {
    setConversationMode('main');
    continuing.current?.abort();
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore transient network errors on logout
    } finally {
      setOperatorSessionToken(null);
      setAuthenticated(false);
      void checkAuthStatus();
    }
  };

  const handleRunAcceptance = async () => {
    setRunningAcceptance(true);
    try {
      const resp = await apiFetch('/api/acceptance/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ terminalTested: false, mcpTested }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as AcceptanceSuiteResult;
        setAcceptanceSuite(data);
      }
    } finally {
      setRunningAcceptance(false);
    }
  };

  const handleRunArs360 = async () => {
    setRunningArs(true);
    try {
      const resp = await apiFetch('/api/ars360/run', { method: 'POST' });
      if (resp.ok) {
        setArsReport(await resp.json());
      }
    } finally {
      setRunningArs(false);
    }
  };

  const extendReply = async (msg:ChatMessage) => {
    if (continuing.current) return;
    const controller=new AbortController();
    continuing.current=controller;
    setExpanding(true);
    setContinuationNote('');
    let length=msg.content.length;
    try {
      while(!controller.signal.aborted) {
        const response=await apiFetch('/api/chat/continue',{
          method:'POST', headers:{'Content-Type':'application/json'},
          body:JSON.stringify({id:msg.id,length}), signal:controller.signal
        });
        if (!response.ok) throw Error(response.status===409?'Treść zmieniła się. Odśwież czat.':'Nie udało się dokończyć odpowiedzi. Dotychczasowy tekst jest zapisany.');
        const part=await response.json();
        if (!part.delta) { setContinuationNote('Model nie zwrócił nowej treści.'); break; }
        length+=part.delta.length;
        setMessages(prev=>prev.map(m=>m.id===msg.id ? {...m,content:m.content+part.delta,latencyMs:(m.latencyMs||0)+part.elapsed}:m));
        if(!part.needsContinuation) break;
      }
    } catch (e) {
      setContinuationNote(controller.signal.aborted?'Zatrzymano kontynuację.':e instanceof Error?e.message:'Błąd kontynuacji');
    } finally { continuing.current=null;setExpanding(false); }
  };

  const handleSendMessage = async (text: string, image?:File, engine: ChatEngine = chatEngine) => {
    const trimmed = text.trim();
    if (!trimmed || sendingChatRef.current || continuing.current) return;
    setContinuationNote('');
    sendingChatRef.current = true;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: 'user',
      content: image?'[Obraz Vision] '+trimmed:trimmed,
      timestamp: new Date().toISOString(),
    };
    const cleanHistory = messages
      .filter(
        (m) =>
          m.content.trim().length > 0 &&
          m.content.trim() !== 'Brak odpowiedzi tekstowej z modelu Gemini.' &&
          !m.content.trim().startsWith('Błąd wykonania:') &&
          (engine !== 'ollama' || m.role === 'user' || m.provider === 'Ollama lokalna')
      )
      .slice(-14)
      .map((m) => ({ role: m.role, content: m.content.slice(-16000) }));

    setMessages((prev) => [...prev, userMsg]);
    setSendingChat(true);

    try {
      let vision: {mimeType:string;imageBase64:string}|undefined;
      if(image){
        if(image.size>2*1024*1024||!['image/png','image/jpeg','image/webp'].includes(image.type))throw Error('Nieprawidłowy obraz Vision.');
        const bytes=new Uint8Array(await image.arrayBuffer());
        let binary='';
        for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
        vision={mimeType:image.type,imageBase64:btoa(binary)};
      }
      const resp = await apiFetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: trimmed,
          history: cleanHistory,
          clientMessageId: userMsg.id,
          engine,
          ...(vision?{vision}:{}),
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Błąd komunikacji z backendem SI');
      }

      const aiMsg: ChatMessage = {
        id: data.assistantMessage?.id || `a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role: 'assistant',
        content: data.content,
        provider: data.provider,
        modelId: data.modelId,
        requestedAgent: data.requestedAgent,
        fallbackUsed: data.fallbackUsed,
        fallbackReason: data.fallbackReason,
        latencyMs: data.latencyMs,
        timestamp: data.assistantMessage?.timestamp || new Date().toISOString(),
        executionDetails: data.executionDetails || [],
      };
      setMessages((prev) => [...prev, aiMsg]);
      if(data.needsContinuation) await extendReply(aiMsg);

      // Refresh background telemetry only if session is still active
      if (getOperatorSessionToken()) {
        apiFetch('/api/subagent/status')
          .then((r) => (r.ok ? r.json() : null))
          .then((s) => {
            if (s) setSubagentStatus(s);
          })
          .catch(() => {});

        if (Array.isArray(aiMsg.executionDetails) && aiMsg.executionDetails.length > 0) {
          apiFetch('/api/verify?refresh=1')
            .then((r) => (r.ok ? r.json() : null))
            .then((v) => {
              if (v) setVerification(v);
            })
            .catch(() => {});
          apiFetch('/api/infra')
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => {
              if (d) setInfra(d);
            })
            .catch(() => {});
        }
      }
    } catch (err: unknown) {
      const errMsg: ChatMessage = {
        id: `e-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role: 'assistant',
        content: `Błąd wykonania: ${err instanceof Error ? err.message : 'Nieznany błąd'}`,
        provider: 'System Error',
        modelId: 'none',
        timestamp: new Date().toISOString(),
        executionDetails: [],
      };
      setMessages((prev) => [...prev, errMsg]);
    } finally {
      sendingChatRef.current = false;
      setSendingChat(false);
    }
  };

  const handleClearChat = async () => {
    continuing.current?.abort();
    setMessages([]);
    await apiFetch('/api/chat', { method: 'DELETE' }).catch(() => {});
  };

  const handleExportMigrationState = async () => {
    const localSnapshot: Record<string, unknown> = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k) localSnapshot[k] = localStorage.getItem(k);
    }
    const resp = await apiFetch('/api/migration/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(localSnapshot),
    });
    if (!resp.ok) return;
    const bundle = await resp.json();
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bastilla-migration-state-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRunGitHubSync = async () => {
    setSyncingGithub(true);
    try {
      const resp = await apiFetch('/api/github/sync/run', { method: 'POST' });
      const data = await resp.json().catch(() => null);
      if (data?.autoSync) setGithubAutoSync(data.autoSync);
      if (data?.audit) setGithubAudit(data.audit);
    } finally {
      setSyncingGithub(false);
    }
  };

  const handleToggleGitHubAutoSync = async (enabled: boolean) => {
    setSyncingGithub(true);
    try {
      const resp = await apiFetch('/api/github/sync/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      const data = await resp.json().catch(() => null);
      if (data?.autoSync) setGithubAutoSync(data.autoSync);
    } finally {
      setSyncingGithub(false);
    }
  };

  const acceptanceReport: AcceptanceReportItem[] =
    acceptanceSuite?.report ??
    (infra && verification
      ? evaluateAcceptanceMatrix({
          infra,
          verification,
          terminalTested: false,
          mcpTested,
          guiAvailable: Boolean(verification?.graphicsDesktopUrl || novncUrl),
          githubSynced: Boolean(
            (githubAudit?.gitInitialized && githubAudit?.remoteConfigured) ||
              githubAutoSync?.lastStatus === 'SYNCED'
          ),
          databaseReady: true,
          privateAccessUrl: verification?.graphicsDesktopUrl || null,
        })
      : []);

  if (authChecking || !authenticated) {
    return (
      <OperatorAuthGate
        mode={authMode}
        minLength={authMinLength}
        checking={authChecking}
        onAuthenticated={(nextMode) => {
          setAuthMode(nextMode);
          setAuthenticated(true);
        }}
      />
    );
  }

  return (
    <CommandCenterShell
      section={section}
      onNavigate={setSection}
      onRefresh={() => void loadInitialState(true)}
      onLogout={() => void handleLogout()}
      loading={loadingVerification}
      verification={verification}
      infra={infra}
      vesselBridge={vesselBridge}
      githubAutoSync={githubAutoSync}
      novncUrl={novncUrl}
    >
        {section === 'chat' && (
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800/80 mb-3" role="group" aria-label="Tryb rozmowy Bastilla Mitek">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-mono text-slate-400 mr-1">Wybór trybu:</span>
              <button
                type="button"
                aria-pressed={conversationMode === 'main'}
                disabled={sendingChat || expanding}
                className={`px-3 py-1.5 text-xs font-mono font-medium border transition-colors cursor-pointer ${
                  conversationMode === 'main'
                    ? 'bg-cyan-950 text-cyan-200 border-cyan-600 shadow-sm shadow-cyan-950/60'
                    : 'bg-[#0a0e16] text-slate-300 border-slate-700 hover:border-slate-500'
                }`}
                onClick={() => setConversationMode('main')}
              >
                Czat Administracyjny (System 2810)
              </button>
              {(Object.keys(PRIVATE_CONVERSATION_MODES) as PrivateConversationMode[]).map((mode) => {
                const isSelected = conversationMode === mode;
                const isFlirtMode = mode === 'flirt';
                return (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={isSelected}
                    disabled={sendingChat || expanding}
                    className={`px-3 py-1.5 text-xs font-mono font-medium border transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                      isSelected
                        ? isFlirtMode
                          ? 'bg-rose-950 text-rose-200 border-rose-600 shadow-sm shadow-rose-950/60'
                          : 'bg-purple-950 text-purple-200 border-purple-600 shadow-sm'
                        : isFlirtMode
                        ? 'bg-[#0a0e16] text-rose-300/90 border-rose-900/60 hover:border-rose-700/80'
                        : 'bg-[#0a0e16] text-slate-300 border-slate-700 hover:border-slate-500'
                    }`}
                    onClick={() => setConversationMode(mode)}
                  >
                    <span>{PRIVATE_CONVERSATION_MODES[mode].label}</span>
                  </button>
                );
              })}
            </div>
            {conversationMode !== 'main' && (
              <span className="text-xs font-mono text-rose-400/90 hidden sm:inline-flex items-center gap-1">
                Prywatna sesja · Zero zapisu w bazie
              </span>
            )}
          </div>
        )}
        {section === 'chat' && conversationMode !== 'main' && <PrivateConversationPanel key={conversationMode} mode={conversationMode} />}
        {section === 'chat' && conversationMode === 'main' && (
          <AgentChatPanel
            messages={messages}
            verification={verification}
            subagentStatus={subagentStatus}
            engine={chatEngine}
            onEngineChange={setChatEngine}
            sending={sendingChat || expanding}
            expanding={expanding}
            note={continuationNote}
            onContinue={msg=>void extendReply(msg)}
            onStop={()=>continuing.current?.abort()}
            onSendMessage={(txt,image,engine) => void handleSendMessage(txt,image,engine)}
            onVerificationUpdated={(v) => setVerification(v)}
            onClearHistory={() => void handleClearChat()}
          />
        )}

        {section === 'ebon_hawk_28' && (
          <Alex1AuditPanel
            audit={audit2809}
            infra={infra}
            verification={verification}
            resourcePlan={resourcePlan}
            subagentStatus={subagentStatus}
            vesselBridge={vesselBridge}
            testingBridge={testingBridge}
            loading={loadingAudit}
            onTestBridge={() => void handleTestVesselBridge()}
            onChangeBridgeMode={(mode) => void handleChangeVesselBridgeMode(mode)}
            onRefreshAudit={() => {
              void loadAudit2809();
              void handleTestVesselBridge();
              apiFetch('/api/ebon-hawk-28/resources')
                .then((r) => (r.ok ? r.json() : null))
                .then((plan) => {
                  if (plan) setResourcePlan(plan as EbonHawk28ResourcePlan);
                })
                .catch(() => {});
            }}
            onNavigateTab={(tab) => setSection(tab)}
          />
        )}

        {section === 'ars360' && (
          <Ars360Panel
            report={arsReport}
            running={runningArs}
            onRunArs360={() => void handleRunArs360()}
          />
        )}

        {section === 'mcp' && (
          <McpProvisioningPanel
            artifacts={artifacts}
            githubAudit={githubAudit}
            githubAutoSync={githubAutoSync}
            syncingGithub={syncingGithub}
            onRunGitHubSync={() => void handleRunGitHubSync()}
            onToggleGitHubAutoSync={(enabled) => void handleToggleGitHubAutoSync(enabled)}
            onMcpTested={() => setMcpTested(true)}
            onExportMigrationState={() => void handleExportMigrationState()}
          />
        )}

        {section === 'verification' && (
          <OverviewPanel
            verification={verification}
            infra={infra}
            acceptanceReport={acceptanceReport}
            acceptanceSuite={acceptanceSuite}
            loadingVerification={loadingVerification}
            runningAcceptance={runningAcceptance}
            onRefreshVerification={() => void loadInitialState(true)}
            onRunAcceptanceSuite={() => void handleRunAcceptance()}
          />
        )}

        {section === 'firebase' && (
          <FirebaseCloudPanel
            messages={messages}
            infra={infra}
            verification={verification}
          />
        )}
    </CommandCenterShell>
  );
}
