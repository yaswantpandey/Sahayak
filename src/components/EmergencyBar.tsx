import { Phone, MessageSquare, WifiOff } from 'lucide-react';
import type { Language } from '../shared/types.ts';
import { t } from '../shared/i18n.ts';
import { useOnlineStatus } from '../lib/usePWAInstall.ts';

interface Props {
  lang: Language;
  onToggleLang: () => void;
}

export function EmergencyBar({ lang, onToggleLang }: Props) {
  const copy = t(lang);
  const isOnline = useOnlineStatus();

  return (
    <div className="sticky top-0 z-40">
      <div className="bg-[#0F172A] text-white">
        <div className="mx-auto flex h-10 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-4 text-xs sm:text-sm font-medium min-w-0">
            <a
              href="tel:112"
              className="inline-flex min-h-[36px] items-center gap-1.5 text-white hover:text-red-200 transition-colors whitespace-nowrap shrink-0 tabular-nums"
              aria-label={`${copy.emergency} 112`}
            >
              <Phone className="h-3.5 w-3.5 text-red-400" aria-hidden="true" />
              <span className="font-semibold">112</span>
              <span className="hidden sm:inline text-slate-300 font-normal">
                {copy.emergency}
              </span>
            </a>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <a
              href="tel:1033"
              className="inline-flex min-h-[36px] items-center gap-1.5 text-white hover:text-amber-200 transition-colors whitespace-nowrap shrink-0 tabular-nums"
              aria-label={`${copy.highwayHelpline} 1033`}
            >
              <Phone className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
              <span className="font-semibold">1033</span>
              <span className="hidden sm:inline text-slate-300 font-normal">
                {copy.highwayHelpline}
              </span>
            </a>
          </div>

          <button
            type="button"
            onClick={onToggleLang}
            className="inline-flex min-h-[32px] items-center rounded-md border border-slate-600 px-2.5 text-xs font-semibold tracking-wide text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
            aria-label={lang === 'en' ? 'Switch language to Hindi' : 'भाषा अंग्रेज़ी में बदलें'}
          >
            {lang === 'en' ? 'हिंदी' : 'EN'}
          </button>
        </div>
      </div>

      {!isOnline && (
        <div
          role="alert"
          className="bg-amber-100 border-b border-amber-300 text-amber-950"
        >
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-2 sm:px-6 text-xs sm:text-sm font-medium">
            <div className="flex items-center gap-2">
              <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{copy.offlineBanner}</span>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <a
                href="tel:1033"
                className="underline font-semibold whitespace-nowrap"
              >
                1033
              </a>
              <a
                href="sms:1033?body=Truck%20breakdown%20assistance%20needed"
                className="inline-flex items-center gap-1 underline font-semibold whitespace-nowrap"
              >
                <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{copy.sendSms}</span>
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
