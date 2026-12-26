import type { Request, Response } from 'express';
import mongoose, { Types } from 'mongoose';
import * as qrcode from 'qrcode';

import { CounterModel } from '../models/counter.model';
import { EventProductModel } from '../models/event-product.model';
import { EventUserModel } from '../models/event-user.model';
import { EventUserTransactionModel } from '../models/event-user-transaction.model';
import { OrderModel } from '../models/order.model';
import { StationModel } from '../models/station.model';
import { UserStationModel } from '../models/user-station.model';
import { createEventUserTransaction, EventUserTransactionError } from '../services/event-user-transactions.service';
import {
    canAccessStandScope,
    getScopeAssignments,
    getStandEventIds,
    hasEventAssignment,
    hasPlatformAssignment,
    hasStandAssignment
} from '../services/authorization-scope.service';
import { EventModel } from '../models/event.model';
import { ensureEventStarted } from '../utils/event-schedule';
import { StandModel } from '../models/stand.model';
import { StandSettlementModel } from '../models/stand-settlement.model';
import { CashRegisterModel } from '../models/cash-register.model';
import { CashRegisterMovementModel } from '../models/cash-register-movement.model';
import { RoleModel } from '../models/role.model';
import { UserRoleModel } from '../models/user-role.model';
import { env } from '../config/env';
import {
    computePromotionDiscount,
    consumePromotion,
    findActivePromotionByCode,
    PromotionError,
    validatePromotion
} from '../services/promotions.service';
import { PromotionUsageModel, PromotionModel } from '../models/promotion.model';

type ScopeAssignment = import('../services/authorization-scope.service').ScopeAssignment;

/* SEC-21: gli id arrivano dal body/query in molte route ordini, quindi lo scope
 * non puo' stare in `hasRole`. Si riusa il servizio condiviso (ruoli attivi,
 * non scaduti e con scope stretto) invece di una copia locale. */
const getUserAssignments = getScopeAssignments;
const hasPlatform = hasPlatformAssignment;
const hasEventRole = hasEventAssignment;
const hasStandRole = hasStandAssignment;
const standEventIds = getStandEventIds;
async function canAccessStand(
    assignments: ScopeAssignment[],
    standId: string,
    staffSlugs: string[],
    options: { includeEventRoles?: boolean } = {}
): Promise<boolean> {
    return canAccessStandScope(assignments, standId, {
        standSlugs: staffSlugs.filter((slug) => slug === 'stand-admin' || slug === 'cashier'),
        eventSlugs: options.includeEventRoles === false ? [] : ['event-admin', 'event-cashier']
    });
}

async function canAccessOrder(assignments: ScopeAssignment[], order: { eventId: Types.ObjectId; standId: Types.ObjectId; customerId?: Types.ObjectId | null; userId: Types.ObjectId }, userId: string, mode: 'read' | 'manage' | 'pay'): Promise<boolean> {
    if (hasPlatform(assignments)) return true;
    const eventId = order.eventId.toString();
    const standId = order.standId.toString();
    const eventAdmin = hasEventRole(assignments, eventId, ['event-admin']);
    const eventCashier = hasEventRole(assignments, eventId, ['event-cashier']);
    const standStaff = hasStandRole(assignments, standId, ['stand-admin', 'cashier']);
    const staff = eventAdmin || eventCashier || standStaff;
    if (mode === 'read') return staff || order.customerId?.toString() === userId;
    if (mode === 'pay') return staff || order.customerId?.toString() === userId;
    return staff;
}

function isValidObjectId(value: string | undefined): value is string {
    return value !== undefined && Types.ObjectId.isValid(value);
}

function toOrderResponse(order: {
    _id: Types.ObjectId;
    eventId: Types.ObjectId;
    standId: Types.ObjectId;
    orderNumber: number;
    userId: Types.ObjectId;
    customerId?: Types.ObjectId | null;
    customerName?: string | null;
    status: string;
    isGift: boolean;
    isPos?: boolean | null;
    items: Array<{
        eventProductId: Types.ObjectId;
        productId: Types.ObjectId;
        productName: string;
        stationId: Types.ObjectId;
        stationName: string;
        quantity: number;
        unitPrice: number;
        subtotal: number;
        ready: boolean;
        notes?: string | null;
    }>;
    total: number;
    creditAmountUsed: number;
    paymentStatus: string;
    promotionId?: Types.ObjectId | null;
    promotionCode?: string | null;
    promotionType?: string | null;
    promotionDiscountType?: string | null;
    discountAmount?: number | null;
    freeUnits?: number | null;
    paidAt?: Date | null;
    paymentTransactionId?: Types.ObjectId | null;
    performedByUserId?: Types.ObjectId | null;
    notes?: string | null;
    cancelledAt?: Date | null;
    cancelReason?: string | null;
    readyAt?: Date | null;
    createdAt: Date;
    updatedAt: Date;
}, receiptQrCode?: string | null) {
    return {
        id: order._id.toString(),
        eventId: order.eventId.toString(),
        standId: order.standId.toString(),
        orderNumber: order.orderNumber,
        userId: order.userId.toString(),
        customerId: order.customerId?.toString() ?? null,
        customerName: order.customerName ?? null,
        status: order.status,
        isGift: order.isGift,
        isPos: order.isPos ?? false,
        items: order.items.map((item) => ({
            eventProductId: item.eventProductId.toString(),
            productId: item.productId.toString(),
            productName: item.productName,
            stationId: item.stationId.toString(),
            stationName: item.stationName,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            subtotal: item.subtotal,
            ready: item.ready,
            notes: item.notes ?? null
        })),
        total: order.total,
        creditAmountUsed: order.creditAmountUsed,
        paymentStatus: order.paymentStatus,
        promotionId: order.promotionId?.toString() ?? null,
        promotionCode: order.promotionCode ?? null,
        promotionType: order.promotionType ?? null,
        promotionDiscountType: order.promotionDiscountType ?? null,
        discountAmount: order.discountAmount ?? 0,
        freeUnits: order.freeUnits ?? 0,
        paidAt: order.paidAt ?? null,
        paymentTransactionId: order.paymentTransactionId?.toString() ?? null,
        performedByUserId: order.performedByUserId?.toString() ?? null,
        notes: order.notes ?? null,
        cancelledAt: order.cancelledAt ?? null,
        cancelReason: order.cancelReason ?? null,
        readyAt: order.readyAt ?? null,
        createdAt: order.createdAt,
        updatedAt: order.updatedAt,
        receiptQrCode: receiptQrCode ?? null
    };
}

export async function listOrders(req: Request, res: Response) {
    if (!req.user) {
        return res.status(401).json({ message: 'Authentication required' });
    }

    const assignments = await getUserAssignments(req.user.id);
    const isPlatform = hasPlatform(assignments);
    const filter: Record<string, unknown> = {};

    if (req.query.eventId) {
        if (!isValidObjectId(req.query.eventId as string)) return res.status(400).json({ message: 'Invalid eventId' });
        filter.eventId = new Types.ObjectId(req.query.eventId as string);
    }
    if (req.query.standId) {
        if (!isValidObjectId(req.query.standId as string)) return res.status(400).json({ message: 'Invalid standId' });
        filter.standId = new Types.ObjectId(req.query.standId as string);
    }
    if (req.query.status) {
        const statuses = (req.query.status as string).split(',').map((s) => s.trim()).filter(Boolean);
        if (statuses.length === 1) {
            filter.status = statuses[0];
        } else if (statuses.length > 1) {
            filter.status = { $in: statuses };
        }
    }
    if (req.query.userId) {
        if (!isValidObjectId(req.query.userId as string)) return res.status(400).json({ message: 'Invalid userId' });
        filter.userId = new Types.ObjectId(req.query.userId as string);
    }
    if (req.query.customerId) {
        if (!isValidObjectId(req.query.customerId as string)) return res.status(400).json({ message: 'Invalid customerId' });
        filter.customerId = new Types.ObjectId(req.query.customerId as string);
    }
    if (req.query.stationId) {
        const stationIds = (req.query.stationId as string)
            .split(',')
            .map((s) => s.trim())
            .filter((s) => s.length > 0 && Types.ObjectId.isValid(s));
        if (stationIds.length === 1) {
            filter['items.stationId'] = new Types.ObjectId(stationIds[0]);
        } else if (stationIds.length > 1) {
            filter['items.stationId'] = { $in: stationIds.map((id) => new Types.ObjectId(id)) };
        }
    }

    if (req.query.startDate) {
        filter.createdAt = { $gte: new Date(req.query.startDate as string) };
    }

    if (req.query.endDate) {
        const end = new Date(req.query.endDate as string);
        end.setHours(23, 59, 59, 999);
        filter.createdAt = { ...((filter.createdAt as object) || {}), $lte: end };
    }

    // SEC-21: scoping. platform-admin vede tutto; staff vede solo i propri stand/eventi; cliente solo i propri ordini.
    if (!isPlatform) {
        const allowedEventIds = new Set(assignments.filter((a) => a.scope === 'event' && a.eventId).map((a) => a.eventId!));
        const allowedStandIds = new Set(assignments.filter((a) => a.scope === 'stand' && a.standId).map((a) => a.standId!));
        if (allowedEventIds.size > 0) {
            const eventStands = await StandModel.find({ eventIds: { $in: [...allowedEventIds].map((id) => new Types.ObjectId(id)) } }).select('_id').lean();
            for (const s of eventStands) allowedStandIds.add(s._id.toString());
        }

        if (filter.standId) {
            const sid = (filter.standId as Types.ObjectId).toString();
            const ok = allowedStandIds.has(sid) || (await standEventIds(sid)).some((eid) => allowedEventIds.has(eid));
            if (!ok) return res.status(403).json({ message: 'Insufficient role' });
        }
        if (filter.eventId) {
            const eid = (filter.eventId as Types.ObjectId).toString();
            if (!allowedEventIds.has(eid) && !(await StandModel.exists({ eventIds: eid, _id: { $in: [...allowedStandIds].map((id) => new Types.ObjectId(id)) } }))) {
                filter.customerId = new Types.ObjectId(req.user.id);
            }
        }

        if (allowedStandIds.size === 0 && allowedEventIds.size === 0) {
            filter.customerId = new Types.ObjectId(req.user.id);
        } else {
            filter.$or = [
                { standId: { $in: [...allowedStandIds].map((id) => new Types.ObjectId(id)) } },
                { eventId: { $in: [...allowedEventIds].map((id) => new Types.ObjectId(id)) } },
                { customerId: new Types.ObjectId(req.user.id) }
            ];
        }
    }

    const items = await OrderModel.find(filter).sort({ createdAt: -1 });

    return res.status(200).json({
        items: items.map((o) => toOrderResponse(o))
    });
}

export async function getStandDisplayOrders(req: Request, res: Response) {
    const standId = req.params.standId;

    if (!isValidObjectId(standId)) {
        return res.status(400).json({ message: 'Invalid stand id' });
    }

    const stand = await StandModel.findById(standId).select('name').lean();

    if (!stand) {
        return res.status(404).json({ message: 'Stand not found' });
    }

    const filter: Record<string, unknown> = {
        standId: new Types.ObjectId(standId),
        $or: [
            { status: { $in: ['confirmed', 'preparing'] } },
            {
                status: 'ready',
                readyAt: { $gte: new Date(Date.now() - env.STAND_DISPLAY_READY_TIMEOUT_MINUTES * 60 * 1000) }
            }
        ]
    };

    if (req.query.eventId && isValidObjectId(req.query.eventId as string)) {
        filter.eventId = new Types.ObjectId(req.query.eventId as string);
    }

    const orders = await OrderModel.find(filter)
        .sort({ createdAt: 1 })
        .limit(60);

    return res.status(200).json({
        standId: stand._id.toString(),
        standName: stand.name,
        items: orders.map((o) => ({
            id: o._id.toString(),
            orderNumber: o.orderNumber,
            status: o.status,
            isGift: o.isGift,
            items: o.items.map((item) => ({
                productName: item.productName,
                quantity: item.quantity,
                stationId: item.stationId.toString(),
                stationName: item.stationName,
                ready: item.ready
            }))
        }))
    });
}

export async function getGiftStats(req: Request, res: Response) {
    if (!req.user) {
        return res.status(401).json({ message: 'Authentication required' });
    }

    const assignments = await getUserAssignments(req.user.id);

    const filter: Record<string, unknown> = {
        status: { $ne: 'cancelled' }
    };

    if (req.query.eventId && isValidObjectId(req.query.eventId as string)) {
        const eventId = req.query.eventId as string;
        if (!hasPlatform(assignments) && !hasEventRole(assignments, eventId, ['event-admin', 'event-cashier'])) {
            return res.status(403).json({ message: 'Insufficient role' });
        }
        filter.eventId = new Types.ObjectId(eventId);
    }

    if (req.query.standId && isValidObjectId(req.query.standId as string)) {
        const standId = req.query.standId as string;
        // Invariato per conferma prodotto: l'event-cashier puo' usare gift-stats in cassa evento.
        if (!await canAccessStand(assignments, standId, ['stand-admin', 'cashier'])) {
            return res.status(403).json({ message: 'Insufficient role' });
        }
        filter.standId = new Types.ObjectId(standId);
    }

    const [result] = await OrderModel.aggregate([
        { $match: filter },
        {
            $group: {
                _id: null,
                totalOrders: { $sum: 1 },
                giftOrders: { $sum: { $cond: [{ $eq: ['$isGift', true] }, 1, 0] } }
            }
        }
    ]);

    const totalOrders = result?.totalOrders ?? 0;
    const giftOrders = result?.giftOrders ?? 0;
    const giftPercentage = totalOrders > 0 ? (giftOrders / totalOrders) * 100 : 0;
    const giftThreshold = 5;
    const thresholdExceeded = giftPercentage > giftThreshold;

    return res.status(200).json({
        eventId: req.query.eventId ?? null,
        standId: req.query.standId ?? null,
        totalOrders,
        giftOrders,
        giftPercentage: Math.round(giftPercentage * 10) / 10,
        giftThreshold,
        thresholdExceeded
    });
}

export async function listMyStationOrders(req: Request, res: Response) {
    if (!req.user) {
        return res.status(401).json({ message: 'Authentication required' });
    }

    const userStations = await UserStationModel.find({
        userId: req.user.id,
        isActive: true
    });

    if (userStations.length === 0) {
        return res.status(200).json({ items: [] });
    }

    const stationIds = userStations.map((us) => us.stationId);

    const filter: Record<string, unknown> = {};

    if (req.query.eventId) filter.eventId = req.query.eventId;
    if (req.query.standId) filter.standId = req.query.standId;
    if (req.query.status) {
        const statuses = (req.query.status as string).split(',').map((s) => s.trim()).filter(Boolean);
        if (statuses.length === 1) {
            filter.status = statuses[0];
        } else if (statuses.length > 1) {
            filter.status = { $in: statuses };
        }
    }

    filter['items.stationId'] = { $in: stationIds };

    const items = await OrderModel.find(filter).sort({ createdAt: -1 });

    return res.status(200).json({
        items: items.map((o) => toOrderResponse(o))
    });
}

export async function getOrderById(req: Request, res: Response) {
    if (!req.user) {
        return res.status(401).json({ message: 'Authentication required' });
    }

    const orderId = req.params.orderId;

    if (!isValidObjectId(orderId)) {
        return res.status(400).json({ message: 'Invalid order id' });
    }

    const order = await OrderModel.findById(orderId);

    if (!order) {
        return res.status(404).json({ message: 'Order not found' });
    }

    const assignments = await getUserAssignments(req.user.id);
    if (!await canAccessOrder(assignments, order, req.user.id, 'read')) {
        return res.status(403).json({ message: 'Insufficient role' });
    }

    return res.status(200).json({
        item: toOrderResponse(order)
    });
}

async function getNextOrderNumber(standId: string): Promise<number> {
    const counter = await CounterModel.findOneAndUpdate(
        { standId: new Types.ObjectId(standId) },
        { $inc: { seq: 1 } },
        { upsert: true, new: true }
    );
    return counter.seq;
}

export async function getOrderReceipt(req: Request, res: Response) {
    const orderId = req.params.orderId;

    if (!isValidObjectId(orderId)) {
        return res.status(400).json({ message: 'Invalid order id' });
    }

    const order = await OrderModel.findById(orderId).lean();

    if (!order) {
        return res.status(404).json({ message: 'Order not found' });
    }

    const [event, stand] = await Promise.all([
        EventModel.findById(order.eventId).select('name currencyName currencySymbol').lean(),
        StandModel.findById(order.standId).select('name').lean(),
    ]);

    if (!event || !stand) {
        return res.status(404).json({ message: 'Event or stand not found' });
    }

    const origin = req.headers.origin ?? `${req.protocol}://${req.headers.host}`;
    const receiptUrl = `${origin}/receipt/${order._id.toString()}`;

    const receiptQrCode = await qrcode.toDataURL(receiptUrl, {
        width: 400,
        margin: 2,
        color: {
            dark: '#264137',
            light: '#ffffff',
        },
    });

    return res.status(200).json({
        item: {
            id: order._id.toString(),
            orderNumber: order.orderNumber,
            status: order.status,
            isGift: order.isGift,
            eventName: event.name,
            eventId: order.eventId.toString(),
            currencyName: event.currencyName ?? '€',
            currencySymbol: event.currencySymbol ?? null,
            standName: stand.name,
            standId: order.standId.toString(),
            items: order.items.map((item) => ({
                productName: item.productName,
                quantity: item.quantity,
                subtotal: item.subtotal,
            })),
            total: order.total,
            creditAmountUsed: order.creditAmountUsed,
            discountAmount: order.discountAmount ?? 0,
            promotionCode: order.promotionCode ?? null,
            receiptQrCode,
            createdAt: order.createdAt,
        },
    });
}

export async function getOrderReceiptQrCode(req: Request, res: Response) {
    const orderId = req.params.orderId;

    if (!isValidObjectId(orderId)) {
        return res.status(400).json({ message: 'Invalid order id' });
    }

    const order = await OrderModel.findById(orderId).lean();

    if (!order) {
        return res.status(404).json({ message: 'Order not found' });
    }

    const origin = req.headers.origin ?? `${req.protocol}://${req.headers.host}`;
    const receiptUrl = `${origin}/receipt/${order._id.toString()}`;

    const qrDataUrl = await qrcode.toDataURL(receiptUrl, {
        width: 400,
        margin: 2,
        color: {
            dark: '#264137',
            light: '#ffffff',
        },
    });

    return res.status(200).json({ qrCode: qrDataUrl });
}

export async function getOrderTrack(req: Request, res: Response) {
    const orderId = req.params.orderId;

    if (!isValidObjectId(orderId)) {
        return res.status(400).json({ message: 'Invalid order id' });
    }

    const order = await OrderModel.findById(orderId).lean();

    if (!order) {
        return res.status(404).json({ message: 'Order not found' });
    }

    const [event, stand] = await Promise.all([
        EventModel.findById(order.eventId).select('name').lean(),
        StandModel.findById(order.standId).select('name').lean(),
    ]);

    return res.status(200).json({
        item: {
            id: order._id.toString(),
            orderNumber: order.orderNumber,
            status: order.status,
            isGift: order.isGift,
            readyAt: order.readyAt ?? null,
            createdAt: order.createdAt,
            eventId: order.eventId.toString(),
            standId: order.standId.toString(),
            eventName: event?.name ?? null,
            standName: stand?.name ?? null,
            items: order.items.map((item) => ({
                productName: item.productName,
                quantity: item.quantity,
                stationName: item.stationName,
            })),
        },
    });
}

export async function getStandKioskRecent(req: Request, res: Response) {
    const standId = req.params.standId;

    if (!isValidObjectId(standId)) {
        return res.status(400).json({ message: 'Invalid stand id' });
    }

    const stand = await StandModel.findById(standId).select('name numbers logo coverImage').lean();

    if (!stand) {
        return res.status(404).json({ message: 'Stand not found' });
    }

    const filter: Record<string, unknown> = {
        standId: new Types.ObjectId(standId),
        status: { $in: ['confirmed', 'preparing', 'ready'] },
    };

    const eventId = req.query.eventId && isValidObjectId(req.query.eventId as string)
        ? new Types.ObjectId(req.query.eventId as string)
        : null;
    if (eventId) {
        filter.eventId = eventId;
    }

    const standNumber =
        eventId && Array.isArray(stand.numbers)
            ? (stand.numbers.find((n) => n.eventId.toString() === eventId.toString())?.number ?? null)
            : null;
    const standLogo = (stand.logo ?? stand.coverImage)?.url ?? null;

    const [latest, queueCount] = await Promise.all([
        OrderModel.findOne(filter).sort({ createdAt: -1 }).lean(),
        OrderModel.countDocuments(filter),
    ]);

    let qrCode: string | null = null;
    let trackUrl: string | null = null;

    if (latest) {
        const requestedOrigin =
            typeof req.query.url === 'string' && req.query.url.length > 0
                ? req.query.url
                : (req.headers.origin ?? `${req.protocol}://${req.headers.host}`);
        trackUrl = `${requestedOrigin.replace(/\/+$/, '')}/track/${latest._id.toString()}`;
        qrCode = await qrcode.toDataURL(trackUrl, {
            width: 400,
            margin: 2,
            color: {
                dark: '#1a1a2e',
                light: '#ffffff',
            },
        });
    }

    return res.status(200).json({
        standId: stand._id.toString(),
        standName: stand.name,
        standNumber,
        standLogo,
        queueCount,
        order: latest
            ? {
                  id: latest._id.toString(),
                  orderNumber: latest.orderNumber,
                  status: latest.status,
                  isGift: latest.isGift,
                  createdAt: latest.createdAt,
                  items: latest.items.map((item) => ({
                      productName: item.productName,
                      quantity: item.quantity,
                      stationName: item.stationName,
                  })),
              }
            : null,
        qrCode,
        trackUrl,
    });
}

/**
 * Gate "evento iniziato" per le operazioni che hanno **solo** l'ordine
 * (avanzamento stati, cancellazioni, postazioni pronte).
 *
 * Queste funzioni non caricano l'evento, quindi il controllo richiede una
 * query: si carica solo `startDate` e solo per l'ordine da cui si sta
 * intervenendo. Se l'evento non c'è più non si blocca nulla: è un caso
 * limite che le funzioni stime già trattano a modo loro, e fallire chiuso
 * qui renderebbe gli ordini orfani immovibili.
 */
async function ensureOrderEventStarted(
    order: { eventId?: unknown } | null | undefined,
    res: Response
): Promise<boolean> {
    const eventId = order?.eventId;
    if (!eventId || !Types.ObjectId.isValid(eventId as string)) return true;
    const event = await EventModel.findById(eventId).select('startDate');
    if (!event) return true;
    return ensureEventStarted(event, res);
}

export async function createOrder(req: Request, res: Response) {    if (!req.user) {
        return res.status(401).json({ message: 'Authentication required' });
    }

    const { eventId, standId, customerId, customerName, items, paymentOnCreate, notes } = req.body;
    const isGift = req.body.isGift === true;
    // Incasso della parte reale (total − creditAmountUsed) sul terminale POS invece che in contanti.
    const isPos = req.body.isPos === true;

    if (!eventId || !isValidObjectId(eventId)) {
        return res.status(400).json({ message: 'Invalid or missing eventId' });
    }

    if (!standId || !isValidObjectId(standId)) {
        return res.status(400).json({ message: 'Invalid or missing standId' });
    }

    if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ message: 'At least one item is required' });
    }

    const event = await EventModel.findById(eventId);
    if (!event) {
        return res.status(404).json({ message: 'Event not found' });
    }

    // SEC-21 D2: lo stand deve appartenere all'evento e il chiamante deve avere un ruolo coerente
    // (oppure essere il cliente che ordina dal menu pubblico, con customerId forzato a sé stesso).
    const stand = await StandModel.findById(standId).select('eventIds');
    if (!stand) {
        return res.status(404).json({ message: 'Stand not found' });
    }
    if (!stand.eventIds.some((id) => id.toString() === eventId)) {
        return res.status(400).json({ message: 'Stand does not belong to this event' });
    }

    const assignments = await getUserAssignments(req.user.id);
    // Il dettaglio di un ordine specifico resta accessibile allo staff dello stand e, per necessità operativa,
    // allo staff evento (event-admin/event-cashier) dell'evento. I dati aggregati/report di stand sono invece
    // riservati allo stand-admin/cashier.
    const isStaff = await canAccessStand(assignments, standId, ['stand-admin', 'cashier'])
        || hasEventRole(assignments, eventId, ['event-admin', 'event-cashier']);
    if (!isStaff && customerId && customerId.toString() !== req.user.id) {
        return res.status(403).json({ message: 'Insufficient role' });
    }
    if (isGift && !isStaff) {
        return res.status(403).json({ message: 'Insufficient role' });
    }

    /* La cassa non si apre prima del via: un ordine creato fuori periodo
       finirebbe fuori dai report e non sarebbe riconciliabile. */
    if (!ensureEventStarted(event, res)) return;

    const session = await mongoose.startSession();

    try {
        session.startTransaction();

        const orderItems = [];
        let total = 0;

        for (const item of items) {
            const { eventProductId, stationId, quantity, notes: itemNotes } = item;

            if (!isValidObjectId(eventProductId)) {
                throw new Error(`Invalid eventProductId: ${eventProductId}`);
            }

            if (!isValidObjectId(stationId)) {
                throw new Error(`Invalid stationId: ${stationId}`);
            }

            if (!Number.isFinite(quantity) || quantity < 1) {
                throw new Error(`Invalid quantity: ${quantity}`);
            }

            const ep = await EventProductModel.findById(eventProductId).session(session);

            if (!ep) {
                throw new Error(`EventProduct not found: ${eventProductId}`);
            }

            if (ep.eventId.toString() !== eventId || ep.standId.toString() !== standId) {
                throw new Error('EventProduct does not match the event and stand');
            }

            if (!ep.stationIds.some((sId) => sId.toString() === stationId)) {
                throw new Error('Station is not associated with this product');
            }

            const product = await mongoose.model('Product').findById(ep.productId).session(session);

            if (!product) {
                throw new Error(`Product not found: ${ep.productId}`);
            }

            const station = await StationModel.findById(stationId).session(session);

            if (!station) {
                throw new Error(`Station not found: ${stationId}`);
            }

            const unitPrice = ep.priceOverride ?? product.price;
            const subtotal = unitPrice * quantity;
            total += subtotal;

            orderItems.push({
                eventProductId: ep._id,
                productId: ep.productId,
                productName: product.name,
                stationId: new Types.ObjectId(stationId),
                stationName: station.name,
                quantity,
                unitPrice,
                subtotal,
                ready: false,
                notes: itemNotes ?? null
            });
        }

        const effectiveCustomerId = isStaff && customerId ? customerId : req.user.id;
        const effectiveCustomerName = isStaff ? (customerName ?? null) : null;

        let appliedPromotion: {
            _id: Types.ObjectId;
            code: string;
            type: 'discount' | 'product';
            discountType: 'percent' | 'fixed' | null;
            discountAmount: number;
            freeUnits: number;
        } | null = null;

        const promotionCodeBody = req.body.promotionCode;
        if (typeof promotionCodeBody === 'string' && promotionCodeBody.trim() !== '') {
            if (isGift) {
                throw new PromotionError('Un ordine omaggio non può avere un coupon');
            }

            const promotion = await findActivePromotionByCode(promotionCodeBody, eventId, session);
            if (!promotion) {
                throw new PromotionError('Coupon non trovato per questo evento');
            }

            await validatePromotion(promotion, {
                eventId,
                standId,
                customerUserId: effectiveCustomerId,
                session
            });

            if (promotion.type === 'value') {
                throw new PromotionError('I buoni valore si riscattano sul portafoglio, non su un ordine');
            }

            const computation = computePromotionDiscount(promotion, orderItems);
            total = Math.round((total - computation.discountAmount) * 100) / 100;

            appliedPromotion = {
                _id: new Types.ObjectId(promotion._id.toString()),
                code: promotion.code,
                type: promotion.type,
                discountType: promotion.type === 'discount' ? (promotion.discountType ?? 'percent') : null,
                discountAmount: computation.discountAmount,
                freeUnits: computation.freeUnits
            };
        }

        let creditAmount = 0;
        let paymentTransactionId: Types.ObjectId | null = null;

        if (paymentOnCreate && !isGift) {
            if (typeof paymentOnCreate === 'object' && paymentOnCreate !== null) {
                creditAmount = Math.max(0, Math.min(Number(paymentOnCreate.creditAmount) || 0, total));
            } else {
                creditAmount = total;
            }

            if (
                appliedPromotion &&
                appliedPromotion.type === 'discount' &&
                appliedPromotion.discountType === 'percent' &&
                creditAmount > 0
            ) {
                throw new PromotionError('Impossibile applicare uno sconto percentuale a un pagamento in crediti');
            }

            if (!event.cashPaymentsEnabled && !event.unifiedCashierEnabled && creditAmount < total) {
                throw new Error('Cash payments are disabled for this event. Payment must be in full using event credits.');
            }

            if (creditAmount > 0) {
                const eventUser = await EventUserModel.findOne({
                    eventId,
                    userId: effectiveCustomerId
                }).session(session);

                if (!eventUser) {
                    const userId = new Types.ObjectId(req.user.id);
                    const platformAdminRole = await RoleModel.findOne({ slug: 'platform-admin', scope: 'platform' });
                    const eventCashierRole = await RoleModel.findOne({ slug: 'event-cashier', scope: 'event' });

                    const hasPlatformAdmin = platformAdminRole
                        ? !!(await UserRoleModel.findOne({ userId, roleId: platformAdminRole._id, isActive: true }).session(session))
                        : false;
                    const hasEventCashier = eventCashierRole
                        ? !!(await UserRoleModel.findOne({ userId, roleId: eventCashierRole._id, eventId, isActive: true }).session(session))
                        : false;
                    const hasStandRole = !!(await UserRoleModel.findOne({ userId, standId, isActive: true }).session(session));

                    if (!hasPlatformAdmin && !hasEventCashier && !hasStandRole) {
                        throw new Error('User is not linked to this event');
                    }
                } else {
                    if (!eventUser.isActive) {
                        throw new Error('User is not active for this event');
                    }

                    if (eventUser.balance < creditAmount) {
                        throw new Error('Insufficient event currency balance');
                    }

                    const txnResult = await createEventUserTransaction({
                        eventUserId: eventUser._id,
                        type: 'purchase',
                        direction: 'debit',
                        amount: creditAmount,
                        description: `Ordine #${orderItems.length} articoli presso lo stand`,
                        performedByUserId: req.user.id,
                        session
                    });

                    paymentTransactionId = txnResult.transaction._id as Types.ObjectId;
                }
            }
        }

        const orderNumber = await getNextOrderNumber(standId);
        const isPaidOnCreate = Boolean(paymentOnCreate) || isGift;

        const created = await OrderModel.create(
            [
                {
                    eventId,
                    standId,
                    orderNumber,
                    userId: req.user.id,
                    customerId: effectiveCustomerId,
                    customerName: effectiveCustomerName,
                    status: isPaidOnCreate ? 'confirmed' : 'pending',
                    isGift,
                    isPos: isPos && !isGift,
                    items: orderItems,
                    total: isGift ? 0 : total,
                    creditAmountUsed: isGift ? 0 : creditAmount,
                    paymentStatus: isPaidOnCreate ? 'paid' : 'unpaid',
                    promotionId: appliedPromotion?._id ?? null,
                    promotionCode: appliedPromotion?.code ?? null,
                    promotionType: appliedPromotion?.type ?? null,
                    promotionDiscountType: appliedPromotion?.discountType ?? null,
                    discountAmount: appliedPromotion?.discountAmount ?? 0,
                    freeUnits: appliedPromotion?.freeUnits ?? 0,
                    paidAt: isPaidOnCreate ? new Date() : null,
                    paymentTransactionId: isGift ? null : paymentTransactionId,
                    performedByUserId: isPaidOnCreate ? req.user.id : null,
                    notes: notes ?? null,
                    cancelledAt: null,
                    cancelReason: null
                }
            ],
            { session }
        );

        const order = created[0];

        if (!order) {
            throw new Error('Failed to create order');
        }

        if (appliedPromotion) {
            const usageEventUser = effectiveCustomerId
                ? await EventUserModel.findOne({ eventId, userId: effectiveCustomerId })
                    .select('_id')
                    .session(session)
                : null;

            const consumed = await consumePromotion(appliedPromotion._id, session);
            if (!consumed) {
                throw new PromotionError('Il coupon ha esaurito le presentazioni disponibili');
            }

            await PromotionUsageModel.create(
                [
                    {
                        promotionId: appliedPromotion._id,
                        code: appliedPromotion.code,
                        eventId,
                        orderId: order._id,
                        eventUserId: usageEventUser?._id ?? null,
                        type: appliedPromotion.type,
                        discountAmount: appliedPromotion.discountAmount,
                        freeUnits: appliedPromotion.freeUnits,
                        appliedBy: req.user.id
                    }
                ],
                { session }
            );
        }

        await session.commitTransaction();

        let qrDataUrl: string | null = null;
        try {
            const origin = req.headers.origin ?? `${req.protocol}://${req.headers.host}`;
            const receiptUrl = `${origin}/receipt/${order._id.toString()}`;
            qrDataUrl = await qrcode.toDataURL(receiptUrl, {
                width: 400,
                margin: 2,
                color: { dark: '#264137', light: '#ffffff' },
            });
        } catch { /* QR generation is optional */ }

        return res.status(201).json({
            item: toOrderResponse(order, qrDataUrl)
        });
    } catch (error) {
        await session.abortTransaction();

        if (error instanceof Error) {
            return res.status(400).json({ message: error.message });
        }

        throw error;
    } finally {
        await session.endSession();
    }
}

export async function updateOrderStatus(req: Request, res: Response) {
    const orderId = req.params.orderId;

    if (!isValidObjectId(orderId)) {
        return res.status(400).json({ message: 'Invalid order id' });
    }

    const { status } = req.body;

    if (!status) {
        return res.status(400).json({ message: 'Status is required' });
    }

    const validTransitions: Record<string, string[]> = {
        pending: ['confirmed', 'completed', 'cancelled'],
        confirmed: ['preparing', 'completed', 'cancelled'],
        preparing: ['ready'],
        ready: ['completed'],
        completed: [],
        cancelled: []
    };

    const order = await OrderModel.findById(orderId);

    if (!order) {
        return res.status(404).json({ message: 'Order not found' });
    }

    if (!req.user) {
        return res.status(401).json({ message: 'Authentication required' });
    }
    const assignments = await getUserAssignments(req.user.id);
    if (!await canAccessOrder(assignments, order, req.user.id, 'manage')) {
        return res.status(403).json({ message: 'Insufficient role' });
    }

    if (!await ensureOrderEventStarted(order, res)) return;

    const allowed = validTransitions[order.status];

    if (!allowed || !allowed.includes(status)) {
        return res.status(400).json({
            message: `Cannot transition from ${order.status} to ${status}`
        });
    }

    // When cashier marks order as ready, all items become ready
    if (status === 'ready') {
        for (const item of order.items) {
            item.ready = true;
        }
        order.readyAt = new Date();
    }

    // Skip to completed: mark all items ready and auto-pay if pending
    if (status === 'completed') {
        for (const item of order.items) {
            item.ready = true;
        }
        if (order.paymentStatus === 'unpaid') {
            order.paymentStatus = 'paid';
            order.paidAt = new Date();
            if (req.user?.id) order.performedByUserId = req.user.id as never;
        }
    }

    order.status = status;

    if (status === 'cancelled') {
        order.cancelledAt = new Date();
        order.cancelReason = req.body.reason ?? null;
    }

    await order.save();

    return res.status(200).json({
        item: toOrderResponse(order)
    });
}

export async function cancelOrder(req: Request, res: Response) {
    const orderId = req.params.orderId;

    if (!isValidObjectId(orderId)) {
        return res.status(400).json({ message: 'Invalid order id' });
    }

    const { reason } = req.body;

    const order = await OrderModel.findById(orderId);

    if (!order) {
        return res.status(404).json({ message: 'Order not found' });
    }

    if (!req.user) {
        return res.status(401).json({ message: 'Authentication required' });
    }
    const assignments = await getUserAssignments(req.user.id);
    if (!await canAccessOrder(assignments, order, req.user.id, 'manage')) {
        return res.status(403).json({ message: 'Insufficient role' });
    }

    if (!await ensureOrderEventStarted(order, res)) return;

    if (order.status === 'completed' || order.status === 'cancelled') {
        return res.status(400).json({
            message: `Cannot cancel an order with status ${order.status}`
        });
    }

    const session = await mongoose.startSession();

    try {
        session.startTransaction();

        order.status = 'cancelled';
        order.cancelledAt = new Date();
        order.cancelReason = reason ?? null;

        if (order.paymentStatus === 'paid') {
            if (order.creditAmountUsed > 0) {
                const eventUser = await EventUserModel.findOne({
                    eventId: order.eventId,
                    userId: order.customerId ?? order.userId
                }).session(session);

                if (eventUser) {
                    await createEventUserTransaction({
                        eventUserId: eventUser._id,
                        type: 'refund',
                        direction: 'credit',
                        amount: order.creditAmountUsed,
                        description: `Rimborso ordine annullato`,
                        performedByUserId: req.user?.id ?? null,
                        referenceType: 'order',
                        referenceId: order._id,
                        session
                    });
                }
            }

            order.paymentStatus = 'refunded';
        }

        await order.save({ session });
        await session.commitTransaction();

        return res.status(200).json({
            item: toOrderResponse(order)
        });
    } catch (error) {
        await session.abortTransaction();
        throw error;
    } finally {
        await session.endSession();
    }
}

export async function payOrder(req: Request, res: Response) {
    if (!req.user) {
        return res.status(401).json({ message: 'Authentication required' });
    }

    const orderId = req.params.orderId;

    if (!isValidObjectId(orderId)) {
        return res.status(400).json({ message: 'Invalid order id' });
    }

    const order = await OrderModel.findById(orderId);

    if (!order) {
        return res.status(404).json({ message: 'Order not found' });
    }

    const assignments = await getUserAssignments(req.user.id);
    if (!await canAccessOrder(assignments, order, req.user.id, 'pay')) {
        return res.status(403).json({ message: 'Insufficient role' });
    }

    if (order.paymentStatus !== 'unpaid') {
        return res.status(400).json({
            message: `Order payment status is already ${order.paymentStatus}`
        });
    }

    const payEvent = await EventModel.findById(order.eventId);
    if (!payEvent) {
        return res.status(404).json({ message: 'Event not found' });
    }

    /* Stesso blocco della creazione: incassare un ordine significa mettere in
       circolazione crediti, quindi vale la stessa regola di evento iniziato. */
    if (!ensureEventStarted(payEvent, res)) return;

    const creditAmount = Math.max(0, Math.min(
        req.body.creditAmount !== undefined ? Number(req.body.creditAmount) : order.total,
        order.total
    ));

    if (
        order.promotionType === 'discount' &&
        order.promotionDiscountType === 'percent' &&
        creditAmount > 0
    ) {
        return res.status(400).json({
            message: 'Impossibile applicare uno sconto percentuale a un pagamento in crediti'
        });
    }

    const useEventCredits = req.body.useEventCredits === true;

    if (useEventCredits) {
        const userId = new Types.ObjectId(req.user.id);
        // Verifica che l'utente abbia un ruolo che permette crediti amministrativi
        const platformAdminRole = await RoleModel.findOne({ slug: 'platform-admin', scope: 'platform' });
        const eventCashierRole = await RoleModel.findOne({ slug: 'event-cashier', scope: 'event' });

        const hasPlatformAdmin = platformAdminRole
            ? !!(await UserRoleModel.findOne({ userId, roleId: platformAdminRole._id, isActive: true }))
            : false;

        const hasEventCashier = eventCashierRole
            ? !!(await UserRoleModel.findOne({ userId, roleId: eventCashierRole._id, eventId: order.eventId, isActive: true }))
            : false;

        const hasStandRole = !!(await UserRoleModel.findOne({ userId, standId: order.standId, isActive: true }));

        if (!hasPlatformAdmin && !hasEventCashier && !hasStandRole) {
            return res.status(403).json({ message: 'You do not have permission to use event credits for this order' });
        }
    }

    if (!payEvent.cashPaymentsEnabled && !payEvent.unifiedCashierEnabled && creditAmount < order.total) {
        return res.status(400).json({ message: 'Cash payments are disabled for this event. Payment must be in full using event credits.' });
    }

    const session = await mongoose.startSession();

    try {
        session.startTransaction();

        let paymentTransactionId: Types.ObjectId | null = order.paymentTransactionId ?? null;

        if (creditAmount > 0) {
            if (useEventCredits) {
                // Crediti evento/amministratore — nessun check saldo, nessuna transazione EventUser
                // I crediti vengono comunque registrati in creditAmountUsed per i report
            } else {
                const customerId = order.customerId ?? order.userId;

                const eventUser = await EventUserModel.findOne({
                    eventId: order.eventId,
                    userId: customerId
                }).session(session);

                if (!eventUser) {
                    throw new Error('User is not linked to this event');
                }

                if (!eventUser.isActive) {
                    throw new Error('User is not active for this event');
                }

                if (eventUser.balance < creditAmount) {
                    throw new Error('Insufficient event currency balance');
                }

                const txnResult = await createEventUserTransaction({
                    eventUserId: eventUser._id,
                    type: 'purchase',
                    direction: 'debit',
                    amount: creditAmount,
                    description: `Pagamento ordine`,
                    performedByUserId: req.user.id,
                    referenceType: 'order',
                    referenceId: order._id,
                    session
                });

                paymentTransactionId = txnResult.transaction._id as Types.ObjectId;
            }
        }

        order.paymentStatus = 'paid';
        order.paidAt = new Date();
        order.creditAmountUsed = creditAmount;
        order.isPos = req.body.isPos === true;
        order.paymentTransactionId = paymentTransactionId;
        order.performedByUserId = new Types.ObjectId(req.user.id);

        await order.save({ session });
        await session.commitTransaction();

        return res.status(200).json({
            item: toOrderResponse(order)
        });
    } catch (error) {
        await session.abortTransaction();

        if (error instanceof EventUserTransactionError || error instanceof Error) {
            return res.status(400).json({ message: error.message });
        }

        throw error;
    } finally {
        await session.endSession();
    }
}

export async function markStationReady(req: Request, res: Response) {
    const orderId = req.params.orderId;
    const { stationId } = req.body;

    if (!isValidObjectId(orderId)) {
        return res.status(400).json({ message: 'Invalid order id' });
    }

    if (!isValidObjectId(stationId)) {
        return res.status(400).json({ message: 'Invalid station id' });
    }

    const order = await OrderModel.findById(orderId);

    if (!order) {
        return res.status(404).json({ message: 'Order not found' });
    }

    if (!req.user) {
        return res.status(401).json({ message: 'Authentication required' });
    }
    const assignments = await getUserAssignments(req.user.id);
    if (!await canAccessOrder(assignments, order, req.user.id, 'manage')) {
        return res.status(403).json({ message: 'Insufficient role' });
    }

    if (!await ensureOrderEventStarted(order, res)) return;

    if (order.status !== 'preparing') {
        return res.status(400).json({
            message: `Cannot mark items ready when order status is ${order.status}`
        });
    }

    let anyUpdated = false;
    for (const item of order.items) {
        if (item.stationId.toString() === stationId && !item.ready) {
            item.ready = true;
            anyUpdated = true;
        }
    }

    if (!anyUpdated) {
        return res.status(400).json({ message: 'No items to mark ready for this station' });
    }

    const allReady = order.items.every((item) => item.ready);

    if (allReady) {
        order.status = 'ready';
        order.readyAt = new Date();
    }

    await order.save();

    return res.status(200).json({
        item: toOrderResponse(order)
    });
}

export async function markItemReady(req: Request, res: Response) {
    const orderId = req.params.orderId;
    const { eventProductId } = req.body;

    if (!isValidObjectId(orderId)) {
        return res.status(400).json({ message: 'Invalid order id' });
    }

    if (!isValidObjectId(eventProductId)) {
        return res.status(400).json({ message: 'Invalid eventProductId' });
    }

    const order = await OrderModel.findById(orderId);

    if (!order) {
        return res.status(404).json({ message: 'Order not found' });
    }

    if (!req.user) {
        return res.status(401).json({ message: 'Authentication required' });
    }
    const assignments = await getUserAssignments(req.user.id);
    if (!await canAccessOrder(assignments, order, req.user.id, 'manage')) {
        return res.status(403).json({ message: 'Insufficient role' });
    }

    if (!await ensureOrderEventStarted(order, res)) return;

    if (order.status === 'ready' || order.status === 'completed' || order.status === 'cancelled') {
        return res.status(400).json({
            message: `Cannot mark item ready when order status is ${order.status}`
        });
    }

    let found = false;
    for (const item of order.items) {
        if (item.eventProductId.toString() === eventProductId && !item.ready) {
            item.ready = true;
            found = true;
            break;
        }
    }

    if (!found) {
        return res.status(400).json({ message: 'Item not found or already ready' });
    }

    const allReady = order.items.every((item) => item.ready);

    if (allReady) {
        order.status = 'ready';
        order.readyAt = new Date();
    }

    await order.save();

    return res.status(200).json({
        item: toOrderResponse(order)
    });
}

export async function cancelOrderItems(req: Request, res: Response) {
    const orderId = req.params.orderId;
    const { itemIds } = req.body;

    if (!isValidObjectId(orderId)) {
        return res.status(400).json({ message: 'Invalid order id' });
    }

    if (!Array.isArray(itemIds) || itemIds.length === 0) {
        return res.status(400).json({ message: 'itemIds array is required and must not be empty' });
    }

    for (const id of itemIds) {
        if (!isValidObjectId(id)) {
            return res.status(400).json({ message: `Invalid item id: ${id}` });
        }
    }

    const order = await OrderModel.findById(orderId);

    if (!order) {
        return res.status(404).json({ message: 'Order not found' });
    }

    if (!req.user) {
        return res.status(401).json({ message: 'Authentication required' });
    }
    const assignments = await getUserAssignments(req.user.id);
    if (!await canAccessOrder(assignments, order, req.user.id, 'manage')) {
        return res.status(403).json({ message: 'Insufficient role' });
    }

    if (!await ensureOrderEventStarted(order, res)) return;

    if (order.status === 'completed' || order.status === 'cancelled') {
        return res.status(400).json({
            message: `Cannot cancel items from an order with status ${order.status}`
        });
    }

    const itemIdSet = new Set(itemIds.map((id: string) => id.toString()));
    const removedItems = order.items.filter((item) => itemIdSet.has(item.eventProductId.toString()));

    if (removedItems.length === 0) {
        return res.status(400).json({ message: 'No matching items found to cancel' });
    }

    const remainingItems = order.items.filter((item) => !itemIdSet.has(item.eventProductId.toString()));

    if (remainingItems.length === 0) {
        return res.status(400).json({ message: 'Cannot cancel all items. Use cancelOrder to cancel the entire order.' });
    }

    const session = await mongoose.startSession();

    try {
        session.startTransaction();

        order.items.splice(0, order.items.length, ...remainingItems);
        order.total = remainingItems.reduce((sum, item) => sum + item.subtotal, 0);

        if (order.paymentStatus === 'paid' && order.creditAmountUsed > order.total) {
            const excessCredits = order.creditAmountUsed - order.total;

            const eventUser = await EventUserModel.findOne({
                eventId: order.eventId,
                userId: order.customerId ?? order.userId
            }).session(session);

            if (eventUser) {
                await createEventUserTransaction({
                    eventUserId: eventUser._id,
                    type: 'refund',
                    direction: 'credit',
                    amount: excessCredits,
                    description: `Rimborso per annullamento parziale ordine #${order.orderNumber}`,
                    performedByUserId: req.user?.id ?? null,
                    referenceType: 'order',
                    referenceId: order._id,
                    session
                });
            }

            order.creditAmountUsed = order.total;
        }

        const allReady = order.items.every((item) => item.ready);

        if (allReady && order.status !== 'ready') {
            order.status = 'ready';
            order.readyAt = new Date();
        }

        await order.save({ session });
        await session.commitTransaction();

        return res.status(200).json({
            item: toOrderResponse(order)
        });
    } catch (error) {
        await session.abortTransaction();

        if (error instanceof Error) {
            return res.status(400).json({ message: error.message });
        }

        throw error;
    } finally {
        await session.endSession();
    }
}

export async function deleteEventOrders(req: Request, res: Response) {
    const { eventId } = req.params;

    if (!isValidObjectId(eventId)) {
        return res.status(400).json({ message: 'Invalid event id' });
    }

    const userId = req.user!.id;

    const platformAdminRole = await RoleModel.findOne({ slug: 'platform-admin', scope: 'platform' });
    if (!platformAdminRole) {
        return res.status(500).json({ message: 'Platform admin role not found' });
    }

    const userRole = await UserRoleModel.findOne({
        userId: new Types.ObjectId(userId),
        roleId: platformAdminRole._id,
        isActive: true
    });

    if (!userRole) {
        return res.status(403).json({ message: 'Only platform administrators can delete event orders' });
    }

    const eventObjectId = new Types.ObjectId(eventId);

    const deleteResult = await OrderModel.deleteMany({ eventId: eventObjectId });

    const stands = await StandModel.find({ eventIds: eventObjectId }).select('_id');
    const standIds = stands.map((s) => s._id);

    if (standIds.length > 0) {
        await CounterModel.deleteMany({ standId: { $in: standIds } });
    }

    return res.status(200).json({
        message: `Deleted ${deleteResult.deletedCount} orders and reset counters for ${standIds.length} stands`
    });
}

export async function resetEventOrders(req: Request, res: Response) {
    const { eventId } = req.params;

    if (!isValidObjectId(eventId)) {
        return res.status(400).json({ message: 'Invalid event id' });
    }

    const userId = req.user!.id;

    const platformAdminRole = await RoleModel.findOne({ slug: 'platform-admin', scope: 'platform' });
    if (!platformAdminRole) {
        return res.status(500).json({ message: 'Platform admin role not found' });
    }

    const userRole = await UserRoleModel.findOne({
        userId: new Types.ObjectId(userId),
        roleId: platformAdminRole._id,
        isActive: true
    });

    if (!userRole) {
        return res.status(403).json({ message: 'Only platform administrators can reset event data' });
    }

    const eventObjectId = new Types.ObjectId(eventId);

    const session = await mongoose.startSession();

    try {
        session.startTransaction();

        const ordersRes = await OrderModel.deleteMany({ eventId: eventObjectId }).session(session);
        const txnRes = await EventUserTransactionModel.deleteMany({ eventId: eventObjectId }).session(session);
        const settlementRes = await StandSettlementModel.deleteMany({ eventId: eventObjectId }).session(session);
        const movementRes = await CashRegisterMovementModel.deleteMany({ eventId: eventObjectId }).session(session);
        const cashRegisterRes = await CashRegisterModel.deleteMany({ eventId: eventObjectId }).session(session);
        const promoUsageRes = await PromotionUsageModel.deleteMany({ eventId: eventObjectId }).session(session);
        await PromotionModel.updateMany(
            { eventId: eventObjectId },
            { $set: { usedCount: 0 } }
        ).session(session);
        const walletRes = await EventUserModel.updateMany(
            { eventId: eventObjectId },
            { $set: { balance: 0 } }
        ).session(session);
        await EventModel.updateOne({ _id: eventObjectId }, { $set: { cashRegisterResetAt: null } }).session(session);

        const stands = await StandModel.find({ eventIds: eventObjectId }).select('_id').session(session);
        const standIds = stands.map((s) => s._id);
        if (standIds.length > 0) {
            await CounterModel.deleteMany({ standId: { $in: standIds } }).session(session);
        }

        await session.commitTransaction();

        return res.status(200).json({
            message: `Reset completo: ${ordersRes.deletedCount} ordini, ${txnRes.deletedCount} transazioni, ${settlementRes.deletedCount} liquidazioni eliminati, ${promoUsageRes.deletedCount} utilizzi coupon e contatori coupon azzerati, ${movementRes.deletedCount} movimenti cassa e ${cashRegisterRes.deletedCount} casse eliminati, ${walletRes.modifiedCount} portafogli azzerati, contatori resettati per ${standIds.length} stand`
        });
    } catch (error) {
        await session.abortTransaction();
        throw error;
    } finally {
        await session.endSession();
    }
}

export async function deleteStandOrders(req: Request, res: Response) {
    if (!req.user) {
        return res.status(401).json({ message: 'Authentication required' });
    }

    const { standId } = req.params;

    if (!isValidObjectId(standId)) {
        return res.status(400).json({ message: 'Invalid stand id' });
    }

    const standObjectId = new Types.ObjectId(standId);
    const stand = await StandModel.findById(standObjectId).select('eventIds');
    if (!stand) {
        return res.status(404).json({ message: 'Stand not found' });
    }

    const assignments = await getUserAssignments(req.user.id);
    // Nota: mantenuto scope evento per coerenza con le operazioni ordini (decisione confermata: invariato).
    const canManageStand = hasStandRole(assignments, standId, ['stand-admin', 'cashier'])
        || (stand.eventIds ?? []).some((eventId) => hasEventRole(assignments, eventId.toString(), ['event-admin']))
        || hasPlatform(assignments);
    if (!canManageStand) {
        return res.status(403).json({ message: 'You do not have permission to delete orders for this stand' });
    }

    const deleteResult = await OrderModel.deleteMany({ standId: standObjectId });

    await CounterModel.findOneAndUpdate(
        { standId: standObjectId },
        { $set: { seq: 0 } }
    );

    return res.status(200).json({
        message: `Deleted ${deleteResult.deletedCount} orders and reset counter for stand`
    });
}

export async function resetOrderCounter(req: Request, res: Response) {
    if (!req.user) {
        return res.status(401).json({ message: 'Authentication required' });
    }

    const { standId } = req.body;

    if (!isValidObjectId(standId)) {
        return res.status(400).json({ message: 'Invalid stand id' });
    }

    const assignments = await getUserAssignments(req.user.id);
    // Invariato per conferma prodotto (operazione operativa, scope come prima).
    if (!await canAccessStand(assignments, standId, ['stand-admin', 'cashier'])) {
        return res.status(403).json({ message: 'Insufficient role' });
    }

    await CounterModel.findOneAndUpdate(
        { standId: new Types.ObjectId(standId) },
        { $set: { seq: 0 } },
        { upsert: true }
    );

    return res.status(200).json({ message: 'Counter reset to 0' });
}

export async function getEventReport(req: Request, res: Response) {
    const eventId = req.params.eventId;

    if (!isValidObjectId(eventId)) {
        return res.status(400).json({ message: 'Invalid event id' });
    }

    const userId = new Types.ObjectId(req.user!.id);

    const platformAdminRole = await RoleModel.findOne({ slug: 'platform-admin', scope: 'platform' });
    const eventAdminRole = await RoleModel.findOne({ slug: 'event-admin', scope: 'event' });
    const eventCashierRole = await RoleModel.findOne({ slug: 'event-cashier', scope: 'event' });

    const isPlatformAdmin = platformAdminRole
        ? !!(await UserRoleModel.findOne({ userId, roleId: platformAdminRole._id, isActive: true }))
        : false;

    const hasEventRole = (eventAdminRole || eventCashierRole)
        ? !!(await UserRoleModel.findOne({
            userId,
            roleId: { $in: [eventAdminRole?._id, eventCashierRole?._id].filter(Boolean) },
            eventId: new Types.ObjectId(eventId),
            isActive: true
        }))
        : false;

    if (!isPlatformAdmin && !hasEventRole) {
        return res.status(403).json({ message: 'Access denied. Requires event-admin or event-cashier role.' });
    }

    const event = await EventModel.findById(eventId).select('name unifiedCashierEnabled cashPaymentsEnabled currencyName currencySymbol exchangeRate');
    if (!event) {
        return res.status(404).json({ message: 'Event not found' });
    }

    const standIds = (await StandModel.find({ eventIds: new Types.ObjectId(eventId) }).select('_id name').lean());
    const standMap = new Map(standIds.map((s) => [s._id.toString(), s.name]));

    const matchFilter: Record<string, unknown> = { eventId: new Types.ObjectId(eventId) };

    if (req.query.startDate) {
        matchFilter.createdAt = { $gte: new Date(req.query.startDate as string) };
    }

    if (req.query.endDate) {
        const end = new Date(req.query.endDate as string);
        end.setHours(23, 59, 59, 999);
        matchFilter.createdAt = { ...((matchFilter.createdAt as object) || {}), $lte: end };
    }

    const productQuantities = await OrderModel.aggregate([
        { $match: { ...matchFilter, status: { $ne: 'cancelled' } } },
        { $unwind: '$items' },
        {
            $group: {
                _id: { standId: '$standId', productId: '$items.eventProductId', productName: '$items.productName' },
                quantity: { $sum: { $cond: [{ $eq: ['$isGift', true] }, 0, '$items.quantity'] } },
                giftQuantity: { $sum: { $cond: [{ $eq: ['$isGift', true] }, '$items.quantity', 0] } },
                revenue: { $sum: { $cond: [{ $eq: ['$isGift', true] }, 0, '$items.subtotal'] } }
            }
        },
        { $sort: { quantity: -1, '_id.productName': 1 } }
    ]);

    const aggregation = await OrderModel.aggregate([
        { $match: matchFilter },
        {
            $group: {
                _id: '$standId',
                totalOrders: { $sum: 1 },
                paidOrders: {
                    $sum: {
                        $cond: [
                            { $and: [{ $eq: ['$paymentStatus', 'paid'] }, { $ne: ['$isGift', true] }] },
                            1,
                            0
                        ]
                    }
                },
                giftOrders: {
                    $sum: {
                        $cond: [
                            { $and: [{ $eq: ['$isGift', true] }, { $ne: ['$status', 'cancelled'] }] },
                            1,
                            0
                        ]
                    }
                },
                totalRevenue: {
                    $sum: {
                        $cond: [{ $eq: ['$paymentStatus', 'paid'] }, '$total', 0]
                    }
                },
                creditRevenue: {
                    $sum: {
                        $cond: [{ $eq: ['$paymentStatus', 'paid'] }, '$creditAmountUsed', 0]
                    }
                },
                posRevenue: {
                    $sum: {
                        $cond: [
                            { $and: [{ $eq: ['$paymentStatus', 'paid'] }, { $ne: ['$isGift', true] }, { $eq: ['$isPos', true] }] },
                            { $subtract: ['$total', { $ifNull: ['$creditAmountUsed', 0] }] },
                            0
                        ]
                    }
                },
                posOrders: {
                    $sum: {
                        $cond: [
                            { $and: [{ $eq: ['$paymentStatus', 'paid'] }, { $ne: ['$isGift', true] }, { $eq: ['$isPos', true] }] },
                            1,
                            0
                        ]
                    }
                },
                discountAmount: {
                    $sum: {
                        $cond: [
                            { $and: [{ $eq: ['$paymentStatus', 'paid'] }, { $ne: ['$isGift', true] }] },
                            { $ifNull: ['$discountAmount', 0] },
                            0
                        ]
                    }
                },
                pendingOrders: {
                    $sum: {
                        $cond: [
                            { $and: [{ $ne: ['$paymentStatus', 'paid'] }, { $ne: ['$status', 'completed'] }, { $ne: ['$status', 'cancelled'] }] },
                            1,
                            0
                        ]
                    }
                },
                pendingAmount: {
                    $sum: {
                        $cond: [
                            { $and: [{ $ne: ['$paymentStatus', 'paid'] }, { $ne: ['$status', 'completed'] }, { $ne: ['$status', 'cancelled'] }] },
                            '$total',
                            0
                        ]
                    }
                },
                refundedAmount: {
                    $sum: {
                        $cond: [{ $eq: ['$paymentStatus', 'refunded'] }, '$total', 0]
                    }
                },
                cashPaymentOrders: {
                    $sum: {
                        $cond: [
                            { $and: [{ $eq: ['$paymentStatus', 'paid'] }, { $lt: ['$creditAmountUsed', '$total'] }] },
                            1,
                            0
                        ]
                    }
                },
                creditPaymentOrders: {
                    $sum: {
                        $cond: [
                            { $and: [{ $eq: ['$paymentStatus', 'paid'] }, { $ne: ['$isGift', true] }, { $eq: ['$creditAmountUsed', '$total'] }] },
                            1,
                            0
                        ]
                    }
                },
                mixedPaymentOrders: {
                    $sum: {
                        $cond: [
                            { $and: [{ $eq: ['$paymentStatus', 'paid'] }, { $gt: ['$creditAmountUsed', 0] }, { $lt: ['$creditAmountUsed', '$total'] }] },
                            1,
                            0
                        ]
                    }
                }
            }
        }
    ]);

    const stands = aggregation.map((row) => ({
        standId: row._id.toString(),
        standName: standMap.get(row._id.toString()) ?? 'Stand sconosciuto',
        totalOrders: row.totalOrders,
        paidOrders: row.paidOrders,
        giftOrders: row.giftOrders,
        totalRevenue: row.totalRevenue,
        // Gli incassi reali si dividono: contanti + POS (i crediti restano creditRevenue).
        posRevenue: row.posRevenue,
        cashRevenue: row.totalRevenue - row.creditRevenue - row.posRevenue,
        creditRevenue: row.creditRevenue,
        discountAmount: row.discountAmount,
        pendingOrders: row.pendingOrders,
        pendingAmount: row.pendingAmount,
        refundedAmount: row.refundedAmount,
        posOrders: row.posOrders,
        paymentMethods: {
            cash: row.cashPaymentOrders,
            credits: row.creditPaymentOrders,
            mixed: row.mixedPaymentOrders
        }
    }));

    const totals = stands.reduce((acc, s) => ({
        totalOrders: acc.totalOrders + s.totalOrders,
        paidOrders: acc.paidOrders + s.paidOrders,
        giftOrders: acc.giftOrders + s.giftOrders,
        totalRevenue: acc.totalRevenue + s.totalRevenue,
        posRevenue: acc.posRevenue + s.posRevenue,
        cashRevenue: acc.cashRevenue + s.cashRevenue,
        creditRevenue: acc.creditRevenue + s.creditRevenue,
        discountAmount: acc.discountAmount + s.discountAmount,
        pendingOrders: acc.pendingOrders + s.pendingOrders,
        pendingAmount: acc.pendingAmount + s.pendingAmount,
        refundedAmount: acc.refundedAmount + s.refundedAmount,
        posOrders: acc.posOrders + s.posOrders
    }), {
        totalOrders: 0,
        paidOrders: 0,
        giftOrders: 0,
        totalRevenue: 0,
        posRevenue: 0,
        cashRevenue: 0,
        creditRevenue: 0,
        discountAmount: 0,
        pendingOrders: 0,
        pendingAmount: 0,
        refundedAmount: 0,
        posOrders: 0
    });

    const couponOrderAgg = await OrderModel.aggregate([
        { $match: { ...matchFilter, status: { $ne: 'cancelled' }, promotionId: { $ne: null } } },
        {
            $group: {
                _id: '$promotionId',
                presentations: { $sum: 1 },
                discountAmount: { $sum: { $ifNull: ['$discountAmount', 0] } },
                freeUnits: { $sum: { $ifNull: ['$freeUnits', 0] } }
            }
        }
    ]);

    const couponValueAgg = await PromotionUsageModel.aggregate([
        { $match: { eventId: new Types.ObjectId(eventId), type: 'value' } },
        {
            $group: {
                _id: '$promotionId',
                presentations: { $sum: 1 },
                valueAmount: { $sum: { $ifNull: ['$valueAmount', 0] } }
            }
        }
    ]);

    const couponIds = [
        ...couponOrderAgg.map((row) => row._id.toString()),
        ...couponValueAgg.map((row) => row._id.toString())
    ].filter((id, index, arr) => id !== 'null' && arr.indexOf(id) === index);

    const promotions = couponIds.length > 0
        ? await PromotionModel.find({ _id: { $in: couponIds.map((id) => new Types.ObjectId(id)) } })
            .select('code title type')
            .lean()
        : [];
    const promotionMap = new Map(promotions.map((p) => [p._id.toString(), p]));

    const orderByPromotion = new Map(couponOrderAgg.map((row) => [
        row._id.toString(),
        { promotionId: row._id.toString(), presentations: row.presentations, discountAmount: row.discountAmount, freeUnits: row.freeUnits }
    ]));
    const valueByPromotion = new Map(couponValueAgg.map((row) => [
        row._id.toString(),
        { promotionId: row._id.toString(), presentations: row.presentations, valueAmount: row.valueAmount }
    ]));

    const byPromotion = [...new Set([...orderByPromotion.keys(), ...valueByPromotion.keys()])].map((id) => {
        const promo = promotionMap.get(id);
        const orderAgg = orderByPromotion.get(id);
        const valueAgg = valueByPromotion.get(id);

        return {
            promotionId: id,
            code: promo?.code ?? 'sconosciuto',
            title: promo?.title ?? null,
            type: promo?.type ?? (valueAgg ? 'value' : 'discount'),
            presentations: (orderAgg?.presentations ?? 0) + (valueAgg?.presentations ?? 0),
            discountAmount: orderAgg?.discountAmount ?? 0,
            freeUnits: orderAgg?.freeUnits ?? 0,
            valueAmount: valueAgg?.valueAmount ?? 0
        };
    });

    const coupons = {
        totalAppliedOrders: couponOrderAgg.reduce((sum, row) => sum + row.presentations, 0),
        totalDiscountAmount: couponOrderAgg.reduce((sum, row) => sum + row.discountAmount, 0),
        byPromotion
    };

    return res.status(200).json({
        eventId,
        eventName: event.name,
        unifiedCashierEnabled: event.unifiedCashierEnabled,
        cashPaymentsEnabled: event.cashPaymentsEnabled,
        currencyName: event.currencyName,
        currencySymbol: event.currencySymbol ?? null,
        exchangeRate: event.exchangeRate ?? 1,
        stands,
        totals,
        coupons,
        productQuantities: productQuantities.map((row) => ({
            standId: row._id.standId.toString(),
            standName: standMap.get(row._id.standId.toString()) ?? 'Stand sconosciuto',
            productId: row._id.productId.toString(),
            productName: row._id.productName,
            quantity: row.quantity,
            giftQuantity: row.giftQuantity,
            revenue: row.revenue
        }))
    });
}

export async function getStandReport(req: Request, res: Response) {
    if (!req.user) {
        return res.status(401).json({ message: 'Authentication required' });
    }

    const standId = req.params.standId;

    if (!isValidObjectId(standId)) {
        return res.status(400).json({ message: 'Invalid stand id' });
    }

    const assignments = await getUserAssignments(req.user.id);
    // Report stand-specifico: solo stand-admin/cashier assegnati a QUESTO stand (o platform-admin).
    // L'event-admin vede i fatturati dei vari stand nel report AGGREGATO dell'evento, non il dettaglio
    // per stand; per accedervi deve ricevere esplicitamente il ruolo stand-admin sullo stand.
    if (!await canAccessStand(assignments, standId, ['stand-admin', 'cashier'], { includeEventRoles: false })) {
        return res.status(403).json({ message: 'Insufficient role' });
    }

    const eventId = req.query.eventId as string | undefined;
    const stationId = req.query.stationId as string | undefined;

    const matchFilter: Record<string, unknown> = { standId: new Types.ObjectId(standId) };

    if (eventId && isValidObjectId(eventId)) {
        matchFilter.eventId = new Types.ObjectId(eventId);
    }

    const event = eventId && isValidObjectId(eventId)
        ? await EventModel.findById(eventId).select('currencyName currencySymbol exchangeRate').lean()
        : null;

    if (stationId && isValidObjectId(stationId)) {
        matchFilter['items.stationId'] = new Types.ObjectId(stationId);
    }

    if (req.query.startDate) {
        matchFilter.createdAt = { $gte: new Date(req.query.startDate as string) };
    }

    if (req.query.endDate) {
        const end = new Date(req.query.endDate as string);
        end.setHours(23, 59, 59, 999);
        matchFilter.createdAt = { ...((matchFilter.createdAt as object) || {}), $lte: end };
    }

    const [summary] = await OrderModel.aggregate([
        { $match: matchFilter },
        {
            $group: {
                _id: null,
                totalOrders: { $sum: 1 },
                giftOrders: {
                    $sum: {
                        $cond: [
                            { $and: [{ $eq: ['$isGift', true] }, { $ne: ['$status', 'cancelled'] }] },
                            1,
                            0
                        ]
                    }
                },
                totalRevenue: {
                    $sum: {
                        $cond: [
                            { $eq: ['$paymentStatus', 'paid'] },
                            '$total',
                            0
                        ]
                    }
                },
                totalCreditRevenue: {
                    $sum: {
                        $cond: [
                            { $eq: ['$paymentStatus', 'paid'] },
                            '$creditAmountUsed',
                            0
                        ]
                    }
                },
                posRevenue: {
                    $sum: {
                        $cond: [
                            { $and: [{ $eq: ['$paymentStatus', 'paid'] }, { $ne: ['$isGift', true] }, { $eq: ['$isPos', true] }] },
                            { $subtract: ['$total', { $ifNull: ['$creditAmountUsed', 0] }] },
                            0
                        ]
                    }
                },
                posOrders: {
                    $sum: {
                        $cond: [
                            { $and: [{ $eq: ['$paymentStatus', 'paid'] }, { $ne: ['$isGift', true] }, { $eq: ['$isPos', true] }] },
                            1,
                            0
                        ]
                    }
                },
                discountAmount: {
                    $sum: {
                        $cond: [
                            { $and: [{ $eq: ['$paymentStatus', 'paid'] }, { $ne: ['$isGift', true] }] },
                            { $ifNull: ['$discountAmount', 0] },
                            0
                        ]
                    }
                },
                totalRefunded: {
                    $sum: {
                        $cond: [
                            { $eq: ['$paymentStatus', 'refunded'] },
                            '$total',
                            0
                        ]
                    }
                }
            }
        }
    ]);

    const [giftItemsAgg] = await OrderModel.aggregate([
        { $match: { ...matchFilter, isGift: true, status: { $ne: 'cancelled' } } },
        { $unwind: '$items' },
        { $group: { _id: null, giftProducts: { $sum: '$items.quantity' } } }
    ]);

    const statusBreakdown = await OrderModel.aggregate([
        { $match: matchFilter },
        {
            $group: {
                _id: '$status',
                count: { $sum: 1 }
            }
        }
    ]);

    const productQuantities = await OrderModel.aggregate([
        { $match: { ...matchFilter, status: { $ne: 'cancelled' } } },
        { $unwind: '$items' },
        {
            $group: {
                _id: { productId: '$items.eventProductId', productName: '$items.productName' },
                quantity: { $sum: { $cond: [{ $eq: ['$isGift', true] }, 0, '$items.quantity'] } },
                giftQuantity: { $sum: { $cond: [{ $eq: ['$isGift', true] }, '$items.quantity', 0] } },
                revenue: { $sum: { $cond: [{ $eq: ['$isGift', true] }, 0, '$items.subtotal'] } }
            }
        },
        { $sort: { quantity: -1 } }
    ]);

    const orders = await OrderModel.find(matchFilter)
        .sort({ createdAt: -1 })
        .limit(200);

    const pendingOrders = await OrderModel.find({
        ...matchFilter,
        paymentStatus: { $ne: 'paid' },
        status: { $ne: 'completed' }
    })
        .sort({ createdAt: -1 })
        .limit(50);

    const couponStandAgg = await OrderModel.aggregate([
        { $match: { ...matchFilter, status: { $ne: 'cancelled' }, promotionId: { $ne: null } } },
        {
            $group: {
                _id: '$promotionId',
                presentations: { $sum: 1 },
                discountAmount: { $sum: { $ifNull: ['$discountAmount', 0] } },
                freeUnits: { $sum: { $ifNull: ['$freeUnits', 0] } }
            }
        }
    ]);

    const standPromotionIds = couponStandAgg.map((row) => row._id.toString()).filter((id, index, arr) => arr.indexOf(id) === index);
    const standPromotions = standPromotionIds.length > 0
        ? await PromotionModel.find({ _id: { $in: standPromotionIds.map((id) => new Types.ObjectId(id)) } })
            .select('code title type')
            .lean()
        : [];
    const standPromotionMap = new Map(standPromotions.map((p) => [p._id.toString(), p]));

    const coupons = {
        totalAppliedOrders: couponStandAgg.reduce((sum, row) => sum + row.presentations, 0),
        totalDiscountAmount: couponStandAgg.reduce((sum, row) => sum + row.discountAmount, 0),
        byPromotion: couponStandAgg.map((row) => {
            const promo = standPromotionMap.get(row._id.toString());
            return {
                promotionId: row._id.toString(),
                code: promo?.code ?? 'sconosciuto',
                title: promo?.title ?? null,
                type: promo?.type ?? 'discount',
                presentations: row.presentations,
                discountAmount: row.discountAmount,
                freeUnits: row.freeUnits,
                valueAmount: 0
            };
        })
    };

    return res.status(200).json({
        standId,
        eventId: eventId ?? null,
        currencyName: event?.currencyName ?? '€',
        currencySymbol: event?.currencySymbol ?? null,
        exchangeRate: event?.exchangeRate ?? 1,
        summary: {
            totalOrders: summary?.totalOrders ?? 0,
            giftOrders: summary?.giftOrders ?? 0,
            giftProducts: giftItemsAgg?.giftProducts ?? 0,
            totalRevenue: summary?.totalRevenue ?? 0,
            totalCreditRevenue: summary?.totalCreditRevenue ?? 0,
            // Incassi reali separati: solo contanti nel cassettone, POS sul terminale.
            posRevenue: summary?.posRevenue ?? 0,
            posOrders: summary?.posOrders ?? 0,
            cashRevenue:
                (summary?.totalRevenue ?? 0) - (summary?.totalCreditRevenue ?? 0) - (summary?.posRevenue ?? 0),
            totalExternalRevenue:
                (summary?.totalRevenue ?? 0) - (summary?.totalCreditRevenue ?? 0),
            totalRefunded: summary?.totalRefunded ?? 0,
            discountAmount: summary?.discountAmount ?? 0
        },
        coupons,
        statusBreakdown: statusBreakdown.map((s) => ({
            status: s._id,
            count: s.count
        })),
        productQuantities: productQuantities.map((row) => ({
            productId: row._id.productId.toString(),
            productName: row._id.productName,
            quantity: row.quantity,
            giftQuantity: row.giftQuantity,
            revenue: row.revenue
        })),
        orders: orders.map((o) => toOrderResponse(o)),
        pendingOrders: pendingOrders.map((o) => toOrderResponse(o))
    });
}
