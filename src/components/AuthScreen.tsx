import { HostedAuth } from './HostedAuth.tsx';
const hosted = import.meta.env.VITE_HOSTED === 'true';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, KeyRound, Phone, ShieldCheck, Truck, Wrench } from 'lucide-react';
import { api, ApiError } from '../lib/api.ts';
import type { AuthSessionPayload, Language, UserRole } from '../shared/types.ts';
import { t } from '../shared/i18n.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

const HERO_IMAGE = '/src/assets/images/highway_truck_hero_1798521791963.jpg';

const DEMO_ACCOUNTS: { role: UserRole; phone: string; labelEn: string; labelHi: string }[] = [
  { role: 'driver', phone: '9876543210', labelEn: 'Driver · Ramesh', labelHi: 'चालक · रमेश' },
  {
    role: 'mechanic',
    phone: '9811122233',
    labelEn: 'Mechanic (Pending KYC)',
    labelHi: 'मैकेनिक (KYC बाकी)',
  },
  {
    role: 'mechanic',
    phone: '9822334455',
    labelEn: 'Mechanic (Verified)',
    labelHi: 'मैकेनिक (सत्यापित)',
  },
  { role: 'admin', phone: '9999000001', labelEn: 'Admin · Priya', labelHi: 'एडमिन · प्रिया' },
];

interface Props {
  lang: Language;
  onAuthenticated: (session: AuthSessionPayload) => void;
}

export function AuthScreen({ lang, onAuthenticated }: Props) {
  const copy = t(lang);
  const [role, setRole] = useState<UserRole>('driver');
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [step, setStep] = useState<'phone' | 'otp'>('phone');
  const [cooldown, setCooldown] = useState(0);
  const [devOtp, setDevOtp] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const popupRef = useRef<Window | null>(null);
  const roleRef = useRef<UserRole>(role);
  const langRef = useRef<Language>(lang);
  roleRef.current = role;
  langRef.current = lang;

  useEffect(() => {
    void api
      .getAuthConfig()
      .then((cfg) => setGoogleEnabled(cfg.googleAuthEnabled))
      .catch(() => setGoogleEnabled(false));
  }, []);

  useEffect(() => {
    const onMessage = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      const data = event.data as
        | { type?: string; code?: string; accessToken?: string; error?: string }
        | null;
      if (!data || data.type !== 'SUPABASE_OAUTH_CALLBACK') return;
      popupRef.current = null;
      if (data.error || (!data.code && !data.accessToken)) {
        setGoogleBusy(false);
        setError(data.error || copy.googleCancelled);
        return;
      }
      try {
        const session = await api.exchangeSupabaseGoogle({
          code: data.code || undefined,
          accessToken: data.accessToken || undefined,
          role: roleRef.current,
          lang: langRef.current,
        });
        onAuthenticated(session);
      } catch (err) {
        setError(
          err instanceof ApiError ? err.getMessage(langRef.current) : copy.googleCancelled
        );
      } finally {
        setGoogleBusy(false);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [copy.googleCancelled, onAuthenticated]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  const handleGoogleSignIn = async () => {
    setError(null);
    setNotice(null);
    if (!googleEnabled) {
      setNotice(copy.googleNotConfigured);
      return;
    }
    setGoogleBusy(true);
    try {
      const { url } = await api.getGoogleAuthUrl();
      const popup = window.open(url, 'supabase_google_oauth', 'width=520,height=680');
      if (!popup) {
        setGoogleBusy(false);
        setError(copy.googlePopupBlocked);
        return;
      }
      popupRef.current = popup;
      const poll = window.setInterval(() => {
        if (popup.closed) {
          window.clearInterval(poll);
          popupRef.current = null;
          setGoogleBusy(false);
        }
      }, 600);
    } catch (err) {
      setGoogleBusy(false);
      setError(err instanceof ApiError ? err.getMessage(lang) : copy.googleNotConfigured);
    }
  };

  const handleRequestOtp = async (e?: FormEvent) => {
    e?.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const result = await api.requestOtp(phone, role);
      setStep('otp');
      setCooldown(result.resendCooldownSeconds);
      setDevOtp(result.devOtpPreview ?? null);
      setOtp('');
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.getMessage(lang));
      } else {
        setError(lang === 'hi' ? 'नेटवर्क त्रुटि। पुनः प्रयास करें।' : 'Network error. Please retry.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const session = await api.verifyOtp({ phone, otp, role, lang });
      onAuthenticated(session);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.getMessage(lang));
      } else {
        setError(lang === 'hi' ? 'सत्यापन विफल। पुनः प्रयास करें।' : 'Verification failed. Retry.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:py-10">
      <div className="mb-6 flex items-center justify-between gap-4">
        <span className="font-display text-2xl font-bold tracking-tight text-slate-900 whitespace-nowrap">
          {copy.brand}
        </span>
        <PWAInstallButton lang={lang} />
      </div>

      <div className="grid gap-6 lg:grid-cols-12 lg:items-stretch">
        {/* Hero Visual Column (desktop editorial presence, graceful fallback) */}
        <section className="relative overflow-hidden rounded-2xl bg-slate-900 lg:col-span-7 min-h-[220px] sm:min-h-[300px] lg:min-h-[560px]">
          {!imgFailed ? (
            <img
              src={HERO_IMAGE}
              alt="Indian heavy commercial freight truck parked on highway shoulder at dusk"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-slate-800 to-slate-950 p-10 text-slate-300">
              <Truck className="h-20 w-20 opacity-60" aria-hidden="true" />
            </div>
          )}
          <div
            className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/45 to-slate-950/10"
            aria-hidden="true"
          />
          <div className="absolute inset-x-0 bottom-0 p-6 sm:p-8 lg:p-10 text-white">
            <p className="text-xs sm:text-sm font-medium text-slate-200">
              {copy.authHeroCaption}
            </p>
            <h1 className="mt-2 max-w-xl font-display text-2xl sm:text-4xl lg:text-5xl font-bold leading-tight text-white">
              {copy.authHeadline}
            </h1>
            <p className="mt-3 max-w-lg text-sm sm:text-base text-slate-200 leading-relaxed">
              {copy.authSubhead}
            </p>
          </div>
        </section>

        {/* Authentication Column */}
        <section className="flex flex-col justify-between rounded-2xl bg-white p-6 sm:p-8 shadow-sm border border-slate-200 lg:col-span-5">
          <div>
            <h2 className="font-display text-2xl font-bold text-slate-900">
              {hosted ? (lang === 'hi' ? 'सहायक में लॉगिन करें' : 'Sign in to Sahayak') : copy.enterPhoneTitle}
            </h2>

            {/* Segmented Role Tabs */}
            <div
              role="tablist"
              aria-label="Account role"
              className={`mt-5 grid ${hosted ? 'grid-cols-2' : 'grid-cols-3'} gap-1 rounded-xl bg-slate-100 p-1`}
            >
              {(
                [
                  { id: 'driver', label: copy.roleDriver, Icon: Truck },
                  { id: 'mechanic', label: copy.roleMechanic, Icon: Wrench },
                  { id: 'admin', label: copy.roleAdmin, Icon: ShieldCheck },
                ] as const
              ).filter(item => !hosted || item.id !== 'admin').map(({ id, label, Icon }) => {
                const active = role === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setRole(id);
                      setError(null);
                    }}
                    className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg px-2 text-sm font-semibold transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>

            {/* Supabase Google OAuth Button */}
            {(!hosted || googleEnabled) && <div className="mt-5 space-y-3">
              <button
                type="button"
                disabled={googleBusy}
                onClick={() => void handleGoogleSignIn()}
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2.5 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-900 transition-colors hover:bg-slate-50 disabled:opacity-60"
              >
                <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                  />
                  <path
                    fill="#34A853"
                    d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 000 10.76l3.98-3.09z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                  />
                </svg>
                <span>{googleBusy ? copy.loading : copy.continueWithGoogle}</span>
              </button>

              {notice && (
                <p
                  role="status"
                  className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs font-medium text-amber-950"
                >
                  {notice}
                </p>
              )}

              <div className="flex items-center gap-3 text-xs text-slate-400">
                <div className="h-px flex-1 bg-slate-200" />
                <span>{hosted ? (lang === 'hi' ? 'या ईमेल से' : 'or use email') : copy.orUsePhoneOtp}</span>
                <div className="h-px flex-1 bg-slate-200" />
              </div>
            </div>}

            {hosted && error && <p role="alert">{error}</p>}
            {hosted ? <HostedAuth lang={lang} role={role} onAuthenticated={onAuthenticated} /> : step === 'phone' ? (
              <form onSubmit={(e) => void handleRequestOtp(e)} className="mt-4 space-y-4">
                <div>
                  <label
                    htmlFor="phone-input"
                    className="block text-sm font-semibold text-slate-800"
                  >
                    {copy.phoneLabel}
                  </label>
                  <div className="mt-2 flex items-center rounded-xl border-2 border-slate-300 bg-white focus-within:border-slate-900">
                    <span className="pl-4 pr-2 font-mono text-base font-semibold text-slate-700 select-none">
                      +91
                    </span>
                    <input
                      id="phone-input"
                      name="phone"
                      type="tel"
                      inputMode="numeric"
                      autoComplete="tel-national"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder={copy.phonePlaceholder}
                      className="min-h-[52px] w-full rounded-r-xl bg-transparent pr-4 font-mono text-lg text-slate-900 placeholder:text-slate-400 focus:outline-none tabular-nums"
                    />
                  </div>
                </div>

                {error && (
                  <p
                    role="alert"
                    className="rounded-xl bg-red-50 px-4 py-3 text-sm font-medium text-red-900 border border-red-200"
                  >
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={busy || phone.trim().length < 10}
                  className="inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-[#B91C1C] px-6 text-base font-bold text-white transition-colors hover:bg-red-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span>{busy ? copy.loading : copy.sendOtp}</span>
                  <ArrowRight className="h-5 w-5" aria-hidden="true" />
                </button>
              </form>
            ) : (
              <form onSubmit={(e) => void handleVerifyOtp(e)} className="mt-6 space-y-4">
                <div className="flex items-center justify-between text-sm text-slate-600">
                  <span className="inline-flex items-center gap-1.5 font-mono tabular-nums font-medium text-slate-900">
                    <Phone className="h-4 w-4 text-slate-500" aria-hidden="true" />
                    +91 {phone}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setStep('phone');
                      setError(null);
                      setDevOtp(null);
                    }}
                    className="min-h-[40px] px-2 font-semibold text-slate-900 underline underline-offset-4 hover:text-[#B91C1C]"
                  >
                    {copy.changePhone}
                  </button>
                </div>

                {devOtp && (
                  <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-950">
                    <span>{copy.previewOtpNote} </span>
                    <button
                      type="button"
                      onClick={() => setOtp(devOtp)}
                      className="font-mono text-base font-bold underline underline-offset-2 tabular-nums"
                    >
                      {devOtp}
                    </button>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="otp-input"
                    className="block text-sm font-semibold text-slate-800"
                  >
                    {copy.otpLabel}
                  </label>
                  <div className="mt-2 flex items-center rounded-xl border-2 border-slate-300 bg-white focus-within:border-slate-900">
                    <KeyRound className="ml-4 h-5 w-5 text-slate-400" aria-hidden="true" />
                    <input
                      id="otp-input"
                      name="otp"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      required
                      value={otp}
                      onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="••••••"
                      className="min-h-[52px] w-full rounded-r-xl bg-transparent px-3 font-mono text-2xl tracking-[0.35em] text-slate-900 placeholder:text-slate-300 focus:outline-none tabular-nums"
                    />
                  </div>
                </div>

                {error && (
                  <p
                    role="alert"
                    className="rounded-xl bg-red-50 px-4 py-3 text-sm font-medium text-red-900 border border-red-200"
                  >
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={busy || otp.length !== 6}
                  className="inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-6 text-base font-bold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span>{busy ? copy.loading : copy.verifyOtp}</span>
                  <ArrowRight className="h-5 w-5" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  disabled={cooldown > 0 || busy}
                  onClick={() => void handleRequestOtp()}
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 tabular-nums"
                >
                  {cooldown > 0 ? `${copy.resendIn} ${cooldown}s` : copy.resendOtp}
                </button>
              </form>
            )}
          </div>

          {/* Seeded quick-fill phone selector (uses real OTP endpoints) */}
          {!hosted && <div className="mt-8 border-t border-slate-200 pt-5">
            <p className="text-xs font-semibold text-slate-700">{copy.quickDemoHeading}</p>
            <p className="mt-0.5 text-xs text-slate-500">{copy.quickDemoSub}</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {DEMO_ACCOUNTS.map((acct) => (
                <button
                  key={acct.phone}
                  type="button"
                  onClick={() => {
                    setRole(acct.role);
                    setPhone(acct.phone);
                    setStep('phone');
                    setError(null);
                    setDevOtp(null);
                  }}
                  className="flex min-h-[44px] flex-col items-start justify-center rounded-lg border border-slate-200 px-3 py-2 text-left transition-colors hover:bg-slate-50 hover:border-slate-400"
                >
                  <span className="text-xs font-semibold text-slate-900 truncate w-full">
                    {lang === 'hi' ? acct.labelHi : acct.labelEn}
                  </span>
                  <span className="font-mono text-xs text-slate-500 tabular-nums">
                    +91 {acct.phone}
                  </span>
                </button>
              ))}
            </div>
          </div>}
        </section>
      </div>
    </main>
  );
}
