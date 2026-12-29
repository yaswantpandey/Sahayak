import { z } from 'zod';
import {
  PROBLEM_TYPES,
  type GeoPoint,
  type JobStatus,
  type MechanicProfile,
  type ProblemType,
} from './types.ts';

export const SEARCH_RADIUS_STEPS_KM = [15, 30, 50, 80] as const;
export const AVG_TRUCK_ASSIST_SPEED_KMPH = 42;
export const MAX_JOB_MEDIA_BYTES = 5 * 1024 * 1024;

export const ALLOWED_JOB_MEDIA_MIMES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
] as const;

export const ALLOWED_JOB_TRANSITIONS: Record<JobStatus, readonly JobStatus[]> = {
  requested: ['accepted', 'cancelled'],
  accepted: ['en_route', 'cancelled'],
  en_route: ['arrived', 'cancelled'],
  arrived: ['repairing', 'cancelled'],
  repairing: ['completed'],
  completed: [],
  cancelled: [],
};

export function canTransitionJobState(from: JobStatus, to: JobStatus): boolean {
  return ALLOWED_JOB_TRANSITIONS[from].includes(to);
}

/**
 * Great-circle Haversine distance in kilometers (rounded to 1 decimal place).
 */
export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  return Math.round(R * c * 10) / 10;
}

/**
 * Highway service ETA in minutes (uses truck-road factor 1.25 over straight-line distance).
 */
export function estimateEtaMinutes(distanceKm: number): number {
  const roadKm = Math.max(0.5, distanceKm * 1.25);
  const rawMin = Math.ceil((roadKm / AVG_TRUCK_ASSIST_SPEED_KMPH) * 60);
  return Math.max(4, rawMin);
}

export function getNextRadiusKm(currentRadiusKm: number): number | null {
  for (const step of SEARCH_RADIUS_STEPS_KM) {
    if (step > currentRadiusKm) return step;
  }
  return null;
}

export function isMechanicEligibleForJob(params: {
  mechanic: Pick<
    MechanicProfile,
    'userId' | 'kycStatus' | 'isOnline' | 'skills' | 'serviceRadiusKm' | 'shopLocation'
  >;
  driverLocation: GeoPoint;
  problemType: ProblemType;
  searchRadiusKm: number;
  rejectedMechanicIds: string[];
}): { eligible: boolean; distanceKm: number | null; etaMinutes: number | null } {
  const { mechanic, driverLocation, problemType, searchRadiusKm, rejectedMechanicIds } = params;
  if (mechanic.kycStatus !== 'verified' || !mechanic.isOnline) {
    return { eligible: false, distanceKm: null, etaMinutes: null };
  }
  if (!mechanic.skills.includes(problemType)) {
    return { eligible: false, distanceKm: null, etaMinutes: null };
  }
  if (rejectedMechanicIds.includes(mechanic.userId)) {
    return { eligible: false, distanceKm: null, etaMinutes: null };
  }
  if (!mechanic.shopLocation) {
    return { eligible: false, distanceKm: null, etaMinutes: null };
  }
  const distanceKm = haversineKm(driverLocation, mechanic.shopLocation);
  const effectiveLimit = Math.max(searchRadiusKm, mechanic.serviceRadiusKm);
  if (distanceKm > searchRadiusKm && distanceKm > effectiveLimit) {
    return { eligible: false, distanceKm, etaMinutes: null };
  }
  if (distanceKm > searchRadiusKm) {
    return { eligible: false, distanceKm, etaMinutes: null };
  }
  return {
    eligible: true,
    distanceKm,
    etaMinutes: estimateEtaMinutes(distanceKm),
  };
}

export function computeQuoteTotal(parts: {
  calloutFeeInr: number;
  labourInr: number;
  partsInr: number;
}): number {
  const safe = (n: number) => (Number.isFinite(n) && n >= 0 ? Math.round(n) : 0);
  return safe(parts.calloutFeeInr) + safe(parts.labourInr) + safe(parts.partsInr);
}

export function isValidArrivalOtp(otp: string): boolean {
  return /^\d{4}$/.test(otp.trim());
}

export function buildSmsFallbackHref(params: {
  problemType: ProblemType;
  landmark: string;
  location: GeoPoint | null;
  vehicleRegNo?: string;
}): string {
  const coords = params.location
    ? `${params.location.lat.toFixed(5)},${params.location.lng.toFixed(5)}`
    : 'GPS weak';
  const cleanLandmark = params.landmark.trim();
  const landmarkPart = cleanLandmark
    ? /^near\b/i.test(cleanLandmark)
      ? cleanLandmark
      : `Near ${cleanLandmark}`
    : '';
  const parts = [
    `SAHAYAK SOS: ${params.problemType.toUpperCase()}`,
    params.vehicleRegNo ? `Truck ${params.vehicleRegNo}` : '',
    landmarkPart,
    `Loc: ${coords}`,
  ].filter(Boolean);
  return `sms:1033?body=${encodeURIComponent(parts.join(' | '))}`;
}

export function formatInr(amount: number): string {
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

export const geoPointSchema = z.object({
  lat: z.number().min(6).max(38),
  lng: z.number().min(68).max(98),
});

export const jobCreateSchema = z.object({
  clientRequestId: z.string().trim().min(4).max(80).optional(),
  problemType: z.enum(PROBLEM_TYPES as unknown as [string, ...string[]]),
  notes: z.string().trim().max(400).optional().default(''),
  landmark: z.string().trim().min(2).max(160),
  driverLocation: geoPointSchema,
  media: z
    .array(
      z.object({
        kind: z.enum(['photo', 'voice']),
        mimeType: z.enum(ALLOWED_JOB_MEDIA_MIMES),
        dataBase64: z.string().min(8).max(7_000_000),
      })
    )
    .max(2)
    .optional()
    .default([]),
});

export const jobLocationSchema = z.object({
  lat: z.number().min(6).max(38),
  lng: z.number().min(68).max(98),
  source: z.enum(['gps', 'manual']).optional().default('gps'),
});

export const arrivalOtpSchema = z.object({
  otp: z.string().trim().regex(/^\d{4}$/),
});

export const jobQuoteSchema = z.object({
  calloutFeeInr: z.number().int().min(0).max(25_000),
  labourInr: z.number().int().min(0).max(100_000),
  partsInr: z.number().int().min(0).max(250_000),
  notes: z.string().trim().max(300).optional().default(''),
});

export const jobQuoteDecisionSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
});

export const jobPaymentSchema = z.object({
  method: z.enum(['razorpay', 'upi_direct', 'cash']),
  reference: z.string().trim().max(80).optional().default(''),
});

export const jobRatingSchema = z.object({
  stars: z.number().int().min(1).max(5),
  comment: z.string().trim().max(300).optional().default(''),
});

export const jobDisputeSchema = z.object({
  reason: z.string().trim().min(8).max(400),
});

export const adminResolveDisputeSchema = z.object({
  resolutionNotes: z.string().trim().min(5).max(400),
});

export const adminAssignJobSchema = z.object({
  mechanicId: z.string().trim().min(3).max(80),
});

export const jobChatSchema = z.object({
  text: z.string().trim().min(1).max(400),
});

export const jobCancelSchema = z.object({
  reason: z.string().trim().max(240).optional().default('Cancelled by user'),
});
