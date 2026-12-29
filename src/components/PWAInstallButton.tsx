import { useState } from 'react';
import { Download, X } from 'lucide-react';
import { usePWAInstall } from '../lib/usePWAInstall.ts';
import type { Language } from '../shared/types.ts';
import { t } from '../shared/i18n.ts';

interface Props {
  lang: Language;
}

export function PWAInstallButton({ lang }: Props) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIosGuide, setShowIosGuide] = useState(false);
  const copy = t(lang);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-900 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0"
      >
        <Download className="h-4 w-4" aria-hidden="true" />
        <span>{copy.installApp}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIosGuide(true)}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-900 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0"
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          <span>{copy.installApp}</span>
        </button>

        {showIosGuide && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="ios-install-title"
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          >
            <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl">
              <div className="flex items-start justify-between gap-4">
                <h2 id="ios-install-title" className="text-lg font-bold text-slate-900">
                  {copy.installIosTitle}
                </h2>
                <button
                  type="button"
                  onClick={() => setShowIosGuide(false)}
                  aria-label={copy.close}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
              <ol className="mt-4 space-y-2 text-sm text-slate-700 list-decimal list-inside">
                <li>{copy.installIosStep1}</li>
                <li>{copy.installIosStep2}</li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIosGuide(false)}
                className="mt-6 min-h-[48px] w-full rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white hover:bg-slate-800"
              >
                {copy.close}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
