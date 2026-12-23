import { Types } from 'mongoose';

import { StandModel } from '../models/stand.model';
import { UserRoleModel } from '../models/user-role.model';

export type ScopeAssignment = {
    slug: string;
    scope: string;
    eventId: string | null;
    standId: string | null;
};

function toIdString(value: unknown): string | null {
    if (value === null || value === undefined) return null;
    const id = value instanceof Types.ObjectId ? value.toString() : String(value);
    return Types.ObjectId.isValid(id) ? id : null;
}

export function assignmentIsCurrent(assignment: { startsAt?: Date | null; endsAt?: Date | null }): boolean {
    const now = Date.now();
    if (assignment.startsAt && assignment.startsAt.getTime() > now) return false;
    if (assignment.endsAt && assignment.endsAt.getTime() < now) return false;
    return true;
}

/**
 * SEC-21: fonte unica per gli scopi applicati nel controller, dove l'id di
 * evento/stand arriva dal body o dalla query e `hasRole` non puo' verificarlo.
 * Si leggono TUTTE le assegnazioni attive (non `findOne`) e si scartano ruoli
 * disattivati/cancellati e assegnazioni non ancora valide o scadute.
 */
export async function getScopeAssignments(userId: string): Promise<ScopeAssignment[]> {
    const rows = await UserRoleModel.find({ userId, isActive: true }).populate<{
        roleId: { slug: string; scope: string; isActive: boolean } | null;
    }>({
        path: 'roleId',
        match: { isActive: true },
        select: 'slug scope isActive'
    });

    return rows
        .filter((row) => assignmentIsCurrent(row) && row.roleId?.isActive)
        .map((row) => ({
            slug: row.roleId!.slug,
            scope: row.roleId!.scope,
            eventId: toIdString(row.eventId),
            standId: toIdString(row.standId)
        }));
}

export function hasPlatformAssignment(assignments: ScopeAssignment[]): boolean {
    return assignments.some((a) => a.slug === 'platform-admin');
}

export function hasEventAssignment(assignments: ScopeAssignment[], eventId: string, slugs: string[]): boolean {
    return assignments.some((a) => slugs.includes(a.slug) && a.scope === 'event' && a.eventId === eventId);
}

export function hasStandAssignment(assignments: ScopeAssignment[], standId: string, slugs: string[]): boolean {
    return assignments.some((a) => slugs.includes(a.slug) && a.scope === 'stand' && a.standId === standId);
}

export async function getStandEventIds(standId: string): Promise<string[]> {
    if (!Types.ObjectId.isValid(standId)) return [];
    const stand = await StandModel.findById(standId).select('eventIds').lean();
    return (stand?.eventIds ?? []).map((id) => id.toString());
}

export async function standBelongsToEvent(standId: string, eventId: string): Promise<boolean> {
    if (!Types.ObjectId.isValid(standId) || !Types.ObjectId.isValid(eventId)) return false;
    return Boolean(await StandModel.exists({ _id: new Types.ObjectId(standId), eventIds: new Types.ObjectId(eventId) }));
}

export async function canAccessEventScope(
    assignments: ScopeAssignment[],
    eventId: string,
    slugs: string[] = ['event-admin']
): Promise<boolean> {
    return hasPlatformAssignment(assignments) || hasEventAssignment(assignments, eventId, slugs);
}

export async function canAccessStandScope(
    assignments: ScopeAssignment[],
    standId: string,
    options: { standSlugs?: string[]; eventSlugs?: string[] } = {}
): Promise<boolean> {
    if (hasPlatformAssignment(assignments)) return true;
    const standSlugs = options.standSlugs ?? ['stand-admin', 'cashier'];
    if (hasStandAssignment(assignments, standId, standSlugs)) return true;
    const eventSlugs = options.eventSlugs ?? ['event-admin', 'event-cashier'];
    const eventIds = await getStandEventIds(standId);
    return eventIds.some((eventId) => hasEventAssignment(assignments, eventId, eventSlugs));
}
