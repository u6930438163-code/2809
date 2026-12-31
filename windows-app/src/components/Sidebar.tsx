import React from 'react';
import { MessageSquare, Plus, Trash2 } from 'lucide-react';
import type { ChatSession, RuntimeInfo } from '../../shared/types';

interface SidebarProps {
  sessions: ChatSession[];
  activeSessionId: string;
  runtimeInfo: RuntimeInfo | null;
  onSelectSession: (id: string) => void;
  onCreateSession: () => void;
  onDeleteSession: (id: string) => void;
}

function formatShortDate(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleString('pl-PL', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export const Sidebar: React.FC<SidebarProps> = ({
  sessions,
  activeSessionId,
  runtimeInfo,
  onSelectSession,
  onCreateSession,
  onDeleteSession,
}) => {
  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <div className="brand-badge">BM</div>
        <div>
          <div className="brand-title">Bastilla Mitek</div>
          <div className="brand-sub">SYSTEM 2810 • Desktop</div>
        </div>
      </div>

      <div className="sidebar-actions">
        <button type="button" className="btn-new-chat" onClick={onCreateSession}>
          <Plus size={15} />
          Nowa misja
        </button>
      </div>

      <div className="session-list">
        {sessions.map((session) => {
          const active = session.id === activeSessionId;
          return (
            <div
              key={session.id}
              className={`session-item ${active ? 'active' : ''}`}
              role="button"
              tabIndex={0}
              onClick={() => onSelectSession(session.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectSession(session.id);
                }
              }}
            >
              <MessageSquare size={14} style={{ flexShrink: 0, opacity: 0.7 }} />
              <div className="session-item-main">
                <div className="session-item-title" title={session.title}>
                  {session.title}
                </div>
                <div className="session-item-meta">
                  {session.messages.length} wiad. • {formatShortDate(session.updatedAt)}
                </div>
              </div>
              <button
                type="button"
                className="session-icon-btn"
                title="Usuń rozmowę"
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteSession(session.id);
                }}
              >
                <Trash2 size={13} />
              </button>
            </div>
          );
        })}
      </div>

      <div className="sidebar-footer">
        <div className="sidebar-footer-row">
          <span>Host: {runtimeInfo?.hostname ?? 'Windows'}</span>
          <span>v{runtimeInfo?.appVersion ?? '1.0.0'}</span>
        </div>
        <div className="sidebar-footer-row">
          <span>Szybkie przywołanie</span>
          <span className="kbd">{runtimeInfo?.shortcut ?? 'Ctrl+Shift+B'}</span>
        </div>
      </div>
    </aside>
  );
};
