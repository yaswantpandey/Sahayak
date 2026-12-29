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
import { HostedAccount } from './components/HostedAccount.tsx';
import { getHostedSupabaseClient, signOutHosted } from './lib/hostedSupabase.ts';
import { isHostedProtectedPath, safeHostedReturnPath, type HostedProtectedPath } from './lib/hostedRoutes.ts';

export default function App() {
  const [lang, setLang] = useState<Language>('en');
  const [session, setSession] = useState<AuthSessionPayload | null>(null);
  const hosted = import.meta.env.VITE_HOSTED === 'true';
  const [checkingAuth, setCheckingAuth] = useState(hosted);
  const [hostedPath, setHostedPath] = useState(() =>
    typeof window === 'undefined' ? '/' : window.location.pathname
  );
  const [returnTo, setReturnTo] = useState<HostedProtectedPath>(() =>
    typeof window === 'undefined' ? '/dashboard' : safeHostedReturnPath(window.location.pathname)
  );
  const [driverTab, setDriverTab] = useState<'home' | 'history' | 'profile'>('home');
  const [mechanicTab, setMechanicTab] = useState<'dashboard' | 'earnings' | 'profile'>('dashboard');
  const [adminTab, setAdminTab] = useState<'kyc' | 'dispatch' | 'disputes' | 'audit'>('kyc');
  const [shareToken, setShareToken] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('share');
  });

  const copy = t(lang);

  useEffect(() => {
    if (!hosted) return;
    let alive = true;
    let subscription: { unsubscribe: () => void } | null = null;

    const restore = async () => {
      try {
        const client = await getHostedSupabaseClient();
        if (!alive) return;
        subscription = client.auth.onAuthStateChange((event, next) => {
          if (!alive) return;
          if (event === 'TOKEN_REFRESHED' && next?.access_token) {
            setAuthToken(next.access_token);
            setSession(prev => prev ? ({
              ...prev, token: next.access_token,
              expiresAt: new Date((next.expires_at ?? 0) * 1000).toISOString(),
            }) : prev);
          }
          if (event === 'SIGNED_OUT') {
            setAuthToken(null);
            setSession(null);
          }
        }).data.subscription;
        const { data, error } = await client.auth.getSession();
        if (!alive || error || !data.session?.access_token) return;
        const token = data.session.access_token;
        setAuthToken(token);
        const hydrated = await api.getMe(); // Hosted backend verifies the JWT and RLS owner.
        if (!alive) return;
        setLang(hydrated.user.lang);
        setSession({
          ...hydrated, token,
          expiresAt: new Date((data.session.expires_at ?? 0) * 1000).toISOString(),
        });
      } catch {
        if (alive) {
          setAuthToken(null);
          setSession(null);
        }
      } finally {
        if (alive) setCheckingAuth(false);
      }
    };
    void restore();
    const pop = () => setHostedPath(window.location.pathname);
    window.addEventListener('popstate', pop);
    return () => {
      alive = false;
      subscription?.unsubscribe();
      window.removeEventListener('popstate', pop);
    };
  }, [hosted]);

  useEffect(() => {
    if (!hosted || checkingAuth || session || !isHostedProtectedPath(hostedPath)) return;
    setReturnTo(hostedPath);
    window.history.replaceState({}, '', '/login');
    setHostedPath('/login');
  }, [hosted, checkingAuth, session, hostedPath]);

  const navigateHosted = (path: HostedProtectedPath | '/login') => {
    if (!hosted) return;
    if (window.location.pathname !== path) window.history.pushState({}, '', path);
    setHostedPath(path);
  };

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
    if (hosted) navigateHosted(
      window.location.pathname === '/login' ? returnTo : safeHostedReturnPath(window.location.pathname)
    );
  };

  const handleSignOut = () => {
    if (hosted) {
      void signOutHosted().catch(() => {
        // Clear the local account view even when the network is unavailable.
      });
      navigateHosted('/login');
    } else {
      void api.logout().catch(() => {});
    }
    disconnectRealtimeSocket();
    setAuthToken(null);
    setSession(null);
  };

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
      {hosted && checkingAuth ? (
        <main className="mx-auto w-full max-w-3xl flex-1 p-6" role="status">
          {lang === 'hi' ? 'आपके खाते की जाँच की जा रही है…' : 'Checking your session…'}
        </main>
      ) : !session ? (
        <div className="flex-1">
          <AuthScreen lang={lang} onAuthenticated={handleAuthenticated} />
        </div>
      ) : hosted ? (
        <HostedAccount
          page={isHostedProtectedPath(hostedPath) ? hostedPath : '/dashboard'}
          session={session}
          lang={lang}
          onNavigate={navigateHosted}
          onUpdated={(account) => setSession(prev => prev ? { ...prev, ...account } : null)}
          onToggleLang={handleToggleLang}
          onSignOut={handleSignOut}
        />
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
