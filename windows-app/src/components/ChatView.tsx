import React, { useEffect, useRef } from 'react';
import { Activity, Cpu, FolderOpen, HardDrive, Loader2 } from 'lucide-react';
import type { ChatSession, PendingApprovalPayload } from '../../shared/types';
import { MarkdownContent } from './MarkdownContent';
import { ToolCallCard } from './ToolCallCard';

interface ChatViewProps {
  session: ChatSession | null;
  statusText: string | null;
  pendingApprovals: Record<string, PendingApprovalPayload>;
  onQuickPrompt: (prompt: string) => void;
  onApprove: (approvalId: string) => void;
  onReject: (approvalId: string) => void;
}

const QUICK_MISSIONS = [
  {
    icon: Cpu,
    title: 'Diagnostyka komputera',
    desc: 'CPU, RAM, dyski, sieć i uptime (działa też offline)',
    prompt: '/sysinfo',
  },
  {
    icon: Activity,
    title: 'Pokaż top procesy',
    desc: 'Lista najbardziej pamięciożernych procesów Windows',
    prompt: '/procs',
  },
  {
    icon: HardDrive,
    title: 'Sprawdź miejsce na dyskach',
    desc: 'Zestawienie wolnego i zajętego miejsca przez PowerShell',
    prompt: 'Sprawdź wolne miejsce na wszystkich dyskach tego komputera i podsumuj w tabeli.',
  },
  {
    icon: FolderOpen,
    title: 'Otwórz Pulpit i sprawdź pliki',
    desc: 'Wylistuj zawartość Pulpitu użytkownika i podsumuj',
    prompt: 'Sprawdź jakie pliki i foldery mam na Pulpicie (Desktop) i podaj krótkie podsumowanie.',
  },
];

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return '';
  }
}

export const ChatView: React.FC<ChatViewProps> = ({
  session,
  statusText,
  pendingApprovals,
  onQuickPrompt,
  onApprove,
  onReject,
}) => {
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [session?.messages, statusText, pendingApprovals]);

  const approvalIdByRecordId = new Map<string, string>();
  for (const [approvalId, payload] of Object.entries(pendingApprovals)) {
    approvalIdByRecordId.set(payload.record.id, approvalId);
  }

  return (
    <div className="chat-scroll">
      <div className="chat-container">
        {(!session || session.messages.length === 0) && (
          <div className="welcome-box">
            <div className="welcome-header">
              <div className="brand-badge" style={{ width: 44, height: 44, fontSize: 16 }}>
                BM
              </div>
              <div>
                <h1 className="welcome-title">Bastilla Mitek Desktop • SYSTEM 2810</h1>
                <p className="welcome-sub">
                  Wpisz dowolne polecenie po polsku — wykonam je przez PowerShell, CMD, system plików, procesy lub API.
                  Bez klucza API możesz od razu korzystać z komend <code>/sysinfo</code>, <code>/ps</code>, <code>/cmd</code>,{' '}
                  <code>/ls</code>, <code>/procs</code> i <code>/help</code>.
                </p>
              </div>
            </div>

            <div className="quick-grid">
              {QUICK_MISSIONS.map((mission) => {
                const Icon = mission.icon;
                return (
                  <button
                    key={mission.title}
                    type="button"
                    className="quick-card"
                    onClick={() => onQuickPrompt(mission.prompt)}
                  >
                    <div className="quick-card-title">
                      <Icon size={15} color="#22d3ee" />
                      {mission.title}
                    </div>
                    <div className="quick-card-desc">{mission.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {session?.messages.map((msg) => (
          <div key={msg.id} className={`msg-row ${msg.role} ${msg.error ? 'error' : ''}`}>
            <div className="msg-meta">
              <span className="msg-author">
                {msg.role === 'user' ? 'Operator' : 'Bastilla Mitek'}
              </span>
              {msg.provider && <span>• {msg.provider}</span>}
              {msg.model && <span>({msg.model})</span>}
              <span>• {formatTime(msg.timestamp)}</span>
            </div>

            <div className="msg-bubble">
              {msg.toolCalls && msg.toolCalls.length > 0 && (
                <div className="tool-stack">
                  {msg.toolCalls.map((tc) => (
                    <ToolCallCard
                      key={tc.id}
                      record={tc}
                      pendingApprovalId={approvalIdByRecordId.get(tc.id)}
                      onApprove={onApprove}
                      onReject={onReject}
                    />
                  ))}
                </div>
              )}

              {msg.content && (
                msg.role === 'user' ? (
                  <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{msg.content}</div>
                ) : (
                  <MarkdownContent text={msg.content} />
                )
              )}
            </div>
          </div>
        ))}

        {statusText && (
          <div className="live-status-bar">
            <Loader2 size={15} className="spin" />
            <span>{statusText}</span>
          </div>
        )}

        <div ref={bottomRef} />
      </div>
    </div>
  );
};
