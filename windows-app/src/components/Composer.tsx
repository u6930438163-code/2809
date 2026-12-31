import React, { useRef, useState } from 'react';
import { Send, Square } from 'lucide-react';

interface ComposerProps {
  isRunning: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
}

const SLASH_CHIPS = [
  { label: '/sysinfo', insert: '/sysinfo' },
  { label: '/ps', insert: '/ps ' },
  { label: '/cmd', insert: '/cmd ' },
  { label: '/ls', insert: '/ls ' },
  { label: '/procs', insert: '/procs ' },
  { label: '/open', insert: '/open ' },
  { label: '/help', insert: '/help' },
];

export const Composer: React.FC<ComposerProps> = ({ isRunning, onSend, onStop }) => {
  const [value, setValue] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const submit = () => {
    const trimmed = value.trim();
    if (!trimmed || isRunning) return;
    onSend(trimmed);
    setValue('');
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  };

  const handleChipClick = (insert: string) => {
    if (insert.endsWith(' ')) {
      setValue(insert);
      textareaRef.current?.focus();
    } else {
      onSend(insert);
    }
  };

  return (
    <div className="composer-wrap">
      <div className="composer-inner">
        <div className="slash-hints">
          {SLASH_CHIPS.map((chip) => (
            <button
              key={chip.label}
              type="button"
              className="slash-chip"
              disabled={isRunning}
              onClick={() => handleChipClick(chip.insert)}
            >
              {chip.label}
            </button>
          ))}
        </div>

        <div className="composer-box">
          <textarea
            ref={textareaRef}
            className="composer-textarea"
            rows={1}
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              e.target.style.height = 'auto';
              e.target.style.height = `${Math.min(e.target.scrollHeight, 160)}px`;
            }}
            onKeyDown={handleKeyDown}
            placeholder="Wydaj polecenie Bastilli (Enter = wyślij, Shift+Enter = nowa linia) lub wpisz /ps, /cmd, /sysinfo..."
          />

          {isRunning ? (
            <button type="button" className="btn-stop" onClick={onStop}>
              <Square size={14} />
              Przerwij
            </button>
          ) : (
            <button type="button" className="btn-send" disabled={!value.trim()} onClick={submit}>
              <Send size={14} />
              Wyślij
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
