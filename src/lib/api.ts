import type {
  AdminAnalytics,
  AdminMechanicQueueItem,
  ApiErrorBody,
  AuditLogEntry,
  AuthSessionPayload,
  ConsentPurpose,
  DriverProfile,
  KycDocType,
  KycDocumentSummary,
  Language,
  MechanicProfile,
  ProblemType,
  UserRole,
  VehicleType,
} from '../shared/types.ts';

// Keep auth token strictly in JS memory (never localStorage/sessionStorage)
let inMemoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly messageEn: string;
  public readonly messageHi: string;

  constructor(status: number, body: ApiErrorBody['error']) {
    super(body.messageEn);
    this.status = status;
    this.code = body.code;
    this.messageEn = body.messageEn;
    this.messageHi = body.messageHi;
  }

  public getMessage(lang: Language): string {
    return lang === 'hi' ? this.messageHi : this.messageEn;
  }
}

async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  const response = await fetch(path, { ...options, headers });
  if (!response.ok) {
    let parsed: ApiErrorBody | null = null;
    try {
      parsed = (await response.json()) as ApiErrorBody;
    } catch {
      parsed = null;
    }
    throw new ApiError(
      response.status,
      parsed?.error ?? {
        code: 'NETWORK_ERROR',
        messageEn: 'Request failed. Please try again.',
        messageHi: 'अनुरोध विफल रहा। कृपया पुनः प्रयास करें।',
      }
    );
  }
  return (await response.json()) as T;
}

export const api = {
  requestOtp(phone: string, role?: UserRole) {
    return apiRequest<{
      phoneE164: string;
      expiresInSeconds: number;
      resendCooldownSeconds: number;
      devOtpPreview?: string;
    }>('/api/v1/auth/otp/request', {
      method: 'POST',
      body: JSON.stringify({ phone, role }),
    });
  },

  verifyOtp(payload: { phone: string; otp: string; role?: UserRole; lang: Language }) {
    return apiRequest<AuthSessionPayload & { isNewUser: boolean }>('/api/v1/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getAuthConfig() {
    return apiRequest<{
      supabaseConfigured: boolean;
      googleAuthEnabled: boolean;
      emailEnabled?: boolean;
      supabaseUrl?: string;
      publishableKey?: string;
      hasServiceRole: boolean;
      callbackUrl: string;
    }>('/api/v1/auth/config');
  },

  getGoogleAuthUrl() {
    return apiRequest<{ url: string }>('/api/v1/auth/google/url', { method: 'POST' });
  },

  exchangeSupabaseGoogle(payload: {
    accessToken?: string;
    code?: string;
    role?: UserRole;
    lang: Language;
  }) {
    return apiRequest<AuthSessionPayload & { isNewUser: boolean }>(
      '/api/v1/auth/supabase/exchange',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  logout() {
    return apiRequest<{ ok: boolean }>('/api/v1/auth/logout', { method: 'POST' });
  },

  getMe() {
    return apiRequest<Omit<AuthSessionPayload, 'token' | 'expiresAt'>>('/api/v1/me');
  },

  updateMe(patch: { name?: string; lang?: Language }) {
    return apiRequest<Omit<AuthSessionPayload, 'token' | 'expiresAt'>>('/api/v1/me', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  submitConsents(purposes: ConsentPurpose[]) {
    return apiRequest<Omit<AuthSessionPayload, 'token' | 'expiresAt'>>('/api/v1/me/consents', {
      method: 'POST',
      body: JSON.stringify({ purposes, policyVersion: '1.0' }),
    });
  },

  exportMyData() {
    return apiRequest<Record<string, unknown>>('/api/v1/me/data-export', { method: 'POST' });
  },

  deleteMyAccount() {
    return apiRequest<{ ok: boolean }>('/api/v1/me', { method: 'DELETE' });
  },

  saveDriverProfile(payload: {
    vehicleType: VehicleType;
    vehicleRegNo: string;
    emergencyContactName: string;
    emergencyContactPhone: string;
  }) {
    return apiRequest<{ driverProfile: DriverProfile }>('/api/v1/driver/profile', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  saveMechanicProfile(payload: {
    shopName: string;
    highwayCorridor: string;
    landmark: string;
    skills: ProblemType[];
    serviceRadiusKm: number;
    shopLocation: { lat: number; lng: number } | null;
  }) {
    return apiRequest<{ mechanicProfile: MechanicProfile }>('/api/v1/mechanic/profile', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  uploadKycDocument(payload: {
    docType: KycDocType;
    idNumber: string;
    fileName: string;
    mimeType: string;
    dataBase64: string;
  }) {
    return apiRequest<{ document: KycDocumentSummary; mechanicProfile: MechanicProfile }>(
      '/api/v1/mechanic/kyc/documents',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  setAvailability(isOnline: boolean) {
    return apiRequest<{ mechanicProfile: MechanicProfile }>('/api/v1/mechanic/availability', {
      method: 'PATCH',
      body: JSON.stringify({ isOnline }),
    });
  },

  getAdminMechanics(status: string) {
    return apiRequest<{ items: AdminMechanicQueueItem[] }>(
      `/api/v1/admin/mechanics?status=${encodeURIComponent(status)}`
    );
  },

  reviewMechanicKyc(mechanicId: string, decision: 'verified' | 'rejected', reason: string) {
    return apiRequest<AdminMechanicQueueItem>(
      `/api/v1/admin/mechanics/${encodeURIComponent(mechanicId)}/verify`,
      {
        method: 'POST',
        body: JSON.stringify({ decision, reason }),
      }
    );
  },

  getAdminAnalytics() {
    return apiRequest<AdminAnalytics>('/api/v1/admin/analytics');
  },

  getAdminAuditLogs() {
    return apiRequest<{ logs: AuditLogEntry[] }>('/api/v1/admin/audit-logs');
  },

  async fetchDocumentPreviewUrl(docId: string): Promise<string | null> {
    if (!inMemoryToken) return null;
    const response = await fetch(`/api/v1/kyc-documents/${encodeURIComponent(docId)}/preview`, {
      headers: { Authorization: `Bearer ${inMemoryToken}` },
    });
    if (!response.ok) return null;
    const blob = await response.blob();
    return URL.createObjectURL(blob);
  },

  // --- Sprint 2-4: Jobs, SOS, Tracking, Chat, Quotes, Payments, Ratings, Disputes ---
  createJob(payload: {
    clientRequestId?: string;
    problemType: ProblemType;
    notes: string;
    landmark: string;
    driverLocation: { lat: number; lng: number };
    media?: Array<{ kind: 'photo' | 'voice'; mimeType: string; dataBase64: string }>;
  }) {
    return apiRequest<{
      job: import('../shared/types.ts').ServiceJob;
      deduplicated: boolean;
    }>('/api/v1/jobs', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getDriverJobs() {
    return apiRequest<{
      activeJob: import('../shared/types.ts').ServiceJob | null;
      history: import('../shared/types.ts').ServiceJob[];
    }>('/api/v1/driver/jobs');
  },

  getMechanicJobs() {
    return apiRequest<{
      offers: import('../shared/types.ts').JobOfferView[];
      activeJob: import('../shared/types.ts').ServiceJob | null;
      earnings: import('../shared/types.ts').MechanicEarningsSummary;
    }>('/api/v1/mechanic/jobs');
  },

  widenJobRadius(jobId: string) {
    return apiRequest<{ job: import('../shared/types.ts').ServiceJob }>(
      `/api/v1/jobs/${encodeURIComponent(jobId)}/widen-radius`,
      { method: 'POST' }
    );
  },

  acceptJob(jobId: string) {
    return apiRequest<{ job: import('../shared/types.ts').ServiceJob }>(
      `/api/v1/jobs/${encodeURIComponent(jobId)}/accept`,
      { method: 'POST' }
    );
  },

  rejectJob(jobId: string) {
    return apiRequest<{ job: import('../shared/types.ts').ServiceJob }>(
      `/api/v1/jobs/${encodeURIComponent(jobId)}/reject`,
      { method: 'POST' }
    );
  },

  advanceJobStatus(jobId: string, status: 'en_route' | 'arrived' | 'completed') {
    return apiRequest<{ job: import('../shared/types.ts').ServiceJob }>(
      `/api/v1/jobs/${encodeURIComponent(jobId)}/status`,
      { method: 'POST', body: JSON.stringify({ status }) }
    );
  },

  verifyArrivalOtp(jobId: string, otp: string) {
    return apiRequest<{ job: import('../shared/types.ts').ServiceJob }>(
      `/api/v1/jobs/${encodeURIComponent(jobId)}/verify-otp`,
      { method: 'POST', body: JSON.stringify({ otp }) }
    );
  },

  updateJobLocation(jobId: string, lat: number, lng: number, source: 'gps' | 'manual') {
    return apiRequest<{ job: import('../shared/types.ts').ServiceJob }>(
      `/api/v1/jobs/${encodeURIComponent(jobId)}/location`,
      { method: 'POST', body: JSON.stringify({ lat, lng, source }) }
    );
  },

  submitJobQuote(
    jobId: string,
    payload: { calloutFeeInr: number; labourInr: number; partsInr: number; notes: string }
  ) {
    return apiRequest<{ job: import('../shared/types.ts').ServiceJob }>(
      `/api/v1/jobs/${encodeURIComponent(jobId)}/quote`,
      { method: 'POST', body: JSON.stringify(payload) }
    );
  },

  decideJobQuote(jobId: string, decision: 'approved' | 'rejected') {
    return apiRequest<{ job: import('../shared/types.ts').ServiceJob }>(
      `/api/v1/jobs/${encodeURIComponent(jobId)}/quote/decision`,
      { method: 'POST', body: JSON.stringify({ decision }) }
    );
  },

  payJob(
    jobId: string,
    method: import('../shared/types.ts').PaymentMethod,
    reference = ''
  ) {
    return apiRequest<{ job: import('../shared/types.ts').ServiceJob }>(
      `/api/v1/jobs/${encodeURIComponent(jobId)}/payment`,
      { method: 'POST', body: JSON.stringify({ method, reference }) }
    );
  },

  rateJob(jobId: string, stars: number, comment: string) {
    return apiRequest<{ job: import('../shared/types.ts').ServiceJob }>(
      `/api/v1/jobs/${encodeURIComponent(jobId)}/rating`,
      { method: 'POST', body: JSON.stringify({ stars, comment }) }
    );
  },

  raiseDispute(jobId: string, reason: string) {
    return apiRequest<{ job: import('../shared/types.ts').ServiceJob }>(
      `/api/v1/jobs/${encodeURIComponent(jobId)}/dispute`,
      { method: 'POST', body: JSON.stringify({ reason }) }
    );
  },

  cancelJob(jobId: string, reason = 'Cancelled by user') {
    return apiRequest<{ job: import('../shared/types.ts').ServiceJob }>(
      `/api/v1/jobs/${encodeURIComponent(jobId)}/cancel`,
      { method: 'POST', body: JSON.stringify({ reason }) }
    );
  },

  getJobMessages(jobId: string) {
    return apiRequest<{ messages: import('../shared/types.ts').JobChatMessage[] }>(
      `/api/v1/jobs/${encodeURIComponent(jobId)}/messages`
    );
  },

  sendJobMessage(jobId: string, text: string) {
    return apiRequest<{ message: import('../shared/types.ts').JobChatMessage }>(
      `/api/v1/jobs/${encodeURIComponent(jobId)}/messages`,
      { method: 'POST', body: JSON.stringify({ text }) }
    );
  },

  createShareLink(jobId: string) {
    return apiRequest<{ link: import('../shared/types.ts').JobShareLink }>(
      `/api/v1/jobs/${encodeURIComponent(jobId)}/share-link`,
      { method: 'POST' }
    );
  },

  revokeShareLink(jobId: string) {
    return apiRequest<{ ok: boolean }>(
      `/api/v1/jobs/${encodeURIComponent(jobId)}/share-link`,
      { method: 'DELETE' }
    );
  },

  getPublicShareTrack(token: string) {
    return apiRequest<import('../shared/types.ts').ShareTrackPayload>(
      `/api/v1/share/${encodeURIComponent(token)}`
    );
  },

  getNotifications() {
    return apiRequest<{ notifications: import('../shared/types.ts').AppNotification[] }>(
      '/api/v1/notifications'
    );
  },

  markAllNotificationsRead() {
    return apiRequest<{ ok: boolean }>('/api/v1/notifications/read-all', { method: 'POST' });
  },

  getAdminJobs() {
    return apiRequest<{ jobs: import('../shared/types.ts').ServiceJob[] }>('/api/v1/admin/jobs');
  },

  adminAssignJob(jobId: string, mechanicId: string) {
    return apiRequest<{ job: import('../shared/types.ts').ServiceJob }>(
      `/api/v1/admin/jobs/${encodeURIComponent(jobId)}/assign`,
      { method: 'POST', body: JSON.stringify({ mechanicId }) }
    );
  },

  getAdminDisputes() {
    return apiRequest<{
      disputes: Array<{
        job: import('../shared/types.ts').ServiceJob;
        dispute: import('../shared/types.ts').JobDispute;
      }>;
    }>('/api/v1/admin/disputes');
  },

  resolveAdminDispute(jobId: string, resolutionNotes: string) {
    return apiRequest<{ job: import('../shared/types.ts').ServiceJob }>(
      `/api/v1/admin/disputes/${encodeURIComponent(jobId)}/resolve`,
      { method: 'POST', body: JSON.stringify({ resolutionNotes }) }
    );
  },

  async fetchJobMediaUrl(mediaId: string): Promise<string | null> {
    if (!inMemoryToken) return null;
    const response = await fetch(`/api/v1/job-media/${encodeURIComponent(mediaId)}`, {
      headers: { Authorization: `Bearer ${inMemoryToken}` },
    });
    if (!response.ok) return null;
    const blob = await response.blob();
    return URL.createObjectURL(blob);
  },
};
