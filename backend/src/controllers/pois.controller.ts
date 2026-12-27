import type { Request, Response } from 'express';
import { Types } from 'mongoose';

import { EventModel } from '../models/event.model';
import { POIModel } from '../models/poi.model';
import { getScopeAssignments } from '../services/authorization-scope.service';
import { sanitizeHtmlContent } from '../utils/html-sanitizer';

/* La descrizione dei POI e' HTML del RichEditor: si sanitizza in scrittura
 * e in lettura (difesa in profondita' per i record scritti prima della regola,
 * che il frontend renderizza come markup). */
function normalizeDescription(value: unknown): string | null {
    return typeof value === 'string' ? sanitizeHtmlContent(value) : null;
}

function isValidObjectId(value: string | undefined): value is string {
    return value !== undefined && Types.ObjectId.isValid(value);
}

/**
 * SEC-21/SEC-23: le scritture sui POI ricevono l'eventId dal body (create)
 * o dal documento (patch/delete), quindi `hasRole` senza eventParam non puo'
 * verificarne lo scope. Si applica lo stesso criterio dei contest:
 * platform-admin oppure un ruolo `scope: 'event'` assegnato a QUESTO evento.
 */
async function canManagePoiEvent(userId: string, eventId: string): Promise<boolean> {
    const assignments = await getScopeAssignments(userId);
    return assignments.some((a) => a.slug === 'platform-admin' || (a.scope === 'event' && a.eventId === eventId));
}

async function assertPoiEventScope(req: Request, eventId: string, res: Response): Promise<boolean> {
    if (!req.user) {
        res.status(401).json({ message: 'Authentication required' });
        return false;
    }
    if (!await canManagePoiEvent(req.user.id, eventId)) {
        res.status(403).json({ message: 'Insufficient role for event scope' });
        return false;
    }
    return true;
}

function toPoiResponse(poi: {
    _id: Types.ObjectId;
    eventId: Types.ObjectId;
    name: string;
    description?: string | null;
    location: { type: string; coordinates: number[] };
    iconType?: string | null;
    iconImage?: unknown | null;
    coverImage?: unknown | null;
    gallery?: unknown[];
    createdAt: Date;
    updatedAt: Date;
}) {
    return {
        id: poi._id.toString(),
        eventId: poi.eventId.toString(),
        name: poi.name,
        description: sanitizeHtmlContent(poi.description ?? null),
        location: poi.location,
        iconType: poi.iconType ?? null,
        iconImage: poi.iconImage ?? null,
        coverImage: poi.coverImage ?? null,
        gallery: poi.gallery ?? [],
        createdAt: poi.createdAt,
        updatedAt: poi.updatedAt
    };
}

export async function listPois(req: Request, res: Response) {
    const filter: Record<string, unknown> = {};

    if (req.query.eventId) {
        const eventId = String(req.query.eventId);
        if (!isValidObjectId(eventId)) {
            return res.status(400).json({ message: 'Invalid eventId' });
        }
        filter.eventId = eventId;
    }

    const items = await POIModel.find(filter).sort({ name: 1, createdAt: -1 });

    return res.status(200).json({
        items: items.map(toPoiResponse)
    });
}

export async function getPoiById(req: Request, res: Response) {
    const poiId = req.params.poiId;

    if (!isValidObjectId(poiId)) {
        return res.status(400).json({
            message: 'Invalid poi id'
        });
    }

    const poi = await POIModel.findById(poiId);

    if (!poi) {
        return res.status(404).json({
            message: 'POI not found'
        });
    }

    return res.status(200).json({
        item: toPoiResponse(poi)
    });
}

export async function createPoi(req: Request, res: Response) {
    const {
        eventId,
        name,
        description,
        location,
        iconType,
        iconImage,
        coverImage,
        gallery
    } = req.body;

    if (!eventId || !isValidObjectId(eventId)) {
        return res.status(400).json({ message: 'Valid eventId is required' });
    }

    if (!await assertPoiEventScope(req, eventId, res)) return;

    const eventExists = await EventModel.exists({ _id: new Types.ObjectId(eventId) });
    if (!eventExists) {
        return res.status(404).json({ message: 'Event not found' });
    }

    if (!name || typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({ message: 'Name is required' });
    }

    if (!location || !Array.isArray(location.coordinates) || location.coordinates.length < 2) {
        return res.status(400).json({ message: 'Valid location with coordinates is required' });
    }

    const poi = await POIModel.create({
        eventId,
        name: name.trim(),
        description: normalizeDescription(description),
        location,
        iconType: iconType ?? null,
        iconImage: iconImage ?? null,
        coverImage: coverImage ?? null,
        gallery: gallery ?? []
    });

    return res.status(201).json({
        item: toPoiResponse(poi)
    });
}

export async function updatePoi(req: Request, res: Response) {
    const poiId = req.params.poiId;

    if (!isValidObjectId(poiId)) {
        return res.status(400).json({
            message: 'Invalid poi id'
        });
    }

    const poi = await POIModel.findById(poiId);

    if (!poi) {
        return res.status(404).json({
            message: 'POI not found'
        });
    }

    if (!await assertPoiEventScope(req, poi.eventId.toString(), res)) return;

    const {
        name,
        description,
        location,
        iconType,
        iconImage,
        coverImage,
        gallery
    } = req.body;

    if (name !== undefined) {
        if (typeof name !== 'string' || !name.trim()) {
            return res.status(400).json({ message: 'Name is required' });
        }
        poi.name = name.trim();
    }

    if (description !== undefined) {
        poi.description = normalizeDescription(description);
    }

    if (location !== undefined) {
        if (!location || !Array.isArray(location.coordinates) || location.coordinates.length < 2) {
            return res.status(400).json({ message: 'Valid location with coordinates is required' });
        }
        poi.location = location;
    }

    if (iconType !== undefined) {
        poi.iconType = iconType;
    }

    if (iconImage !== undefined) {
        poi.iconImage = iconImage;
    }

    if (coverImage !== undefined) {
        poi.coverImage = coverImage;
    }

    if (gallery !== undefined) {
        poi.gallery = gallery;
    }

    await poi.save();

    return res.status(200).json({
        item: toPoiResponse(poi)
    });
}

export async function deletePoi(req: Request, res: Response) {
    const poiId = req.params.poiId;

    if (!isValidObjectId(poiId)) {
        return res.status(400).json({
            message: 'Invalid poi id'
        });
    }

    const poi = await POIModel.findById(poiId);

    if (!poi) {
        return res.status(404).json({
            message: 'POI not found'
        });
    }

    if (!await assertPoiEventScope(req, poi.eventId.toString(), res)) return;

    await poi.deleteOne();

    return res.status(204).send();
}
