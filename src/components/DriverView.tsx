import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  BatteryCharging,
  CheckCircle2,
  CircleDot,
  Cog,
  Copy,
  Disc,
  Fuel,
  MapPin,
  Mic,
  PhoneCall,
  Share2,
  ShieldCheck,
  Square,
  Star,
  Truck,
  WifiOff,
  Zap,
} from 'lucide-react';
import { api, ApiError } from '../lib/api.ts';
import {
  enqueueOfflineSos,
  readOfflineSosQueue,
  removeOfflineSos,
  type QueuedSosRequest,
} from '../lib/offlineQueue.ts';
import { getRealtimeSocket, joinJobRoom, leaveJobRoom } from '../lib/socket.ts';
import {
  PROBLEM_TYPES,
  VEHICLE_TYPES,
  type ConsentRecord,
  type DriverProfile,
  type GeoPoint,
  type JobShareLink,
  type Language,
  type PaymentMethod,
  type ProblemType,
  type ServiceJob,
  type UserAccount,
  type VehicleType,
} from '../shared/types.ts';
import { buildSmsFallbackHref, formatInr } from '../shared/jobs.ts';
import { JOB_STATUS_LABELS, PROBLEM_LABELS, t } from '../shared/i18n.ts';
import { formatPhoneDisplay } from '../shared/validation.ts';
import { DpdpPanel } from './DpdpPanel.tsx';
import { HighwayMap } from './HighwayMap.tsx';
import { JobChatPanel } from './JobChatPanel.tsx';

const PROBLEM_ICONS: Record<ProblemType, typeof CircleDot> = {
  tyre: CircleDot,
  engine: Cog,
  brake: Disc,
  electrical: Zap,
  battery: BatteryCharging,
  fuel: Fuel,
  towing: Truck,
};

const DEFAULT_NH48_PIN: GeoPoint = { lat: 27.405, lng: 75.974 };

const JOB_STEPS = ['requested', 'accepted', 'en_route', 'arrived', 'repairing', 'completed'] as const;

interface Props {
  lang: Language;
  tab: 'home' | 'history' | 'profile';
  user: UserAccount;
  profile: DriverProfile;
  consents: ConsentRecord[];
  onSwitchTab: (tab: 'home' | 'history' | 'profile') => void;
  onUpdated: (user: UserAccount, profile: DriverProfile) => void;
  onDeleted: () => void;
}

export function DriverView({
  lang,
  tab,
  user,
  profile,
  consents,
  onSwitchTab,
  onUpdated,
  onDeleted,
}: Props) {
  const copy = t(lang);

  // Profile fields
  const [name, setName] = useState(user.name);
  const [vehicleType, setVehicleType] = useState<VehicleType>(profile.vehicleType);
  const [vehicleRegNo, setVehicleRegNo] = useState(profile.vehicleRegNo);
  const [emergencyName, setEmergencyName] = useState(profile.emergencyContactName);
  const [emergencyPhone, setEmergencyPhone] = useState(
    profile.emergencyContactPhone.replace(/^\+91/, '')
  );
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Jobs & SOS state
  const [activeJob, setActiveJob] = useState<ServiceJob | null>(null);
  const [history, setHistory] = useState<ServiceJob[]>([]);
  const [sosStep, setSosStep] = useState<'idle' | 'problem' | 'details'>('idle');
  const [selectedProblem, setSelectedProblem] = useState<ProblemType>('tyre');
  const [landmark, setLandmark] = useState('Near Shahpura Toll Plaza, NH-48');
  const [notes, setNotes] = useState('');
  const [pin, setPin] = useState<GeoPoint>(DEFAULT_NH48_PIN);
  const [photoMedia, setPhotoMedia] = useState<{
    mimeType: string;
    dataBase64: string;
    fileName: string;
  } | null>(null);
  const [voiceMedia, setVoiceMedia] = useState<{
    mimeType: string;
    dataBase64: string;
  } | null>(null);
  const [recording, setRecording] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const [queuedItems, setQueuedItems] = useState<QueuedSosRequest[]>(() =>
    typeof window !== 'undefined' ? readOfflineSosQueue() : []
  );
  const [jobBusy, setJobBusy] = useState(false);
  const [jobMsg, setJobMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [shareLink, setShareLink] = useState<JobShareLink | null>(null);
  const [copiedShare, setCopiedShare] = useState(false);

  // Rating & Dispute state
  const [stars, setStars] = useState(5);
  const [ratingComment, setRatingComment] = useState('');
  const [disputeOpen, setDisputeOpen] = useState(false);
  const [disputeReason, setDisputeReason] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('upi_direct');

  const loadJobs = async () => {
    try {
      const res = await api.getDriverJobs();
      setActiveJob(res.activeJob);
      setHistory(res.history);
    } catch {
      // Offline — keep local state visible
    }
  };

  useEffect(() => {
    void loadJobs();
  }, []);

  // Real-time Socket.IO subscription
  useEffect(() => {
    const socket = getRealtimeSocket();
    if (!socket) {
      const timer = window.setInterval(() => {
        if (document.visibilityState === 'visible' && navigator.onLine) void loadJobs();
      }, 12000);
      return () => window.clearInterval(timer);
    }

    const onJobUpdated = (updated: ServiceJob) => {
      if (updated.driverId !== user.id) return;
      if (['completed', 'cancelled'].includes(updated.status)) {
        setActiveJob(updated.status === 'completed' && !updated.payment ? updated : null);
        setShareLink(null);
      } else {
        setActiveJob(updated);
      }
      setHistory((prev) => {
        const idx = prev.findIndex((j) => j.id === updated.id);
        if (idx === -1) return [updated, ...prev];
        const next = [...prev];
        next[idx] = updated;
        return next;
      });
    };

    const onLocation = (payload: {
      jobId: string;
      location: ServiceJob['mechanicLocation'];
      distanceKm: number | null;
      etaMinutes: number | null;
    }) => {
      setActiveJob((prev) =>
        prev && prev.id === payload.jobId
          ? {
              ...prev,
              mechanicLocation: payload.location,
              distanceKm: payload.distanceKm,
              etaMinutes: payload.etaMinutes,
            }
          : prev
      );
    };

    socket.on('job:updated', onJobUpdated);
    socket.on('job:location', onLocation);
    return () => {
      socket.off('job:updated', onJobUpdated);
      socket.off('job:location', onLocation);
    };
  }, [user.id]);

  useEffect(() => {
    if (!activeJob) return;
    joinJobRoom(activeJob.id);
    return () => leaveJobRoom(activeJob.id);
  }, [activeJob?.id]);

  // Auto-flush offline queue when connectivity returns
  useEffect(() => {
    const flushQueue = async () => {
      const pending = readOfflineSosQueue();
      if (pending.length === 0 || !navigator.onLine) return;
      for (const item of pending) {
        try {
          const res = await api.createJob({
            clientRequestId: item.clientRequestId,
            problemType: item.problemType,
            landmark: item.landmark,
            notes: item.notes,
            driverLocation: item.driverLocation,
          });
          removeOfflineSos(item.clientRequestId);
          setActiveJob(res.job);
          setQueuedItems(readOfflineSosQueue());
          setJobMsg({
            kind: 'ok',
            text:
              lang === 'hi'
                ? 'ऑफ़लाइन SOS अब भेज दिया गया है।'
                : 'Queued offline SOS has now been sent.',
          });
          break;
        } catch {
          // Stay queued until reachable
        }
      }
    };
    window.addEventListener('online', () => void flushQueue());
    return () => window.removeEventListener('online', () => void flushQueue());
  }, [lang]);

  const captureGps = () => {
    if (!navigator.geolocation) {
      setJobMsg({
        kind: 'err',
        text: lang === 'hi' ? 'GPS उपलब्ध नहीं। मैप पर पिन रखें।' : 'GPS unavailable. Tap map to place pin.',
      });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setPin({
          lat: Number(pos.coords.latitude.toFixed(5)),
          lng: Number(pos.coords.longitude.toFixed(5)),
        });
        setJobMsg({
          kind: 'ok',
          text: lang === 'hi' ? 'GPS लोकेशन मिल गई।' : 'GPS location updated.',
        });
      },
      () => {
        setJobMsg({
          kind: 'err',
          text:
            lang === 'hi'
              ? 'GPS कमज़ोर है। मैप पर पिन ड्रैग करें।'
              : 'Weak GPS. Drag or tap the map to place your pin.',
        });
      },
      { enableHighAccuracy: true, timeout: 7000 }
    );
  };

  const handlePhotoChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setJobMsg({
        kind: 'err',
        text: lang === 'hi' ? 'केवल JPG, PNG या WebP फ़ोटो मान्य।' : 'Only JPG, PNG, or WebP photos allowed.',
      });
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setJobMsg({
        kind: 'err',
        text: lang === 'hi' ? 'फ़ोटो 4 MB से छोटी होनी चाहिए।' : 'Photo must be under 4 MB.',
      });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64 = result.split(',')[1] ?? '';
      if (base64) {
        setPhotoMedia({ mimeType: file.type, dataBase64: base64, fileName: file.name });
      }
    };
    reader.readAsDataURL(file);
  };

  const toggleVoiceNote = async () => {
    if (recording && recorderRef.current) {
      recorderRef.current.stop();
      setRecording(false);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setJobMsg({
        kind: 'err',
        text: lang === 'hi' ? 'वॉइस रिकॉर्डिंग समर्थित नहीं।' : 'Voice recording is not supported in this browser.',
      });
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      rec.onstop = () => {
        const mime = rec.mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: mime });
        stream.getTracks().forEach((tr) => tr.stop());
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = typeof reader.result === 'string' ? reader.result : '';
          const b64 = dataUrl.split(',')[1] ?? '';
          if (b64) {
            const safeMime = mime.startsWith('audio/ogg')
              ? 'audio/ogg'
              : mime.startsWith('audio/mp4')
              ? 'audio/mp4'
              : 'audio/webm';
            setVoiceMedia({ mimeType: safeMime, dataBase64: b64 });
          }
        };
        reader.readAsDataURL(blob);
      };
      recorderRef.current = rec;
      rec.start();
      setRecording(true);
    } catch {
      setJobMsg({
        kind: 'err',
        text: lang === 'hi' ? 'माइक्रोफ़ोन अनुमति नहीं मिली।' : 'Microphone permission denied.',
      });
    }
  };

  const handleSubmitSos = async (e: FormEvent) => {
    e.preventDefault();
    setJobBusy(true);
    setJobMsg(null);
    const clientRequestId = `sos-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    if (!navigator.onLine) {
      enqueueOfflineSos({
        clientRequestId,
        problemType: selectedProblem,
        landmark: landmark.trim() || 'NH-48 Highway',
        notes,
        driverLocation: pin,
      });
      setQueuedItems(readOfflineSosQueue());
      setSosStep('idle');
      setJobBusy(false);
      setJobMsg({
        kind: 'err',
        text:
          lang === 'hi'
            ? 'आप ऑफ़लाइन हैं — SOS अभी भेजा नहीं गया है (कतार में सहेजा गया)।'
            : 'Offline — SOS not sent yet. Saved in queue and SMS/call fallback is ready below.',
      });
      return;
    }

    try {
      const mediaPayload = [
        ...(photoMedia ? [{ kind: 'photo' as const, mimeType: photoMedia.mimeType, dataBase64: photoMedia.dataBase64 }] : []),
        ...(voiceMedia ? [{ kind: 'voice' as const, mimeType: voiceMedia.mimeType, dataBase64: voiceMedia.dataBase64 }] : []),
      ];
      const res = await api.createJob({
        clientRequestId,
        problemType: selectedProblem,
        landmark: landmark.trim(),
        notes,
        driverLocation: pin,
        media: mediaPayload,
      });
      setActiveJob(res.job);
      setHistory((prev) => [res.job, ...prev.filter((j) => j.id !== res.job.id)]);
      setSosStep('idle');
      setNotes('');
      setPhotoMedia(null);
      setVoiceMedia(null);
      setJobMsg({
        kind: 'ok',
        text: res.job.escalatedToAdmin
          ? lang === 'hi'
            ? 'कोई मैकेनिक उपलब्ध नहीं — अनुरोध एडमिन को भेजा गया।'
            : 'No nearby mechanic found yet — escalated to Admin dispatch.'
          : lang === 'hi'
          ? 'SOS भेजा गया! नज़दीकी मैकेनिकों को सूचना दी गई।'
          : 'SOS sent! Nearby verified mechanics have been notified.',
      });
    } catch (err) {
      setJobMsg({
        kind: 'err',
        text: err instanceof ApiError ? err.getMessage(lang) : 'Could not send SOS.',
      });
    } finally {
      setJobBusy(false);
    }
  };

  const handleAction = async (fn: () => Promise<{ job: ServiceJob }>, successText?: string) => {
    setJobBusy(true);
    setJobMsg(null);
    try {
      const res = await fn();
      setActiveJob(res.job.status === 'cancelled' ? null : res.job);
      setHistory((prev) => {
        const idx = prev.findIndex((j) => j.id === res.job.id);
        if (idx === -1) return [res.job, ...prev];
        const copyList = [...prev];
        copyList[idx] = res.job;
        return copyList;
      });
      if (successText) setJobMsg({ kind: 'ok', text: successText });
    } catch (err) {
      setJobMsg({
        kind: 'err',
        text: err instanceof ApiError ? err.getMessage(lang) : 'Action failed.',
      });
    } finally {
      setJobBusy(false);
    }
  };

  const handleCreateShareLink = async () => {
    if (!activeJob) return;
    try {
      const res = await api.createShareLink(activeJob.id);
      setShareLink(res.link);
      setActiveJob((prev) => (prev ? { ...prev, shareLinkActive: true } : null));
    } catch (err) {
      setJobMsg({ kind: 'err', text: err instanceof ApiError ? err.getMessage(lang) : 'Error' });
    }
  };

  const handleRevokeShareLink = async () => {
    if (!activeJob) return;
    await api.revokeShareLink(activeJob.id);
    setShareLink(null);
    setActiveJob((prev) => (prev ? { ...prev, shareLinkActive: false } : null));
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const meRes = await api.updateMe({ name: name.trim() || undefined, lang });
      const profRes = await api.saveDriverProfile({
        vehicleType,
        vehicleRegNo,
        emergencyContactName: emergencyName,
        emergencyContactPhone: emergencyPhone.trim(),
      });
      onUpdated(meRes.user, profRes.driverProfile);
      setFeedback({ kind: 'ok', text: copy.saved });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text:
          err instanceof ApiError
            ? err.getMessage(lang)
            : lang === 'hi'
            ? 'सहेजने में समस्या हुई।'
            : 'Could not save profile.',
      });
    } finally {
      setBusy(false);
    }
  };

  // --- PROFILE TAB ---
  if (tab === 'profile') {
    return (
      <div className="mx-auto max-w-4xl space-y-6">
        <header>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900">
            {copy.profile}
          </h1>
          <p className="mt-1 text-sm text-slate-600 font-mono tabular-nums">
            {user.phoneE164 ? formatPhoneDisplay(user.phoneE164) : user.email} · {copy.roleDriver}
          </p>
        </header>

        <form
          onSubmit={(e) => void handleSave(e)}
          className="rounded-2xl bg-white p-6 border border-slate-200 space-y-5"
        >
          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <label htmlFor="drv-name" className="block text-sm font-semibold text-slate-800">
                {copy.fullName}
              </label>
              <input
                id="drv-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                minLength={2}
                className="mt-1.5 min-h-[48px] w-full rounded-xl border border-slate-300 px-3.5 text-base text-slate-900 focus:border-slate-900"
              />
            </div>

            <div>
              <label htmlFor="drv-vtype" className="block text-sm font-semibold text-slate-800">
                {copy.vehicleType}
              </label>
              <select
                id="drv-vtype"
                value={vehicleType}
                onChange={(e) => setVehicleType(e.target.value as VehicleType)}
                className="mt-1.5 min-h-[48px] w-full rounded-xl border border-slate-300 bg-white px-3.5 text-base text-slate-900 focus:border-slate-900"
              >
                {VEHICLE_TYPES.map((vt) => (
                  <option key={vt} value={vt}>
                    {vt}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="drv-vreg" className="block text-sm font-semibold text-slate-800">
                {copy.vehicleReg}
              </label>
              <input
                id="drv-vreg"
                type="text"
                value={vehicleRegNo}
                onChange={(e) => setVehicleRegNo(e.target.value.toUpperCase())}
                placeholder="HR 55 AQ 7843"
                className="mt-1.5 min-h-[48px] w-full rounded-xl border border-slate-300 px-3.5 font-mono text-base uppercase text-slate-900 focus:border-slate-900"
              />
            </div>

            <div>
              <label htmlFor="drv-ecname" className="block text-sm font-semibold text-slate-800">
                {copy.emergencyName}
              </label>
              <input
                id="drv-ecname"
                type="text"
                value={emergencyName}
                onChange={(e) => setEmergencyName(e.target.value)}
                className="mt-1.5 min-h-[48px] w-full rounded-xl border border-slate-300 px-3.5 text-base text-slate-900 focus:border-slate-900"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="drv-ecphone" className="block text-sm font-semibold text-slate-800">
                {copy.emergencyPhone}
              </label>
              <div className="mt-1.5 flex items-center rounded-xl border border-slate-300 bg-white focus-within:border-slate-900">
                <span className="pl-3.5 pr-2 font-mono text-sm font-semibold text-slate-600">
                  +91
                </span>
                <input
                  id="drv-ecphone"
                  type="tel"
                  inputMode="numeric"
                  value={emergencyPhone}
                  onChange={(e) => setEmergencyPhone(e.target.value)}
                  placeholder="98765 00112"
                  className="min-h-[48px] w-full rounded-r-xl pr-3.5 font-mono text-base text-slate-900 focus:outline-none tabular-nums"
                />
              </div>
            </div>
          </div>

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

          <button
            type="submit"
            disabled={busy}
            className="min-h-[50px] rounded-xl bg-slate-900 px-6 text-base font-bold text-white transition-colors hover:bg-slate-800 disabled:opacity-50"
          >
            {busy ? copy.loading : copy.save}
          </button>
        </form>

        <DpdpPanel lang={lang} consents={consents} onDeleted={onDeleted} />
      </div>
    );
  }

  // --- HISTORY TAB ---
  if (tab === 'history') {
    return (
      <div className="mx-auto max-w-4xl space-y-6">
        <header>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900">
            {lang === 'hi' ? 'सहायता इतिहास' : 'Job History'}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {lang === 'hi'
              ? 'पिछले अनुरोध, रसीदें और रेटिंग।'
              : 'Receipts, ratings, and dispute status for past requests.'}
          </p>
        </header>

        {history.length === 0 ? (
          <div className="rounded-2xl bg-white p-10 border border-slate-200 text-center text-sm text-slate-500">
            {lang === 'hi' ? 'अभी कोई अनुरोध दर्ज नहीं है।' : 'No roadside requests yet.'}
          </div>
        ) : (
          <div className="space-y-4">
            {history.map((job) => (
              <article key={job.id} className="rounded-2xl bg-white p-5 border border-slate-200 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-display text-lg font-bold text-slate-900">
                      {PROBLEM_LABELS[job.problemType][lang]} · {job.landmark}
                    </p>
                    <p className="text-xs text-slate-500 tabular-nums">
                      {new Date(job.createdAt).toLocaleString()} · {job.mechanicShopName || job.mechanicName || '—'}
                    </p>
                  </div>
                  <span className="text-sm font-bold text-slate-900">
                    {JOB_STATUS_LABELS[job.status][lang]}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 text-sm">
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    {job.quote ? formatInr(job.quote.totalInr) : '—'}
                    {job.payment?.status === 'paid'
                      ? ` · ${lang === 'hi' ? 'भुगतान पूर्ण' : 'Paid'}`
                      : ''}
                  </span>
                  {job.rating && (
                    <span className="inline-flex items-center gap-1 text-amber-700 font-semibold tabular-nums">
                      <Star className="h-4 w-4 fill-amber-500 text-amber-500" aria-hidden="true" />
                      {job.rating.stars}/5
                    </span>
                  )}
                  {job.dispute && (
                    <span className="text-xs font-semibold text-red-800">
                      {lang === 'hi' ? 'शिकायत' : 'Dispute'}: {job.dispute.status}
                    </span>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    );
  }

  // --- HOME TAB: ACTIVE JOB OR 2-TAP SOS ---
  const stepIndex = activeJob ? JOB_STEPS.indexOf(activeJob.status as (typeof JOB_STEPS)[number]) : -1;

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      <section className="space-y-6 lg:col-span-8">
        {jobMsg && (
          <p
            role={jobMsg.kind === 'err' ? 'alert' : 'status'}
            className={`rounded-xl px-4 py-3 text-sm font-medium border ${
              jobMsg.kind === 'err'
                ? 'bg-red-50 text-red-900 border-red-200'
                : 'bg-emerald-50 text-emerald-900 border-emerald-200'
            }`}
          >
            {jobMsg.text}
          </p>
        )}

        {/* Offline queued SOS warning ("not sent yet") */}
        {queuedItems.length > 0 && (
          <div className="rounded-2xl border border-amber-300 bg-amber-50 p-5 space-y-3">
            <div className="flex items-start gap-2.5 text-amber-950">
              <WifiOff className="h-5 w-5 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="font-bold">
                  {lang === 'hi'
                    ? 'ऑफ़लाइन SOS — अभी भेजा नहीं गया है'
                    : 'Offline SOS — not sent yet'}
                </p>
                <p className="text-sm mt-0.5">
                  {queuedItems[0].problemType.toUpperCase()} · {queuedItems[0].landmark}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <a
                href={buildSmsFallbackHref({
                  problemType: queuedItems[0].problemType,
                  landmark: queuedItems[0].landmark,
                  location: queuedItems[0].driverLocation,
                  vehicleRegNo: profile.vehicleRegNo,
                })}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-amber-900 px-4 text-sm font-bold text-white"
              >
                {copy.sendSms}
              </a>
              <a
                href="tel:1033"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#B91C1C] px-4 text-sm font-bold text-white"
              >
                <PhoneCall className="h-4 w-4" aria-hidden="true" />
                1033
              </a>
            </div>
          </div>
        )}

        {activeJob ? (
          <div className="rounded-2xl bg-white p-6 border border-slate-200 space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-slate-500">
                  {PROBLEM_LABELS[activeJob.problemType][lang]} · {activeJob.id}
                </p>
                <h1 className="mt-1 font-display text-2xl sm:text-3xl font-bold text-slate-900">
                  {JOB_STATUS_LABELS[activeJob.status][lang]}
                </h1>
                <p className="mt-1 text-sm text-slate-600">{activeJob.landmark}</p>
              </div>
              {activeJob.etaMinutes !== null && activeJob.status !== 'completed' && (
                <div className="rounded-xl bg-slate-900 px-4 py-2.5 text-white text-right">
                  <p className="text-[11px] text-slate-300">ETA</p>
                  <p className="font-display text-2xl font-bold tabular-nums">
                    {activeJob.etaMinutes} min
                  </p>
                  {activeJob.distanceKm !== null && (
                    <p className="text-xs text-slate-300 tabular-nums">{activeJob.distanceKm} km</p>
                  )}
                </div>
              )}
            </div>

            {/* Progress Rail */}
            <ol className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-xs">
              {JOB_STEPS.map((st, idx) => {
                const done = idx <= stepIndex;
                return (
                  <li
                    key={st}
                    className={`border-t-4 pt-2 font-semibold ${
                      done ? 'border-emerald-700 text-slate-900' : 'border-slate-200 text-slate-400'
                    }`}
                  >
                    {JOB_STATUS_LABELS[st][lang]}
                  </li>
                );
              })}
            </ol>

            {/* OpenStreetMap Live Tracking */}
            <HighwayMap
              driverLocation={activeJob.driverLocation}
              mechanicLocation={activeJob.mechanicLocation}
              searchRadiusKm={activeJob.status === 'requested' ? activeJob.searchRadiusKm : null}
              driverLabel={lang === 'hi' ? 'आपका ट्रक' : 'Your truck'}
              mechanicLabel={activeJob.mechanicShopName || (lang === 'hi' ? 'मैकेनिक' : 'Mechanic')}
              heightClass="h-64 sm:h-72"
            />

            {/* Searching / Widening Radius Controls */}
            {activeJob.status === 'requested' && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5 text-sm text-amber-950">
                  <p className="font-bold">
                    {activeJob.escalatedToAdmin
                      ? lang === 'hi'
                        ? 'एडमिन टीम को सूचना भेजी गई है'
                        : 'Escalated to Admin dispatch team'
                      : lang === 'hi'
                      ? `${activeJob.searchRadiusKm} किमी के दायरे में खोज रहे हैं`
                      : `Searching within ${activeJob.searchRadiusKm} km (${activeJob.offeredMechanicIds.length} notified)`}
                  </p>
                  {activeJob.escalatedReason && <p className="text-xs">{activeJob.escalatedReason}</p>}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={jobBusy}
                    onClick={() => void handleAction(() => api.widenJobRadius(activeJob.id))}
                    className="min-h-[42px] rounded-xl bg-slate-900 px-4 text-xs font-bold text-white"
                  >
                    {lang === 'hi' ? 'दायरा बढ़ाएँ' : 'Widen radius'}
                  </button>
                  <button
                    type="button"
                    disabled={jobBusy}
                    onClick={() => void handleAction(() => api.cancelJob(activeJob.id))}
                    className="min-h-[42px] rounded-xl border border-red-300 bg-white px-4 text-xs font-bold text-red-800"
                  >
                    {copy.cancel}
                  </button>
                </div>
              </div>
            )}

            {/* Arrival OTP box for Driver */}
            {activeJob.arrivalOtpPreview && ['accepted', 'en_route', 'arrived'].includes(activeJob.status) && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold text-emerald-900">
                    {lang === 'hi' ? 'आगमन सुरक्षा OTP' : 'Arrival Verification OTP'}
                  </p>
                  <p className="text-sm text-emerald-950">
                    {lang === 'hi'
                      ? 'मैकेनिक पहुँचने पर यह 4 अंकों का कोड बताएँ।'
                      : 'Read this 4-digit code to your mechanic only after they arrive.'}
                  </p>
                </div>
                <span className="font-mono text-3xl font-bold tracking-[0.25em] text-emerald-950 tabular-nums">
                  {activeJob.arrivalOtpPreview}
                </span>
              </div>
            )}

            {/* Price Quote Approval Card */}
            {activeJob.quote && (
              <div className="rounded-xl border border-slate-300 bg-slate-50 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-lg font-bold text-slate-900">
                    {lang === 'hi' ? 'अनुमानित मूल्य कोट' : 'Price Estimate'}
                  </h2>
                  <span className="text-xs font-bold uppercase text-slate-700">
                    {activeJob.quote.status}
                  </span>
                </div>
                <dl className="grid grid-cols-3 gap-3 text-sm border-y border-slate-200 py-3">
                  <div>
                    <dt className="text-slate-500">{lang === 'hi' ? 'विज़िट शुल्क' : 'Visit'}</dt>
                    <dd className="font-mono font-semibold tabular-nums">{formatInr(activeJob.quote.calloutFeeInr)}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">{lang === 'hi' ? 'मज़दूरी' : 'Labour'}</dt>
                    <dd className="font-mono font-semibold tabular-nums">{formatInr(activeJob.quote.labourInr)}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">{lang === 'hi' ? 'पार्ट्स' : 'Parts'}</dt>
                    <dd className="font-mono font-semibold tabular-nums">{formatInr(activeJob.quote.partsInr)}</dd>
                  </div>
                </dl>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="font-display text-2xl font-bold text-slate-900 tabular-nums">
                    {formatInr(activeJob.quote.totalInr)}
                  </p>
                  {activeJob.quote.status === 'pending' && (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={jobBusy}
                        onClick={() =>
                          void handleAction(
                            () => api.decideJobQuote(activeJob.id, 'approved'),
                            lang === 'hi' ? 'कोट स्वीकार किया गया।' : 'Quote approved.'
                          )
                        }
                        className="min-h-[46px] rounded-xl bg-emerald-700 px-5 text-sm font-bold text-white"
                      >
                        {lang === 'hi' ? 'स्वीकार करें' : 'Approve Quote'}
                      </button>
                      <button
                        type="button"
                        disabled={jobBusy}
                        onClick={() => void handleAction(() => api.decideJobQuote(activeJob.id, 'rejected'))}
                        className="min-h-[46px] rounded-xl border border-red-300 bg-white px-4 text-sm font-bold text-red-800"
                      >
                        {lang === 'hi' ? 'अस्वीकार' : 'Reject'}
                      </button>
                    </div>
                  )}
                </div>
                {activeJob.quote.notes && (
                  <p className="text-xs text-slate-600">{activeJob.quote.notes}</p>
                )}
              </div>
            )}

            {/* Payment Section (after quote approved & completed or repairing) */}
            {activeJob.quote?.status === 'approved' && !activeJob.payment && (
              <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <h2 className="text-sm font-bold text-slate-900">
                  {lang === 'hi' ? 'भुगतान करें' : 'Pay Approved Estimate'} · {formatInr(activeJob.quote.totalInr)}
                </h2>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'upi_direct', label: 'UPI' },
                      { id: 'cash', label: lang === 'hi' ? 'नकद' : 'Cash' },
                      { id: 'razorpay', label: 'Razorpay' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setPaymentMethod(m.id)}
                      className={`min-h-[44px] rounded-xl border text-sm font-semibold ${
                        paymentMethod === m.id
                          ? 'border-slate-900 bg-slate-900 text-white'
                          : 'border-slate-300 text-slate-800'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={jobBusy}
                  onClick={() =>
                    void handleAction(
                      () => api.payJob(activeJob.id, paymentMethod),
                      lang === 'hi' ? 'भुगतान दर्ज हो गया।' : 'Payment recorded safely.'
                    )
                  }
                  className="min-h-[48px] w-full rounded-xl bg-emerald-700 text-sm font-bold text-white hover:bg-emerald-800"
                >
                  {lang === 'hi' ? 'भुगतान की पुष्टि करें' : 'Confirm Payment'} · {formatInr(activeJob.quote.totalInr)}
                </button>
              </div>
            )}

            {activeJob.payment && (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-950">
                <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span>
                  {lang === 'hi' ? 'भुगतान स्थिति' : 'Payment'}: {activeJob.payment.status} ·{' '}
                  {formatInr(activeJob.payment.amountInr)} ({activeJob.payment.method})
                </span>
              </div>
            )}

            {/* Rating after completion */}
            {activeJob.status === 'completed' && !activeJob.rating && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                <h2 className="text-sm font-bold text-slate-900">
                  {lang === 'hi' ? 'मैकेनिक को रेटिंग दें' : 'Rate Your Mechanic'}
                </h2>
                <div className="flex gap-1">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setStars(n)}
                      aria-label={`${n} stars`}
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg border border-slate-200 bg-white"
                    >
                      <Star
                        className={`h-6 w-6 ${
                          n <= stars ? 'fill-amber-500 text-amber-500' : 'text-slate-300'
                        }`}
                      />
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={ratingComment}
                  onChange={(e) => setRatingComment(e.target.value)}
                  placeholder={lang === 'hi' ? 'अनुभव लिखें (वैकल्पिक)' : 'Optional feedback...'}
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
                />
                <button
                  type="button"
                  disabled={jobBusy}
                  onClick={() =>
                    void handleAction(
                      () => api.rateJob(activeJob.id, stars, ratingComment),
                      lang === 'hi' ? 'धन्यवाद! रेटिंग सहेजी गई।' : 'Thanks for rating!'
                    )
                  }
                  className="min-h-[46px] rounded-xl bg-slate-900 px-5 text-sm font-bold text-white"
                >
                  {lang === 'hi' ? 'रेटिंग जमा करें' : 'Submit Rating'}
                </button>
              </div>
            )}

            {/* Done button when completed & paid */}
            {activeJob.status === 'completed' && activeJob.payment && (
              <button
                type="button"
                onClick={() => setActiveJob(null)}
                className="min-h-[48px] w-full rounded-xl border border-slate-300 text-sm font-bold text-slate-900 hover:bg-slate-50"
              >
                {lang === 'hi' ? 'होम पर वापस जाएँ' : 'Done — Back to SOS Home'}
              </button>
            )}

            {/* Real-time Chat & Call */}
            {activeJob.mechanicId && (
              <JobChatPanel
                jobId={activeJob.id}
                lang={lang}
                currentUserId={user.id}
                currentRole="driver"
                counterpartyPhone={activeJob.mechanicPhone}
                counterpartyLabel={activeJob.mechanicShopName || activeJob.mechanicName || 'Mechanic'}
              />
            )}

            {/* Share live location + Dispute controls */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
              {activeJob.status !== 'completed' && (
                <div className="flex flex-wrap items-center gap-2">
                  {!shareLink && !activeJob.shareLinkActive ? (
                    <button
                      type="button"
                      onClick={() => void handleCreateShareLink()}
                      className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-300 px-4 text-xs font-bold text-slate-800 hover:bg-slate-50"
                    >
                      <Share2 className="h-4 w-4" aria-hidden="true" />
                      <span>{lang === 'hi' ? 'लाइव लोकेशन शेयर करें' : 'Share Live Location'}</span>
                    </button>
                  ) : (
                    <>
                      {shareLink && (
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(shareLink.shareUrl);
                            setCopiedShare(true);
                            window.setTimeout(() => setCopiedShare(false), 2000);
                          }}
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-slate-900 px-4 text-xs font-bold text-white"
                        >
                          <Copy className="h-4 w-4" aria-hidden="true" />
                          <span>{copiedShare ? (lang === 'hi' ? 'कॉपी हुआ!' : 'Copied!') : (lang === 'hi' ? 'लिंक कॉपी करें' : 'Copy Share Link')}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleRevokeShareLink()}
                        className="min-h-[42px] rounded-xl border border-red-300 px-3 text-xs font-bold text-red-800"
                      >
                        {lang === 'hi' ? 'शेयर बंद करें' : 'Revoke Link'}
                      </button>
                    </>
                  )}
                </div>
              )}

              {!activeJob.dispute && (
                <button
                  type="button"
                  onClick={() => setDisputeOpen((v) => !v)}
                  className="inline-flex min-h-[42px] items-center gap-1.5 text-xs font-semibold text-red-800 underline"
                >
                  <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                  <span>{lang === 'hi' ? 'शिकायत दर्ज करें' : 'Report Issue'}</span>
                </button>
              )}
            </div>

            {disputeOpen && !activeJob.dispute && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-4 space-y-2">
                <textarea
                  rows={2}
                  value={disputeReason}
                  onChange={(e) => setDisputeReason(e.target.value)}
                  placeholder={lang === 'hi' ? 'समस्या लिखें...' : 'Describe billing or service issue...'}
                  className="w-full rounded-lg border border-red-300 bg-white p-2.5 text-sm"
                />
                <button
                  type="button"
                  disabled={jobBusy || disputeReason.trim().length < 8}
                  onClick={() => {
                    void handleAction(
                      () => api.raiseDispute(activeJob.id, disputeReason),
                      lang === 'hi' ? 'शिकायत एडमिन को भेज दी गई।' : 'Issue sent to Admin review.'
                    );
                    setDisputeOpen(false);
                  }}
                  className="min-h-[42px] rounded-xl bg-[#B91C1C] px-4 text-xs font-bold text-white disabled:opacity-50"
                >
                  {lang === 'hi' ? 'शिकायत भेजें' : 'Submit Dispute'}
                </button>
              </div>
            )}
          </div>
        ) : sosStep === 'idle' ? (
          <>
            <div className="rounded-2xl bg-white p-6 sm:p-8 border border-slate-200">
              <p className="text-xs font-medium text-slate-500">
                {user.name ? `${user.name} · ` : ''}
                {copy.roleDriver} · {user.phoneE164 ? formatPhoneDisplay(user.phoneE164) : user.email}
              </p>
              <h1 className="mt-2 font-display text-2xl sm:text-4xl font-bold text-slate-900">
                {lang === 'hi' ? 'हाईवे पर तुरंत मदद पाएँ' : '2-Tap Highway SOS'}
              </h1>
              <p className="mt-2 max-w-2xl text-sm sm:text-base text-slate-600 leading-relaxed">
                {lang === 'hi'
                  ? 'समस्या चुनें, लोकेशन पिन करें और नज़दीकी सत्यापित मैकेनिक से जुड़ें।'
                  : 'Pick your breakdown issue, confirm your highway pin, and match with nearby verified mechanics.'}
              </p>

              <div className="mt-6 grid gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setSosStep('problem')}
                  className="inline-flex min-h-[60px] items-center justify-center gap-2.5 rounded-xl bg-[#B91C1C] px-5 text-base font-bold text-white transition-colors hover:bg-red-800"
                >
                  <AlertTriangle className="h-5 w-5" aria-hidden="true" />
                  <span>{lang === 'hi' ? 'SOS — अभी मदद मँगवाएँ' : 'SOS — Request Help'}</span>
                </button>
                <a
                  href="tel:1033"
                  className="inline-flex min-h-[60px] items-center justify-center gap-2.5 rounded-xl bg-slate-900 px-5 text-base font-bold text-white transition-colors hover:bg-slate-800"
                >
                  <PhoneCall className="h-5 w-5" aria-hidden="true" />
                  <span className="tabular-nums">1033 · {copy.highwayHelpline}</span>
                </a>
              </div>
            </div>

            <div className="rounded-2xl bg-white p-6 border border-slate-200">
              <h2 className="font-display text-lg font-bold text-slate-900">
                {copy.problemCategories}
              </h2>
              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                {PROBLEM_TYPES.map((type) => {
                  const Icon = PROBLEM_ICONS[type];
                  return (
                    <button
                      key={type}
                      type="button"
                      onClick={() => {
                        setSelectedProblem(type);
                        setSosStep('details');
                      }}
                      className="flex min-h-[82px] flex-col items-start justify-between rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 text-left transition-colors hover:border-slate-900 hover:bg-white"
                    >
                      <Icon className="h-5 w-5 text-[#B91C1C]" aria-hidden="true" />
                      <span className="text-sm font-bold text-slate-900">
                        {PROBLEM_LABELS[type][lang]}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        ) : sosStep === 'problem' ? (
          <div className="rounded-2xl bg-white p-6 border border-slate-200 space-y-5">
            <div className="flex items-center justify-between gap-3">
              <h1 className="font-display text-2xl font-bold text-slate-900">
                {lang === 'hi' ? 'क्या समस्या है?' : 'Tap the problem type'}
              </h1>
              <button
                type="button"
                onClick={() => setSosStep('idle')}
                className="text-sm font-semibold text-slate-600 underline"
              >
                {copy.cancel}
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {PROBLEM_TYPES.map((type) => {
                const Icon = PROBLEM_ICONS[type];
                return (
                  <button
                    key={type}
                    type="button"
                    onClick={() => {
                      setSelectedProblem(type);
                      setSosStep('details');
                    }}
                    className="flex min-h-[96px] flex-col items-center justify-center gap-2 rounded-2xl border-2 border-slate-200 bg-slate-50 p-4 text-center hover:border-[#B91C1C] hover:bg-red-50/40"
                  >
                    <Icon className="h-7 w-7 text-[#B91C1C]" aria-hidden="true" />
                    <span className="text-base font-bold text-slate-900">
                      {PROBLEM_LABELS[type][lang]}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <form
            onSubmit={(e) => void handleSubmitSos(e)}
            className="rounded-2xl bg-white p-6 border border-slate-200 space-y-5"
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold uppercase text-[#B91C1C]">
                  SOS · {PROBLEM_LABELS[selectedProblem][lang]}
                </p>
                <h1 className="font-display text-2xl font-bold text-slate-900">
                  {lang === 'hi' ? 'लोकेशन पुष्टि करें और भेजें' : 'Confirm pin & send SOS'}
                </h1>
              </div>
              <button
                type="button"
                onClick={() => setSosStep('problem')}
                className="text-sm font-semibold text-slate-600 underline"
              >
                {lang === 'hi' ? 'बदलें' : 'Change'}
              </button>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-600 tabular-nums">
                  Pin: {pin.lat.toFixed(4)}, {pin.lng.toFixed(4)}
                </span>
                <button
                  type="button"
                  onClick={captureGps}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 px-3 text-xs font-bold text-slate-800 hover:bg-slate-50"
                >
                  <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{copy.captureGps}</span>
                </button>
              </div>
              <HighwayMap
                driverLocation={pin}
                interactivePin
                onPinChange={setPin}
                driverLabel={lang === 'hi' ? 'पिन ड्रैग करें' : 'Drag pin'}
                heightClass="h-56"
              />
            </div>

            <div>
              <label htmlFor="sos-landmark" className="block text-sm font-semibold text-slate-800">
                {copy.landmark}
              </label>
              <input
                id="sos-landmark"
                type="text"
                required
                minLength={2}
                value={landmark}
                onChange={(e) => setLandmark(e.target.value)}
                className="mt-1.5 min-h-[48px] w-full rounded-xl border border-slate-300 px-3.5 text-base"
              />
            </div>

            <div>
              <label htmlFor="sos-notes" className="block text-sm font-semibold text-slate-800">
                {lang === 'hi' ? 'अतिरिक्त जानकारी (वैकल्पिक)' : 'Extra details (optional)'}
              </label>
              <input
                id="sos-notes"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={lang === 'hi' ? 'जैसे: पिछला बायाँ टायर फट गया' : 'e.g., Rear left dual tyre burst'}
                className="mt-1.5 min-h-[48px] w-full rounded-xl border border-slate-300 px-3.5 text-base"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex min-h-[48px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-slate-300 bg-slate-50 px-3 text-sm font-semibold text-slate-800 hover:bg-slate-100">
                <span>{photoMedia ? photoMedia.fileName : (lang === 'hi' ? 'फ़ोटो जोड़ें (वैकल्पिक)' : 'Attach photo (optional)')}</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handlePhotoChange}
                  className="hidden"
                />
              </label>
              <button
                type="button"
                onClick={() => void toggleVoiceNote()}
                className={`inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border px-3 text-sm font-semibold ${
                  recording
                    ? 'border-red-600 bg-red-600 text-white'
                    : voiceMedia
                    ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                    : 'border-slate-300 bg-slate-50 text-slate-800'
                }`}
              >
                {recording ? <Square className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                <span>
                  {recording
                    ? lang === 'hi'
                      ? 'रिकॉर्डिंग रोकें'
                      : 'Stop recording'
                    : voiceMedia
                    ? lang === 'hi'
                      ? 'वॉइस नोट तैयार है'
                      : 'Voice note attached'
                    : lang === 'hi'
                    ? 'वॉइस नोट रिकॉर्ड करें'
                    : 'Record voice note'}
                </span>
              </button>
            </div>

            <div className="flex flex-wrap gap-3">
              <button
                type="submit"
                disabled={jobBusy}
                className="min-h-[54px] flex-1 rounded-xl bg-[#B91C1C] px-6 text-base font-bold text-white hover:bg-red-800 disabled:opacity-50"
              >
                {jobBusy
                  ? copy.loading
                  : lang === 'hi'
                  ? 'अभी SOS भेजें'
                  : 'Send SOS Now'}
              </button>
              <a
                href={buildSmsFallbackHref({
                  problemType: selectedProblem,
                  landmark,
                  location: pin,
                  vehicleRegNo: profile.vehicleRegNo,
                })}
                className="inline-flex min-h-[54px] items-center justify-center rounded-xl border border-slate-300 px-5 text-sm font-bold text-slate-900"
              >
                {copy.sendSms}
              </a>
            </div>
          </form>
        )}
      </section>

      <aside className="space-y-6 lg:col-span-4">
        <div className="rounded-2xl bg-white p-6 border border-slate-200 space-y-4">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-5 w-5 text-emerald-700 shrink-0" aria-hidden="true" />
            <h2 className="font-display text-lg font-bold text-slate-900">
              {copy.driverSafetyCard}
            </h2>
          </div>

          <dl className="divide-y divide-slate-100 text-sm">
            <div className="flex justify-between gap-4 py-3">
              <dt className="text-slate-500">{copy.vehicleLabel}</dt>
              <dd className="font-semibold text-slate-900 text-right tabular-nums">
                {profile.vehicleType}
                {profile.vehicleRegNo ? ` · ${profile.vehicleRegNo}` : ''}
              </dd>
            </div>
            <div className="flex justify-between gap-4 py-3">
              <dt className="text-slate-500">{copy.emergencyContactLabel}</dt>
              <dd className="font-semibold text-slate-900 text-right tabular-nums">
                {profile.emergencyContactPhone
                  ? `${profile.emergencyContactName ? `${profile.emergencyContactName} · ` : ''}${formatPhoneDisplay(profile.emergencyContactPhone)}`
                  : copy.notSet}
              </dd>
            </div>
            <div className="flex justify-between gap-4 py-3">
              <dt className="text-slate-500">DPDP</dt>
              <dd className="font-semibold text-emerald-800 tabular-nums">
                {consents.length} {lang === 'hi' ? 'सक्रिय' : 'active'}
              </dd>
            </div>
          </dl>

          <button
            type="button"
            onClick={() => onSwitchTab('profile')}
            className="min-h-[48px] w-full rounded-xl border border-slate-300 text-sm font-semibold text-slate-900 hover:bg-slate-50"
          >
            {copy.editProfile}
          </button>
        </div>

        <div className="rounded-2xl bg-white p-6 border border-slate-200 space-y-3">
          <h2 className="font-display text-lg font-bold text-slate-900">
            {lang === 'hi' ? '24/7 आपातकालीन कॉल' : '24/7 Helplines'}
          </h2>
          <a
            href="tel:112"
            className="flex min-h-[48px] items-center justify-between rounded-xl bg-slate-900 px-4 text-sm font-bold text-white"
          >
            <span>{copy.emergency}</span>
            <span className="font-mono tabular-nums">112</span>
          </a>
          <a
            href="tel:1033"
            className="flex min-h-[48px] items-center justify-between rounded-xl bg-[#B91C1C] px-4 text-sm font-bold text-white"
          >
            <span>{copy.highwayHelpline}</span>
            <span className="font-mono tabular-nums">1033</span>
          </a>
        </div>
      </aside>
    </div>
  );
}
