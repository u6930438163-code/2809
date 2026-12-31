import type { AcceptanceStatus } from '../lib/types';

interface StatusBadgeProps {
  status: AcceptanceStatus | string;
}

export function StatusBadge({ status }: StatusBadgeProps) {
  const upper = String(status).toUpperCase();
  let styles = 'border-slate-700 bg-slate-800/60 text-slate-300';

  if (
    upper === 'PASS' ||
    upper === 'CONNECTED' ||
    upper === 'AUTHENTICATED' ||
    upper === 'GEMINI_ACTIVE' ||
    upper === 'GPT_OSS_ACTIVE' ||
    upper === 'CONNECTED_SSH' ||
    upper === 'CONNECTED_MCP' ||
    upper === 'CONNECTED_SSH_AND_MCP' ||
    upper === 'CONNECTED_LOCAL_VM' ||
    upper === 'DEPLOYED_VERIFIED' ||
    upper === 'OPTIMAL_VERIFIED' ||
    upper === 'ACTIVE' ||
    upper === 'SYNCED'
  ) {
    styles = 'border-emerald-800/80 bg-emerald-950/50 text-emerald-300';
  } else if (
    upper === 'BLOCKED' ||
    upper === 'FALLBACK_CONNECTED' ||
    upper === 'GEMINI_FALLBACK_ACTIVE' ||
    upper === 'BLOCKED_MISSING_CREDENTIALS' ||
    upper === 'BLOCKED_MISSING_ORACLE_CREDENTIALS' ||
    upper === 'BLOCKED_INVALID_TARGET_HOST' ||
    upper === 'PARTIAL_BLOCKED' ||
    upper === 'UNCONFIGURED' ||
    upper === 'CONFLICT_DIVERGED' ||
    upper === 'SKIPPED_DISABLED' ||
    upper === 'SKIPPED_NO_TOKEN'
  ) {
    styles = 'border-amber-800/80 bg-amber-950/50 text-amber-300';
  } else if (
    upper === 'FAIL' ||
    upper === 'ERROR' ||
    upper === 'AUTH_FAILED' ||
    upper === 'UNREACHABLE' ||
    upper === 'MISSING_KEY' ||
    upper === 'OFFLINE'
  ) {
    styles = 'border-rose-800/80 bg-rose-950/50 text-rose-300';
  }

  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-xs font-mono font-medium rounded border whitespace-nowrap shrink-0 ${styles}`}
    >
      {status}
    </span>
  );
}
