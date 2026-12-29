import { useState, type FormEvent } from 'react';
import { api } from '../lib/api.ts';
import type { AuthSessionPayload, Language, UserRole } from '../shared/types.ts';

export function HostedAuth({ lang, role, onAuthenticated }: {
  lang: Language; role: UserRole; onAuthenticated: (session: AuthSessionPayload) => void;
}) {
  const hi = lang === 'hi';
  const [signup, setSignup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setMessage('');
    try {
      const cfg = await api.getAuthConfig();
      if (!cfg.emailEnabled || !cfg.supabaseUrl || !cfg.publishableKey) throw Error();
      const { createClient } = await import('@supabase/supabase-js');
      const client = createClient(cfg.supabaseUrl, cfg.publishableKey, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
      });
      const credentials = { email: String(data.get('email')).trim(), password: String(data.get('password')) };
      const result = signup
        ? await client.auth.signUp({ ...credentials, options: { emailRedirectTo: window.location.origin + '/auth/callback' } })
        : await client.auth.signInWithPassword(credentials);
      if (result.error) {
        setMessage(result.error.message);
        return;
      }
      if (!result.data.session) {
        setMessage(hi ? 'ईमेल में लिंक खोलकर पुष्टि करें, फिर यहाँ लॉगिन करें।' : 'Confirm your email, then return here to sign in.');
        setSignup(false);
        return;
      }
      onAuthenticated(await api.exchangeSupabaseGoogle({ accessToken: result.data.session.access_token, role, lang }));
    } catch {
      setMessage(hi ? 'लॉगिन पूरा नहीं हुआ। फिर प्रयास करें।' : 'Sign-in is unavailable. Please try again.');
    } finally {
      setBusy(false);
    }
  };
  return <form className="mt-5 space-y-4" onSubmit={submit}>
    <label className="block text-sm font-semibold">{hi ? 'ईमेल' : 'Email'}
      <input required name="email" type="email" autoComplete="email" className="mt-2 w-full rounded-xl border border-slate-300 px-4 py-3 font-normal" />
    </label>
    <label className="block text-sm font-semibold">{hi ? 'पासवर्ड' : 'Password'}
      <input required name="password" type="password" minLength={signup ? 8 : 1}
        autoComplete={signup ? 'new-password' : 'current-password'} className="mt-2 w-full rounded-xl border border-slate-300 px-4 py-3 font-normal" />
    </label>
    {message && <p role="status" className="text-sm text-slate-700">{message}</p>}
    <button disabled={busy} className="w-full rounded-xl bg-slate-900 px-4 py-3 font-semibold text-white disabled:opacity-50">
      {busy ? '…' : signup ? (hi ? 'खाता बनाएँ' : 'Create account') : (hi ? 'लॉगिन करें' : 'Sign in')}
    </button>
    <button type="button" disabled={busy} onClick={() => { setSignup(!signup); setMessage(''); }}
      className="w-full text-sm font-semibold underline underline-offset-4">
      {signup ? (hi ? 'पहले से खाता है? लॉगिन करें' : 'Already registered? Sign in') : (hi ? 'नया खाता बनाएँ' : 'Create an account')}
    </button>
  </form>;
}
