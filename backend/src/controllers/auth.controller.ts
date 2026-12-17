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
import { hashActivationToken } from '../utils/activation-token';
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

export async function register(req: Request, res: Response) {
  const firstName = typeof req.body.firstName === 'string' ? req.body.firstName.trim() : '';
  const lastName = typeof req.body.lastName === 'string' ? req.body.lastName.trim() : '';
  const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body.password === 'string' ? req.body.password : '';

  if (!firstName || !lastName || !email || !password) {
    return res.status(400).json({
      message: 'FirstName, lastName, email and password are required'
    });
  }

  if (!EMAIL_PATTERN.test(email)) {
    return res.status(400).json({
      message: 'Invalid email address'
    });
  }

  if (!isValidPassword(password)) {
    return res.status(400).json({
      message: `Password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters`
    });
  }

  const existingUser = await UserModel.findOne({ email });

  if (existingUser) {
    return res.status(409).json({
      message: 'A user with this email already exists'
    });
  }

  const passwordHash = await argon2.hash(password);

  const user = await UserModel.create({
    firstName,
    lastName,
    email,
    passwordHash,
    isActive: true,
    lastLoginAt: new Date()
  });

  const userCount = await UserModel.countDocuments();
  if (userCount === 1) {
    const platformAdminRole = await RoleModel.findOne({ slug: 'platform-admin', scope: 'platform' });
    if (platformAdminRole) {
      await UserRoleModel.create({
        userId: user._id,
        roleId: platformAdminRole._id,
        assignedBy: user._id,
        isActive: true
      });
    }
  }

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

  setSessionCookie(res, sessionToken, expiresAt);

  return res.status(201).json({
    user: await toAuthUserResponse(user)
  });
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

  // Invited accounts have no password yet: keep the distinct "not activated"
  // message documented for the invite flow, but only after the hash check.
  if (!user.passwordHash) {
    if (!user.activatedAt) {
      return res.status(403).json({
        message: 'Account non ancora attivato: controlla la tua email e segui il link di attivazione'
      });
    }
    return res.status(403).json({ message: 'Account disattivato' });
  }

  if (!isPasswordValid) {
    return res.status(401).json({ message: 'Invalid credentials' });
  }

  // Account state is revealed only after the correct password was supplied.
  if (!user.isActive) {
    return res.status(403).json({ message: 'Account disattivato' });
  }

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

  const user = await UserModel.findById(req.user.id);

  if (!user) {
    return res.status(404).json({ message: 'User not found' });
  }

  let hasChanges = false;

  if (req.body.firstName !== undefined) { user.firstName = req.body.firstName; hasChanges = true; }
  if (req.body.lastName !== undefined) { user.lastName = req.body.lastName; hasChanges = true; }
  if (req.body.phone !== undefined) { user.phone = req.body.phone; hasChanges = true; }
  if (req.body.avatar !== undefined) { user.avatar = req.body.avatar; hasChanges = true; }

  // Avatar replacement — delete old from Cloudinary
  if (req.body.avatar !== undefined && user.avatar && typeof user.avatar === 'object' && 'publicId' in (user.avatar as Record<string, unknown>)) {
    const oldPublicId = (user.avatar as { publicId: string }).publicId;
    if (oldPublicId) {
      await deleteImage(oldPublicId).catch(() => {});
    }
  }

  // Password change
  if (req.body.currentPassword && req.body.newPassword) {
    const userWithHash = await UserModel.findById(req.user.id).select('+passwordHash');

    if (!userWithHash || !userWithHash.passwordHash) {
      return res.status(404).json({ message: 'User not found' });
    }

    const isValid = await argon2.verify(userWithHash.passwordHash, req.body.currentPassword);

    if (!isValid) {
      return res.status(400).json({ message: 'Current password is incorrect' });
    }

    if (!isValidPassword(req.body.newPassword)) {
      return res.status(400).json({
        message: `New password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters`
      });
    }

    user.passwordHash = await argon2.hash(req.body.newPassword);
    hasChanges = true;
  }

  if (!hasChanges) {
    return res.status(400).json({ message: 'No changes provided' });
  }

  await user.save();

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
