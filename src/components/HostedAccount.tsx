import { useState, type FormEvent } from 'react';
import { api } from '../lib/api.ts';
import type { AuthSessionPayload, Language } from '../shared/types.ts';
import type { HostedProtectedPath } from '../lib/hostedRoutes.ts';

type HydratedAccount = Omit<AuthSessionPayload, 'token' | 'expiresAt'>;

interface Props {
  page: HostedProtectedPath;
  session: AuthSessionPayload;
  lang: Language;
  onNavigate: (path: HostedProtectedPath) => void;
  onUpdated: (account: HydratedAccount) => void;
  onToggleLang: () => void;
  onSignOut: () => void;
}

export function HostedAccount({
  page, session, lang, onNavigate, onUpdated, onToggleLang, onSignOut,
}: Props) {
  const hi = lang === 'hi';
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const role = session.user.role === 'mechanic'
    ? (hi ? 'मैकेनिक' : 'Mechanic')
    : (hi ? 'ड्राइवर' : 'Driver');
  const labels: { path: HostedProtectedPath; en: string; hi: string }[] = [
    { path: '/dashboard', en: 'Dashboard', hi: 'डैशबोर्ड' },
    { path: '/profile', en: 'Profile', hi: 'प्रोफ़ाइल' },
    { path: '/settings', en: 'Settings', hi: 'सेटिंग्स' },
  ];

  const saveProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get('name') || '').trim();
    if (name.length < 2 || name.length > 80) return;
    setBusy(true);
    setNotice('');
    try {
      const account = await api.updateMe({ name });
      onUpdated(account);
      setNotice(hi ? 'प्रोफ़ाइल सहेजी गई।' : 'Profile saved.');
    } catch {
      setNotice(hi ? 'प्रोफ़ाइल सहेज नहीं पाए। फिर प्रयास करें।' : 'Could not save your profile. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto w-full max-w-3xl flex-1 p-6">
      <nav aria-label="Account navigation" className="mb-5 flex flex-wrap gap-2">
        {labels.map(({ path, en, hi: hindi }) => (
          <button
            key={path} type="button" aria-current={page === path ? 'page' : undefined}
            onClick={() => { setNotice(''); onNavigate(path); }}
            className={`rounded-lg border px-4 py-2 text-sm font-semibold ${page === path
              ? 'border-slate-900 bg-slate-900 text-white'
              : 'border-slate-200 bg-white text-slate-700'}`}
          >{hi ? hindi : en}</button>
        ))}
      </nav>

      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6">
        {page === '/dashboard' && (
          <>
            <h1 className="font-display text-xl font-bold">
              {hi ? 'आपका डैशबोर्ड' : 'Your dashboard'}
            </h1>
            <p className="text-slate-700">{session.user.name}</p>
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div><dt className="text-slate-500">{hi ? 'ईमेल' : 'Email'}</dt>
                <dd className="font-medium break-all">{session.user.email}</dd></div>
              <div><dt className="text-slate-500">{hi ? 'खाता प्रकार' : 'Account type'}</dt>
                <dd className="font-medium">{role}</dd></div>
            </dl>
            <p className="text-sm text-amber-900">
              {hi ? 'यह होस्टेड पायलट केवल प्रोफ़ाइल सुविधाएँ प्रदान करता है; लाइव सड़क सहायता उपलब्ध नहीं है।'
                : 'This hosted pilot supports account profiles only. Live roadside dispatch is unavailable.'}
            </p>
          </>
        )}
        {page === '/profile' && (
          <>
            <h1 className="font-display text-xl font-bold">{hi ? 'मेरी प्रोफ़ाइल' : 'My profile'}</h1>
            <p className="text-sm text-slate-600">{session.user.email} · {role}</p>
            <form className="space-y-3" onSubmit={(event) => void saveProfile(event)}>
              <label className="block text-sm font-semibold">
                {hi ? 'नाम' : 'Display name'}
                <input key={session.user.name} className="mt-2 w-full rounded-lg border p-3 font-normal"
                  required name="name" minLength={2} maxLength={80} defaultValue={session.user.name} />
              </label>
              <button type="submit" disabled={busy}
                className="rounded-lg bg-slate-900 px-5 py-2 text-white disabled:opacity-50">
                {busy ? '…' : hi ? 'सहेजें' : 'Save'}
              </button>
            </form>
          </>
        )}
        {page === '/settings' && (
          <>
            <h1 className="font-display text-xl font-bold">{hi ? 'सेटिंग्स' : 'Settings'}</h1>
            <p className="text-sm text-slate-600">
              {hi ? 'आपका डेटा और प्रोफ़ाइल केवल आपके सत्यापित खाते के लिए उपलब्ध हैं।'
                : 'Your profile data is protected by your verified account and Supabase row-level security.'}
            </p>
            <button type="button" onClick={onToggleLang}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold">
              {hi ? 'Switch to English' : 'हिन्दी में बदलें'}
            </button>
          </>
        )}
        {notice && <p role="status" className="text-sm text-slate-700">{notice}</p>}
        <button type="button" onClick={onSignOut}
          className="block text-sm font-semibold underline underline-offset-4">
          {hi ? 'लॉग आउट' : 'Sign out'}
        </button>
      </section>
    </main>
  );
}
