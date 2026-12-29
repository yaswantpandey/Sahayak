import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeIndianPhone,
  formatPhoneDisplay,
  maskIdNumber,
  isValidOtpFormat,
  validateKycUploadPayload,
  hasRequiredDpdpConsents,
  canMechanicGoOnline,
  getNextKycStatusAfterUpload,
  isValidKycReviewTransition,
  sanitizePlainText,
} from './validation.ts';

test('normalizeIndianPhone handles valid Indian formats and rejects invalid ones', () => {
  assert.equal(normalizeIndianPhone('9876543210'), '+919876543210');
  assert.equal(normalizeIndianPhone('+91 98765-43210'), '+919876543210');
  assert.equal(normalizeIndianPhone('09876543210'), '+919876543210');
  assert.equal(normalizeIndianPhone('919876543210'), '+919876543210');
  assert.equal(normalizeIndianPhone('5123456789'), null);
  assert.equal(normalizeIndianPhone('12345'), null);
  assert.equal(formatPhoneDisplay('+919876543210'), '+91 98765 43210');
});

test('maskIdNumber hides leading digits and retains only last 4 chars', () => {
  assert.equal(maskIdNumber('1234 5678 3491'), '••••3491');
  assert.equal(maskIdNumber('abcde1234f'), '••••234F');
  assert.equal(maskIdNumber(''), '');
});

test('isValidOtpFormat accepts strictly 6 digits', () => {
  assert.equal(isValidOtpFormat('482910'), true);
  assert.equal(isValidOtpFormat('48291'), false);
  assert.equal(isValidOtpFormat('48a910'), false);
});

test('validateKycUploadPayload checks size, declared MIME, and magic bytes', () => {
  const pngHeader = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const jpegHeader = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const pdfHeader = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]);

  assert.deepEqual(
    validateKycUploadPayload({ declaredMime: 'image/png', sizeBytes: 1024, bytes: pngHeader }),
    { ok: true, mime: 'image/png' }
  );
  assert.deepEqual(
    validateKycUploadPayload({ declaredMime: 'image/jpeg', sizeBytes: 1024, bytes: jpegHeader }),
    { ok: true, mime: 'image/jpeg' }
  );
  assert.deepEqual(
    validateKycUploadPayload({ declaredMime: 'application/pdf', sizeBytes: 1024, bytes: pdfHeader }),
    { ok: true, mime: 'application/pdf' }
  );
  assert.deepEqual(
    validateKycUploadPayload({ declaredMime: 'image/jpeg', sizeBytes: 1024, bytes: pngHeader }),
    { ok: false, code: 'MIME_SIGNATURE_MISMATCH' }
  );
  assert.deepEqual(
    validateKycUploadPayload({ declaredMime: 'image/svg+xml', sizeBytes: 512, bytes: pngHeader }),
    { ok: false, code: 'UNSUPPORTED_MIME' }
  );
  assert.deepEqual(
    validateKycUploadPayload({ declaredMime: 'image/png', sizeBytes: 6 * 1024 * 1024, bytes: pngHeader }),
    { ok: false, code: 'FILE_TOO_LARGE' }
  );
});

test('DPDP consent checks differ appropriately for driver vs mechanic vs admin', () => {
  const baseConsents = [
    { purpose: 'terms_service' as const, revokedAt: null },
    { purpose: 'location_active_job' as const, revokedAt: null },
  ];
  assert.equal(hasRequiredDpdpConsents(baseConsents, 'driver'), true);
  assert.equal(hasRequiredDpdpConsents(baseConsents, 'mechanic'), false);
  assert.equal(
    hasRequiredDpdpConsents(
      [...baseConsents, { purpose: 'kyc_verification' as const, revokedAt: null }],
      'mechanic'
    ),
    true
  );
  assert.equal(hasRequiredDpdpConsents([], 'admin'), true);
});

test('canMechanicGoOnline gates availability on verified KYC and skills', () => {
  assert.equal(
    canMechanicGoOnline({ kycStatus: 'pending_verification', skills: ['tyre'] }).allowed,
    false
  );
  assert.equal(
    canMechanicGoOnline({ kycStatus: 'verified', skills: [] }).allowed,
    false
  );
  assert.equal(
    canMechanicGoOnline({ kycStatus: 'verified', skills: ['tyre', 'brake'] }).allowed,
    true
  );
});

test('KYC upload & review transitions follow strict state rules', () => {
  assert.equal(getNextKycStatusAfterUpload('unsubmitted', ['gov_id']), 'unsubmitted');
  assert.equal(
    getNextKycStatusAfterUpload('unsubmitted', ['gov_id', 'workshop_photo']),
    'pending_verification'
  );
  assert.equal(
    getNextKycStatusAfterUpload('verified', ['workshop_photo']),
    'verified'
  );
  assert.equal(isValidKycReviewTransition('unsubmitted', 'verified'), false);
  assert.equal(isValidKycReviewTransition('pending_verification', 'verified'), true);
  assert.equal(isValidKycReviewTransition('pending_verification', 'rejected'), true);
  assert.equal(isValidKycReviewTransition('rejected', 'verified'), true);
  assert.equal(isValidKycReviewTransition('verified', 'rejected'), true);
});

test('sanitizePlainText strips control characters and clamps length', () => {
  assert.equal(sanitizePlainText('  NH-48\u0000 Toll\nKm 114  ', 12), 'NH-48 TollKm');
});
