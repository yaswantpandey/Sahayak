export type UserRole = 'driver' | 'mechanic' | 'admin';

export type Language = 'en' | 'hi';

export type ProblemType =
  | 'tyre'
  | 'engine'
  | 'brake'
  | 'electrical'
  | 'battery'
  | 'fuel'
  | 'towing';

export const PROBLEM_TYPES: readonly ProblemType[] = [
  'tyre',
  'engine',
  'brake',
  'electrical',
  'battery',
  'fuel',
  'towing',
];

export type KycStatus =
  | 'unsubmitted'
  | 'pending_verification'
  | 'verified'
  | 'rejected';

export type KycDocType =
  | 'gov_id'
  | 'pan'
  | 'workshop_photo'
  | 'address_proof'
  | 'gst_certificate';

export const KYC_DOC_TYPES: readonly KycDocType[] = [
  'gov_id',
  'pan',
  'workshop_photo',
  'address_proof',
  'gst_certificate',
];

export type ConsentPurpose =
  | 'terms_service'
  | 'location_active_job'
  | 'kyc_verification'
  | 'notifications';

export const REQUIRED_CONSENT_PURPOSES: readonly ConsentPurpose[] = [
  'terms_service',
  'location_active_job',
];

export const VEHICLE_TYPES = ['HCV', 'MCV', 'LCV', 'Container', 'Tanker', 'Trailer'] as const;
export type VehicleType = (typeof VEHICLE_TYPES)[number];

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface UserAccount {
  id: string;
  phoneE164: string;
  email?: string | null;
  authProvider?: 'otp' | 'google' | 'email';
  role: UserRole;
  name: string;
  lang: Language;
  status: 'active' | 'suspended' | 'deleted';
  createdAt: string;
  updatedAt: string;
}

export interface DriverProfile {
  userId: string;
  vehicleType: VehicleType;
  vehicleRegNo: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  updatedAt: string;
}

export interface KycDocumentSummary {
  id: string;
  mechanicId: string;
  docType: KycDocType;
  maskedNumber: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
  hasPreview: boolean;
}

export interface MechanicProfile {
  userId: string;
  shopName: string;
  highwayCorridor: string;
  landmark: string;
  shopLocation: GeoPoint | null;
  skills: ProblemType[];
  serviceRadiusKm: number;
  isOnline: boolean;
  kycStatus: KycStatus;
  kycRejectionReason: string | null;
  kycReviewedBy: string | null;
  kycReviewedAt: string | null;
  ratingAvg: number;
  completedJobs: number;
  updatedAt: string;
}

export interface ConsentRecord {
  id: string;
  userId: string;
  purpose: ConsentPurpose;
  policyVersion: string;
  grantedAt: string;
  revokedAt: string | null;
}

export interface AuditLogEntry {
  id: number;
  actorId: string | null;
  actorName: string;
  actorRole: UserRole | null;
  action: string;
  entityType: string;
  entityId: string;
  requestId: string;
  summary: string;
  metadata: Record<string, string | number | boolean | null>;
  createdAt: string;
}

export interface AuthSessionPayload {
  token: string;
  expiresAt: string;
  user: UserAccount;
  driverProfile: DriverProfile | null;
  mechanicProfile: MechanicProfile | null;
  kycDocuments: KycDocumentSummary[];
  consents: ConsentRecord[];
  hasRequiredConsents: boolean;
}

export interface AdminMechanicQueueItem {
  user: UserAccount;
  profile: MechanicProfile;
  documents: KycDocumentSummary[];
}

export interface AdminAnalytics {
  totalDrivers: number;
  totalMechanics: number;
  verifiedMechanics: number;
  pendingKycCount: number;
  onlineMechanics: number;
  rejectedMechanics: number;
  totalConsentsRecorded: number;
  auditEventsToday: number;
  activeJobs: number;
  escalatedJobs: number;
  completedJobsTotal: number;
  openDisputes: number;
  completedRevenueInr: number;
}

export type JobStatus =
  | 'requested'
  | 'accepted'
  | 'en_route'
  | 'arrived'
  | 'repairing'
  | 'completed'
  | 'cancelled';

export const ACTIVE_JOB_STATUSES: readonly JobStatus[] = [
  'requested',
  'accepted',
  'en_route',
  'arrived',
  'repairing',
];

export type QuoteStatus = 'pending' | 'approved' | 'rejected';

export interface JobQuote {
  id: string;
  jobId: string;
  mechanicId: string;
  calloutFeeInr: number;
  labourInr: number;
  partsInr: number;
  totalInr: number;
  notes: string;
  status: QuoteStatus;
  createdAt: string;
  decidedAt: string | null;
}

export type PaymentMethod = 'razorpay' | 'upi_direct' | 'cash';
export type PaymentStatus = 'created' | 'paid' | 'failed';

export interface JobPayment {
  id: string;
  jobId: string;
  amountInr: number;
  method: PaymentMethod;
  status: PaymentStatus;
  providerOrderId: string | null;
  providerRef: string | null;
  paidAt: string | null;
  createdAt: string;
}

export interface JobRating {
  id: string;
  jobId: string;
  driverId: string;
  mechanicId: string;
  stars: number;
  comment: string;
  createdAt: string;
}

export type DisputeStatus = 'open' | 'resolved';

export interface JobDispute {
  id: string;
  jobId: string;
  raisedById: string;
  raisedByName: string;
  raisedByRole: UserRole;
  reason: string;
  status: DisputeStatus;
  resolutionNotes: string | null;
  resolvedBy: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface JobChatMessage {
  id: string;
  jobId: string;
  senderId: string;
  senderName: string;
  senderRole: UserRole;
  text: string;
  createdAt: string;
}

export interface JobMediaAttachment {
  id: string;
  kind: 'photo' | 'voice';
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

export interface JobLocationPoint extends GeoPoint {
  updatedAt: string;
  source: 'gps' | 'manual';
}

export interface JobShareLink {
  token: string;
  expiresAt: string;
  revoked: boolean;
  shareUrl: string;
}

export interface AppNotification {
  id: string;
  userId: string;
  jobId: string | null;
  titleEn: string;
  titleHi: string;
  bodyEn: string;
  bodyHi: string;
  read: boolean;
  createdAt: string;
}

export interface ServiceJob {
  id: string;
  clientRequestId: string | null;
  driverId: string;
  driverName: string;
  driverPhone: string;
  vehicleType: VehicleType;
  vehicleRegNo: string;
  mechanicId: string | null;
  mechanicName: string | null;
  mechanicShopName: string | null;
  mechanicPhone: string | null;
  mechanicRatingAvg: number;
  problemType: ProblemType;
  notes: string;
  landmark: string;
  driverLocation: GeoPoint;
  mechanicLocation: JobLocationPoint | null;
  searchRadiusKm: number;
  escalatedToAdmin: boolean;
  escalatedReason: string | null;
  status: JobStatus;
  offeredMechanicIds: string[];
  rejectedMechanicIds: string[];
  distanceKm: number | null;
  etaMinutes: number | null;
  arrivalOtpPreview?: string; // Sent ONLY to the owning driver & admin
  arrivalOtpVerifiedAt: string | null;
  quote: JobQuote | null;
  payment: JobPayment | null;
  rating: JobRating | null;
  dispute: JobDispute | null;
  media: JobMediaAttachment[];
  shareLinkActive: boolean;
  cancelledByRole: UserRole | null;
  cancelReason: string | null;
  createdAt: string;
  acceptedAt: string | null;
  enRouteAt: string | null;
  arrivedAt: string | null;
  repairingAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  updatedAt: string;
}

export interface JobOfferView {
  job: ServiceJob;
  distanceKm: number;
  etaMinutes: number;
}

export interface ShareTrackPayload {
  jobId: string;
  status: JobStatus;
  problemType: ProblemType;
  landmark: string;
  driverFirstName: string;
  vehicleType: VehicleType;
  driverLocation: GeoPoint;
  mechanicFirstName: string | null;
  mechanicShopName: string | null;
  mechanicLocation: JobLocationPoint | null;
  distanceKm: number | null;
  etaMinutes: number | null;
  updatedAt: string;
  expiresAt: string;
}

export interface MechanicEarningsSummary {
  totalEarnedInr: number;
  onlinePaidInr: number;
  cashOrUpiInr: number;
  completedJobsCount: number;
  ratingAvg: number;
  recentJobs: ServiceJob[];
}

export interface ApiErrorBody {
  error: {
    code: string;
    messageEn: string;
    messageHi: string;
    requestId?: string;
  };
}
