import rateLimit, { type Options } from 'express-rate-limit';

import { isTest } from '../config/env';

type LimiterConfig = Pick<Options, 'windowMs' | 'limit'> & { skip?: Options['skip'] };

/**
 * Auth limiter factory. In tests rate limiting is disabled by default so the
 * existing integration suite can log in freely; pass `skip: () => false` to
 * exercise the limiter in a focused test.
 */
export function createAuthLimiter({ windowMs, limit, skip = () => isTest }: LimiterConfig) {
  return rateLimit({
    windowMs,
    limit,
    skip,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { message: 'Troppe richieste, riprova più tardi' }
  });
}

export const authLoginLimiter = createAuthLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 20
});

export const authRegisterLimiter = createAuthLimiter({
  windowMs: 60 * 60 * 1000,
  limit: 10
});

export const authActivateLimiter = createAuthLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 20
});

// SEC-12: a public resend endpoint can be abused for mail bombing even though
// its response is generic, so it gets its own tighter limit.
export const authResendLimiter = createAuthLimiter({
  windowMs: 60 * 60 * 1000,
  limit: 5
});
