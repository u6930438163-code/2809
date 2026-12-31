import { apiFetch } from '../lib/authClient';
import { Eye, EyeOff, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { BastillaGlyph } from './CommandCenterShell';
import { type FormEvent, useState, useEffect, useCallback, useRef } from 'react';
import { setOperatorSessionToken } from '../lib/authClient';

export type AuthMode = 'env_token' | 'claimed_passcode' | 'setup_required';

interface OperatorAuthGateProps {
  mode: AuthMode;
  minLength: number;
  checking: boolean;
  onAuthenticated: (mode: AuthMode) => void;
}

export function OperatorAuthGate({
  mode,
  minLength,
  checking,
  onAuthenticated,
}: OperatorAuthGateProps) {
  const [setupKey, setSetupKey] = useState('');
  const [token, setToken] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [pin,setPin] = useState('');
  const [captcha,setCaptcha] = useState('');
  const [challenge,setChallenge] = useState<{captchaId:string;image:string}|null>(null);
  const [loading,setLoading] = useState(false);
  const request = useRef(0);
  const refresh = useCallback(async () => {
    const id = ++request.current;
    setChallenge(null);
    setCaptcha('');
    setPin('');
    setLoading(true);
    try {
      const r = await apiFetch('/api/auth/captcha',{cache:'no-store'});
      if (!r.ok) throw new Error();
      const data = await r.json();
      if (!data?.captchaId || !data?.image) throw new Error();
      if (id === request.current) setChallenge(data);
    } catch {
      if (id === request.current) setError('Nie udało się pobrać CAPTCHA. Spróbuj ponownie za minutę.');
    } finally {
      if (id === request.current) setLoading(false);
    }
  },[]);
  useEffect(() => {
    if (!checking) void refresh();
    return () => { request.current++; };
  },[checking,refresh]);

  const isSetup = mode === 'setup_required';

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmed = token.trim();
    if (!trimmed) {
      setError(isSetup ? 'Wpisz nowe hasło operatora.' : 'Wpisz token lub hasło operatora.');
      return;
    }

    if (isSetup) {
      if (trimmed.length < minLength) {
        setError(`Hasło operatora musi mieć co najmniej ${minLength} znaków.`);
        return;
      }
      if (trimmed !== confirmPasscode.trim()) {
        setError('Wpisane hasła nie są identyczne.');
        return;
      }
    }

    if (!challenge || submitting) return;
    setSubmitting(true);
    try {
      const endpoint = isSetup ? '/api/auth/setup' : '/api/auth/login';
      const payload = isSetup ? { passcode: trimmed, setupKey: setupKey.trim() } : { token: trimmed };

      const resp = await apiFetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'Bastilla-UI',
        },
        credentials: 'same-origin',
        body: JSON.stringify({...payload,pin,captcha,captchaId:challenge.captchaId}),
      });

      const data = (await resp.json().catch(() => null)) as {
        ok?: boolean;
        sessionToken?: string;
        mode?: AuthMode;
        error?: string;
      } | null;

      if (!resp.ok || !data?.ok || !data.sessionToken) {
        void refresh();
        setError(
          data?.error ||
            (resp.status === 401
              ? 'Nieprawidłowy token operatora. Sprawdź wartość i spróbuj ponownie.'
              : resp.status === 429
              ? 'Zbyt wiele prób logowania. Odczekaj minutę i spróbuj ponownie.'
              : `Błąd uwierzytelniania (HTTP ${resp.status}).`)
        );
        return;
      }

      // Store session token strictly in React/JS memory and transition straight into SYSTEM 2810
      setOperatorSessionToken(data.sessionToken);
      setToken('');
      setConfirmPasscode('');
      onAuthenticated(data.mode || (isSetup ? 'claimed_passcode' : mode));
    } catch {
      void refresh();
      setError('Brak połączenia z backendem SYSTEM 2810. Odśwież widok i spróbuj ponownie.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#07090e] text-slate-100 flex flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-md border border-slate-800 bg-[#0a0e16] shadow-2xl">
        {/* Header Strip */}
        <div className="border-b border-slate-800 px-6 py-5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="grid place-items-center w-10 h-10 border border-cyan-500/50 bg-cyan-500/10 text-cyan-300">
              <BastillaGlyph className="w-8 h-8"/>
            </span>
            <div className="leading-tight">
              <div className="font-mono text-[10px] font-semibold tracking-[0.24em] text-cyan-400">
                SYSTEM 2810 · BASTILLA OS
              </div>
              <h1 className="font-display text-lg font-bold tracking-wide text-white">
                {isSetup ? 'Konfiguracja dostępu operatora' : 'Autoryzacja operatora'}
              </h1>
            </div>
          </div>
          <Lock className="w-4 h-4 text-cyan-400 shrink-0" aria-hidden="true" />
        </div>

        {/* Body */}
        <div className="px-6 py-6">
          {checking ? (
            <div className="py-8 text-center font-mono text-xs text-slate-400">
              Weryfikacja sesji operatora...
            </div>
          ) : (
            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              <p className="text-xs leading-relaxed text-slate-300">
                {isSetup
                  ? 'Brak ustawionego sekretu OPERATOR_TOKEN w środowisku. Ustaw jednorazowe hasło operatora (zostanie bezpiecznie zahashowane na serwerze), aby od razu wejść do mostka Bastilla Mitek.'
                  : mode === 'env_token'
                  ? 'Wpisz lub wklej swój OPERATOR_TOKEN z panelu Secrets, aby odblokować mostek SYSTEM 2810 i czat Bastilla Mitek.'
                  : 'Wpisz swoje hasło operatora, aby odblokować mostek SYSTEM 2810 i czat Bastilla Mitek.'}
              </p>

              <div className="space-y-1.5">
                <label
                  htmlFor="operator-token-input"
                  className="block font-mono text-[11px] uppercase tracking-wider text-slate-300"
                >
                  {isSetup
                    ? `Nowe hasło operatora (min. ${minLength} znaków)`
                    : mode === 'env_token'
                    ? 'Token operatora (OPERATOR_TOKEN)'
                    : 'Hasło operatora'}
                </label>
                <div className="relative">
                  <input
                    id="operator-token-input"
                    name="token"
                    type={showSecret ? 'text' : 'password'}
                    autoComplete={isSetup ? 'new-password' : 'current-password'}
                    autoFocus
                    required
                    value={token}
                    onChange={(e) => {
                      setToken(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder={
                      isSetup
                        ? 'Wpisz silne hasło (min. 12 znaków)'
                        : 'Wklej token lub hasło operatora...'
                    }
                    className="w-full bg-[#070a10] border border-slate-700 focus:border-cyan-400 focus:outline-none px-3.5 py-2.5 pr-11 text-sm font-mono text-white placeholder:text-slate-500"
                  />
                  <button
                    type="button"
                    aria-label={showSecret ? 'Ukryj token' : 'Pokaż token'}
                    onClick={() => setShowSecret((v) => !v)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-cyan-300 cursor-pointer"
                  >
                    {showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {isSetup && (
                <div className="space-y-1.5">
                  <label className="block text-xs text-slate-300">
                    Klucz pierwszej konfiguracji z Secrets (OPERATOR_SETUP_KEY)
                    <input type="password" autoComplete="off" required minLength={32}
                      value={setupKey} onChange={(e) => setSetupKey(e.target.value)}
                      className="mt-1 w-full bg-[#070a10] border border-slate-700 px-3 py-2 text-white" />
                  </label>
                  <label
                    htmlFor="operator-token-confirm"
                    className="block font-mono text-[11px] uppercase tracking-wider text-slate-300"
                  >
                    Potwierdź hasło operatora
                  </label>
                  <input
                    id="operator-token-confirm"
                    name="confirmPasscode"
                    type={showSecret ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    value={confirmPasscode}
                    onChange={(e) => {
                      setConfirmPasscode(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="Powtórz hasło operatora..."
                    className="w-full bg-[#070a10] border border-slate-700 focus:border-cyan-400 focus:outline-none px-3.5 py-2.5 text-sm font-mono text-white placeholder:text-slate-500"
                  />
                </div>
              )}

              <fieldset disabled={submitting} className="space-y-3 text-xs text-slate-300">
                <legend>CAPTCHA · 6 cyfr · ważna 3 min</legend>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  {challenge && <img width="184" height="54" src={challenge.image} alt="Przepisz sześć cyfr z obrazka" />}
                  <button type="button" className="text-cyan-300 underline py-2" disabled={loading}
                    onClick={() => {setError(null); void refresh();}}>
                    {loading ? 'Pobieranie…' : 'Nowy obrazek'}
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <label>Cyfry z obrazka
                    <input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="off"
                      value={captcha} onChange={e=>setCaptcha(e.target.value)}
                      className="mt-1 w-full bg-[#070a10] border border-slate-700 focus:border-cyan-400 px-3 py-2 text-base font-mono text-white" />
                  </label>
                  <label>Kod · 4 cyfry
                    <input required type="password" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} autoComplete="off"
                      value={pin} onChange={e=>setPin(e.target.value)}
                      className="mt-1 w-full bg-[#070a10] border border-slate-700 focus:border-cyan-400 px-3 py-2 text-base font-mono text-white" />
                  </label>
                </div>
              </fieldset>

              {error && (
                <div
                  role="alert"
                  className="border border-rose-500/50 bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-200 leading-relaxed"
                >
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || !challenge}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-sm transition-colors cursor-pointer disabled:opacity-50"
              >
                {isSetup ? (
                  <>
                    <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                    <span>{submitting ? 'Zapisywanie...' : 'Ustaw hasło i wejdź do systemu'}</span>
                  </>
                ) : (
                  <>
                    <KeyRound className="w-4 h-4" aria-hidden="true" />
                    <span>{submitting ? 'Logowanie...' : 'Zaloguj do SYSTEM 2810'}</span>
                  </>
                )}
              </button>

              {isSetup && (
                <p className="text-[11px] font-mono text-slate-400 leading-relaxed border-t border-slate-800/80 pt-3">
                  Wskazówka: przed udostępnieniem aplikacji możesz też ustawić zmienną{' '}
                  <span className="text-cyan-300">OPERATOR_TOKEN</span> (min. 32 znaki) w AI Studio
                  → Settings → Secrets — zawsze ma priorytet nad lokalnym hasłem.
                </p>
              )}
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
