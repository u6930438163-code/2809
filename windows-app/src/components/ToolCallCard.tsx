import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  ShieldAlert,
  Terminal,
  XCircle,
} from 'lucide-react';
import type { ToolExecutionRecord } from '../../shared/types';

interface ToolCallCardProps {
  record: ToolExecutionRecord;
  pendingApprovalId?: string;
  onApprove?: (approvalId: string) => void;
  onReject?: (approvalId: string) => void;
}

const STATUS_LABELS: Record<ToolExecutionRecord['status'], string> = {
  awaiting_approval: 'Oczekuje na zgodę',
  running: 'Wykonywanie',
  success: 'Sukces',
  error: 'Błąd',
  rejected: 'Odrzucono',
};

export const ToolCallCard: React.FC<ToolCallCardProps> = ({
  record,
  pendingApprovalId,
  onApprove,
  onReject,
}) => {
  const defaultExpanded =
    record.status === 'awaiting_approval' || record.status === 'error' || Boolean(pendingApprovalId);
  const [expanded, setExpanded] = useState(defaultExpanded);

  const isOpen = expanded || record.status === 'awaiting_approval';
  const isDestructive = record.riskLevel === 'destructive';

  const renderStatusIcon = () => {
    switch (record.status) {
      case 'awaiting_approval':
        return isDestructive ? <ShieldAlert size={13} /> : <AlertTriangle size={13} />;
      case 'running':
        return <Loader2 size={13} className="spin" />;
      case 'success':
        return <CheckCircle2 size={13} />;
      case 'error':
      case 'rejected':
        return <XCircle size={13} />;
    }
  };

  return (
    <div className={`tool-card ${record.status} ${isDestructive ? 'destructive' : ''}`}>
      <button
        type="button"
        className="tool-card-header"
        onClick={() => setExpanded((prev) => !prev)}
      >
        <div className="tool-card-left">
          {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          <Terminal size={14} color="#22d3ee" />
          <span className="tool-name">{record.toolName}</span>
          <span className="tool-preview" title={record.commandPreview}>
            {record.commandPreview}
          </span>
        </div>

        <div className="tool-card-right">
          {typeof record.exitCode === 'number' && (
            <span className="tool-duration">exit {record.exitCode}</span>
          )}
          {typeof record.durationMs === 'number' && (
            <span className="tool-duration">{record.durationMs} ms</span>
          )}
          <span className={`tool-badge ${record.status}`}>
            {renderStatusIcon()}
            {STATUS_LABELS[record.status]}
          </span>
        </div>
      </button>

      {isOpen && (
        <div className="tool-card-body">
          {record.status === 'awaiting_approval' && pendingApprovalId && (
            <div className={`approval-banner ${isDestructive ? 'destructive' : ''}`}>
              <div className="approval-title">
                {isDestructive ? (
                  <>
                    <ShieldAlert size={15} color="#f43f5e" />
                    <span>UWAGA: Wykryto operację wysokiego ryzyka!</span>
                  </>
                ) : (
                  <>
                    <AlertTriangle size={15} color="#f59e0b" />
                    <span>Wymagane zatwierdzenie operatora przed uruchomieniem</span>
                  </>
                )}
              </div>
              {record.riskReason && (
                <div style={{ fontSize: 12, color: '#cbd5e1' }}>Powód: {record.riskReason}</div>
              )}
              <div className="approval-actions">
                <button
                  type="button"
                  className="btn-approve"
                  onClick={() => onApprove?.(pendingApprovalId)}
                >
                  Zatwierdź i wykonaj
                </button>
                <button
                  type="button"
                  className="btn-reject"
                  onClick={() => onReject?.(pendingApprovalId)}
                >
                  Odrzuć
                </button>
              </div>
            </div>
          )}

          <div>
            <div className="terminal-label">Polecenie / argumenty</div>
            <pre className="terminal-pre">
              {record.commandPreview}
              {Object.keys(record.args).length > 0 ? `\n${JSON.stringify(record.args, null, 2)}` : ''}
            </pre>
          </div>

          {record.stdout && (
            <div>
              <div className="terminal-label">STDOUT</div>
              <pre className="terminal-pre">{record.stdout}</pre>
            </div>
          )}

          {record.stderr && (
            <div>
              <div className="terminal-label">STDERR</div>
              <pre className="terminal-pre stderr">{record.stderr}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
