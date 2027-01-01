import { LogOut, Menu, Orbit, RefreshCw, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { SubagentStatusSnapshot } from '../server/subagentBridge';
import type { GitHubAutoSyncStatus } from '../server/githubAutoSync';
import type { GitHubAuditStatus } from '../server/migration';
import type { ProvisioningArtifact } from '../server/provisioning';
import type { EbonHawk28ResourcePlan } from '../server/resourcePlanner';
import type { VesselBridgeMode, VesselBridgeStatus } from '../server/vesselBridge';
import { AgentChatPanel } from './components/AgentChatPanel';
import { PrivateConversationPanel } from './components/PrivateConversationPanel';
import { PRIVATE_CONVERSATION_MODES, type PrivateConversationMode } from './lib/privateConversation';
import { Alex1AuditPanel } from './components/Alex1AuditPanel';
import { Ars360Panel } from './components/Ars360Panel';
import { FirebaseCloudPanel } from './components/FirebaseCloudPanel';
import { useFirebase } from './components/FirebaseProvider';
import { McpProvisioningPanel } from './components/McpProvisioningPanel';
import { type AuthMode, OperatorAuthGate } from './components/OperatorAuthGate';
import { OverviewPanel } from './components/OverviewPanel';
import { StatusBadge } from './components/StatusBadge';
import { TerminalWorkspace } from './components/TerminalWorkspace';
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
  ChatChannel,
  ChatMessage,
  InfrastructureProfile,
  Priorytet0Verification,
} from './lib/types';

type ActiveSection = 'chat' | 'ebon_hawk_28' | 'terminal' | 'ars360' | 'mcp' | 'verification' | 'firebase';

const CHAT_STORAGE_KEY = 'bastilla_system2810_chat_v1';

const NAV_ITEMS: Array<{ id: ActiveSection; label: string }> = [
  { id: 'chat', label: 'Czat z Bastilla Mitek' },
  { id: 'ebon_hawk_28', label: 'Statek ebon_hawk_28' },
  { id: 'terminal', label: 'Terminal PTY' },
  { id: 'ars360', label: 'ARS-360 Kobayashi V4' },
  { id: 'mcp', label: 'MCP i Provisioning' },
  { id: 'verification', label: 'Weryfikacja i Stan' },
  { id: 'firebase', label: 'Firebase Cloud' },
];

export default function App() {
  const { user: firebaseUser, connection: firebaseConnection } = useFirebase();
  const [authChecking, setAuthChecking] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [authMode, setAuthMode] = useState<AuthMode>('env_token');
  const [authMinLength, setAuthMinLength] = useState(12);

  // Default view is the main Bastilla OS workspace ('Mostek i Czat'); Verification is a separate tab.
  const [section, setSection] = useState<ActiveSection>('chat');
  const [chatChannel, setChatChannel] = useState<ChatChannel>('bastilla');
  const [conversationMode, setConversationMode] = useState<'main' | PrivateConversationMode>('main');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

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

  const [terminalTested, setTerminalTested] = useState(false);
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

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    let requesting = false;
    let loggedFailure = false;
    const refreshSyncStatus = async () => {
      if (requesting) return;
      requesting = true;
      try {
        const response = await apiFetch('/api/github/sync/live');
        if (!response.ok) throw new Error(`GitHub sync status returned HTTP ${response.status}`);
        const data = await response.json();
        if (active && data?.autoSync) setGithubAutoSync(data.autoSync);
        loggedFailure = false;
      } catch (err) {
        if (!loggedFailure) {
          console.error('Could not refresh GitHub auto-sync status.', err);
          loggedFailure = true;
        }
      } finally {
        requesting = false;
      }
    };

    void refreshSyncStatus();
    const timer = window.setInterval(() => void refreshSyncStatus(), 2_500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [authenticated]);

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
        body: JSON.stringify({ terminalTested, mcpTested }),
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

  const handleSendMessage = async (text: string, image?:File, channel: ChatChannel = chatChannel) => {
    const trimmed = text.trim();
    if (!trimmed || sendingChatRef.current || continuing.current) return;
    setContinuationNote('');
    sendingChatRef.current = true;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: 'user',
      content: image?'[Obraz Vision] '+trimmed:trimmed,
      channel,
      timestamp: new Date().toISOString(),
    };
    const cleanHistory = messages
      .filter(
        (m) =>
          (m.channel ?? 'bastilla') === channel &&
          m.content.trim().length > 0 &&
          m.content.trim() !== 'Brak odpowiedzi tekstowej z modelu Gemini.' &&
          !m.content.trim().startsWith('Błąd wykonania:')
      )
      .slice(-14)
      .map((m) => ({ role: m.role, content: m.content.slice(-16000), channel }));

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
          ars28Mode: channel === 'ars28',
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
        channel,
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
        channel,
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

  const handleClearChat = async (channel: ChatChannel = chatChannel) => {
    continuing.current?.abort();
    try {
      const response = await apiFetch(`/api/chat?channel=${channel}`, { method: 'DELETE' });
      if (!response.ok) throw new Error(`HTTP_${response.status}`);
      setMessages((prev) => prev.filter((message) => (message.channel ?? 'bastilla') !== channel));
    } catch (error) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          role: 'assistant',
          content: `Nie udało się wyczyścić historii kanału: ${error instanceof Error ? error.message : 'UNKNOWN_ERROR'}`,
          channel,
          provider: 'System Error',
          modelId: 'none',
          timestamp: new Date().toISOString(),
        },
      ]);
    }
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
          terminalTested,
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

  const vesselConnected =
    verification?.EBON_HAWK_28_CONNECTION_STATUS === 'CONNECTED_SSH' ||
    verification?.EBON_HAWK_28_CONNECTION_STATUS === 'CONNECTED_MCP' ||
    verification?.EBON_HAWK_28_CONNECTION_STATUS === 'CONNECTED_SSH_AND_MCP' ||
    verification?.EBON_HAWK_28_CONNECTION_STATUS === 'CONNECTED_LOCAL_VM';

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
    <div className="min-h-screen bg-[#07090e] text-slate-100 flex flex-col">
      {/* Bastilla OS 3-Zone Top Bar */}
      <header className="border-b border-slate-800 bg-[#0a0e16] shrink-0">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          {/* Zone 1: SYSTEM 2810 wordmark */}
          <div
            className="flex items-center gap-2.5 whitespace-nowrap shrink-0"
            role="img"
            aria-label="SYSTEM 2810 · Bastilla OS"
          >
            <span className="grid place-items-center w-9 h-9 border border-cyan-500/50 bg-cyan-500/10 text-cyan-300">
              <Orbit className="w-5 h-5" aria-hidden="true" />
            </span>
            <span className="flex flex-col leading-none">
              <span className="font-mono text-[9px] font-semibold tracking-[0.24em] text-cyan-400">
                SYSTEM
              </span>
              <span className="font-display text-lg font-bold tracking-[0.08em] text-white">
                2810
              </span>
            </span>
          </div>

          {/* Zone 2: Horizontal Navigation Tabs (Desktop) */}
          <nav className="hidden xl:flex items-center gap-3.5" aria-label="Nawigacja główna">
            {NAV_ITEMS.map((item) => {
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => setSection(item.id)}
                  className={`py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                    active
                      ? 'text-cyan-400 border-cyan-400'
                      : 'text-slate-300 border-transparent hover:text-white hover:border-slate-600'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: CTAs + Mobile Menu */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden 2xl:flex items-center gap-2 text-xs font-mono text-slate-400">
              {verification && <StatusBadge status={verification.EBON_HAWK_28_CONNECTION_STATUS} />}
            </div>

            <button
              type="button"
              onClick={() => void loadInitialState(true)}
              disabled={loadingVerification}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-cyan-700/70 bg-cyan-950/30 text-cyan-200 hover:border-cyan-400 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingVerification ? 'animate-spin' : ''}`} />
              <span>Odśwież stan</span>
            </button>

            <button
              type="button"
              onClick={() => void handleLogout()}
              aria-label="Wyloguj operatora"
              title="Wyloguj"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-slate-700 bg-[#0d1118] text-slate-300 hover:border-rose-500/70 hover:text-rose-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Wyloguj</span>
            </button>

            <button
              type="button"
              aria-label={mobileMenuOpen ? 'Zamknij menu' : 'Otwórz menu'}
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="xl:hidden p-2 border border-slate-800 text-slate-200 hover:text-white cursor-pointer"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile / Tablet Navigation Bar */}
        {mobileMenuOpen && (
          <nav className="xl:hidden border-t border-slate-800 px-4 py-2.5 flex flex-wrap gap-2 bg-[#0a0e16]">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setSection(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`px-3 py-1.5 text-xs font-medium whitespace-nowrap cursor-pointer ${
                  section === item.id
                    ? 'bg-cyan-500 text-slate-950 font-semibold'
                    : 'text-slate-300 border border-slate-800 bg-[#0d1118]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>
        )}
      </header>

      {/* Compact Bastilla OS Status Strip (Honest Real Telemetry) */}
      <div className="border-b border-cyan-950/90 bg-[#080d16] shrink-0">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className={vesselConnected || vesselBridge?.allOperational ? 'text-emerald-400 font-semibold' : 'text-amber-400 font-semibold'}>
              {vesselBridge?.effectiveState === 'HYBRID_DUAL_ACTIVE'
                ? '● HYBRYDA SSH+MCP (DUAL-ACTIVE) · EBON_HAWK_28 POŁĄCZONY'
                : vesselBridge?.effectiveState === 'HYBRID_SSH_TUNNEL_MCP'
                ? '● HYBRYDA SSH→MCP (TUNEL) · EBON_HAWK_28 POŁĄCZONY'
                : vesselConnected || vesselBridge?.allOperational
                ? '● ZEWNĘTRZNY WĘZEŁ EBON_HAWK_28 (SSH / MCP AKTYWNY)'
                : `○ HOST: ${infra?.osName || 'Debian 12 (sandbox)'} · MOST EBON_HAWK_28 (${(vesselBridge?.preferredMode || 'hybrid').toUpperCase()}): OCZEKUJE NA SEKRETY`}
            </span>
            <span className="hidden sm:inline text-cyan-300">
              {infra?.environmentClass || 'CONTAINER_SANDBOX'} · {infra?.hostname || 'localhost'}
            </span>
            <span className="hidden lg:inline text-slate-400">
              Ostatni test: {verification?.ACTUAL_MODEL_ID || 'oczekiwanie'} ({verification?.ACTUAL_PROVIDER || '...'})
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {section !== 'firebase' && (
              <button
                type="button"
                onClick={() => setSection('firebase')}
                className={`px-2 py-0.5 border cursor-pointer ${
                  firebaseUser
                    ? 'border-emerald-700/80 bg-emerald-950/30 text-emerald-300 hover:border-emerald-500'
                    : firebaseConnection.status === 'offline'
                    ? 'border-rose-700/80 bg-rose-950/30 text-rose-300'
                    : 'border-slate-700 bg-[#0b1018] text-cyan-300 hover:border-cyan-500'
                }`}
              >
                {firebaseUser
                  ? `Firebase: ${firebaseUser.email || 'Połączono'}`
                  : 'Firebase Cloud'}
              </button>
            )}
            {section !== 'ebon_hawk_28' && (
              <button
                type="button"
                onClick={() => setSection('ebon_hawk_28')}
                className="px-2 py-0.5 border border-slate-700 bg-[#0b1018] text-slate-200 hover:border-cyan-500 cursor-pointer"
              >
                Mostek / Audyt ebon_hawk_28
              </button>
            )}
            {section !== 'verification' && (
              <button
                type="button"
                onClick={() => setSection('verification')}
                className="px-2 py-0.5 bg-cyan-500/20 border border-cyan-600/80 text-cyan-200 hover:bg-cyan-500/30 cursor-pointer"
              >
                Panel Weryfikacji
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Main Content */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-5">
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
            messages={messages.filter((message) => (message.channel ?? 'bastilla') === chatChannel)}
            verification={verification}
            subagentStatus={subagentStatus}
            channel={chatChannel}
            onChannelChange={setChatChannel}
            sending={sendingChat || expanding}
            expanding={expanding}
            note={continuationNote}
            onContinue={msg=>void extendReply(msg)}
            onStop={()=>continuing.current?.abort()}
            onSendMessage={(txt,image,channel) => void handleSendMessage(txt,image,channel)}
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

        {section === 'terminal' && (
          <TerminalWorkspace
            infra={infra}
            novncUrl={novncUrl}
            onTerminalVerified={() => setTerminalTested(true)}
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
      </main>
    </div>
  );
}
