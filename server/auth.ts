import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { UserRole } from '../src/shared/types.ts';

const EPHEMERAL_SECRET = crypto.randomBytes(32);

function getSigningKey(): Buffer {
  const configured = process.env.SESSION_SECRET;
  if (configured && configured.length >= 16) {
    return Buffer.from(configured, 'utf8');
  }
  return EPHEMERAL_SECRET;
}

export interface SessionClaims {
  sub: string;
  role: UserRole;
  jti: string;
  iat: number;
  exp: number;
}

const revokedJtis = new Set<string>();
const SESSION_TTL_SECONDS = 60 * 60 * 8; // 8 hours for preview/shift convenience

export function signSessionToken(userId: string, role: UserRole): {
  token: string;
  expiresAt: string;
  jti: string;
} {
  const now = Math.floor(Date.now() / 1000);
  const exp = now + SESSION_TTL_SECONDS;
  const jti = crypto.randomUUID();
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({ sub: userId, role, jti, iat: now, exp } satisfies SessionClaims)
  ).toString('base64url');
  const body = `${header}.${payload}`;
  const sig = crypto
    .createHmac('sha256', getSigningKey())
    .update(body)
    .digest('base64url');
  return {
    token: `${body}.${sig}`,
    expiresAt: new Date(exp * 1000).toISOString(),
    jti,
  };
}

export function verifySessionToken(token: string): SessionClaims | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts;
  const body = `${header}.${payload}`;
  const expected = crypto
    .createHmac('sha256', getSigningKey())
    .update(body)
    .digest('base64url');
  const sigBuf = Buffer.from(signature, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;

  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as SessionClaims;
    if (!claims || typeof claims.sub !== 'string' || typeof claims.exp !== 'number') {
      return null;
    }
    if (claims.exp <= Math.floor(Date.now() / 1000)) return null;
    if (revokedJtis.has(claims.jti)) return null;
    return claims;
  } catch {
    return null;
  }
}

export function revokeSessionToken(jti: string): void {
  revokedJtis.add(jti);
}

export interface AuthedRequest extends Request {
  session?: SessionClaims;
  requestId?: string;
}

export function sendApiError(
  res: Response,
  status: number,
  code: string,
  messageEn: string,
  messageHi: string,
  requestId?: string
): void {
  res.status(status).json({
    error: {
      code,
      messageEn,
      messageHi,
      requestId,
    },
  });
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    sendApiError(
      res,
      401,
      'UNAUTHORIZED',
      'Please sign in with OTP to continue.',
      'आगे बढ़ने के लिए कृपया OTP से लॉगिन करें।',
      req.requestId
    );
    return;
  }
  const token = authHeader.slice(7).trim();
  const claims = verifySessionToken(token);
  if (!claims) {
    sendApiError(
      res,
      401,
      'SESSION_EXPIRED',
      'Your session has expired. Please sign in again.',
      'आपका सत्र समाप्त हो गया है। कृपया पुनः लॉगिन करें।',
      req.requestId
    );
    return;
  }
  req.session = claims;
  next();
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.session) {
      sendApiError(
        res,
        401,
        'UNAUTHORIZED',
        'Authentication required.',
        'लॉगिन आवश्यक है।',
        req.requestId
      );
      return;
    }
    if (!allowedRoles.includes(req.session.role)) {
      sendApiError(
        res,
        403,
        'FORBIDDEN',
        'You do not have permission for this action.',
        'आपको इस कार्य की अनुमति नहीं है।',
        req.requestId
      );
      return;
    }
    next();
  };
}
