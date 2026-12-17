import type { NextFunction, Request, Response } from 'express';

import { isAllowedOrigin } from '../config/origins';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function originOfReferer(referer: string): string | null {
  try {
    return new URL(referer).origin;
  } catch {
    return null;
  }
}

export function csrfOriginGuard(req: Request, res: Response, next: NextFunction) {
  if (SAFE_METHODS.has(req.method.toUpperCase())) {
    return next();
  }

  const origin = req.get('origin');
  if (origin) {
    if (!isAllowedOrigin(origin)) {
      return res.status(403).json({ message: 'CSRF blocked: origin not allowed' });
    }
    return next();
  }

  const referer = req.get('referer');
  if (referer) {
    const refererOrigin = originOfReferer(referer);
    if (!refererOrigin || !isAllowedOrigin(refererOrigin)) {
      return res.status(403).json({ message: 'CSRF blocked: referer not allowed' });
    }
    return next();
  }

  // No Origin/Referer: non-browser or same-origin navigation edge cases.
  // Cookie-authenticated cross-site browser requests include Origin on unsafe methods.
  return next();
}
