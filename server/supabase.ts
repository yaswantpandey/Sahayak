import type { SupabaseClient } from '@supabase/supabase-js';
import {
  createAdminClient,
  createContextClient,
  resolveEnv,
  verifyCredentials,
} from '@supabase/server/core';

type ResolvedSupabaseEnv = NonNullable<ReturnType<typeof resolveEnv>['data']>;

function getSupabaseUrl(): string {
  return (process.env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
}

function getLegacyPublishableKey(): string {
  return (process.env.SUPABASE_ANON_KEY ?? '').trim();
}

function getLegacySecretKey(): string {
  return (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
}

function isLoopbackHost(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname === '::1' ||
    hostname === '[::1]' ||
    /^127\./.test(hostname)
  );
}

function buildFallbackJwksUrl(baseUrl: string): URL | null {
  try {
    const candidate = new URL(`${baseUrl}/auth/v1/.well-known/jwks.json`);
    if (candidate.protocol === 'https:') return candidate;
    if (candidate.protocol === 'http:' && isLoopbackHost(candidate.hostname)) {
      return candidate;
    }
    return null;
  } catch {
    return null;
  }
}

function resolveSupabaseServerEnv(): ResolvedSupabaseEnv | null {
  const url = getSupabaseUrl();
  if (!url || !/^https?:\/\//i.test(url)) return null;

  const hasPrimaryPublishable = Boolean(
    (process.env.SUPABASE_PUBLISHABLE_KEY ?? '').trim() ||
      (process.env.SUPABASE_PUBLISHABLE_KEYS ?? '').trim()
  );
  const hasPrimarySecret = Boolean(
    (process.env.SUPABASE_SECRET_KEY ?? '').trim() ||
      (process.env.SUPABASE_SECRET_KEYS ?? '').trim()
  );
  const hasExplicitJwks = Boolean(
    (process.env.SUPABASE_JWKS ?? '').trim() ||
      (process.env.SUPABASE_JWKS_URL ?? '').trim()
  );

  const overrides: Partial<ResolvedSupabaseEnv> = { url };

  if (!hasPrimaryPublishable) {
    const legacyAnon = getLegacyPublishableKey();
    if (legacyAnon) {
      overrides.publishableKeys = { default: legacyAnon };
    }
  }

  if (!hasPrimarySecret) {
    const legacyService = getLegacySecretKey();
    if (legacyService) {
      overrides.secretKeys = { default: legacyService };
    }
  }

  if (!hasExplicitJwks) {
    const fallbackJwks = buildFallbackJwksUrl(url);
    if (fallbackJwks) {
      overrides.jwks = fallbackJwks;
    }
  }

  const { data, error } = resolveEnv(overrides);
  if (error || !data) return null;
  return data;
}

export function getAppBaseUrl(): string {
  return (process.env.APP_URL ?? '').trim().replace(/\/+$/, '');
}

export function getSupabaseCallbackUrl(): string {
  const base = getAppBaseUrl();
  return base ? `${base}/auth/callback` : '/auth/callback';
}

export function isSupabaseConfigured(): boolean {
  const env = resolveSupabaseServerEnv();
  return Boolean(env && Object.keys(env.publishableKeys).length > 0);
}

export function getSupabasePublicClient(): SupabaseClient | null {
  const env = resolveSupabaseServerEnv();
  if (!env || Object.keys(env.publishableKeys).length === 0) return null;
  return createContextClient({ env });
}

export function getSupabaseContextClient(accessToken: string): SupabaseClient | null {
  const env = resolveSupabaseServerEnv();
  const token = accessToken.trim();
  if (!env || !token || Object.keys(env.publishableKeys).length === 0) return null;
  return createContextClient({
    auth: { token },
    env,
  });
}

export function getSupabaseAdminClient(): SupabaseClient | null {
  const env = resolveSupabaseServerEnv();
  if (!env || Object.keys(env.secretKeys).length === 0) return null;
  return createAdminClient({ env });
}

export function getSupabaseAuthStatus() {
  const env = resolveSupabaseServerEnv();
  const configured = Boolean(env && Object.keys(env.publishableKeys).length > 0);
  return {
    supabaseConfigured: configured,
    googleAuthEnabled: configured,
    hasServiceRole: Boolean(env && Object.keys(env.secretKeys).length > 0),
    jwksConfigured: Boolean(env?.jwks),
    verificationMode: 'jwks (@supabase/server)' as const,
    callbackUrl: getSupabaseCallbackUrl(),
  };
}

export function isAllowlistedAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  const envRaw = process.env.ADMIN_EMAILS ?? '';
  for (const part of envRaw.split(',')) {
    if (part.trim().toLowerCase() === normalized) return true;
  }
  return false;
}

export async function buildGoogleOAuthUrl(): Promise<
  { ok: true; url: string } | { ok: false; code: string; message: string }
> {
  const client = getSupabasePublicClient();
  if (!client) {
    return {
      ok: false,
      code: 'SUPABASE_NOT_CONFIGURED',
      message: 'Supabase URL and publishable key are not configured yet.',
    };
  }
  const base = getAppBaseUrl();
  if (!base) {
    return {
      ok: false,
      code: 'APP_URL_MISSING',
      message: 'APP_URL is required to build the OAuth callback URL.',
    };
  }
  const redirectTo = `${base}/auth/callback`;
  const { data, error } = await client.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo,
      skipBrowserRedirect: true,
      queryParams: {
        prompt: 'select_account',
      },
    },
  });

  if (error || !data?.url) {
    return {
      ok: false,
      code: 'OAUTH_URL_FAILED',
      message: error?.message ?? 'Could not initialize Google sign-in.',
    };
  }
  return { ok: true, url: data.url };
}

function extractDisplayName(
  meta: Record<string, unknown> | undefined,
  email: string
): string {
  const fullName =
    typeof meta?.full_name === 'string' && meta.full_name.trim()
      ? meta.full_name.trim()
      : typeof meta?.name === 'string' && meta.name.trim()
      ? meta.name.trim()
      : email.split('@')[0];
  return fullName.slice(0, 80);
}

export async function verifySupabaseGoogleSession(params: {
  accessToken?: string;
  code?: string;
}): Promise<
  | {
      ok: true;
      authUid: string;
      email: string;
      name: string;
    }
  | { ok: false; status: number; code: string }
> {
  const env = resolveSupabaseServerEnv();
  if (!env || Object.keys(env.publishableKeys).length === 0) {
    return { ok: false, status: 503, code: 'SUPABASE_NOT_CONFIGURED' };
  }

  let token = (params.accessToken ?? '').trim();

  if (!token && params.code) {
    const publicClient = createContextClient({ env });
    const exchanged = await publicClient.auth.exchangeCodeForSession(params.code);
    if (exchanged.error || !exchanged.data.session?.access_token) {
      return { ok: false, status: 401, code: 'OAUTH_EXCHANGE_FAILED' };
    }
    token = exchanged.data.session.access_token;
  }

  if (!token) {
    return { ok: false, status: 400, code: 'MISSING_TOKEN' };
  }

  const issuer = `${env.url.replace(/\/+$/, '')}/auth/v1`;
  const verified = await verifyCredentials(
    { token, apikey: null },
    { auth: 'user', issuer, audience: 'authenticated', env }
  );

  if (!verified.error && verified.data.userClaims?.id) {
    const claims = verified.data.userClaims;
    let email = typeof claims.email === 'string' ? claims.email.trim() : '';
    let meta = claims.userMetadata as Record<string, unknown> | undefined;

    if (!email) {
      const scopedClient = createContextClient({ auth: { token }, env });
      const { data: userData, error: userError } = await scopedClient.auth.getUser(token);
      if (userError || !userData.user?.email) {
        return { ok: false, status: 401, code: 'INVALID_SUPABASE_TOKEN' };
      }
      email = userData.user.email.trim();
      meta = userData.user.user_metadata as Record<string, unknown> | undefined;
    }

    return {
      ok: true,
      authUid: claims.id,
      email: email.toLowerCase(),
      name: extractDisplayName(meta, email),
    };
  }

  // Fallback only on server-side JWKS misconfiguration (e.g., legacy HS256 project)
  if (verified.error?.status === 500) {
    const scopedClient = createContextClient({ auth: { token }, env });
    const { data, error } = await scopedClient.auth.getUser(token);
    if (error || !data.user || !data.user.email) {
      return { ok: false, status: 401, code: 'INVALID_SUPABASE_TOKEN' };
    }
    const email = data.user.email.trim();
    const meta = data.user.user_metadata as Record<string, unknown> | undefined;
    return {
      ok: true,
      authUid: data.user.id,
      email: email.toLowerCase(),
      name: extractDisplayName(meta, email),
    };
  }

  return {
    ok: false,
    status: 401,
    code: verified.error?.code || 'INVALID_SUPABASE_TOKEN',
  };
}
