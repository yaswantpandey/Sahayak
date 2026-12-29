import crypto from 'node:crypto';
import type {
  AppNotification,
  GeoPoint,
  JobChatMessage,
  JobDispute,
  JobLocationPoint,
  JobMediaAttachment,
  JobOfferView,
  JobPayment,
  JobQuote,
  JobRating,
  JobShareLink,
  JobStatus,
  MechanicEarningsSummary,
  PaymentMethod,
  ProblemType,
  ServiceJob,
  ShareTrackPayload,
  UserRole,
} from '../src/shared/types.ts';
import {
  ALLOWED_JOB_MEDIA_MIMES,
  MAX_JOB_MEDIA_BYTES,
  SEARCH_RADIUS_STEPS_KM,
  canTransitionJobState,
  computeQuoteTotal,
  estimateEtaMinutes,
  getNextRadiusKm,
  haversineKm,
  isMechanicEligibleForJob,
} from '../src/shared/jobs.ts';
import { sanitizePlainText } from '../src/shared/validation.ts';
import { store } from './store.ts';
import {
  emitChatMessage,
  emitDisputeUpdated,
  emitJobCreated,
  emitJobLocation,
  emitJobOfferToMechanics,
  emitJobUpdated,
  emitNotification,
} from './realtime.ts';

interface StoredJobRecord {
  job: ServiceJob;
  arrivalOtpHash: string;
  arrivalOtpSalt: string;
  arrivalOtpPlain: string; // Stored only in memory so owning driver/admin can read arrival OTP
  arrivalOtpAttempts: number;
}

interface StoredMediaBlob {
  jobId: string;
  attachment: JobMediaAttachment;
  bytes: Buffer;
}

interface StoredShareToken {
  token: string;
  jobId: string;
  expiresAtMs: number;
  revoked: boolean;
}

const SHARE_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_ARRIVAL_OTP_ATTEMPTS = 5;

function hashArrivalOtp(otp: string, salt: string): string {
  return crypto.scryptSync(otp, salt, 24).toString('hex');
}

function generateArrivalOtp(): { plain: string; salt: string; hash: string } {
  const plain = String(crypto.randomInt(1000, 10000));
  const salt = crypto.randomBytes(12).toString('hex');
  return { plain, salt, hash: hashArrivalOtp(plain, salt) };
}

class JobsStore {
  private jobs = new Map<string, StoredJobRecord>();
  private jobIdByClientReq = new Map<string, string>();
  private chatByJob = new Map<string, JobChatMessage[]>();
  private mediaBlobs = new Map<string, StoredMediaBlob>();
  private shareByToken = new Map<string, StoredShareToken>();
  private shareTokenByJob = new Map<string, string>();
  private notifications = new Map<string, AppNotification[]>();

  constructor() {
    if (process.env.NODE_ENV !== 'production' && !process.env.VERCEL) this.seedInitialJobs();
  }

  private seedInitialJobs(): void {
    // Seed 1 historical completed job for Mechanic Imran & Driver Ramesh so History, Earnings & Analytics are rich on first load
    const completedAt = new Date(Date.now() - 28 * 60 * 60 * 1000).toISOString();
    const createdAt = new Date(Date.now() - 30 * 60 * 60 * 1000).toISOString();
    const otp = generateArrivalOtp();
    const jobId = 'job-seed-nh48-01';
    const quote: JobQuote = {
      id: 'qt-seed-01',
      jobId,
      mechanicId: 'usr-mech-imran',
      calloutFeeInr: 400,
      labourInr: 650,
      partsInr: 450,
      totalInr: 1500,
      notes: 'Rear axle dual tyre puncture repair & valve replacement.',
      status: 'approved',
      createdAt,
      decidedAt: createdAt,
    };
    const payment: JobPayment = {
      id: 'pay-seed-01',
      jobId,
      amountInr: 1500,
      method: 'upi_direct',
      status: 'paid',
      providerOrderId: null,
      providerRef: 'UPI-412894561209',
      paidAt: completedAt,
      createdAt: completedAt,
    };
    const rating: JobRating = {
      id: 'rt-seed-01',
      jobId,
      driverId: 'usr-driver-ramesh',
      mechanicId: 'usr-mech-imran',
      stars: 5,
      comment: 'Reached fast at Shahpura toll, clear rate before starting work.',
      createdAt: completedAt,
    };

    const job: ServiceJob = {
      id: jobId,
      clientRequestId: null,
      driverId: 'usr-driver-ramesh',
      driverName: 'Ramesh Yadav',
      driverPhone: '+919876543210',
      vehicleType: 'HCV',
      vehicleRegNo: 'HR 55 AQ 7843',
      mechanicId: 'usr-mech-imran',
      mechanicName: 'Imran Khan',
      mechanicShopName: 'Highway Heavy Motors',
      mechanicPhone: '+919822334455',
      mechanicRatingAvg: 4.8,
      problemType: 'tyre',
      notes: 'Rear left outer tyre burst.',
      landmark: 'NH-48 Shahpura Toll Plaza, Km 118',
      driverLocation: { lat: 27.412, lng: 75.978 },
      mechanicLocation: {
        lat: 27.412,
        lng: 75.978,
        updatedAt: completedAt,
        source: 'gps',
      },
      searchRadiusKm: 15,
      escalatedToAdmin: false,
      escalatedReason: null,
      status: 'completed',
      offeredMechanicIds: ['usr-mech-imran'],
      rejectedMechanicIds: [],
      distanceKm: 3.3,
      etaMinutes: 6,
      arrivalOtpVerifiedAt: createdAt,
      quote,
      payment,
      rating,
      dispute: null,
      media: [],
      shareLinkActive: false,
      cancelledByRole: null,
      cancelReason: null,
      createdAt,
      acceptedAt: createdAt,
      enRouteAt: createdAt,
      arrivedAt: createdAt,
      repairingAt: createdAt,
      completedAt,
      cancelledAt: null,
      updatedAt: completedAt,
    };

    this.jobs.set(jobId, {
      job,
      arrivalOtpHash: otp.hash,
      arrivalOtpSalt: otp.salt,
      arrivalOtpPlain: otp.plain,
      arrivalOtpAttempts: 0,
    });
    this.chatByJob.set(jobId, [
      {
        id: 'msg-seed-1',
        jobId,
        senderId: 'usr-mech-imran',
        senderName: 'Imran Khan',
        senderRole: 'mechanic',
        text: 'Starting from Highway Heavy Motors, reaching in 10 min.',
        createdAt,
      },
    ]);
  }

  private pushNotification(params: {
    userId: string;
    jobId: string | null;
    titleEn: string;
    titleHi: string;
    bodyEn: string;
    bodyHi: string;
  }): void {
    const item: AppNotification = {
      id: `ntf-${crypto.randomUUID().slice(0, 10)}`,
      userId: params.userId,
      jobId: params.jobId,
      titleEn: params.titleEn,
      titleHi: params.titleHi,
      bodyEn: params.bodyEn,
      bodyHi: params.bodyHi,
      read: false,
      createdAt: new Date().toISOString(),
    };
    const list = this.notifications.get(params.userId) ?? [];
    list.unshift(item);
    this.notifications.set(params.userId, list.slice(0, 50));
    emitNotification(params.userId, item);
  }

  private viewFor(record: StoredJobRecord, viewerRole: UserRole, viewerId: string): ServiceJob {
    const showOtp =
      viewerRole === 'admin' || (viewerRole === 'driver' && record.job.driverId === viewerId);
    const { arrivalOtpPreview: _ignored, ...rest } = record.job;
    return {
      ...rest,
      ...(showOtp && ['accepted', 'en_route', 'arrived'].includes(record.job.status)
        ? { arrivalOtpPreview: record.arrivalOtpPlain }
        : {}),
    };
  }

  public canUserAccessJob(userId: string, role: UserRole, jobId: string): boolean {
    const record = this.jobs.get(jobId);
    if (!record) return false;
    if (role === 'admin') return true;
    if (record.job.driverId === userId) return true;
    if (record.job.mechanicId === userId) return true;
    if (
      role === 'mechanic' &&
      record.job.status === 'requested' &&
      record.job.offeredMechanicIds.includes(userId)
    ) {
      return true;
    }
    return false;
  }

  private findEligibleMechanics(
    driverLocation: GeoPoint,
    problemType: ProblemType,
    searchRadiusKm: number,
    rejectedMechanicIds: string[]
  ): Array<{ userId: string; distanceKm: number; etaMinutes: number }> {
    const results: Array<{ userId: string; distanceKm: number; etaMinutes: number }> = [];
    for (const profile of store.listAllMechanicProfiles()) {
      const check = isMechanicEligibleForJob({
        mechanic: profile,
        driverLocation,
        problemType,
        searchRadiusKm,
        rejectedMechanicIds,
      });
      if (check.eligible && check.distanceKm !== null && check.etaMinutes !== null) {
        results.push({
          userId: profile.userId,
          distanceKm: check.distanceKm,
          etaMinutes: check.etaMinutes,
        });
      }
    }
    results.sort((a, b) => a.distanceKm - b.distanceKm);
    return results;
  }

  public createJob(params: {
    driverId: string;
    clientRequestId?: string;
    problemType: ProblemType;
    notes: string;
    landmark: string;
    driverLocation: GeoPoint;
    media: Array<{ kind: 'photo' | 'voice'; mimeType: string; dataBase64: string }>;
    requestId: string;
  }):
    | { ok: true; job: ServiceJob; deduplicated: boolean }
    | { ok: false; status: number; code: string } {
    if (params.clientRequestId) {
      const existingId = this.jobIdByClientReq.get(
        `${params.driverId}:${params.clientRequestId}`
      );
      if (existingId) {
        const existing = this.jobs.get(existingId);
        if (existing) {
          return {
            ok: true,
            job: this.viewFor(existing, 'driver', params.driverId),
            deduplicated: true,
          };
        }
      }
    }

    const driver = store.getUserById(params.driverId);
    const driverProfile = store.getDriverProfile(params.driverId);
    if (!driver || !driverProfile) {
      return { ok: false, status: 404, code: 'DRIVER_NOT_FOUND' };
    }

    // Prevent multiple concurrent open jobs for same driver
    for (const r of this.jobs.values()) {
      if (
        r.job.driverId === params.driverId &&
        ['requested', 'accepted', 'en_route', 'arrived', 'repairing'].includes(r.job.status)
      ) {
        return { ok: false, status: 409, code: 'ACTIVE_JOB_EXISTS' };
      }
    }

    const now = new Date().toISOString();
    const jobId = `job-${crypto.randomUUID().slice(0, 8)}`;

    // Validate & store optional photo/voice media
    const mediaAttachments: JobMediaAttachment[] = [];
    for (const item of params.media) {
      if (!(ALLOWED_JOB_MEDIA_MIMES as readonly string[]).includes(item.mimeType)) {
        return { ok: false, status: 400, code: 'INVALID_MEDIA_TYPE' };
      }
      const bytes = Buffer.from(item.dataBase64, 'base64');
      if (bytes.length === 0 || bytes.length > MAX_JOB_MEDIA_BYTES) {
        return { ok: false, status: 400, code: 'MEDIA_TOO_LARGE' };
      }
      const id = `med-${crypto.randomUUID().slice(0, 10)}`;
      const attachment: JobMediaAttachment = {
        id,
        kind: item.kind,
        mimeType: item.mimeType,
        sizeBytes: bytes.length,
        createdAt: now,
      };
      this.mediaBlobs.set(id, { jobId, attachment, bytes });
      mediaAttachments.push(attachment);
    }

    // Automatic widening radius search starting at 15 km
    let searchRadiusKm: number = SEARCH_RADIUS_STEPS_KM[0];
    let matched = this.findEligibleMechanics(
      params.driverLocation,
      params.problemType,
      searchRadiusKm,
      []
    );
    while (matched.length === 0) {
      const next = getNextRadiusKm(searchRadiusKm);
      if (!next) break;
      searchRadiusKm = next;
      matched = this.findEligibleMechanics(
        params.driverLocation,
        params.problemType,
        searchRadiusKm,
        []
      );
    }

    const offeredMechanicIds = matched.map((m) => m.userId);
    const escalated = offeredMechanicIds.length === 0;
    const otp = generateArrivalOtp();

    const job: ServiceJob = {
      id: jobId,
      clientRequestId: params.clientRequestId ?? null,
      driverId: driver.id,
      driverName: driver.name || 'Truck Driver',
      driverPhone: driver.phoneE164,
      vehicleType: driverProfile.vehicleType,
      vehicleRegNo: driverProfile.vehicleRegNo,
      mechanicId: null,
      mechanicName: null,
      mechanicShopName: null,
      mechanicPhone: null,
      mechanicRatingAvg: 0,
      problemType: params.problemType,
      notes: sanitizePlainText(params.notes, 400),
      landmark: sanitizePlainText(params.landmark, 160),
      driverLocation: params.driverLocation,
      mechanicLocation: null,
      searchRadiusKm,
      escalatedToAdmin: escalated,
      escalatedReason: escalated
        ? `No online verified ${params.problemType} mechanics within ${searchRadiusKm} km.`
        : null,
      status: 'requested',
      offeredMechanicIds,
      rejectedMechanicIds: [],
      distanceKm: matched[0]?.distanceKm ?? null,
      etaMinutes: matched[0]?.etaMinutes ?? null,
      arrivalOtpVerifiedAt: null,
      quote: null,
      payment: null,
      rating: null,
      dispute: null,
      media: mediaAttachments,
      shareLinkActive: false,
      cancelledByRole: null,
      cancelReason: null,
      createdAt: now,
      acceptedAt: null,
      enRouteAt: null,
      arrivedAt: null,
      repairingAt: null,
      completedAt: null,
      cancelledAt: null,
      updatedAt: now,
    };

    const record: StoredJobRecord = {
      job,
      arrivalOtpHash: otp.hash,
      arrivalOtpSalt: otp.salt,
      arrivalOtpPlain: otp.plain,
      arrivalOtpAttempts: 0,
    };
    this.jobs.set(jobId, record);
    if (params.clientRequestId) {
      this.jobIdByClientReq.set(`${params.driverId}:${params.clientRequestId}`, jobId);
    }

    store.appendAuditExternal({
      actorId: driver.id,
      actorRole: 'driver',
      action: escalated ? 'job.created_escalated' : 'job.created',
      entityType: 'job',
      entityId: jobId,
      requestId: params.requestId,
      summary: `SOS ${params.problemType} near ${job.landmark} (${offeredMechanicIds.length} matched @ ${searchRadiusKm}km)`,
    });

    for (const mechId of offeredMechanicIds) {
      this.pushNotification({
        userId: mechId,
        jobId,
        titleEn: `New ${params.problemType.toUpperCase()} SOS nearby`,
        titleHi: `नज़दीकी ${params.problemType} सहायता अनुरोध`,
        bodyEn: `${job.landmark}`,
        bodyHi: `${job.landmark}`,
      });
    }

    if (escalated) {
      for (const admin of store.listAdminUsers()) {
        this.pushNotification({
          userId: admin.id,
          jobId,
          titleEn: 'SOS Escalated to Admin',
          titleHi: 'SOS एडमिन को भेजा गया',
          bodyEn: `No mechanics found within ${searchRadiusKm}km for ${params.problemType}.`,
          bodyHi: `${searchRadiusKm} किमी में कोई मैकेनिक नहीं मिला।`,
        });
      }
    }

    const driverView = this.viewFor(record, 'driver', driver.id);
    emitJobCreated(driverView, offeredMechanicIds);
    return { ok: true, job: driverView, deduplicated: false };
  }

  public getJobForViewer(jobId: string, userId: string, role: UserRole): ServiceJob | null {
    const record = this.jobs.get(jobId);
    if (!record) return null;
    if (!this.canUserAccessJob(userId, role, jobId)) return null;
    return this.viewFor(record, role, userId);
  }

  public getDriverJobs(driverId: string): { activeJob: ServiceJob | null; history: ServiceJob[] } {
    const all = Array.from(this.jobs.values())
      .filter((r) => r.job.driverId === driverId)
      .sort((a, b) => b.job.createdAt.localeCompare(a.job.createdAt));

    const active = all.find((r) =>
      ['requested', 'accepted', 'en_route', 'arrived', 'repairing'].includes(r.job.status)
    );
    return {
      activeJob: active ? this.viewFor(active, 'driver', driverId) : null,
      history: all.map((r) => this.viewFor(r, 'driver', driverId)),
    };
  }

  public getMechanicJobs(mechanicId: string): {
    offers: JobOfferView[];
    activeJob: ServiceJob | null;
    earnings: MechanicEarningsSummary;
  } {
    const mechProfile = store.getMechanicProfile(mechanicId);
    const offers: JobOfferView[] = [];
    let active: StoredJobRecord | null = null;
    const completed: StoredJobRecord[] = [];

    for (const r of this.jobs.values()) {
      if (
        r.job.status === 'requested' &&
        r.job.offeredMechanicIds.includes(mechanicId) &&
        !r.job.rejectedMechanicIds.includes(mechanicId)
      ) {
        const dist = mechProfile?.shopLocation
          ? haversineKm(r.job.driverLocation, mechProfile.shopLocation)
          : r.job.distanceKm ?? 0;
        offers.push({
          job: this.viewFor(r, 'mechanic', mechanicId),
          distanceKm: dist,
          etaMinutes: estimateEtaMinutes(dist),
        });
      }
      if (
        r.job.mechanicId === mechanicId &&
        ['accepted', 'en_route', 'arrived', 'repairing'].includes(r.job.status)
      ) {
        active = r;
      }
      if (r.job.mechanicId === mechanicId && r.job.status === 'completed') {
        completed.push(r);
      }
    }

    offers.sort((a, b) => a.distanceKm - b.distanceKm);
    completed.sort((a, b) => (b.job.completedAt ?? '').localeCompare(a.job.completedAt ?? ''));

    let totalEarnedInr = 0;
    let onlinePaidInr = 0;
    let cashOrUpiInr = 0;
    for (const r of completed) {
      const amount = r.job.payment?.status === 'paid' ? r.job.payment.amountInr : r.job.quote?.totalInr ?? 0;
      totalEarnedInr += amount;
      if (r.job.payment?.method === 'razorpay') {
        onlinePaidInr += amount;
      } else {
        cashOrUpiInr += amount;
      }
    }

    return {
      offers,
      activeJob: active ? this.viewFor(active, 'mechanic', mechanicId) : null,
      earnings: {
        totalEarnedInr,
        onlinePaidInr,
        cashOrUpiInr,
        completedJobsCount: completed.length,
        ratingAvg: mechProfile?.ratingAvg ?? 0,
        recentJobs: completed.slice(0, 20).map((r) => this.viewFor(r, 'mechanic', mechanicId)),
      },
    };
  }

  public widenSearchRadius(
    jobId: string,
    actorId: string,
    actorRole: UserRole,
    requestId: string
  ): { ok: true; job: ServiceJob } | { ok: false; status: number; code: string } {
    const record = this.jobs.get(jobId);
    if (!record) return { ok: false, status: 404, code: 'JOB_NOT_FOUND' };
    if (actorRole !== 'admin' && record.job.driverId !== actorId) {
      return { ok: false, status: 403, code: 'FORBIDDEN' };
    }
    if (record.job.status !== 'requested') {
      return { ok: false, status: 409, code: 'JOB_NOT_REQUESTED' };
    }

    const nextRadius = getNextRadiusKm(record.job.searchRadiusKm);
    if (!nextRadius) {
      record.job.escalatedToAdmin = true;
      record.job.escalatedReason = `Max radius (${record.job.searchRadiusKm} km) reached — escalated to Admin dispatch.`;
      record.job.updatedAt = new Date().toISOString();
      emitJobUpdated(this.viewFor(record, 'driver', record.job.driverId));
      return { ok: true, job: this.viewFor(record, actorRole, actorId) };
    }

    record.job.searchRadiusKm = nextRadius;
    const matched = this.findEligibleMechanics(
      record.job.driverLocation,
      record.job.problemType,
      nextRadius,
      record.job.rejectedMechanicIds
    );
    const newlyOffered = matched
      .map((m) => m.userId)
      .filter((id) => !record.job.offeredMechanicIds.includes(id));
    record.job.offeredMechanicIds = Array.from(
      new Set([...record.job.offeredMechanicIds, ...matched.map((m) => m.userId)])
    );
    if (matched.length > 0) {
      record.job.distanceKm = matched[0].distanceKm;
      record.job.etaMinutes = matched[0].etaMinutes;
      record.job.escalatedToAdmin = false;
      record.job.escalatedReason = null;
    } else if (!getNextRadiusKm(nextRadius)) {
      record.job.escalatedToAdmin = true;
      record.job.escalatedReason = `No verified mechanics found within ${nextRadius} km.`;
    }
    record.job.updatedAt = new Date().toISOString();

    store.appendAuditExternal({
      actorId,
      actorRole,
      action: 'job.radius_widened',
      entityType: 'job',
      entityId: jobId,
      requestId,
      summary: `Search radius widened to ${nextRadius} km (${record.job.offeredMechanicIds.length} eligible)`,
    });

    if (newlyOffered.length > 0) {
      emitJobOfferToMechanics(this.viewFor(record, 'driver', record.job.driverId), newlyOffered);
    }
    emitJobUpdated(this.viewFor(record, 'driver', record.job.driverId));
    return { ok: true, job: this.viewFor(record, actorRole, actorId) };
  }

  public acceptJob(
    jobId: string,
    mechanicId: string,
    requestId: string
  ): { ok: true; job: ServiceJob } | { ok: false; status: number; code: string } {
    const record = this.jobs.get(jobId);
    if (!record) return { ok: false, status: 404, code: 'JOB_NOT_FOUND' };
    if (record.job.status !== 'requested') {
      return { ok: false, status: 409, code: 'ALREADY_ASSIGNED' };
    }
    const mechUser = store.getUserById(mechanicId);
    const mechProfile = store.getMechanicProfile(mechanicId);
    if (!mechUser || !mechProfile || mechProfile.kycStatus !== 'verified' || !mechProfile.isOnline) {
      return { ok: false, status: 403, code: 'MECHANIC_NOT_ELIGIBLE' };
    }

    // Ensure mechanic doesn't already hold another active job
    for (const other of this.jobs.values()) {
      if (
        other.job.id !== jobId &&
        other.job.mechanicId === mechanicId &&
        ['accepted', 'en_route', 'arrived', 'repairing'].includes(other.job.status)
      ) {
        return { ok: false, status: 409, code: 'MECHANIC_BUSY' };
      }
    }

    const now = new Date().toISOString();
    const dist = mechProfile.shopLocation
      ? haversineKm(record.job.driverLocation, mechProfile.shopLocation)
      : record.job.distanceKm ?? 5;

    record.job.mechanicId = mechanicId;
    record.job.mechanicName = mechUser.name || 'Verified Mechanic';
    record.job.mechanicShopName = mechProfile.shopName;
    record.job.mechanicPhone = mechUser.phoneE164;
    record.job.mechanicRatingAvg = mechProfile.ratingAvg;
    record.job.mechanicLocation = mechProfile.shopLocation
      ? {
          lat: mechProfile.shopLocation.lat,
          lng: mechProfile.shopLocation.lng,
          updatedAt: now,
          source: 'manual',
        }
      : null;
    record.job.distanceKm = dist;
    record.job.etaMinutes = estimateEtaMinutes(dist);
    record.job.status = 'accepted';
    record.job.escalatedToAdmin = false;
    record.job.escalatedReason = null;
    record.job.acceptedAt = now;
    record.job.updatedAt = now;

    store.appendAuditExternal({
      actorId: mechanicId,
      actorRole: 'mechanic',
      action: 'job.accepted',
      entityType: 'job',
      entityId: jobId,
      requestId,
      summary: `${mechProfile.shopName || mechUser.name} accepted ${record.job.problemType} SOS`,
    });

    this.pushNotification({
      userId: record.job.driverId,
      jobId,
      titleEn: `${record.job.mechanicName} accepted your SOS`,
      titleHi: `${record.job.mechanicName} ने आपकी मदद स्वीकार की`,
      bodyEn: `ETA ${record.job.etaMinutes} min · Share arrival OTP ${record.arrivalOtpPlain} when mechanic arrives.`,
      bodyHi: `अनुमानित समय ${record.job.etaMinutes} मिनट · पहुँचने पर OTP ${record.arrivalOtpPlain} बताएँ।`,
    });

    emitJobUpdated(this.viewFor(record, 'driver', record.job.driverId));
    return { ok: true, job: this.viewFor(record, 'mechanic', mechanicId) };
  }

  public rejectJob(
    jobId: string,
    mechanicId: string,
    requestId: string
  ): { ok: true; job: ServiceJob } | { ok: false; status: number; code: string } {
    const record = this.jobs.get(jobId);
    if (!record) return { ok: false, status: 404, code: 'JOB_NOT_FOUND' };
    if (record.job.status !== 'requested') {
      return { ok: false, status: 409, code: 'JOB_NOT_REQUESTED' };
    }
    if (!record.job.rejectedMechanicIds.includes(mechanicId)) {
      record.job.rejectedMechanicIds.push(mechanicId);
    }
    record.job.offeredMechanicIds = record.job.offeredMechanicIds.filter((id) => id !== mechanicId);

    // Auto-widen radius if nobody remains in current offer list
    if (record.job.offeredMechanicIds.length === 0) {
      let nextRadius = getNextRadiusKm(record.job.searchRadiusKm);
      while (nextRadius) {
        record.job.searchRadiusKm = nextRadius;
        const more = this.findEligibleMechanics(
          record.job.driverLocation,
          record.job.problemType,
          nextRadius,
          record.job.rejectedMechanicIds
        );
        if (more.length > 0) {
          record.job.offeredMechanicIds = more.map((m) => m.userId);
          emitJobOfferToMechanics(
            this.viewFor(record, 'driver', record.job.driverId),
            record.job.offeredMechanicIds
          );
          break;
        }
        nextRadius = getNextRadiusKm(nextRadius);
      }
      if (record.job.offeredMechanicIds.length === 0) {
        record.job.escalatedToAdmin = true;
        record.job.escalatedReason = 'All nearby mechanics declined — escalated to Admin dispatch.';
      }
    }
    record.job.updatedAt = new Date().toISOString();

    store.appendAuditExternal({
      actorId: mechanicId,
      actorRole: 'mechanic',
      action: 'job.rejected',
      entityType: 'job',
      entityId: jobId,
      requestId,
      summary: `Mechanic declined job (${record.job.offeredMechanicIds.length} remaining offers)`,
    });

    emitJobUpdated(this.viewFor(record, 'driver', record.job.driverId));
    return { ok: true, job: this.viewFor(record, 'mechanic', mechanicId) };
  }

  public adminAssignMechanic(
    jobId: string,
    adminId: string,
    mechanicId: string,
    requestId: string
  ): { ok: true; job: ServiceJob } | { ok: false; status: number; code: string } {
    const record = this.jobs.get(jobId);
    if (!record) return { ok: false, status: 404, code: 'JOB_NOT_FOUND' };
    if (record.job.status !== 'requested') {
      return { ok: false, status: 409, code: 'ALREADY_ASSIGNED' };
    }
    const mechUser = store.getUserById(mechanicId);
    const mechProfile = store.getMechanicProfile(mechanicId);
    if (!mechUser || !mechProfile || mechProfile.kycStatus !== 'verified') {
      return { ok: false, status: 400, code: 'MECHANIC_NOT_VERIFIED' };
    }

    const now = new Date().toISOString();
    const dist = mechProfile.shopLocation
      ? haversineKm(record.job.driverLocation, mechProfile.shopLocation)
      : 10;

    record.job.mechanicId = mechanicId;
    record.job.mechanicName = mechUser.name || 'Verified Mechanic';
    record.job.mechanicShopName = mechProfile.shopName;
    record.job.mechanicPhone = mechUser.phoneE164;
    record.job.mechanicRatingAvg = mechProfile.ratingAvg;
    record.job.mechanicLocation = mechProfile.shopLocation
      ? { ...mechProfile.shopLocation, updatedAt: now, source: 'manual' }
      : null;
    record.job.distanceKm = dist;
    record.job.etaMinutes = estimateEtaMinutes(dist);
    record.job.status = 'accepted';
    record.job.escalatedToAdmin = false;
    record.job.escalatedReason = null;
    record.job.acceptedAt = now;
    record.job.updatedAt = now;

    store.appendAuditExternal({
      actorId: adminId,
      actorRole: 'admin',
      action: 'job.admin_assigned',
      entityType: 'job',
      entityId: jobId,
      requestId,
      summary: `Admin manually assigned ${mechProfile.shopName || mechUser.name}`,
    });

    emitJobUpdated(this.viewFor(record, 'driver', record.job.driverId));
    return { ok: true, job: this.viewFor(record, 'admin', adminId) };
  }

  public advanceJobStatus(
    jobId: string,
    mechanicId: string,
    nextStatus: 'en_route' | 'arrived' | 'completed',
    requestId: string
  ): { ok: true; job: ServiceJob } | { ok: false; status: number; code: string } {
    const record = this.jobs.get(jobId);
    if (!record) return { ok: false, status: 404, code: 'JOB_NOT_FOUND' };
    if (record.job.mechanicId !== mechanicId) {
      return { ok: false, status: 403, code: 'FORBIDDEN' };
    }
    if (!canTransitionJobState(record.job.status, nextStatus)) {
      return { ok: false, status: 409, code: 'INVALID_TRANSITION' };
    }
    if (nextStatus === 'completed') {
      if (!record.job.quote || record.job.quote.status !== 'approved') {
        return { ok: false, status: 409, code: 'QUOTE_APPROVAL_REQUIRED' };
      }
    }

    const now = new Date().toISOString();
    record.job.status = nextStatus;
    record.job.updatedAt = now;
    if (nextStatus === 'en_route') record.job.enRouteAt = now;
    if (nextStatus === 'arrived') {
      record.job.arrivedAt = now;
      record.job.etaMinutes = 0;
      record.job.distanceKm = 0;
    }
    if (nextStatus === 'completed') {
      record.job.completedAt = now;
      // DPDP privacy: deactivate live share link immediately once job completes
      this.revokeShareLinkInternal(jobId);
    }

    store.appendAuditExternal({
      actorId: mechanicId,
      actorRole: 'mechanic',
      action: `job.status_${nextStatus}`,
      entityType: 'job',
      entityId: jobId,
      requestId,
      summary: `Job status moved to ${nextStatus}`,
    });

    const msgMap = {
      en_route: {
        en: 'Mechanic is on the way',
        hi: 'मैकेनिक रास्ते में हैं',
      },
      arrived: {
        en: `Mechanic arrived — share OTP ${record.arrivalOtpPlain}`,
        hi: `मैकेनिक पहुँच गए हैं — OTP ${record.arrivalOtpPlain} बताएँ`,
      },
      completed: {
        en: 'Repair completed — please pay & rate',
        hi: 'मरम्मत पूर्ण हुई — कृपया भुगतान व रेटिंग दें',
      },
    };
    this.pushNotification({
      userId: record.job.driverId,
      jobId,
      titleEn: msgMap[nextStatus].en,
      titleHi: msgMap[nextStatus].hi,
      bodyEn: record.job.landmark,
      bodyHi: record.job.landmark,
    });

    emitJobUpdated(this.viewFor(record, 'driver', record.job.driverId));
    return { ok: true, job: this.viewFor(record, 'mechanic', mechanicId) };
  }

  public verifyArrivalOtp(
    jobId: string,
    mechanicId: string,
    otp: string,
    requestId: string
  ): { ok: true; job: ServiceJob } | { ok: false; status: number; code: string } {
    const record = this.jobs.get(jobId);
    if (!record) return { ok: false, status: 404, code: 'JOB_NOT_FOUND' };
    if (record.job.mechanicId !== mechanicId) {
      return { ok: false, status: 403, code: 'FORBIDDEN' };
    }
    if (record.job.status !== 'arrived') {
      return { ok: false, status: 409, code: 'NOT_ARRIVED_YET' };
    }
    if (record.arrivalOtpAttempts >= MAX_ARRIVAL_OTP_ATTEMPTS) {
      return { ok: false, status: 429, code: 'OTP_MAX_ATTEMPTS' };
    }

    const candidateHash = hashArrivalOtp(otp.trim(), record.arrivalOtpSalt);
    const a = Buffer.from(candidateHash, 'hex');
    const b = Buffer.from(record.arrivalOtpHash, 'hex');
    const valid = a.length === b.length && crypto.timingSafeEqual(a, b);
    if (!valid) {
      record.arrivalOtpAttempts += 1;
      return { ok: false, status: 401, code: 'ARRIVAL_OTP_INVALID' };
    }

    const now = new Date().toISOString();
    record.job.status = 'repairing';
    record.job.arrivalOtpVerifiedAt = now;
    record.job.repairingAt = now;
    record.job.updatedAt = now;

    store.appendAuditExternal({
      actorId: mechanicId,
      actorRole: 'mechanic',
      action: 'job.arrival_otp_verified',
      entityType: 'job',
      entityId: jobId,
      requestId,
      summary: 'Arrival OTP verified; repair started',
    });

    emitJobUpdated(this.viewFor(record, 'driver', record.job.driverId));
    return { ok: true, job: this.viewFor(record, 'mechanic', mechanicId) };
  }

  public updateMechanicLocation(
    jobId: string,
    mechanicId: string,
    coords: { lat: number; lng: number; source: 'gps' | 'manual' }
  ): { ok: true; job: ServiceJob } | { ok: false; status: number; code: string } {
    const record = this.jobs.get(jobId);
    if (!record) return { ok: false, status: 404, code: 'JOB_NOT_FOUND' };
    if (record.job.mechanicId !== mechanicId) {
      return { ok: false, status: 403, code: 'FORBIDDEN' };
    }
    if (!['accepted', 'en_route', 'arrived', 'repairing'].includes(record.job.status)) {
      return { ok: false, status: 409, code: 'JOB_NOT_ACTIVE' };
    }

    const now = new Date().toISOString();
    const loc: JobLocationPoint = {
      lat: coords.lat,
      lng: coords.lng,
      updatedAt: now,
      source: coords.source,
    };
    const dist = haversineKm(record.job.driverLocation, loc);
    const eta = dist < 0.2 ? 0 : estimateEtaMinutes(dist);

    record.job.mechanicLocation = loc;
    record.job.distanceKm = dist;
    record.job.etaMinutes = eta;
    record.job.updatedAt = now;

    emitJobLocation(jobId, record.job.driverId, mechanicId, loc, dist, eta);
    return { ok: true, job: this.viewFor(record, 'mechanic', mechanicId) };
  }

  public submitQuote(
    jobId: string,
    mechanicId: string,
    input: { calloutFeeInr: number; labourInr: number; partsInr: number; notes: string },
    requestId: string
  ): { ok: true; job: ServiceJob } | { ok: false; status: number; code: string } {
    const record = this.jobs.get(jobId);
    if (!record) return { ok: false, status: 404, code: 'JOB_NOT_FOUND' };
    if (record.job.mechanicId !== mechanicId) {
      return { ok: false, status: 403, code: 'FORBIDDEN' };
    }
    if (!['accepted', 'en_route', 'arrived', 'repairing'].includes(record.job.status)) {
      return { ok: false, status: 409, code: 'JOB_NOT_ACTIVE' };
    }

    const totalInr = computeQuoteTotal(input);
    const now = new Date().toISOString();
    record.job.quote = {
      id: `qt-${crypto.randomUUID().slice(0, 8)}`,
      jobId,
      mechanicId,
      calloutFeeInr: Math.round(input.calloutFeeInr),
      labourInr: Math.round(input.labourInr),
      partsInr: Math.round(input.partsInr),
      totalInr,
      notes: sanitizePlainText(input.notes, 300),
      status: 'pending',
      createdAt: now,
      decidedAt: null,
    };
    record.job.updatedAt = now;

    store.appendAuditExternal({
      actorId: mechanicId,
      actorRole: 'mechanic',
      action: 'job.quote_sent',
      entityType: 'job',
      entityId: jobId,
      requestId,
      summary: `Quote sent: ₹${totalInr}`,
    });

    this.pushNotification({
      userId: record.job.driverId,
      jobId,
      titleEn: `Price estimate: ₹${totalInr}`,
      titleHi: `अनुमानित खर्च: ₹${totalInr}`,
      bodyEn: 'Review and approve before repair completes.',
      bodyHi: 'कृपया काम पूरा होने से पहले कोट स्वीकार करें।',
    });

    emitJobUpdated(this.viewFor(record, 'driver', record.job.driverId));
    return { ok: true, job: this.viewFor(record, 'mechanic', mechanicId) };
  }

  public decideQuote(
    jobId: string,
    driverId: string,
    decision: 'approved' | 'rejected',
    requestId: string
  ): { ok: true; job: ServiceJob } | { ok: false; status: number; code: string } {
    const record = this.jobs.get(jobId);
    if (!record) return { ok: false, status: 404, code: 'JOB_NOT_FOUND' };
    if (record.job.driverId !== driverId) {
      return { ok: false, status: 403, code: 'FORBIDDEN' };
    }
    if (!record.job.quote || record.job.quote.status !== 'pending') {
      return { ok: false, status: 409, code: 'NO_PENDING_QUOTE' };
    }

    const now = new Date().toISOString();
    record.job.quote.status = decision;
    record.job.quote.decidedAt = now;
    record.job.updatedAt = now;

    store.appendAuditExternal({
      actorId: driverId,
      actorRole: 'driver',
      action: `job.quote_${decision}`,
      entityType: 'job',
      entityId: jobId,
      requestId,
      summary: `Driver ${decision} quote of ₹${record.job.quote.totalInr}`,
    });

    if (record.job.mechanicId) {
      this.pushNotification({
        userId: record.job.mechanicId,
        jobId,
        titleEn: `Quote ${decision}: ₹${record.job.quote.totalInr}`,
        titleHi: decision === 'approved' ? 'कोट स्वीकृत हुआ' : 'कोट अस्वीकृत हुआ',
        bodyEn: decision === 'approved' ? 'Proceed with repair.' : 'Revise estimate with driver.',
        bodyHi: decision === 'approved' ? 'अब मरम्मत शुरू करें।' : 'नया अनुमान भेजें।',
      });
    }

    emitJobUpdated(this.viewFor(record, 'driver', driverId));
    return { ok: true, job: this.viewFor(record, 'driver', driverId) };
  }

  public recordPayment(
    jobId: string,
    driverId: string,
    method: PaymentMethod,
    reference: string,
    requestId: string
  ): { ok: true; job: ServiceJob } | { ok: false; status: number; code: string } {
    const record = this.jobs.get(jobId);
    if (!record) return { ok: false, status: 404, code: 'JOB_NOT_FOUND' };
    if (record.job.driverId !== driverId) {
      return { ok: false, status: 403, code: 'FORBIDDEN' };
    }
    if (!record.job.quote || record.job.quote.status !== 'approved') {
      return { ok: false, status: 409, code: 'QUOTE_APPROVAL_REQUIRED' };
    }
    if (record.job.payment?.status === 'paid') {
      return { ok: true, job: this.viewFor(record, 'driver', driverId) };
    }

    // Server-authoritative amount strictly from approved quote
    const amountInr = record.job.quote.totalInr;
    const now = new Date().toISOString();
    const hasRazorpay = Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);

    const payment: JobPayment = {
      id: `pay-${crypto.randomUUID().slice(0, 8)}`,
      jobId,
      amountInr,
      method,
      status: method === 'razorpay' && hasRazorpay ? 'created' : 'paid',
      providerOrderId: method === 'razorpay' ? `order_${crypto.randomBytes(6).toString('hex')}` : null,
      providerRef:
        sanitizePlainText(reference, 80) ||
        `${method.toUpperCase()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      paidAt: method === 'razorpay' && hasRazorpay ? null : now,
      createdAt: now,
    };

    record.job.payment = payment;
    record.job.updatedAt = now;

    store.appendAuditExternal({
      actorId: driverId,
      actorRole: 'driver',
      action: 'job.payment_recorded',
      entityType: 'job',
      entityId: jobId,
      requestId,
      summary: `Payment ₹${amountInr} (${method}) — ${payment.status}`,
    });

    if (record.job.mechanicId) {
      this.pushNotification({
        userId: record.job.mechanicId,
        jobId,
        titleEn: `Payment received: ₹${amountInr}`,
        titleHi: `भुगतान प्राप्त: ₹${amountInr}`,
        bodyEn: `Method: ${method.replace('_', ' ')}`,
        bodyHi: `माध्यम: ${method.replace('_', ' ')}`,
      });
    }

    emitJobUpdated(this.viewFor(record, 'driver', driverId));
    return { ok: true, job: this.viewFor(record, 'driver', driverId) };
  }

  public rateJob(
    jobId: string,
    driverId: string,
    stars: number,
    comment: string,
    requestId: string
  ): { ok: true; job: ServiceJob } | { ok: false; status: number; code: string } {
    const record = this.jobs.get(jobId);
    if (!record) return { ok: false, status: 404, code: 'JOB_NOT_FOUND' };
    if (record.job.driverId !== driverId) {
      return { ok: false, status: 403, code: 'FORBIDDEN' };
    }
    if (record.job.status !== 'completed' || !record.job.mechanicId) {
      return { ok: false, status: 409, code: 'JOB_NOT_COMPLETED' };
    }
    if (record.job.rating) {
      return { ok: false, status: 409, code: 'ALREADY_RATED' };
    }

    const now = new Date().toISOString();
    record.job.rating = {
      id: `rt-${crypto.randomUUID().slice(0, 8)}`,
      jobId,
      driverId,
      mechanicId: record.job.mechanicId,
      stars,
      comment: sanitizePlainText(comment, 300),
      createdAt: now,
    };
    record.job.updatedAt = now;

    // Recompute mechanic's overall average rating
    const mechId = record.job.mechanicId;
    const mechRatings: number[] = [];
    let mechCompleted = 0;
    for (const r of this.jobs.values()) {
      if (r.job.mechanicId === mechId && r.job.status === 'completed') {
        mechCompleted += 1;
      }
      if (r.job.mechanicId === mechId && r.job.rating) {
        mechRatings.push(r.job.rating.stars);
      }
    }
    if (mechRatings.length > 0) {
      const avg = Math.round((mechRatings.reduce((a, b) => a + b, 0) / mechRatings.length) * 10) / 10;
      store.updateMechanicStats(mechId, avg, Math.max(mechCompleted, 0));
      record.job.mechanicRatingAvg = avg;
    }

    store.appendAuditExternal({
      actorId: driverId,
      actorRole: 'driver',
      action: 'job.rated',
      entityType: 'job',
      entityId: jobId,
      requestId,
      summary: `Rated ${stars}/5 stars`,
    });

    emitJobUpdated(this.viewFor(record, 'driver', driverId));
    return { ok: true, job: this.viewFor(record, 'driver', driverId) };
  }

  public raiseDispute(
    jobId: string,
    userId: string,
    role: UserRole,
    reason: string,
    requestId: string
  ): { ok: true; job: ServiceJob } | { ok: false; status: number; code: string } {
    const record = this.jobs.get(jobId);
    if (!record) return { ok: false, status: 404, code: 'JOB_NOT_FOUND' };
    if (role !== 'admin' && record.job.driverId !== userId && record.job.mechanicId !== userId) {
      return { ok: false, status: 403, code: 'FORBIDDEN' };
    }
    if (record.job.dispute && record.job.dispute.status === 'open') {
      return { ok: false, status: 409, code: 'DISPUTE_ALREADY_OPEN' };
    }

    const user = store.getUserById(userId);
    const now = new Date().toISOString();
    const dispute: JobDispute = {
      id: `dsp-${crypto.randomUUID().slice(0, 8)}`,
      jobId,
      raisedById: userId,
      raisedByName: user?.name || role,
      raisedByRole: role,
      reason: sanitizePlainText(reason, 400),
      status: 'open',
      resolutionNotes: null,
      resolvedBy: null,
      createdAt: now,
      resolvedAt: null,
    };
    record.job.dispute = dispute;
    record.job.updatedAt = now;

    store.appendAuditExternal({
      actorId: userId,
      actorRole: role,
      action: 'dispute.opened',
      entityType: 'job',
      entityId: jobId,
      requestId,
      summary: `Dispute raised: ${dispute.reason.slice(0, 80)}`,
    });

    emitDisputeUpdated(dispute);
    emitJobUpdated(this.viewFor(record, 'driver', record.job.driverId));
    return { ok: true, job: this.viewFor(record, role, userId) };
  }

  public resolveDispute(
    jobId: string,
    adminId: string,
    resolutionNotes: string,
    requestId: string
  ): { ok: true; job: ServiceJob } | { ok: false; status: number; code: string } {
    const record = this.jobs.get(jobId);
    if (!record || !record.job.dispute) {
      return { ok: false, status: 404, code: 'DISPUTE_NOT_FOUND' };
    }
    const now = new Date().toISOString();
    record.job.dispute.status = 'resolved';
    record.job.dispute.resolutionNotes = sanitizePlainText(resolutionNotes, 400);
    record.job.dispute.resolvedBy = adminId;
    record.job.dispute.resolvedAt = now;
    record.job.updatedAt = now;

    store.appendAuditExternal({
      actorId: adminId,
      actorRole: 'admin',
      action: 'dispute.resolved',
      entityType: 'job',
      entityId: jobId,
      requestId,
      summary: `Dispute resolved: ${record.job.dispute.resolutionNotes.slice(0, 80)}`,
    });

    emitDisputeUpdated(record.job.dispute);
    emitJobUpdated(this.viewFor(record, 'driver', record.job.driverId));
    return { ok: true, job: this.viewFor(record, 'admin', adminId) };
  }

  public cancelJob(
    jobId: string,
    userId: string,
    role: UserRole,
    reason: string,
    requestId: string
  ): { ok: true; job: ServiceJob } | { ok: false; status: number; code: string } {
    const record = this.jobs.get(jobId);
    if (!record) return { ok: false, status: 404, code: 'JOB_NOT_FOUND' };
    if (role !== 'admin' && record.job.driverId !== userId && record.job.mechanicId !== userId) {
      return { ok: false, status: 403, code: 'FORBIDDEN' };
    }
    if (!canTransitionJobState(record.job.status, 'cancelled')) {
      return { ok: false, status: 409, code: 'CANNOT_CANCEL_NOW' };
    }

    const now = new Date().toISOString();
    record.job.status = 'cancelled';
    record.job.cancelledByRole = role;
    record.job.cancelReason = sanitizePlainText(reason, 240);
    record.job.cancelledAt = now;
    record.job.updatedAt = now;
    this.revokeShareLinkInternal(jobId);

    store.appendAuditExternal({
      actorId: userId,
      actorRole: role,
      action: 'job.cancelled',
      entityType: 'job',
      entityId: jobId,
      requestId,
      summary: `Job cancelled by ${role}: ${record.job.cancelReason}`,
    });

    emitJobUpdated(this.viewFor(record, 'driver', record.job.driverId));
    return { ok: true, job: this.viewFor(record, role, userId) };
  }

  public addChatMessage(
    jobId: string,
    userId: string,
    role: UserRole,
    text: string
  ): { ok: true; message: JobChatMessage } | { ok: false; status: number; code: string } {
    const record = this.jobs.get(jobId);
    if (!record) return { ok: false, status: 404, code: 'JOB_NOT_FOUND' };
    if (!this.canUserAccessJob(userId, role, jobId)) {
      return { ok: false, status: 403, code: 'FORBIDDEN' };
    }
    const user = store.getUserById(userId);
    const message: JobChatMessage = {
      id: `msg-${crypto.randomUUID().slice(0, 10)}`,
      jobId,
      senderId: userId,
      senderName: user?.name || role,
      senderRole: role,
      text: sanitizePlainText(text, 400),
      createdAt: new Date().toISOString(),
    };
    const list = this.chatByJob.get(jobId) ?? [];
    list.push(message);
    this.chatByJob.set(jobId, list.slice(-200));
    emitChatMessage(jobId, record.job.driverId, record.job.mechanicId, message);
    return { ok: true, message };
  }

  public getChatMessages(jobId: string, userId: string, role: UserRole): JobChatMessage[] | null {
    if (!this.canUserAccessJob(userId, role, jobId)) return null;
    return this.chatByJob.get(jobId) ?? [];
  }

  public getMediaBlob(
    mediaId: string,
    userId: string,
    role: UserRole
  ): { mimeType: string; bytes: Buffer } | null {
    const blob = this.mediaBlobs.get(mediaId);
    if (!blob) return null;
    if (!this.canUserAccessJob(userId, role, blob.jobId)) return null;
    return { mimeType: blob.attachment.mimeType, bytes: blob.bytes };
  }

  public createShareLink(
    jobId: string,
    driverId: string,
    baseUrl: string
  ): { ok: true; link: JobShareLink } | { ok: false; status: number; code: string } {
    const record = this.jobs.get(jobId);
    if (!record) return { ok: false, status: 404, code: 'JOB_NOT_FOUND' };
    if (record.job.driverId !== driverId) {
      return { ok: false, status: 403, code: 'FORBIDDEN' };
    }
    if (!['requested', 'accepted', 'en_route', 'arrived', 'repairing'].includes(record.job.status)) {
      return { ok: false, status: 409, code: 'JOB_NOT_ACTIVE' };
    }

    // Revoke previous active token if any
    this.revokeShareLinkInternal(jobId);

    const token = crypto.randomBytes(18).toString('base64url');
    const expiresAtMs = Date.now() + SHARE_TTL_MS;
    this.shareByToken.set(token, { token, jobId, expiresAtMs, revoked: false });
    this.shareTokenByJob.set(jobId, token);
    record.job.shareLinkActive = true;
    record.job.updatedAt = new Date().toISOString();

    const cleanBase = baseUrl.replace(/\/+$/, '');
    return {
      ok: true,
      link: {
        token,
        expiresAt: new Date(expiresAtMs).toISOString(),
        revoked: false,
        shareUrl: `${cleanBase || ''}/?share=${encodeURIComponent(token)}`,
      },
    };
  }

  private revokeShareLinkInternal(jobId: string): void {
    const token = this.shareTokenByJob.get(jobId);
    if (token) {
      const entry = this.shareByToken.get(token);
      if (entry) entry.revoked = true;
      this.shareTokenByJob.delete(jobId);
    }
    const record = this.jobs.get(jobId);
    if (record) record.job.shareLinkActive = false;
  }

  public revokeShareLink(jobId: string, driverId: string): boolean {
    const record = this.jobs.get(jobId);
    if (!record || record.job.driverId !== driverId) return false;
    this.revokeShareLinkInternal(jobId);
    emitJobUpdated(this.viewFor(record, 'driver', driverId));
    return true;
  }

  public getPublicShareTrack(token: string): ShareTrackPayload | null {
    const entry = this.shareByToken.get(token);
    if (!entry || entry.revoked || Date.now() > entry.expiresAtMs) return null;
    const record = this.jobs.get(entry.jobId);
    if (!record) return null;
    // DPDP Act: stop sharing live coordinates immediately once job completes/cancels
    if (!['requested', 'accepted', 'en_route', 'arrived', 'repairing'].includes(record.job.status)) {
      return null;
    }

    return {
      jobId: record.job.id,
      status: record.job.status,
      problemType: record.job.problemType,
      landmark: record.job.landmark,
      driverFirstName: (record.job.driverName || 'Driver').split(' ')[0],
      vehicleType: record.job.vehicleType,
      driverLocation: record.job.driverLocation,
      mechanicFirstName: record.job.mechanicName
        ? record.job.mechanicName.split(' ')[0]
        : null,
      mechanicShopName: record.job.mechanicShopName,
      mechanicLocation: record.job.mechanicLocation,
      distanceKm: record.job.distanceKm,
      etaMinutes: record.job.etaMinutes,
      updatedAt: record.job.updatedAt,
      expiresAt: new Date(entry.expiresAtMs).toISOString(),
    };
  }

  public getNotifications(userId: string): AppNotification[] {
    return this.notifications.get(userId) ?? [];
  }

  public markAllNotificationsRead(userId: string): void {
    const list = this.notifications.get(userId) ?? [];
    for (const n of list) n.read = true;
  }

  public getAdminJobs(): ServiceJob[] {
    return Array.from(this.jobs.values())
      .sort((a, b) => b.job.createdAt.localeCompare(a.job.createdAt))
      .map((r) => this.viewFor(r, 'admin', 'admin'));
  }

  public getAdminDisputes(): Array<{ job: ServiceJob; dispute: JobDispute }> {
    return Array.from(this.jobs.values())
      .filter((r) => r.job.dispute !== null)
      .sort((a, b) => (b.job.dispute?.createdAt ?? '').localeCompare(a.job.dispute?.createdAt ?? ''))
      .map((r) => ({
        job: this.viewFor(r, 'admin', 'admin'),
        dispute: r.job.dispute!,
      }));
  }

  public getJobMetrics() {
    let activeJobs = 0;
    let escalatedJobs = 0;
    let completedJobsTotal = 0;
    let openDisputes = 0;
    let completedRevenueInr = 0;

    for (const r of this.jobs.values()) {
      const s = r.job.status;
      if (['requested', 'accepted', 'en_route', 'arrived', 'repairing'].includes(s)) {
        activeJobs += 1;
      }
      if (s === 'requested' && r.job.escalatedToAdmin) escalatedJobs += 1;
      if (s === 'completed') {
        completedJobsTotal += 1;
        completedRevenueInr += r.job.payment?.status === 'paid'
          ? r.job.payment.amountInr
          : r.job.quote?.totalInr ?? 0;
      }
      if (r.job.dispute?.status === 'open') openDisputes += 1;
    }

    return {
      activeJobs,
      escalatedJobs,
      completedJobsTotal,
      openDisputes,
      completedRevenueInr,
    };
  }
}

export const jobsStore = new JobsStore();
