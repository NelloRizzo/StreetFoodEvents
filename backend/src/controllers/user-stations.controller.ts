import type { Request, Response } from 'express';
import { Types } from 'mongoose';

import { StandModel } from '../models/stand.model';
import { StationModel } from '../models/station.model';
import { UserStationModel } from '../models/user-station.model';
import {
    getScopeAssignments,
    getStandEventIds,
    hasEventAssignment,
    hasPlatformAssignment,
    hasStandAssignment
} from '../services/authorization-scope.service';

interface PopulatedStation {
    _id: Types.ObjectId;
    name: string;
    standId: Types.ObjectId;
}

function isPopulatedStation(val: unknown): val is PopulatedStation {
    return (
        val !== null &&
        typeof val === 'object' &&
        '_id' in val &&
        'name' in val &&
        'standId' in val
    );
}

function isValidObjectId(value: string | undefined): value is string {
    return value !== undefined && Types.ObjectId.isValid(value);
}

function stationReferenceId(value: unknown): string {
    if (value && typeof value === 'object' && '_id' in value) {
        return String((value as { _id: unknown })._id);
    }
    return String(value);
}

/** SEC-21 D5: lo stand si deduce dalla postazione, non e' nel path. */
async function canManageAssignment(userId: string, stationId: string): Promise<boolean> {
    const assignments = await getScopeAssignments(userId);
    if (hasPlatformAssignment(assignments)) return true;
    const station = await StationModel.findById(stationId).select('standId').lean();
    if (!station) return true; // la 404/validazione resta al chiamante
    const standId = station.standId.toString();
    if (hasStandAssignment(assignments, standId, ['stand-admin'])) return true;
    const eventIds = await getStandEventIds(standId);
    return eventIds.some((eventId) => hasEventAssignment(assignments, eventId, ['event-admin']));
}

/** `null` = nessun filtro (platform-admin); altrimenti gli stand ammessi. */
async function allowedStandIdsFor(userId: string): Promise<string[] | null> {
    const assignments = await getScopeAssignments(userId);
    if (hasPlatformAssignment(assignments)) return null;
    const ids = assignments
        .filter((a) => a.scope === 'stand' && a.slug === 'stand-admin' && a.standId)
        .map((a) => a.standId!);
    const eventIds = assignments
        .filter((a) => a.scope === 'event' && a.slug === 'event-admin' && a.eventId)
        .map((a) => a.eventId!);
    if (eventIds.length > 0) {
        const stands = await StandModel.find({ eventIds: { $in: eventIds.map((id) => new Types.ObjectId(id)) } }).select('_id').lean();
        for (const stand of stands) ids.push(stand._id.toString());
    }
    return [...new Set(ids)];
}

interface RawUserStation {
    _id: Types.ObjectId;
    userId: Types.ObjectId;
    stationId: Types.ObjectId | PopulatedStation;
    assignedBy: Types.ObjectId | null | undefined;
    isActive: boolean;
    createdAt: Date;
    updatedAt: Date;
}

function toUserStationResponse(us: RawUserStation) {
    const station = isPopulatedStation(us.stationId)
        ? {
              id: us.stationId._id.toString(),
              name: us.stationId.name,
              standId: us.stationId.standId.toString()
          }
        : null;

    return {
        id: us._id.toString(),
        userId: us.userId.toString(),
        stationId: isPopulatedStation(us.stationId) ? us.stationId._id.toString() : us.stationId.toString(),
        assignedBy: us.assignedBy?.toString() ?? null,
        isActive: us.isActive,
        station,
        createdAt: us.createdAt,
        updatedAt: us.updatedAt
    };
}

export async function listUserStations(req: Request, res: Response) {
    if (!req.user) {
        return res.status(401).json({ message: 'Authentication required' });
    }

    const filter: Record<string, unknown> = {};

    if (req.query.userId) {
        if (!isValidObjectId(String(req.query.userId))) {
            return res.status(400).json({ message: 'Invalid userId' });
        }
        filter.userId = req.query.userId;
    }
    if (req.query.stationId) {
        if (!isValidObjectId(String(req.query.stationId))) {
            return res.status(400).json({ message: 'Invalid stationId' });
        }
        filter.stationId = req.query.stationId;
    }
    if (req.query.isActive !== undefined) filter.isActive = req.query.isActive === 'true';

    const allowedStandIds = await allowedStandIdsFor(req.user.id);
    if (allowedStandIds !== null) {
        const allowedStations = await StationModel.find({
            standId: { $in: allowedStandIds.map((id) => new Types.ObjectId(id)) }
        }).select('_id').lean();
        const allowedStationIds = new Set(allowedStations.map((s) => s._id.toString()));
        if (filter.stationId && !allowedStationIds.has(String(filter.stationId))) {
            return res.status(403).json({ message: 'Insufficient role' });
        }
        filter.stationId = filter.stationId
            ? new Types.ObjectId(String(filter.stationId))
            : { $in: [...allowedStationIds].map((id) => new Types.ObjectId(id)) };
    }

    const items = await UserStationModel.find(filter)
        .populate('stationId', 'name standId')
        .sort({ createdAt: -1 });

    return res.status(200).json({
        items: items.map((item) => toUserStationResponse(item.toObject() as unknown as RawUserStation))
    });
}

export async function getUserStationById(req: Request, res: Response) {
    const id = req.params.userStationId;

    if (!isValidObjectId(id)) {
        return res.status(400).json({ message: 'Invalid user station id' });
    }

    const item = await UserStationModel.findById(id).populate('stationId', 'name standId');

    if (!item) {
        return res.status(404).json({ message: 'User station not found' });
    }
    if (!req.user || !await canManageAssignment(req.user.id, stationReferenceId(item.stationId))) {
        return res.status(403).json({ message: 'Insufficient role' });
    }

    return res.status(200).json({
        item: toUserStationResponse(item.toObject() as unknown as RawUserStation)
    });
}

export async function createUserStation(req: Request, res: Response) {
    if (!req.user) {
        return res.status(401).json({ message: 'Authentication required' });
    }

    const { userId, stationId } = req.body;

    if (!userId || !isValidObjectId(userId)) {
        return res.status(400).json({ message: 'Invalid or missing userId' });
    }

    if (!stationId || !isValidObjectId(stationId)) {
        return res.status(400).json({ message: 'Invalid or missing stationId' });
    }

    if (!await canManageAssignment(req.user.id, stationId)) {
        return res.status(403).json({ message: 'Insufficient role' });
    }

    const existing = await UserStationModel.findOne({ userId, stationId });

    if (existing) {
        return res.status(409).json({ message: 'User is already assigned to this station' });
    }

    const item = await UserStationModel.create({
        userId,
        stationId,
        assignedBy: req.user.id
    });

    return res.status(201).json({
        item: toUserStationResponse(item.toObject() as unknown as RawUserStation)
    });
}

export async function deleteUserStation(req: Request, res: Response) {
    const id = req.params.userStationId;

    if (!isValidObjectId(id)) {
        return res.status(400).json({ message: 'Invalid user station id' });
    }

    const item = await UserStationModel.findById(id);

    if (!item) {
        return res.status(404).json({ message: 'User station not found' });
    }
    if (!req.user || !await canManageAssignment(req.user.id, stationReferenceId(item.stationId))) {
        return res.status(403).json({ message: 'Insufficient role' });
    }

    await UserStationModel.deleteOne({ _id: id });
    return res.status(204).send();
}
