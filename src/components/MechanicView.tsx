import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  FileText,
  MapPin,
  Power,
  Upload,
} from 'lucide-react';
import { api, ApiError } from '../lib/api.ts';
import {
  KYC_DOC_TYPES,
  PROBLEM_TYPES,
  type ConsentRecord,
  type KycDocType,
  type KycDocumentSummary,
  type Language,
  type MechanicProfile,
  type ProblemType,
  type UserAccount,
} from '../shared/types.ts';
import {
  KYC_DOC_LABELS,
  KYC_STATUS_LABELS,
  PROBLEM_LABELS,
  t,
} from '../shared/i18n.ts';
import {
  ALLOWED_UPLOAD_MIME_TYPES,
  MAX_KYC_UPLOAD_BYTES,
  formatPhoneDisplay,
} from '../shared/validation.ts';
import { DpdpPanel } from './DpdpPanel.tsx';
import { MechanicJobsSection } from './MechanicJobsSection.tsx';

interface Props {
  lang: Language;
  tab: 'dashboard' | 'earnings' | 'profile';
  user: UserAccount;
  profile: MechanicProfile;
  documents: KycDocumentSummary[];
  consents: ConsentRecord[];
  onUpdated: (patch: {
    user?: UserAccount;
    profile?: MechanicProfile;
    documents?: KycDocumentSummary[];
  }) => void;
  onDeleted: () => void;
}

export function MechanicView({
  lang,
  tab,
  user,
  profile,
  documents,
  consents,
  onUpdated,
  onDeleted,
}: Props) {
  const copy = t(lang);
  const [name, setName] = useState(user.name);
  const [shopName, setShopName] = useState(profile.shopName);
  const [corridor, setCorridor] = useState(profile.highwayCorridor);
  const [landmark, setLandmark] = useState(profile.landmark);
  const [skills, setSkills] = useState<ProblemType[]>(profile.skills);
  const [radius, setRadius] = useState(profile.serviceRadiusKm);
  const [lat, setLat] = useState(profile.shopLocation ? String(profile.shopLocation.lat) : '');
  const [lng, setLng] = useState(profile.shopLocation ? String(profile.shopLocation.lng) : '');

  const [docType, setDocType] = useState<KycDocType>('gov_id');
  const [idNumber, setIdNumber] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);

  const [busyToggle, setBusyToggle] = useState(false);
  const [busyProfile, setBusyProfile] = useState(false);
  const [busyUpload, setBusyUpload] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [uploadFeedback, setUploadFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [previewUrls, setPreviewUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    let active = true;
    const created: string[] = [];
    const loadPreviews = async () => {
      for (const doc of documents) {
        if (doc.hasPreview && !previewUrls[doc.id]) {
          const url = await api.fetchDocumentPreviewUrl(doc.id);
          if (url && active) {
            created.push(url);
            setPreviewUrls((prev) => ({ ...prev, [doc.id]: url }));
          }
        }
      }
    };
    void loadPreviews();
    return () => {
      active = false;
      for (const u of created) URL.revokeObjectURL(u);
    };
  }, [documents]);

  const toggleSkill = (skill: ProblemType) => {
    setSkills((prev) =>
      prev.includes(skill) ? prev.filter((s) => s !== skill) : [...prev, skill]
    );
  };

  const handleCaptureGps = () => {
    if (!navigator.geolocation) {
      setFeedback({
        kind: 'err',
        text: lang === 'hi' ? 'GPS उपलब्ध नहीं है।' : 'GPS is not supported in this browser.',
      });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(pos.coords.latitude.toFixed(5));
        setLng(pos.coords.longitude.toFixed(5));
      },
      () => {
        setFeedback({
          kind: 'err',
          text:
            lang === 'hi'
              ? 'GPS अनुमति नहीं मिली। निर्देशांक मैन्युअल भरें।'
              : 'GPS permission denied. Enter coordinates manually.',
        });
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const handleToggleOnline = async () => {
    setBusyToggle(true);
    setFeedback(null);
    try {
      const res = await api.setAvailability(!profile.isOnline);
      onUpdated({ profile: res.mechanicProfile });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof ApiError ? err.getMessage(lang) : copy.mechGateMsg,
      });
    } finally {
      setBusyToggle(false);
    }
  };

  const handleSaveShop = async (e: FormEvent) => {
    e.preventDefault();
    setBusyProfile(true);
    setFeedback(null);
    try {
      const parsedLat = Number(lat);
      const parsedLng = Number(lng);
      const shopLocation =
        lat.trim() && lng.trim() && Number.isFinite(parsedLat) && Number.isFinite(parsedLng)
          ? { lat: parsedLat, lng: parsedLng }
          : null;
      const res = await api.saveMechanicProfile({
        shopName,
        highwayCorridor: corridor,
        landmark,
        skills,
        serviceRadiusKm: radius,
        shopLocation,
      });
      onUpdated({ profile: res.mechanicProfile });
      setFeedback({ kind: 'ok', text: copy.saved });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof ApiError ? err.getMessage(lang) : 'Save failed.',
      });
    } finally {
      setBusyProfile(false);
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    setUploadFeedback(null);
    const file = e.target.files?.[0] ?? null;
    if (!file) {
      setSelectedFile(null);
      return;
    }
    if (!(ALLOWED_UPLOAD_MIME_TYPES as readonly string[]).includes(file.type)) {
      setUploadFeedback({
        kind: 'err',
        text:
          lang === 'hi'
            ? 'केवल JPG, PNG, WebP या PDF फ़ाइल मान्य है।'
            : 'Only JPG, PNG, WebP, or PDF files are allowed.',
      });
      e.target.value = '';
      setSelectedFile(null);
      return;
    }
    if (file.size > MAX_KYC_UPLOAD_BYTES) {
      setUploadFeedback({
        kind: 'err',
        text: lang === 'hi' ? 'फ़ाइल 5 MB से छोटी होनी चाहिए।' : 'File must be under 5 MB.',
      });
      e.target.value = '';
      setSelectedFile(null);
      return;
    }
    setSelectedFile(file);
  };

  const handleUpload = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedFile) return;
    setBusyUpload(true);
    setUploadFeedback(null);
    try {
      const buffer = await selectedFile.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      let binary = '';
      for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      const dataBase64 = btoa(binary);
      const res = await api.uploadKycDocument({
        docType,
        idNumber,
        fileName: selectedFile.name,
        mimeType: selectedFile.type,
        dataBase64,
      });
      onUpdated({
        profile: res.mechanicProfile,
        documents: [...documents, res.document],
      });
      setSelectedFile(null);
      setIdNumber('');
      setUploadFeedback({
        kind: 'ok',
        text: lang === 'hi' ? 'दस्तावेज़ अपलोड हो गया।' : 'Document uploaded safely.',
      });
    } catch (err) {
      setUploadFeedback({
        kind: 'err',
        text: err instanceof ApiError ? err.getMessage(lang) : 'Upload failed.',
      });
    } finally {
      setBusyUpload(false);
    }
  };

  const handleSaveName = async (e: FormEvent) => {
    e.preventDefault();
    setBusyProfile(true);
    setFeedback(null);
    try {
      const res = await api.updateMe({ name, lang });
      onUpdated({ user: res.user });
      setFeedback({ kind: 'ok', text: copy.saved });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof ApiError ? err.getMessage(lang) : 'Error',
      });
    } finally {
      setBusyProfile(false);
    }
  };

  if (tab === 'profile') {
    return (
      <div className="mx-auto max-w-4xl space-y-6">
        <header>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900">
            {copy.profile}
          </h1>
          <p className="mt-1 text-sm text-slate-600 font-mono tabular-nums">
            {user.phoneE164 ? formatPhoneDisplay(user.phoneE164) : user.email} · {copy.roleMechanic} ·{' '}
            {KYC_STATUS_LABELS[profile.kycStatus][lang]}
          </p>
        </header>

        <form
          onSubmit={(e) => void handleSaveName(e)}
          className="rounded-2xl bg-white p-6 border border-slate-200 space-y-4"
        >
          <div>
            <label htmlFor="mech-name" className="block text-sm font-semibold text-slate-800">
              {copy.fullName}
            </label>
            <input
              id="mech-name"
              type="text"
              required
              minLength={2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1.5 min-h-[48px] w-full max-w-md rounded-xl border border-slate-300 px-3.5 text-base text-slate-900 focus:border-slate-900"
            />
          </div>
          {feedback && (
            <p
              role={feedback.kind === 'err' ? 'alert' : 'status'}
              className="text-sm font-medium text-emerald-800"
            >
              {feedback.text}
            </p>
          )}
          <button
            type="submit"
            disabled={busyProfile}
            className="min-h-[48px] rounded-xl bg-slate-900 px-6 text-sm font-bold text-white hover:bg-slate-800"
          >
            {busyProfile ? copy.loading : copy.save}
          </button>
        </form>

        <DpdpPanel lang={lang} consents={consents} onDeleted={onDeleted} />
      </div>
    );
  }

  if (tab === 'earnings') {
    return (
      <div className="mx-auto max-w-4xl">
        <MechanicJobsSection lang={lang} user={user} mode="earnings" />
      </div>
    );
  }

  const kycVerified = profile.kycStatus === 'verified';
  const StatusIcon = kycVerified
    ? CheckCircle2
    : profile.kycStatus === 'rejected'
    ? AlertCircle
    : Clock;

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      {/* Availability & Workshop Column */}
      <div className="space-y-6 lg:col-span-7">
        <section className="rounded-2xl bg-white p-6 border border-slate-200">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-xs font-medium text-slate-500">
                {copy.mechOnlineTitle} · {KYC_STATUS_LABELS[profile.kycStatus][lang]}
              </p>
              <h1 className="font-display text-2xl font-bold text-slate-900">
                {profile.isOnline ? copy.mechOnline : copy.mechOffline}
              </h1>
            </div>

            <button
              type="button"
              onClick={() => void handleToggleOnline()}
              disabled={busyToggle}
              className={`inline-flex min-h-[52px] items-center gap-2 rounded-xl px-5 text-sm sm:text-base font-bold transition-colors whitespace-nowrap shrink-0 ${
                profile.isOnline
                  ? 'bg-slate-900 text-white hover:bg-slate-800'
                  : kycVerified
                  ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                  : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
              }`}
            >
              <Power className="h-5 w-5" aria-hidden="true" />
              <span>{profile.isOnline ? copy.goOffline : copy.goOnline}</span>
            </button>
          </div>

          {!kycVerified && (
            <div
              className={`mt-4 flex items-start gap-3 rounded-xl px-4 py-3 text-sm border ${
                profile.kycStatus === 'rejected'
                  ? 'bg-red-50 border-red-200 text-red-900'
                  : 'bg-amber-50 border-amber-200 text-amber-950'
              }`}
            >
              <StatusIcon className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-semibold">{copy.mechGateMsg}</p>
                {profile.kycRejectionReason && (
                  <p>
                    <span className="font-semibold">{copy.rejectionReason}: </span>
                    {profile.kycRejectionReason}
                  </p>
                )}
              </div>
            </div>
          )}

          {feedback && (
            <p
              role={feedback.kind === 'err' ? 'alert' : 'status'}
              className={`mt-4 rounded-xl px-4 py-3 text-sm font-medium border ${
                feedback.kind === 'err'
                  ? 'bg-red-50 text-red-900 border-red-200'
                  : 'bg-emerald-50 text-emerald-900 border-emerald-200'
              }`}
            >
              {feedback.text}
            </p>
          )}
        </section>

        {kycVerified && (
          <MechanicJobsSection lang={lang} user={user} mode="jobs" />
        )}

        <form
          onSubmit={(e) => void handleSaveShop(e)}
          className="rounded-2xl bg-white p-6 border border-slate-200 space-y-5"
        >
          <h2 className="font-display text-lg font-bold text-slate-900">
            {copy.mechShopTitle}
          </h2>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="shop-name" className="block text-sm font-semibold text-slate-800">
                {copy.shopName}
              </label>
              <input
                id="shop-name"
                type="text"
                required
                minLength={2}
                value={shopName}
                onChange={(e) => setShopName(e.target.value)}
                className="mt-1.5 min-h-[48px] w-full rounded-xl border border-slate-300 px-3.5 text-base focus:border-slate-900"
              />
            </div>

            <div>
              <label htmlFor="shop-corridor" className="block text-sm font-semibold text-slate-800">
                {copy.corridor}
              </label>
              <input
                id="shop-corridor"
                type="text"
                value={corridor}
                onChange={(e) => setCorridor(e.target.value)}
                className="mt-1.5 min-h-[48px] w-full rounded-xl border border-slate-300 px-3.5 text-base focus:border-slate-900"
              />
            </div>

            <div>
              <label htmlFor="shop-radius" className="block text-sm font-semibold text-slate-800">
                {copy.radiusLabel}: <span className="font-mono tabular-nums">{radius}</span>
              </label>
              <input
                id="shop-radius"
                type="range"
                min={5}
                max={100}
                step={5}
                value={radius}
                onChange={(e) => setRadius(Number(e.target.value))}
                className="mt-3 w-full accent-slate-900"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="shop-landmark" className="block text-sm font-semibold text-slate-800">
                {copy.landmark}
              </label>
              <input
                id="shop-landmark"
                type="text"
                value={landmark}
                onChange={(e) => setLandmark(e.target.value)}
                className="mt-1.5 min-h-[48px] w-full rounded-xl border border-slate-300 px-3.5 text-base focus:border-slate-900"
              />
            </div>

            <div className="sm:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-800">{copy.gpsHint}</span>
                <button
                  type="button"
                  onClick={handleCaptureGps}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                >
                  <MapPin className="h-4 w-4" aria-hidden="true" />
                  <span>{copy.captureGps}</span>
                </button>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-3">
                <input
                  type="text"
                  aria-label="Latitude"
                  value={lat}
                  onChange={(e) => setLat(e.target.value)}
                  placeholder="27.3860"
                  className="min-h-[48px] rounded-xl border border-slate-300 px-3 font-mono text-sm tabular-nums"
                />
                <input
                  type="text"
                  aria-label="Longitude"
                  value={lng}
                  onChange={(e) => setLng(e.target.value)}
                  placeholder="75.9620"
                  className="min-h-[48px] rounded-xl border border-slate-300 px-3 font-mono text-sm tabular-nums"
                />
              </div>
            </div>
          </div>

          <fieldset>
            <legend className="text-sm font-semibold text-slate-800">{copy.skillsLabel}</legend>
            <div className="mt-2.5 flex flex-wrap gap-2">
              {PROBLEM_TYPES.map((skill) => {
                const selected = skills.includes(skill);
                return (
                  <button
                    key={skill}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => toggleSkill(skill)}
                    className={`min-h-[44px] rounded-xl border px-4 text-sm font-semibold transition-colors whitespace-nowrap ${
                      selected
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {PROBLEM_LABELS[skill][lang]}
                  </button>
                );
              })}
            </div>
          </fieldset>

          <button
            type="submit"
            disabled={busyProfile || skills.length === 0}
            className="min-h-[50px] rounded-xl bg-slate-900 px-6 text-base font-bold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {busyProfile ? copy.loading : copy.save}
          </button>
        </form>
      </div>

      {/* KYC Documents Column */}
      <aside className="space-y-6 lg:col-span-5">
        <section className="rounded-2xl bg-white p-6 border border-slate-200 space-y-5">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900">
              {copy.kycSectionTitle}
            </h2>
            <p className="mt-1 text-sm text-slate-600">{copy.kycSectionDesc}</p>
          </div>

          <form onSubmit={(e) => void handleUpload(e)} className="space-y-4">
            <div>
              <label htmlFor="kyc-type" className="block text-sm font-semibold text-slate-800">
                {copy.docTypeLabel}
              </label>
              <select
                id="kyc-type"
                value={docType}
                onChange={(e) => setDocType(e.target.value as KycDocType)}
                className="mt-1.5 min-h-[48px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-900"
              >
                {KYC_DOC_TYPES.map((dt) => (
                  <option key={dt} value={dt}>
                    {KYC_DOC_LABELS[dt][lang]}
                  </option>
                ))}
              </select>
            </div>

            {(docType === 'gov_id' || docType === 'pan' || docType === 'gst_certificate') && (
              <div>
                <label htmlFor="kyc-idnum" className="block text-sm font-semibold text-slate-800">
                  {copy.idNumberLabel}
                </label>
                <input
                  id="kyc-idnum"
                  type="text"
                  value={idNumber}
                  onChange={(e) => setIdNumber(e.target.value)}
                  placeholder="XXXX XXXX 3491"
                  className="mt-1.5 min-h-[48px] w-full rounded-xl border border-slate-300 px-3 font-mono text-sm"
                />
              </div>
            )}

            <div>
              <label htmlFor="kyc-file" className="block text-sm font-semibold text-slate-800">
                {copy.chooseFile}
              </label>
              <input
                id="kyc-file"
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                onChange={handleFileChange}
                className="mt-1.5 block w-full text-sm text-slate-700 file:mr-3 file:min-h-[44px] file:rounded-lg file:border-0 file:bg-slate-900 file:px-4 file:text-xs file:font-semibold file:text-white hover:file:bg-slate-800"
              />
            </div>

            {uploadFeedback && (
              <p
                role={uploadFeedback.kind === 'err' ? 'alert' : 'status'}
                className={`rounded-xl px-3.5 py-2.5 text-sm font-medium border ${
                  uploadFeedback.kind === 'err'
                    ? 'bg-red-50 text-red-900 border-red-200'
                    : 'bg-emerald-50 text-emerald-900 border-emerald-200'
                }`}
              >
                {uploadFeedback.text}
              </p>
            )}

            <button
              type="submit"
              disabled={!selectedFile || busyUpload}
              className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 text-sm font-bold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <Upload className="h-4 w-4" aria-hidden="true" />
              <span>{busyUpload ? copy.loading : copy.uploadDoc}</span>
            </button>
          </form>

          <div className="border-t border-slate-200 pt-4">
            <h3 className="text-sm font-bold text-slate-900">{copy.uploadedDocs}</h3>
            {documents.length === 0 ? (
              <p className="mt-2 text-sm text-slate-500">{copy.noDocs}</p>
            ) : (
              <ul className="mt-3 space-y-3">
                {documents.map((doc) => (
                  <li
                    key={doc.id}
                    className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <FileText className="h-4 w-4 text-slate-500 shrink-0" aria-hidden="true" />
                        <span className="text-sm font-semibold text-slate-900 truncate">
                          {KYC_DOC_LABELS[doc.docType][lang]}
                        </span>
                      </div>
                      <span className="text-xs font-mono text-slate-500 tabular-nums shrink-0">
                        {Math.max(1, Math.round(doc.sizeBytes / 1024))} KB
                      </span>
                    </div>
                    <p className="text-xs text-slate-600">
                      {doc.fileName}
                      {doc.maskedNumber ? ` · ${doc.maskedNumber}` : ''}
                    </p>
                    {previewUrls[doc.id] && (
                      <img
                        src={previewUrls[doc.id]}
                        alt={KYC_DOC_LABELS[doc.docType][lang]}
                        className="h-36 w-full rounded-lg object-cover border border-slate-200"
                      />
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </aside>
    </div>
  );
}
