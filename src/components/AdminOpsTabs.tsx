import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { api, ApiError } from '../lib/api.ts';
import type {
  AdminMechanicQueueItem,
  JobDispute,
  Language,
  ServiceJob,
} from '../shared/types.ts';
import { formatInr } from '../shared/jobs.ts';
import { JOB_STATUS_LABELS, PROBLEM_LABELS } from '../shared/i18n.ts';
import { HighwayMap } from './HighwayMap.tsx';

interface DispatchProps {
  lang: Language;
  verifiedMechanics: AdminMechanicQueueItem[];
  onRefreshAnalytics: () => void;
}

export function AdminDispatchTab({ lang, verifiedMechanics, onRefreshAnalytics }: DispatchProps) {
  const [jobs, setJobs] = useState<ServiceJob[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [assignee, setAssignee] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const loadJobs = async () => {
    const res = await api.getAdminJobs();
    setJobs(res.jobs);
    setSelectedId((prev) =>
      res.jobs.some((j) => j.id === prev) ? prev : res.jobs[0]?.id ?? null
    );
  };

  useEffect(() => {
    void loadJobs();
  }, []);

  const selected = jobs.find((j) => j.id === selectedId) ?? null;

  const handleAssign = async () => {
    if (!selected || !assignee) return;
    setMsg(null);
    try {
      await api.adminAssignJob(selected.id, assignee);
      setMsg({
        kind: 'ok',
        text: lang === 'hi' ? 'मैकेनिक असाइन हो गया।' : 'Mechanic assigned successfully.',
      });
      await loadJobs();
      onRefreshAnalytics();
    } catch (err) {
      setMsg({
        kind: 'err',
        text: err instanceof ApiError ? err.getMessage(lang) : 'Assign failed.',
      });
    }
  };

  return (
    <div className="space-y-4">
      {msg && (
        <p
          role={msg.kind === 'err' ? 'alert' : 'status'}
          className={`rounded-xl px-4 py-3 text-sm font-medium border ${
            msg.kind === 'err'
              ? 'bg-red-50 text-red-900 border-red-200'
              : 'bg-emerald-50 text-emerald-900 border-emerald-200'
          }`}
        >
          {msg.text}
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-12 lg:items-start">
        <div className="space-y-2 lg:col-span-5">
          {jobs.length === 0 ? (
            <div className="rounded-2xl bg-white p-8 border border-slate-200 text-center text-sm text-slate-500">
              {lang === 'hi' ? 'अभी कोई जॉब नहीं।' : 'No jobs yet.'}
            </div>
          ) : (
            jobs.map((job) => (
              <button
                key={job.id}
                type="button"
                onClick={() => setSelectedId(job.id)}
                className={`w-full rounded-2xl border p-4 text-left ${
                  job.id === selectedId
                    ? 'border-slate-900 bg-white shadow-sm'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-bold text-slate-900 truncate">
                      {PROBLEM_LABELS[job.problemType][lang]} · {job.driverName}
                    </p>
                    <p className="text-xs text-slate-600 truncate">{job.landmark}</p>
                  </div>
                  <span
                    className={`text-xs font-bold whitespace-nowrap ${
                      job.escalatedToAdmin ? 'text-red-700' : 'text-slate-700'
                    }`}
                  >
                    {job.escalatedToAdmin
                      ? lang === 'hi'
                        ? 'एस्केलेटेड'
                        : 'Escalated'
                      : JOB_STATUS_LABELS[job.status][lang]}
                  </span>
                </div>
                <p className="mt-2 text-xs text-slate-500 tabular-nums">
                  {job.id} · {job.searchRadiusKm} km ·{' '}
                  {job.quote ? formatInr(job.quote.totalInr) : 'No quote'}
                </p>
              </button>
            ))
          )}
        </div>

        <section className="rounded-2xl bg-white p-6 border border-slate-200 lg:col-span-7 space-y-4">
          {!selected ? (
            <p className="py-12 text-center text-sm text-slate-500">
              {lang === 'hi' ? 'विवरण देखने के लिए जॉब चुनें।' : 'Select a job to inspect dispatch.'}
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-xl font-bold text-slate-900">
                    {PROBLEM_LABELS[selected.problemType][lang]} · {selected.vehicleType}
                  </h2>
                  <p className="text-sm text-slate-600">{selected.landmark}</p>
                </div>
                <span className="font-mono text-xs font-bold text-slate-700">
                  {JOB_STATUS_LABELS[selected.status][lang]}
                </span>
              </div>

              {selected.escalatedToAdmin && (
                <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-900">
                  <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
                  <span>{selected.escalatedReason}</span>
                </div>
              )}

              <HighwayMap
                driverLocation={selected.driverLocation}
                mechanicLocation={selected.mechanicLocation}
                searchRadiusKm={selected.status === 'requested' ? selected.searchRadiusKm : null}
                driverLabel={selected.driverName}
                mechanicLabel={selected.mechanicShopName || 'Mechanic'}
                heightClass="h-60"
              />

              {selected.status === 'requested' && (
                <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-4">
                  <select
                    value={assignee}
                    onChange={(e) => setAssignee(e.target.value)}
                    className="min-h-[44px] flex-1 rounded-xl border border-slate-300 bg-white px-3 text-sm"
                  >
                    <option value="">
                      {lang === 'hi' ? 'सत्यापित मैकेनिक चुनें' : 'Choose verified mechanic...'}
                    </option>
                    {verifiedMechanics.map((m) => (
                      <option key={m.user.id} value={m.user.id}>
                        {m.profile.shopName || m.user.name} ({m.profile.highwayCorridor})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!assignee}
                    onClick={() => void handleAssign()}
                    className="min-h-[44px] rounded-xl bg-emerald-700 px-5 text-sm font-bold text-white disabled:opacity-50"
                  >
                    {lang === 'hi' ? 'असाइन करें' : 'Assign'}
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}

interface DisputesProps {
  lang: Language;
  onRefreshAnalytics: () => void;
}

export function AdminDisputesTab({ lang, onRefreshAnalytics }: DisputesProps) {
  const [items, setItems] = useState<Array<{ job: ServiceJob; dispute: JobDispute }>>([]);
  const [notesByJob, setNotesByJob] = useState<Record<string, string>>({});

  const loadDisputes = async () => {
    const res = await api.getAdminDisputes();
    setItems(res.disputes);
  };

  useEffect(() => {
    void loadDisputes();
  }, []);

  const handleResolve = async (jobId: string) => {
    const note = (notesByJob[jobId] ?? '').trim();
    if (note.length < 5) return;
    await api.resolveAdminDispute(jobId, note);
    await loadDisputes();
    onRefreshAnalytics();
  };

  return (
    <div className="space-y-4">
      {items.length === 0 ? (
        <div className="rounded-2xl bg-white p-10 border border-slate-200 text-center text-sm text-slate-500">
          {lang === 'hi' ? 'कोई शिकायत दर्ज नहीं है।' : 'No disputes reported.'}
        </div>
      ) : (
        items.map(({ job, dispute }) => (
          <article key={dispute.id} className="rounded-2xl bg-white p-5 border border-slate-200 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-bold text-slate-900">
                  {job.id} · {PROBLEM_LABELS[job.problemType][lang]} · {job.landmark}
                </p>
                <p className="text-xs text-slate-500">
                  {lang === 'hi' ? 'शिकायतकर्ता' : 'Raised by'}: {dispute.raisedByName} ({dispute.raisedByRole})
                </p>
              </div>
              <span
                className={`text-xs font-bold uppercase ${
                  dispute.status === 'resolved' ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {dispute.status}
              </span>
            </div>
            <p className="text-sm text-slate-800">{dispute.reason}</p>
            {dispute.status === 'resolved' ? (
              <p className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-800">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                {dispute.resolutionNotes}
              </p>
            ) : (
              <div className="flex flex-wrap gap-2 pt-2">
                <input
                  type="text"
                  value={notesByJob[job.id] ?? ''}
                  onChange={(e) =>
                    setNotesByJob((prev) => ({ ...prev, [job.id]: e.target.value }))
                  }
                  placeholder={lang === 'hi' ? 'समाधान टिप्पणी लिखें...' : 'Resolution notes...'}
                  className="min-h-[44px] flex-1 rounded-xl border border-slate-300 px-3 text-sm"
                />
                <button
                  type="button"
                  onClick={() => void handleResolve(job.id)}
                  className="min-h-[44px] rounded-xl bg-slate-900 px-5 text-sm font-bold text-white"
                >
                  {lang === 'hi' ? 'समाधान दर्ज करें' : 'Resolve'}
                </button>
              </div>
            )}
          </article>
        ))
      )}
    </div>
  );
}
