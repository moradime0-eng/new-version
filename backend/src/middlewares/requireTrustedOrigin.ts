import { Request, Response, NextFunction } from 'express';
import { ApiError } from '../utils/ApiError';

function configuredOrigins(): Set<string> {
  const origins = new Set<string>();
  for (const value of [process.env.CLIENT_URL, process.env.FRONTEND_URL]) {
    if (!value) continue;
    try {
      origins.add(new URL(value).origin);
    } catch {
      // Ignore malformed optional configuration; the request will fail closed below.
    }
  }
  return origins;
}

/** Reject browser cross-origin mutations on cookie-authenticated routes. Requests
 * without Origin remain supported for native/server clients; Fetch Metadata still
 * rejects an explicitly cross-site request in that case. */
export function requireTrustedOrigin(req: Request, _res: Response, next: NextFunction): void {
  const origin = req.get('origin');
  const fetchSite = req.get('sec-fetch-site')?.toLowerCase();
  if (fetchSite === 'cross-site') return next(ApiError.forbidden('درخواست بین‌مبدأ مجاز نیست.'));
  if (!origin) return next();
  if (origin === 'null') return next(ApiError.forbidden('مبدأ درخواست معتبر نیست.'));

  let normalized: string;
  try {
    normalized = new URL(origin).origin;
  } catch {
    return next(ApiError.forbidden('مبدأ درخواست معتبر نیست.'));
  }
  if (!configuredOrigins().has(normalized)) {
    return next(ApiError.forbidden('مبدأ درخواست مجاز نیست.'));
  }
  return next();
}
