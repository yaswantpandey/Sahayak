import { useEffect, useState } from 'react';
import { PhoneCall, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api.ts';
import type { Language, ShareTrackPayload } from '../shared/types.ts';
import { JOB_STATUS_LABELS, PROBLEM_LABELS } from '../shared/i18n.ts';
import { HighwayMap } from './HighwayMap.tsx';

interface Props {
  token: string;
  lang: Language;
  onExit: () => void;
}

export function ShareTrackView({ token, lang, onExit }: Props) {
  const [data, setData] = useState<ShareTrackPayload | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    const poll = () => {
      void api
        .getPublicShareTrack(token)
        .then((res) => {
          if (active) {
            setData(res);
            setError(false);
          }
        })
        .catch(() => {
          if (active) setError(true);
        });
    };
    poll();
    const timer = window.setInterval(poll, 6000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [token]);

  return (
    <main className="mx-auto max-w-3xl px-4 py-8 space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-2 text-emerald-800">
          <ShieldCheck className="h-5 w-5" aria-hidden="true" />
          <span className="text-sm font-bold">
            {lang === 'hi' ? 'सहायक लाइव सुरक्षा लिंक' : 'Sahayak Live Safety Track'}
          </span>
        </div>
        <button
          type="button"
          onClick={onExit}
          className="text-xs font-semibold text-slate-600 underline"
        >
          {lang === 'hi' ? 'लॉगिन पेज' : 'Open App'}
        </button>
      </div>

      {error || !data ? (
        <div className="rounded-2xl bg-white p-8 border border-slate-200 text-center space-y-3">
          <h1 className="font-display text-2xl font-bold text-slate-900">
            {error
              ? lang === 'hi'
                ? 'यह लाइव लिंक समाप्त या बंद हो चुका है'
                : 'This tracking link has ended'
              : lang === 'hi'
              ? 'लोड हो रहा है...'
              : 'Loading live position...'}
          </h1>
          <p className="text-sm text-slate-600">
            {lang === 'hi'
              ? 'DPDP सुरक्षा नियम के अनुसार काम पूरा होने पर लोकेशन साझाकरण तुरंत बंद हो जाता है।'
              : 'Under DPDP privacy rules, live location sharing stops automatically when the job finishes or is revoked.'}
          </p>
        </div>
      ) : (
        <section className="rounded-2xl bg-white p-6 border border-slate-200 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-slate-500">
                {PROBLEM_LABELS[data.problemType][lang]} · {data.vehicleType} · {data.driverFirstName}
              </p>
              <h1 className="mt-1 font-display text-2xl font-bold text-slate-900">
                {JOB_STATUS_LABELS[data.status][lang]}
              </h1>
              <p className="text-sm text-slate-600">{data.landmark}</p>
            </div>
            {data.etaMinutes !== null && (
              <div className="rounded-xl bg-slate-900 px-4 py-2 text-white text-right">
                <p className="text-[11px] text-slate-300">ETA</p>
                <p className="font-display text-2xl font-bold tabular-nums">
                  {data.etaMinutes} min
                </p>
              </div>
            )}
          </div>

          <HighwayMap
            driverLocation={data.driverLocation}
            mechanicLocation={data.mechanicLocation}
            driverLabel={data.driverFirstName}
            mechanicLabel={data.mechanicShopName || data.mechanicFirstName || 'Mechanic'}
            heightClass="h-72"
          />

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 text-xs text-slate-600">
            <span>
              {data.mechanicShopName
                ? `${lang === 'hi' ? 'असाइन मैकेनिक' : 'Assigned'}: ${data.mechanicShopName}`
                : lang === 'hi'
                ? 'नज़दीकी मैकेनिक खोजा जा रहा है'
                : 'Matching nearby verified mechanic'}
            </span>
            <a
              href="tel:1033"
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#B91C1C] px-3 font-bold text-white"
            >
              <PhoneCall className="h-3.5 w-3.5" aria-hidden="true" />
              1033
            </a>
          </div>
        </section>
      )}
    </main>
  );
}
