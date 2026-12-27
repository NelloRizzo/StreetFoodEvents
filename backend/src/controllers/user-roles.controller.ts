import type { Request, Response } from 'express';
import { Types } from 'mongoose';

import { RoleModel } from '../models/role.model';
import { StandModel } from '../models/stand.model';
import { UserModel } from '../models/user.model';
import { UserRoleModel } from '../models/user-role.model';
import {
  getScopeAssignments,
  hasPlatformAssignment,
  standBelongsToEvent,
} from '../services/authorization-scope.service';

function isValidObjectId(value: string | undefined): value is string {
  return value !== undefined && Types.ObjectId.isValid(value);
}

type ActorAccess =
  | { kind: 'platform' }
  | { kind: 'event-admin'; eventIds: string[] };

async function getActorAccess(userId: string): Promise<ActorAccess | null> {
  const assignments = await getScopeAssignments(userId);
  if (hasPlatformAssignment(assignments)) return { kind: 'platform' };
  const eventIds = assignments
    .filter((a) => a.slug === 'event-admin' && a.scope === 'event' && a.eventId)
    .map((a) => a.eventId!);
  if (eventIds.length > 0) return { kind: 'event-admin', eventIds: Array.from(new Set(eventIds)) };
  return null;
}

async function canActorManageEvent(actor: ActorAccess, eventId: string): Promise<boolean> {
  return actor.kind === 'platform' || actor.eventIds.includes(eventId);
}

async function canActorManageStand(actor: ActorAccess, standId: string, eventIdHint?: string): Promise<boolean> {
  if (actor.kind === 'platform') return true;
  if (eventIdHint) {
    if (!actor.eventIds.includes(eventIdHint)) return false;
    return standBelongsToEvent(standId, eventIdHint);
  }
  const stand = await StandModel.findById(standId).select('eventIds').lean();
  const eventIds = (stand?.eventIds ?? []).map((id) => id.toString());
  return eventIds.some((id) => actor.eventIds.includes(id));
}

function canActorAssignRole(actor: ActorAccess, role: { slug: string; scope: string }): boolean {
  if (actor.kind === 'platform') return true;
  // event-admin: only event/stand scoped roles, never event-admin and never platform roles
  if (role.scope === 'platform') return false;
  if (role.slug === 'event-admin') return false;
  return role.scope === 'event' || role.scope === 'stand';
}

function roleVisibleToActor(actor: ActorAccess, role: { slug: string; scope: string }): boolean {
  return canActorAssignRole(actor, role);
}

function toUserRoleResponse(ur: {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  roleId: Types.ObjectId;
  eventId?: Types.ObjectId | null;
  standId?: Types.ObjectId | null;
  assignedBy?: Types.ObjectId | null;
  startsAt?: Date | null;
  endsAt?: Date | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: ur._id.toString(),
    userId: ur.userId.toString(),
    roleId: ur.roleId.toString(),
    eventId: ur.eventId?.toString() ?? null,
    standId: ur.standId?.toString() ?? null,
    assignedBy: ur.assignedBy?.toString() ?? null,
    startsAt: ur.startsAt ?? null,
    endsAt: ur.endsAt ?? null,
    isActive: ur.isActive,
    createdAt: ur.createdAt,
    updatedAt: ur.updatedAt,
  };
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function listManageableUsers(req: Request, res: Response) {
  if (!req.user) return res.status(401).json({ message: 'Authentication required' });
  const actor = await getActorAccess(req.user.id);
  if (!actor) return res.status(403).json({ message: 'Insufficient role' });

  const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 100);
  const page = Math.max(Number(req.query.page) || 1, 1);
  const skip = (page - 1) * limit;
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

  const filter: Record<string, unknown> = {};
  if (search) {
    const rx = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ firstName: rx }, { lastName: rx }, { email: rx }];
  }

  const [users, total] = await Promise.all([
    UserModel.find(filter)
      .collation({ locale: 'it', strength: 2 })
      .sort({ lastName: 1, firstName: 1 })
      .select('_id firstName lastName email isActive activatedAt')
      .skip(skip)
      .limit(limit),
    UserModel.countDocuments(filter),
  ]);

  return res.status(200).json({
    items: users.map((u) => ({
      id: u._id.toString(),
      firstName: u.firstName,
      lastName: u.lastName,
      email: u.email,
      isActive: u.isActive,
      activatedAt: u.activatedAt ?? null,
    })),
    page,
    limit,
    total,
  });
}

export async function listUserRoles(req: Request, res: Response) {
  if (!req.user) return res.status(401).json({ message: 'Authentication required' });
  const actor = await getActorAccess(req.user.id);
  if (!actor) return res.status(403).json({ message: 'Insufficient role' });

  const filter: Record<string, unknown> = {};
  if (typeof req.query.userId === 'string' && isValidObjectId(req.query.userId)) filter.userId = req.query.userId;
  if (typeof req.query.roleId === 'string' && isValidObjectId(req.query.roleId)) filter.roleId = req.query.roleId;
  if (typeof req.query.eventId === 'string' && isValidObjectId(req.query.eventId)) filter.eventId = req.query.eventId;
  if (typeof req.query.standId === 'string' && isValidObjectId(req.query.standId)) filter.standId = req.query.standId;
  if (req.query.isActive !== undefined) filter.isActive = req.query.isActive === 'true';

  // event-admin scope: only assignments that belong to their event(s)
  if (actor.kind === 'event-admin') {
    const standIds = (await StandModel.find({ eventIds: { $in: actor.eventIds } }).select('_id').lean()).map((s) => s._id);
    const scopeOr: Record<string, unknown>[] = [{ eventId: { $in: actor.eventIds } }];
    if (standIds.length > 0) scopeOr.push({ standId: { $in: standIds } });
    // never expose platform/event-admin assignments outside what they can manage
    filter.$and = [{ $or: scopeOr }];
  }

  const docs = await UserRoleModel.find(filter)
    .populate('userId', 'firstName lastName email')
    .populate('roleId', 'name slug scope')
    .sort({ createdAt: -1 });

  const items = docs
    .map((d) => ({
      id: d._id.toString(),
      userId: d.userId,
      roleId: d.roleId,
      eventId: d.eventId?.toString() ?? null,
      standId: d.standId?.toString() ?? null,
      assignedBy: d.assignedBy?.toString() ?? null,
      isActive: d.isActive,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
      startsAt: d.startsAt ?? null,
      endsAt: d.endsAt ?? null,
    }))
    .filter((d) => {
      if (actor.kind === 'platform') return true;
      const role = d.roleId as { slug?: string; scope?: string } | null;
      if (!role?.slug || !role?.scope) return false;
      return roleVisibleToActor(actor, { slug: role.slug, scope: role.scope });
    });

  return res.status(200).json({ items });
}

export async function createUserRole(req: Request, res: Response) {
  if (!req.user) return res.status(401).json({ message: 'Authentication required' });
  const actor = await getActorAccess(req.user.id);
  if (!actor) return res.status(403).json({ message: 'Insufficient role' });

  const { userId, roleId, eventId, standId, startsAt, endsAt } = req.body;

  if (!isValidObjectId(userId)) {
    return res.status(400).json({ message: 'Invalid or missing userId' });
  }
  if (!isValidObjectId(roleId)) {
    return res.status(400).json({ message: 'Invalid or missing roleId' });
  }

  const role = await RoleModel.findById(roleId);
  if (!role) {
    return res.status(404).json({ message: 'Role not found' });
  }

  if (role.scope === 'event' && !isValidObjectId(eventId)) {
    return res.status(400).json({ message: 'eventId is required for event-scoped roles' });
  }
  if (role.scope === 'stand' && !isValidObjectId(standId)) {
    return res.status(400).json({ message: 'standId is required for stand-scoped roles' });
  }

  if (!canActorAssignRole(actor, { slug: role.slug, scope: role.scope })) {
    return res.status(403).json({ message: 'Insufficient role for this assignment' });
  }
  if (role.scope === 'event' && !(await canActorManageEvent(actor, eventId))) {
    return res.status(403).json({ message: 'Insufficient role for this event' });
  }
  if (role.scope === 'stand' && !(await canActorManageStand(actor, standId, isValidObjectId(eventId) ? eventId : undefined))) {
    return res.status(403).json({ message: 'Insufficient role for this stand' });
  }

  const existing = await UserRoleModel.findOne({
    userId, roleId,
    eventId: eventId ?? null,
    standId: standId ?? null,
  });

  if (existing) {
    if (!existing.isActive) {
      existing.isActive = true;
      existing.assignedBy = new Types.ObjectId(req.user.id);
      if (startsAt) existing.startsAt = startsAt;
      if (endsAt) existing.endsAt = endsAt;
      await existing.save();
      return res.status(200).json({ item: toUserRoleResponse(existing) });
    }
    return res.status(409).json({ message: 'This user already has this role assignment' });
  }

  const item = await UserRoleModel.create({
    userId, roleId,
    eventId: eventId ?? null,
    standId: standId ?? null,
    assignedBy: new Types.ObjectId(req.user.id),
    startsAt: startsAt ?? null,
    endsAt: endsAt ?? null,
    isActive: true,
  });

  return res.status(201).json({ item: toUserRoleResponse(item) });
}

async function assertActorCanManageAssignment(req: Request, res: Response, item: { roleId: Types.ObjectId; eventId?: Types.ObjectId | null; standId?: Types.ObjectId | null }) {
  if (!req.user) { res.status(401).json({ message: 'Authentication required' }); return null; }
  const actor = await getActorAccess(req.user.id);
  if (!actor) { res.status(403).json({ message: 'Insufficient role' }); return null; }
  if (actor.kind === 'platform') return actor;
  const role = await RoleModel.findById(item.roleId).select('slug scope').lean();
  if (!role) { res.status(404).json({ message: 'Role not found' }); return null; }
  if (!canActorAssignRole(actor, { slug: role.slug, scope: role.scope })) { res.status(403).json({ message: 'Insufficient role for this assignment' }); return null; }
  if (role.scope === 'event') {
    const eventId = item.eventId?.toString();
    if (!eventId || !(await canActorManageEvent(actor, eventId))) { res.status(403).json({ message: 'Insufficient role for this event' }); return null; }
  }
  if (role.scope === 'stand') {
    const standId = item.standId?.toString();
    if (!standId || !(await canActorManageStand(actor, standId, item.eventId?.toString()))) { res.status(403).json({ message: 'Insufficient role for this stand' }); return null; }
  }
  return actor;
}

export async function deleteUserRole(req: Request, res: Response) {
  const { userRoleId } = req.params;
  if (!isValidObjectId(userRoleId)) {
    return res.status(400).json({ message: 'Invalid userRole id' });
  }

  const item = await UserRoleModel.findById(userRoleId);
  if (!item) {
    return res.status(404).json({ message: 'User role not found' });
  }
  const actor = await assertActorCanManageAssignment(req, res, item);
  if (!actor) return;

  await item.deleteOne();
  return res.status(204).send();
}

export async function toggleUserRole(req: Request, res: Response) {
  const { userRoleId } = req.params;
  if (!isValidObjectId(userRoleId)) {
    return res.status(400).json({ message: 'Invalid userRole id' });
  }

  const item = await UserRoleModel.findById(userRoleId);
  if (!item) {
    return res.status(404).json({ message: 'User role not found' });
  }
  const actor = await assertActorCanManageAssignment(req, res, item);
  if (!actor) return;

  item.isActive = !item.isActive;
  await item.save();

  return res.status(200).json({ item: toUserRoleResponse(item) });
}
