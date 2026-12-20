import type { Request, Response } from 'express';
import { Types } from 'mongoose';
import * as qrcode from 'qrcode';

import { DrawHistoryModel } from '../models/draw-history.model';
import { DrawTicketModel } from '../models/draw-ticket.model';
import { TicketDrawModel } from '../models/ticket-draw.model';

const MAX_CODES_PER_REQUEST = 5000;
const MAX_TICKETS_PAGE = 200;
const DRAW_ATTEMPTS = 5;

type DrawCounts = {
    total: number;
    inPlay: number;
    drawn: number;
    available: number;
    locked: number;
    availableAll: number;
};

const EMPTY_COUNTS: DrawCounts = {
    total: 0,
    inPlay: 0,
    drawn: 0,
    available: 0,
    locked: 0,
    availableAll: 0
};

function isValidObjectId(value: string | undefined): value is string {
    return value !== undefined && Types.ObjectId.isValid(value);
}

function escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeName(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const name = value.trim();
    return name ? name : null;
}

/* Uppercase + trim: i biglietti sono stringhe maiuscole e numeri. Un codice
 * vuoto o troppo lungo viene scartato, non troncato: troncare due biglietti
 * diversi li fonderebbe in uno solo. */
function normalizeCode(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const code = value.trim().toUpperCase();
    if (!code || code.length > 64) return null;
    return code;
}

function normalizeCodes(body: Record<string, unknown>): { codes: string[]; invalid: number } {
    const raw = Array.isArray(body.codes) ? body.codes : [body.code];
    const codes: string[] = [];
    const seen = new Set<string>();
    let invalid = 0;
    for (const item of raw) {
        if (codes.length >= MAX_CODES_PER_REQUEST) break;
        const code = normalizeCode(item);
        if (!code) {
            /* Le righe vuote di un file di testo non sono errori: si ignorano
             * senza sporcare il conteggio degli scartati. */
            if (typeof item === 'string' && item.trim() === '') continue;
            invalid += 1;
            continue;
        }
        if (seen.has(code)) {
            invalid += 1;
            continue;
        }
        seen.add(code);
        codes.push(code);
    }
    return { codes, invalid };
}

function parseDate(value: unknown): { ok: true; value: Date | null } | { ok: false } {
    if (value === null || value === undefined || value === '') {
        return { ok: true, value: null };
    }
    const date = value instanceof Date ? value : new Date(String(value));
    if (Number.isNaN(date.getTime())) return { ok: false };
    return { ok: true, value: date };
}

function toDrawResponse(draw: InstanceType<typeof TicketDrawModel>, counts: DrawCounts) {
    return {
        id: draw._id.toString(),
        name: draw.name,
        date: draw.date,
        isActive: draw.isActive,
        phase: draw.phase ?? 'draw',
        drawnTicketId: draw.drawnTicketId ? String(draw.drawnTicketId) : null,
        drawnTicketCode: draw.drawnTicketCode,
        drawnAt: draw.drawnAt,
        drawnScope: draw.drawnScope,
        drawnClaimedAt: draw.drawnClaimedAt,
        counts,
        createdAt: draw.createdAt
    };
}

function toHistoryResponse(entry: InstanceType<typeof DrawHistoryModel>) {
    return {
        id: entry._id.toString(),
        drawId: entry.drawId.toString(),
        ticketId: entry.ticketId ? String(entry.ticketId) : null,
        code: entry.code,
        scope: entry.scope,
        drawnAt: entry.drawnAt,
        claimedAt: entry.claimedAt
    };
}

function toTicketResponse(ticket: InstanceType<typeof DrawTicketModel>) {
    return {
        id: ticket._id.toString(),
        code: ticket.code,
        inPlay: ticket.inPlay,
        drawnAt: ticket.drawnAt,
        userLocked: ticket.userLocked,
        createdAt: ticket.createdAt
    };
}

/* Codici già vinti con l'estrazione "tra tutti": il cartoncino fisico ha già
 * ricevuto il suo premio, quindi non deve poter vincere in nessun'altra
 * estrazione. Il blocco vive sul biglietto (`userLocked`), il vincolo è sul
 * codice: un codice bloccato in QUALSIASI estrazione resta fuori da tutte.
 * L'array è corto per costruzione (un elemento per vincente), non per tiratura. */
async function getLockedCodes(): Promise<string[]> {
    return DrawTicketModel.distinct('code', { userLocked: true });
}

async function getDrawCounts(drawId: Types.ObjectId): Promise<DrawCounts> {
    const lockedCodes = await getLockedCodes();
    const [counts] = await DrawTicketModel.aggregate<DrawCounts>([
        { $match: { drawId } },
        {
            $group: {
                _id: null,
                total: { $sum: 1 },
                inPlay: { $sum: { $cond: ['$inPlay', 1, 0] } },
                drawn: { $sum: { $cond: [{ $ne: ['$drawnAt', null] }, 1, 0] } },
                available: {
                    $sum: {
                        $cond: [{ $and: ['$inPlay', { $eq: ['$drawnAt', null] }] }, 1, 0]
                    }
                },
                /* Bloccati = vincenti "tra tutti": non tornano in gioco nemmeno
                 * dopo un azzeramento, quindi non sono estraibili di nuovo. */
                locked: { $sum: { $cond: ['$userLocked', 1, 0] } },
                availableAll: {
                    $sum: {
                        $cond: [
                            {
                                $and: [
                                    { $eq: ['$drawnAt', null] },
                                    { $ne: ['$userLocked', true] },
                                    { $not: [{ $in: ['$code', lockedCodes] }] }
                                ]
                            },
                            1,
                            0
                        ]
                    }
                }
            }
        }
    ]);
    if (!counts) return { ...EMPTY_COUNTS };
    return {
        total: counts.total ?? 0,
        inPlay: counts.inPlay ?? 0,
        drawn: counts.drawn ?? 0,
        available: counts.available ?? 0,
        locked: counts.locked ?? 0,
        availableAll: counts.availableAll ?? 0
    };
}

async function findDrawOrRespond(drawId: string | undefined, res: Response) {
    if (!isValidObjectId(drawId)) {
        res.status(400).json({ message: 'Invalid draw id' });
        return null;
    }
    const draw = await TicketDrawModel.findById(drawId);
    if (!draw) {
        res.status(404).json({ message: 'Estrazione non trovata' });
        return null;
    }
    return draw;
}

async function findTicketOrRespond(drawId: string, ticketId: string | undefined, res: Response) {
    if (!isValidObjectId(ticketId)) {
        res.status(400).json({ message: 'Invalid ticket id' });
        return null;
    }
    const ticket = await DrawTicketModel.findOne({ _id: ticketId, drawId });
    if (!ticket) {
        res.status(404).json({ message: 'Biglietto non trovato' });
        return null;
    }
    return ticket;
}

/* ── Estrazioni ─────────────────────────────────────────────────────────── */

export async function listDraws(_req: Request, res: Response) {
    const draws = await TicketDrawModel.find().sort({ createdAt: -1 });
    const lockedCodes = await getLockedCodes();
    const stats = await DrawTicketModel.aggregate<{
        _id: Types.ObjectId;
        total: number;
        inPlay: number;
        drawn: number;
        available: number;
        locked: number;
        availableAll: number;
    }>([
        {
            $group: {
                _id: '$drawId',
                total: { $sum: 1 },
                inPlay: { $sum: { $cond: ['$inPlay', 1, 0] } },
                drawn: { $sum: { $cond: [{ $ne: ['$drawnAt', null] }, 1, 0] } },
                available: {
                    $sum: {
                        $cond: [{ $and: ['$inPlay', { $eq: ['$drawnAt', null] }] }, 1, 0]
                    }
                },
                locked: { $sum: { $cond: ['$userLocked', 1, 0] } },
                availableAll: {
                    $sum: {
                        $cond: [
                            {
                                $and: [
                                    { $eq: ['$drawnAt', null] },
                                    { $ne: ['$userLocked', true] },
                                    { $not: [{ $in: ['$code', lockedCodes] }] }
                                ]
                            },
                            1,
                            0
                        ]
                    }
                }
            }
        }
    ]);
    const byDraw = new Map(stats.map((s) => [String(s._id), s]));
    const items = draws.map((draw) => {
        const s = byDraw.get(draw._id.toString());
        return toDrawResponse(draw, s
            ? {
                total: s.total,
                inPlay: s.inPlay,
                drawn: s.drawn,
                available: s.available,
                locked: s.locked,
                availableAll: s.availableAll
            }
            : { ...EMPTY_COUNTS });
    });
    return res.status(200).json({ items });
}

export async function getActiveDraw(_req: Request, res: Response) {
    const draw = await TicketDrawModel.findOne({ isActive: true }).sort({ updatedAt: -1 });
    if (!draw) return res.status(200).json({ item: null });
    const counts = await getDrawCounts(draw._id);
    /* Premio già ritirato: il codice non viene più presentato al pubblico
     * (chi lo cercava ha già ricevuto il premio). Lo snapshot resta
     * nell'estrazione e nel pannello admin; qui esce solo `drawnClaimed`,
     * così le pagine pubbliche possono dirlo senza mostrare il codice. */
    const claimed = Boolean(draw.drawnClaimedAt);
    const phase = (draw.phase === 'registration') ? 'registration' : 'draw';
    return res.status(200).json({
        item: {
            id: draw._id.toString(),
            name: draw.name,
            date: draw.date,
            phase,
            drawnTicketCode: claimed ? null : draw.drawnTicketCode,
            drawnAt: claimed ? null : draw.drawnAt,
            drawnScope: claimed ? null : draw.drawnScope,
            drawnClaimed: claimed,
            counts
        }
    });
}

export async function createDraw(req: Request, res: Response) {
    const name = normalizeName(req.body.name);
    if (!name) {
        return res.status(400).json({ message: 'Il nome dell\'estrazione è obbligatorio' });
    }
    const parsedDate = parseDate(req.body.date);
    if (!parsedDate.ok) {
        return res.status(400).json({ message: 'Data non valida' });
    }
    const draw = await TicketDrawModel.create({
        name,
        date: parsedDate.value,
        isActive: false
    });
    return res.status(201).json({ item: toDrawResponse(draw, { ...EMPTY_COUNTS }) });
}

export async function updateDraw(req: Request, res: Response) {
    const draw = await findDrawOrRespond(req.params.drawId, res);
    if (!draw) return;

    if ('name' in req.body) {
        const name = normalizeName(req.body.name);
        if (!name) {
            return res.status(400).json({ message: 'Il nome dell\'estrazione è obbligatorio' });
        }
        draw.name = name;
    }
    if ('date' in req.body) {
        const parsedDate = parseDate(req.body.date);
        if (!parsedDate.ok) {
            return res.status(400).json({ message: 'Data non valida' });
        }
        draw.date = parsedDate.value;
    }
    if (req.body.phase === 'registration' || req.body.phase === 'draw') {
        draw.phase = req.body.phase;
    }
    if (typeof req.body.isActive === 'boolean') {
        if (req.body.isActive) {
            await TicketDrawModel.updateMany(
                { _id: { $ne: draw._id } },
                { isActive: false }
            );
        }
        draw.isActive = req.body.isActive;
    }
    await draw.save();
    const counts = await getDrawCounts(draw._id);
    return res.status(200).json({ item: toDrawResponse(draw, counts) });
}

export async function deleteDraw(req: Request, res: Response) {
    if (!isValidObjectId(req.params.drawId)) {
        return res.status(400).json({ message: 'Invalid draw id' });
    }
    const draw = await TicketDrawModel.findByIdAndDelete(req.params.drawId);
    if (!draw) {
        return res.status(404).json({ message: 'Estrazione non trovata' });
    }
    await DrawTicketModel.deleteMany({ drawId: draw._id });
    await DrawHistoryModel.deleteMany({ drawId: draw._id });
    return res.status(204).send();
}

/* ── Biglietti ──────────────────────────────────────────────────────────── */

export async function listTickets(req: Request, res: Response) {
    const draw = await findDrawOrRespond(req.params.drawId, res);
    if (!draw) return;

    const filter: Record<string, unknown> = { drawId: draw._id };
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    if (search) {
        filter.code = { $regex: escapeRegex(search.toUpperCase()), $options: 'i' };
    }
    if (req.query.inPlay === 'true') filter.inPlay = true;
    if (req.query.inPlay === 'false') filter.inPlay = false;
    if (req.query.drawn === 'true') filter.drawnAt = { $ne: null };
    if (req.query.drawn === 'false') filter.drawnAt = null;

    const requestedPage = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(
        MAX_TICKETS_PAGE,
        Math.max(1, Number(req.query.limit) || 50)
    );
    const filteredTotal = await DrawTicketModel.countDocuments(filter);
    const totalPages = Math.max(1, Math.ceil(filteredTotal / limit));
    const page = Math.min(requestedPage, totalPages);

    const items = await DrawTicketModel.find(filter)
        .sort({ createdAt: 1, _id: 1 })
        .skip((page - 1) * limit)
        .limit(limit);

    const counts = await getDrawCounts(draw._id);

    return res.status(200).json({
        items: items.map(toTicketResponse),
        page,
        limit,
        filteredTotal,
        totalPages,
        counts
    });
}

export async function createTickets(req: Request, res: Response) {
    const draw = await findDrawOrRespond(req.params.drawId, res);
    if (!draw) return;

    const { codes, invalid } = normalizeCodes(req.body ?? {});
    if (codes.length === 0) {
        return res.status(400).json({ message: 'Inserisci almeno un biglietto valido' });
    }
    /* Default NON in gioco: con la registrazione del visitatore l'import non
     * deve ammettere tutti al sorteggio. L'admin puo' chiedere `inPlay: true`
     * per l'uso senza registrazione (checkbox "Metti subito in gioco"). */
    const inPlay = typeof req.body.inPlay === 'boolean' ? req.body.inPlay : false;

    /* bulkWrite con upsert: i codici già presenti restano intatti (un
     * biglietto già estratto non torna disponibile solo perché lo si
     * reimporta). Il conteggio creati/scartati è calcolato sugli upsert. */
    const result = await DrawTicketModel.bulkWrite(
        codes.map((code) => ({
            updateOne: {
                filter: { drawId: draw._id, code },
                update: { $setOnInsert: { drawId: draw._id, code, inPlay, drawnAt: null } },
                upsert: true
            }
        })),
        { ordered: false }
    );
    const created = result.upsertedCount;
    return res.status(201).json({
        created,
        skipped: codes.length - created + invalid,
        total: codes.length + invalid
    });
}

export async function bulkSetInPlay(req: Request, res: Response) {
    const draw = await findDrawOrRespond(req.params.drawId, res);
    if (!draw) return;

    /* `all: true` = tutta la tiratura dell'estrazione, non solo gli id
     * selezionati nella pagina corrente dell'admin (che ne mostra 50 alla
     * volta): il pannello lo usa per "Metti in gioco tutti". */
    const all = req.body?.all === true;
    const ids = Array.isArray(req.body.ids) ? req.body.ids : [];
    const validIds = ids.filter((id: unknown): id is string => typeof id === 'string' && Types.ObjectId.isValid(id));
    if (!all && validIds.length === 0) {
        return res.status(400).json({ message: 'Seleziona almeno un biglietto' });
    }
    if (typeof req.body.inPlay !== 'boolean') {
        return res.status(400).json({ message: 'Valore "in gioco" mancante' });
    }
    const result = await DrawTicketModel.updateMany(
        all ? { drawId: draw._id } : { drawId: draw._id, _id: { $in: validIds } },
        req.body.inPlay
            ? { inPlay: true, userLocked: false }
            : { inPlay: false }
    );
    return res.status(200).json({ updated: result.modifiedCount });
}

export async function updateTicket(req: Request, res: Response) {
    const draw = await findDrawOrRespond(req.params.drawId, res);
    if (!draw) return;
    const ticket = await findTicketOrRespond(draw._id.toString(), req.params.ticketId, res);
    if (!ticket) return;

    if ('code' in req.body) {
        const code = normalizeCode(req.body.code);
        if (!code) {
            return res.status(400).json({ message: 'Codice biglietto non valido' });
        }
        if (code !== ticket.code) {
            const exists = await DrawTicketModel.exists({
                drawId: draw._id,
                code,
                _id: { $ne: ticket._id }
            });
            if (exists) {
                return res.status(409).json({ message: 'Biglietto già presente in questa estrazione' });
            }
            ticket.code = code;
        }
    }
    if (typeof req.body.inPlay === 'boolean') {
        ticket.inPlay = req.body.inPlay;
        /* "Metti in gioco" in admin e' la riammissione del biglietto
         * bloccato: e' l'unico modo per azzerare `userLocked`. */
        if (req.body.inPlay) ticket.userLocked = false;
    }
    await ticket.save();
    return res.status(200).json({ item: toTicketResponse(ticket) });
}

/* Se tra i biglietti eliminati c'è quello mostrato come snapshot, lo
 * snapshot va svuotato: altrimenti slideshow e pagina pubblica
 * continuerebbero a mostrare un codice che non esiste più. */
async function clearSnapshotIfDrawnDeleted(
    draw: InstanceType<typeof TicketDrawModel>,
    deletedIds: string[]
) {
    if (draw.drawnTicketId && deletedIds.includes(String(draw.drawnTicketId))) {
        draw.drawnTicketId = null;
        draw.drawnTicketCode = null;
        draw.drawnAt = null;
        draw.drawnScope = null;
        draw.drawnClaimedAt = null;
        await draw.save();
    }
}

export async function deleteTicket(req: Request, res: Response) {
    const draw = await findDrawOrRespond(req.params.drawId, res);
    if (!draw) return;
    if (!isValidObjectId(req.params.ticketId)) {
        return res.status(400).json({ message: 'Invalid ticket id' });
    }
    const ticket = await DrawTicketModel.findOneAndDelete({
        _id: req.params.ticketId,
        drawId: draw._id
    });
    if (!ticket) {
        return res.status(404).json({ message: 'Biglietto non trovato' });
    }
    await clearSnapshotIfDrawnDeleted(draw, [String(ticket._id)]);
    return res.status(204).send();
}

/* Eliminazione in blocco dei biglietti selezionati in admin. La selezione
 * è per-id (la pagina ne mostra 50 alla volta): gli id di altre estrazioni
 * o non validi sono ignorati dal filtro, non sono errori. Lo storico NON
 * viene toccato: i codici eliminati dalla tiratura restano registrati come
 * già estratti. */
export async function bulkDeleteTickets(req: Request, res: Response) {
    const draw = await findDrawOrRespond(req.params.drawId, res);
    if (!draw) return;

    const ids = Array.isArray(req.body.ids) ? req.body.ids : [];
    const validIds = ids.filter((id: unknown): id is string => typeof id === 'string' && Types.ObjectId.isValid(id));
    if (validIds.length === 0) {
        return res.status(400).json({ message: 'Seleziona almeno un biglietto' });
    }
    const result = await DrawTicketModel.deleteMany({ drawId: draw._id, _id: { $in: validIds } });
    await clearSnapshotIfDrawnDeleted(draw, validIds);
    return res.status(200).json({ deleted: result.deletedCount });
}

/* Eliminazione di TUTTA la tiratura di un'estrazione, a prescindere da
 * ricerca e filtri attivi in admin. Lo snapshot viene svuotato (il biglietto
 * mostrato è tra quelli eliminati) e lo storico resta, come sopra. */
export async function deleteAllTickets(req: Request, res: Response) {
    const draw = await findDrawOrRespond(req.params.drawId, res);
    if (!draw) return;

    const result = await DrawTicketModel.deleteMany({ drawId: draw._id });
    draw.drawnTicketId = null;
    draw.drawnTicketCode = null;
    draw.drawnAt = null;
    draw.drawnScope = null;
    draw.drawnClaimedAt = null;
    await draw.save();
    return res.status(200).json({ deleted: result.deletedCount });
}

/* ── Estrazione e azzeramento ───────────────────────────────────────────── */

export async function extractTicket(req: Request, res: Response) {
    const draw = await findDrawOrRespond(req.params.drawId, res);
    if (!draw) return;

    /* `scope: 'all'` pesca anche fra i biglietti non in gioco: il vincente
     * viene tolto dal gioco e bloccato (`userLocked`), cosi' nessun visitatore
     * puo' rimetterlo in gioco. Il default resta `inPlay` per compatibilita'. */
    const scope: 'inPlay' | 'all' = req.body?.scope === 'all' ? 'all' : 'inPlay';
    const lockedCodes = await getLockedCodes();

    const now = new Date();
    for (let attempt = 0; attempt < DRAW_ATTEMPTS; attempt += 1) {
        const filter: Record<string, unknown> = {
            drawId: draw._id,
            drawnAt: null,
            /* `resetDraw` azzera `drawnAt` ma NON `userLocked`: senza questo
             * filtro il vincente "tra tutti" tornerebbe nel sorteggio dopo un
             * azzeramento (era il caso reale). */
            userLocked: { $ne: true }
        };
        if (scope === 'inPlay') filter.inPlay = true;
        /* Blocco per codice: un biglietto gia' vincente "tra tutti" in un'altra
         * estrazione non partecipa, nemmeno se lo si e' reimportato qui. */
        if (lockedCodes.length > 0) filter.code = { $nin: lockedCodes };

        const count = await DrawTicketModel.countDocuments(filter);
        if (count === 0) {
            const lockedHere = await DrawTicketModel.exists({
                drawId: draw._id,
                userLocked: true
            });
            return res.status(400).json({
                code: 'no_tickets',
                message:
                    scope === 'all'
                        ? `Nessun biglietto disponibile da estrarre.${
                              lockedHere
                                  ? ' I biglietti già vinti con l\'estrazione «tra tutti» restano riservati.'
                                  : ''
                          }`
                        : 'Nessun biglietto in gioco da estrarre'
            });
        }
        const offset = Math.floor(Math.random() * count);
        const candidate = await DrawTicketModel.findOne(filter)
            .skip(offset)
            .select('_id code');
        if (!candidate) continue;

        /* findOneAndUpdate con drawnAt: null evita che due estrazioni
         * concorrenti assegnino lo stesso biglietto. */
        const updated = await DrawTicketModel.findOneAndUpdate(
            { _id: candidate._id, drawnAt: null },
            scope === 'all'
                ? { drawnAt: now, inPlay: false, userLocked: true }
                : { drawnAt: now },
            { new: true }
        );
        if (!updated) continue;

        draw.drawnTicketId = updated._id;
        draw.drawnTicketCode = updated.code;
        draw.drawnAt = now;
        draw.drawnScope = scope;
        draw.drawnClaimedAt = null;
        await draw.save();

        /* Lo storico nasce con l'estrazione ed è indipendente dallo
         * snapshot: sopravvive ad azzeramenti ed eliminazioni del biglietto. */
        await DrawHistoryModel.create({
            drawId: draw._id,
            ticketId: updated._id,
            code: updated.code,
            scope,
            drawnAt: now,
            claimedAt: null
        });

        const counts = await getDrawCounts(draw._id);
        return res.status(200).json({
            item: toDrawResponse(draw, counts),
            ticket: { id: updated._id.toString(), code: updated.code }
        });
    }

    return res.status(409).json({ message: 'Estrazione in corso, riprova' });
}

/* Il premio dell'ultimo biglietto estratto è stato ritirato (il visitatore
 * si è presentato col cartoncino): da qui in poi le pagine pubbliche non
 * mostrano più il codice. Lo snapshot resta nel pannello admin. Idempotente:
 * una seconda chiamata non sposta la data del ritiro. */
export async function claimDrawnTicket(req: Request, res: Response) {
    const draw = await findDrawOrRespond(req.params.drawId, res);
    if (!draw) return;

    if (!draw.drawnTicketId) {
        return res.status(400).json({
            code: 'no_drawn_ticket',
            message: 'Nessun biglietto estratto da segnare come ritirato'
        });
    }
    if (!draw.drawnClaimedAt) {
        const now = new Date();
        draw.drawnClaimedAt = now;
        await draw.save();
        /* Stesso istante sullo storico: è l'esito della riga appena scritta
         * dall'estrazione. Le estrazioni fatte prima dello storico non hanno
         * una riga e semplicemente non vengono aggiornate. */
        await DrawHistoryModel.findOneAndUpdate(
            { drawId: draw._id, ticketId: draw.drawnTicketId, claimedAt: null },
            { claimedAt: now },
            { sort: { drawnAt: -1 } }
        );
    }

    const counts = await getDrawCounts(draw._id);
    return res.status(200).json({ item: toDrawResponse(draw, counts) });
}

/* Storico delle estrazioni di una draw, dalla più recente alla più vecchia.
 * Solo admin: qui ci sono anche i codici dei premi già ritirati. */
export async function listDrawHistory(req: Request, res: Response) {
    const draw = await findDrawOrRespond(req.params.drawId, res);
    if (!draw) return;

    const limit = Math.min(
        MAX_TICKETS_PAGE,
        Math.max(1, Number(req.query.limit) || 100)
    );
    const items = await DrawHistoryModel.find({ drawId: draw._id })
        .sort({ drawnAt: -1, _id: -1 })
        .limit(limit);
    return res.status(200).json({ items: items.map(toHistoryResponse) });
}

/* Registrazione pubblica del biglietto: ammette al sorteggio un codice gia'
 * importato nell'estrazione attiva. Non crea biglietti e non lega identita':
 * registrare il codice altrui ammette il *suo* biglietto, non da' vantaggio. */
export async function registerTicket(req: Request, res: Response) {
    const code = normalizeCode(req.body?.code);
    if (!code) {
        return res.status(400).json({
            code: 'invalid_code',
            message: 'Inserisci un codice biglietto valido.'
        });
    }

    const draw = await TicketDrawModel.findOne({ isActive: true }).sort({ updatedAt: -1 });
    if (!draw) {
        return res.status(404).json({
            code: 'no_active_draw',
            message: 'Nessuna lotteria attiva al momento.'
        });
    }
    /* Fase 2 (estrazione): le registrazioni sono chiuse. Il default e' 'draw'
     * per compatibilita' con estrazioni esistenti senza il campo phase. */
    if ((draw.phase ?? 'draw') !== 'registration') {
        return res.status(409).json({
            code: 'registration_closed',
            message: 'Le registrazioni sono chiuse: l\'estrazione è in corso o già avvenuta.'
        });
    }

    const ticket = await DrawTicketModel.findOne({ drawId: draw._id, code });
    if (!ticket) {
        return res.status(404).json({
            code: 'not_found',
            message: 'Codice non trovato. Controlla il numero del biglietto.'
        });
    }
    if (ticket.drawnAt) {
        return res.status(409).json({
            code: 'drawn',
            message: 'Questo biglietto risulta gia\' estratto.'
        });
    }
    if (ticket.userLocked) {
        return res.status(409).json({
            code: 'locked',
            message: 'Biglietto riservato all\'organizzazione: rivolgiti allo stand.'
        });
    }
    /* Blocco globale per codice: se il biglietto ha gia' vinto "tra tutti" in
     * un'altra estrazione, non va ammesso nemmeno qui, altrimenti la pagina
     * pubblica prometterebbe un sorteggio a cui non partecipera' mai. */
    const lockedElsewhere = await DrawTicketModel.exists({
        code: ticket.code,
        userLocked: true,
        _id: { $ne: ticket._id }
    });
    if (lockedElsewhere) {
        return res.status(409).json({
            code: 'locked',
            message: 'Biglietto già vincente in un\'altra estrazione: rivolgiti allo stand.'
        });
    }

    if (ticket.inPlay) {
        return res.status(200).json({
            status: 'already_in_play',
            alreadyInPlay: true,
            item: { id: ticket._id.toString(), code: ticket.code }
        });
    }

    ticket.inPlay = true;
    await ticket.save();
    return res.status(200).json({
        status: 'registered',
        alreadyInPlay: false,
        item: { id: ticket._id.toString(), code: ticket.code }
    });
}

/* QR della pagina pubblica /lotteria: stampato dal pannello admin. */
export async function drawQrCode(req: Request, res: Response) {
    const origin = req.headers.origin ?? `${req.protocol}://${req.headers.host}`;
    const url = `${origin}/lotteria`;
    const qrDataUrl = await qrcode.toDataURL(url, {
        width: 400,
        margin: 2,
        color: {
            dark: '#264137',
            light: '#ffffff'
        }
    });
    return res.status(200).json({ qrCode: qrDataUrl });
}

export async function resetDraw(req: Request, res: Response) {
    const draw = await findDrawOrRespond(req.params.drawId, res);
    if (!draw) return;

    /* Azzera solo l'esito: `inPlay` e `userLocked` restano com'erano. I
     * vincenti normali erano in gioco e tornano disponibili; quelli usciti
     * "tra tutti" restano fuori e bloccati finche' l'admin non li riammette. */
    await DrawTicketModel.updateMany({ drawId: draw._id }, { drawnAt: null });
    draw.drawnTicketId = null;
    draw.drawnTicketCode = null;
    draw.drawnAt = null;
    draw.drawnScope = null;
    draw.drawnClaimedAt = null;
    await draw.save();

    const counts = await getDrawCounts(draw._id);
    return res.status(200).json({ item: toDrawResponse(draw, counts) });
}
