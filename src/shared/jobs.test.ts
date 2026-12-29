import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSmsFallbackHref,
  canTransitionJobState,
  computeQuoteTotal,
  estimateEtaMinutes,
  getNextRadiusKm,
  haversineKm,
  isMechanicEligibleForJob,
  isValidArrivalOtp,
} from './jobs.ts';

test('job state machine allows valid sequential transitions and blocks skips', () => {
  assert.equal(canTransitionJobState('requested', 'accepted'), true);
  assert.equal(canTransitionJobState('accepted', 'en_route'), true);
  assert.equal(canTransitionJobState('en_route', 'arrived'), true);
  assert.equal(canTransitionJobState('arrived', 'repairing'), true);
  assert.equal(canTransitionJobState('repairing', 'completed'), true);
  assert.equal(canTransitionJobState('requested', 'cancelled'), true);

  assert.equal(canTransitionJobState('requested', 'completed'), false);
  assert.equal(canTransitionJobState('accepted', 'repairing'), false);
  assert.equal(canTransitionJobState('repairing', 'cancelled'), false);
  assert.equal(canTransitionJobState('completed', 'cancelled'), false);
});

test('haversineKm and estimateEtaMinutes return realistic highway values', () => {
  // Shahpura to Behror along NH-48 is ~64 km straight line
  const dist = haversineKm({ lat: 27.386, lng: 75.962 }, { lat: 27.889, lng: 76.283 });
  assert.ok(dist > 55 && dist < 75, `expected ~64km, got ${dist}`);
  const eta = estimateEtaMinutes(dist);
  assert.ok(eta > 80 && eta < 140, `expected ~115min, got ${eta}`);
  assert.equal(estimateEtaMinutes(0.2), 4);
});

test('getNextRadiusKm widens cleanly and ends at null after max step', () => {
  assert.equal(getNextRadiusKm(15), 30);
  assert.equal(getNextRadiusKm(30), 50);
  assert.equal(getNextRadiusKm(50), 80);
  assert.equal(getNextRadiusKm(80), null);
});

test('isMechanicEligibleForJob enforces KYC, online, skill, rejection, and radius', () => {
  const baseMech = {
    userId: 'm1',
    kycStatus: 'verified' as const,
    isOnline: true,
    skills: ['tyre' as const, 'brake' as const],
    serviceRadiusKm: 30,
    shopLocation: { lat: 27.386, lng: 75.962 },
  };
  const nearDriver = { lat: 27.45, lng: 75.99 };

  const ok = isMechanicEligibleForJob({
    mechanic: baseMech,
    driverLocation: nearDriver,
    problemType: 'tyre',
    searchRadiusKm: 15,
    rejectedMechanicIds: [],
  });
  assert.equal(ok.eligible, true);
  assert.ok(ok.distanceKm !== null && ok.etaMinutes !== null);

  assert.equal(
    isMechanicEligibleForJob({
      mechanic: { ...baseMech, kycStatus: 'pending_verification' },
      driverLocation: nearDriver,
      problemType: 'tyre',
      searchRadiusKm: 30,
      rejectedMechanicIds: [],
    }).eligible,
    false
  );

  assert.equal(
    isMechanicEligibleForJob({
      mechanic: baseMech,
      driverLocation: nearDriver,
      problemType: 'battery',
      searchRadiusKm: 30,
      rejectedMechanicIds: [],
    }).eligible,
    false
  );

  assert.equal(
    isMechanicEligibleForJob({
      mechanic: baseMech,
      driverLocation: nearDriver,
      problemType: 'tyre',
      searchRadiusKm: 30,
      rejectedMechanicIds: ['m1'],
    }).eligible,
    false
  );
});

test('computeQuoteTotal and isValidArrivalOtp handle edge cases cleanly', () => {
  assert.equal(computeQuoteTotal({ calloutFeeInr: 400, labourInr: 650, partsInr: 1200 }), 2250);
  assert.equal(computeQuoteTotal({ calloutFeeInr: -50, labourInr: 300.4, partsInr: 0 }), 300);
  assert.equal(isValidArrivalOtp('4829'), true);
  assert.equal(isValidArrivalOtp('482'), false);
  assert.equal(isValidArrivalOtp('abcd'), false);
});

test('buildSmsFallbackHref creates encoded emergency sms link', () => {
  const href = buildSmsFallbackHref({
    problemType: 'tyre',
    landmark: 'Shahpura Toll',
    location: { lat: 27.386, lng: 75.962 },
    vehicleRegNo: 'HR 55 AQ 7843',
  });
  assert.ok(href.startsWith('sms:1033?body='));
  assert.ok(decodeURIComponent(href).includes('TYRE'));
  assert.ok(decodeURIComponent(href).includes('27.38600,75.96200'));
});
