import React, { useState } from 'react';
import {
  Archive,
  CheckCircle2,
  Cloud,
  Database,
  LogIn,
  LogOut,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useFirebase } from '../contexts/FirebaseContext';
import { BLUEPRINT_LIMITS } from '../utils/firebaseValidators';

export const FirebaseCloudPanel: React.FC = () => {
  const {
    user,
    authReady,
    authBusy,
    authError,
    connectionState,
    projectId,
    firestoreDatabaseId,
    sessions,
    notes,
    syncBusy,
    lastSyncMessage,
    signInWithGoogle,
    signOutOperator,
    refreshSessions,
    archiveArs360Session,
    deleteArs360Session,
    createOperatorNote,
    completeOperatorNote,
    deleteOperatorNote,
  } = useFirebase();

  const [noteTitle, setNoteTitle] = useState('');
  const [noteContent, setNoteContent] = useState('');
  const [noteTagsInput, setNoteTagsInput] = useState('ars360, chan_gpt_oss');

  const handleSubmitNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteTitle.trim() || !noteContent.trim()) return;
    const parsedTags = noteTagsInput
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    await createOperatorNote(noteTitle, noteContent, parsedTags);
    setNoteTitle('');
    setNoteContent('');
  };

  return (
    <section data-testid="firebase-cloud-panel" className="border border-slate-800 bg-[#0d1118] flex flex-col">
      <div className="p-4 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <div className="text-[10px] font-mono uppercase tracking-[0.14em] text-cyan-400 flex items-center gap-1.5">
            <Cloud className="w-3.5 h-3.5" />
            <span>FIREBASE FIRESTORE ENTERPRISE & GOOGLE AUTH</span>
          </div>
          <h3 className="font-display text-sm font-semibold text-white">
            Synchronizacja Chmurowa Sesji ARS-360 i Notatek Misji (chan_gpt_oss)
          </h3>
          <p className="text-[11px] font-mono text-slate-400">
            Projekt: <span className="text-slate-200">{projectId}</span> · Baza:{' '}
            <span className="text-cyan-300">{firestoreDatabaseId}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <span
            className={`px-2 py-1 text-[10px] font-mono border ${
              connectionState === 'reachable'
                ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-300'
                : connectionState === 'offline'
                  ? 'border-rose-500/50 bg-rose-500/10 text-rose-300'
                  : 'border-slate-700 bg-[#07090e] text-slate-400'
            }`}
          >
            FIRESTORE: {connectionState.toUpperCase()}
          </span>

          {!authReady ? (
            <span className="px-2.5 py-1.5 text-xs font-mono border border-slate-800 bg-[#07090e] text-slate-400">
              Inicjalizacja Auth…
            </span>
          ) : user ? (
            <button
              type="button"
              disabled={authBusy}
              onClick={() => void signOutOperator()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono border border-slate-700 bg-[#07090e] text-slate-200 hover:border-rose-500 hover:text-rose-200 cursor-pointer disabled:opacity-50"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Wyloguj ({user.displayName || user.email?.split('@')[0]})</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={authBusy}
              onClick={() => void signInWithGoogle()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-mono font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 cursor-pointer disabled:opacity-50"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>Zaloguj przez Google</span>
            </button>
          )}
        </div>
      </div>

      {authError && (
        <div className="px-4 py-2.5 border-b border-rose-800/70 bg-rose-950/30 text-xs font-mono text-rose-200">
          {authError}
        </div>
      )}

      {lastSyncMessage && (
        <div className="px-4 py-2 border-b border-slate-800 bg-[#07090e] text-xs font-mono text-cyan-200 flex items-center gap-2">
          <ShieldCheck className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
          <span>{lastSyncMessage}</span>
        </div>
      )}

      {!user ? (
        <div className="p-5 bg-[#07090e] text-xs font-mono text-slate-300 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="space-y-1">
            <div className="text-white font-semibold">
              Dostęp Zero-Trust: dane chmurowe wymagają zweryfikowanego konta Google
            </div>
            <div className="text-slate-400">
              Reguły Firestore wymuszają izolację właściciela (`ownerId == uid`), osobny magazyn PII (`/users/uid/private/info`),
              niemodyfikowalny dziennik dowodów Evidence Ledger oraz blokadę stanów terminalnych.
            </div>
          </div>
          <button
            type="button"
            disabled={authBusy}
            onClick={() => void signInWithGoogle()}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-mono font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 shrink-0 cursor-pointer"
          >
            <LogIn className="w-4 h-4" />
            <span>Połącz konto Google</span>
          </button>
        </div>
      ) : (
        <div className="p-4 grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Cloud ARS-360 Sessions */}
          <div className="lg:col-span-6 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[10px] font-mono uppercase tracking-wider text-cyan-400 flex items-center gap-1.5">
                <Database className="w-3.5 h-3.5" />
                <span>Zapisane Sesje ARS-360 ({sessions.length})</span>
              </div>
              <button
                type="button"
                disabled={syncBusy}
                onClick={() => void refreshSessions()}
                className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-mono border border-slate-700 bg-[#07090e] text-slate-300 hover:border-cyan-500 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Odśwież</span>
              </button>
            </div>

            <div className="border border-slate-800 bg-[#07090e] divide-y divide-slate-800 max-h-[260px] overflow-y-auto">
              {sessions.length === 0 ? (
                <div className="p-3 text-xs font-mono text-slate-400">
                  Brak zapisanych sesji w Firestore. Uruchom cykl Ouroboros powyżej i kliknij „Zapisz wynik w Firebase”.
                </div>
              ) : (
                sessions.map((s) => (
                  <div key={s.sessionId} className="p-3 text-xs font-mono space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-white font-semibold truncate">{s.adapterId} · v{s.scopeVersion}</span>
                      <span className={s.status === 'archived' ? 'text-slate-400' : 'text-emerald-400'}>
                        {s.speedup}× (+{s.improvementPct}%) · {s.status.toUpperCase()}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400 truncate">{s.scopeName}</div>
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="text-[10px] text-cyan-300">
                        {s.generalizationClass} · rollback={String(s.rollbackReady)} · ledger={s.ledgerEntriesCount}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {s.status === 'active' && (
                          <button
                            type="button"
                            disabled={syncBusy}
                            onClick={() => void archiveArs360Session(s.sessionId)}
                            title="Zarchiwizuj (stan terminalny)"
                            className="p-1 border border-slate-700 text-slate-300 hover:border-amber-400 hover:text-amber-300 cursor-pointer"
                          >
                            <Archive className="w-3 h-3" />
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={syncBusy}
                          onClick={() => void deleteArs360Session(s.sessionId)}
                          title="Usuń sesję"
                          className="p-1 border border-slate-700 text-slate-300 hover:border-rose-500 hover:text-rose-300 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Right: Cloud Operator Mission Notes (chan_gpt_oss) */}
          <div className="lg:col-span-6 space-y-3">
            <div className="text-[10px] font-mono uppercase tracking-wider text-cyan-400">
              Notatki Misji Operatora · chan_gpt_oss ({notes.length})
            </div>

            <form onSubmit={(e) => void handleSubmitNote(e)} className="border border-slate-800 bg-[#07090e] p-3 space-y-2">
              <input
                type="text"
                maxLength={BLUEPRINT_LIMITS.NOTE_TITLE_MAX}
                placeholder="Tytuł dyrektywy / notatki (max 120 znaków)"
                value={noteTitle}
                onChange={(e) => setNoteTitle(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0d1118] border border-slate-700 text-white focus:border-cyan-500 focus:outline-none"
              />
              <textarea
                rows={2}
                maxLength={BLUEPRINT_LIMITS.NOTE_CONTENT_MAX}
                placeholder="Treść notatki synchronizowanej z Firestore (max 2000 znaków)"
                value={noteContent}
                onChange={(e) => setNoteContent(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0d1118] border border-slate-700 text-white focus:border-cyan-500 focus:outline-none resize-none"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <input
                  type="text"
                  placeholder="Tagi po przecinku (max 8)"
                  value={noteTagsInput}
                  onChange={(e) => setNoteTagsInput(e.target.value)}
                  className="flex-1 min-w-[160px] px-2.5 py-1 text-[11px] font-mono bg-[#0d1118] border border-slate-700 text-slate-200 focus:border-cyan-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={syncBusy || !noteTitle.trim() || !noteContent.trim()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-40 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Zapisz w Firestore</span>
                </button>
              </div>
            </form>

            <div className="border border-slate-800 bg-[#07090e] divide-y divide-slate-800 max-h-[180px] overflow-y-auto">
              {notes.length === 0 ? (
                <div className="p-3 text-xs font-mono text-slate-400">
                  Brak zapisanych notatek w chmurze dla Twojego konta.
                </div>
              ) : (
                notes.map((n) => (
                  <div key={n.noteId} className="p-2.5 text-xs font-mono space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-white font-semibold truncate">{n.title}</span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className={n.status === 'completed' ? 'text-emerald-400' : 'text-amber-300'}>
                          {n.status.toUpperCase()}
                        </span>
                        {n.status === 'open' && (
                          <button
                            type="button"
                            disabled={syncBusy}
                            onClick={() => void completeOperatorNote(n.noteId)}
                            title="Zakończ (stan terminalny)"
                            className="p-1 border border-slate-700 text-slate-300 hover:border-emerald-400 hover:text-emerald-300 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3 h-3" />
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={syncBusy}
                          onClick={() => void deleteOperatorNote(n.noteId)}
                          title="Usuń notatkę"
                          className="p-1 border border-slate-700 text-slate-300 hover:border-rose-500 hover:text-rose-300 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                    <div className="text-[11px] text-slate-300 break-words">{n.content}</div>
                    {n.tags?.length > 0 && (
                      <div className="text-[10px] text-cyan-400">#{n.tags.join('  #')}</div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
