import { env } from '../config/env';

const STATIC_ALLOWED_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4000',
  'https://streetfoodevents.onrender.com',
  'https://streetfoodevents-api.onrender.com',
  'https://streetfoodevents-2.onrender.com',
  'https://streetfoodevents-backend.onrender.com'
];

function normalizeOrigin(value: string): string | null {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

export function getAllowedOrigins(): Set<string> {
  const origins = new Set<string>();
  for (const value of STATIC_ALLOWED_ORIGINS) {
    const normalized = normalizeOrigin(value);
    if (normalized) origins.add(normalized);
  }
  const clientUrl = normalizeOrigin(env.CLIENT_URL);
  if (clientUrl) origins.add(clientUrl);
  return origins;
}

const allowedOrigins = getAllowedOrigins();

export function isAllowedOrigin(origin: string): boolean {
  const normalized = normalizeOrigin(origin);
  return normalized !== null && allowedOrigins.has(normalized);
}
