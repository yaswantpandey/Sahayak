import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AdminAnalytics,
  AdminMechanicQueueItem,
  AuditLogEntry,
  ConsentPurpose,
  ConsentRecord,
  DriverProfile,
  KycDocType,
  KycDocumentSummary,
  Language,
  MechanicProfile,
  ProblemType,
  UserAccount,
  UserRole,
  VehicleType,
} from '../src/shared/types.ts';
import {
  getNextKycStatusAfterUpload,
  hasRequiredDpdpConsents,
  isValidKycReviewTransition,
  maskIdNumber,
  sanitizePlainText,
} from '../src/shared/validation.ts';

interface StoredOtp {
  salt: string;
  hash: string;
  expiresAtMs: number;
  resendAfterMs: number;
  attempts: number;
}

interface StoredKycBlob {
  doc: KycDocumentSummary;
  bytes: Buffer;
}

const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_RESEND_COOLDOWN_MS = 30 * 1000;
const MAX_OTP_ATTEMPTS = 5;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const MAX_OTP_PER_PHONE_WINDOW = 5;
const MAX_OTP_PER_IP_WINDOW = 25;

// Pre-seeded realistic NH-48 corridor accounts so Sprint 1 workflows are immediately testable via real OTP
const SEEDED_ADMIN_PHONES = new Set<string>(['+919999000001']);

function getConfiguredAdminPhones(): Set<string> {
  const combined = new Set<string>(process.env.NODE_ENV === 'production' || process.env.VERCEL ? [] : SEEDED_ADMIN_PHONES);
  const envRaw = process.env.ADMIN_PHONES ?? '';
  for (const part of envRaw.split(',')) {
    const trimmed = part.trim();
    if (trimmed) combined.add(trimmed);
  }
  return combined;
}

function hashOtp(otp: string, salt: string): string {
  return crypto.scryptSync(otp, salt, 32).toString('hex');
}

function safeAssetBuffer(fileName: string): Buffer | null {
  try {
    const baseDir = path.resolve(process.cwd(), 'src', 'assets', 'images');
    const resolved = path.resolve(baseDir, fileName);
    if (!resolved.startsWith(baseDir + path.sep)) return null;
    if (!fs.existsSync(resolved)) return null;
    return fs.readFileSync(resolved);
  } catch {
    return null;
  }
}

class SahayakStore {
  private users = new Map<string, UserAccount>();
  private userIdByPhone = new Map<string, string>();
  private userIdByEmail = new Map<string, string>();
  private driverProfiles = new Map<string, DriverProfile>();
  private mechanicProfiles = new Map<string, MechanicProfile>();
  private kycDocs = new Map<string, StoredKycBlob>();
  private consents = new Map<string, ConsentRecord[]>();
  private auditLogs: AuditLogEntry[] = [];
  private nextAuditId = 1;

  private otps = new Map<string, StoredOtp>();
  private phoneRequests = new Map<string, number[]>();
  private ipRequests = new Map<string, number[]>();

  constructor() {
    if (process.env.NODE_ENV !== 'production' && !process.env.VERCEL) this.seedInitialData();
  }

  private seedInitialData(): void {
    const now = new Date().toISOString();
    const earlier = new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString();

    // 1. Seeded Driver
    const driverId = 'usr-driver-ramesh';
    this.users.set(driverId, {
      id: driverId,
      phoneE164: '+919876543210',
      role: 'driver',
      name: 'Ramesh Yadav',
      lang: 'hi',
      status: 'active',
      createdAt: earlier,
      updatedAt: earlier,
    });
    this.userIdByPhone.set('+919876543210', driverId);
    this.driverProfiles.set(driverId, {
      userId: driverId,
      vehicleType: 'HCV',
      vehicleRegNo: 'HR 55 AQ 7843',
      emergencyContactName: 'Sunita Yadav',
      emergencyContactPhone: '+919876500112',
      updatedAt: earlier,
    });
    this.recordConsentsInternal(driverId, ['terms_service', 'location_active_job'], '1.0', earlier);

    // 2. Seeded Verified Mechanic
    const mechVerifiedId = 'usr-mech-imran';
    this.users.set(mechVerifiedId, {
      id: mechVerifiedId,
      phoneE164: '+919822334455',
      role: 'mechanic',
      name: 'Imran Khan',
      lang: 'hi',
      status: 'active',
      createdAt: earlier,
      updatedAt: earlier,
    });
    this.userIdByPhone.set('+919822334455', mechVerifiedId);
    this.mechanicProfiles.set(mechVerifiedId, {
      userId: mechVerifiedId,
      shopName: 'Highway Heavy Motors',
      highwayCorridor: 'NH-48 Delhi–Jaipur',
      landmark: 'Near Shahpura Toll Plaza, Km 114',
      shopLocation: { lat: 27.386, lng: 75.962 },
      skills: ['tyre', 'brake', 'engine'],
      serviceRadiusKm: 30,
      isOnline: true,
      kycStatus: 'verified',
      kycRejectionReason: null,
      kycReviewedBy: 'usr-admin-priya',
      kycReviewedAt: earlier,
      ratingAvg: 4.8,
      completedJobs: 46,
      updatedAt: earlier,
    });
    this.recordConsentsInternal(
      mechVerifiedId,
      ['terms_service', 'location_active_job', 'kyc_verification', 'notifications'],
      '1.0',
      earlier
    );

    const workshopBytes = safeAssetBuffer('mechanic_workshop_kyc_1798521791753.jpg');
    const makeWorkshopDoc = (id: string, mechanicId: string, uploadedAt: string): StoredKycBlob => {
      const bytes = workshopBytes ?? Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
      return {
        doc: {
          id,
          mechanicId,
          docType: 'workshop_photo',
          maskedNumber: '',
          fileName: 'workshop_bay_nh48.jpg',
          mimeType: 'image/jpeg',
          sizeBytes: bytes.length,
          uploadedAt,
          hasPreview: Boolean(workshopBytes),
        },
        bytes,
      };
    };

    this.kycDocs.set('doc-imran-id', {
      doc: {
        id: 'doc-imran-id',
        mechanicId: mechVerifiedId,
        docType: 'gov_id',
        maskedNumber: '••••7821',
        fileName: 'gov_id_verified.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 245760,
        uploadedAt: earlier,
        hasPreview: false,
      },
      bytes: Buffer.from('%PDF-1.4\n'),
    });
    this.kycDocs.set('doc-imran-shop', makeWorkshopDoc('doc-imran-shop', mechVerifiedId, earlier));

    // 3. Seeded Pending KYC Mechanic (with real workshop photo preview for Admin review)
    const mechPendingId = 'usr-mech-harpreet';
    this.users.set(mechPendingId, {
      id: mechPendingId,
      phoneE164: '+919811122233',
      role: 'mechanic',
      name: 'Harpreet Singh',
      lang: 'hi',
      status: 'active',
      createdAt: earlier,
      updatedAt: now,
    });
    this.userIdByPhone.set('+919811122233', mechPendingId);
    this.mechanicProfiles.set(mechPendingId, {
      userId: mechPendingId,
      shopName: 'Guru Nanak Truck Garage',
      highwayCorridor: 'NH-48 Delhi–Jaipur',
      landmark: 'Opp. Behror Bypass Dhaba, Km 129',
      shopLocation: { lat: 27.889, lng: 76.283 },
      skills: ['tyre', 'battery', 'electrical', 'towing'],
      serviceRadiusKm: 40,
      isOnline: false,
      kycStatus: 'pending_verification',
      kycRejectionReason: null,
      kycReviewedBy: null,
      kycReviewedAt: null,
      ratingAvg: 0,
      completedJobs: 0,
      updatedAt: now,
    });
    this.recordConsentsInternal(
      mechPendingId,
      ['terms_service', 'location_active_job', 'kyc_verification'],
      '1.0',
      earlier
    );
    this.kycDocs.set('doc-harpreet-id', {
      doc: {
        id: 'doc-harpreet-id',
        mechanicId: mechPendingId,
        docType: 'gov_id',
        maskedNumber: '••••3491',
        fileName: 'id_card_masked.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 312400,
        uploadedAt: now,
        hasPreview: false,
      },
      bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
    });
    this.kycDocs.set('doc-harpreet-shop', makeWorkshopDoc('doc-harpreet-shop', mechPendingId, now));

    // 4. Seeded Pending KYC Mechanic #2
    const mechPending2Id = 'usr-mech-rajesh';
    this.users.set(mechPending2Id, {
      id: mechPending2Id,
      phoneE164: '+919833445566',
      role: 'mechanic',
      name: 'Rajesh Sharma',
      lang: 'en',
      status: 'active',
      createdAt: earlier,
      updatedAt: now,
    });
    this.userIdByPhone.set('+919833445566', mechPending2Id);
    this.mechanicProfiles.set(mechPending2Id, {
      userId: mechPending2Id,
      shopName: 'Kotputli Diesel & Brake Works',
      highwayCorridor: 'NH-48 Delhi–Jaipur',
      landmark: 'Khatu Shyam Mod, Km 106',
      shopLocation: { lat: 27.705, lng: 76.197 },
      skills: ['engine', 'brake', 'fuel'],
      serviceRadiusKm: 25,
      isOnline: false,
      kycStatus: 'pending_verification',
      kycRejectionReason: null,
      kycReviewedBy: null,
      kycReviewedAt: null,
      ratingAvg: 0,
      completedJobs: 0,
      updatedAt: now,
    });
    this.recordConsentsInternal(
      mechPending2Id,
      ['terms_service', 'location_active_job', 'kyc_verification'],
      '1.0',
      earlier
    );
    this.kycDocs.set('doc-rajesh-pan', {
      doc: {
        id: 'doc-rajesh-pan',
        mechanicId: mechPending2Id,
        docType: 'pan',
        maskedNumber: '••••412K',
        fileName: 'pan_card.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 184320,
        uploadedAt: now,
        hasPreview: false,
      },
      bytes: Buffer.from('%PDF-1.4\n'),
    });
    this.kycDocs.set('doc-rajesh-shop', makeWorkshopDoc('doc-rajesh-shop', mechPending2Id, now));

    // 5. Seeded Admin
    const adminId = 'usr-admin-priya';
    this.users.set(adminId, {
      id: adminId,
      phoneE164: '+919999000001',
      role: 'admin',
      name: 'Priya Nair',
      lang: 'en',
      status: 'active',
      createdAt: earlier,
      updatedAt: earlier,
    });
    this.userIdByPhone.set('+919999000001', adminId);

    this.appendAudit({
      actorId: adminId,
      actorRole: 'admin',
      action: 'kyc.approved',
      entityType: 'mechanic_profile',
      entityId: mechVerifiedId,
      requestId: 'seed-001',
      summary: 'Approved KYC for Imran Khan (Highway Heavy Motors)',
      metadata: { decision: 'verified', corridor: 'NH-48 Delhi–Jaipur' },
    });
  }

  private recordConsentsInternal(
    userId: string,
    purposes: ConsentPurpose[],
    policyVersion: string,
    timestamp: string
  ): ConsentRecord[] {
    const existing = this.consents.get(userId) ?? [];
    for (const purpose of purposes) {
      const alreadyActive = existing.find((c) => c.purpose === purpose && c.revokedAt === null);
      if (!alreadyActive) {
        existing.push({
          id: crypto.randomUUID(),
          userId,
          purpose,
          policyVersion,
          grantedAt: timestamp,
          revokedAt: null,
        });
      }
    }
    this.consents.set(userId, existing);
    return existing;
  }

  public appendAudit(params: {
    actorId: string | null;
    actorRole: UserRole | null;
    action: string;
    entityType: string;
    entityId: string;
    requestId: string;
    summary: string;
    metadata?: Record<string, string | number | boolean | null>;
  }): AuditLogEntry {
    const actor = params.actorId ? this.users.get(params.actorId) : null;
    const entry: AuditLogEntry = {
      id: this.nextAuditId++,
      actorId: params.actorId,
      actorName: actor ? actor.name || actor.phoneE164 : 'System',
      actorRole: params.actorRole,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId,
      requestId: params.requestId,
      summary: sanitizePlainText(params.summary, 240),
      metadata: params.metadata ?? {},
      createdAt: new Date().toISOString(),
    };
    this.auditLogs.unshift(entry);
    return entry;
  }

  private pruneWindow(arr: number[], nowMs: number): number[] {
    return arr.filter((t) => nowMs - t < RATE_WINDOW_MS);
  }

  public requestOtp(phoneE164: string, ip: string): {
    ok: true;
    expiresInSeconds: number;
    resendCooldownSeconds: number;
    devOtpPreview?: string;
  } | { ok: false; status: number; code: string; retryAfterSeconds?: number } {
    const nowMs = Date.now();
    const existingOtp = this.otps.get(phoneE164);
    if (existingOtp && existingOtp.resendAfterMs > nowMs) {
      return {
        ok: false,
        status: 429,
        code: 'OTP_COOLDOWN',
        retryAfterSeconds: Math.ceil((existingOtp.resendAfterMs - nowMs) / 1000),
      };
    }

    const phoneHits = this.pruneWindow(this.phoneRequests.get(phoneE164) ?? [], nowMs);
    if (phoneHits.length >= MAX_OTP_PER_PHONE_WINDOW) {
      return { ok: false, status: 429, code: 'RATE_LIMIT_PHONE', retryAfterSeconds: 60 };
    }

    const ipHits = this.pruneWindow(this.ipRequests.get(ip) ?? [], nowMs);
    if (ipHits.length >= MAX_OTP_PER_IP_WINDOW) {
      return { ok: false, status: 429, code: 'RATE_LIMIT_IP', retryAfterSeconds: 60 };
    }

    phoneHits.push(nowMs);
    ipHits.push(nowMs);
    this.phoneRequests.set(phoneE164, phoneHits);
    this.ipRequests.set(ip, ipHits);

    const otp = crypto.randomInt(100000, 1000000).toString();
    const salt = crypto.randomBytes(16).toString('hex');
    this.otps.set(phoneE164, {
      salt,
      hash: hashOtp(otp, salt),
      expiresAtMs: nowMs + OTP_TTL_MS,
      resendAfterMs: nowMs + OTP_RESEND_COOLDOWN_MS,
      attempts: 0,
    });

    const isPreviewMode =
      process.env.NODE_ENV !== 'production' && !process.env.SMS_API_KEY;

    return {
      ok: true,
      expiresInSeconds: OTP_TTL_MS / 1000,
      resendCooldownSeconds: OTP_RESEND_COOLDOWN_MS / 1000,
      ...(isPreviewMode ? { devOtpPreview: otp } : {}),
    };
  }

  public verifyOtpAndUpsertUser(params: {
    phoneE164: string;
    otp: string;
    requestedRole?: UserRole;
    lang?: Language;
    requestId: string;
  }):
    | { ok: true; user: UserAccount; isNewUser: boolean }
    | { ok: false; status: number; code: string } {
    const record = this.otps.get(params.phoneE164);
    const nowMs = Date.now();
    if (!record || record.expiresAtMs < nowMs) {
      this.otps.delete(params.phoneE164);
      return { ok: false, status: 400, code: 'OTP_EXPIRED' };
    }
    if (record.attempts >= MAX_OTP_ATTEMPTS) {
      this.otps.delete(params.phoneE164);
      return { ok: false, status: 429, code: 'OTP_MAX_ATTEMPTS' };
    }

    const candidateHash = Buffer.from(hashOtp(params.otp, record.salt), 'hex');
    const storedHash = Buffer.from(record.hash, 'hex');
    if (
      candidateHash.length !== storedHash.length ||
      !crypto.timingSafeEqual(candidateHash, storedHash)
    ) {
      record.attempts += 1;
      return { ok: false, status: 400, code: 'OTP_INVALID' };
    }

    // Consume OTP immediately (single-use)
    this.otps.delete(params.phoneE164);

    const existingId = this.userIdByPhone.get(params.phoneE164);
    if (existingId) {
      const user = this.users.get(existingId);
      if (!user || user.status === 'deleted') {
        return { ok: false, status: 403, code: 'ACCOUNT_DISABLED' };
      }
      if (user.status === 'suspended') {
        return { ok: false, status: 403, code: 'ACCOUNT_SUSPENDED' };
      }
      this.appendAudit({
        actorId: user.id,
        actorRole: user.role,
        action: 'auth.login',
        entityType: 'user',
        entityId: user.id,
        requestId: params.requestId,
        summary: `OTP sign-in for ${user.role}`,
      });
      return { ok: true, user, isNewUser: false };
    }

    // Role elevation guard: admin role is strictly allowlisted server-side
    const adminAllowlist = getConfiguredAdminPhones();
    let assignedRole: UserRole = params.requestedRole === 'mechanic' ? 'mechanic' : 'driver';
    if (adminAllowlist.has(params.phoneE164)) {
      assignedRole = 'admin';
    }

    const now = new Date().toISOString();
    const userId = `usr-${crypto.randomUUID()}`;
    const user: UserAccount = {
      id: userId,
      phoneE164: params.phoneE164,
      role: assignedRole,
      name: '',
      lang: params.lang ?? 'hi',
      status: 'active',
      createdAt: now,
      updatedAt: now,
    };
    this.users.set(userId, user);
    this.userIdByPhone.set(params.phoneE164, userId);

    if (assignedRole === 'driver') {
      this.driverProfiles.set(userId, {
        userId,
        vehicleType: 'HCV',
        vehicleRegNo: '',
        emergencyContactName: '',
        emergencyContactPhone: '',
        updatedAt: now,
      });
    } else if (assignedRole === 'mechanic') {
      this.mechanicProfiles.set(userId, {
        userId,
        shopName: '',
        highwayCorridor: 'NH-48 Delhi–Jaipur',
        landmark: '',
        shopLocation: null,
        skills: ['tyre'],
        serviceRadiusKm: 25,
        isOnline: false,
        kycStatus: 'unsubmitted',
        kycRejectionReason: null,
        kycReviewedBy: null,
        kycReviewedAt: null,
        ratingAvg: 0,
        completedJobs: 0,
        updatedAt: now,
      });
    }

    this.appendAudit({
      actorId: userId,
      actorRole: assignedRole,
      action: 'auth.register',
      entityType: 'user',
      entityId: userId,
      requestId: params.requestId,
      summary: `New ${assignedRole} account registered via OTP`,
    });

    return { ok: true, user, isNewUser: true };
  }

  public upsertGoogleUser(params: {
    email: string;
    name: string;
    requestedRole?: UserRole;
    isAdminEmail: boolean;
    lang?: Language;
    requestId: string;
  }):
    | { ok: true; user: UserAccount; isNewUser: boolean }
    | { ok: false; status: number; code: string } {
    const email = params.email.trim().toLowerCase();
    const existingId = this.userIdByEmail.get(email);
    if (existingId) {
      const user = this.users.get(existingId);
      if (!user || user.status === 'deleted') {
        return { ok: false, status: 403, code: 'ACCOUNT_DISABLED' };
      }
      if (user.status === 'suspended') {
        return { ok: false, status: 403, code: 'ACCOUNT_SUSPENDED' };
      }
      this.appendAudit({
        actorId: user.id,
        actorRole: user.role,
        action: 'auth.google_login',
        entityType: 'user',
        entityId: user.id,
        requestId: params.requestId,
        summary: `Google sign-in via Supabase (${user.role})`,
      });
      return { ok: true, user, isNewUser: false };
    }

    const assignedRole: UserRole = params.isAdminEmail
      ? 'admin'
      : params.requestedRole === 'mechanic'
      ? 'mechanic'
      : 'driver';

    const now = new Date().toISOString();
    const userId = `usr-${crypto.randomUUID()}`;
    const user: UserAccount = {
      id: userId,
      phoneE164: '',
      email,
      authProvider: 'google',
      role: assignedRole,
      name: sanitizePlainText(params.name, 80),
      lang: params.lang ?? 'en',
      status: 'active',
      createdAt: now,
      updatedAt: now,
    };
    this.users.set(userId, user);
    this.userIdByEmail.set(email, userId);

    if (assignedRole === 'driver') {
      this.driverProfiles.set(userId, {
        userId,
        vehicleType: 'HCV',
        vehicleRegNo: '',
        emergencyContactName: '',
        emergencyContactPhone: '',
        updatedAt: now,
      });
    } else if (assignedRole === 'mechanic') {
      this.mechanicProfiles.set(userId, {
        userId,
        shopName: '',
        highwayCorridor: 'NH-48 Delhi–Jaipur',
        landmark: '',
        shopLocation: null,
        skills: ['tyre'],
        serviceRadiusKm: 25,
        isOnline: false,
        kycStatus: 'unsubmitted',
        kycRejectionReason: null,
        kycReviewedBy: null,
        kycReviewedAt: null,
        ratingAvg: 0,
        completedJobs: 0,
        updatedAt: now,
      });
    }

    this.appendAudit({
      actorId: userId,
      actorRole: assignedRole,
      action: 'auth.google_register',
      entityType: 'user',
      entityId: userId,
      requestId: params.requestId,
      summary: `New ${assignedRole} account registered via Google (Supabase)`,
    });

    return { ok: true, user, isNewUser: true };
  }

  public getUserHydrated(userId: string): {
    user: UserAccount;
    driverProfile: DriverProfile | null;
    mechanicProfile: MechanicProfile | null;
    kycDocuments: KycDocumentSummary[];
    consents: ConsentRecord[];
    hasRequiredConsents: boolean;
  } | null {
    const user = this.users.get(userId);
    if (!user || user.status === 'deleted') return null;
    const consents = this.consents.get(userId) ?? [];
    const docs = Array.from(this.kycDocs.values())
      .filter((entry) => entry.doc.mechanicId === userId)
      .map((entry) => entry.doc);

    return {
      user,
      driverProfile: this.driverProfiles.get(userId) ?? null,
      mechanicProfile: this.mechanicProfiles.get(userId) ?? null,
      kycDocuments: docs,
      consents,
      hasRequiredConsents: hasRequiredDpdpConsents(consents, user.role),
    };
  }

  public updateUser(userId: string, patch: { name?: string; lang?: Language }): UserAccount | null {
    const user = this.users.get(userId);
    if (!user) return null;
    if (patch.name !== undefined) {
      user.name = sanitizePlainText(patch.name, 80);
    }
    if (patch.lang !== undefined) {
      user.lang = patch.lang;
    }
    user.updatedAt = new Date().toISOString();
    return user;
  }

  public grantConsents(
    userId: string,
    purposes: ConsentPurpose[],
    policyVersion: string,
    requestId: string
  ): ConsentRecord[] | null {
    const user = this.users.get(userId);
    if (!user) return null;
    const records = this.recordConsentsInternal(
      userId,
      purposes,
      sanitizePlainText(policyVersion, 20),
      new Date().toISOString()
    );
    this.appendAudit({
      actorId: userId,
      actorRole: user.role,
      action: 'dpdp.consent_granted',
      entityType: 'user',
      entityId: userId,
      requestId,
      summary: `DPDP consent recorded (${purposes.join(', ')})`,
      metadata: { policyVersion },
    });
    return records;
  }

  public updateDriverProfile(
    userId: string,
    input: {
      vehicleType: VehicleType;
      vehicleRegNo: string;
      emergencyContactName: string;
      emergencyContactPhone: string;
    },
    requestId: string
  ): DriverProfile | null {
    const user = this.users.get(userId);
    if (!user || user.role !== 'driver') return null;
    const updated: DriverProfile = {
      userId,
      vehicleType: input.vehicleType,
      vehicleRegNo: sanitizePlainText(input.vehicleRegNo, 20).toUpperCase(),
      emergencyContactName: sanitizePlainText(input.emergencyContactName, 80),
      emergencyContactPhone: sanitizePlainText(input.emergencyContactPhone, 20),
      updatedAt: new Date().toISOString(),
    };
    this.driverProfiles.set(userId, updated);
    this.appendAudit({
      actorId: userId,
      actorRole: 'driver',
      action: 'driver.profile_updated',
      entityType: 'driver_profile',
      entityId: userId,
      requestId,
      summary: `Updated driver vehicle profile (${updated.vehicleType})`,
    });
    return updated;
  }

  public updateMechanicProfile(
    userId: string,
    input: {
      shopName: string;
      highwayCorridor: string;
      landmark: string;
      skills: ProblemType[];
      serviceRadiusKm: number;
      shopLocation: { lat: number; lng: number } | null;
    },
    requestId: string
  ): MechanicProfile | null {
    const current = this.mechanicProfiles.get(userId);
    if (!current) return null;
    const updated: MechanicProfile = {
      ...current,
      shopName: sanitizePlainText(input.shopName, 100),
      highwayCorridor: sanitizePlainText(input.highwayCorridor, 100),
      landmark: sanitizePlainText(input.landmark, 160),
      skills: Array.from(new Set(input.skills)),
      serviceRadiusKm: input.serviceRadiusKm,
      shopLocation: input.shopLocation,
      updatedAt: new Date().toISOString(),
    };
    this.mechanicProfiles.set(userId, updated);
    this.appendAudit({
      actorId: userId,
      actorRole: 'mechanic',
      action: 'mechanic.profile_updated',
      entityType: 'mechanic_profile',
      entityId: userId,
      requestId,
      summary: `Updated shop profile & ${updated.skills.length} skills`,
      metadata: { serviceRadiusKm: updated.serviceRadiusKm },
    });
    return updated;
  }

  public addKycDocument(params: {
    mechanicId: string;
    docType: KycDocType;
    idNumber: string;
    fileName: string;
    mimeType: string;
    bytes: Buffer;
    requestId: string;
  }): { doc: KycDocumentSummary; profile: MechanicProfile } | null {
    const profile = this.mechanicProfiles.get(params.mechanicId);
    if (!profile) return null;
    const docId = `doc-${crypto.randomUUID()}`;
    const doc: KycDocumentSummary = {
      id: docId,
      mechanicId: params.mechanicId,
      docType: params.docType,
      maskedNumber: maskIdNumber(params.idNumber),
      fileName: sanitizePlainText(params.fileName, 120),
      mimeType: params.mimeType,
      sizeBytes: params.bytes.length,
      uploadedAt: new Date().toISOString(),
      hasPreview: params.mimeType.startsWith('image/'),
    };
    this.kycDocs.set(docId, { doc, bytes: params.bytes });

    const allDocTypes = Array.from(this.kycDocs.values())
      .filter((entry) => entry.doc.mechanicId === params.mechanicId)
      .map((entry) => entry.doc.docType);
    const nextStatus = getNextKycStatusAfterUpload(profile.kycStatus, allDocTypes);
    profile.kycStatus = nextStatus;
    if (nextStatus === 'pending_verification') {
      profile.kycRejectionReason = null;
    }
    profile.updatedAt = new Date().toISOString();

    this.appendAudit({
      actorId: params.mechanicId,
      actorRole: 'mechanic',
      action: 'kyc.document_uploaded',
      entityType: 'kyc_document',
      entityId: docId,
      requestId: params.requestId,
      summary: `Uploaded ${params.docType} document`,
      metadata: { docType: params.docType, nextStatus },
    });

    return { doc, profile };
  }

  public getKycDocumentBlob(docId: string): StoredKycBlob | null {
    return this.kycDocs.get(docId) ?? null;
  }

  public setMechanicAvailability(
    mechanicId: string,
    isOnline: boolean,
    requestId: string
  ): MechanicProfile | null {
    const profile = this.mechanicProfiles.get(mechanicId);
    if (!profile) return null;
    profile.isOnline = isOnline;
    profile.updatedAt = new Date().toISOString();
    this.appendAudit({
      actorId: mechanicId,
      actorRole: 'mechanic',
      action: isOnline ? 'mechanic.online' : 'mechanic.offline',
      entityType: 'mechanic_profile',
      entityId: mechanicId,
      requestId,
      summary: `Mechanic switched status to ${isOnline ? 'online' : 'offline'}`,
    });
    return profile;
  }

  public listMechanicsForAdmin(statusFilter?: string): AdminMechanicQueueItem[] {
    const items: AdminMechanicQueueItem[] = [];
    for (const [userId, profile] of this.mechanicProfiles.entries()) {
      const user = this.users.get(userId);
      if (!user || user.status === 'deleted') continue;
      if (statusFilter && statusFilter !== 'all' && profile.kycStatus !== statusFilter) {
        continue;
      }
      const documents = Array.from(this.kycDocs.values())
        .filter((entry) => entry.doc.mechanicId === userId)
        .map((entry) => entry.doc);
      items.push({ user, profile, documents });
    }
    return items.sort((a, b) => {
      const order: Record<string, number> = {
        pending_verification: 0,
        rejected: 1,
        unsubmitted: 2,
        verified: 3,
      };
      return (order[a.profile.kycStatus] ?? 9) - (order[b.profile.kycStatus] ?? 9);
    });
  }

  public reviewMechanicKyc(params: {
    adminId: string;
    mechanicId: string;
    decision: 'verified' | 'rejected';
    reason: string;
    requestId: string;
  }): { ok: true; item: AdminMechanicQueueItem } | { ok: false; status: number; code: string } {
    const profile = this.mechanicProfiles.get(params.mechanicId);
    const mechUser = this.users.get(params.mechanicId);
    if (!profile || !mechUser) {
      return { ok: false, status: 404, code: 'MECHANIC_NOT_FOUND' };
    }
    if (!isValidKycReviewTransition(profile.kycStatus, params.decision)) {
      return { ok: false, status: 409, code: 'INVALID_KYC_TRANSITION' };
    }
    const cleanReason = sanitizePlainText(params.reason, 240);
    if (params.decision === 'rejected' && !cleanReason) {
      return { ok: false, status: 400, code: 'REASON_REQUIRED' };
    }

    const previousStatus = profile.kycStatus;
    profile.kycStatus = params.decision;
    profile.kycRejectionReason = params.decision === 'rejected' ? cleanReason : null;
    profile.kycReviewedBy = params.adminId;
    profile.kycReviewedAt = new Date().toISOString();
    if (params.decision === 'rejected') {
      profile.isOnline = false;
    }
    profile.updatedAt = new Date().toISOString();

    this.appendAudit({
      actorId: params.adminId,
      actorRole: 'admin',
      action: params.decision === 'verified' ? 'kyc.approved' : 'kyc.rejected',
      entityType: 'mechanic_profile',
      entityId: params.mechanicId,
      requestId: params.requestId,
      summary: `${params.decision === 'verified' ? 'Approved' : 'Rejected'} KYC for ${
        mechUser.name || mechUser.phoneE164
      }`,
      metadata: {
        previousStatus,
        newStatus: params.decision,
        reason: cleanReason || null,
      },
    });

    const documents = Array.from(this.kycDocs.values())
      .filter((entry) => entry.doc.mechanicId === params.mechanicId)
      .map((entry) => entry.doc);

    return { ok: true, item: { user: mechUser, profile, documents } };
  }

  public getUserById(userId: string): UserAccount | null {
    const user = this.users.get(userId);
    return user && user.status !== 'deleted' ? user : null;
  }

  public getDriverProfile(userId: string): DriverProfile | null {
    return this.driverProfiles.get(userId) ?? null;
  }

  public getMechanicProfile(userId: string): MechanicProfile | null {
    return this.mechanicProfiles.get(userId) ?? null;
  }

  public listAllMechanicProfiles(): MechanicProfile[] {
    return Array.from(this.mechanicProfiles.values());
  }

  public listAdminUsers(): UserAccount[] {
    return Array.from(this.users.values()).filter(
      (u) => u.status !== 'deleted' && u.role === 'admin'
    );
  }

  public updateMechanicStats(mechanicId: string, ratingAvg: number, completedJobs: number): void {
    const profile = this.mechanicProfiles.get(mechanicId);
    if (!profile) return;
    profile.ratingAvg = ratingAvg;
    if (completedJobs > profile.completedJobs) {
      profile.completedJobs = completedJobs;
    }
    profile.updatedAt = new Date().toISOString();
  }

  public appendAuditExternal(params: {
    actorId: string | null;
    actorRole: UserRole | null;
    action: string;
    entityType: string;
    entityId: string;
    requestId: string;
    summary: string;
  }): void {
    this.appendAudit(params);
  }

  public getAuditLogs(): AuditLogEntry[] {
    return this.auditLogs.slice(0, 100);
  }

  public getAdminAnalytics(): AdminAnalytics {
    let totalDrivers = 0;
    for (const user of this.users.values()) {
      if (user.status !== 'deleted' && user.role === 'driver') totalDrivers += 1;
    }
    let totalMechanics = 0;
    let verifiedMechanics = 0;
    let pendingKycCount = 0;
    let onlineMechanics = 0;
    let rejectedMechanics = 0;
    for (const [id, profile] of this.mechanicProfiles.entries()) {
      const user = this.users.get(id);
      if (!user || user.status === 'deleted') continue;
      totalMechanics += 1;
      if (profile.kycStatus === 'verified') verifiedMechanics += 1;
      if (profile.kycStatus === 'pending_verification') pendingKycCount += 1;
      if (profile.kycStatus === 'rejected') rejectedMechanics += 1;
      if (profile.isOnline && profile.kycStatus === 'verified') onlineMechanics += 1;
    }
    let totalConsentsRecorded = 0;
    for (const list of this.consents.values()) {
      totalConsentsRecorded += list.filter((c) => c.revokedAt === null).length;
    }
    return {
      totalDrivers,
      totalMechanics,
      verifiedMechanics,
      pendingKycCount,
      onlineMechanics,
      rejectedMechanics,
      totalConsentsRecorded,
      auditEventsToday: this.auditLogs.length,
      activeJobs: 0,
      escalatedJobs: 0,
      completedJobsTotal: 0,
      openDisputes: 0,
      completedRevenueInr: 0,
    };
  }

  public exportUserData(userId: string) {
    const hydrated = this.getUserHydrated(userId);
    if (!hydrated) return null;
    return {
      exportedAt: new Date().toISOString(),
      policy: 'India DPDP Act 2023 — Data Principal Export',
      account: hydrated.user,
      driverProfile: hydrated.driverProfile,
      mechanicProfile: hydrated.mechanicProfile,
      kycDocuments: hydrated.kycDocuments,
      consents: hydrated.consents,
    };
  }

  public deleteAndAnonymizeUser(userId: string, requestId: string): boolean {
    const user = this.users.get(userId);
    if (!user || user.status === 'deleted') return false;
    const oldPhone = user.phoneE164;
    const oldEmail = user.email;
    user.status = 'deleted';
    user.name = 'Deleted User';
    user.phoneE164 = `deleted-${crypto.randomUUID().slice(0, 8)}`;
    user.email = null;
    user.updatedAt = new Date().toISOString();
    if (oldPhone) this.userIdByPhone.delete(oldPhone);
    if (oldEmail) this.userIdByEmail.delete(oldEmail);
    const list = this.consents.get(userId) ?? [];
    for (const c of list) {
      if (!c.revokedAt) c.revokedAt = new Date().toISOString();
    }
    const mech = this.mechanicProfiles.get(userId);
    if (mech) {
      mech.isOnline = false;
      mech.shopLocation = null;
    }
    this.appendAudit({
      actorId: userId,
      actorRole: user.role,
      action: 'dpdp.account_erased',
      entityType: 'user',
      entityId: userId,
      requestId,
      summary: 'User requested DPDP account erasure and anonymization',
    });
    return true;
  }
}

export const store = new SahayakStore();
