import { useState } from 'react';
import { Download, Trash2 } from 'lucide-react';
import { api } from '../lib/api.ts';
import type { ConsentRecord, Language } from '../shared/types.ts';
import { CONSENT_COPY, t } from '../shared/i18n.ts';

interface Props {
  lang: Language;
  consents: ConsentRecord[];
  onDeleted: () => void;
}

export function DpdpPanel({ lang, consents, onDeleted }: Props) {
  const copy = t(lang);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const handleExport = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const data = await api.exportMyData();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'sahayak-my-data.json';
      a.click();
      URL.revokeObjectURL(url);
      setNotice(lang === 'hi' ? 'डेटा डाउनलोड शुरू हुआ।' : 'Data export downloaded.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    setBusy(true);
    try {
      await api.deleteMyAccount();
      onDeleted();
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-2xl bg-white p-6 border border-slate-200 space-y-5">
      <h2 className="font-display text-lg font-bold text-slate-900">{copy.dpdpSection}</h2>

      {consents.length > 0 && (
        <ul className="divide-y divide-slate-100 text-sm">
          {consents.map((record) => {
            const label = CONSENT_COPY[record.purpose];
            return (
              <li key={record.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <span className="font-medium text-slate-800">
                  {lang === 'hi' ? label.titleHi : label.titleEn}
                </span>
                <span className="text-xs text-slate-500 tabular-nums">
                  v{record.policyVersion} · {new Date(record.grantedAt).toLocaleDateString()}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {notice && (
        <p role="status" className="text-sm font-medium text-emerald-800">
          {notice}
        </p>
      )}

      <div className="flex flex-wrap gap-3 pt-1">
        <button
          type="button"
          onClick={() => void handleExport()}
          disabled={busy}
          className="inline-flex min-h-[48px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-900 hover:bg-slate-50"
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          <span>{copy.dpdpExport}</span>
        </button>
        <button
          type="button"
          onClick={() => setConfirmOpen(true)}
          disabled={busy}
          className="inline-flex min-h-[48px] items-center gap-2 rounded-xl border border-red-300 bg-white px-4 text-sm font-semibold text-red-800 hover:bg-red-50"
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
          <span>{copy.dpdpDelete}</span>
        </button>
      </div>

      {confirmOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl space-y-4">
            <h3 className="font-display text-lg font-bold text-slate-900">{copy.dpdpDelete}</h3>
            <p className="text-sm text-slate-600">{copy.dpdpDeleteConfirm}</p>
            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                className="min-h-[48px] flex-1 rounded-xl border border-slate-300 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                {copy.cancel}
              </button>
              <button
                type="button"
                onClick={() => void handleDelete()}
                disabled={busy}
                className="min-h-[48px] flex-1 rounded-xl bg-[#B91C1C] text-sm font-bold text-white hover:bg-red-800"
              >
                {copy.confirmDelete}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
