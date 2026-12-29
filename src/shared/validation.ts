import { z } from 'zod';
import {
  KYC_DOC_TYPES,
  PROBLEM_TYPES,
  REQUIRED_CONSENT_PURPOSES,
  VEHICLE_TYPES,
  type ConsentRecord,
  type KycDocType,
  type KycStatus,
  type MechanicProfile,
  type UserRole,
} from './types.ts';

export const ALLOWED_UPLOAD_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
] as const;

export const MAX_KYC_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB

/**
 * Normalizes an Indian mobile number to strict E.164 (+91XXXXXXXXXX).
 * Accepts "9876543210", "09876543210", "919876543210", "+91 98765-43210".
 */
export function normalizeIndianPhone(raw: string): string | null {
  const digits = raw.replace(/[\s\-()]/g, '').replace(/^\+/, '');
  let local = '';
  if (/^[6-9]\d{9}$/.test(digits)) {
    local = digits;
  } else if (/^0[6-9]\d{9}$/.test(digits)) {
    local = digits.slice(1);
  } else if (/^91[6-9]\d{9}$/.test(digits)) {
    local = digits.slice(2);
  } else {
    return null;
  }
  return `+91${local}`;
}

export function formatPhoneDisplay(phoneE164: string): string {
  const match = /^\+91(\d{5})(\d{5})$/.exec(phoneE164);
  if (!match) return phoneE164;
  return `+91 ${match[1]} ${match[2]}`;
}

/**
 * Masks government ID / PAN numbers so only the last 4 alphanumeric characters are stored.
 */
export function maskIdNumber(raw: string): string {
  const clean = raw.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (!clean) return '';
  const tail = clean.slice(-4);
  return `••••${tail}`;
}

export function isValidOtpFormat(otp: string): boolean {
  return /^\d{6}$/.test(otp.trim());
}

/**
 * Verifies file header magic bytes match the declared MIME type to block spoofed uploads.
 */
export function detectMagicMime(bytes: Uint8Array): string | null {
  if (bytes.length < 4) return null;
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  // PDF: 25 50 44 46 (%PDF)
  if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) {
    return 'application/pdf';
  }
  // WebP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

export function validateKycUploadPayload(params: {
  declaredMime: string;
  sizeBytes: number;
  bytes: Uint8Array;
}): { ok: true; mime: string } | { ok: false; code: string } {
  if (params.sizeBytes <= 0 || params.sizeBytes > MAX_KYC_UPLOAD_BYTES) {
    return { ok: false, code: 'FILE_TOO_LARGE' };
  }
  if (!(ALLOWED_UPLOAD_MIME_TYPES as readonly string[]).includes(params.declaredMime)) {
    return { ok: false, code: 'UNSUPPORTED_MIME' };
  }
  const detected = detectMagicMime(params.bytes);
  if (!detected || detected !== params.declaredMime) {
    return { ok: false, code: 'MIME_SIGNATURE_MISMATCH' };
  }
  return { ok: true, mime: detected };
}

export function hasRequiredDpdpConsents(
  consents: Pick<ConsentRecord, 'purpose' | 'revokedAt'>[],
  role: UserRole
): boolean {
  if (role === 'admin') return true;
  const active = new Set(
    consents.filter((c) => c.revokedAt === null).map((c) => c.purpose)
  );
  const required =
    role === 'mechanic'
      ? [...REQUIRED_CONSENT_PURPOSES, 'kyc_verification']
      : [...REQUIRED_CONSENT_PURPOSES];
  return required.every((p) => active.has(p as ConsentRecord['purpose']));
}

export function canMechanicGoOnline(profile: Pick<MechanicProfile, 'kycStatus' | 'skills'>): {
  allowed: boolean;
  reasonCode: string | null;
} {
  if (profile.kycStatus !== 'verified') {
    return { allowed: false, reasonCode: 'KYC_NOT_VERIFIED' };
  }
  if (profile.skills.length === 0) {
    return { allowed: false, reasonCode: 'SKILLS_REQUIRED' };
  }
  return { allowed: true, reasonCode: null };
}

export function getNextKycStatusAfterUpload(
  current: KycStatus,
  docTypes: KycDocType[]
): KycStatus {
  if (current === 'verified') return 'verified';
  const hasId = docTypes.includes('gov_id') || docTypes.includes('pan');
  const hasShop = docTypes.includes('workshop_photo') || docTypes.includes('address_proof');
  if (hasId && hasShop) {
    return 'pending_verification';
  }
  return current === 'rejected' ? 'pending_verification' : current;
}

export function isValidKycReviewTransition(
  current: KycStatus,
  decision: 'verified' | 'rejected'
): boolean {
  if (current === 'unsubmitted') return false;
  if (decision === 'verified') {
    return current === 'pending_verification' || current === 'rejected';
  }
  return current === 'pending_verification' || current === 'verified';
}

export function sanitizePlainText(input: string, maxLen: number): string {
  return input
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
}

export const otpRequestSchema = z.object({
  phone: z.string().min(10).max(20),
  role: z.enum(['driver', 'mechanic', 'admin']).optional(),
});

export const otpVerifySchema = z.object({
  phone: z.string().min(10).max(20),
  otp: z.string().trim().regex(/^\d{6}$/),
  role: z.enum(['driver', 'mechanic', 'admin']).optional(),
  lang: z.enum(['en', 'hi']).optional(),
});

export const updateMeSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  lang: z.enum(['en', 'hi']).optional(),
});

export const consentSubmitSchema = z.object({
  purposes: z
    .array(
      z.enum([
        'terms_service',
        'location_active_job',
        'kyc_verification',
        'notifications',
      ])
    )
    .min(1),
  policyVersion: z.string().trim().min(1).max(20).default('1.0'),
});

export const driverProfileSchema = z.object({
  vehicleType: z.enum(VEHICLE_TYPES),
  vehicleRegNo: z
    .string()
    .trim()
    .max(20)
    .refine(
      (v) => v === '' || /^[A-Z0-9\s-]{4,16}$/i.test(v),
      'Invalid registration format'
    ),
  emergencyContactName: z.string().trim().max(80),
  emergencyContactPhone: z.string().trim().max(20),
});

export const mechanicProfileSchema = z.object({
  shopName: z.string().trim().min(2).max(100),
  highwayCorridor: z.string().trim().max(100),
  landmark: z.string().trim().max(160),
  skills: z.array(z.enum(PROBLEM_TYPES as unknown as [string, ...string[]])).min(1).max(7),
  serviceRadiusKm: z.number().int().min(5).max(100),
  shopLocation: z
    .object({
      lat: z.number().min(6).max(38),
      lng: z.number().min(68).max(98),
    })
    .nullable(),
});

export const kycUploadSchema = z.object({
  docType: z.enum(KYC_DOC_TYPES as unknown as [string, ...string[]]),
  idNumber: z.string().trim().max(32).optional().default(''),
  fileName: z.string().trim().min(1).max(120),
  mimeType: z.enum(ALLOWED_UPLOAD_MIME_TYPES),
  dataBase64: z.string().min(16).max(7_200_000),
});

export const availabilitySchema = z.object({
  isOnline: z.boolean(),
});

export const adminVerifySchema = z.object({
  decision: z.enum(['verified', 'rejected']),
  reason: z.string().trim().max(240).optional().default(''),
});
