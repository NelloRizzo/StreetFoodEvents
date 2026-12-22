import type { Request, Response } from 'express';
import { Types } from 'mongoose';

import { EventProductModel } from '../models/event-product.model';
import {
    canAccessEventScope,
    getScopeAssignments,
    hasPlatformAssignment,
    hasStandAssignment,
    standBelongsToEvent
} from '../services/authorization-scope.service';
import { sanitizeHtmlContent } from '../utils/html-sanitizer';

function isValidObjectId(value: string | undefined): value is string {
    return value !== undefined && Types.ObjectId.isValid(value);
}

/**
 * SEC-21: eventId/standId arrivano dal body (o dal record), non dal path:
 * `hasRole` non puo' verificarne lo scope. Lo stand deve appartenere all'evento,
 * altrimenti un event-admin potrebbe scrivere il menu di un altro evento.
 */
async function canManageEventProduct(userId: string, eventId: string, standId: string): Promise<boolean> {
    const assignments = await getScopeAssignments(userId);
    if (hasPlatformAssignment(assignments)) return true;
    if (!await standBelongsToEvent(standId, eventId)) return false;
    return await canAccessEventScope(assignments, eventId, ['event-admin'])
        || hasStandAssignment(assignments, standId, ['stand-admin']);
}

type ImageData = {
    url: string;
    publicId: string;
    width: number;
    height: number;
    format: string;
    bytes: number;
};

type PopulatedProduct = {
    _id: Types.ObjectId;
    name: string;
    description: string | null;
    ingredients: string[];
    allergens: string[];
    isFrozen: boolean;
    price: number;
    coverImage: ImageData | null;
    gallery: ImageData[];
};

function toEventProductResponse(ep: {
    _id: Types.ObjectId;
    eventId: Types.ObjectId;
    standId: Types.ObjectId;
    productId: Types.ObjectId | PopulatedProduct;
    stationIds: Types.ObjectId[];
    priceOverride?: number | null;
    available?: boolean;
    sequenceOrder?: number;
    categoryIds?: string[];
    createdAt: Date;
    updatedAt: Date;
}) {
    const isPopulated = typeof ep.productId === 'object' && ep.productId !== null && '_id' in ep.productId;
    const product = isPopulated ? (ep.productId as PopulatedProduct) : null;

    return {
        id: ep._id.toString(),
        eventId: ep.eventId.toString(),
        standId: ep.standId.toString(),
        productId: isPopulated ? product!._id.toString() : ep.productId.toString(),
        product: isPopulated
            ? {
                  id: product!._id.toString(),
                  name: product!.name,
                  description: sanitizeHtmlContent(product!.description ?? null),
                  price: product!.price,
                  ingredients: product!.ingredients,
                  allergens: product!.allergens ?? [],
                  isFrozen: product!.isFrozen ?? false,
                  coverImage: product!.coverImage,
                  gallery: product!.gallery,
              }
            : null,
        stationIds: ep.stationIds.map((id) => id.toString()),
        priceOverride: ep.priceOverride ?? null,
        available: ep.available ?? true,
        sequenceOrder: ep.sequenceOrder ?? 0,
        categoryIds: ep.categoryIds ?? [],
        createdAt: ep.createdAt,
        updatedAt: ep.updatedAt
    };
}

export async function listEventProducts(req: Request, res: Response) {
    const filter: Record<string, unknown> = {};

    if (req.query.eventId) {
        filter.eventId = req.query.eventId;
    }

    if (req.query.standId) {
        filter.standId = req.query.standId;
    }

    const items = await EventProductModel.find(filter)
        .populate('productId')
        .sort({ sequenceOrder: 1, createdAt: 1 });

    return res.status(200).json({
        items: items.map(toEventProductResponse)
    });
}

export async function getEventProductById(req: Request, res: Response) {
    const epId = req.params.epId;

    if (!isValidObjectId(epId)) {
        return res.status(400).json({
            message: 'Invalid event product id'
        });
    }

    const ep = await EventProductModel.findById(epId).populate('productId');

    if (!ep) {
        return res.status(404).json({
            message: 'Event product not found'
        });
    }

    return res.status(200).json({
        item: toEventProductResponse(ep)
    });
}

export async function createEventProduct(req: Request, res: Response) {
    const {
        eventId,
        standId,
        productId,
        stationIds,
        priceOverride,
        categoryIds
    } = req.body;

    if (!eventId || !isValidObjectId(eventId)) {
        return res.status(400).json({
            message: 'Invalid or missing eventId'
        });
    }

    if (!standId || !isValidObjectId(standId)) {
        return res.status(400).json({
            message: 'Invalid or missing standId'
        });
    }

    if (!productId || !isValidObjectId(productId)) {
        return res.status(400).json({
            message: 'Invalid or missing productId'
        });
    }

    if (!Array.isArray(stationIds) || stationIds.length === 0) {
        return res.status(400).json({
            message: 'At least one stationId is required'
        });
    }

    if (!req.user || !await canManageEventProduct(req.user.id, eventId, standId)) {
        return res.status(403).json({ message: 'Insufficient role' });
    }

    const existing = await EventProductModel.findOne({
        eventId,
        standId,
        productId
    });

    if (existing) {
        return res.status(409).json({
            message: 'Product already linked to this event and stand'
        });
    }

    const last = await EventProductModel.findOne({ eventId, standId })
        .sort({ sequenceOrder: -1 })
        .select('sequenceOrder');

    const ep = await EventProductModel.create({
        eventId,
        standId,
        productId,
        stationIds,
        priceOverride: priceOverride ?? null,
        categoryIds: Array.isArray(categoryIds) ? categoryIds : [],
        sequenceOrder: (last?.sequenceOrder ?? 0) + 1
    });

    return res.status(201).json({
        item: toEventProductResponse(ep)
    });
}

export async function updateEventProduct(req: Request, res: Response) {
    const epId = req.params.epId;

    if (!isValidObjectId(epId)) {
        return res.status(400).json({
            message: 'Invalid event product id'
        });
    }

    const ep = await EventProductModel.findById(epId);

    if (!ep) {
        return res.status(404).json({
            message: 'Event product not found'
        });
    }

    if (!req.user || !await canManageEventProduct(req.user.id, ep.eventId.toString(), ep.standId.toString())) {
        return res.status(403).json({ message: 'Insufficient role' });
    }

    const {
        stationIds,
        priceOverride,
        available,
        sequenceOrder,
        categoryIds
    } = req.body;

    if (stationIds !== undefined) {
        if (!Array.isArray(stationIds) || stationIds.length === 0) {
            return res.status(400).json({
                message: 'At least one stationId is required'
            });
        }

        ep.stationIds = stationIds;
    }

    if (priceOverride !== undefined) {
        ep.priceOverride = priceOverride;
    }

    if (available !== undefined) {
        ep.available = available;
    }

    if (sequenceOrder !== undefined) {
        if (typeof sequenceOrder !== 'number' || !Number.isFinite(sequenceOrder)) {
            return res.status(400).json({
                message: 'Invalid sequenceOrder'
            });
        }

        ep.sequenceOrder = sequenceOrder;
    }

    if (categoryIds !== undefined) {
        ep.categoryIds = Array.isArray(categoryIds) ? categoryIds : [];
    }

    await ep.save();

    return res.status(200).json({
        item: toEventProductResponse(ep)
    });
}

export async function reorderEventProducts(req: Request, res: Response) {
    const { items } = req.body;

    if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({
            message: 'A non-empty items array is required'
        });
    }

    const entries: { epId: string; sequenceOrder: number }[] = [];

    for (const item of items) {
        if (typeof item !== 'object' || item === null) {
            return res.status(400).json({
                message: 'Invalid items payload'
            });
        }

        const { epId, sequenceOrder } = item as { epId?: string; sequenceOrder?: unknown };

        if (!isValidObjectId(epId) || typeof sequenceOrder !== 'number' || !Number.isFinite(sequenceOrder)) {
            return res.status(400).json({
                message: 'Invalid items payload'
            });
        }

        entries.push({ epId, sequenceOrder });
    }

    const epIds = entries.map((e) => e.epId);

    const found = await EventProductModel.find({ _id: { $in: epIds } });
    if (found.length !== epIds.length) {
        return res.status(404).json({
            message: 'One or more event products not found'
        });
    }

    const standIds = new Set(found.map((ep) => ep.standId.toString()));
    if (standIds.size !== 1) {
        return res.status(400).json({
            message: 'All items must belong to the same stand'
        });
    }
    const eventIds = new Set(found.map((ep) => ep.eventId.toString()));
    if (eventIds.size !== 1) {
        return res.status(400).json({
            message: 'All items must belong to the same event'
        });
    }
    if (!req.user || !await canManageEventProduct(req.user.id, [...eventIds][0]!, [...standIds][0]!)) {
        return res.status(403).json({ message: 'Insufficient role' });
    }

    await Promise.all(
        entries.map((e) =>
            EventProductModel.updateOne({ _id: e.epId }, { $set: { sequenceOrder: e.sequenceOrder } })
        )
    );

    return res.status(204).send();
}

export async function deleteEventProduct(req: Request, res: Response) {
    const epId = req.params.epId;

    if (!isValidObjectId(epId)) {
        return res.status(400).json({
            message: 'Invalid event product id'
        });
    }

    const ep = await EventProductModel.findById(epId);

    if (!ep) {
        return res.status(404).json({
            message: 'Event product not found'
        });
    }

    if (!req.user || !await canManageEventProduct(req.user.id, ep.eventId.toString(), ep.standId.toString())) {
        return res.status(403).json({ message: 'Insufficient role' });
    }

    await EventProductModel.deleteOne({ _id: epId });
    return res.status(204).send();
}
