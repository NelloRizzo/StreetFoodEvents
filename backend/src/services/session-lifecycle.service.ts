import type { Types } from 'mongoose';

import { env } from '../config/env';
import { SessionModel } from '../models/session.model';

type UserId = Types.ObjectId | string;

/**
 * Revoca le sessioni attive di un utente. Con `keepTokenHash` si conserva la
 * sessione corrente: è il caso del cambio password, dove chi ha appena cambiato
 * password non deve essere buttato fuori dalla postazione che sta usando.
 */
export async function revokeUserSessions(userId: UserId, keepTokenHash?: string) {
  const filter: Record<string, unknown> = { userId, isRevoked: false };

  if (keepTokenHash) {
    filter.tokenHash = { $ne: keepTokenHash };
  }

  await SessionModel.updateMany(filter, {
    $set: { isRevoked: true, lastActivityAt: new Date() }
  });
}

/**
 * SEC-14: al login non si blocca mai l'accesso per eccesso di sessioni: si
 * revocano le più vecchie fino a rientrare nel limite. Le sessioni scadute non
 * contano, così non impediscono un nuovo accesso.
 */
export async function enforceActiveSessionLimit(userId: UserId) {
  const excess = await SessionModel.find({
    userId,
    isRevoked: false,
    expiresAt: { $gt: new Date() }
  })
    // Dal più recente al più vecchio: saltati i primi (cap - 1), ciò che resta
    // sono proprio le sessioni da revocare, anche con più di un eccesso.
    .sort({ lastActivityAt: -1, _id: -1 })
    .skip(env.AUTH_MAX_SESSIONS_PER_USER - 1)
    .limit(100)
    .select('_id')
    .lean();

  if (excess.length === 0) {
    return;
  }

  await SessionModel.updateMany(
    { _id: { $in: excess.map((session) => session._id) } },
    { $set: { isRevoked: true } }
  );
}
