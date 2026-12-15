import mongoose, { Types } from 'mongoose';

import { EventProductModel } from '../models/event-product.model';
import { EventUserModel } from '../models/event-user.model';
import { ProductModel } from '../models/product.model';
import {
    PromotionModel,
    PromotionUsageModel,
    type Promotion,
    type PromotionProductScope,
    type PromotionType
} from '../models/promotion.model';

export function normalizePromotionCode(code: string): string {
    return code.trim().toUpperCase();
}

/* Prodotti effettivi di un coupon 'product': la lista nuova vince, il campo
   singolo storico resta come fallback per i record scritti prima. */
export function effectivePromotionProductIds(promotion: {
    eventProductIds?: Types.ObjectId[] | null;
    eventProductId?: Types.ObjectId | null;
}): Types.ObjectId[] {
    if (promotion.eventProductIds?.length) return promotion.eventProductIds;
    return promotion.eventProductId ? [promotion.eventProductId] : [];
}

export function promotionProductScope(promotion: { productScope?: PromotionProductScope | null }): PromotionProductScope {
    return promotion.productScope ?? 'selected';
}

export class PromotionError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'PromotionError';
    }
}

export type PromotionValidationContext = {
    eventId: string | Types.ObjectId;
    standId?: string | Types.ObjectId | null;
    customerUserId?: string | Types.ObjectId | null;
    session?: mongoose.ClientSession;
};

function round2(value: number): number {
    return Math.round(value * 100) / 100;
}

export type PromotionValidationResult = {
    promotion: Promotion;
    type: Promotion['type'];
    // discount
    discountType?: 'percent' | 'fixed';
    discountValue?: number;
    // product
    eventProductId?: Types.ObjectId | null;
    eventProductIds?: Types.ObjectId[];
    productScope?: PromotionProductScope;
    productName?: string;
    productNames?: string[];
    formula?: { paid: number; total: number } | null;
    formulaMaxFree?: number | null;
    // value
    valueAmount?: number;
    remainingPresentations: number | null;
    remainingPerUser?: number | null;
};

export async function findActivePromotionByCode(
    code: string,
    eventId: string | Types.ObjectId,
    session?: mongoose.ClientSession
): Promise<Promotion | null> {
    return PromotionModel.findOne({ eventId, code: normalizePromotionCode(code) }).session(session ?? null);
}

export async function countPromotionUsagesByUser(
    promotionId: string | Types.ObjectId,
    eventUserId: string | Types.ObjectId,
    isValue: boolean,
    session?: mongoose.ClientSession
): Promise<number> {
    const filter: Record<string, unknown> = {
        promotionId: new Types.ObjectId(promotionId.toString()),
        eventUserId: new Types.ObjectId(eventUserId.toString())
    };
    if (isValue) {
        filter.type = 'value';
    } else {
        filter.type = { $ne: 'value' };
    }
    return PromotionUsageModel.countDocuments(filter).session(session ?? null);
}

export async function validatePromotion(
    promotion: Promotion,
    context: PromotionValidationContext
): Promise<PromotionValidationResult> {
    if (!promotion.isActive) {
        throw new PromotionError('Il coupon non è attivo');
    }

    if (promotion.expiresAt && promotion.expiresAt.getTime() < Date.now()) {
        throw new PromotionError('Il coupon è scaduto');
    }

    if (promotion.maxPresentations != null && promotion.usedCount >= promotion.maxPresentations) {
        throw new PromotionError('Il coupon ha esaurito le presentazioni disponibili');
    }

    const eventId = context.eventId.toString();

    if (promotion.eventId.toString() !== eventId) {
        throw new PromotionError('Il coupon non è valido per questo evento');
    }

    if (promotion.standId && context.standId && promotion.standId.toString() !== context.standId.toString()) {
        throw new PromotionError('Il coupon non è valido per questo stand');
    }

    const result: PromotionValidationResult = {
        promotion,
        type: promotion.type,
        remainingPresentations:
            promotion.maxPresentations != null
                ? Math.max(0, promotion.maxPresentations - promotion.usedCount)
                : null
    };

    if (promotion.type === 'discount') {
        result.discountType = promotion.discountType ?? 'percent';
        result.discountValue = promotion.discountValue ?? 0;
    }

    if (promotion.type === 'product') {
        const scope = promotionProductScope(promotion);
        const ids = scope === 'all' ? [] : effectivePromotionProductIds(promotion);
        result.productScope = scope;
        result.eventProductIds = ids;
        result.eventProductId = ids[0] ?? promotion.eventProductId ?? null;
        result.productNames = [];

        if (scope === 'selected' && ids.length > 0) {
            const eps = await EventProductModel.find({ _id: { $in: ids } })
                .select('productId eventId')
                .session(context.session ?? null)
                .lean();
            const byId = new Map(eps.map((ep) => [ep._id.toString(), ep]));
            if (eps.length !== ids.length || ids.some((id) => byId.get(id.toString())?.eventId.toString() !== eventId)) {
                throw new PromotionError('Un prodotto del coupon non appartiene a questo evento');
            }
            const products = await ProductModel.find({ _id: { $in: eps.map((ep) => ep.productId) } })
                .select('name')
                .session(context.session ?? null)
                .lean();
            const nameById = new Map(products.map((p) => [p._id.toString(), p.name]));
            result.productNames = ids.map((id) => nameById.get(byId.get(id.toString())!.productId.toString()) ?? 'Prodotto');
            if (ids.length === 1) result.productName = result.productNames[0]!;
        }

        result.formula = promotion.formula ?? null;
        result.formulaMaxFree = promotion.formulaMaxFree ?? null;
    }

    if (promotion.type === 'value') {
        result.valueAmount = promotion.valueAmount ?? 0;
    }

    if (promotion.perUserLimit != null && context.customerUserId) {
        const eventUser = await EventUserModel.findOne({
            eventId,
            userId: context.customerUserId
        }).session(context.session ?? null);

        if (eventUser) {
            const userUsages = await countPromotionUsagesByUser(
                promotion._id.toString(),
                eventUser._id,
                promotion.type === 'value',
                context.session
            );
            result.remainingPerUser = Math.max(0, promotion.perUserLimit - userUsages);

            if (promotion.perUserLimit - userUsages <= 0) {
                throw new PromotionError('Il cliente ha già utilizzato questo coupon');
            }
        }
    }

    return result;
}

export type OrderLineForPromotion = {
    eventProductId: Types.ObjectId;
    quantity: number;
    unitPrice: number;
    subtotal: number;
};

export type PromotionComputation = {
    discountAmount: number;
    freeUnits: number;
};

/**
 * Calcola lo sconto del coupon sul totale e, per i coupon dedicati a un
 * prodotto, riduce direttamente il subtotal delle righe coinvolte.
 *
 * - discount: percentuale sul totale o importo fisso (cappato al totale).
 * - product: pezzi gratuiti sui prodotti in ambito (uno o più selezionati, o
 *   tutti); con formula (es. 2x1, 3x2) ogni gruppo pieno **di quella singola
 *   riga** applica la formula e il resto si paga intero; `formulaMaxFree` cappa
 *   i pezzi gratuiti totali per presentazione. Con `paid: 0` (formula 0×n)
 *   ogni gruppo completo di n pezzi è interamente gratis.
 */
export function computePromotionDiscount(
    promotion: Promotion,
    lines: OrderLineForPromotion[]
): PromotionComputation {
    if (promotion.type === 'discount') {
        const total = lines.reduce((sum, line) => sum + line.subtotal, 0);
        const discountType = promotion.discountType ?? 'percent';
        const raw =
            discountType === 'percent'
                ? (total * (promotion.discountValue ?? 0)) / 100
                : promotion.discountValue ?? 0;

        return { discountAmount: round2(Math.min(raw, total)), freeUnits: 0 };
    }

    if (promotion.type === 'product') {
        const scope = promotionProductScope(promotion);
        const targetIds = new Set(effectivePromotionProductIds(promotion).map((id) => id.toString()));
        const matching = scope === 'all'
            ? lines
            : lines.filter((line) => targetIds.has(line.eventProductId.toString()));

        if (matching.length === 0) {
            throw new PromotionError(
                scope === 'all'
                    ? 'Questo coupon richiede un articolo'
                    : 'Questo coupon richiede uno dei prodotti dedicati'
            );
        }

        let totalFree = 0;
        let discount = 0;
        let remainingCap = promotion.formulaMaxFree ?? Number.POSITIVE_INFINITY;

        for (const line of matching) {
            const qty = line.quantity;

            let freeUnits: number;
            if (promotion.formula) {
                const groups = Math.floor(qty / promotion.formula.total);
                freeUnits = groups * (promotion.formula.total - promotion.formula.paid);
            } else {
                freeUnits = qty;
            }

            if (freeUnits >= remainingCap) {
                freeUnits = remainingCap;
            }
            if (remainingCap !== Number.POSITIVE_INFINITY) {
                remainingCap -= freeUnits;
            }

            freeUnits = Math.max(0, Math.min(freeUnits, qty));
            const freeDiscount = round2(line.unitPrice * freeUnits);

            totalFree += freeUnits;
            discount += freeDiscount;
            line.subtotal = round2(line.unitPrice * (qty - freeUnits));
        }

        return { discountAmount: discount, freeUnits: totalFree };
    }

    throw new PromotionError('Coupon di tipo non applicabile a un ordine');
}

/**
 * Consuma il coupon registrando un utilizzo (ordine o riscatto valore).
 * La presentazione NON viene restituita se l'ordine viene annullato.
 */
export async function consumePromotion(
    promotionId: string | Types.ObjectId,
    session: mongoose.ClientSession
) {
    const id = new Types.ObjectId(promotionId.toString());

    const result = await PromotionModel.updateOne(
        {
            _id: id,
            $expr: {
                $or: [
                    { $eq: [{ $ifNull: ['$maxPresentations', null] }, null] },
                    { $gt: ['$maxPresentations', '$usedCount'] }
                ]
            }
        },
        { $inc: { usedCount: 1 } }
    ).session(session);

    return result.modifiedCount === 1;
}

export function promotionTypeLabel(type: PromotionType): string {
    switch (type) {
        case 'discount':
            return 'Sconto';
        case 'product':
            return 'Prodotto gratis';
        case 'value':
            return 'Buono valore';
        default:
            return type;
    }
}

export function formulaLabel(formula: { paid: number; total: number } | null | undefined): string {
    if (!formula) {
        return 'regalo semplice';
    }
    return `${formula.total}x${formula.paid}`;
}