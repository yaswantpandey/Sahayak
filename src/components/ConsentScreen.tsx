import { useState, type FormEvent } from 'react';
import { ShieldCheck } from 'lucide-react';
import { api, ApiError } from '../lib/api.ts';
import type { AuthSessionPayload, ConsentPurpose, Language, UserRole } from '../shared/types.ts';
import { CONSENT_COPY, t } from '../shared/i18n.ts';

interface Props {
  lang: Language;
  role: UserRole;
  onAccepted: (hydrated: Omit<AuthSessionPayload, 'token' | 'expiresAt'>) => void;
  onSignOut: () => void;
}

export function ConsentScreen({ lang, role, onAccepted, onSignOut }: Props) {
  const copy = t(lang);
  const items: { purpose: ConsentPurpose; required: boolean }[] =
    role === 'mechanic'
      ? [
          { purpose: 'terms_service', required: true },
          { purpose: 'location_active_job', required: true },
          { purpose: 'kyc_verification', required: true },
          { purpose: 'notifications', required: false },
        ]
      : [
          { purpose: 'terms_service', required: true },
          { purpose: 'location_active_job', required: true },
          { purpose: 'notifications', required: false },
        ];

  const [checked, setChecked] = useState<Record<ConsentPurpose, boolean>>({
    terms_service: false,
    location_active_job: false,
    kyc_verification: false,
    notifications: false,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const allRequiredChecked = items.every((item) => !item.required || checked[item.purpose]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!allRequiredChecked) return;
    setBusy(true);
    setError(null);
    try {
      const selected = items.filter((i) => checked[i.purpose]).map((i) => i.purpose);
      const hydrated = await api.submitConsents(selected);
      onAccepted(hydrated);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.getMessage(lang)
          : lang === 'hi'
          ? 'सहेजने में समस्या हुई।'
          : 'Unable to save consent.'
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto max-w-2xl px-4 py-8 sm:py-12">
      <div className="rounded-2xl bg-white p-6 sm:p-8 shadow-sm border border-slate-200">
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-50 text-emerald-800 shrink-0">
            <ShieldCheck className="h-6 w-6" aria-hidden="true" />
          </div>
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900">
              {copy.consentTitle}
            </h1>
            <p className="text-sm text-slate-600">{copy.consentSubtitle}</p>
          </div>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-6 space-y-4">
          {items.map(({ purpose, required }) => {
            const text = CONSENT_COPY[purpose];
            return (
              <label
                key={purpose}
                className="flex min-h-[56px] cursor-pointer items-start gap-3 rounded-xl border border-slate-200 p-4 transition-colors hover:bg-slate-50 has-[:checked]:border-slate-900 has-[:checked]:bg-slate-50"
              >
                <input
                  type="checkbox"
                  checked={checked[purpose]}
                  onChange={(e) =>
                    setChecked((prev) => ({ ...prev, [purpose]: e.target.checked }))
                  }
                  className="mt-1 h-5 w-5 shrink-0 accent-slate-900"
                />
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm sm:text-base font-semibold text-slate-900">
                      {lang === 'hi' ? text.titleHi : text.titleEn}
                    </span>
                    <span className="text-xs text-slate-500">
                      · {required ? copy.requiredTag : copy.optionalTag}
                    </span>
                  </div>
                  <p className="text-sm text-slate-600 leading-relaxed">
                    {lang === 'hi' ? text.descHi : text.descEn}
                  </p>
                </div>
              </label>
            );
          })}

          {error && (
            <p
              role="alert"
              className="rounded-xl bg-red-50 px-4 py-3 text-sm font-medium text-red-900 border border-red-200"
            >
              {error}
            </p>
          )}

          <div className="flex flex-col-reverse sm:flex-row gap-3 pt-2">
            <button
              type="button"
              onClick={onSignOut}
              className="min-h-[48px] rounded-xl border border-slate-300 px-5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              {copy.signOut}
            </button>
            <button
              type="submit"
              disabled={!allRequiredChecked || busy}
              className="min-h-[52px] flex-1 rounded-xl bg-slate-900 px-6 text-base font-bold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? copy.loading : copy.acceptContinue}
            </button>
          </div>
        </form>
      </div>
    </main>
  );
}
