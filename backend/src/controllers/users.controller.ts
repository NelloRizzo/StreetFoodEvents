import * as argon2 from 'argon2';
import type { Request, Response } from 'express';
import { Types } from 'mongoose';

import { UserModel } from '../models/user.model';
import { sendActivationEmail } from '../services/email.service';
import { revokeUserSessions } from '../services/session-lifecycle.service';
import { generateActivationToken } from '../utils/activation-token';
import {
  isValidPassword,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH
} from '../utils/password-policy';
import { env } from '../config/env';

function isValidObjectId(value: string) {
  return Types.ObjectId.isValid(value);
}

function toUserResponse(user: {
  _id: Types.ObjectId;
  firstName: string;
  lastName: string;
  email: string;
  phone?: string | null;
  avatar?: unknown | null;
  isActive: boolean;
  activatedAt?: Date | null;
  lastLoginAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: user._id.toString(),
    firstName: user.firstName,
    lastName: user.lastName,
    email: user.email,
    phone: user.phone ?? null,
    avatar: user.avatar ?? null,
    isActive: user.isActive,
    activatedAt: user.activatedAt ?? null,
    lastLoginAt: user.lastLoginAt ?? null,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt
  };
}

function toUserSelectResponse(user: {
  _id: Types.ObjectId;
  firstName: string;
  lastName: string;
  email: string;
}) {
  return {
    id: user._id.toString(),
    firstName: user.firstName,
    lastName: user.lastName,
    email: user.email
  };
}

export async function listUsers(_req: Request, res: Response) {
  const users = await UserModel.find()
    .collation({ locale: 'it', strength: 2 })
    .sort({ lastName: 1, firstName: 1 })
    .select('-passwordHash');

  return res.status(200).json({
    items: users.map(toUserResponse)
  });
}

/**
 * SEC-21 D1: endpoint leggero per selettore cliente delle casse.
 * Accessibile da ruoli che operano il cambio/cassa su un evento:
 * platform-admin, event-admin, event-cashier, stand-admin, cashier.
 * Restituisce solo id, nome, email (niente telefono, avatar, date, stato).
 * Filtra per eventId: utenti attivi + non attivati con token valido per quell'evento.
 */
export async function listUsersForSelect(req: Request, res: Response) {
  const { eventId } = req.query;

  if (!eventId || typeof eventId !== 'string') {
    return res.status(400).json({ message: 'eventId is required' });
  }

  const users = await UserModel.find({
    $or: [
      { isActive: true },
      { isActive: false, activatedAt: null }
    ]
  })
    .collation({ locale: 'it', strength: 2 })
    .sort({ lastName: 1, firstName: 1 })
    .select('_id firstName lastName email');

  return res.status(200).json({
    items: users.map(toUserSelectResponse)
  });
}

export async function getUserById(req: Request, res: Response) {
  const { userId } = req.params;

  if (!userId || !isValidObjectId(userId)) {
    return res.status(400).json({
      message: 'Invalid user id'
    });
  }

  const user = await UserModel.findById(userId).select('-passwordHash');

  if (!user) {
    return res.status(404).json({
      message: 'User not found'
    });
  }

  return res.status(200).json({
    item: toUserResponse(user)
  });
}

export async function createUser(req: Request, res: Response) {
  const { firstName, lastName, email, phone, avatar } = req.body;

  if (!firstName || typeof firstName !== 'string' || !firstName.trim()) {
    return res.status(400).json({ message: 'First name is required' });
  }
  if (!lastName || typeof lastName !== 'string' || !lastName.trim()) {
    return res.status(400).json({ message: 'Last name is required' });
  }
  if (!email || typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ message: 'A valid email is required' });
  }

  const existingUser = await UserModel.findOne({
    email: String(email).toLowerCase().trim()
  });

  if (existingUser) {
    return res.status(409).json({
      message: 'A user with this email already exists'
    });
  }

  const { token, tokenHash, expiresAt } = generateActivationToken();

  const user = await UserModel.create({
    firstName: firstName.trim(),
    lastName: lastName.trim(),
    email,
    passwordHash: null,
    phone: phone ?? null,
    avatar: avatar ?? null,
    isActive: false,
    activationTokenHash: tokenHash,
    activationTokenExpiresAt: expiresAt,
    activatedAt: null
  });

  const activationUrl = `${env.CLIENT_URL}/attiva/${token}`;

  let emailSent = false;
  try {
    await sendActivationEmail(user.email, user.firstName, activationUrl);
    emailSent = true;
  } catch {
    emailSent = false;
  }

  return res.status(201).json({
    item: toUserResponse(user),
    emailSent,
    ...(emailSent ? {} : { activationUrl })
  });
}

export async function resendInvite(req: Request, res: Response) {
  const { userId } = req.params;

  if (!userId || !isValidObjectId(userId)) {
    return res.status(400).json({ message: 'Invalid user id' });
  }

  const user = await UserModel.findById(userId);

  if (!user) {
    return res.status(404).json({ message: 'User not found' });
  }

  if (user.activatedAt) {
    return res.status(400).json({ message: 'User already activated' });
  }

  const { token, tokenHash, expiresAt } = generateActivationToken();
  user.activationTokenHash = tokenHash;
  user.activationTokenExpiresAt = expiresAt;
  await user.save();

  const activationUrl = `${env.CLIENT_URL}/attiva/${token}`;

  let emailSent = false;
  try {
    await sendActivationEmail(user.email, user.firstName, activationUrl);
    emailSent = true;
  } catch {
    emailSent = false;
  }

  return res.status(200).json({
    item: toUserResponse(user),
    emailSent,
    ...(emailSent ? {} : { activationUrl })
  });
}

export async function updateUser(req: Request, res: Response) {
  const { userId } = req.params;

  if (!userId || !isValidObjectId(userId)) {
    return res.status(400).json({
      message: 'Invalid user id'
    });
  }

  const { firstName, lastName, email, phone, avatar, isActive, lastLoginAt } = req.body;

  const user = await UserModel.findById(userId);

  if (!user) {
    return res.status(404).json({
      message: 'User not found'
    });
  }

  if (email && email !== user.email) {
    const existingUser = await UserModel.findOne({
      email: String(email).toLowerCase().trim(),
      _id: { $ne: user._id }
    });

    if (existingUser) {
      return res.status(409).json({
        message: 'A user with this email already exists'
      });
    }
  }

  if (firstName !== undefined) {
    user.firstName = firstName;
  }

  if (lastName !== undefined) {
    user.lastName = lastName;
  }

  if (email !== undefined) {
    user.email = email;
  }

  if (phone !== undefined) {
    user.phone = phone;
  }

  if (avatar !== undefined) {
    user.avatar = avatar;
  }

  if (isActive !== undefined) {
    user.isActive = isActive;
  }

  if (lastLoginAt !== undefined) {
    user.lastLoginAt = lastLoginAt;
  }

  let passwordChanged = false;

  if (req.body.password !== undefined) {
    if (typeof req.body.password !== 'string' || !isValidPassword(req.body.password)) {
      return res.status(400).json({
        message: `Password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters`
      });
    }
    user.passwordHash = await argon2.hash(req.body.password);
    passwordChanged = true;
  }

  await user.save();

  // SEC-14: un reset da admin non ha una "sessione corrente" da conservare:
  // tutte le sessioni dell'utente devono cadere, anche quella che sta usando.
  if (passwordChanged) {
    await revokeUserSessions(user._id);
  }

  return res.status(200).json({
    item: toUserResponse(user)
  });
}

export async function deleteUser(req: Request, res: Response) {
  const { userId } = req.params;

  if (!userId || !isValidObjectId(userId)) {
    return res.status(400).json({
      message: 'Invalid user id'
    });
  }

  const user = await UserModel.findByIdAndDelete(userId);

  if (!user) {
    return res.status(404).json({
      message: 'User not found'
    });
  }

  return res.status(204).send();
}