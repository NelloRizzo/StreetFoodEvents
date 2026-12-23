import express from 'express';
import request from 'supertest';
import { Types } from 'mongoose';
import { beforeEach, describe, expect, it } from 'vitest';

import { hasRole } from '../../middlewares/role.middleware';
import { RoleModel } from '../../models/role.model';
import { StandModel } from '../../models/stand.model';
import { UserRoleModel } from '../../models/user-role.model';

/* Il middleware da' per scontato che `req.user` sia gia' impostato
 * (lo fa authMiddleware): qui lo simuliamo per testare il guard da solo. */
const USER_ID = new Types.ObjectId();

function makeApp(
    guard = hasRole(['stand-cashier'], { eventParam: 'eventId', standParam: 'standId' })
) {
    const app = express();
    app.use((req, _res, next) => {
        (req as express.Request & { user?: unknown }).user = {
            id: USER_ID.toString(),
            email: 'test@example.com',
            sessionId: new Types.ObjectId().toString()
        };
        next();
    });

    /* Route con ENTRAMBI i parametri: e' il caso in cui il guard era rotto. */
    app.get('/api/probe/:eventId/stands/:standId', guard, (_req, res) => {
        res.json({ ok: true });
    });

    return app;
}

async function assign(
    slug: string,
    scopes: {
        eventId?: Types.ObjectId;
        standId?: Types.ObjectId;
        startsAt?: Date | null;
        endsAt?: Date | null;
    } = {},
    opts: { isActive?: boolean; roleScope?: 'platform' | 'event' | 'stand'; roleActive?: boolean } = {}
) {
    const role = await RoleModel.create({
        name: `Role ${slug} ${Math.random()}`,
        slug,
        scope: opts.roleScope ?? 'stand',
        permissions: ['manage'],
        isActive: opts.roleActive ?? true
    });
    await UserRoleModel.create({
        userId: USER_ID,
        roleId: role._id,
        isActive: opts.isActive ?? true,
        ...scopes
    });
    return role;
}

describe('Middleware: hasRole con scope evento E stand (SEC-22)', () => {
    const app = makeApp();
    const eventA = new Types.ObjectId();
    const eventB = new Types.ObjectId();
    let standA: Types.ObjectId;
    let standB: Types.ObjectId;

    /* Gli stand sono documenti reali collegati a eventA: la guardia con
     * eventParam + standParam verifica l'appartenenza tramite Stand.eventIds. */
    beforeEach(async () => {
        standA = (await StandModel.create({ name: 'Stand A', eventIds: [eventA] }))._id;
        standB = (await StandModel.create({ name: 'Stand B', eventIds: [eventA] }))._id;
    });

    it('wildcard null NON autorizza un ruolo non platform-admin', async () => {
        await assign('stand-cashier');

        const res = await request(app).get(`/api/probe/${eventA}/stands/${standA}`);
        expect(res.status).toBe(403);
    });

    it('wildcard null autorizza SOLO platform-admin (se richiesto dal guard)', async () => {
        await assign('platform-admin', {}, { roleScope: 'platform' });

        const adminApp = makeApp(
            hasRole(['stand-cashier', 'platform-admin'], { eventParam: 'eventId', standParam: 'standId' })
        );
        const res = await request(adminApp).get(`/api/probe/${eventA}/stands/${standA}`);
        expect(res.status).toBe(200);
    });

    it('ruolo scope stand (senza eventId) passa SOLO se lo stand appartiene all\'evento', async () => {
        await assign('stand-cashier', { standId: standA });

        const ok = await request(app).get(`/api/probe/${eventA}/stands/${standA}`);
        expect(ok.status).toBe(200);

        /* Lo stesso ruolo non puo' essere usato con l'evento B nell'URL. */
        const cross = await request(app).get(`/api/probe/${eventB}/stands/${standA}`);
        expect(cross.status).toBe(403);
    });

    /* Il bug storico: i due scope erano due chiavi $or NELLO STESSO oggetto,
     * quindi la seconda sovrascriveva la prima e lo scope evento non veniva
     * controllato: un ruolo legato all'evento B passava la route dell'evento A. */
    it('ruolo legato a un ALTRO evento viene respinto (cross-event)', async () => {
        await assign('stand-cashier', { eventId: eventB, standId: standA });

        const res = await request(app).get(`/api/probe/${eventA}/stands/${standA}`);
        expect(res.status).toBe(403);
    });

    it('ruolo dell\'evento giusto ma di un ALTRO stand viene respinto (cross-stand)', async () => {
        await assign('stand-cashier', { eventId: eventA, standId: standB });

        const res = await request(app).get(`/api/probe/${eventA}/stands/${standA}`);
        expect(res.status).toBe(403);
    });

    it('ruolo con evento e stand corretti passa', async () => {
        await assign('stand-cashier', { eventId: eventA, standId: standA });

        const res = await request(app).get(`/api/probe/${eventA}/stands/${standA}`);
        expect(res.status).toBe(200);
    });

    /* event-admin viene aggiunto agli slug ammessi quando c'e' eventParam e,
     * su una route con standParam, deve risultare legato all'evento dello stand. */
    it('event-admin dell\'evento richiesto passa', async () => {
        await assign('event-admin', { eventId: eventA }, { roleScope: 'event' });

        const res = await request(app).get(`/api/probe/${eventA}/stands/${standA}`);
        expect(res.status).toBe(200);
    });

    it('event-admin di un altro evento viene respinto', async () => {
        await assign('event-admin', { eventId: eventB }, { roleScope: 'event' });

        const res = await request(app).get(`/api/probe/${eventA}/stands/${standA}`);
        expect(res.status).toBe(403);
    });

    it('ruolo disattivato viene respinto', async () => {
        await assign('stand-cashier', { eventId: eventA, standId: standA }, { isActive: false });

        const res = await request(app).get(`/api/probe/${eventA}/stands/${standA}`);
        expect(res.status).toBe(403);
    });

    it('ruolo disattivato nel catalogo viene respinto', async () => {
        await assign('stand-cashier', { eventId: eventA, standId: standA }, { roleActive: false });

        const res = await request(app).get(`/api/probe/${eventA}/stands/${standA}`);
        expect(res.status).toBe(403);
    });

    it('assegnazione scaduta non autorizza', async () => {
        await assign('stand-cashier', {
            eventId: eventA,
            standId: standA,
            endsAt: new Date(Date.now() - 60_000)
        });

        const res = await request(app).get(`/api/probe/${eventA}/stands/${standA}`);
        expect(res.status).toBe(403);
    });

    it('assegnazione non ancora valida non autorizza', async () => {
        await assign('stand-cashier', {
            eventId: eventA,
            standId: standA,
            startsAt: new Date(Date.now() + 60_000)
        });

        const res = await request(app).get(`/api/probe/${eventA}/stands/${standA}`);
        expect(res.status).toBe(403);
    });

    it('assegnazione con finestra aperta autorizza', async () => {
        await assign('stand-cashier', {
            eventId: eventA,
            standId: standA,
            startsAt: new Date(Date.now() - 60_000),
            endsAt: new Date(Date.now() + 60_000)
        });

        const res = await request(app).get(`/api/probe/${eventA}/stands/${standA}`);
        expect(res.status).toBe(200);
    });

    it('una riga con ruolo non ammesso non nasconde un\'altra riga valida', async () => {
        await assign('event-cashier', { eventId: eventA, standId: standA }, { roleScope: 'event' });
        await assign('stand-cashier', { eventId: eventA, standId: standA });

        const res = await request(app).get(`/api/probe/${eventA}/stands/${standA}`);
        expect(res.status).toBe(200);
    });
});

describe('Middleware: hasRole su standParam deriva l\'evento dello stand', () => {
    const app = makeApp(
        hasRole(['platform-admin', 'event-admin', 'stand-admin'], { standParam: 'standId' })
    );
    const eventA = new Types.ObjectId();
    const eventB = new Types.ObjectId();

    it('event-admin dello stand passa', async () => {
        const stand = await StandModel.create({ name: 'Stand A', eventIds: [eventA] });
        await assign('event-admin', { eventId: eventA }, { roleScope: 'event' });

        const res = await request(app).get(`/api/probe/${eventA}/stands/${stand._id}`);
        expect(res.status).toBe(200);
    });

    it('event-admin di un altro evento non puo\' agire sullo stand', async () => {
        const stand = await StandModel.create({ name: 'Stand B', eventIds: [eventA] });
        await assign('event-admin', { eventId: eventB }, { roleScope: 'event' });

        const res = await request(app).get(`/api/probe/${eventB}/stands/${stand._id}`);
        expect(res.status).toBe(403);
    });

    it('stand-admin con standId coerente passa', async () => {
        const stand = await StandModel.create({ name: 'Stand C', eventIds: [eventA] });
        await assign('stand-admin', { standId: stand._id });

        const res = await request(app).get(`/api/probe/${eventA}/stands/${stand._id}`);
        expect(res.status).toBe(200);
    });

    it('stand-admin di un altro stand viene respinto', async () => {
        const stand = await StandModel.create({ name: 'Stand D', eventIds: [eventA] });
        const otherStand = await StandModel.create({ name: 'Stand E', eventIds: [eventA] });
        await assign('stand-admin', { standId: otherStand._id });

        const res = await request(app).get(`/api/probe/${eventA}/stands/${stand._id}`);
        expect(res.status).toBe(403);
    });
});
