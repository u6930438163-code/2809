import {
  Archive,
  CheckCircle2,
  Cloud,
  Database,
  Edit3,
  LogIn,
  LogOut,
  Plus,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { FIREBASE_PROJECT_INFO, appCheckState } from '../lib/firebase';
import { fetchFirebaseFeatures, initialFirebaseFeatures, initializeFirebasePerformance } from '../lib/firebaseFeatures';
import {
  buildChatSnapshotSummary,
  buildSystemCheckpointSummary,
  type CloudRecordCategory,
  FIREBASE_LIMITS,
  validateCloudRecordDraft,
} from '../lib/firebaseSchema';
import {
  archiveCloudRecord,
  type CloudRecordItem,
  createCloudRecord,
  deleteCloudRecord,
  updateCloudRecord,
} from '../lib/firebaseStore';
import type {
  ChatMessage,
  InfrastructureProfile,
  Priorytet0Verification,
} from '../lib/types';
import { useFirebase } from './FirebaseProvider';
import { StatusBadge } from './StatusBadge';

interface FirebaseCloudPanelProps {
  messages: ChatMessage[];
  infra: InfrastructureProfile | null;
  verification: Priorytet0Verification | null;
}

const CATEGORY_LABELS: Record<CloudRecordCategory, string> = {
  chat_snapshot: 'Migawka czatu',
  system_note: 'Notatka systemowa',
  ars_checkpoint: 'Punkt ARS-360',
  mcp_backup: 'Kopia MCP',
};

export function FirebaseCloudPanel({
  messages,
  infra,
  verification,
}: FirebaseCloudPanelProps) {
  const {
    authReady,
    user,
    profile,
    records,
    recordsLoading,
    connection,
    authBusy,
    authError,
    firestoreError,
    clearErrors,
    signInWithGoogle,
    signOutUser,
    retestConnection,
    saveUserPreferences,
  } = useFirebase();

  const [features, setFeatures] = useState(initialFirebaseFeatures);
  const [performanceStatus, setPerformanceStatus] = useState('disabled');
  useEffect(() => {
    let active = true;
    void fetchFirebaseFeatures().then(next => { if (active) setFeatures(next); });
    void initializeFirebasePerformance().then(next => { if (active) setPerformanceStatus(next); });
    return () => { active = false; };
  }, []);
  const [testingConn, setTestingConn] = useState(false);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<CloudRecordCategory>('system_note');
  const [tagsRaw, setTagsRaw] = useState('system_2810');
  const [summary, setSummary] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'archived'>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [displayNameDraft, setDisplayNameDraft] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  const sourceHost = infra?.hostname || 'system-2810';

  const handleTestConnection = async () => {
    setTestingConn(true);
    try {
      await retestConnection();
    } finally {
      setTestingConn(false);
    }
  };

  const resetForm = () => {
    setEditingId(null);
    setTitle('');
    setCategory('system_note');
    setTagsRaw('system_2810');
    setSummary('');
    setLocalError(null);
  };

  const handleSubmitRecord = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setLocalError(null);

    const draft = {
      title,
      category,
      summary,
      tags: tagsRaw,
      sourceHost,
    };
    const check = validateCloudRecordDraft(draft);
    if (!check.ok) {
      setLocalError(check.errors.join(' '));
      return;
    }

    setSubmitting(true);
    try {
      if (editingId) {
        await updateCloudRecord(user.uid, editingId, draft);
      } else {
        await createCloudRecord(user, draft);
      }
      resetForm();
    } catch (err: unknown) {
      setLocalError(err instanceof Error ? err.message : 'Błąd zapisu dokumentu Firestore.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickChatSnapshot = async () => {
    if (!user || !features.quickSnapshots) return;
    setSubmitting(true);
    setLocalError(null);
    try {
      await createCloudRecord(user, {
        title: `Migawka czatu (${new Date().toLocaleTimeString('pl-PL')})`,
        category: 'chat_snapshot',
        summary: buildChatSnapshotSummary(messages),
        tags: ['chat', 'bastilla'],
        sourceHost,
      });
    } catch (err: unknown) {
      setLocalError(err instanceof Error ? err.message : 'Nie udało się zapisać migawki czatu.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickSystemCheckpoint = async () => {
    if (!user || !features.quickSnapshots) return;
    setSubmitting(true);
    setLocalError(null);
    try {
      await createCloudRecord(user, {
        title: `Stan systemu ${sourceHost} (${new Date().toLocaleTimeString('pl-PL')})`,
        category: 'ars_checkpoint',
        summary: buildSystemCheckpointSummary(infra, verification),
        tags: ['telemetry', 'checkpoint'],
        sourceHost,
      });
    } catch (err: unknown) {
      setLocalError(err instanceof Error ? err.message : 'Nie udało się zapisać punktu kontrolnego.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStartEdit = (rec: CloudRecordItem) => {
    if (rec.status === 'archived') return;
    setEditingId(rec.id);
    setTitle(rec.title);
    setCategory(rec.category);
    setTagsRaw(rec.tags.join(', '));
    setSummary(rec.summary);
    setLocalError(null);
  };

  const handleArchive = async (recId: string) => {
    if (!user) return;
    setLocalError(null);
    try {
      await archiveCloudRecord(user.uid, recId);
      if (editingId === recId) {
        resetForm();
      }
    } catch (err: unknown) {
      setLocalError(err instanceof Error ? err.message : 'Nie udało się zarchiwizować rekordu.');
    }
  };

  const handleDelete = async (recId: string) => {
    if (!user) return;
    setLocalError(null);
    try {
      await deleteCloudRecord(user.uid, recId);
      setConfirmDeleteId(null);
      if (editingId === recId) {
        resetForm();
      }
    } catch (err: unknown) {
      setLocalError(err instanceof Error ? err.message : 'Nie udało się usunąć rekordu.');
    }
  };

  const handleSaveDisplayName = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !displayNameDraft.trim()) return;
    setSavingProfile(true);
    setLocalError(null);
    try {
      await saveUserPreferences({ displayName: displayNameDraft });
      setDisplayNameDraft('');
    } catch (err: unknown) {
      setLocalError(err instanceof Error ? err.message : 'Nie udało się zapisać nazwy operatora.');
    } finally {
      setSavingProfile(false);
    }
  };

  const filteredRecords = records.filter((rec) =>
    statusFilter === 'all' ? true : rec.status === statusFilter
  );

  return (
    <div className="space-y-6">
      {/* Firebase Connection & Google Auth Status */}
      <section
        aria-labelledby="firebase-status-heading"
        className="bg-[#121824] border border-slate-800 rounded-lg p-6 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800">
          <div>
            <h2
              id="firebase-status-heading"
              className="text-lg font-semibold text-slate-100 flex items-center gap-2"
            >
              <Cloud className="w-5 h-5 text-cyan-400" aria-hidden="true" />
              <span>Integracja Firebase · Firestore & Google Auth</span>
            </h2>
            <p className="text-sm text-slate-400 mt-1">
              Izolowana synchronizacja użytkownika w Cloud Firestore z regułami Zero-Trust
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge
              status={
                connection.status === 'connected'
                  ? 'PASS'
                  : connection.status === 'offline'
                  ? 'FAIL'
                  : 'BLOCKED'
              }
            />
            <button
              type="button"
              onClick={() => void handleTestConnection()}
              disabled={testingConn}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${testingConn ? 'animate-spin' : ''}`} />
              <span>Testuj połączenie Firestore</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs font-mono">
          <div className="p-3.5 rounded-md bg-[#0B0F17] border border-slate-800 space-y-1">
            <div className="text-slate-400">Firebase Project ID</div>
            <div className="text-slate-100 break-all">{FIREBASE_PROJECT_INFO.projectId}</div>
          </div>
          <div className="p-3.5 rounded-md bg-[#0B0F17] border border-slate-800 space-y-1">
            <div className="text-slate-400">Firestore Database ID</div>
            <div className="text-cyan-300 break-all">{FIREBASE_PROJECT_INFO.firestoreDatabaseId}</div>
          </div>
          <div className="p-3.5 rounded-md bg-[#0B0F17] border border-slate-800 space-y-1">
            <div className="text-slate-400">Stan połączenia</div>
            <div className="text-slate-200">{connection.detail}</div>
          </div>
        </div>

        <div className="rounded-md border border-slate-800 p-3 text-xs text-slate-300 space-y-2">
          <div>App Check: {appCheckState} · Remote Config: {features.status} · Performance: {performanceStatus}</div>
          {!features.quickSnapshots && <p>Szybkie migawki wyłączone w Remote Config.</p>}
          {features.notice && <p className="whitespace-pre-wrap break-words">{features.notice}</p>}
        </div>
        {(authError || firestoreError || localError) && (
          <div
            role="alert"
            className="p-4 rounded-md bg-rose-950/30 border border-rose-700/70 text-xs text-rose-200 space-y-2"
          >
            <div className="flex items-center justify-between gap-2 font-semibold">
              <span className="inline-flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4 text-rose-400" aria-hidden="true" />
                <span>Komunikat Firebase / Firestore</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  clearErrors();
                  setLocalError(null);
                }}
                className="text-rose-300 underline cursor-pointer"
              >
                Zamknij
              </button>
            </div>
            <pre className="whitespace-pre-wrap break-all font-mono text-[11px] text-rose-100/90">
              {localError || firestoreError || authError}
            </pre>
          </div>
        )}

        {/* Auth Gate Box */}
        <div className="p-4 rounded-md bg-[#0B0F17] border border-slate-800 flex flex-wrap items-center justify-between gap-4">
          {!authReady ? (
            <div className="text-xs font-mono text-slate-400">
              Inicjalizacja bramki Firebase Auth...
            </div>
          ) : !user ? (
            <>
              <div className="space-y-1 max-w-2xl">
                <div className="text-sm font-medium text-slate-100">
                  Zaloguj się przez Google, aby odblokować zapis i synchronizację w Firestore
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Wszystkie zapytania i zapisy w bazie są izolowane per użytkownik (
                  <code className="text-cyan-300">users/&#123;uid&#125;/records</code>) i wymagają
                  zweryfikowanego konta Google przez bezpieczne okno popup.
                </p>
              </div>
              <button
                type="button"
                disabled={authBusy}
                onClick={() => void signInWithGoogle()}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-md bg-cyan-500 hover:bg-cyan-400 text-slate-950 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
              >
                <LogIn className="w-4 h-4" aria-hidden="true" />
                <span>{authBusy ? 'Autoryzacja Google...' : 'Zaloguj przez Google (Firebase)'}</span>
              </button>
            </>
          ) : (
            <>
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                  <span className="text-sm font-semibold text-white">
                    {profile?.displayName || user.displayName || 'Operator SYSTEM 2810'}
                  </span>
                  {user.emailVerified && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono bg-emerald-950/60 border border-emerald-700/70 text-emerald-300">
                      <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                      Zweryfikowany e-mail
                    </span>
                  )}
                </div>
                <div className="text-xs font-mono text-slate-400 flex flex-wrap gap-x-4 gap-y-1">
                  <span>UID: {user.uid}</span>
                  {user.email && <span>E-mail (prywatny): {user.email}</span>}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <form
                  onSubmit={(e) => void handleSaveDisplayName(e)}
                  className="flex items-center gap-1.5"
                >
                  <label htmlFor="firebase-display-name" className="sr-only">
                    Nazwa wyświetlana operatora
                  </label>
                  <input
                    id="firebase-display-name"
                    type="text"
                    maxLength={FIREBASE_LIMITS.displayNameMax}
                    value={displayNameDraft}
                    onChange={(e) => setDisplayNameDraft(e.target.value)}
                    placeholder="Zmień nazwę profilu..."
                    className="bg-[#121824] border border-slate-700 focus:border-cyan-400 focus:outline-none px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500"
                  />
                  <button
                    type="submit"
                    disabled={savingProfile || !displayNameDraft.trim()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 disabled:opacity-50 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Zapisz</span>
                  </button>
                </form>

                <button
                  type="button"
                  disabled={authBusy}
                  onClick={() => void signOutUser()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-slate-700 bg-slate-800 hover:border-rose-500/70 hover:text-rose-200 text-slate-200 cursor-pointer disabled:opacity-50"
                >
                  <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Wyloguj z Firebase</span>
                </button>
              </div>
            </>
          )}
        </div>
      </section>

      {/* Cloud Records Vault (Authenticated only) */}
      {authReady && user && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left: Form + Quick Actions */}
          <section
            aria-labelledby="firebase-editor-heading"
            className="lg:col-span-5 bg-[#121824] border border-slate-800 rounded-lg p-6 space-y-4"
          >
            <div className="pb-3 border-b border-slate-800 flex items-center justify-between gap-2">
              <div>
                <h3 id="firebase-editor-heading" className="text-base font-semibold text-slate-100">
                  {editingId ? 'Edycja rekordu Firestore' : 'Nowy rekord w chmurze'}
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Walidacja zgodna z firebase-blueprint.json i regułami
                </p>
              </div>
              {editingId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-xs text-cyan-300 underline cursor-pointer"
                >
                  Anuluj edycję
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={submitting || !features.quickSnapshots}
                onClick={() => void handleQuickChatSnapshot()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-cyan-950/60 hover:bg-cyan-900/60 border border-cyan-700/70 text-cyan-200 cursor-pointer disabled:opacity-50"
              >
                <Database className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Zapisz migawkę czatu</span>
              </button>
              <button
                type="button"
                disabled={submitting || !features.quickSnapshots}
                onClick={() => void handleQuickSystemCheckpoint()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-emerald-950/50 hover:bg-emerald-900/50 border border-emerald-700/70 text-emerald-200 cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Zapisz stan systemu</span>
              </button>
            </div>

            <form onSubmit={(e) => void handleSubmitRecord(e)} className="space-y-3.5">
              <div>
                <label
                  htmlFor="cloud-record-title"
                  className="block text-xs font-mono text-slate-300 mb-1"
                >
                  Tytuł ({title.length}/{FIREBASE_LIMITS.titleMax})
                </label>
                <input
                  id="cloud-record-title"
                  type="text"
                  required
                  maxLength={FIREBASE_LIMITS.titleMax}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Np. Punkt kontrolny ewolucji #1"
                  className="w-full bg-[#0B0F17] border border-slate-700 focus:border-cyan-400 focus:outline-none px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="cloud-record-category"
                    className="block text-xs font-mono text-slate-300 mb-1"
                  >
                    Kategoria
                  </label>
                  <select
                    id="cloud-record-category"
                    value={category}
                    onChange={(e) => setCategory(e.target.value as CloudRecordCategory)}
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-cyan-400 focus:outline-none px-3 py-2 text-sm text-slate-100"
                  >
                    {FIREBASE_LIMITS.allowedCategories.map((cat) => (
                      <option key={cat} value={cat}>
                        {CATEGORY_LABELS[cat]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="cloud-record-tags"
                    className="block text-xs font-mono text-slate-300 mb-1"
                  >
                    Tagi (maks. {FIREBASE_LIMITS.tagsMaxCount}, po przecinku)
                  </label>
                  <input
                    id="cloud-record-tags"
                    type="text"
                    value={tagsRaw}
                    onChange={(e) => setTagsRaw(e.target.value)}
                    placeholder="system_2810, backup"
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-cyan-400 focus:outline-none px-3 py-2 text-sm font-mono text-slate-100 placeholder:text-slate-500"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="cloud-record-summary"
                  className="block text-xs font-mono text-slate-300 mb-1"
                >
                  Treść / podsumowanie ({summary.length}/{FIREBASE_LIMITS.summaryMax})
                </label>
                <textarea
                  id="cloud-record-summary"
                  required
                  rows={6}
                  maxLength={FIREBASE_LIMITS.summaryMax}
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  placeholder="Wpisz notatkę operacyjną lub raport do trwałego zapisu w Firestore..."
                  className="w-full bg-[#0B0F17] border border-slate-700 focus:border-cyan-400 focus:outline-none px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-md bg-cyan-500 hover:bg-cyan-400 text-slate-950 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Save className="w-4 h-4" aria-hidden="true" />
                <span>
                  {submitting
                    ? 'Zapisywanie w Firestore...'
                    : editingId
                    ? 'Zaktualizuj rekord w Firestore'
                    : 'Zapisz rekord w Firestore'}
                </span>
              </button>
            </form>
          </section>

          {/* Right: Live Synced Records */}
          <section
            aria-labelledby="firebase-records-heading"
            className="lg:col-span-7 bg-[#121824] border border-slate-800 rounded-lg p-6 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800">
              <div>
                <h3 id="firebase-records-heading" className="text-base font-semibold text-slate-100">
                  Zsynchronizowane rekordy ({filteredRecords.length})
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Zapytanie ograniczone do 50 najnowszych rekordów właściciela
                </p>
              </div>
              <div className="flex items-center gap-1.5" role="group" aria-label="Filtr statusu rekordów">
                {(['all', 'active', 'archived'] as const).map((filterKey) => (
                  <button
                    key={filterKey}
                    type="button"
                    aria-pressed={statusFilter === filterKey}
                    onClick={() => setStatusFilter(filterKey)}
                    className={`px-2.5 py-1 text-xs font-mono border cursor-pointer ${
                      statusFilter === filterKey
                        ? 'bg-cyan-950 text-cyan-200 border-cyan-600'
                        : 'bg-[#0B0F17] text-slate-300 border-slate-800 hover:border-slate-600'
                    }`}
                  >
                    {filterKey === 'all'
                      ? 'Wszystkie'
                      : filterKey === 'active'
                      ? 'Aktywne'
                      : 'Zarchiwizowane'}
                  </button>
                ))}
              </div>
            </div>

            {recordsLoading ? (
              <div className="py-10 text-center text-xs font-mono text-slate-400">
                Synchronizacja dokumentów Firestore...
              </div>
            ) : filteredRecords.length === 0 ? (
              <div className="py-10 text-center border border-dashed border-slate-800 rounded-md text-xs text-slate-400 space-y-1">
                <div>Brak zapisanych rekordów w tym widoku.</div>
                <div>Użyj formularza po lewej lub zapisz migawkę czatu / stanu systemu.</div>
              </div>
            ) : (
              <div className="space-y-3 max-h-[560px] overflow-y-auto pr-1">
                {filteredRecords.map((rec) => (
                  <article
                    key={rec.id}
                    className="p-4 rounded-md bg-[#0B0F17] border border-slate-800 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1">
                        <h4 className="text-sm font-semibold text-slate-100">{rec.title}</h4>
                        <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-400">
                          <span className="text-cyan-300">{CATEGORY_LABELS[rec.category]}</span>
                          <span>·</span>
                          <span>host: {rec.sourceHost}</span>
                          {rec.updatedAtIso && (
                            <>
                              <span>·</span>
                              <span>{new Date(rec.updatedAtIso).toLocaleString('pl-PL')}</span>
                            </>
                          )}
                        </div>
                      </div>
                      <StatusBadge status={rec.status === 'archived' ? 'BLOCKED' : 'PASS'} />
                    </div>

                    <p className="text-xs text-slate-300 whitespace-pre-wrap break-words leading-relaxed">
                      {rec.summary}
                    </p>

                    {rec.tags.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {rec.tags.map((tag) => (
                          <span
                            key={tag}
                            className="px-2 py-0.5 text-[11px] font-mono bg-slate-900 border border-slate-700 text-slate-300"
                          >
                            #{tag}
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="pt-2 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-mono text-slate-500">
                        {rec.status === 'archived' ? 'Zablokowany (archiwum)' : `ID: ${rec.id}`}
                      </span>
                      <div className="flex items-center gap-2">
                        {rec.status === 'active' && (
                          <>
                            <button
                              type="button"
                              aria-label={`Edytuj rekord ${rec.title}`}
                              onClick={() => handleStartEdit(rec)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-mono border border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                            >
                              <Edit3 className="w-3 h-3" aria-hidden="true" />
                              <span>Edytuj</span>
                            </button>
                            <button
                              type="button"
                              aria-label={`Archiwizuj rekord ${rec.title}`}
                              onClick={() => void handleArchive(rec.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-mono border border-amber-800/70 bg-amber-950/30 hover:bg-amber-900/40 text-amber-200 cursor-pointer"
                            >
                              <Archive className="w-3 h-3" aria-hidden="true" />
                              <span>Archiwizuj</span>
                            </button>
                          </>
                        )}

                        {confirmDeleteId === rec.id ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              aria-label={`Potwierdź usunięcie ${rec.title}`}
                              onClick={() => void handleDelete(rec.id)}
                              className="px-2.5 py-1 text-xs font-mono bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
                            >
                              Potwierdź
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 text-xs font-mono border border-slate-700 text-slate-300 cursor-pointer"
                            >
                              Anuluj
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            aria-label={`Usuń rekord ${rec.title}`}
                            onClick={() => setConfirmDeleteId(rec.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-mono border border-rose-900/60 bg-rose-950/20 hover:bg-rose-950/50 text-rose-300 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" aria-hidden="true" />
                            <span>Usuń</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
