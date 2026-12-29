import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  MapPin,
  Navigation,
  Star,
  Truck,
  XCircle,
} from 'lucide-react';
import { api, ApiError } from '../lib/api.ts';
import { getRealtimeSocket, joinJobRoom, leaveJobRoom } from '../lib/socket.ts';
import type {
  JobOfferView,
  Language,
  MechanicEarningsSummary,
  ServiceJob,
  UserAccount,
} from '../shared/types.ts';
import { formatInr } from '../shared/jobs.ts';
import { JOB_STATUS_LABELS, PROBLEM_LABELS } from '../shared/i18n.ts';
import { HighwayMap } from './HighwayMap.tsx';
import { JobChatPanel } from './JobChatPanel.tsx';

interface Props {
  lang: Language;
  user: UserAccount;
  mode: 'jobs' | 'earnings';
  onJobsLoaded?: (earnings: MechanicEarningsSummary) => void;
}

export function MechanicJobsSection({ lang, user, mode }: Props) {
  const [offers, setOffers] = useState<JobOfferView[]>([]);
  const [activeJob, setActiveJob] = useState<ServiceJob | null>(null);
  const [earnings, setEarnings] = useState<MechanicEarningsSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Arrival OTP & Quote fields
  const [otpInput, setOtpInput] = useState('');
  const [calloutFee, setCalloutFee] = useState('400');
  const [labourFee, setLabourFee] = useState('650');
  const [partsFee, setPartsFee] = useState('0');
  const [quoteNotes, setQuoteNotes] = useState('');

  // Live GPS tracking watcher
  const [trackingLive, setTrackingLive] = useState(false);
  const watchIdRef = useRef<number | null>(null);

  const loadJobs = async () => {
    try {
      const res = await api.getMechanicJobs();
      setOffers(res.offers);
      setActiveJob(res.activeJob);
      setEarnings(res.earnings);
    } catch {
      // ignore offline
    }
  };

  useEffect(() => {
    void loadJobs();
  }, []);

  useEffect(() => {
    const socket = getRealtimeSocket();
    if (!socket) {
      const timer = window.setInterval(() => {
        if (document.visibilityState === 'visible' && navigator.onLine) void loadJobs();
      }, 12000);
      return () => window.clearInterval(timer);
    }
    const refresh = () => void loadJobs();
    socket.on('job:offer', refresh);
    socket.on('job:updated', (job: ServiceJob) => {
      if (job.mechanicId === user.id || job.status === 'requested') {
        void loadJobs();
      }
    });
    return () => {
      socket.off('job:offer', refresh);
      socket.off('job:updated', refresh);
    };
  }, [user.id]);

  useEffect(() => {
    if (!activeJob) return;
    joinJobRoom(activeJob.id);
    return () => leaveJobRoom(activeJob.id);
  }, [activeJob?.id]);

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  const runAction = async (fn: () => Promise<{ job: ServiceJob }>, okMsg?: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fn();
      await loadJobs();
      if (okMsg) setFeedback({ kind: 'ok', text: okMsg });
      return res.job;
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof ApiError ? err.getMessage(lang) : 'Action failed.',
      });
      return null;
    } finally {
      setBusy(false);
    }
  };

  const toggleLiveGps = () => {
    if (!activeJob) return;
    if (trackingLive) {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      setTrackingLive(false);
      return;
    }
    if (!navigator.geolocation) {
      setFeedback({
        kind: 'err',
        text: lang === 'hi' ? 'GPS समर्थित नहीं है।' : 'GPS is not supported in this browser.',
      });
      return;
    }
    setTrackingLive(true);
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        void api
          .updateJobLocation(
            activeJob.id,
            Number(pos.coords.latitude.toFixed(5)),
            Number(pos.coords.longitude.toFixed(5)),
            'gps'
          )
          .then((res) => setActiveJob(res.job))
          .catch(() => {});
      },
      () => {
        setTrackingLive(false);
        setFeedback({
          kind: 'err',
          text:
            lang === 'hi'
              ? 'GPS अनुमति नहीं मिली।'
              : 'GPS permission denied. Use Move Closer button for manual update.',
        });
      },
      { enableHighAccuracy: true, maximumAge: 5000 }
    );
  };

  const handleManualStepCloser = async () => {
    if (!activeJob) return;
    const current = activeJob.mechanicLocation ?? {
      lat: activeJob.driverLocation.lat + 0.04,
      lng: activeJob.driverLocation.lng + 0.04,
    };
    const nextLat = current.lat + (activeJob.driverLocation.lat - current.lat) * 0.4;
    const nextLng = current.lng + (activeJob.driverLocation.lng - current.lng) * 0.4;
    await runAction(
      () =>
        api.updateJobLocation(
          activeJob.id,
          Number(nextLat.toFixed(5)),
          Number(nextLng.toFixed(5)),
          'manual'
        ),
      lang === 'hi' ? 'लोकेशन अपडेट हो गई।' : 'Live position updated.'
    );
  };

  const handleQuoteSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!activeJob) return;
    void runAction(
      () =>
        api.submitJobQuote(activeJob.id, {
          calloutFeeInr: Number(calloutFee) || 0,
          labourInr: Number(labourFee) || 0,
          partsInr: Number(partsFee) || 0,
          notes: quoteNotes,
        }),
      lang === 'hi' ? 'कोट चालक को भेजा गया।' : 'Price quote sent to driver.'
    );
  };

  const handleVerifyOtp = (e: FormEvent) => {
    e.preventDefault();
    if (!activeJob) return;
    void runAction(
      () => api.verifyArrivalOtp(activeJob.id, otpInput),
      lang === 'hi' ? 'OTP सत्यापित! मरम्मत शुरू करें।' : 'OTP verified — repair started.'
    ).then((job) => {
      if (job) setOtpInput('');
    });
  };

  if (mode === 'earnings') {
    return (
      <div className="space-y-6">
        <header>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900">
            {lang === 'hi' ? 'कमाई और पूरा किया काम' : 'Earnings & Job Ledger'}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {lang === 'hi'
              ? 'पूरे किए गए कामों का विवरण, भुगतान माध्यम और औसत रेटिंग।'
              : 'Completed payouts, payment method split, and rating average.'}
          </p>
        </header>

        <section className="grid grid-cols-2 gap-4 lg:grid-cols-4 rounded-2xl bg-white p-6 border border-slate-200">
          <div>
            <p className="text-xs font-medium text-slate-500">
              {lang === 'hi' ? 'कुल कमाई' : 'Total Earned'}
            </p>
            <p className="mt-1 font-display text-3xl font-bold text-slate-900 tabular-nums">
              {formatInr(earnings?.totalEarnedInr ?? 0)}
            </p>
          </div>
          <div>
            <p className="text-xs font-medium text-slate-500">UPI / Cash</p>
            <p className="mt-1 font-display text-3xl font-bold text-emerald-700 tabular-nums">
              {formatInr(earnings?.cashOrUpiInr ?? 0)}
            </p>
          </div>
          <div>
            <p className="text-xs font-medium text-slate-500">
              {lang === 'hi' ? 'पूर्ण काम' : 'Completed Jobs'}
            </p>
            <p className="mt-1 font-display text-3xl font-bold text-slate-900 tabular-nums">
              {earnings?.completedJobsCount ?? 0}
            </p>
          </div>
          <div>
            <p className="text-xs font-medium text-slate-500">
              {lang === 'hi' ? 'रेटिंग' : 'Rating Avg'}
            </p>
            <p className="mt-1 inline-flex items-center gap-1.5 font-display text-3xl font-bold text-amber-700 tabular-nums">
              <Star className="h-6 w-6 fill-amber-500 text-amber-500" aria-hidden="true" />
              {earnings?.ratingAvg ? earnings.ratingAvg.toFixed(1) : '–'}
            </p>
          </div>
        </section>

        <div className="space-y-3">
          {!earnings || earnings.recentJobs.length === 0 ? (
            <div className="rounded-2xl bg-white p-10 border border-slate-200 text-center text-sm text-slate-500">
              {lang === 'hi' ? 'अभी कोई पूरा काम दर्ज नहीं है।' : 'No completed jobs yet.'}
            </div>
          ) : (
            earnings.recentJobs.map((job) => (
              <article
                key={job.id}
                className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-white p-5 border border-slate-200"
              >
                <div>
                  <p className="font-bold text-slate-900">
                    {PROBLEM_LABELS[job.problemType][lang]} · {job.landmark}
                  </p>
                  <p className="text-xs text-slate-500 tabular-nums">
                    {job.driverName} ({job.vehicleType}) ·{' '}
                    {new Date(job.completedAt ?? job.updatedAt).toLocaleString()}
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-mono text-lg font-bold text-slate-900 tabular-nums">
                    {formatInr(job.payment?.amountInr ?? job.quote?.totalInr ?? 0)}
                  </p>
                  <p className="text-xs text-emerald-700 font-semibold">
                    {job.payment?.method ?? 'pending'}
                  </p>
                </div>
              </article>
            ))
          )}
        </div>
      </div>
    );
  }

  return (
    <section className="space-y-5">
      {feedback && (
        <p
          role={feedback.kind === 'err' ? 'alert' : 'status'}
          className={`rounded-xl px-4 py-3 text-sm font-medium border ${
            feedback.kind === 'err'
              ? 'bg-red-50 text-red-900 border-red-200'
              : 'bg-emerald-50 text-emerald-900 border-emerald-200'
          }`}
        >
          {feedback.text}
        </p>
      )}

      {/* Active Assigned Job Console */}
      {activeJob && (
        <div className="rounded-2xl bg-white p-6 border-2 border-slate-900 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase text-emerald-700">
                {JOB_STATUS_LABELS[activeJob.status][lang]} · {activeJob.id}
              </p>
              <h2 className="mt-1 font-display text-xl font-bold text-slate-900">
                {PROBLEM_LABELS[activeJob.problemType][lang]} · {activeJob.driverName}
              </h2>
              <p className="text-sm text-slate-600">
                {activeJob.vehicleType}
                {activeJob.vehicleRegNo ? ` (${activeJob.vehicleRegNo})` : ''} · {activeJob.landmark}
              </p>
            </div>
            {activeJob.etaMinutes !== null && (
              <div className="rounded-xl bg-slate-900 px-3.5 py-2 text-white text-right">
                <p className="text-xs text-slate-300">ETA</p>
                <p className="font-display text-xl font-bold tabular-nums">
                  {activeJob.etaMinutes} min
                </p>
              </div>
            )}
          </div>

          <HighwayMap
            driverLocation={activeJob.driverLocation}
            mechanicLocation={activeJob.mechanicLocation}
            driverLabel={lang === 'hi' ? 'चालक' : 'Driver'}
            mechanicLabel={lang === 'hi' ? 'आप' : 'You'}
            heightClass="h-56"
          />

          {/* Live Location Broadcast & Navigation */}
          <div className="flex flex-wrap gap-2">
            <a
              href={`https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=${
                activeJob.mechanicLocation
                  ? `${activeJob.mechanicLocation.lat},${activeJob.mechanicLocation.lng}`
                  : ''
              };${activeJob.driverLocation.lat},${activeJob.driverLocation.lng}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 px-4 text-xs font-bold text-slate-900 hover:bg-slate-50"
            >
              <Navigation className="h-4 w-4" aria-hidden="true" />
              <span>{lang === 'hi' ? 'मार्ग देखें' : 'Navigate (OSM)'}</span>
            </a>
            <button
              type="button"
              onClick={toggleLiveGps}
              className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-4 text-xs font-bold ${
                trackingLive
                  ? 'bg-emerald-700 text-white'
                  : 'border border-slate-300 bg-white text-slate-900'
              }`}
            >
              <MapPin className="h-4 w-4" aria-hidden="true" />
              <span>
                {trackingLive
                  ? lang === 'hi'
                    ? 'लाइव GPS चालू है'
                    : 'Stop Live GPS'
                  : lang === 'hi'
                  ? 'लाइव GPS भेजें'
                  : 'Share Live GPS'}
              </span>
            </button>
            {['accepted', 'en_route'].includes(activeJob.status) && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleManualStepCloser()}
                className="min-h-[44px] rounded-xl border border-slate-300 bg-slate-50 px-4 text-xs font-semibold text-slate-800 hover:bg-slate-100"
              >
                {lang === 'hi' ? 'स्थिति अपडेट करें' : 'Update Position'}
              </button>
            )}
          </div>

          {/* Step Action Buttons */}
          {activeJob.status === 'accepted' && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void runAction(() => api.advanceJobStatus(activeJob.id, 'en_route'))
              }
              className="min-h-[50px] w-full rounded-xl bg-slate-900 text-sm font-bold text-white hover:bg-slate-800"
            >
              {lang === 'hi' ? 'मैं निकल चुका हूँ (रास्ते में)' : 'Start Driving — En Route'}
            </button>
          )}

          {activeJob.status === 'en_route' && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void runAction(() => api.advanceJobStatus(activeJob.id, 'arrived'))
              }
              className="min-h-[50px] w-full rounded-xl bg-emerald-700 text-sm font-bold text-white hover:bg-emerald-800"
            >
              {lang === 'hi' ? 'मैं मौके पर पहुँच गया हूँ' : 'I Have Arrived'}
            </button>
          )}

          {activeJob.status === 'arrived' && (
            <form
              onSubmit={handleVerifyOtp}
              className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 space-y-3"
            >
              <label htmlFor="arrival-otp" className="block text-sm font-bold text-emerald-950">
                {lang === 'hi'
                  ? 'चालक से 4 अंकों का आगमन OTP लें'
                  : 'Enter 4-digit Arrival OTP from Driver'}
              </label>
              <div className="flex gap-2">
                <input
                  id="arrival-otp"
                  type="text"
                  inputMode="numeric"
                  maxLength={4}
                  required
                  value={otpInput}
                  onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, ''))}
                  placeholder="1234"
                  className="min-h-[48px] w-36 rounded-xl border border-emerald-300 bg-white px-4 font-mono text-xl font-bold tracking-[0.25em]"
                />
                <button
                  type="submit"
                  disabled={busy || otpInput.length !== 4}
                  className="min-h-[48px] flex-1 rounded-xl bg-emerald-700 px-4 text-sm font-bold text-white disabled:opacity-50"
                >
                  {lang === 'hi' ? 'सत्यापित करें और शुरू करें' : 'Verify & Start Repair'}
                </button>
              </div>
            </form>
          )}

          {/* Price Quote Builder */}
          <form
            onSubmit={handleQuoteSubmit}
            className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                {lang === 'hi' ? 'मूल्य कोट भेजें' : 'Send Price Quote'}
              </h3>
              {activeJob.quote && (
                <span className="text-xs font-bold uppercase text-slate-700">
                  {activeJob.quote.status} · {formatInr(activeJob.quote.totalInr)}
                </span>
              )}
            </div>
            <div className="grid grid-cols-3 gap-2">
              <label className="text-xs font-semibold text-slate-600">
                {lang === 'hi' ? 'विज़िट (₹)' : 'Visit (₹)'}
                <input
                  type="number"
                  min={0}
                  value={calloutFee}
                  onChange={(e) => setCalloutFee(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-2 font-mono text-sm tabular-nums"
                />
              </label>
              <label className="text-xs font-semibold text-slate-600">
                {lang === 'hi' ? 'मज़दूरी (₹)' : 'Labour (₹)'}
                <input
                  type="number"
                  min={0}
                  value={labourFee}
                  onChange={(e) => setLabourFee(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-2 font-mono text-sm tabular-nums"
                />
              </label>
              <label className="text-xs font-semibold text-slate-600">
                {lang === 'hi' ? 'पार्ट्स (₹)' : 'Parts (₹)'}
                <input
                  type="number"
                  min={0}
                  value={partsFee}
                  onChange={(e) => setPartsFee(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-2 font-mono text-sm tabular-nums"
                />
              </label>
            </div>
            <input
              type="text"
              value={quoteNotes}
              onChange={(e) => setQuoteNotes(e.target.value)}
              placeholder={lang === 'hi' ? 'काम का विवरण...' : 'Short work description...'}
              className="min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
            />
            <button
              type="submit"
              disabled={busy}
              className="min-h-[44px] w-full rounded-xl bg-slate-900 text-sm font-bold text-white"
            >
              {lang === 'hi' ? 'कोट भेजें' : 'Send Estimate'} ·{' '}
              {formatInr((Number(calloutFee) || 0) + (Number(labourFee) || 0) + (Number(partsFee) || 0))}
            </button>
          </form>

          {activeJob.status === 'repairing' && (
            <button
              type="button"
              disabled={busy || activeJob.quote?.status !== 'approved'}
              onClick={() =>
                void runAction(
                  () => api.advanceJobStatus(activeJob.id, 'completed'),
                  lang === 'hi' ? 'काम पूर्ण हुआ!' : 'Job marked completed!'
                )
              }
              className="min-h-[50px] w-full rounded-xl bg-emerald-700 text-sm font-bold text-white disabled:opacity-50"
            >
              {activeJob.quote?.status === 'approved'
                ? lang === 'hi'
                  ? 'मरम्मत पूर्ण घोषित करें'
                  : 'Mark Job Completed'
                : lang === 'hi'
                ? 'पहले चालक से कोट स्वीकृत कराएँ'
                : 'Waiting for Driver Quote Approval'}
            </button>
          )}

          <JobChatPanel
            jobId={activeJob.id}
            lang={lang}
            currentUserId={user.id}
            currentRole="mechanic"
            counterpartyPhone={activeJob.driverPhone}
            counterpartyLabel={activeJob.driverName}
          />
        </div>
      )}

      {/* Incoming Job Offers */}
      <div className="rounded-2xl bg-white p-6 border border-slate-200 space-y-4">
        <h2 className="font-display text-lg font-bold text-slate-900">
          {lang === 'hi' ? 'नज़दीकी SOS अनुरोध' : 'Incoming Roadside Requests'} ({offers.length})
        </h2>
        {offers.length === 0 ? (
          <p className="text-sm text-slate-500">
            {lang === 'hi'
              ? 'अभी कोई नया अनुरोध नहीं है। ऑनलाइन बने रहें।'
              : 'No matching SOS alerts right now. Stay online to receive nearby dispatches.'}
          </p>
        ) : (
          <div className="space-y-3">
            {offers.map(({ job, distanceKm, etaMinutes }) => (
              <div
                key={job.id}
                className="rounded-xl border border-amber-300 bg-amber-50/70 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="inline-flex items-center gap-1.5 font-bold text-slate-900">
                      <Truck className="h-4 w-4 text-[#B91C1C]" aria-hidden="true" />
                      {PROBLEM_LABELS[job.problemType][lang]} · {job.vehicleType}
                    </p>
                    <p className="text-sm text-slate-700">{job.landmark}</p>
                    {job.notes && <p className="text-xs text-slate-600 mt-0.5">{job.notes}</p>}
                  </div>
                  <div className="text-right font-mono text-xs font-bold text-slate-900 tabular-nums">
                    <p>{distanceKm} km</p>
                    <p className="text-slate-600">~{etaMinutes} min</p>
                  </div>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busy || Boolean(activeJob)}
                    onClick={() =>
                      void runAction(
                        () => api.acceptJob(job.id),
                        lang === 'hi' ? 'अनुरोध स्वीकार किया गया!' : 'Job accepted!'
                      )
                    }
                    className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-4 text-sm font-bold text-white disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    <span>{lang === 'hi' ? 'स्वीकार करें' : 'Accept Job'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void runAction(() => api.rejectJob(job.id))}
                    className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800"
                  >
                    <XCircle className="h-4 w-4" aria-hidden="true" />
                    <span>{lang === 'hi' ? 'अस्वीकार' : 'Decline'}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
