import type { Request, Response } from 'express';
import { Types } from 'mongoose';

import { RoleModel } from '../models/role.model';
import { getScopeAssignments, hasPlatformAssignment } from '../services/authorization-scope.service';

function toRoleResponse(role: {
  _id: Types.ObjectId;
  name: string;
  description?: string | null;
  scope: string;
  slug: string;
  permissions: string[];
  isSystem: boolean;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: role._id.toString(),
    name: role.name,
    description: role.description ?? null,
    scope: role.scope,
    slug: role.slug,
    permissions: role.permissions,
    isSystem: role.isSystem,
    isActive: role.isActive,
    createdAt: role.createdAt,
    updatedAt: role.updatedAt,
  };
}

export async function listRoles(req: Request, res: Response) {
  if (!req.user) return res.status(401).json({ message: 'Authentication required' });
  const assignments = await getScopeAssignments(req.user.id);
  const isPlatformAdmin = hasPlatformAssignment(assignments);
  const isEventAdmin = assignments.some((a) => a.slug === 'event-admin' && a.scope === 'event');
  if (!isPlatformAdmin && !isEventAdmin) return res.status(403).json({ message: 'Insufficient role' });

  const filter: Record<string, unknown> = {};
  if (req.query.scope) filter.scope = req.query.scope;
  if (req.query.isActive !== undefined) filter.isActive = req.query.isActive === 'true';
  if (!isPlatformAdmin) {
    // event-admin: can only assign event/stand roles, never event-admin and never platform roles
    filter.scope = { $in: ['event', 'stand'] };
    filter.slug = { $ne: 'event-admin' };
  }

  const items = await RoleModel.find(filter).sort({ scope: 1, name: 1 });
  return res.status(200).json({ items: items.map(toRoleResponse) });
}
