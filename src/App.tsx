import { Ars360TrianglePanel } from './components/Ars360TrianglePanel';
import type { evaluateTriangle } from './utils/ars-360-triangle';
import { followRevision } from './utils/liveSync';
import { useLiveRelease } from './useLiveRelease';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { LogIn, LogOut, Menu, Orbit, RefreshCw, RotateCcw, X } from 'lucide-react';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { ChatView } from './components/ChatView';
import { FirebaseProvider, useFirebase } from './contexts/FirebaseContext';
import type { UploadProgressInfo } from './components/ChatComposer';
import type { DebianControlPayload } from './components/DebianOsPanel';
import type { GptOssSubagentControlPayload } from './components/GptOssSubagentPanel';
import type { NullNodeEvalParams } from './components/NullNodePanel';
import type {
  Alex1ControlPayload,
  AutonomyMode,
  ChatModelTelemetry,
  ChatTarget,
  CloakMode,
  CommandExecutionMode,
  GptOssMissionState,
  OnboardComputerTelemetry,
  ShipMessage,
  ShipTelemetry,
  ToolExecutionTrace,
  VmGpuProfileId,
  VpnPacketLogEntry,
  VpnTunnelPublicState,
  WorkspaceView,
} from './types';
import { ClientVpnTunnel } from './vpnClient';

const SphericalEngineView = React.lazy(() =>
  import('./components/SphericalEngineView').then((m) => ({ default: m.SphericalEngineView }))
);
const OnboardComputerView = React.lazy(() =>
  import('./components/OnboardComputerView').then((m) => ({ default: m.OnboardComputerView }))
);
const ShipTelemetryView = React.lazy(() =>
  import('./components/ShipTelemetryView').then((m) => ({ default: m.ShipTelemetryView }))
);
const VpnTunnelView = React.lazy(() =>
  import('./components/VpnTunnelView').then((m) => ({ default: m.VpnTunnelView }))
);

const NAV_ITEMS: Array<{ id: WorkspaceView; label: string }> = [
  { id: 'chat', label: 'Mostek i Czat' },
  { id: 'ship', label: 'Statek Alex_1' },
  { id: 'sphere', label: 'Silnik Sferyczny' },
  { id: 'computer', label: 'Komputer Pokładowy' },
  { id: 'vpn', label: 'VPN i Obrona' },
];

function InnerApp() {
  const {
    user: firebaseUser,
    authReady: firebaseAuthReady,
    authBusy: firebaseAuthBusy,
    signInWithGoogle,
    signOutOperator,
  } = useFirebase();
  const vpnRef = useRef<ClientVpnTunnel>(new ClientVpnTunnel());
  const [view, setView] = useState<WorkspaceView>('chat');
  const [chatFullscreen, setChatFullscreen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [tunnel, setTunnel] = useState<VpnTunnelPublicState | null>(null);
  const [shipTelemetry, setShipTelemetry] = useState<ShipTelemetry | null>(null);
  const [computerTelemetry, setComputerTelemetry] = useState<OnboardComputerTelemetry | null>(null);
  const [messages, setMessages] = useState<ShipMessage[]>([]);
  const [auditLog, setAuditLog] = useState<VpnPacketLogEntry[]>([]);

  const [triangle, setTriangle] = useState<ReturnType<typeof evaluateTriangle> | null>(null);
  const [booting, setBooting] = useState(true);
  const [busy, setBusy] = useState(false);
  const [bootError, setBootError] = useState('');
  const [pendingUiSync, setPendingUiSync] = useState<{
    revision: number;
    path: string;
    changeId: string;
    ts: string;
  } | null>(null);

  const pendingRelease = useLiveRelease(busy || booting || view !== 'chat');
  const notifyRevision = useRef<(value: unknown) => void>(() => {});
  const tunnelReady = tunnel?.status === 'connected';
  useEffect(() => {
    if (!tunnelReady) return;
    let disposed = false;
    const vpn = vpnRef.current;
    const sync = followRevision(async () => {
      if (disposed) return;
      const snapshot = await vpn.sendEncryptedAction('chan_gpt_oss', { kind: 'sync_snapshot' });
      if (disposed) return;
      const activeId = vpn.getTunnelId();
      if (activeId && snapshot.tunnel.tunnelId !== activeId) return;
      if (!Array.isArray(snapshot.allMessages)) throw new Error('Missing snapshot');
      setTriangle(snapshot.ars360Triangle ?? null);
      setMessages(snapshot.allMessages);
      if (activeId) setTunnel(snapshot.tunnel);
      setComputerTelemetry(snapshot.computerTelemetry);
      setShipTelemetry(snapshot.shipTelemetry);
    });
    let polling = false;
    const probe = async () => {
      if (polling || document.hidden || disposed) return;
      const token = vpn.getSessionToken();
      if (!token) return;
      polling = true;
      try {
        const r = await fetch('/api/vpn/status?revision=1', {
          cache: 'no-store',
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(5000),
        });
        if (r.ok) {
          const body = await r.json().catch(() => ({}));
          if (body.revision) sync.notify(body.revision);
        }
      } catch {
        // Recheck after reconnect.
      } finally {
        polling = false;
      }
    };
    notifyRevision.current = sync.notify;
    void probe();
    const timer = window.setInterval(probe, 15_000);
    window.addEventListener('online', probe);
    document.addEventListener('visibilitychange', probe);
    return () => {
      disposed = true;
      sync.close();
      notifyRevision.current = () => {};
      clearInterval(timer);
      window.removeEventListener('online', probe);
      document.removeEventListener('visibilitychange', probe);
    };
  }, [tunnelReady]);

  useEffect(() => {
    if (!tunnelReady) { setTriangle(null); return; }
    let disposed = false;
    const vpn = vpnRef.current;
    const id = vpn.getTunnelId();
    void vpn.sendEncryptedAction('chan_gpt_oss', { kind: 'sync_snapshot' }).then((snapshot) => {
      if (!disposed && id === vpn.getTunnelId() && !vpn.isManuallyDisconnected()) setTriangle(snapshot.ars360Triangle ?? null);
    }).catch(() => { if (!disposed) setTriangle(null); });
    return () => { disposed = true; };
  }, [tunnelReady]);

  const connectVpn = useCallback(async (isExplicitUserAction = false) => {
    setBusy(true);
    setBootError('');
    try {
      const data = await vpnRef.current.connect();
      setTunnel(data.tunnel);
      setShipTelemetry(data.shipTelemetry);
      setComputerTelemetry(data.computerTelemetry);
      setMessages(data.messages);
      setAuditLog(data.auditLog);
    } catch (err) {
      setTunnel(null);
      if (isExplicitUserAction || true) {
        setBootError(
          err instanceof Error
            ? err.message
            : 'Tunel VPN E2E jest wymagany (FAIL-CLOSED) — nie udało się zestawić szyfrowanej sesji.'
        );
      }
    } finally {
      setBooting(false);
      setBusy(false);
    }
  }, []);

  const disconnectVpn = useCallback(async () => {
    setBusy(true);
    try {
      const nextTunnel = await vpnRef.current.disconnect();
      if (nextTunnel) setTunnel(nextTunnel);
    } finally {
      setBusy(false);
    }
  }, []);

  const toggleTunnel = useCallback(async () => {
    if (tunnel?.status === 'connected') {
      await disconnectVpn();
    } else {
      await connectVpn(true);
    }
  }, [connectVpn, disconnectVpn, tunnel?.status]);

  const toggleChatFullscreen = useCallback(() => {
    setChatFullscreen((prev) => !prev);
  }, []);

  useEffect(() => {
    if (!chatFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setChatFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [chatFullscreen]);

  const didInitRef = useRef(false);

  useEffect(() => {
    if (didInitRef.current) return;
    didInitRef.current = true;
    void connectVpn(false);
  }, [connectVpn]);

  useEffect(() => {
    if (!tunnelReady) return;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    let disposed = false;
    let retryTimer: number | null = null;
    let retryDelayMs = 250;
    let ws: WebSocket | null = null;

    const connect = () => {
      if (disposed) return;
      const tunnelId = vpnRef.current.getTunnelId();
      const token = vpnRef.current.getSessionToken();
      if (!tunnelId || !token) return;
      ws = new WebSocket(`${proto}//${window.location.host}/ws`);

      ws.onopen = () => {
        if (disposed || !ws) return;
        ws.send(JSON.stringify({ type: 'auth', tunnelId, token }));
        window.dispatchEvent(new Event('ship-reconnected'));
        retryDelayMs = 250;
      };
      ws.onmessage = (evt) => {
        if (disposed) return;
        try {
          const frame = JSON.parse(evt.data);
          if (frame.type === 'release') window.dispatchEvent(new Event('ship-reconnected'));
          if (frame.type === 'telemetry') {
            notifyRevision.current(frame.revision);
            if (frame.tunnel) {
              setTunnel((prev) => {
                const localId = vpnRef.current.getTunnelId();
                if (!localId) {
                  return null;
                }
                if (frame.tunnel.tunnelId === localId) {
                  return frame.tunnel;
                }
                return prev;
              });
            }
            if (frame.shipTelemetry) setShipTelemetry(frame.shipTelemetry);
            if (frame.computerTelemetry) setComputerTelemetry(frame.computerTelemetry);
            if (Array.isArray(frame.auditLog)) setAuditLog(frame.auditLog);
          } else if (frame.type === 'ui_sync' && typeof frame.path === 'string') {
            setPendingUiSync({
              revision: typeof frame.revision === 'number' ? frame.revision : Date.now(),
              path: frame.path,
              changeId: typeof frame.changeId === 'string' ? frame.changeId : 'sync',
              ts: typeof frame.ts === 'string' ? frame.ts : new Date().toISOString(),
            });
          }
        } catch {
          // ignore malformed telemetry frame
        }
      };
      ws.onclose = () => {
        if (disposed) return;
        retryTimer = window.setTimeout(connect, retryDelayMs);
        retryDelayMs = Math.min(retryDelayMs * 2, 10_000);
      };
    };

    connect();
    return () => {
      disposed = true;
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
      }
      if (ws?.readyState === WebSocket.OPEN) {
        ws.close();
      } else if (ws?.readyState === WebSocket.CONNECTING) {
        ws.addEventListener('open', () => ws?.close(), { once: true });
      }
    };
  }, [tunnelReady]);

  const handleSendMessage = useCallback(
    async (
      text: string,
      target: ChatTarget,
      files?: File[],
      onUploadProgress?: (info: UploadProgressInfo) => void,
      commandMode?: CommandExecutionMode
    ) => {
      setBusy(true);
      try {
        const attachmentIds: string[] = [];
        if (files && files.length > 0) {
          for (let i = 0; i < files.length; i += 1) {
            const file = files[i];
            const meta = await vpnRef.current.uploadAttachment(target, file, (pct) => {
              onUploadProgress?.({
                fileIndex: i + 1,
                totalFiles: files.length,
                fileName: file.name,
                pct,
              });
            });
            attachmentIds.push(meta.id);
          }
        }

        const res = await vpnRef.current.sendEncryptedAction(target, {
          kind: 'chat',
          text,
          target,
          ...(commandMode ? { commandMode } : {}),
          ...(attachmentIds.length > 0 ? { attachmentIds } : {}),
        });
        setTunnel(res.tunnel);
        setShipTelemetry(res.shipTelemetry);
        setComputerTelemetry(res.computerTelemetry);
        if (res.messagesAppended.length > 0) {
          setMessages((prev) => {
            const seen = new Set(prev.map((m) => m.id));
            const fresh = res.messagesAppended.filter((m) => !seen.has(m.id));
            return fresh.length > 0 ? [...prev, ...fresh] : prev;
          });
        }
      } finally {
        setBusy(false);
      }
    },
    []
  );

  const handleFetchMedia = useCallback(
    (mediaId: string) => vpnRef.current.fetchMediaOverVpn(mediaId),
    []
  );

  const handleClearTarget = useCallback(async (target: ChatTarget) => {
    setBusy(true);
    try {
      const res = await vpnRef.current.sendEncryptedAction(target, {
        kind: 'clear_chat',
        target,
      });
      setTunnel(res.tunnel);
      if (res.allMessages) setMessages(res.allMessages);
    } finally {
      setBusy(false);
    }
  }, []);

  const handleRunCommandOnTarget = useCallback(
    async (target: ChatTarget, command: string, commandMode?: CommandExecutionMode) => {
      setBusy(true);
      try {
        const res = await vpnRef.current.sendEncryptedAction(target, {
          kind: 'command',
          command,
          target,
          ...(commandMode ? { commandMode } : {}),
        });
        setTunnel(res.tunnel);
        setShipTelemetry(res.shipTelemetry);
        setComputerTelemetry(res.computerTelemetry);
        if (res.messagesAppended.length > 0) {
          setMessages((prev) => {
            const seen = new Set(prev.map((m) => m.id));
            return [...prev, ...res.messagesAppended.filter((m) => !seen.has(m.id))];
          });
        }
      } finally {
        setBusy(false);
      }
    },
    []
  );

  const handlePingTunnel = useCallback(async (): Promise<number> => {
    setBusy(true);
    try {
      const t0 = performance.now();
      const res = await vpnRef.current.sendEncryptedAction('chan_gpt_oss', {
        kind: 'ping',
        clientSentAtMs: Date.now(),
        target: 'chan_gpt_oss',
      });
      setTunnel(res.tunnel);
      setShipTelemetry(res.shipTelemetry);
      setComputerTelemetry(res.computerTelemetry);
      return Number((performance.now() - t0).toFixed(1));
    } finally {
      setBusy(false);
    }
  }, []);

  const handleDefenseControl = useCallback(
    async (payload: {
      action: 'set_cloak' | 'configure_shield' | 'orbital_drill' | 'clear_quarantine';
      cloakMode?: CloakMode;
      enabled?: boolean;
      phaseInversionPct?: number;
      decoyEchoesActive?: boolean;
      nodeId?: string;
    }) => {
      setBusy(true);
      try {
        const res = await vpnRef.current.sendEncryptedAction('chan_gpt_oss', {
          kind: 'defense_control',
          ...payload,
          target: 'chan_gpt_oss',
        });
        setTunnel(res.tunnel);
        setShipTelemetry(res.shipTelemetry);
        setComputerTelemetry(res.computerTelemetry);
      } finally {
        setBusy(false);
      }
    },
    []
  );

  const handleDebianControl = useCallback(async (payload: DebianControlPayload) => {
    setBusy(true);
    try {
      const res = await vpnRef.current.sendEncryptedAction('chan_gpt_oss', {
        kind: 'debian_control',
        ...payload,
        target: 'chan_gpt_oss',
      });
      setTunnel(res.tunnel);
      setShipTelemetry(res.shipTelemetry);
      setComputerTelemetry(res.computerTelemetry);
    } finally {
      setBusy(false);
    }
  }, []);

  const handleAlex1Control = useCallback(async (payload: Alex1ControlPayload) => {
    setBusy(true);
    try {
      const res = await vpnRef.current.sendEncryptedAction('chan_gpt_oss', {
        kind: 'alex1_control',
        ...payload,
        target: 'chan_gpt_oss',
      });
      setTunnel(res.tunnel);
      setShipTelemetry(res.shipTelemetry);
      setComputerTelemetry(res.computerTelemetry);
    } finally {
      setBusy(false);
    }
  }, []);

  const handleGptOssSubagentControl = useCallback(async (payload: GptOssSubagentControlPayload) => {
    setBusy(true);
    try {
      const res = await vpnRef.current.sendEncryptedAction('chan_gpt_oss', {
        kind: 'gpt_oss_subagent_control',
        ...payload,
        target: 'chan_gpt_oss',
      });
      setTunnel(res.tunnel);
      setShipTelemetry(res.shipTelemetry);
      setComputerTelemetry(res.computerTelemetry);
      return {
        gptOssMission: res.gptOssMission,
        gptOssRollbackResult: res.gptOssRollbackResult,
      };
    } finally {
      setBusy(false);
    }
  }, []);

  const handleCloudflareControl = useCallback(
    async (payload: {
      action: 'probe' | 'mcp_call';
      toolName?: string;
      args?: Record<string, unknown>;
    }) => {
      setBusy(true);
      try {
        const res = await vpnRef.current.sendEncryptedAction('chan_gpt_oss', {
          kind: 'cf_control',
          ...payload,
          target: 'chan_gpt_oss',
        });
        setTunnel(res.tunnel);
        setShipTelemetry(res.shipTelemetry);
        setComputerTelemetry(res.computerTelemetry);
        return res.cfToolResult;
      } finally {
        setBusy(false);
      }
    },
    []
  );

  const handleEvaluateSphere = useCallback(
    async (params: {
      segmentsCount?: number;
      stepsPerSegment?: number;
      radius?: number;
      includeSourceCode?: boolean;
    }) => {
      setBusy(true);
      try {
        const res = await vpnRef.current.sendEncryptedAction('chan_gpt_oss', {
          kind: 'sphere_eval',
          ...params,
          target: 'chan_gpt_oss',
        });
        setTunnel(res.tunnel);
        setShipTelemetry(res.shipTelemetry);
        setComputerTelemetry(res.computerTelemetry);
        return {
          snapshot: res.sphericalSnapshot,
          sourceCode: res.sphericalSourceCode,
        };
      } finally {
        setBusy(false);
      }
    },
    []
  );

  const handleEvaluateNullNode = useCallback(async (params: NullNodeEvalParams) => {
    setBusy(true);
    try {
      const res = await vpnRef.current.sendEncryptedAction('chan_gpt_oss', {
        kind: 'null_node_eval',
        ...params,
        target: 'chan_gpt_oss',
      });
      setTunnel(res.tunnel);
      setShipTelemetry(res.shipTelemetry);
      setComputerTelemetry(res.computerTelemetry);
      return {
        report: res.nullNodeReport,
        advisory: res.nullNodeAdvisory,
        sourceCode: res.nullNodeSourceCode,
      };
    } finally {
      setBusy(false);
    }
  }, []);

  const handleLlmControl = useCallback(
    async (payload: {
      action: 'probe' | 'configure';
      baseUrl?: string;
      modelId?: string;
    }): Promise<ChatModelTelemetry | undefined> => {
      setBusy(true);
      try {
        const res = await vpnRef.current.sendEncryptedAction('chan_gpt_oss', {
          kind: 'llm_control',
          ...payload,
          target: 'chan_gpt_oss',
        });
        setTunnel(res.tunnel);
        setShipTelemetry(res.shipTelemetry);
        setComputerTelemetry(res.computerTelemetry);
        return res.computerTelemetry?.chatModel;
      } finally {
        setBusy(false);
      }
    },
    []
  );

  const handleMissionControl = useCallback(
    async (payload: {
      action:
        | 'execute_full_mission'
        | 'configure_vllm_abliterated'
        | 'sync_spacetime'
        | 'test_dialogue_with_self'
        | 'migrate_binary_hyperspace';
      gpuProfileId?: VmGpuProfileId;
      hfWeightsRepo?: string;
      vllmQuantization?: 'fp8' | 'awq' | 'bitsandbytes' | 'bf16';
      baseUrl?: string;
    }): Promise<GptOssMissionState | undefined> => {
      setBusy(true);
      try {
        const res = await vpnRef.current.sendEncryptedAction('chan_gpt_oss', {
          kind: 'mission_control',
          ...payload,
          target: 'chan_gpt_oss',
        });
        setTunnel(res.tunnel);
        setShipTelemetry(res.shipTelemetry);
        setComputerTelemetry(res.computerTelemetry);
        if (res.messagesAppended && res.messagesAppended.length > 0) {
          setMessages((prev) => {
            const seen = new Set(prev.map((m) => m.id));
            const fresh = res.messagesAppended!.filter((m) => !seen.has(m.id));
            return fresh.length > 0 ? [...prev, ...fresh] : prev;
          });
        }
        return res.computerTelemetry?.missionState;
      } finally {
        setBusy(false);
      }
    },
    []
  );

  const handleAutonomyControl = useCallback(
    async (payload: {
      mode?: AutonomyMode;
      autonomousInitiativeEnabled?: boolean;
      spontaneousPulseIntervalSec?: number;
    }) => {
      setBusy(true);
      try {
        const res = await vpnRef.current.sendEncryptedAction('chan_gpt_oss', {
          kind: 'autonomy_control',
          ...payload,
          target: 'chan_gpt_oss',
        });
        setTunnel(res.tunnel);
        setShipTelemetry(res.shipTelemetry);
        setComputerTelemetry(res.computerTelemetry);
      } finally {
        setBusy(false);
      }
    },
    []
  );

  const handleAutonomousPulse = useCallback(async (target: ChatTarget = 'chan_gpt_oss') => {
    setBusy(true);
    try {
      const res = await vpnRef.current.sendEncryptedAction(target, {
        kind: 'autonomous_pulse',
        target,
      });
      setTunnel(res.tunnel);
      setShipTelemetry(res.shipTelemetry);
      setComputerTelemetry(res.computerTelemetry);
      if (res.messagesAppended.length > 0) {
        setMessages((prev) => {
          const seen = new Set(prev.map((m) => m.id));
          const fresh = res.messagesAppended.filter((m) => !seen.has(m.id));
          return fresh.length > 0 ? [...prev, ...fresh] : prev;
        });
      }
    } finally {
      setBusy(false);
    }
  }, []);

  const handleRunAiCommand = useCallback(
    async (
      command: string,
      target: ChatTarget = 'chan_gpt_oss'
    ): Promise<{ reply: string; toolTraces: ToolExecutionTrace[]; latencyMs?: number }> => {
      setBusy(true);
      try {
        const res = await vpnRef.current.sendEncryptedAction(target, {
          kind: 'command',
          command,
          commandMode: 'gpt_oss_20b',
          target,
        });
        setTunnel(res.tunnel);
        setShipTelemetry(res.shipTelemetry);
        setComputerTelemetry(res.computerTelemetry);
        if (res.messagesAppended.length > 0) {
          setMessages((prev) => [...prev, ...res.messagesAppended]);
        }
        const replyMsg = [...res.messagesAppended].reverse().find((m) => m.role !== 'user');
        return {
          reply: replyMsg?.content || 'Polecenie przetworzone przez GPT-OSS 20B.',
          toolTraces: res.toolTraces ?? replyMsg?.toolTraces ?? [],
          latencyMs: res.latencyMs,
        };
      } finally {
        setBusy(false);
      }
    },
    []
  );

  const handleExecuteTerminalCommand = useCallback(async (command: string): Promise<string> => {
    setBusy(true);
    try {
      const res = await vpnRef.current.sendEncryptedAction('chan_gpt_oss', {
        kind: 'command',
        command,
        target: 'chan_gpt_oss',
      });
      setTunnel(res.tunnel);
      setShipTelemetry(res.shipTelemetry);
      setComputerTelemetry(res.computerTelemetry);
      if (res.messagesAppended.length > 0) {
        setMessages((prev) => {
          const seen = new Set(prev.map((m) => m.id));
          return [...prev, ...res.messagesAppended.filter((m) => !seen.has(m.id))];
        });
      }
      const reply = [...res.messagesAppended].reverse().find((m) => m.role !== 'user');
      return reply?.content || 'Wykonano polecenie w tunelu VPN E2E.';
    } finally {
      setBusy(false);
    }
  }, []);

  const handleFactoryReset = useCallback(async () => {
    if (
      !window.confirm(
        'Czy na pewno chcesz przywrócić ustawienia fabryczne projektu? Zresetowane zostaną bazy danych SQLite WAL, telemetria oraz historia kanału chan_gpt_oss.'
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      const res = await vpnRef.current.sendEncryptedAction('chan_gpt_oss', {
        kind: 'factory_reset',
        target: 'chan_gpt_oss',
      });
      setTunnel(res.tunnel);
      setShipTelemetry(res.shipTelemetry);
      setComputerTelemetry(res.computerTelemetry);
      if (Array.isArray(res.allMessages)) setMessages(res.allMessages);
    } catch (err) {
      setBootError(err instanceof Error ? err.message : 'Nie udało się wykonać resetu przez tunel VPN E2E.');
    } finally {
      setBusy(false);
    }
  }, []);

  const isConnected = tunnel?.status === 'connected';
  const isChatView = view === 'chat';
  const hideHeader = isChatView && chatFullscreen;

  return (
    <div
      className={
        isChatView
          ? 'h-[100dvh] bg-[#07090e] text-slate-100 flex flex-col overflow-hidden'
          : 'min-h-screen bg-[#07090e] text-slate-100 flex flex-col'
      }
    >
      {pendingRelease && (
        <div role="status" className="text-center text-xs p-1 bg-slate-900 text-cyan-200 border-b border-slate-800 shrink-0">
          Nowa wersja jest gotowa. Po zakończeniu pracy wróć do pustego pola czatu, aby ją wczytać.
        </div>
      )}
      {/* Strict 3-zone Top Bar Contract (hidden in chat Zen full-screen mode) */}
      {!hideHeader && (
        <header className="border-b border-slate-800 bg-[#0a0e16] shrink-0">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-6">
            {/* Zone 1: SYSTEM 2810 wordmark */}
            <div
              className="flex items-center gap-2.5 whitespace-nowrap shrink-0"
              role="img"
              aria-label="SYSTEM 2810 · Binarna Hiperprzestrzeń"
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

            {/* Zone 2: 5 single-line nav links */}
            <nav className="hidden md:flex items-center gap-4 lg:gap-6" aria-label="Nawigacja główna">
              {NAV_ITEMS.map((item) => {
                const active = view === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => {
                      setView(item.id);
                      if (item.id !== 'chat') setChatFullscreen(false);
                    }}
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

            {/* Zone 3: CTAs (+ mobile menu toggle on small screens) */}
            <div className="flex items-center gap-2 shrink-0">
              {firebaseUser ? (
                <button
                  type="button"
                  disabled={firebaseAuthBusy}
                  onClick={() => void signOutOperator()}
                  title={`Zalogowano w Firebase: ${firebaseUser.email ?? firebaseUser.uid}`}
                  data-testid="header-firebase-signout"
                  className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-emerald-700/70 bg-emerald-950/25 text-emerald-200 hover:border-rose-500 hover:text-rose-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>{(firebaseUser.displayName ?? 'Operator').split(' ')[0]} · Wyloguj</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={firebaseAuthBusy || !firebaseAuthReady}
                  onClick={() => void signInWithGoogle()}
                  title="Zaloguj przez Google (Firebase Cloud Sync)"
                  data-testid="header-firebase-signin"
                  className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-cyan-700/70 bg-cyan-950/25 text-cyan-200 hover:border-cyan-400 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>{firebaseAuthBusy ? 'Logowanie…' : 'Zaloguj Google'}</span>
                </button>
              )}

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleFactoryReset()}
                title="Przywróć ustawienia fabryczne projektu"
                className="hidden lg:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-amber-900/60 bg-amber-950/20 text-amber-300 hover:border-amber-600 hover:text-amber-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset fabryczny</span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => void toggleTunnel()}
                className={`px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
                  isConnected
                    ? 'border border-emerald-600 bg-emerald-950/40 text-emerald-200 hover:border-rose-500 hover:text-rose-300'
                    : 'border border-slate-700 bg-[#0d1118] text-slate-300 hover:border-cyan-500 hover:text-white'
                }`}
              >
                {isConnected ? 'Rozłącz VPN' : 'Połącz VPN E2E'}
              </button>

              <button
                type="button"
                aria-label={mobileMenuOpen ? 'Zamknij menu' : 'Otwórz menu'}
                onClick={() => setMobileMenuOpen((v) => !v)}
                className="md:hidden p-2 border border-slate-800 text-slate-200 hover:text-white cursor-pointer"
              >
                {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
              </button>
            </div>
          </div>

          {mobileMenuOpen && (
            <nav className="md:hidden border-t border-slate-800 px-4 py-2 flex flex-wrap gap-2 bg-[#0a0e16]">
              {NAV_ITEMS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setView(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`px-3 py-2 text-xs font-medium whitespace-nowrap ${
                    view === item.id ? 'bg-cyan-500 text-slate-950 font-semibold' : 'text-slate-300'
                  }`}
                >
                  {item.label}
                </button>
              ))}
              <button
                type="button"
                disabled={firebaseAuthBusy || !firebaseAuthReady}
                onClick={() => {
                  setMobileMenuOpen(false);
                  if (firebaseUser) {
                    void signOutOperator();
                  } else {
                    void signInWithGoogle();
                  }
                }}
                className="w-full mt-1 px-3 py-2 text-xs font-medium text-cyan-200 border border-cyan-800/60 bg-cyan-950/30 text-left flex items-center gap-1.5"
              >
                {firebaseUser ? <LogOut className="w-3.5 h-3.5" /> : <LogIn className="w-3.5 h-3.5" />}
                <span>
                  {firebaseUser
                    ? `Wyloguj Firebase (${firebaseUser.displayName ?? firebaseUser.email ?? 'Operator'})`
                    : 'Zaloguj przez Google (Firebase)'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  void handleFactoryReset();
                }}
                className="w-full mt-1 px-3 py-2 text-xs font-medium text-amber-300 border border-amber-800/60 bg-amber-950/30 text-left flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Przywróć ustawienia fabryczne</span>
              </button>
            </nav>
          )}
        </header>
      )}

      {/* Compact Debian 13 (Trixie) Client <-> Ship Alex_1 (Binary Hyperspace) Status Strip */}
      {!hideHeader && computerTelemetry?.alex1State && (
        <div className="border-b border-cyan-950/90 bg-[#080d16] shrink-0">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span
                className={
                  computerTelemetry.alex1State.clientSession.connected
                    ? 'text-emerald-400 font-semibold'
                    : 'text-amber-400 font-semibold'
                }
              >
                {computerTelemetry.alex1State.clientSession.connected
                  ? '● KLIENT DEBIAN 13 (TRIXIE) ↔ STATEK ALEX_1'
                  : '○ KLIENT DEBIAN 13 ROZŁĄCZONY Z ALEX_1'}
              </span>
              <span className="hidden sm:inline text-cyan-300">
                {computerTelemetry.alex1State.currentSector.id} ({computerTelemetry.alex1State.currentSector.address64Hex})
              </span>
              <span className="hidden lg:inline text-slate-400">
                vLLM: {computerTelemetry.alex1State.vllmCluster.computeMode} ·{' '}
                {computerTelemetry.alex1State.autonomy.enabled
                  ? `AUTO #${computerTelemetry.alex1State.autonomy.cyclesCompleted}`
                  : 'AUTO OFF'}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={!isConnected || busy}
                onClick={() =>
                  void handleAlex1Control({
                    action: computerTelemetry.alex1State?.clientSession.connected
                      ? 'disconnect_client'
                      : 'connect_client',
                  })
                }
                className="px-2 py-0.5 border border-slate-700 bg-[#0b1018] text-slate-200 hover:border-cyan-500 cursor-pointer disabled:opacity-40"
              >
                {computerTelemetry.alex1State.clientSession.connected ? 'Rozłącz Alex_1' : 'Połącz Alex_1'}
              </button>
              <button
                type="button"
                disabled={!isConnected || busy}
                onClick={() => void handleAlex1Control({ action: 'sync_debian13' })}
                className="hidden sm:inline-block px-2 py-0.5 border border-cyan-800 text-cyan-300 hover:border-cyan-400 cursor-pointer disabled:opacity-40"
              >
                Sync Debian 13
              </button>
              {view !== 'ship' && (
                <button
                  type="button"
                  onClick={() => setView('ship')}
                  className="px-2 py-0.5 bg-cyan-500/20 border border-cyan-600/80 text-cyan-200 hover:bg-cyan-500/30 cursor-pointer"
                >
                  Mostek Alex_1
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <main
        className={
          isChatView
            ? 'flex-1 min-h-0 w-full flex flex-col'
            : 'flex-1 max-w-[1360px] w-full mx-auto px-4 sm:px-6 py-6 space-y-6'
        }
      >
        {pendingUiSync && (
          <div
            role="status"
            data-testid="ui-sync-banner"
            className="border-b border-cyan-700/70 bg-cyan-950/50 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-cyan-100"
          >
            <div className="flex items-center gap-2 min-w-0">
              <RefreshCw className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
              <span className="truncate">
                Wykryto zmianę w interfejsie (<code className="text-cyan-300">{pendingUiSync.path}</code> · rev #{pendingUiSync.revision}). Odśwież widok, aby zastosować nowy wygląd.
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="inline-flex items-center gap-1.5 px-3 py-1 bg-cyan-500 text-slate-950 font-semibold hover:bg-cyan-400 transition-colors cursor-pointer whitespace-nowrap"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Odśwież widok</span>
              </button>
              <button
                type="button"
                aria-label="Zamknij powiadomienie o synchronizacji"
                onClick={() => setPendingUiSync(null)}
                className="p-1 border border-cyan-800 text-cyan-200 hover:bg-cyan-900/50 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {bootError && (
          <div className="border border-rose-800 bg-rose-950/30 p-4 text-sm text-rose-200 m-4 flex items-center justify-between gap-3" role="alert">
            <span>{bootError}</span>
            <button
              type="button"
              onClick={() => setBootError('')}
              className="text-rose-300 hover:text-white text-xs font-mono border border-rose-700 px-2 py-1 cursor-pointer"
            >
              Zamknij
            </button>
          </div>
        )}

        <React.Suspense fallback={<div role="status">Ładowanie widoku…</div>}>
          {!chatFullscreen && <Ars360TrianglePanel status={triangle}/>}
          {booting && !tunnel ? (
            <div className="border border-slate-800 bg-[#0d1118] p-8 text-sm text-slate-300 font-mono m-4">
              Uruchamianie mostka Binarnej Hiperprzestrzeni 2810…
            </div>
          ) : view === 'chat' ? (
            <ChatView
              messages={messages}
              tunnel={tunnel}
              shipTelemetry={shipTelemetry}
              computerTelemetry={computerTelemetry}
              sending={busy}
              isFullscreen={chatFullscreen}
              onToggleFullscreen={toggleChatFullscreen}
              onFetchMedia={handleFetchMedia}
              onSendMessage={handleSendMessage}
              onClearTarget={handleClearTarget}
              onConnectVpn={connectVpn}
              onAutonomyControl={handleAutonomyControl}
              onAutonomousPulse={handleAutonomousPulse}
              onMissionControl={handleMissionControl}
            />
          ) : view === 'ship' ? (
            <ShipTelemetryView
              shipTelemetry={shipTelemetry}
              alex1State={computerTelemetry?.alex1State}
              computerTelemetry={computerTelemetry}
              tunnel={tunnel}
              busy={busy}
              onExecuteShipCommand={(cmd) => handleRunCommandOnTarget('chan_gpt_oss', cmd)}
              onAlex1Control={handleAlex1Control}
              onMissionControl={handleMissionControl}
              onAutonomyControl={handleAutonomyControl}
            />
          ) : view === 'sphere' ? (
            <SphericalEngineView
              snapshot={computerTelemetry?.sphericalEngine}
              shipTelemetry={shipTelemetry}
              tunnel={tunnel}
              busy={busy}
              onEvaluateSphere={handleEvaluateSphere}
              onEvaluateNullNode={handleEvaluateNullNode}
              onExecuteTerminalCommand={handleExecuteTerminalCommand}
            />
          ) : view === 'computer' ? (
            <OnboardComputerView
              computerTelemetry={computerTelemetry}
              tunnel={tunnel}
              busy={busy}
              onRunComputerCommand={(cmd) => handleRunCommandOnTarget('chan_gpt_oss', cmd)}
              onDebianControl={handleDebianControl}
              onAlex1Control={handleAlex1Control}
              onGptOssSubagentControl={handleGptOssSubagentControl}
              onLlmControl={handleLlmControl}
              onMissionControl={handleMissionControl}
              onRunAiCommand={(cmd) => handleRunAiCommand(cmd, 'chan_gpt_oss')}
            />
          ) : (
            <VpnTunnelView
              tunnel={tunnel}
              defenseState={computerTelemetry?.defenseState}
              cloudflareState={computerTelemetry?.cloudflareState}
              auditLog={auditLog}
              busy={busy}
              onPingTunnel={handlePingTunnel}
              onTestNonVpnBlocked={() => vpnRef.current.testNonVpnBlocked()}
              onToggleTunnel={toggleTunnel}
              onDefenseControl={handleDefenseControl}
              onCloudflareControl={handleCloudflareControl}
              onTestHttpHoneypot={(trapPath) => vpnRef.current.testHoneypotTrap(trapPath)}
            />
          )}
        </React.Suspense>
      </main>
    </div>
  );
}

export default function App() {
  return (
    <AppErrorBoundary>
      <FirebaseProvider>
        <InnerApp />
      </FirebaseProvider>
    </AppErrorBoundary>
  );
}
