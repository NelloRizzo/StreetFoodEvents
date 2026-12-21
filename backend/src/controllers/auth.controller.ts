import type { Request, Response } from 'express';
import * as argon2 from 'argon2';
import * as qrcode from 'qrcode';

import { env } from '../config/env';
import { RoleModel } from '../models/role.model';
import { SessionModel } from '../models/session.model';
import { StandModel } from '../models/stand.model';
import { StationModel } from '../models/station.model';
import { UserModel } from '../models/user.model';
import { UserRoleModel } from '../models/user-role.model';
import { UserStationModel } from '../models/user-station.model';
import { deleteImage } from '../services/cloudinary-upload.service';
import { sendActivationEmail } from '../services/email.service';
import { enforceActiveSessionLimit, revokeUserSessions } from '../services/session-lifecycle.service';
import { generateActivationToken, hashActivationToken } from '../utils/activation-token';
import {
  isValidPassword,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH
} from '../utils/password-policy';
import {
  clearSessionCookie,
  generateSessionToken,
  getSessionExpiryDate,
  hashSessionToken,
  setSessionCookie
} from '../utils/session';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SELF_UPDATABLE_FIELDS = new Set([
    'firstName',
    'lastName',
    'phone',
    'avatar',
    'currentPassword',
    'newPassword'
]);

function isTrimmedText(value: unknown, maxLength: number): value is string {
    return typeof value === 'string'
        && value.trim().length > 0
        && value.trim().length <= maxLength;
}

function isValidAvatar(value: unknown): boolean {
    if (value === null) {
        return true;
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return false;
    }
    const avatar = value as Record<string, unknown>;
    return ['url', 'publicId', 'format'].every(
        (key) => typeof avatar[key] === 'string' && (avatar[key] as string).trim().length > 0
    ) && [['width', 1], ['height', 1], ['bytes', 1]].every(([key, min]) => {
        const number = avatar[key as string];
        return typeof number === 'number' && Number.isFinite(number) && number >= (min as number);
    });
}

// Constant-work comparison for unknown emails (no timing-based user enumeration).
const DUMMY_PASSWORD_HASH_PROMISE = argon2.hash('dummy-password-for-login-timing');

async function getUserAdminInfo(userId: string) {
  const platformRoleIds = await RoleModel.find({ scope: 'platform' }).distinct('_id');
  const eventRoleIds = await RoleModel.find({ scope: 'event' }).distinct('_id');

  const userRoles = await UserRoleModel.find({
    userId,
    roleId: { $in: [...platformRoleIds, ...eventRoleIds] },
    isActive: true
  });

  const isPlatformAdmin = userRoles.some((ur) =>
    platformRoleIds.some((id) => id.toString() === ur.roleId.toString())
  );

  const eventScopedRoles = userRoles.filter((ur) =>
    eventRoleIds.some((id) => id.toString() === ur.roleId.toString()) && ur.eventId
  );

  const adminEventIds = [...new Set(eventScopedRoles.map((ur) => ur.eventId!.toString()))];

  return { isPlatformAdmin, isEventAdmin: eventScopedRoles.length > 0, adminEventIds };
}

async function toAuthUserResponse(user: {
  _id: { toString(): string };
  firstName: string;
  lastName: string;
  email: string;
  phone?: string | null;
  avatar?: unknown | null;
}) {
  const adminInfo = await getUserAdminInfo(user._id.toString());
  return {
    id: user._id.toString(),
    firstName: user.firstName,
    lastName: user.lastName,
    email: user.email,
    phone: user.phone ?? null,
    avatar: user.avatar ?? null,
    isAdmin: adminInfo.isPlatformAdmin || adminInfo.isEventAdmin,
    isPlatformAdmin: adminInfo.isPlatformAdmin,
    adminEventIds: adminInfo.adminEventIds,
  };
}

/**
 * SEC-12 (D1/D3): public self-service registration creates a standard,
 * unactivated account. No password is accepted here — it is chosen only after
 * the email address has been confirmed, through the existing activation flow.
 * No session is created and no role is ever assigned automatically.
 */
export async function register(req: Request, res: Response) {
  const firstName = typeof req.body.firstName === 'string' ? req.body.firstName.trim() : '';
  const lastName = typeof req.body.lastName === 'string' ? req.body.lastName.trim() : '';
  const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';

  if (!firstName || !lastName || !email) {
    return res.status(400).json({
      message: 'FirstName, lastName and email are required'
    });
  }

  if (!EMAIL_PATTERN.test(email)) {
    return res.status(400).json({
      message: 'Invalid email address'
    });
  }

  const existingUser = await UserModel.findOne({ email });

  if (existingUser) {
    return res.status(409).json({
      message: 'A user with this email already exists'
    });
  }

  const { token, tokenHash, expiresAt } = generateActivationToken();

  const user = await UserModel.create({
    firstName,
    lastName,
    email,
    passwordHash: null,
    isActive: false,
    activationTokenHash: tokenHash,
    activationTokenExpiresAt: expiresAt,
    activatedAt: null
  });

  let emailSent = false;
  try {
    await sendActivationEmail(user.email, user.firstName, `${env.CLIENT_URL}/attiva/${token}`);
    emailSent = true;
  } catch {
    emailSent = false;
  }

  // Fail closed: without a confirmed email the account cannot be used, so a
  // failed delivery must not leave an unreachable account behind. The token is
  // never returned to the anonymous caller (that would bypass email proof).
  if (!emailSent) {
    await UserModel.deleteOne({ _id: user._id });
    return res.status(503).json({
      message: 'Non è stato possibile inviare l\'email di conferma. Riprova più tardi.'
    });
  }

  return res.status(202).json({ emailSent: true });
}

/**
 * Public, rate-limited resend for accounts still waiting for confirmation.
 * The response is deliberately identical whether or not such an account exists.
 */
export async function resendActivation(req: Request, res: Response) {
  const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const genericMessage = 'Se esiste un account non attivato con questa email, abbiamo inviato un nuovo link.';

  const user = EMAIL_PATTERN.test(email)
    ? await UserModel.findOne({ email, isActive: false, activatedAt: null })
    : null;

  if (user) {
    const { token, tokenHash, expiresAt } = generateActivationToken();
    user.activationTokenHash = tokenHash;
    user.activationTokenExpiresAt = expiresAt;
    await user.save();

    try {
      await sendActivationEmail(user.email, user.firstName, `${env.CLIENT_URL}/attiva/${token}`);
    } catch {
      // Never disclose delivery failures to an anonymous caller.
    }
  }

  return res.status(200).json({ message: genericMessage });
}

export async function login(req: Request, res: Response) {
  const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body.password === 'string' ? req.body.password : '';

  if (!email || !password) {
    return res.status(400).json({
      message: 'Email and password are required'
    });
  }

  const user = await UserModel.findOne({ email }).select('+passwordHash');

  // Same work whether the email exists or not: never skip the hash verification.
  const passwordHash = user?.passwordHash ?? (await DUMMY_PASSWORD_HASH_PROMISE);
  const isPasswordValid = await argon2.verify(passwordHash, password);

  if (!user) {
    return res.status(401).json({ message: 'Invalid credentials' });
  }

  // Unactivated accounts have no password yet (both invites and SEC-12 self
  // registrations). Any password must give the same 401 as an unknown email,
  // otherwise login becomes an oracle for registered-but-unconfirmed addresses.
  if (!user.passwordHash || !isPasswordValid) {
    return res.status(401).json({ message: 'Invalid credentials' });
  }

  // Account state is revealed only after the correct password was supplied.
  if (!user.isActive) {
    return res.status(403).json({ message: 'Account disattivato' });
  }

  // SEC-14: prima di crearne una nuova, revoca le sessioni più vecchie oltre
  // il limite. L'accesso non viene mai negato per eccesso di sessioni.
  await enforceActiveSessionLimit(user._id);

  const sessionToken = generateSessionToken();
  const expiresAt = getSessionExpiryDate();

  await SessionModel.create({
    userId: user._id,
    tokenHash: hashSessionToken(sessionToken),
    expiresAt,
    lastActivityAt: new Date(),
    userAgent: req.get('user-agent') ?? null,
    ipAddress: req.ip ?? null
  });

  user.lastLoginAt = new Date();
  await user.save();

  setSessionCookie(res, sessionToken, expiresAt);

  return res.status(200).json({
    user: await toAuthUserResponse(user)
  });
}

export async function logout(req: Request, res: Response) {
  const sessionToken = req.cookies?.[env.AUTH_SESSION_COOKIE_NAME];

  if (typeof sessionToken === 'string' && sessionToken) {
    await SessionModel.updateOne(
      { tokenHash: hashSessionToken(sessionToken) },
      {
        $set: {
          isRevoked: true,
          lastActivityAt: new Date()
        }
      }
    );
  }

  clearSessionCookie(res);

  return res.status(200).json({
    success: true
  });
}

export async function me(req: Request, res: Response) {
  if (!req.user) {
    return res.status(401).json({
      message: 'Authentication required'
    });
  }

  const user = await UserModel.findOne({
    _id: req.user.id,
    isActive: true
  }).select('_id firstName lastName email avatar');

  if (!user) {
    return res.status(401).json({
      message: 'Authentication required'
    });
  }

  return res.status(200).json({
    user: await toAuthUserResponse(user)
  });
}

export async function meQrCode(req: Request, res: Response) {
  if (!req.user) {
    return res.status(401).json({
      message: 'Authentication required'
    });
  }

  const qrDataUrl = await qrcode.toDataURL(req.user.id, {
    width: 400,
    margin: 2,
    color: {
      dark: '#264137',
      light: '#ffffff'
    }
  });

  return res.status(200).json({
    qrCode: qrDataUrl
  });
}

export async function updateMe(req: Request, res: Response) {
  if (!req.user) {
    return res.status(401).json({ message: 'Authentication required' });
  }

  // SEC-14: allowlist esplicita. Prima i campi sconosciuti venivano ignorati
  // e quelli noti erano assegnati grezzi al documento Mongoose (cast implicito
  // di numeri/booleani in stringhe).
  const body = (req.body ?? {}) as Record<string, unknown>;
  const unknownFields = Object.keys(body).filter((key) => !SELF_UPDATABLE_FIELDS.has(key));

  if (unknownFields.length > 0) {
    return res.status(400).json({
      message: `Cannot change these fields through this endpoint: ${unknownFields.join(', ')}`
    });
  }

  const user = await UserModel.findById(req.user.id);

  if (!user) {
    return res.status(404).json({ message: 'User not found' });
  }

  let hasChanges = false;
  let oldAvatarPublicId: string | null = null;

  if (body.firstName !== undefined) {
    if (!isTrimmedText(body.firstName, 80)) {
      return res.status(400).json({ message: 'Invalid firstName' });
    }
    user.firstName = body.firstName.trim();
    hasChanges = true;
  }

  if (body.lastName !== undefined) {
    if (!isTrimmedText(body.lastName, 80)) {
      return res.status(400).json({ message: 'Invalid lastName' });
    }
    user.lastName = body.lastName.trim();
    hasChanges = true;
  }

  if (body.phone !== undefined) {
    if (body.phone !== null && typeof body.phone !== 'string') {
      return res.status(400).json({ message: 'Invalid phone' });
    }
    const phone = typeof body.phone === 'string' ? body.phone.trim() : null;
    if (phone !== null && (phone.length === 0 || phone.length > 120)) {
      return res.status(400).json({ message: 'Invalid phone' });
    }
    user.phone = phone;
    hasChanges = true;
  }

  if (body.avatar !== undefined) {
    if (!isValidAvatar(body.avatar)) {
      return res.status(400).json({ message: 'Invalid avatar' });
    }
    // Cattura il vecchio publicId PRIMA dell'assegnazione: dopo, il documento
    // contiene già la nuova immagine e cancellarla sarebbe un danno.
    const currentAvatar = user.avatar as unknown;
    if (currentAvatar && typeof currentAvatar === 'object' && 'publicId' in currentAvatar) {
      const publicId = (currentAvatar as { publicId?: unknown }).publicId;
      if (typeof publicId === 'string' && publicId) {
        oldAvatarPublicId = publicId;
      }
    }
    user.set('avatar', body.avatar);
    hasChanges = true;
  }

  const hasCurrentPassword = body.currentPassword !== undefined;
  const hasNewPassword = body.newPassword !== undefined;

  if (hasCurrentPassword !== hasNewPassword) {
    return res.status(400).json({ message: 'currentPassword and newPassword are required together' });
  }

  let passwordChanged = false;

  if (hasCurrentPassword) {
    if (typeof body.currentPassword !== 'string' || typeof body.newPassword !== 'string') {
      return res.status(400).json({ message: 'Invalid password' });
    }

    const userWithHash = await UserModel.findById(req.user.id).select('+passwordHash');

    if (!userWithHash || !userWithHash.passwordHash) {
      return res.status(404).json({ message: 'User not found' });
    }

    const isValid = await argon2.verify(userWithHash.passwordHash, body.currentPassword);

    if (!isValid) {
      return res.status(400).json({ message: 'Current password is incorrect' });
    }

    if (!isValidPassword(body.newPassword)) {
      return res.status(400).json({
        message: `New password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters`
      });
    }

    user.passwordHash = await argon2.hash(body.newPassword);
    hasChanges = true;
    passwordChanged = true;
  }

  if (!hasChanges) {
    return res.status(400).json({ message: 'No changes provided' });
  }

  await user.save();

  if (oldAvatarPublicId) {
    await deleteImage(oldAvatarPublicId).catch(() => {});
  }

  // SEC-14: la sessione usata per il cambio resta valida, tutte le altre no.
  if (passwordChanged) {
    const currentToken = req.cookies?.[env.AUTH_SESSION_COOKIE_NAME];
    const keepTokenHash = typeof currentToken === 'string' && currentToken
      ? hashSessionToken(currentToken)
      : undefined;
    await revokeUserSessions(user._id, keepTokenHash);
  }

  const updatedUser = await UserModel.findById(req.user.id);

  return res.status(200).json({
    user: await toAuthUserResponse(updatedUser!)
  });
}

export async function getMyRoles(req: Request, res: Response) {
  if (!req.user) {
    return res.status(401).json({ message: 'Authentication required' });
  }

  const userId = req.user.id;

  const userRoles = await UserRoleModel.find({ userId, isActive: true })
    .populate<{ roleId: { _id: string; slug: string; scope: string; name: string } }>('roleId', 'slug scope name');

  const roles = userRoles.map((ur) => ({
    roleId: ur.roleId._id.toString(),
    slug: ur.roleId.slug,
    scope: ur.roleId.scope,
    name: ur.roleId.name,
    eventId: ur.eventId?.toString() ?? null,
    standId: ur.standId?.toString() ?? null,
  }));

  return res.status(200).json({
    isPlatformAdmin: roles.some((r) => r.scope === 'platform'),
    isEventAdmin: roles.some((r) => r.scope === 'event'),
    roles,
  });
}

export async function getMyStands(req: Request, res: Response) {
  if (!req.user) {
    return res.status(401).json({ message: 'Authentication required' });
  }

  const userId = req.user.id;

  // Platform admins operate on EVERY stand regardless of explicit role links
  const platformRoleIds = await RoleModel.find({ scope: 'platform' }).distinct('_id');
  const isPlatformAdmin = !!(await UserRoleModel.findOne({
    userId,
    roleId: { $in: platformRoleIds },
    isActive: true
  }));

  // Stand-level roles → specific stand IDs
  const standRoleIds = await RoleModel.find({ scope: 'stand' }).distinct('_id');
  const userStandRoles = await UserRoleModel.find({
    userId,
    roleId: { $in: standRoleIds },
    standId: { $ne: null },
    isActive: true
  });
  const roleStandIds = new Set(userStandRoles.map((ur) => ur.standId!.toString()));

  // Event-level roles → all stands for those events
  const eventRoleIds = await RoleModel.find({ scope: 'event' }).distinct('_id');
  const userEventRoles = await UserRoleModel.find({
    userId,
    roleId: { $in: eventRoleIds },
    eventId: { $ne: null },
    isActive: true
  });
  const eventIds = [...new Set(userEventRoles.map((ur) => ur.eventId!.toString()))];

  const eventStands = eventIds.length > 0
    ? await StandModel.find({ eventIds: { $in: eventIds } })
    : [];

  for (const s of eventStands) {
    roleStandIds.add(s._id.toString());
  }

  const allStandIds = isPlatformAdmin ? [] : [...roleStandIds];

  const stands = isPlatformAdmin
    ? await StandModel.find({})
    : allStandIds.length > 0
      ? await StandModel.find({ _id: { $in: allStandIds } })
      : [];

  const standStations = isPlatformAdmin
    ? await StationModel.find({ standId: { $ne: null } }).populate('standId', 'name')
    : allStandIds.length > 0
      ? await StationModel.find({ standId: { $in: allStandIds } }).populate('standId', 'name')
      : [];

  const userStations = await UserStationModel.find({ userId, isActive: true });
  const userStationIds = new Set(userStations.map((us) => us.stationId.toString()));

  const stationMap = new Map<string, { id: string; name: string; standId: string | null; standName: string | null; isAssigned: boolean }>();

  for (const s of standStations) {
    const sDoc = s as unknown as { _id: { toString(): string }; name: string; standId: { _id: { toString(): string }; name: string } | null };
    const id = sDoc._id.toString();
    stationMap.set(id, {
      id,
      name: sDoc.name,
      standId: sDoc.standId?._id?.toString() ?? null,
      standName: sDoc.standId?.name ?? null,
      isAssigned: userStationIds.has(id),
    });
  }

  return res.status(200).json({
    stands: stands.map((s) => ({ id: s._id.toString(), name: s.name, eventIds: (s.eventIds ?? []).map((id) => id.toString()) })),
    stations: Array.from(stationMap.values()),
  });
}

export async function activateAccount(req: Request, res: Response) {
  const token = typeof req.body.token === 'string' ? req.body.token.trim() : '';
  const password = typeof req.body.password === 'string' ? req.body.password : '';

  if (!token) {
    return res.status(400).json({ message: 'Token mancante' });
  }
  if (!isValidPassword(password)) {
    return res.status(400).json({
      message: `La password deve essere tra ${MIN_PASSWORD_LENGTH} e ${MAX_PASSWORD_LENGTH} caratteri`
    });
  }

  const user = await UserModel.findOne({
    activationTokenHash: hashActivationToken(token),
    activationTokenExpiresAt: { $gt: new Date() }
  });

  if (!user) {
    return res.status(400).json({ message: 'Link di attivazione non valido o scaduto' });
  }

  user.passwordHash = await argon2.hash(password);
  user.isActive = true;
  user.activatedAt = new Date();
  user.activationTokenHash = null;
  user.activationTokenExpiresAt = null;
  await user.save();

  return res.status(200).json({
    success: true,
    user: { id: user._id.toString(), email: user.email, firstName: user.firstName }
  });
}
