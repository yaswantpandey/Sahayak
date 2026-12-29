import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ClipboardCheck,
  Clock,
  Home,
  LayoutDashboard,
  LogOut,
  MapPin,
  ShieldCheck,
  User,
  Wallet,
} from 'lucide-react';
import { api, setAuthToken } from './lib/api.ts';
import { disconnectRealtimeSocket, getRealtimeSocket } from './lib/socket.ts';
import type { AuthSessionPayload, Language } from './shared/types.ts';
import { t } from './shared/i18n.ts';
import { EmergencyBar } from './components/EmergencyBar.tsx';
import { AuthScreen } from './components/AuthScreen.tsx';
import { ConsentScreen } from './components/ConsentScreen.tsx';
import { DriverView } from './components/DriverView.tsx';
import { MechanicView } from './components/MechanicView.tsx';
import { AdminView } from './components/AdminView.tsx';
import { ShareTrackView } from './components/ShareTrackView.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';

export default function App() {
  const [lang, setLang] = useState<Language>('en');
  const [session, setSession] = useState<AuthSessionPayload | null>(null);
  const [driverTab, setDriverTab] = useState<'home' | 'history' | 'profile'>('home');
  const [mechanicTab, setMechanicTab] = useState<'dashboard' | 'earnings' | 'profile'>('dashboard');
  const [adminTab, setAdminTab] = useState<'kyc' | 'dispatch' | 'disputes' | 'audit'>('kyc');
  const [shareToken, setShareToken] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('share');
  });

  const copy = t(lang);

  useEffect(() => {
    if (session) {
      getRealtimeSocket();
    } else {
      disconnectRealtimeSocket();
    }
  }, [session?.token]);

  const handleToggleLang = () => {
    const next: Language = lang === 'en' ? 'hi' : 'en';
    setLang(next);
    if (session) {
      void api.updateMe({ lang: next }).catch(() => {});
    }
  };

  const handleAuthenticated = (next: AuthSessionPayload) => {
    setAuthToken(next.token);
    setLang(next.user.lang);
    setSession(next);
    setDriverTab('home');
    setMechanicTab('dashboard');
    setAdminTab('kyc');
  };

  const handleSignOut = () => {
    void api.logout().catch(() => {});
    disconnectRealtimeSocket();
    setAuthToken(null);
    setSession(null);
  };

  const hosted = import.meta.env.VITE_HOSTED === 'true';
  if (shareToken && !hosted) {
    return (
      <div className="min-h-screen flex flex-col bg-[#F4F5F7] text-[#0F172A]">
        <EmergencyBar lang={lang} onToggleLang={handleToggleLang} />
        <div className="flex-1">
          <ShareTrackView
            token={shareToken}
            lang={lang}
            onExit={() => {
              setShareToken(null);
              window.history.replaceState({}, '', '/');
            }}
          />
        </div>
        <footer className="border-t border-slate-200 bg-white py-5 text-xs text-slate-600">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <p>{copy.footerNotice}</p>
          </div>
        </footer>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F5F7] text-[#0F172A]">
      <EmergencyBar lang={lang} onToggleLang={handleToggleLang} />

      {hosted && <p className="bg-amber-50 px-4 py-3 text-center text-sm font-medium text-amber-950">
        {lang === 'hi' ? 'अभी केवल प्रोफ़ाइल सेवा उपलब्ध है। इस साइट से सड़क सहायता नहीं भेजी जा सकती।' :
          'Profile registration only. Live roadside dispatch is unavailable.'}
      </p>}
      {!session ? (
        <div className="flex-1">
          <AuthScreen lang={lang} onAuthenticated={handleAuthenticated} />
        </div>
      ) : hosted ? (
        <main className="mx-auto w-full max-w-xl space-y-4 p-6">
          <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6">
            <h1 className="font-display text-xl font-bold">{session.user.name}</h1>
            <p>{session.user.email} · {session.user.role === 'driver' ? copy.roleDriver : copy.roleMechanic}</p>
            <form className="space-y-3" onSubmit={async event => {
              event.preventDefault();
              const form = event.currentTarget;
              const status = form.querySelector('output')!;
              try {
                const profile = await api.updateMe({ name: String(new FormData(form).get('name')) });
                setSession(prev => prev && ({ ...prev, ...profile }));
                status.value = lang === 'hi' ? 'सहेजा गया' : 'Profile saved';
              } catch { status.value = lang === 'hi' ? 'फिर प्रयास करें' : 'Could not save. Please sign in again.'; }
            }}>
              <label className="block">{lang === 'hi' ? 'नाम' : 'Display name'}
                <input className="mt-2 w-full rounded-lg border p-3" required name="name" minLength={2} maxLength={80} defaultValue={session.user.name} />
              </label>
              <button className="rounded-lg bg-slate-900 px-5 py-2 text-white">{lang === 'hi' ? 'सहेजें' : 'Save'}</button>
              <output className="ml-3 text-sm" />
            </form>
            <button className="text-sm underline" onClick={handleSignOut}>{lang === 'hi' ? 'लॉग आउट' : 'Sign out'}</button>
          </section>
        </main>
      ) : !session.hasRequiredConsents ? (
        <div className="flex-1">
          <ConsentScreen
            lang={lang}
            role={session.user.role}
            onSignOut={handleSignOut}
            onAccepted={(hydrated) =>
              setSession((prev) => (prev ? { ...prev, ...hydrated } : null))
            }
          />
        </div>
      ) : (
        <>
          {/* Clean 3-zone Top Bar */}
          <header className="border-b border-slate-200 bg-white">
            <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-6 px-4 sm:px-6">
              <span className="font-display text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
                {copy.brand}
              </span>

              <nav
                aria-label="Primary"
                className="hidden sm:flex items-center gap-6 text-sm font-medium text-slate-600"
              >
                {session.user.role === 'driver' && (
                  <>
                    {(
                      [
                        { id: 'home', label: copy.home },
                        { id: 'history', label: lang === 'hi' ? 'इतिहास' : 'History' },
                        { id: 'profile', label: copy.profile },
                      ] as const
                    ).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setDriverTab(item.id)}
                        className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                          driverTab === item.id
                            ? 'border-slate-900 text-slate-900 font-semibold'
                            : 'border-transparent hover:text-slate-900'
                        }`}
                      >
                        {item.label}
                      </button>
                    ))}
                  </>
                )}

                {session.user.role === 'mechanic' && (
                  <>
                    {(
                      [
                        { id: 'dashboard', label: copy.dashboard },
                        { id: 'earnings', label: lang === 'hi' ? 'कमाई' : 'Earnings' },
                        { id: 'profile', label: copy.profile },
                      ] as const
                    ).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setMechanicTab(item.id)}
                        className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                          mechanicTab === item.id
                            ? 'border-slate-900 text-slate-900 font-semibold'
                            : 'border-transparent hover:text-slate-900'
                        }`}
                      >
                        {item.label}
                      </button>
                    ))}
                  </>
                )}

                {session.user.role === 'admin' && (
                  <>
                    {(
                      [
                        { id: 'kyc', label: copy.kycQueue },
                        { id: 'dispatch', label: lang === 'hi' ? 'डिस्पैच' : 'Dispatch' },
                        { id: 'disputes', label: lang === 'hi' ? 'शिकायतें' : 'Disputes' },
                        { id: 'audit', label: copy.auditLog },
                      ] as const
                    ).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setAdminTab(item.id)}
                        className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                          adminTab === item.id
                            ? 'border-slate-900 text-slate-900 font-semibold'
                            : 'border-transparent hover:text-slate-900'
                        }`}
                      >
                        {item.label}
                      </button>
                    ))}
                  </>
                )}
              </nav>

              <div className="flex items-center gap-2 shrink-0">
                <div className="hidden md:block">
                  <PWAInstallButton lang={lang} />
                </div>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  <span>{copy.signOut}</span>
                </button>
              </div>
            </div>
          </header>

          <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 pb-24 sm:pb-10">
            {session.user.role === 'driver' && session.driverProfile && (
              <DriverView
                lang={lang}
                tab={driverTab}
                user={session.user}
                profile={session.driverProfile}
                consents={session.consents}
                onSwitchTab={setDriverTab}
                onUpdated={(user, driverProfile) =>
                  setSession((prev) => (prev ? { ...prev, user, driverProfile } : null))
                }
                onDeleted={handleSignOut}
              />
            )}

            {session.user.role === 'mechanic' && session.mechanicProfile && (
              <MechanicView
                lang={lang}
                tab={mechanicTab}
                user={session.user}
                profile={session.mechanicProfile}
                documents={session.kycDocuments}
                consents={session.consents}
                onUpdated={(patch) =>
                  setSession((prev) =>
                    prev
                      ? {
                          ...prev,
                          user: patch.user ?? prev.user,
                          mechanicProfile: patch.profile ?? prev.mechanicProfile,
                          kycDocuments: patch.documents ?? prev.kycDocuments,
                        }
                      : null
                  )
                }
                onDeleted={handleSignOut}
              />
            )}

            {session.user.role === 'admin' && (
              <AdminView lang={lang} tab={adminTab} />
            )}
          </main>

          {/* Compact mobile bottom thumb navigation bar (<= 64px) */}
          <nav
            aria-label="Mobile navigation"
            className="sm:hidden fixed bottom-0 left-0 right-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur-md"
          >
            {session.user.role === 'driver' && (
              <div className="grid grid-cols-3 h-16">
                <button
                  type="button"
                  onClick={() => setDriverTab('home')}
                  className={`flex flex-col items-center justify-center gap-1 text-xs font-semibold ${
                    driverTab === 'home' ? 'text-[#B91C1C]' : 'text-slate-600'
                  }`}
                >
                  <Home className="h-5 w-5" aria-hidden="true" />
                  <span>{copy.home}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDriverTab('history')}
                  className={`flex flex-col items-center justify-center gap-1 text-xs font-semibold ${
                    driverTab === 'history' ? 'text-[#B91C1C]' : 'text-slate-600'
                  }`}
                >
                  <Clock className="h-5 w-5" aria-hidden="true" />
                  <span>{lang === 'hi' ? 'इतिहास' : 'History'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDriverTab('profile')}
                  className={`flex flex-col items-center justify-center gap-1 text-xs font-semibold ${
                    driverTab === 'profile' ? 'text-[#B91C1C]' : 'text-slate-600'
                  }`}
                >
                  <User className="h-5 w-5" aria-hidden="true" />
                  <span>{copy.profile}</span>
                </button>
              </div>
            )}
            {session.user.role === 'mechanic' && (
              <div className="grid grid-cols-3 h-16">
                <button
                  type="button"
                  onClick={() => setMechanicTab('dashboard')}
                  className={`flex flex-col items-center justify-center gap-1 text-xs font-semibold ${
                    mechanicTab === 'dashboard' ? 'text-slate-900' : 'text-slate-600'
                  }`}
                >
                  <LayoutDashboard className="h-5 w-5" aria-hidden="true" />
                  <span>{copy.dashboard}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMechanicTab('earnings')}
                  className={`flex flex-col items-center justify-center gap-1 text-xs font-semibold ${
                    mechanicTab === 'earnings' ? 'text-slate-900' : 'text-slate-600'
                  }`}
                >
                  <Wallet className="h-5 w-5" aria-hidden="true" />
                  <span>{lang === 'hi' ? 'कमाई' : 'Earnings'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMechanicTab('profile')}
                  className={`flex flex-col items-center justify-center gap-1 text-xs font-semibold ${
                    mechanicTab === 'profile' ? 'text-slate-900' : 'text-slate-600'
                  }`}
                >
                  <User className="h-5 w-5" aria-hidden="true" />
                  <span>{copy.profile}</span>
                </button>
              </div>
            )}
            {session.user.role === 'admin' && (
              <div className="grid grid-cols-4 h-16">
                <button
                  type="button"
                  onClick={() => setAdminTab('kyc')}
                  className={`flex flex-col items-center justify-center gap-1 text-[11px] font-semibold ${
                    adminTab === 'kyc' ? 'text-slate-900' : 'text-slate-600'
                  }`}
                >
                  <ShieldCheck className="h-5 w-5" aria-hidden="true" />
                  <span>KYC</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAdminTab('dispatch')}
                  className={`flex flex-col items-center justify-center gap-1 text-[11px] font-semibold ${
                    adminTab === 'dispatch' ? 'text-slate-900' : 'text-slate-600'
                  }`}
                >
                  <MapPin className="h-5 w-5" aria-hidden="true" />
                  <span>{lang === 'hi' ? 'डिस्पैच' : 'Dispatch'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAdminTab('disputes')}
                  className={`flex flex-col items-center justify-center gap-1 text-[11px] font-semibold ${
                    adminTab === 'disputes' ? 'text-slate-900' : 'text-slate-600'
                  }`}
                >
                  <AlertTriangle className="h-5 w-5" aria-hidden="true" />
                  <span>{lang === 'hi' ? 'शिकायत' : 'Disputes'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAdminTab('audit')}
                  className={`flex flex-col items-center justify-center gap-1 text-[11px] font-semibold ${
                    adminTab === 'audit' ? 'text-slate-900' : 'text-slate-600'
                  }`}
                >
                  <ClipboardCheck className="h-5 w-5" aria-hidden="true" />
                  <span>Audit</span>
                </button>
              </div>
            )}
          </nav>
        </>
      )}

      <footer className="border-t border-slate-200 bg-white py-5 text-xs text-slate-600 pb-20 sm:pb-5">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <p>{copy.footerNotice}</p>
        </div>
      </footer>
    </div>
  );
}
