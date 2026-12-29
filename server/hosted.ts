import express, { type Request, type Response } from 'express';
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { sendApiError } from './auth.ts';
import {
  consentSubmitSchema, driverProfileSchema, hasRequiredDpdpConsents,
  mechanicProfileSchema, normalizeIndianPhone, updateMeSchema
} from '../src/shared/validation.ts';

const settings = () => ({
  url: process.env.SUPABASE_URL?.replace(/\/+$/, '') || '',
  key: process.env.SUPABASE_PUBLISHABLE_KEY || '',
  origin: process.env.APP_URL || ''
});

async function capabilities() {
  const { url, key } = settings();
  if (!url || !key) throw Error('Configuration missing');
  const r = await fetch(url + '/auth/v1/settings', {
    headers: { apikey: key }, signal: AbortSignal.timeout(6000)
  });
  if (!r.ok) throw Error('Auth unavailable');
  const body = await r.json();
  return { email: !!body.external?.email, google: !!body.external?.google, signup: !body.disable_signup };
}

const fail = (res: Response, status: number, code: string, en: string, hi: string) =>
  sendApiError(res, status, code, en, hi);

function handler(fn: (req: Request, res: Response) => Promise<unknown>): express.RequestHandler {
  return (req, res) => {
    void fn(req, res).catch(() => {
      if (!res.headersSent) fail(res, 503, 'BACKEND_UNAVAILABLE', 'Service unavailable. Please retry.', 'सेवा उपलब्ध नहीं है। फिर से प्रयास करें।');
    });
  };
}

export function hostedApi() {
  const router = express.Router();
  router.get('/health', (_, res) => res.json({ status: 'ok', version: '1.0.0' }));
  router.get('/ready', handler(async (_, res) => {
    const providers = await capabilities();
    const { url, key } = settings();
    const db = await fetch(url + '/rest/v1/rpc/sahayak_ready', { headers: { apikey: key }, signal: AbortSignal.timeout(6000) });
    if (!db.ok || (await db.json()) !== true || !(providers.email || providers.google)) throw Error('Not ready');
    return res.json({ status: 'ready', mode: 'profiles', dispatchEnabled: false,
      integrations: { supabaseConfigured: true, ...providers } });
  }));
  router.get('/auth/config', handler(async (_, res) => {
    const providers = await capabilities();
    const { url, key, origin } = settings();
    return res.json({ supabaseConfigured: true, googleAuthEnabled: providers.google,
      emailEnabled: providers.email, signupEnabled: providers.signup, supabaseUrl: url,
      publishableKey: key, callbackUrl: origin + '/auth/callback', dispatchEnabled: false });
  }));
  router.use('/auth/otp', (_, res) =>
    fail(res, 503, 'SMS_UNAVAILABLE', 'SMS is unavailable.', 'SMS उपलब्ध नहीं है।'));
  router.post('/auth/google/url', handler(async (_, res) => {
    if (!(await capabilities()).google) throw Error('Unavailable');
    const { url, origin } = settings();
    const login = new URL(url + '/auth/v1/authorize');
    login.searchParams.set('provider', 'google');
    login.searchParams.set('redirect_to', origin + '/auth/callback');
    return res.json({ url: login.href });
  }));
  router.use(express.json({ limit: '100kb' }));
  router.use(handler(async (req, res) => {
    const path = req.path;
    const exchange = path === '/auth/supabase/exchange' && req.method === 'POST';
    const token = exchange ? req.body?.accessToken : req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
    const unauthorized = () => fail(res, 401, 'UNAUTHORIZED', 'Sign in to continue.', 'आगे बढ़ने के लिए लॉगिन करें।');
    if (typeof token !== 'string' || !token || token.length > 16384 || token.split('.').length !== 3) return unauthorized();
    const { url, key } = settings();
    const db = createClient(url, key, {
      global: { headers: { Authorization: 'Bearer ' + token } },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    });
    const { data: { user }, error } = await db.auth.getUser(token);
    if (error || !user?.email || !user.email_confirmed_at) return unauthorized();
    const owner = user.id;
    const logout = async () => {
      const r = await fetch(url + '/auth/v1/logout?scope=local', {
        method: 'POST', headers: { apikey: key, Authorization: 'Bearer ' + token }
      });
      if (!r.ok) throw Error('Sign-out failed');
      return res.json({ ok: true });
    };
    if (path === '/auth/logout' && req.method === 'POST') return logout();
    const table = () => db.from('sahayak_profiles');
    const result = await table().select().eq('id', owner).maybeSingle();
    if (result.error) throw result.error;
    let row = result.data;
    const isNewUser = !row;
    if (!row && exchange) {
      const created = await table().insert({
        name: user.email.split('@')[0].slice(0,80),
        role: req.body.role === 'mechanic' ? 'mechanic' : 'driver',
        lang: req.body.lang === 'hi' ? 'hi' : 'en'
      }).select().single();
      if (created.error) throw created.error;
      row = created.data;
    }
    if (!row) return unauthorized();
    const invalid = () => fail(res, 400, 'INVALID_INPUT', 'Check your details.', 'जानकारी जाँचें।');
    const forbidden = () => fail(res, 403, 'FORBIDDEN', 'Access denied.', 'अनुमति नहीं है।');
    const save = async (patch: object) => {
      const updated = await table().update({ ...patch, updated_at: new Date().toISOString() })
        .eq('id', owner).select().single();
      if (updated.error) throw updated.error;
      row = updated.data;
    };
    const hydrate = () => {
      const common = { userId: owner, updatedAt: row.updated_at };
      const driver = driverProfileSchema.safeParse(row.profile);
      const mech = mechanicProfileSchema.safeParse(row.profile);
      const consents = z.array(z.object({
        id: z.string(), userId: z.string(), purpose: consentSubmitSchema.shape.purposes.element,
        grantedAt: z.string(), revokedAt: z.string().nullable(), policyVersion: z.string()
      })).catch([]).parse(row.consents);
      return {
        user: { id: owner, email: user.email, phoneE164: '', authProvider: user.app_metadata.provider,
          name: row.name, role: row.role, lang: row.lang, status: 'active', createdAt: row.created_at,
          updatedAt: row.updated_at },
        driverProfile: row.role !== 'driver' ? null : { ...common, ...(driver.success ? driver.data :
          { vehicleType: 'HCV', vehicleRegNo: '', emergencyContactName: '', emergencyContactPhone: '' }) },
        mechanicProfile: row.role !== 'mechanic' ? null : { ...common, ...(mech.success ? mech.data :
          { shopName: '', highwayCorridor: '', landmark: '', skills: [], serviceRadiusKm: 25, shopLocation: null }),
          kycStatus: 'unsubmitted', isOnline: false, ratingAvg: 0, completedJobs: 0,
          kycRejectionReason: null, kycReviewedAt: null, kycReviewedBy: null },
        kycDocuments: [], consents, hasRequiredConsents: hasRequiredDpdpConsents(consents, row.role)
      };
    };
    if (exchange) {
      const exp = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).exp;
      return res.json({ ...hydrate(), token, expiresAt: new Date(exp * 1000).toISOString(), isNewUser });
    }
    if (path.startsWith('/admin/')) return forbidden();
    switch (req.method + ' ' + path) {
      case 'GET /me':
      case 'POST /me/data-export': return res.json(hydrate());
      case 'DELETE /me': {
        const deleted = await table().delete().eq('id', owner);
        if (deleted.error) throw deleted.error;
        return logout();
      }
      case 'PATCH /me': {
        const parsed = updateMeSchema.safeParse(req.body);
        if (!parsed.success) return invalid();
        await save(parsed.data);
        return res.json(hydrate());
      }
      case 'POST /me/consents': {
        const parsed = consentSubmitSchema.safeParse(req.body);
        if (!parsed.success) return invalid();
        const consents = [...new Set(parsed.data.purposes)].map(purpose => ({
          purpose, userId: owner, id: randomUUID(), grantedAt: new Date().toISOString(),
          revokedAt: null, policyVersion: parsed.data.policyVersion
        }));
        await save({ consents });
        return res.json(hydrate());
      }
      case 'PUT /driver/profile':
      case 'PUT /mechanic/profile': {
        if (path !== '/' + row.role + '/profile') return forbidden();
        const parsed = (row.role === 'driver' ? driverProfileSchema : mechanicProfileSchema).safeParse(req.body);
        if (!parsed.success) return invalid();
        if ('emergencyContactPhone' in parsed.data && parsed.data.emergencyContactPhone &&
            !normalizeIndianPhone(parsed.data.emergencyContactPhone)) return invalid();
        await save({ profile: parsed.data });
        return res.json(hydrate());
      }
      default: return fail(res, 503, 'PILOT_ONLY', 'Live dispatch is unavailable.', 'लाइव सहायता उपलब्ध नहीं है।');
    }
  }));
  return router;
}
