import React, { useMemo } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { FileText } from 'lucide-react';
import { formatBytes, formatTime, type ShipMessage } from '../types';
import {
  parseInteractiveMessage,
  sanitizeMarkdownUrl,
} from '../utils/interactive-block-parser';
import { InteractiveWidgetRenderer } from './InteractiveWidgets';

interface ChatMessageItemProps {
  msg: ShipMessage;
  onTriggerPrompt: (prompt: string) => void;
  disabled: boolean;
}

const MARKDOWN_COMPONENTS = {
  a: ({ href, children, ...rest }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => {
    const safeHref = sanitizeMarkdownUrl(href || '');
    if (!safeHref) {
      return <span className="text-slate-400 underline">{children}</span>;
    }
    return (
      <a
        {...rest}
        href={safeHref}
        target="_blank"
        rel="noopener noreferrer nofollow"
        className="text-cyan-300 underline hover:text-cyan-200"
      >
        {children}
      </a>
    );
  },
};

export const ChatMessageItem: React.FC<ChatMessageItemProps> = React.memo(
  ({ msg, onTriggerPrompt, disabled }) => {
    const isUser = msg.role === 'user';
    const is8Ball = msg.target === 'chan_8ball';
    const senderLabel = isUser
      ? 'Ty'
      : msg.senderName || (is8Ball ? '8Ball · Null-Node' : 'Bastilla Mitek');

    const segments = useMemo(() => {
      if (isUser) return null;
      return parseInteractiveMessage(msg.content);
    }, [isUser, msg.content]);

    const traces = !isUser && Array.isArray(msg.toolTraces) ? msg.toolTraces.slice(0, 20) : [];
    const hasWidgets = Boolean(segments?.some((s) => s.kind === 'widget') || traces.length);

    return (
      <article
        className={`flex flex-col ${isUser ? 'items-end' : 'items-start'} [content-visibility:auto] [contain-intrinsic-size:auto_120px]`}
      >
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 mb-1 font-mono tabular-nums">
          <span
            className={
              isUser
                ? 'text-cyan-300 font-medium'
                : is8Ball
                  ? 'text-emerald-300 font-semibold'
                  : 'text-sky-300 font-semibold'
            }
          >
            {senderLabel}
          </span>
          {msg.engine && !isUser && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-slate-500">{msg.engine}</span>
            </>
          )}
          <span aria-hidden="true">·</span>
          <span>{formatTime(msg.ts)}</span>
          <span aria-hidden="true">·</span>
          <span>seq #{msg.vpnSeq}</span>
        </div>

        <div
          className={`${
            hasWidgets ? 'w-full' : 'max-w-full sm:max-w-[90%]'
          } border px-3.5 sm:px-4 py-3 text-sm leading-relaxed break-words overflow-x-auto ${
            isUser
              ? 'border-cyan-800/70 bg-cyan-950/35 text-slate-100'
              : is8Ball
                ? 'border-emerald-800/75 bg-[#081214] text-slate-100'
                : 'border-slate-800 bg-[#090d14] text-slate-200'
          }`}
        >
          {msg.attachments && msg.attachments.length > 0 && (
            <div className="flex flex-wrap gap-2 mb-2.5">
              {msg.attachments.map((att) => (
                <div
                  key={att.id}
                  className="flex items-center gap-2 border border-slate-700 bg-[#07090e] px-2.5 py-1.5 text-xs max-w-full"
                >
                  {att.previewDataUrl ? (
                    <img
                      src={att.previewDataUrl}
                      alt={att.name}
                      className="w-9 h-9 object-cover border border-slate-700 shrink-0"
                    />
                  ) : (
                    <FileText className="w-4 h-4 text-cyan-300 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="font-medium text-slate-100 truncate max-w-[200px]" title={att.name}>
                      {att.name}
                    </div>
                    <div className="font-mono text-[10px] text-slate-400">
                      {formatBytes(att.sizeBytes)} · SHA {att.sha256Short}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {isUser ? (
            <div className="whitespace-pre-wrap break-words">{msg.content}</div>
          ) : (
            <div className="space-y-2 max-w-none [&_p]:my-1 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:my-1.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:my-1.5 [&_li]:my-0.5 [&_h1]:font-display [&_h1]:text-lg [&_h1]:font-semibold [&_h1]:text-white [&_h1]:mt-3 [&_h2]:font-display [&_h2]:text-base [&_h2]:font-semibold [&_h2]:text-white [&_h2]:mt-2.5 [&_h3]:font-display [&_h3]:text-sm [&_h3]:font-semibold [&_h3]:text-cyan-200 [&_h3]:mt-2 [&_code]:text-cyan-300 [&_code]:font-mono [&_pre]:bg-[#05070b] [&_pre]:p-3 [&_pre]:border [&_pre]:border-slate-800 [&_pre]:overflow-x-auto [&_strong]:text-white [&_table]:w-full [&_table]:border-collapse [&_th]:border [&_th]:border-slate-800 [&_th]:px-2.5 [&_th]:py-1.5 [&_th]:bg-[#07090e] [&_td]:border [&_td]:border-slate-800 [&_td]:px-2.5 [&_td]:py-1.5">
              {segments?.map((seg, idx) =>
                seg.kind === 'widget' ? (
                  <InteractiveWidgetRenderer
                    key={`${msg.id}-w-${idx}`}
                    widget={seg.widget}
                    onTriggerPrompt={onTriggerPrompt}
                    disabled={disabled}
                  />
                ) : (
                  <ReactMarkdown
                    key={`${msg.id}-m-${idx}`}
                    remarkPlugins={[remarkGfm]}
                    urlTransform={sanitizeMarkdownUrl}
                    components={MARKDOWN_COMPONENTS}
                  >
                    {seg.content}
                  </ReactMarkdown>
                )
              )}
            </div>
          )}
          {traces.length > 0 && (
            <details open={traces.some(t=>t.terminal) ? true : undefined} className="mt-3 border border-slate-700 bg-[#07090e] text-xs">
              <summary className="cursor-pointer select-none px-3 py-2 text-cyan-300 font-mono">Narzędzia serwera · {traces.filter(t=>t.ok).length}/{traces.length} OK</summary>
              <div className="divide-y divide-slate-800">
                {traces.map((t,i)=>(<details key={i} open={t.terminal ? true : undefined} className="px-3 py-2">
                  <summary className="cursor-pointer break-all"><span className={t.ok?'text-emerald-300':'text-amber-300'}>{t.ok?'OK':'NIEPOWODZENIE'}</span> · {t.name} · {t.durationMs} ms</summary>
                  <p className="text-slate-400 mt-1">{t.summary}</p>
                  {t.terminal && <div className="mt-2 space-y-1">
                    <p className="text-slate-400">Host Linux · konto: {t.terminal.account ?? 'niepotwierdzone'} · UID: {t.terminal.uid ?? '—'} · kod wyjścia: {t.terminal.exitCode ?? '—'}</p>
                    {t.terminal.note && <p className="text-amber-300">{t.terminal.note}</p>}
                    <pre className="overflow-x-auto whitespace-pre-wrap break-all border border-slate-800 bg-[#05070b] p-2 text-cyan-200 font-mono">$ {t.terminal.command}{'\n'}{t.terminal.stdout}{t.terminal.stderr && ('\n'+t.terminal.stderr)}</pre>
                  </div>}
                </details>))}
              </div>
            </details>
          )}
        </div>
      </article>
    );
  },
  (prev, next) =>
    prev.msg.id === next.msg.id &&
    prev.msg.content === next.msg.content &&
    prev.msg.senderName === next.msg.senderName &&
    prev.msg.engine === next.msg.engine &&
    prev.msg.toolTraces === next.msg.toolTraces &&
    prev.disabled === next.disabled &&
    prev.onTriggerPrompt === next.onTriggerPrompt
);

ChatMessageItem.displayName = 'ChatMessageItem';
