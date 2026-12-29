import 'dotenv/config';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import express, { type NextFunction, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import {
  requireAuth,
  requireRole,
  revokeSessionToken,
  sendApiError,
  signSessionToken,
  type AuthedRequest,
} from './server/auth.ts';
import { store } from './server/store.ts';
import { jobsStore } from './server/jobsStore.ts';
import { attachRealtimeServer, getRealtimeStats } from './server/realtime.ts';
import {
  buildGoogleOAuthUrl,
  getAppBaseUrl,
  getSupabaseAuthStatus,
  isAllowlistedAdminEmail,
  verifySupabaseGoogleSession,
} from './server/supabase.ts';
import {
  adminAssignJobSchema,
  adminResolveDisputeSchema,
  arrivalOtpSchema,
  jobCancelSchema,
  jobChatSchema,
  jobCreateSchema,
  jobDisputeSchema,
  jobLocationSchema,
  jobPaymentSchema,
  jobQuoteDecisionSchema,
  jobQuoteSchema,
  jobRatingSchema,
} from './src/shared/jobs.ts';
import {
  adminVerifySchema,
  availabilitySchema,
  canMechanicGoOnline,
  consentSubmitSchema,
  driverProfileSchema,
  kycUploadSchema,
  mechanicProfileSchema,
  normalizeIndianPhone,
  otpRequestSchema,
  otpVerifySchema,
  updateMeSchema,
  validateKycUploadPayload,
} from './src/shared/validation.ts';
import type { ProblemType } from './src/shared/types.ts';

const PORT = Number(process.env.PORT ?? 3000);
const isProd = process.env.NODE_ENV === 'production';

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Baseline security headers
  app.use((req: AuthedRequest, res: Response, next: NextFunction) => {
    req.requestId = crypto.randomUUID().slice(0, 12);
    res.setHeader('X-Request-Id', req.requestId);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=(self)');
    next();
  });

  // Strict origin CORS if cross-origin env is specified (no wildcard on authenticated APIs)
  const allowedOrigin = process.env.ALLOWED_ORIGIN;
  if (allowedOrigin) {
    app.use('/api', (req, res, next) => {
      if (req.headers.origin === allowedOrigin) {
        res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      }
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
      next();
    });
  }

  const smallJson = express.json({ limit: '100kb' });
  const uploadJson = express.json({ limit: '8mb' });

  // Health & Readiness probes (Phase 7 Monitoring)
  app.get('/api/v1/health', (_req, res) => {
    res.json({ status: 'ok', version: '1.0.0', phase: 'release-ready' });
  });

  app.get('/api/v1/ready', (_req, res) => {
    const realtime = getRealtimeStats();
    const metrics = jobsStore.getJobMetrics();
    const supa = getSupabaseAuthStatus();
    res.json({
      status: 'ready',
      uptimeSeconds: Math.round(process.uptime()),
      memoryMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
      realtime,
      jobs: metrics,
      integrations: {
        supabaseConfigured: supa.supabaseConfigured,
        razorpayConfigured: Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET),
        osmAttribution: 'OpenStreetMap contributors',
      },
    });
  });

  // --- AUTH (Passwordless OTP) ---
  app.post('/api/v1/auth/otp/request', smallJson, (req: AuthedRequest, res: Response) => {
    const parsed = otpRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      sendApiError(
        res,
        400,
        'INVALID_PHONE',
        'Enter a valid 10-digit Indian mobile number.',
        'कृपया 10 अंकों का सही भारतीय मोबाइल नंबर दर्ज करें।',
        req.requestId
      );
      return;
    }
    const phoneE164 = normalizeIndianPhone(parsed.data.phone);
    if (!phoneE164) {
      sendApiError(
        res,
        400,
        'INVALID_PHONE',
        'Enter a valid Indian mobile number starting with 6–9.',
        'कृपया 6–9 से शुरू होने वाला सही मोबाइल नंबर दर्ज करें।',
        req.requestId
      );
      return;
    }
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const result = store.requestOtp(phoneE164, clientIp);
    if (!result.ok) {
      if (result.retryAfterSeconds) {
        res.setHeader('Retry-After', String(result.retryAfterSeconds));
      }
      sendApiError(
        res,
        result.status,
        result.code,
        result.code === 'OTP_COOLDOWN'
          ? `Please wait ${result.retryAfterSeconds}s before requesting another OTP.`
          : 'Too many OTP requests. Please try again later.',
        result.code === 'OTP_COOLDOWN'
          ? `कृपया नया OTP मँगवाने से पहले ${result.retryAfterSeconds} सेकंड प्रतीक्षा करें।`
          : 'बहुत अधिक OTP अनुरोध। कृपया थोड़ी देर बाद प्रयास करें।',
        req.requestId
      );
      return;
    }

    res.json({
      phoneE164,
      expiresInSeconds: result.expiresInSeconds,
      resendCooldownSeconds: result.resendCooldownSeconds,
      ...(result.devOtpPreview ? { devOtpPreview: result.devOtpPreview } : {}),
    });
  });

  app.post('/api/v1/auth/otp/verify', smallJson, (req: AuthedRequest, res: Response) => {
    const parsed = otpVerifySchema.safeParse(req.body);
    if (!parsed.success) {
      sendApiError(
        res,
        400,
        'INVALID_INPUT',
        'Enter a valid mobile number and 6-digit OTP.',
        'कृपया सही मोबाइल नंबर और 6 अंकों का OTP दर्ज करें।',
        req.requestId
      );
      return;
    }
    const phoneE164 = normalizeIndianPhone(parsed.data.phone);
    if (!phoneE164) {
      sendApiError(
        res,
        400,
        'INVALID_PHONE',
        'Invalid Indian mobile number.',
        'अमान्य मोबाइल नंबर।',
        req.requestId
      );
      return;
    }

    const verified = store.verifyOtpAndUpsertUser({
      phoneE164,
      otp: parsed.data.otp,
      requestedRole: parsed.data.role,
      lang: parsed.data.lang,
      requestId: req.requestId ?? 'req',
    });

    if (!verified.ok) {
      const msgMap: Record<string, { en: string; hi: string }> = {
        OTP_EXPIRED: {
          en: 'OTP expired. Please request a new code.',
          hi: 'OTP समाप्त हो गया है। कृपया नया OTP मँगवाएँ।',
        },
        OTP_MAX_ATTEMPTS: {
          en: 'Too many wrong attempts. Request a new OTP.',
          hi: 'बहुत अधिक गलत प्रयास। नया OTP मँगवाएँ।',
        },
        OTP_INVALID: {
          en: 'Incorrect OTP. Please try again.',
          hi: 'गलत OTP। कृपया पुनः प्रयास करें।',
        },
        ACCOUNT_SUSPENDED: {
          en: 'This account is suspended. Contact support.',
          hi: 'यह खाता निलंबित है। सहायता से संपर्क करें।',
        },
        ACCOUNT_DISABLED: {
          en: 'This account is disabled.',
          hi: 'यह खाता बंद कर दिया गया है।',
        },
      };
      const m = msgMap[verified.code] ?? { en: 'Verification failed.', hi: 'सत्यापन विफल।' };
      sendApiError(res, verified.status, verified.code, m.en, m.hi, req.requestId);
      return;
    }

    const { token, expiresAt } = signSessionToken(verified.user.id, verified.user.role);
    const hydrated = store.getUserHydrated(verified.user.id);
    if (!hydrated) {
      sendApiError(res, 500, 'SERVER_ERROR', 'Unable to load account.', 'खाता लोड नहीं हुआ।');
      return;
    }
    res.json({ token, expiresAt, isNewUser: verified.isNewUser, ...hydrated });
  });

  app.post('/api/v1/auth/logout', requireAuth, (req: AuthedRequest, res: Response) => {
    if (req.session) {
      revokeSessionToken(req.session.jti);
    }
    res.json({ ok: true });
  });

  // --- SUPABASE & GOOGLE OAUTH (Iframe-safe popup flow) ---
  app.get('/api/v1/auth/config', (_req, res: Response) => {
    res.json(getSupabaseAuthStatus());
  });

  app.post('/api/v1/auth/google/url', async (req: AuthedRequest, res: Response) => {
    const result = await buildGoogleOAuthUrl();
    if (!result.ok) {
      sendApiError(
        res,
        503,
        result.code,
        'Google sign-in is not configured yet. Add Supabase credentials in Settings → Secrets.',
        'Google लॉगिन अभी सेट नहीं है। Settings → Secrets में Supabase जानकारी जोड़ें।',
        req.requestId
      );
      return;
    }
    res.json({ url: result.url });
  });

  app.post('/api/v1/auth/supabase/exchange', smallJson, async (req: AuthedRequest, res: Response) => {
    const body = (req.body ?? {}) as {
      accessToken?: string;
      code?: string;
      role?: 'driver' | 'mechanic' | 'admin';
      lang?: 'en' | 'hi';
    };

    const verified = await verifySupabaseGoogleSession({
      accessToken: typeof body.accessToken === 'string' ? body.accessToken : undefined,
      code: typeof body.code === 'string' ? body.code : undefined,
    });

    if (!verified.ok) {
      sendApiError(
        res,
        verified.status,
        verified.code,
        'Could not verify Google sign-in session.',
        'Google लॉगिन सत्र सत्यापित नहीं हो सका।',
        req.requestId
      );
      return;
    }

    const upserted = store.upsertGoogleUser({
      email: verified.email,
      name: verified.name,
      requestedRole: body.role,
      isAdminEmail: isAllowlistedAdminEmail(verified.email),
      lang: body.lang === 'hi' ? 'hi' : 'en',
      requestId: req.requestId ?? 'req',
    });

    if (!upserted.ok) {
      sendApiError(
        res,
        upserted.status,
        upserted.code,
        'Account is disabled or suspended.',
        'यह खाता बंद या निलंबित है।',
        req.requestId
      );
      return;
    }

    const { token, expiresAt } = signSessionToken(upserted.user.id, upserted.user.role);
    const hydrated = store.getUserHydrated(upserted.user.id);
    if (!hydrated) {
      sendApiError(res, 500, 'SERVER_ERROR', 'Unable to load account.', 'खाता लोड नहीं हुआ।');
      return;
    }
    res.json({ token, expiresAt, isNewUser: upserted.isNewUser, ...hydrated });
  });

  // Minimal HTML popup callback (handles both PKCE ?code= and implicit #access_token= hashes)
  const handleOAuthCallback = (_req: AuthedRequest, res: Response) => {
    res
      .status(200)
      .setHeader('Content-Type', 'text/html; charset=utf-8')
      .send(`<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>Sahayak Sign-In</title></head>
  <body style="font-family:system-ui,sans-serif;padding:2rem;text-align:center;color:#0f172a;">
    <p id="msg">Completing sign-in…</p>
    <script>
      (function () {
        var params = new URLSearchParams(window.location.search);
        var hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
        var code = params.get('code') || '';
        var accessToken = hashParams.get('access_token') || '';
        var err = params.get('error_description') || params.get('error') || hashParams.get('error_description') || '';
        var payload = {
          type: 'SUPABASE_OAUTH_CALLBACK',
          code: code,
          accessToken: accessToken,
          error: err
        };
        if (window.opener && window.opener !== window) {
          window.opener.postMessage(payload, window.location.origin);
          window.close();
        } else {
          document.getElementById('msg').textContent = err ? ('Sign-in failed: ' + err) : 'Sign-in complete. You may close this window.';
          setTimeout(function () { window.location.href = '/'; }, 1200);
        }
      })();
    </script>
  </body>
</html>`);
  };
  app.get('/auth/callback', handleOAuthCallback);
  app.get('/auth/callback/', handleOAuthCallback);

  // --- PROFILE & DPDP ---
  app.get('/api/v1/me', requireAuth, (req: AuthedRequest, res: Response) => {
    const hydrated = store.getUserHydrated(req.session!.sub);
    if (!hydrated) {
      sendApiError(res, 404, 'USER_NOT_FOUND', 'Account not found.', 'खाता नहीं मिला।', req.requestId);
      return;
    }
    res.json(hydrated);
  });

  app.patch('/api/v1/me', requireAuth, smallJson, (req: AuthedRequest, res: Response) => {
    const parsed = updateMeSchema.safeParse(req.body);
    if (!parsed.success) {
      sendApiError(
        res,
        400,
        'INVALID_INPUT',
        'Please provide valid profile details.',
        'कृपया सही प्रोफ़ाइल विवरण दर्ज करें।',
        req.requestId
      );
      return;
    }
    const updated = store.updateUser(req.session!.sub, parsed.data);
    if (!updated) {
      sendApiError(res, 404, 'USER_NOT_FOUND', 'Account not found.', 'खाता नहीं मिला।', req.requestId);
      return;
    }
    res.json(store.getUserHydrated(req.session!.sub));
  });

  app.post('/api/v1/me/consents', requireAuth, smallJson, (req: AuthedRequest, res: Response) => {
    const parsed = consentSubmitSchema.safeParse(req.body);
    if (!parsed.success) {
      sendApiError(
        res,
        400,
        'INVALID_CONSENT',
        'Please select required privacy consents.',
        'कृपया आवश्यक गोपनीयता सहमति चुनें।',
        req.requestId
      );
      return;
    }
    store.grantConsents(
      req.session!.sub,
      parsed.data.purposes,
      parsed.data.policyVersion,
      req.requestId ?? 'req'
    );
    res.json(store.getUserHydrated(req.session!.sub));
  });

  app.post('/api/v1/me/data-export', requireAuth, (req: AuthedRequest, res: Response) => {
    const data = store.exportUserData(req.session!.sub);
    if (!data) {
      sendApiError(res, 404, 'USER_NOT_FOUND', 'Account not found.', 'खाता नहीं मिला।', req.requestId);
      return;
    }
    res.json(data);
  });

  app.delete('/api/v1/me', requireAuth, (req: AuthedRequest, res: Response) => {
    const ok = store.deleteAndAnonymizeUser(req.session!.sub, req.requestId ?? 'req');
    if (!ok) {
      sendApiError(res, 404, 'USER_NOT_FOUND', 'Account not found.', 'खाता नहीं मिला।', req.requestId);
      return;
    }
    if (req.session) revokeSessionToken(req.session.jti);
    res.json({ ok: true });
  });

  // --- DRIVER PROFILE ---
  app.put(
    '/api/v1/driver/profile',
    requireAuth,
    requireRole('driver'),
    smallJson,
    (req: AuthedRequest, res: Response) => {
      const parsed = driverProfileSchema.safeParse(req.body);
      if (!parsed.success) {
        sendApiError(
          res,
          400,
          'INVALID_DRIVER_PROFILE',
          'Check vehicle registration and emergency contact details.',
          'वाहन नंबर और आपातकालीन संपर्क विवरण जाँचें।',
          req.requestId
        );
        return;
      }
      let normalizedEmergency = '';
      if (parsed.data.emergencyContactPhone) {
        const phone = normalizeIndianPhone(parsed.data.emergencyContactPhone);
        if (!phone) {
          sendApiError(
            res,
            400,
            'INVALID_EMERGENCY_PHONE',
            'Emergency contact must be a valid 10-digit Indian mobile number.',
            'आपातकालीन संपर्क 10 अंकों का सही मोबाइल नंबर होना चाहिए।',
            req.requestId
          );
          return;
        }
        normalizedEmergency = phone;
      }

      const profile = store.updateDriverProfile(
        req.session!.sub,
        {
          vehicleType: parsed.data.vehicleType,
          vehicleRegNo: parsed.data.vehicleRegNo,
          emergencyContactName: parsed.data.emergencyContactName,
          emergencyContactPhone: normalizedEmergency,
        },
        req.requestId ?? 'req'
      );
      res.json({ driverProfile: profile });
    }
  );

  // --- MECHANIC PROFILE, KYC & AVAILABILITY ---
  app.put(
    '/api/v1/mechanic/profile',
    requireAuth,
    requireRole('mechanic'),
    smallJson,
    (req: AuthedRequest, res: Response) => {
      const parsed = mechanicProfileSchema.safeParse(req.body);
      if (!parsed.success) {
        sendApiError(
          res,
          400,
          'INVALID_MECHANIC_PROFILE',
          'Enter shop name, select at least 1 skill, and set radius between 5–100 km.',
          'दुकान का नाम, कम से कम 1 कौशल और 5–100 किमी दायरा चुनें।',
          req.requestId
        );
        return;
      }
      const updated = store.updateMechanicProfile(
        req.session!.sub,
        {
          shopName: parsed.data.shopName,
          highwayCorridor: parsed.data.highwayCorridor,
          landmark: parsed.data.landmark,
          skills: parsed.data.skills as ProblemType[],
          serviceRadiusKm: parsed.data.serviceRadiusKm,
          shopLocation: parsed.data.shopLocation,
        },
        req.requestId ?? 'req'
      );
      res.json({ mechanicProfile: updated });
    }
  );

  app.post(
    '/api/v1/mechanic/kyc/documents',
    requireAuth,
    requireRole('mechanic'),
    uploadJson,
    (req: AuthedRequest, res: Response) => {
      const parsed = kycUploadSchema.safeParse(req.body);
      if (!parsed.success) {
        sendApiError(
          res,
          400,
          'INVALID_UPLOAD',
          'Provide a valid JPG, PNG, WebP, or PDF file under 5 MB.',
          'कृपया 5 MB से छोटी JPG, PNG, WebP या PDF फ़ाइल अपलोड करें।',
          req.requestId
        );
        return;
      }
      const bytes = Buffer.from(parsed.data.dataBase64, 'base64');
      const check = validateKycUploadPayload({
        declaredMime: parsed.data.mimeType,
        sizeBytes: bytes.length,
        bytes: new Uint8Array(bytes),
      });
      if (!check.ok) {
        sendApiError(
          res,
          400,
          check.code,
          'File content does not match allowed document format or exceeds 5 MB.',
          'फ़ाइल का वास्तविक प्रकार अमान्य है या आकार 5 MB से अधिक है।',
          req.requestId
        );
        return;
      }

      const result = store.addKycDocument({
        mechanicId: req.session!.sub,
        docType: parsed.data.docType as Parameters<typeof store.addKycDocument>[0]['docType'],
        idNumber: parsed.data.idNumber,
        fileName: parsed.data.fileName,
        mimeType: check.mime,
        bytes,
        requestId: req.requestId ?? 'req',
      });
      if (!result) {
        sendApiError(res, 404, 'MECHANIC_NOT_FOUND', 'Profile not found.', 'प्रोफ़ाइल नहीं मिली।');
        return;
      }
      res.status(201).json({
        document: result.doc,
        mechanicProfile: result.profile,
      });
    }
  );

  app.patch(
    '/api/v1/mechanic/availability',
    requireAuth,
    requireRole('mechanic'),
    smallJson,
    (req: AuthedRequest, res: Response) => {
      const parsed = availabilitySchema.safeParse(req.body);
      if (!parsed.success) {
        sendApiError(res, 400, 'INVALID_INPUT', 'Invalid status.', 'अमान्य स्थिति।', req.requestId);
        return;
      }
      const hydrated = store.getUserHydrated(req.session!.sub);
      if (!hydrated?.mechanicProfile) {
        sendApiError(res, 404, 'MECHANIC_NOT_FOUND', 'Profile not found.', 'प्रोफ़ाइल नहीं मिली।');
        return;
      }
      if (parsed.data.isOnline) {
        const gate = canMechanicGoOnline(hydrated.mechanicProfile);
        if (!gate.allowed) {
          sendApiError(
            res,
            403,
            gate.reasonCode ?? 'KYC_NOT_VERIFIED',
            gate.reasonCode === 'SKILLS_REQUIRED'
              ? 'Select at least one repair skill before going online.'
              : 'Admin must verify your KYC before you can go online.',
            gate.reasonCode === 'SKILLS_REQUIRED'
              ? 'ऑनलाइन जाने से पहले कम से कम एक कौशल चुनें।'
              : 'ऑनलाइन जाने से पहले एडमिन द्वारा KYC सत्यापन आवश्यक है।',
            req.requestId
          );
          return;
        }
      }
      const updated = store.setMechanicAvailability(
        req.session!.sub,
        parsed.data.isOnline,
        req.requestId ?? 'req'
      );
      res.json({ mechanicProfile: updated });
    }
  );

  // Authorized document preview (object-level auth: owning mechanic OR admin only)
  app.get('/api/v1/kyc-documents/:docId/preview', requireAuth, (req: AuthedRequest, res: Response) => {
    const docId = String(req.params.docId ?? '');
    const blob = store.getKycDocumentBlob(docId);
    if (!blob) {
      sendApiError(res, 404, 'DOC_NOT_FOUND', 'Document not found.', 'दस्तावेज़ नहीं मिला।', req.requestId);
      return;
    }
    const isOwner = blob.doc.mechanicId === req.session!.sub;
    const isAdmin = req.session!.role === 'admin';
    if (!isOwner && !isAdmin) {
      sendApiError(res, 403, 'FORBIDDEN', 'Access denied.', 'अनुमति नहीं है।', req.requestId);
      return;
    }
    if (!blob.doc.mimeType.startsWith('image/')) {
      sendApiError(res, 400, 'NO_IMAGE_PREVIEW', 'Preview available for images only.', 'प्रीव्यू केवल छवियों के लिए है।');
      return;
    }
    res.setHeader('Content-Type', blob.doc.mimeType);
    res.setHeader('Cache-Control', 'private, max-age=60');
    res.send(blob.bytes);
  });

  // --- ADMIN OPS & KYC VERIFICATION ---
  app.get(
    '/api/v1/admin/mechanics',
    requireAuth,
    requireRole('admin'),
    (req: AuthedRequest, res: Response) => {
      const status = typeof req.query.status === 'string' ? req.query.status : 'all';
      res.json({ items: store.listMechanicsForAdmin(status) });
    }
  );

  app.post(
    '/api/v1/admin/mechanics/:id/verify',
    requireAuth,
    requireRole('admin'),
    smallJson,
    (req: AuthedRequest, res: Response) => {
      const parsed = adminVerifySchema.safeParse(req.body);
      if (!parsed.success) {
        sendApiError(
          res,
          400,
          'INVALID_DECISION',
          'Provide a valid verification decision.',
          'सही सत्यापन निर्णय चुनें।',
          req.requestId
        );
        return;
      }
      const mechanicId = String(req.params.id ?? '');
      const result = store.reviewMechanicKyc({
        adminId: req.session!.sub,
        mechanicId,
        decision: parsed.data.decision,
        reason: parsed.data.reason,
        requestId: req.requestId ?? 'req',
      });
      if (!result.ok) {
        const msg =
          result.code === 'REASON_REQUIRED'
            ? {
                en: 'A rejection reason is required.',
                hi: 'अस्वीकृति का कारण लिखना आवश्यक है।',
              }
            : result.code === 'INVALID_KYC_TRANSITION'
            ? {
                en: 'Mechanic has not submitted KYC documents yet.',
                hi: 'मैकेनिक ने अभी KYC दस्तावेज़ जमा नहीं किए हैं।',
              }
            : { en: 'Mechanic not found.', hi: 'मैकेनिक नहीं मिला।' };
        sendApiError(res, result.status, result.code, msg.en, msg.hi, req.requestId);
        return;
      }
      res.json(result.item);
    }
  );

  // --- SPRINT 2-4: SOS, MATCHING, TRACKING, CHAT, QUOTES, PAYMENTS, RATINGS & DISPUTES ---
  app.post(
    '/api/v1/jobs',
    requireAuth,
    requireRole('driver'),
    uploadJson,
    (req: AuthedRequest, res: Response) => {
      const parsed = jobCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        sendApiError(
          res,
          400,
          'INVALID_SOS',
          'Please pick a problem type, landmark, and valid pin coordinates.',
          'कृपया समस्या प्रकार, लैंडमार्क और सही लोकेशन चुनें।',
          req.requestId
        );
        return;
      }
      const result = jobsStore.createJob({
        driverId: req.session!.sub,
        clientRequestId: parsed.data.clientRequestId,
        problemType: parsed.data.problemType as ProblemType,
        notes: parsed.data.notes,
        landmark: parsed.data.landmark,
        driverLocation: parsed.data.driverLocation,
        media: parsed.data.media,
        requestId: req.requestId ?? 'req',
      });
      if (!result.ok) {
        sendApiError(
          res,
          result.status,
          result.code,
          result.code === 'ACTIVE_JOB_EXISTS'
            ? 'You already have an active SOS request.'
            : 'Could not create SOS request.',
          result.code === 'ACTIVE_JOB_EXISTS'
            ? 'आपका एक सक्रिय SOS अनुरोध पहले से चल रहा है।'
            : 'SOS अनुरोध नहीं बन सका।',
          req.requestId
        );
        return;
      }
      res.status(result.deduplicated ? 200 : 201).json({
        job: result.job,
        deduplicated: result.deduplicated,
      });
    }
  );

  app.get('/api/v1/driver/jobs', requireAuth, requireRole('driver'), (req: AuthedRequest, res: Response) => {
    res.json(jobsStore.getDriverJobs(req.session!.sub));
  });

  app.get(
    '/api/v1/mechanic/jobs',
    requireAuth,
    requireRole('mechanic'),
    (req: AuthedRequest, res: Response) => {
      res.json(jobsStore.getMechanicJobs(req.session!.sub));
    }
  );

  app.get('/api/v1/jobs/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const job = jobsStore.getJobForViewer(String(req.params.id ?? ''), req.session!.sub, req.session!.role);
    if (!job) {
      sendApiError(res, 404, 'JOB_NOT_FOUND', 'Job not found.', 'काम नहीं मिला।', req.requestId);
      return;
    }
    res.json({ job });
  });

  app.post('/api/v1/jobs/:id/widen-radius', requireAuth, (req: AuthedRequest, res: Response) => {
    const result = jobsStore.widenSearchRadius(
      String(req.params.id ?? ''),
      req.session!.sub,
      req.session!.role,
      req.requestId ?? 'req'
    );
    if (!result.ok) {
      sendApiError(res, result.status, result.code, 'Cannot widen search radius.', 'दायरा नहीं बढ़ाया जा सका।', req.requestId);
      return;
    }
    res.json({ job: result.job });
  });

  app.post('/api/v1/jobs/:id/accept', requireAuth, requireRole('mechanic'), (req: AuthedRequest, res: Response) => {
    const result = jobsStore.acceptJob(String(req.params.id ?? ''), req.session!.sub, req.requestId ?? 'req');
    if (!result.ok) {
      sendApiError(
        res,
        result.status,
        result.code,
        result.code === 'ALREADY_ASSIGNED'
          ? 'Another mechanic already accepted this job.'
          : result.code === 'MECHANIC_BUSY'
          ? 'Complete your active job before accepting another.'
          : 'You must be verified and online to accept jobs.',
        result.code === 'ALREADY_ASSIGNED'
          ? 'यह अनुरोध किसी अन्य मैकेनिक ने स्वीकार कर लिया है।'
          : result.code === 'MECHANIC_BUSY'
          ? 'नया काम लेने से पहले मौजूदा काम पूरा करें।'
          : 'काम स्वीकार करने के लिए सत्यापित और ऑनलाइन होना ज़रूरी है।',
        req.requestId
      );
      return;
    }
    res.json({ job: result.job });
  });

  app.post('/api/v1/jobs/:id/reject', requireAuth, requireRole('mechanic'), (req: AuthedRequest, res: Response) => {
    const result = jobsStore.rejectJob(String(req.params.id ?? ''), req.session!.sub, req.requestId ?? 'req');
    if (!result.ok) {
      sendApiError(res, result.status, result.code, 'Could not decline job.', 'अनुरोध अस्वीकार नहीं हो सका।', req.requestId);
      return;
    }
    res.json({ job: result.job });
  });

  app.post(
    '/api/v1/jobs/:id/status',
    requireAuth,
    requireRole('mechanic'),
    smallJson,
    (req: AuthedRequest, res: Response) => {
      const status = req.body?.status;
      if (status !== 'en_route' && status !== 'arrived' && status !== 'completed') {
        sendApiError(res, 400, 'INVALID_STATUS', 'Unsupported status update.', 'अमान्य स्थिति।', req.requestId);
        return;
      }
      const result = jobsStore.advanceJobStatus(
        String(req.params.id ?? ''),
        req.session!.sub,
        status,
        req.requestId ?? 'req'
      );
      if (!result.ok) {
        sendApiError(
          res,
          result.status,
          result.code,
          result.code === 'QUOTE_APPROVAL_REQUIRED'
            ? 'Driver must approve the price quote before completion.'
            : 'Invalid status transition.',
          result.code === 'QUOTE_APPROVAL_REQUIRED'
            ? 'काम पूरा करने से पहले चालक द्वारा कोट की स्वीकृति आवश्यक है।'
            : 'स्थिति परिवर्तन अमान्य है।',
          req.requestId
        );
        return;
      }
      res.json({ job: result.job });
    }
  );

  app.post(
    '/api/v1/jobs/:id/verify-otp',
    requireAuth,
    requireRole('mechanic'),
    smallJson,
    (req: AuthedRequest, res: Response) => {
      const parsed = arrivalOtpSchema.safeParse(req.body);
      if (!parsed.success) {
        sendApiError(res, 400, 'INVALID_OTP', 'Enter the 4-digit arrival OTP.', '4 अंकों का आगमन OTP दर्ज करें।', req.requestId);
        return;
      }
      const result = jobsStore.verifyArrivalOtp(
        String(req.params.id ?? ''),
        req.session!.sub,
        parsed.data.otp,
        req.requestId ?? 'req'
      );
      if (!result.ok) {
        sendApiError(
          res,
          result.status,
          result.code,
          'Incorrect arrival OTP. Ask the driver to read the 4-digit code.',
          'गलत आगमन OTP। कृपया चालक से 4 अंकों का कोड पूछें।',
          req.requestId
        );
        return;
      }
      res.json({ job: result.job });
    }
  );

  app.post(
    '/api/v1/jobs/:id/location',
    requireAuth,
    requireRole('mechanic'),
    smallJson,
    (req: AuthedRequest, res: Response) => {
      const parsed = jobLocationSchema.safeParse(req.body);
      if (!parsed.success) {
        sendApiError(res, 400, 'INVALID_LOCATION', 'Provide valid coordinates.', 'सही लोकेशन निर्देशांक भेजें।', req.requestId);
        return;
      }
      const result = jobsStore.updateMechanicLocation(
        String(req.params.id ?? ''),
        req.session!.sub,
        parsed.data
      );
      if (!result.ok) {
        sendApiError(res, result.status, result.code, 'Could not update location.', 'लोकेशन अपडेट नहीं हुई।', req.requestId);
        return;
      }
      res.json({ job: result.job });
    }
  );

  app.post(
    '/api/v1/jobs/:id/quote',
    requireAuth,
    requireRole('mechanic'),
    smallJson,
    (req: AuthedRequest, res: Response) => {
      const parsed = jobQuoteSchema.safeParse(req.body);
      if (!parsed.success) {
        sendApiError(res, 400, 'INVALID_QUOTE', 'Enter valid quote amounts.', 'सही कोट राशि दर्ज करें।', req.requestId);
        return;
      }
      const result = jobsStore.submitQuote(
        String(req.params.id ?? ''),
        req.session!.sub,
        parsed.data,
        req.requestId ?? 'req'
      );
      if (!result.ok) {
        sendApiError(res, result.status, result.code, 'Could not send quote.', 'कोट नहीं भेजा जा सका।', req.requestId);
        return;
      }
      res.json({ job: result.job });
    }
  );

  app.post(
    '/api/v1/jobs/:id/quote/decision',
    requireAuth,
    requireRole('driver'),
    smallJson,
    (req: AuthedRequest, res: Response) => {
      const parsed = jobQuoteDecisionSchema.safeParse(req.body);
      if (!parsed.success) {
        sendApiError(res, 400, 'INVALID_DECISION', 'Choose approve or reject.', 'स्वीकार या अस्वीकार चुनें।', req.requestId);
        return;
      }
      const result = jobsStore.decideQuote(
        String(req.params.id ?? ''),
        req.session!.sub,
        parsed.data.decision,
        req.requestId ?? 'req'
      );
      if (!result.ok) {
        sendApiError(res, result.status, result.code, 'No pending quote found.', 'कोई लंबित कोट नहीं मिला।', req.requestId);
        return;
      }
      res.json({ job: result.job });
    }
  );

  app.post(
    '/api/v1/jobs/:id/payment',
    requireAuth,
    requireRole('driver'),
    smallJson,
    (req: AuthedRequest, res: Response) => {
      const parsed = jobPaymentSchema.safeParse(req.body);
      if (!parsed.success) {
        sendApiError(res, 400, 'INVALID_PAYMENT', 'Select a valid payment method.', 'सही भुगतान माध्यम चुनें।', req.requestId);
        return;
      }
      const result = jobsStore.recordPayment(
        String(req.params.id ?? ''),
        req.session!.sub,
        parsed.data.method,
        parsed.data.reference,
        req.requestId ?? 'req'
      );
      if (!result.ok) {
        sendApiError(res, result.status, result.code, 'Approve price quote before payment.', 'भुगतान से पहले कोट स्वीकार करें।', req.requestId);
        return;
      }
      res.json({ job: result.job });
    }
  );

  app.post(
    '/api/v1/jobs/:id/rating',
    requireAuth,
    requireRole('driver'),
    smallJson,
    (req: AuthedRequest, res: Response) => {
      const parsed = jobRatingSchema.safeParse(req.body);
      if (!parsed.success) {
        sendApiError(res, 400, 'INVALID_RATING', 'Select 1 to 5 stars.', '1 से 5 स्टार चुनें।', req.requestId);
        return;
      }
      const result = jobsStore.rateJob(
        String(req.params.id ?? ''),
        req.session!.sub,
        parsed.data.stars,
        parsed.data.comment,
        req.requestId ?? 'req'
      );
      if (!result.ok) {
        sendApiError(res, result.status, result.code, 'Could not submit rating.', 'रेटिंग दर्ज नहीं हुई।', req.requestId);
        return;
      }
      res.json({ job: result.job });
    }
  );

  app.post(
    '/api/v1/jobs/:id/dispute',
    requireAuth,
    smallJson,
    (req: AuthedRequest, res: Response) => {
      const parsed = jobDisputeSchema.safeParse(req.body);
      if (!parsed.success) {
        sendApiError(res, 400, 'INVALID_DISPUTE', 'Describe the issue (at least 8 characters).', 'समस्या लिखें (कम से कम 8 अक्षर)।', req.requestId);
        return;
      }
      const result = jobsStore.raiseDispute(
        String(req.params.id ?? ''),
        req.session!.sub,
        req.session!.role,
        parsed.data.reason,
        req.requestId ?? 'req'
      );
      if (!result.ok) {
        sendApiError(res, result.status, result.code, 'Could not open dispute.', 'शिकायत दर्ज नहीं हुई।', req.requestId);
        return;
      }
      res.json({ job: result.job });
    }
  );

  app.post(
    '/api/v1/jobs/:id/cancel',
    requireAuth,
    smallJson,
    (req: AuthedRequest, res: Response) => {
      const parsed = jobCancelSchema.safeParse(req.body ?? {});
      const result = jobsStore.cancelJob(
        String(req.params.id ?? ''),
        req.session!.sub,
        req.session!.role,
        parsed.success ? parsed.data.reason : 'Cancelled by user',
        req.requestId ?? 'req'
      );
      if (!result.ok) {
        sendApiError(res, result.status, result.code, 'This job cannot be cancelled now.', 'यह अनुरोध अभी रद्द नहीं किया जा सकता।', req.requestId);
        return;
      }
      res.json({ job: result.job });
    }
  );

  app.get('/api/v1/jobs/:id/messages', requireAuth, (req: AuthedRequest, res: Response) => {
    const messages = jobsStore.getChatMessages(String(req.params.id ?? ''), req.session!.sub, req.session!.role);
    if (!messages) {
      sendApiError(res, 403, 'FORBIDDEN', 'Not allowed to read this chat.', 'यह चैट देखने की अनुमति नहीं है।', req.requestId);
      return;
    }
    res.json({ messages });
  });

  app.post('/api/v1/jobs/:id/messages', requireAuth, smallJson, (req: AuthedRequest, res: Response) => {
    const parsed = jobChatSchema.safeParse(req.body);
    if (!parsed.success) {
      sendApiError(res, 400, 'INVALID_MESSAGE', 'Enter a short message.', 'कृपया संदेश लिखें।', req.requestId);
      return;
    }
    const result = jobsStore.addChatMessage(
      String(req.params.id ?? ''),
      req.session!.sub,
      req.session!.role,
      parsed.data.text
    );
    if (!result.ok) {
      sendApiError(res, result.status, result.code, 'Message could not be sent.', 'संदेश नहीं भेजा जा सका।', req.requestId);
      return;
    }
    res.status(201).json({ message: result.message });
  });

  app.get('/api/v1/job-media/:mediaId', requireAuth, (req: AuthedRequest, res: Response) => {
    const blob = jobsStore.getMediaBlob(String(req.params.mediaId ?? ''), req.session!.sub, req.session!.role);
    if (!blob) {
      sendApiError(res, 404, 'MEDIA_NOT_FOUND', 'Media not found.', 'फ़ाइल नहीं मिली।', req.requestId);
      return;
    }
    res.setHeader('Content-Type', blob.mimeType);
    res.setHeader('Cache-Control', 'private, max-age=120');
    res.send(blob.bytes);
  });

  app.post('/api/v1/jobs/:id/share-link', requireAuth, requireRole('driver'), (req: AuthedRequest, res: Response) => {
    const base = getAppBaseUrl() || `${req.protocol}://${req.get('host')}`;
    const result = jobsStore.createShareLink(String(req.params.id ?? ''), req.session!.sub, base);
    if (!result.ok) {
      sendApiError(res, result.status, result.code, 'Cannot create share link.', 'शेयर लिंक नहीं बन सका।', req.requestId);
      return;
    }
    res.status(201).json({ link: result.link });
  });

  app.delete('/api/v1/jobs/:id/share-link', requireAuth, requireRole('driver'), (req: AuthedRequest, res: Response) => {
    jobsStore.revokeShareLink(String(req.params.id ?? ''), req.session!.sub);
    res.json({ ok: true });
  });

  app.get('/api/v1/share/:token', (req: AuthedRequest, res: Response) => {
    const payload = jobsStore.getPublicShareTrack(String(req.params.token ?? ''));
    if (!payload) {
      sendApiError(
        res,
        404,
        'SHARE_LINK_EXPIRED',
        'This live location link has expired or been revoked.',
        'यह लाइव लोकेशन लिंक समाप्त या बंद हो चुका है।',
        req.requestId
      );
      return;
    }
    res.json(payload);
  });

  app.get('/api/v1/notifications', requireAuth, (req: AuthedRequest, res: Response) => {
    res.json({ notifications: jobsStore.getNotifications(req.session!.sub) });
  });

  app.post('/api/v1/notifications/read-all', requireAuth, (req: AuthedRequest, res: Response) => {
    jobsStore.markAllNotificationsRead(req.session!.sub);
    res.json({ ok: true });
  });

  // --- ADMIN OPS, DISPATCH & DISPUTES ---
  app.get('/api/v1/admin/jobs', requireAuth, requireRole('admin'), (_req: AuthedRequest, res: Response) => {
    res.json({ jobs: jobsStore.getAdminJobs() });
  });

  app.post(
    '/api/v1/admin/jobs/:id/assign',
    requireAuth,
    requireRole('admin'),
    smallJson,
    (req: AuthedRequest, res: Response) => {
      const parsed = adminAssignJobSchema.safeParse(req.body);
      if (!parsed.success) {
        sendApiError(res, 400, 'INVALID_MECHANIC', 'Select a verified mechanic.', 'सत्यापित मैकेनिक चुनें।', req.requestId);
        return;
      }
      const result = jobsStore.adminAssignMechanic(
        String(req.params.id ?? ''),
        req.session!.sub,
        parsed.data.mechanicId,
        req.requestId ?? 'req'
      );
      if (!result.ok) {
        sendApiError(res, result.status, result.code, 'Could not assign mechanic.', 'मैकेनिक असाइन नहीं हुआ।', req.requestId);
        return;
      }
      res.json({ job: result.job });
    }
  );

  app.get('/api/v1/admin/disputes', requireAuth, requireRole('admin'), (_req: AuthedRequest, res: Response) => {
    res.json({ disputes: jobsStore.getAdminDisputes() });
  });

  app.post(
    '/api/v1/admin/disputes/:jobId/resolve',
    requireAuth,
    requireRole('admin'),
    smallJson,
    (req: AuthedRequest, res: Response) => {
      const parsed = adminResolveDisputeSchema.safeParse(req.body);
      if (!parsed.success) {
        sendApiError(res, 400, 'INVALID_RESOLUTION', 'Add resolution notes.', 'समाधान टिप्पणी लिखें।', req.requestId);
        return;
      }
      const result = jobsStore.resolveDispute(
        String(req.params.jobId ?? ''),
        req.session!.sub,
        parsed.data.resolutionNotes,
        req.requestId ?? 'req'
      );
      if (!result.ok) {
        sendApiError(res, result.status, result.code, 'Dispute not found.', 'शिकायत नहीं मिली।', req.requestId);
        return;
      }
      res.json({ job: result.job });
    }
  );

  app.get(
    '/api/v1/admin/analytics',
    requireAuth,
    requireRole('admin'),
    (_req: AuthedRequest, res: Response) => {
      res.json({ ...store.getAdminAnalytics(), ...jobsStore.getJobMetrics() });
    }
  );

  app.get(
    '/api/v1/admin/audit-logs',
    requireAuth,
    requireRole('admin'),
    (_req: AuthedRequest, res: Response) => {
      res.json({ logs: store.getAuditLogs() });
    }
  );

  // Unknown API route handler
  app.use('/api', (req: AuthedRequest, res: Response) => {
    sendApiError(res, 404, 'NOT_FOUND', 'API endpoint not found.', 'एंडपॉइंट नहीं मिला।', req.requestId);
  });

  // Mount Vite middleware in dev, static dist in production
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  attachRealtimeServer(httpServer, (userId, role, jobId) =>
    jobsStore.canUserAccessJob(userId, role, jobId)
  );

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Sahayak server (HTTP + Socket.IO) listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Sahayak server:', err);
  process.exit(1);
});
