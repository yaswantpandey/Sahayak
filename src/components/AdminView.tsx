import { useEffect, useState } from 'react';
import { CheckCircle2, FileText, MapPin, XCircle } from 'lucide-react';
import { api, ApiError } from '../lib/api.ts';
import type {
  AdminAnalytics,
  AdminMechanicQueueItem,
  AuditLogEntry,
  Language,
} from '../shared/types.ts';
import {
  KYC_DOC_LABELS,
  KYC_STATUS_LABELS,
  PROBLEM_LABELS,
  t,
} from '../shared/i18n.ts';
import { formatPhoneDisplay } from '../shared/validation.ts';
import { formatInr } from '../shared/jobs.ts';
import { AdminDispatchTab, AdminDisputesTab } from './AdminOpsTabs.tsx';

interface Props {
  lang: Language;
  tab: 'kyc' | 'dispatch' | 'disputes' | 'audit';
}

export function AdminView({ lang, tab }: Props) {
  const copy = t(lang);
  const [filter, setFilter] = useState<'pending_verification' | 'all' | 'verified' | 'rejected'>(
    'pending_verification'
  );
  const [items, setItems] = useState<AdminMechanicQueueItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [analytics, setAnalytics] = useState<AdminAnalytics | null>(null);
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [previewUrls, setPreviewUrls] = useState<Record<string, string>>({});

  const loadData = async (nextFilter = filter) => {
    setError(null);
    try {
      const [mechRes, statsRes, auditRes] = await Promise.all([
        api.getAdminMechanics(nextFilter),
        api.getAdminAnalytics(),
        api.getAdminAuditLogs(),
      ]);
      setItems(mechRes.items);
      setAnalytics(statsRes);
      setLogs(auditRes.logs);
      setSelectedId((prev) =>
        mechRes.items.some((i) => i.user.id === prev) ? prev : mechRes.items[0]?.user.id ?? null
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.getMessage(lang) : 'Failed to load admin console.');
    }
  };

  useEffect(() => {
    void loadData(tab === 'dispatch' ? 'verified' : filter);
  }, [filter, tab]);

  const selected = items.find((i) => i.user.id === selectedId) ?? null;

  useEffect(() => {
    if (!selected) return;
    let active = true;
    const loadPreviews = async () => {
      for (const doc of selected.documents) {
        if (doc.hasPreview && !previewUrls[doc.id]) {
          const url = await api.fetchDocumentPreviewUrl(doc.id);
          if (url && active) {
            setPreviewUrls((prev) => ({ ...prev, [doc.id]: url }));
          }
        }
      }
    };
    void loadPreviews();
    return () => {
      active = false;
    };
  }, [selected?.user.id]);

  const handleReview = async (decision: 'verified' | 'rejected') => {
    if (!selected) return;
    setBusy(true);
    setError(null);
    try {
      await api.reviewMechanicKyc(selected.user.id, decision, rejectReason);
      setRejectOpen(false);
      setRejectReason('');
      await loadData(filter);
    } catch (err) {
      setError(err instanceof ApiError ? err.getMessage(lang) : 'Action failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <header>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900">
          {copy.adminTitle}
        </h1>
        <p className="mt-1 text-sm text-slate-600">{copy.adminSubtitle}</p>
      </header>

      {/* Unboxed tabular KPI strip */}
      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4 border-y border-slate-200 py-4 bg-white rounded-2xl px-6 border">
        <div>
          <p className="text-xs font-medium text-slate-500">
            {lang === 'hi' ? 'सक्रिय SOS' : 'Active Jobs'}
          </p>
          <p className="mt-1 font-display text-3xl font-bold text-slate-900 tabular-nums">
            {analytics?.activeJobs ?? '–'}
          </p>
        </div>
        <div>
          <p className="text-xs font-medium text-slate-500">{copy.kpiPending}</p>
          <p className="mt-1 font-display text-3xl font-bold text-amber-700 tabular-nums">
            {analytics?.pendingKycCount ?? '–'}
          </p>
        </div>
        <div>
          <p className="text-xs font-medium text-slate-500">
            {lang === 'hi' ? 'खुली शिकायतें' : 'Open Disputes'}
          </p>
          <p className="mt-1 font-display text-3xl font-bold text-[#B91C1C] tabular-nums">
            {analytics?.openDisputes ?? '–'}
          </p>
        </div>
        <div>
          <p className="text-xs font-medium text-slate-500">
            {lang === 'hi' ? 'पूर्ण राजस्व' : 'Completed Revenue'}
          </p>
          <p className="mt-1 font-display text-3xl font-bold text-emerald-700 tabular-nums">
            {analytics ? formatInr(analytics.completedRevenueInr) : '–'}
          </p>
        </div>
      </section>

      {error && (
        <p
          role="alert"
          className="rounded-xl bg-red-50 px-4 py-3 text-sm font-medium text-red-900 border border-red-200"
        >
          {error}
        </p>
      )}

      {tab === 'dispatch' ? (
        <AdminDispatchTab
          lang={lang}
          verifiedMechanics={items.filter((i) => i.profile.kycStatus === 'verified')}
          onRefreshAnalytics={() => void loadData(filter)}
        />
      ) : tab === 'disputes' ? (
        <AdminDisputesTab
          lang={lang}
          onRefreshAnalytics={() => void loadData(filter)}
        />
      ) : tab === 'audit' ? (
        <section className="overflow-x-auto rounded-2xl bg-white border border-slate-200">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
              <tr>
                <th className="px-4 py-3">{lang === 'hi' ? 'समय' : 'Time'}</th>
                <th className="px-4 py-3">{lang === 'hi' ? 'उपयोगकर्ता' : 'Actor'}</th>
                <th className="px-4 py-3">{lang === 'hi' ? 'कार्रवाई' : 'Action'}</th>
                <th className="px-4 py-3">{lang === 'hi' ? 'विवरण' : 'Summary'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-slate-500">
                    {copy.auditEmpty}
                  </td>
                </tr>
              ) : (
                logs.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50/60">
                    <td className="px-4 py-3 font-mono text-xs text-slate-500 whitespace-nowrap tabular-nums">
                      {new Date(entry.createdAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-900 whitespace-nowrap">
                      {entry.actorName}
                      {entry.actorRole ? (
                        <span className="text-slate-400 font-normal"> · {entry.actorRole}</span>
                      ) : null}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap">
                      {entry.action}
                    </td>
                    <td className="px-4 py-3 text-slate-700">{entry.summary}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-200/70 p-1 w-fit">
            {(
              [
                { id: 'pending_verification', label: copy.filterPending },
                { id: 'all', label: copy.filterAll },
                { id: 'verified', label: copy.filterVerified },
                { id: 'rejected', label: copy.filterRejected },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setFilter(opt.id);
                  setRejectOpen(false);
                }}
                className={`min-h-[40px] rounded-lg px-4 text-sm font-semibold transition-colors whitespace-nowrap ${
                  filter === opt.id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-700 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="grid gap-6 lg:grid-cols-12 lg:items-start">
            <div className="space-y-2 lg:col-span-5">
              {items.length === 0 ? (
                <div className="rounded-2xl bg-white p-8 border border-slate-200 text-center text-sm text-slate-500">
                  {copy.noQueueItems}
                </div>
              ) : (
                items.map((item) => {
                  const active = item.user.id === selectedId;
                  return (
                    <button
                      key={item.user.id}
                      type="button"
                      onClick={() => {
                        setSelectedId(item.user.id);
                        setRejectOpen(false);
                        setRejectReason('');
                      }}
                      className={`w-full rounded-2xl border p-4 text-left transition-colors ${
                        active
                          ? 'border-slate-900 bg-white shadow-sm'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 truncate">
                            {item.user.name || formatPhoneDisplay(item.user.phoneE164)}
                          </p>
                          <p className="text-sm text-slate-600 truncate">
                            {item.profile.shopName || '—'}
                          </p>
                        </div>
                        <span
                          className={`text-xs font-semibold whitespace-nowrap ${
                            item.profile.kycStatus === 'verified'
                              ? 'text-emerald-800'
                              : item.profile.kycStatus === 'rejected'
                              ? 'text-red-800'
                              : 'text-amber-800'
                          }`}
                        >
                          {KYC_STATUS_LABELS[item.profile.kycStatus][lang]}
                        </span>
                      </div>
                      <p className="mt-2 text-xs text-slate-500 tabular-nums">
                        {item.profile.highwayCorridor} · {item.profile.serviceRadiusKm} km ·{' '}
                        {item.documents.length} {lang === 'hi' ? 'दस्तावेज़' : 'docs'}
                      </p>
                    </button>
                  );
                })
              )}
            </div>

            <section className="rounded-2xl bg-white p-6 border border-slate-200 lg:col-span-7">
              {!selected ? (
                <p className="py-12 text-center text-sm text-slate-500">
                  {copy.selectMechanicHint}
                </p>
              ) : (
                <div className="space-y-6">
                  <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
                    <div>
                      <h2 className="font-display text-xl font-bold text-slate-900">
                        {selected.user.name || formatPhoneDisplay(selected.user.phoneE164)}
                      </h2>
                      <p className="text-sm text-slate-600">
                        {selected.profile.shopName} · {selected.profile.highwayCorridor}
                      </p>
                      <p className="mt-1 inline-flex items-center gap-1.5 text-xs text-slate-500">
                        <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{selected.profile.landmark || '—'}</span>
                      </p>
                    </div>
                    <span className="font-mono text-xs text-slate-600 tabular-nums">
                      {formatPhoneDisplay(selected.user.phoneE164)}
                    </span>
                  </div>

                  <dl className="grid grid-cols-2 gap-4 text-sm">
                    <div>
                      <dt className="text-slate-500">{copy.skills}</dt>
                      <dd className="mt-0.5 font-semibold text-slate-900">
                        {selected.profile.skills.map((s) => PROBLEM_LABELS[s][lang]).join(' · ')}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">{copy.radius}</dt>
                      <dd className="mt-0.5 font-semibold text-slate-900 tabular-nums">
                        {selected.profile.serviceRadiusKm} km
                      </dd>
                    </div>
                  </dl>

                  <div className="space-y-3">
                    <h3 className="text-sm font-bold text-slate-900">{copy.uploadedDocs}</h3>
                    {selected.documents.length === 0 ? (
                      <p className="text-sm text-slate-500">{copy.noDocs}</p>
                    ) : (
                      <div className="grid gap-3 sm:grid-cols-2 sm:items-start">
                        {selected.documents.map((doc) => (
                          <div
                            key={doc.id}
                            className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2"
                          >
                            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                              <FileText className="h-4 w-4 text-slate-500 shrink-0" aria-hidden="true" />
                              <span className="truncate">{KYC_DOC_LABELS[doc.docType][lang]}</span>
                            </div>
                            <p className="text-xs text-slate-600 font-mono tabular-nums">
                              {doc.maskedNumber ? `${copy.maskedId}: ${doc.maskedNumber}` : doc.fileName}
                            </p>
                            {previewUrls[doc.id] ? (
                              <img
                                src={previewUrls[doc.id]}
                                alt={KYC_DOC_LABELS[doc.docType][lang]}
                                className="h-40 w-full rounded-lg object-cover border border-slate-200"
                              />
                            ) : (
                              <div className="flex h-20 items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white px-3 text-center text-xs text-slate-500">
                                {lang === 'hi'
                                  ? 'निजी दस्तावेज़ (केवल अंतिम 4 अंक प्रदर्शित)'
                                  : 'Private document · masked for DPDP compliance'}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {selected.profile.kycStatus !== 'unsubmitted' && (
                    <div className="border-t border-slate-100 pt-4 space-y-4">
                      {!rejectOpen ? (
                        <div className="flex flex-wrap gap-3">
                          {selected.profile.kycStatus !== 'verified' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleReview('verified')}
                              className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-emerald-700 px-5 text-sm font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                            >
                              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                              <span>{copy.approveKyc}</span>
                            </button>
                          )}
                          {selected.profile.kycStatus !== 'rejected' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setRejectOpen(true)}
                              className="inline-flex min-h-[48px] items-center gap-2 rounded-xl border border-red-300 bg-white px-5 text-sm font-bold text-red-800 hover:bg-red-50 disabled:opacity-50"
                            >
                              <XCircle className="h-4 w-4" aria-hidden="true" />
                              <span>{copy.rejectKyc}</span>
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="space-y-3 rounded-xl bg-red-50/70 p-4 border border-red-200">
                          <label
                            htmlFor="reject-reason"
                            className="block text-sm font-semibold text-red-950"
                          >
                            {copy.rejectReasonLabel}
                          </label>
                          <textarea
                            id="reject-reason"
                            rows={2}
                            value={rejectReason}
                            onChange={(e) => setRejectReason(e.target.value)}
                            placeholder={copy.rejectPlaceholder}
                            className="w-full rounded-xl border border-red-300 bg-white p-3 text-sm text-slate-900"
                          />
                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={busy || !rejectReason.trim()}
                              onClick={() => void handleReview('rejected')}
                              className="min-h-[44px] rounded-xl bg-[#B91C1C] px-4 text-sm font-bold text-white hover:bg-red-800 disabled:opacity-50"
                            >
                              {copy.confirmReject}
                            </button>
                            <button
                              type="button"
                              onClick={() => setRejectOpen(false)}
                              className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700"
                            >
                              {copy.cancel}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
