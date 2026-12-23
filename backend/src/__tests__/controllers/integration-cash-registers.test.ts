import * as argon2 from 'argon2';
import type { Express } from 'express';
import request from 'supertest';
import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/email.service', () => ({
    isEmailConfigured: () => false,
    sendPhotoEmail: vi.fn(),
    sendPhotosEmail: vi.fn()
}));

import { CashRegisterModel } from '../../models/cash-register.model';
import { CashRegisterMovementModel } from '../../models/cash-register-movement.model';
import { CashRequestModel } from '../../models/cash-request.model';
import { EventModel } from '../../models/event.model';
import { EventUserModel } from '../../models/event-user.model';
import { EventUserTransactionModel } from '../../models/event-user-transaction.model';
import { RoleModel } from '../../models/role.model';
import { SessionModel } from '../../models/session.model';
import { UserModel } from '../../models/user.model';
import { UserRoleModel } from '../../models/user-role.model';
import {
    generateSessionToken,
    getSessionExpiryDate,
    hashSessionToken
} from '../../utils/session';
import { createTestApp } from '../helpers/test-app';

let app: Express;

async function createExchangeAdmin(eventId: string) {
    const user = await UserModel.create({
        firstName: 'Cassa',
        lastName: 'Tester',
        email: `obex-${Date.now()}-${Math.floor(Math.random() * 10000)}@test.com`,
        passwordHash: await argon2.hash('Password123!'),
        isActive: true
    });

    /* In produzione exchange-admin e' scope event: il fixture deve rispecchiarlo
     * (un ruolo platform con scope null non e' piu' un wildcard). */
    const role = await RoleModel.create({
        name: 'exchange-admin',
        slug: 'exchange-admin',
        scope: 'event',
        permissions: ['manage']
    });
    await UserRoleModel.create({ userId: user._id, roleId: role._id, eventId, isActive: true });

    const sessionToken = generateSessionToken();
    await SessionModel.create({
        userId: user._id,
        tokenHash: hashSessionToken(sessionToken),
        expiresAt: getSessionExpiryDate(),
        lastActivityAt: new Date()
    });

    return { cookie: `sid=${sessionToken}` };
}

async function createEvent() {
    return EventModel.create({
        name: 'Sagra Casse',
        location: { label: 'Loc', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } },
        startDate: new Date('2026-06-01'),
        endDate: new Date('2026-06-07'),
        currencyName: 'TC',
        exchangeRate: 2
    });
}

async function createAnonymousWallet(eventId: string) {
    return EventUserModel.create({ eventId, userId: null, balance: 0 });
}

beforeEach(() => {
    vi.clearAllMocks();
});

describe('Integration: cash registers (multi-cassa)', () => {
    it('opens a cassa, auto-names it Cassa 1 and lists it', async () => {
        app = createTestApp();
        const event = await createEvent();
        const { cookie } = await createExchangeAdmin(event._id.toString());

        const open = await request(app)
            .post(`/api/exchange/${event._id}/cash-registers`)
            .set('Cookie', cookie)
            .send({})
            ;
        expect(open.status).toBe(201);
        expect(open.body.item.name).toBe('Cassa 1');
        expect(open.body.item.status).toBe('open');

        const list = await request(app)
            .get(`/api/exchange/${event._id}/cash-registers`)
            .set('Cookie', cookie);
        expect(list.status).toBe(200);
        expect(list.body.items).toHaveLength(1);
        expect(list.body.items[0].name).toBe('Cassa 1');
    });

    it('rejects a duplicate open name with 409 name_taken', async () => {
        app = createTestApp();
        const event = await createEvent();
        const { cookie } = await createExchangeAdmin(event._id.toString());

        await request(app)
            .post(`/api/exchange/${event._id}/cash-registers`)
            .set('Cookie', cookie)
            .send({ name: 'Banco A' });

        const dup = await request(app)
            .post(`/api/exchange/${event._id}/cash-registers`)
            .set('Cookie', cookie)
            .send({ name: 'banco a ' });
        expect(dup.status).toBe(409);
        expect(dup.body.code).toBe('name_taken');
    });

    it('force-closes the duplicate and reopens on the current machine', async () => {
        app = createTestApp();
        const event = await createEvent();
        const { cookie } = await createExchangeAdmin(event._id.toString());

        const first = await request(app)
            .post(`/api/exchange/${event._id}/cash-registers`)
            .set('Cookie', cookie)
            .send({ name: 'Banco A' });
        const firstId = first.body.item.id;

        const forced = await request(app)
            .post(`/api/exchange/${event._id}/cash-registers`)
            .set('Cookie', cookie)
            .send({ name: 'Banco A', force: true, cashRegisterToClose: firstId });
        expect(forced.status).toBe(201);
        expect(forced.body.closedDuplicate.status).toBe('closed');
        expect(forced.body.item.id).not.toBe(firstId);

        const closed = await CashRegisterModel.findById(firstId);
        expect(closed!.status).toBe('closed');
        expect(closed!.closedAt).not.toBeNull();
    });

    it('la cassa riaperta eredita le soglie di sicurezza (chiudere/riaprire non spegne l\'invio automatico)', async () => {
        app = createTestApp();
        const event = await createEvent();
        const { cookie } = await createExchangeAdmin(event._id.toString());

        const first = await request(app)
            .post(`/api/exchange/${event._id}/cash-registers`)
            .set('Cookie', cookie)
            .send({ name: 'Banco A' });
        const firstId = first.body.item.id;
        /* Prima cassa dell'evento: nessuna soglia da ereditare, quindi parte
         * dai default (100/100) senza che il banco debba configurarle. */
        expect(first.body.item.lowThreshold).toEqual({ euro: 100, credits: 100 });

        await request(app)
            .patch(`/api/exchange/${event._id}/cash-registers/${firstId}`)
            .set('Cookie', cookie)
            .send({ lowThreshold: { euro: 50, credits: 20 } });

        /* Forzo-chiusura + riapertura sulla stessa postazione. */
        const forced = await request(app)
            .post(`/api/exchange/${event._id}/cash-registers`)
            .set('Cookie', cookie)
            .send({ name: 'Banco A', force: true, cashRegisterToClose: firstId });
        expect(forced.status).toBe(201);
        expect(forced.body.item.lowThreshold).toEqual({ euro: 50, credits: 20 });

        /* Chiusura normale e riapertura successiva: eredita l'ultima cassa chiusa. */
        await request(app)
            .post(`/api/exchange/${event._id}/cash-registers/${forced.body.item.id}/close`)
            .set('Cookie', cookie);
        const reopened = await request(app)
            .post(`/api/exchange/${event._id}/cash-registers`)
            .set('Cookie', cookie)
            .send({ name: 'Banco B' });
        expect(reopened.status).toBe(201);
        expect(reopened.body.item.lowThreshold).toEqual({ euro: 50, credits: 20 });

        /* Se la posizione spegne le soglie, la nuova cassa parte senza soglie. */
        await request(app)
            .patch(`/api/exchange/${event._id}/cash-registers/${reopened.body.item.id}`)
            .set('Cookie', cookie)
            .send({ lowThreshold: { euro: null, credits: null } });
        await request(app)
            .post(`/api/exchange/${event._id}/cash-registers/${reopened.body.item.id}/close`)
            .set('Cookie', cookie);
        const fresh = await request(app)
            .post(`/api/exchange/${event._id}/cash-registers`)
            .set('Cookie', cookie)
            .send({ name: 'Banco C' });
        expect(fresh.body.item.lowThreshold).toEqual({ euro: null, credits: null });
    });

    it('renames a cassa and rejects collisions', async () => {
        app = createTestApp();
        const event = await createEvent();
        const { cookie } = await createExchangeAdmin(event._id.toString());

        const a = await request(app)
            .post(`/api/exchange/${event._id}/cash-registers`)
            .set('Cookie', cookie)
            .send({ name: 'Banco A' });
        const b = await request(app)
            .post(`/api/exchange/${event._id}/cash-registers`)
            .set('Cookie', cookie)
            .send({ name: 'Banco B' });

        const clash = await request(app)
            .patch(`/api/exchange/${event._id}/cash-registers/${b.body.item.id}`)
            .set('Cookie', cookie)
            .send({ name: 'Banco A' });
        expect(clash.status).toBe(409);

        const ok = await request(app)
            .patch(`/api/exchange/${event._id}/cash-registers/${b.body.item.id}`)
            .set('Cookie', cookie)
            .send({ name: 'Banco C' });
        expect(ok.status).toBe(200);
        expect(ok.body.item.name).toBe('Banco C');

        expect(a.body.item.id).toBeDefined();
    });

    it('closes a cassa and forbids operations on it', async () => {
        app = createTestApp();
        const event = await createEvent();
        const { cookie } = await createExchangeAdmin(event._id.toString());
        const wallet = await createAnonymousWallet(event._id.toString());

        const open = await request(app)
            .post(`/api/exchange/${event._id}/cash-registers`)
            .set('Cookie', cookie)
            .send({ name: 'Banco A' });
        const id = open.body.item.id;

        const close = await request(app)
            .post(`/api/exchange/${event._id}/cash-registers/${id}/close`)
            .set('Cookie', cookie);
        expect(close.status).toBe(200);
        expect(close.body.item.status).toBe('closed');

        const topUp = await request(app)
            .post(`/api/exchange/${event._id}/top-up`)
            .set('Cookie', cookie)
            .send({ eventUserId: wallet._id.toString(), amount: 10, cashRegisterId: id });
        expect(topUp.status).toBe(400);

        const closedAgain = await request(app)
            .post(`/api/exchange/${event._id}/cash-registers/${id}/close`)
            .set('Cookie', cookie);
        expect(closedAgain.status).toBe(400);
    });

    it('attributes top-ups, refunds and float to the cassa balance', async () => {
        app = createTestApp();
        const event = await createEvent();
        const { cookie } = await createExchangeAdmin(event._id.toString());
        const wallet = await createAnonymousWallet(event._id.toString());

        const open = await request(app)
            .post(`/api/exchange/${event._id}/cash-registers`)
            .set('Cookie', cookie)
            .send({ name: 'Banco A' });
        const id = open.body.item.id;

        /* Il fondo si imposta prima delle operazioni: il carico consegna token
         * fisici e senza token in cassettiera viene rifiutato. */
        const float = await request(app)
            .post(`/api/exchange/${event._id}/cash-float`)
            .set('Cookie', cookie)
            .send({ euro: 200, credits: 300, cashRegisterId: id });
        expect(float.status).toBe(200);

        await request(app)
            .post(`/api/exchange/${event._id}/top-up`)
            .set('Cookie', cookie)
            .send({ eventUserId: wallet._id.toString(), amount: 50, cashRegisterId: id });

        await request(app)
            .post(`/api/exchange/${event._id}/refund`)
            .set('Cookie', cookie)
            .send({ eventUserId: wallet._id.toString(), amount: 10, cashRegisterId: id });

        await request(app)
            .post(`/api/exchange/${event._id}/cash-movements`)
            .set('Cookie', cookie)
            .send({ currency: 'euro', direction: 'out', amount: 50, cashRegisterId: id });

        const bal = await request(app)
            .get(`/api/exchange/${event._id}/cash-registers/${id}/balance`)
            .set('Cookie', cookie);
        expect(bal.status).toBe(200);
        expect(bal.body.cashFloat).toMatchObject({ euro: 200, credits: 300 });
        expect(bal.body.topUp).toBe(100);
        expect(bal.body.refund).toBe(10);
        expect(bal.body.topUpCount).toBe(1);
        expect(bal.body.refundCount).toBe(1);
        expect(bal.body.euroContent).toBe(200 + 50 - 5 - 50);
        expect(bal.body.creditsContent).toBe(300 - 100 + 10);
    });

    it('attributes movements to a specific cassa', async () => {
        app = createTestApp();
        const event = await createEvent();
        const { cookie } = await createExchangeAdmin(event._id.toString());

        const a = await request(app)
            .post(`/api/exchange/${event._id}/cash-registers`)
            .set('Cookie', cookie)
            .send({ name: 'Banco A' });
        const b = await request(app)
            .post(`/api/exchange/${event._id}/cash-registers`)
            .set('Cookie', cookie)
            .send({ name: 'Banco B' });

        await request(app)
            .post(`/api/exchange/${event._id}/cash-movements`)
            .set('Cookie', cookie)
            .send({ currency: 'euro', direction: 'in', amount: 10, cashRegisterId: a.body.item.id });

        const movements = await CashRegisterMovementModel.find({ eventId: event._id });
        expect(movements).toHaveLength(1);
        expect(movements[0]!.cashRegisterId?.toString()).toBe(a.body.item.id);

        const balB = await request(app)
            .get(`/api/exchange/${event._id}/cash-registers/${b.body.item.id}/balance`)
            .set('Cookie', cookie);
        expect(balB.body.euroContent).toBe(0);
        expect(balB.body.cashMovements).toEqual({ euroIn: 0, euroOut: 0, creditsIn: 0, creditsOut: 0 });
    });

    it('computes the master report with configurable since counts', async () => {
        app = createTestApp();
        const event = await createEvent();
        const { cookie } = await createExchangeAdmin(event._id.toString());
        const wallet = await createAnonymousWallet(event._id.toString());

        const open = await request(app)
            .post(`/api/exchange/${event._id}/cash-registers`)
            .set('Cookie', cookie)
            .send({ name: 'Banco A' });
        const id = open.body.item.id;

        /* Il carico consegna token fisici: senza token in cassettiera la cassa
         * lo rifiuta, quindi il fondo va impostato prima delle operazioni. */
        await request(app)
            .post(`/api/exchange/${event._id}/cash-float`)
            .set('Cookie', cookie)
            .send({ euro: 0, credits: 100, cashRegisterId: id });

        const from = new Date();
        await request(app)
            .post(`/api/exchange/${event._id}/top-up`)
            .set('Cookie', cookie)
            .send({ eventUserId: wallet._id.toString(), amount: 20, cashRegisterId: id });

        await request(app)
            .post(`/api/exchange/${event._id}/refund`)
            .set('Cookie', cookie)
            .send({ eventUserId: wallet._id.toString(), amount: 5, cashRegisterId: id });

        const fromIso = from.toISOString();
        const report = await request(app)
            .get(`/api/exchange/${event._id}/cash-registers/report?from=${encodeURIComponent(fromIso)}`)
            .set('Cookie', cookie);
        expect(report.status).toBe(200);
        expect(report.body.items).toHaveLength(1);
        expect(report.body.items[0].sinceTopUpCount).toBe(1);
        expect(report.body.items[0].sinceRefundCount).toBe(1);
        expect(report.body.totals.sinceTotalCount).toBe(2);
        expect(report.body.totals.sinceTopUpCount).toBe(1);
        expect(report.body.totals.sinceRefundCount).toBe(1);
        expect(report.body.totals.euroContent).toBe(17.5);
        /* 100 di fondo - 40 emessi (20 EUR x 2) + 5 rientrati dal rimborso */
        expect(report.body.totals.creditsContent).toBe(65);

        const future = new Date(Date.now() + 60_000).toISOString();
        const reportBefore = await request(app)
            .get(`/api/exchange/${event._id}/cash-registers/report?from=${encodeURIComponent(future)}`)
            .set('Cookie', cookie);
        expect(reportBefore.body.items[0].sinceTopUpCount).toBe(0);
    });

    it('close-all chiude ogni cassa aperta e lascia intatte le chiuse', async () => {
        app = createTestApp();
        const event = await createEvent();
        const { cookie } = await createExchangeAdmin(event._id.toString());

        /* Nomi diversi: force chiude l'altra cassa solo in caso di conflitto di
         * nome, quindi qui le due restano entrambe aperte. */
        const a = await request(app)
            .post(`/api/exchange/${event._id}/cash-registers`)
            .set('Cookie', cookie)
            .send({ name: 'Banco A' });
        expect(a.status).toBe(201);
        const b = await request(app)
            .post(`/api/exchange/${event._id}/cash-registers`)
            .set('Cookie', cookie)
            .send({ name: 'Banco B' });
        expect(b.status).toBe(201);

        const closed = await request(app)
            .post(`/api/exchange/${event._id}/cash-registers/close-all`)
            .set('Cookie', cookie);
        expect(closed.status).toBe(200);
        expect(closed.body.closedRegisters).toBe(2);

        const registers = await CashRegisterModel.find({ eventId: event._id }).sort({ name: 1 });
        expect(registers).toHaveLength(2);
        for (const reg of registers) {
            expect(reg.status).toBe('closed');
            expect(reg.closedAt).not.toBeNull();
        }

        /* Idempotente: la seconda chiamata non trova piu' casse aperte. */
        const again = await request(app)
            .post(`/api/exchange/${event._id}/cash-registers/close-all`)
            .set('Cookie', cookie);
        expect(again.status).toBe(200);
        expect(again.body.closedRegisters).toBe(0);

        /* Un altro evento non viene toccato (e l'admin dell'evento A non puo'
         * aprire casse sull'evento B: SEC-22 scope stretto). */
        const otherEvent = await createEvent();
        const otherReg = await CashRegisterModel.create({
            eventId: otherEvent._id,
            name: 'Altro banco',
            status: 'open',
            openedByUserId: new Types.ObjectId(),
            openedAt: new Date()
        });
        await request(app).post(`/api/exchange/${event._id}/cash-registers/close-all`).set('Cookie', cookie);
        const untouched = await CashRegisterModel.findById(otherReg._id);
        expect(untouched!.status).toBe('open');
    });

    it('azzeramento totale: chiude tutte le casse e cancella fisicamente le transazioni', async () => {
        app = createTestApp();
        const event = await createEvent();
        const { cookie } = await createExchangeAdmin(event._id.toString());
        const wallet = await createAnonymousWallet(event._id.toString());

        const a = await request(app)
            .post(`/api/exchange/${event._id}/cash-registers`)
            .set('Cookie', cookie)
            .send({ name: 'Banco A' });
        const b = await request(app)
            .post(`/api/exchange/${event._id}/cash-registers`)
            .set('Cookie', cookie)
            .send({ name: 'Banco B' });

        await request(app)
            .post(`/api/exchange/${event._id}/cash-float`)
            .set('Cookie', cookie)
            .send({ euro: 200, credits: 100, cashRegisterId: a.body.item.id });
        await request(app)
            .post(`/api/exchange/${event._id}/top-up`)
            .set('Cookie', cookie)
            .send({ eventUserId: wallet._id.toString(), amount: 50, cashRegisterId: a.body.item.id });
        await request(app)
            .post(`/api/exchange/${event._id}/cash-float`)
            .set('Cookie', cookie)
            .send({ euro: 200, credits: 100, cashRegisterId: b.body.item.id });
        await request(app)
            .post(`/api/exchange/${event._id}/cash-movements`)
            .set('Cookie', cookie)
            .send({ currency: 'euro', direction: 'out', amount: 20, cashRegisterId: a.body.item.id });

        const reset = await request(app)
            .post(`/api/exchange/${event._id}/cash-registers/reset-all`)
            .set('Cookie', cookie);
        expect(reset.status).toBe(200);
        expect(reset.body.deletedTransactions).toBe(1);
        expect(reset.body.deletedMovements).toBe(1);

        /* Nessuno storico residuo e saldi azzerati. */
        expect(await EventUserTransactionModel.countDocuments({ eventId: event._id })).toBe(0);
        expect(await CashRegisterMovementModel.countDocuments({ eventId: event._id })).toBe(0);
        const reloadedWallet = await EventUserModel.findById(wallet._id);
        expect(reloadedWallet!.balance).toBe(0);

        /* Le casse spariscono del tutto: aperte e chiuse, con i loro fondi. */
        expect(reset.body.deletedRegisters).toBe(2);
        expect(await CashRegisterModel.countDocuments({ eventId: event._id })).toBe(0);
        expect(await CashRequestModel.countDocuments({ eventId: event._id })).toBe(0);

        /* Un altro evento non viene toccato. */
        const otherEvent = await createEvent();
        const otherWallet = await createAnonymousWallet(otherEvent._id.toString());
        await EventUserTransactionModel.create({
            eventId: otherEvent._id,
            eventUserId: otherWallet._id,
            type: 'top-up',
            direction: 'credit',
            amount: 10,
            realAmount: 5,
            balanceAfter: 10
        });
        await request(app).post(`/api/exchange/${event._id}/cash-registers/reset-all`).set('Cookie', cookie);
        expect(await EventUserTransactionModel.countDocuments({ eventId: otherEvent._id })).toBe(1);
    });

    it('legacy exchanges (without cashRegisterId) keep working', async () => {
        app = createTestApp();
        const event = await createEvent();
        const { cookie } = await createExchangeAdmin(event._id.toString());
        const wallet = await createAnonymousWallet(event._id.toString());

        const bal = await request(app)
            .get(`/api/exchange/${event._id}/balance`)
            .set('Cookie', cookie);
        expect(bal.status).toBe(200);

        await request(app)
            .post(`/api/exchange/${event._id}/top-up`)
            .set('Cookie', cookie)
            .send({ eventUserId: wallet._id.toString(), amount: 30 });
        const txn = await EventUserTransactionModel.findOne({ eventId: event._id, type: 'top-up' });
        expect(txn!.cashRegisterId).toBeNull();
    });
});