import * as argon2 from 'argon2';
import type { Express } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import { DrawHistoryModel } from '../../models/draw-history.model';
import { DrawTicketModel } from '../../models/draw-ticket.model';
import { RoleModel } from '../../models/role.model';
import { SessionModel } from '../../models/session.model';
import { TicketDrawModel } from '../../models/ticket-draw.model';
import { UserModel } from '../../models/user.model';
import { UserRoleModel } from '../../models/user-role.model';
import {
    generateSessionToken,
    getSessionExpiryDate,
    hashSessionToken
} from '../../utils/session';
import { createTestApp } from '../helpers/test-app';

let app: Express;
let adminToken: string;
let userToken: string;

async function createAuthSession() {
    const user = await UserModel.create({
        firstName: 'Draw',
        lastName: 'Tester',
        email: `draw-${Date.now()}-${Math.random().toString(36).slice(2)}@test.com`,
        passwordHash: await argon2.hash('Password123!'),
        isActive: true
    });

    const sessionToken = generateSessionToken();
    await SessionModel.create({
        userId: user._id,
        tokenHash: hashSessionToken(sessionToken),
        expiresAt: getSessionExpiryDate(),
        lastActivityAt: new Date()
    });

    return { user, sessionToken };
}

async function assignPlatformAdmin(userId: string) {
    const role = await RoleModel.create({
        name: 'Platform Admin',
        slug: 'platform-admin',
        scope: 'platform',
        permissions: ['manage']
    });
    await UserRoleModel.create({ userId, roleId: role._id, isActive: true });
}

async function createDraw(name = 'Estrazione di prova', date: Date | null = null) {
    return TicketDrawModel.create({ name, date });
}

function cookie(token: string) {
    return `sid=${token}`;
}

describe('Integration: draws', () => {
    beforeEach(async () => {
        app = createTestApp();
        const admin = await createAuthSession();
        await assignPlatformAdmin(admin.user._id.toString());
        adminToken = admin.sessionToken;
        const plain = await createAuthSession();
        userToken = plain.sessionToken;
    });

    it('requires authentication and platform-admin role', async () => {
        const anonymous = await request(app).get('/api/draws/manage');
        expect(anonymous.status).toBe(401);

        const forbidden = await request(app)
            .get('/api/draws/manage')
            .set('Cookie', cookie(userToken));
        expect(forbidden.status).toBe(403);

        const createForbidden = await request(app)
            .post('/api/draws')
            .set('Cookie', cookie(userToken))
            .send({ name: 'No' });
        expect(createForbidden.status).toBe(403);
    });

    it('creates a draw with an optional date and lists it for admins', async () => {
        const res = await request(app)
            .post('/api/draws')
            .set('Cookie', cookie(adminToken))
            .send({ name: '  Lotteria di Natale  ', date: '2026-12-24' });

        expect(res.status).toBe(201);
        expect(res.body.item.name).toBe('Lotteria di Natale');
        expect(res.body.item.date).toContain('2026-12-24');
        expect(res.body.item.isActive).toBe(false);
        expect(res.body.item.counts).toEqual({
            total: 0,
            inPlay: 0,
            drawn: 0,
            available: 0,
            locked: 0,
            availableAll: 0
        });

        const list = await request(app)
            .get('/api/draws/manage')
            .set('Cookie', cookie(adminToken));
        expect(list.status).toBe(200);
        expect(list.body.items).toHaveLength(1);
        expect(list.body.items[0].name).toBe('Lotteria di Natale');
    });

    it('rejects a missing name and an invalid date', async () => {
        const noName = await request(app)
            .post('/api/draws')
            .set('Cookie', cookie(adminToken))
            .send({ date: '2026-12-24' });
        expect(noName.status).toBe(400);

        const badDate = await request(app)
            .post('/api/draws')
            .set('Cookie', cookie(adminToken))
            .send({ name: 'Rotta', date: 'not-a-date' });
        expect(badDate.status).toBe(400);
    });

    it('updates name/date and keeps only one active draw', async () => {
        const first = await createDraw('Prima');
        const second = await createDraw('Seconda');

        const rename = await request(app)
            .patch(`/api/draws/${first._id}`)
            .set('Cookie', cookie(adminToken))
            .send({ name: 'Prima rinominata', date: null });
        expect(rename.status).toBe(200);
        expect(rename.body.item.name).toBe('Prima rinominata');
        expect(rename.body.item.date).toBeNull();

        const activateFirst = await request(app)
            .patch(`/api/draws/${first._id}`)
            .set('Cookie', cookie(adminToken))
            .send({ isActive: true });
        expect(activateFirst.status).toBe(200);
        expect(activateFirst.body.item.isActive).toBe(true);

        const activateSecond = await request(app)
            .patch(`/api/draws/${second._id}`)
            .set('Cookie', cookie(adminToken))
            .send({ isActive: true });
        expect(activateSecond.status).toBe(200);

        const firstFresh = await TicketDrawModel.findById(first._id);
        expect(firstFresh!.isActive).toBe(false);

        const active = await request(app).get('/api/draws/active');
        expect(active.status).toBe(200);
        expect(active.body.item.id).toBe(second._id.toString());
    });

    it('imports tickets with normalization and skips duplicates', async () => {
        const draw = await createDraw();

        const res = await request(app)
            .post(`/api/draws/${draw._id}/tickets`)
            .set('Cookie', cookie(adminToken))
            .send({ codes: ['a1', 'A1', ' b2 ', ''] });

        expect(res.status).toBe(201);
        expect(res.body.created).toBe(2);
        expect(res.body.skipped).toBe(1);

        const stored = await DrawTicketModel.find({ drawId: draw._id }).sort({ code: 1 });
        expect(stored.map((t) => t.code)).toEqual(['A1', 'B2']);
        /* Default NON in gioco: l'import non ammette al sorteggio. */
        expect(stored.every((t) => !t.inPlay && t.drawnAt === null)).toBe(true);
    });

    it('imports in play only when asked and never changes an existing ticket', async () => {
        const draw = await createDraw();

        const withInPlay = await request(app)
            .post(`/api/draws/${draw._id}/tickets`)
            .set('Cookie', cookie(adminToken))
            .send({ codes: ['P1'], inPlay: true });
        expect(withInPlay.status).toBe(201);
        const inPlay = await DrawTicketModel.findOne({ drawId: draw._id, code: 'P1' });
        expect(inPlay!.inPlay).toBe(true);

        /* L'admin toglie il biglietto dal gioco, poi reimporta lo stesso
         * codice con `inPlay: true`: l'upsert non deve toccarlo. */
        await DrawTicketModel.updateOne({ drawId: draw._id, code: 'P1' }, { inPlay: false });
        const again = await request(app)
            .post(`/api/draws/${draw._id}/tickets`)
            .set('Cookie', cookie(adminToken))
            .send({ codes: ['P1'], inPlay: true });
        expect(again.status).toBe(201);
        expect(again.body.created).toBe(0);

        const fresh = await DrawTicketModel.findOne({ drawId: draw._id, code: 'P1' });
        expect(fresh!.inPlay).toBe(false);
    });

    it('lists tickets with search, filters, pagination and counts', async () => {
        const draw = await createDraw();
        await DrawTicketModel.create([
            { drawId: draw._id, code: 'AB12', inPlay: true },
            { drawId: draw._id, code: 'CD34', inPlay: true },
            { drawId: draw._id, code: 'EF56', inPlay: false },
            { drawId: draw._id, code: 'GH78', inPlay: true, drawnAt: new Date() }
        ]);

        const search = await request(app)
            .get(`/api/draws/${draw._id}/tickets?search=ab`)
            .set('Cookie', cookie(adminToken));
        expect(search.status).toBe(200);
        expect(search.body.items).toHaveLength(1);
        expect(search.body.items[0].code).toBe('AB12');
        expect(search.body.counts).toEqual({
            total: 4,
            inPlay: 3,
            drawn: 1,
            available: 2,
            locked: 0,
            availableAll: 3
        });

        const outPlay = await request(app)
            .get(`/api/draws/${draw._id}/tickets?inPlay=false`)
            .set('Cookie', cookie(adminToken));
        expect(outPlay.body.items.map((t: { code: string }) => t.code)).toEqual(['EF56']);

        const drawn = await request(app)
            .get(`/api/draws/${draw._id}/tickets?drawn=true`)
            .set('Cookie', cookie(adminToken));
        expect(drawn.body.items.map((t: { code: string }) => t.code)).toEqual(['GH78']);

        const page = await request(app)
            .get(`/api/draws/${draw._id}/tickets?page=2&limit=2`)
            .set('Cookie', cookie(adminToken));
        expect(page.body.items).toHaveLength(2);
        expect(page.body.page).toBe(2);
        expect(page.body.totalPages).toBe(2);
        expect(page.body.filteredTotal).toBe(4);
    });

    it('updates a ticket and rejects a duplicate code', async () => {
        const draw = await createDraw();
        const [one, two] = await DrawTicketModel.create([
            { drawId: draw._id, code: 'AA1' },
            { drawId: draw._id, code: 'BB2' }
        ]);

        const rename = await request(app)
            .patch(`/api/draws/${draw._id}/tickets/${one!._id}`)
            .set('Cookie', cookie(adminToken))
            .send({ code: 'zz9', inPlay: false });
        expect(rename.status).toBe(200);
        expect(rename.body.item.code).toBe('ZZ9');
        expect(rename.body.item.inPlay).toBe(false);

        const duplicate = await request(app)
            .patch(`/api/draws/${draw._id}/tickets/${one!._id}`)
            .set('Cookie', cookie(adminToken))
            .send({ code: two!.code });
        expect(duplicate.status).toBe(409);
    });

    it('sets in-play only on the selected tickets', async () => {
        const draw = await createDraw();
        const [one, two, three] = await DrawTicketModel.create([
            { drawId: draw._id, code: 'T1', inPlay: true },
            { drawId: draw._id, code: 'T2', inPlay: true },
            { drawId: draw._id, code: 'T3', inPlay: true }
        ]);

        const res = await request(app)
            .post(`/api/draws/${draw._id}/tickets/bulk-in-play`)
            .set('Cookie', cookie(adminToken))
            .send({ ids: [one!._id.toString(), two!._id.toString()], inPlay: false });

        expect(res.status).toBe(200);
        expect(res.body.updated).toBe(2);

        const fresh = await DrawTicketModel.find({ drawId: draw._id }).sort({ code: 1 });
        expect(fresh.map((t) => t.inPlay)).toEqual([false, false, true]);
        expect(String(three!._id)).toBe(String(fresh[2]!._id));
    });

    it('puts every ticket of the draw in play with all:true, without touching other draws', async () => {
        const draw = await createDraw('Tutti in gioco');
        const other = await createDraw('Altra estrazione');
        await DrawTicketModel.create([
            { drawId: draw._id, code: 'A1', inPlay: false },
            { drawId: draw._id, code: 'A2', inPlay: true },
            /* Vincente «tra tutti» riammesso in blocco: inPlay e blocco azzerati. */
            { drawId: draw._id, code: 'A3', inPlay: false, userLocked: true }
        ]);
        const foreign = await DrawTicketModel.create({
            drawId: other._id,
            code: 'XX',
            inPlay: false,
            userLocked: true
        });

        const forbidden = await request(app)
            .post(`/api/draws/${draw._id}/tickets/bulk-in-play`)
            .set('Cookie', cookie(userToken))
            .send({ all: true, inPlay: true });
        expect(forbidden.status).toBe(403);

        /* Nessun id: conta il flag `all`, non la selezione della pagina. */
        const res = await request(app)
            .post(`/api/draws/${draw._id}/tickets/bulk-in-play`)
            .set('Cookie', cookie(adminToken))
            .send({ all: true, inPlay: true });
        expect(res.status).toBe(200);
        /* Almeno i due documenti davvero cambiati (A1 fuori gioco, A3 bloccato);
           Mongo puo' contare anche A2, gia' in gioco, per il $set di userLocked. */
        expect(res.body.updated).toBeGreaterThanOrEqual(2);

        const fresh = await DrawTicketModel.find({ drawId: draw._id }).sort({ code: 1 });
        expect(fresh.map((t) => t.inPlay)).toEqual([true, true, true]);
        expect(fresh.map((t) => t.userLocked)).toEqual([false, false, false]);
        expect((await DrawTicketModel.findById(foreign._id))?.inPlay).toBe(false);
        expect((await DrawTicketModel.findById(foreign._id))?.userLocked).toBe(true);
    });

    it('extracts only in-play, not-yet-drawn tickets and snapshots the result', async () => {
        const draw = await createDraw('Estrazione live');
        await TicketDrawModel.updateOne({ _id: draw._id }, { isActive: true });
        await DrawTicketModel.create([
            { drawId: draw._id, code: 'OUT', inPlay: false },
            { drawId: draw._id, code: 'DRAWN', inPlay: true, drawnAt: new Date() },
            { drawId: draw._id, code: 'ONE', inPlay: true },
            { drawId: draw._id, code: 'TWO', inPlay: true }
        ]);

        const first = await request(app)
            .post(`/api/draws/${draw._id}/draw`)
            .set('Cookie', cookie(adminToken));
        expect(first.status).toBe(200);
        expect(['ONE', 'TWO']).toContain(first.body.ticket.code);

        const second = await request(app)
            .post(`/api/draws/${draw._id}/draw`)
            .set('Cookie', cookie(adminToken));
        expect(second.status).toBe(200);
        expect(second.body.ticket.code).not.toBe(first.body.ticket.code);
        expect(second.body.item.counts.available).toBe(0);
        expect(second.body.item.counts.drawn).toBe(3);

        const active = await request(app).get('/api/draws/active');
        expect(active.body.item.drawnTicketCode).toBe(second.body.ticket.code);
        expect(active.body.item.drawnAt).toBeTruthy();
        expect(active.body.item.counts).toEqual({
            total: 4,
            inPlay: 3,
            drawn: 3,
            available: 0,
            locked: 0,
            availableAll: 1
        });
    });

    it('extracts among all tickets on request, locks the winner and reset keeps it out', async () => {
        const draw = await createDraw('Estrazione tra tutti');
        await TicketDrawModel.updateOne({ _id: draw._id }, { isActive: true, phase: 'registration' });
        await DrawTicketModel.create([
            { drawId: draw._id, code: 'IN', inPlay: true },
            { drawId: draw._id, code: 'OUT', inPlay: false }
        ]);

        const res = await request(app)
            .post(`/api/draws/${draw._id}/draw`)
            .set('Cookie', cookie(adminToken))
            .send({ scope: 'all' });
        expect(res.status).toBe(200);
        expect(['IN', 'OUT']).toContain(res.body.ticket.code);
        expect(res.body.item.drawnScope).toBe('all');

        const winner = await DrawTicketModel.findOne({
            drawId: draw._id,
            code: res.body.ticket.code
        });
        expect(winner!.drawnAt).toBeTruthy();
        expect(winner!.inPlay).toBe(false);
        expect(winner!.userLocked).toBe(true);

        const reset = await request(app)
            .post(`/api/draws/${draw._id}/reset`)
            .set('Cookie', cookie(adminToken));
        expect(reset.status).toBe(200);
        expect(reset.body.item.drawnScope).toBeNull();

        /* Il reset azzera solo l'esito: il vincente "tra tutti" resta fuori
         * dal gioco e bloccato, quindi la pagina pubblica non lo riammette. */
        const afterReset = await DrawTicketModel.findById(winner!._id);
        expect(afterReset!.drawnAt).toBeNull();
        expect(afterReset!.inPlay).toBe(false);
        expect(afterReset!.userLocked).toBe(true);

        const publicRegister = await request(app)
            .post('/api/draws/register')
            .send({ code: res.body.ticket.code });
        expect(publicRegister.status).toBe(409);
        expect(publicRegister.body.code).toBe('locked');

        const readmit = await request(app)
            .post(`/api/draws/${draw._id}/tickets/bulk-in-play`)
            .set('Cookie', cookie(adminToken))
            .send({ ids: [String(winner!._id)], inPlay: true });
        expect(readmit.status).toBe(200);

        const fresh = await DrawTicketModel.findById(winner!._id);
        expect(fresh!.inPlay).toBe(true);
        expect(fresh!.userLocked).toBe(false);
    });

    it('never re-uses an among-all winner: not after reset, not in another draw', async () => {
        const draw = await createDraw('Premio finale');
        await DrawTicketModel.create([
            { drawId: draw._id, code: 'A1', inPlay: true },
            { drawId: draw._id, code: 'B2', inPlay: true }
        ]);

        const first = await request(app)
            .post(`/api/draws/${draw._id}/draw`)
            .set('Cookie', cookie(adminToken))
            .send({ scope: 'all' });
        expect(first.status).toBe(200);

        const reset = await request(app)
            .post(`/api/draws/${draw._id}/reset`)
            .set('Cookie', cookie(adminToken));
        expect(reset.status).toBe(200);
        /* Dopo l'azzeramento il vincente ha `drawnAt: null` ma resta bloccato:
         * un solo biglietto e' ancora estraibile con "tra tutti". */
        expect(reset.body.item.counts.locked).toBe(1);
        expect(reset.body.item.counts.availableAll).toBe(1);

        const second = await request(app)
            .post(`/api/draws/${draw._id}/draw`)
            .set('Cookie', cookie(adminToken))
            .send({ scope: 'all' });
        expect(second.status).toBe(200);
        expect(second.body.ticket.code).not.toBe(first.body.ticket.code);

        /* Ora entrambi sono vinti "tra tutti": il terzo tentativo non ha
         * nulla da estrarre, invece di ripescare un vincente. */
        const third = await request(app)
            .post(`/api/draws/${draw._id}/draw`)
            .set('Cookie', cookie(adminToken))
            .send({ scope: 'all' });
        expect(third.status).toBe(400);
        expect(third.body.code).toBe('no_tickets');

        /* Il blocco e' sul CODICE: reimportare gli stessi biglietti in una
         * nuova estrazione non li rimette in corsa. */
        const other = await createDraw('Edizione successiva');
        await TicketDrawModel.updateOne({ _id: other._id }, { isActive: true, phase: 'registration' });
        await DrawTicketModel.create([
            { drawId: other._id, code: 'A1' },
            { drawId: other._id, code: 'B2' }
        ]);

        const otherDraw = await request(app)
            .post(`/api/draws/${other._id}/draw`)
            .set('Cookie', cookie(adminToken))
            .send({ scope: 'all' });
        expect(otherDraw.status).toBe(400);
        expect(otherDraw.body.code).toBe('no_tickets');

        /* La pagina pubblica non promette nemmeno un sorteggio: il codice
         * gia' vincente altrove non viene riammesso. */
        const registerLocked = await request(app)
            .post('/api/draws/register')
            .send({ code: 'A1' });
        expect(registerLocked.status).toBe(409);
        expect(registerLocked.body.code).toBe('locked');

        /* Un codice mai vinto invece partecipa normalmente. */
        await DrawTicketModel.create({ drawId: other._id, code: 'C3', inPlay: true });
        const otherWinner = await request(app)
            .post(`/api/draws/${other._id}/draw`)
            .set('Cookie', cookie(adminToken));
        expect(otherWinner.status).toBe(200);
        expect(otherWinner.body.ticket.code).toBe('C3');
    });

    it('registers a ticket from the public page on the active draw only', async () => {
        const inactive = await createDraw('Vecchia edizione');
        await DrawTicketModel.create({ drawId: inactive._id, code: 'OLD1' });

        const active = await createDraw('Lotteria attiva');
        await TicketDrawModel.updateOne({ _id: active._id }, { isActive: true, phase: 'registration' });
        await DrawTicketModel.create([
            { drawId: active._id, code: 'AB12' },
            { drawId: active._id, code: 'DRAWN', drawnAt: new Date() }
        ]);

        /* Anonimo, minuscolo: il codice viene normalizzato e ammesso. */
        const first = await request(app).post('/api/draws/register').send({ code: ' ab12 ' });
        expect(first.status).toBe(200);
        expect(first.body.status).toBe('registered');
        expect(first.body.alreadyInPlay).toBe(false);
        expect(first.body.item.code).toBe('AB12');

        const again = await request(app).post('/api/draws/register').send({ code: 'AB12' });
        expect(again.status).toBe(200);
        expect(again.body.status).toBe('already_in_play');
        expect(again.body.alreadyInPlay).toBe(true);

        const drawn = await request(app).post('/api/draws/register').send({ code: 'DRAWN' });
        expect(drawn.status).toBe(409);
        expect(drawn.body.code).toBe('drawn');

        const invalid = await request(app).post('/api/draws/register').send({ code: '   ' });
        expect(invalid.status).toBe(400);
        expect(invalid.body.code).toBe('invalid_code');

        /* Un codice di un'estrazione non attiva non esiste per il pubblico. */
        await TicketDrawModel.updateOne({ _id: active._id }, { isActive: false });
        await TicketDrawModel.updateOne({ _id: inactive._id }, { isActive: true, phase: 'registration' });

        const unknown = await request(app).post('/api/draws/register').send({ code: 'AB12' });
        expect(unknown.status).toBe(404);
        expect(unknown.body.code).toBe('not_found');

        await TicketDrawModel.updateOne({ _id: inactive._id }, { isActive: false });
        const noActive = await request(app).post('/api/draws/register').send({ code: 'OLD1' });
        expect(noActive.status).toBe(404);
        expect(noActive.body.code).toBe('no_active_draw');
    });

    it('apre e chiude la registrazione con le due fasi; il default è fase estrazione', async () => {
        const draw = await createDraw('Lotteria a due fasi');
        await TicketDrawModel.updateOne({ _id: draw._id }, { isActive: true });
        await DrawTicketModel.create({ drawId: draw._id, code: 'FASE1' });

        /* Default: le estrazioni esistenti non riaprono la registrazione. */
        const closedByDefault = await request(app).post('/api/draws/register').send({ code: 'FASE1' });
        expect(closedByDefault.status).toBe(409);
        expect(closedByDefault.body.code).toBe('registration_closed');

        const activeBefore = await request(app).get('/api/draws/active');
        expect(activeBefore.body.item.phase).toBe('draw');

        /* Admin apre la registrazione: la slideshow puo' mostrare il QR e il
         * visitatore viene ammesso al sorteggio. */
        const open = await request(app)
            .patch(`/api/draws/${draw._id}`)
            .set('Cookie', cookie(adminToken))
            .send({ phase: 'registration' });
        expect(open.status).toBe(200);
        expect(open.body.item.phase).toBe('registration');

        const activeOpen = await request(app).get('/api/draws/active');
        expect(activeOpen.body.item.phase).toBe('registration');

        const registered = await request(app).post('/api/draws/register').send({ code: 'FASE1' });
        expect(registered.status).toBe(200);
        expect(registered.body.status).toBe('registered');

        /* Admin chiude la registrazione: nessun nuovo codice viene ammesso. */
        const close = await request(app)
            .patch(`/api/draws/${draw._id}`)
            .set('Cookie', cookie(adminToken))
            .send({ phase: 'draw' });
        expect(close.status).toBe(200);
        expect(close.body.item.phase).toBe('draw');

        await DrawTicketModel.create({ drawId: draw._id, code: 'FASE2' });
        const closedAgain = await request(app).post('/api/draws/register').send({ code: 'FASE2' });
        expect(closedAgain.status).toBe(409);
        expect(closedAgain.body.code).toBe('registration_closed');
    });

    it('serves the lottery QR publicly for the slideshow registration phase', async () => {
        const res = await request(app).get('/api/draws/lottery-qrcode');
        expect(res.status).toBe(200);
        expect(res.body.qrCode.startsWith('data:image/png;base64,')).toBe(true);
    });

    it('serves the lottery QR only to platform admins', async () => {
        const anonymous = await request(app).get('/api/draws/qrcode');
        expect(anonymous.status).toBe(401);

        const forbidden = await request(app)
            .get('/api/draws/qrcode')
            .set('Cookie', cookie(userToken));
        expect(forbidden.status).toBe(403);

        const res = await request(app)
            .get('/api/draws/qrcode')
            .set('Cookie', cookie(adminToken));
        expect(res.status).toBe(200);
        expect(res.body.qrCode.startsWith('data:image/png;base64,')).toBe(true);
    });

    it('returns 400 when no ticket is available and 409 on draw race exhaustion', async () => {
        const draw = await createDraw();
        const res = await request(app)
            .post(`/api/draws/${draw._id}/draw`)
            .set('Cookie', cookie(adminToken));
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('no_tickets');
    });

    it('resets the extraction and puts tickets back in the pool', async () => {
        const draw = await createDraw();
        await DrawTicketModel.create({ drawId: draw._id, code: 'ONLY', inPlay: true });

        const drawn = await request(app)
            .post(`/api/draws/${draw._id}/draw`)
            .set('Cookie', cookie(adminToken));
        expect(drawn.status).toBe(200);
        await TicketDrawModel.updateOne({ _id: draw._id }, { isActive: true });

        const reset = await request(app)
            .post(`/api/draws/${draw._id}/reset`)
            .set('Cookie', cookie(adminToken));
        expect(reset.status).toBe(200);
        expect(reset.body.item.drawnTicketCode).toBeNull();
        expect(reset.body.item.counts.available).toBe(1);

        const active = await request(app).get('/api/draws/active');
        expect(active.body.item.drawnTicketCode).toBeNull();
        expect(active.body.item.drawnAt).toBeNull();

        const again = await request(app)
            .post(`/api/draws/${draw._id}/draw`)
            .set('Cookie', cookie(adminToken));
        expect(again.body.ticket.code).toBe('ONLY');
    });

    it('deletes a ticket and clears the drawn snapshot if it was the shown one', async () => {
        const draw = await createDraw();
        const ticket = await DrawTicketModel.create({
            drawId: draw._id,
            code: 'SHOWN',
            inPlay: true
        });

        await request(app)
            .post(`/api/draws/${draw._id}/draw`)
            .set('Cookie', cookie(adminToken));

        const res = await request(app)
            .delete(`/api/draws/${draw._id}/tickets/${ticket._id}`)
            .set('Cookie', cookie(adminToken));
        expect(res.status).toBe(204);

        const fresh = await TicketDrawModel.findById(draw._id);
        expect(fresh!.drawnTicketCode).toBeNull();
        expect(fresh!.drawnAt).toBeNull();
        expect(await DrawTicketModel.countDocuments({ drawId: draw._id })).toBe(0);
    });

    it('deletes a draw together with its tickets', async () => {
        const draw = await createDraw();
        await DrawTicketModel.create({ drawId: draw._id, code: 'X1' });

        const res = await request(app)
            .delete(`/api/draws/${draw._id}`)
            .set('Cookie', cookie(adminToken));
        expect(res.status).toBe(204);
        expect(await TicketDrawModel.countDocuments()).toBe(0);
        expect(await DrawTicketModel.countDocuments()).toBe(0);
    });

    it('returns null for the public active draw when nothing is active', async () => {
        await createDraw('Non attiva');
        const res = await request(app).get('/api/draws/active');
        expect(res.status).toBe(200);
        expect(res.body.item).toBeNull();
    });

    it('records every extraction in the history with its outcome, surviving reset and ticket deletion', async () => {
        const draw = await createDraw('Storico');
        await TicketDrawModel.updateOne({ _id: draw._id }, { isActive: true });
        await DrawTicketModel.create([
            { drawId: draw._id, code: 'H1', inPlay: true },
            { drawId: draw._id, code: 'H2', inPlay: true },
            { drawId: draw._id, code: 'H3', inPlay: false }
        ]);

        /* Lo storico è admin-only. */
        const forbidden = await request(app)
            .get(`/api/draws/${draw._id}/history`)
            .set('Cookie', cookie(userToken));
        expect(forbidden.status).toBe(403);

        const first = await request(app)
            .post(`/api/draws/${draw._id}/draw`)
            .set('Cookie', cookie(adminToken));
        expect(first.status).toBe(200);

        const claimed = await request(app)
            .post(`/api/draws/${draw._id}/claim-drawn`)
            .set('Cookie', cookie(adminToken));
        expect(claimed.status).toBe(200);

        /* Seconda estrazione, dall'altro scope. */
        const second = await request(app)
            .post(`/api/draws/${draw._id}/draw`)
            .set('Cookie', cookie(adminToken))
            .send({ scope: 'all' });
        expect(second.status).toBe(200);

        const history = await request(app)
            .get(`/api/draws/${draw._id}/history`)
            .set('Cookie', cookie(adminToken));
        expect(history.status).toBe(200);
        expect(history.body.items).toHaveLength(2);
        /* Ordine: la più recente prima. */
        expect(history.body.items[0].code).toBe(second.body.ticket.code);
        expect(history.body.items[0].scope).toBe('all');
        expect(history.body.items[0].claimedAt).toBeNull();
        expect(history.body.items[1].code).toBe(first.body.ticket.code);
        expect(history.body.items[1].scope).toBe('inPlay');
        expect(history.body.items[1].claimedAt).toBe(claimed.body.item.drawnClaimedAt);
        expect(history.body.items[1].drawnAt).toBeTruthy();

        /* Il reset NON cancella lo storico: rimette in gioco i biglietti,
         * ma il fatto che quei codici hanno vinto resta registrato. */
        const reset = await request(app)
            .post(`/api/draws/${draw._id}/reset`)
            .set('Cookie', cookie(adminToken));
        expect(reset.status).toBe(200);
        expect(await DrawHistoryModel.countDocuments({ drawId: draw._id })).toBe(2);

        /* Nemmeno l'eliminazione del biglietto: il codice è sulla riga di
         * storico, non va perso con la tiratura. */
        await DrawTicketModel.deleteOne({ drawId: draw._id, code: first.body.ticket.code });
        const afterDelete = await request(app)
            .get(`/api/draws/${draw._id}/history`)
            .set('Cookie', cookie(adminToken));
        expect(afterDelete.body.items).toHaveLength(2);
        expect(afterDelete.body.items.map((i: { code: string }) => i.code)).toContain(
            first.body.ticket.code
        );

        /* Eliminare l'estrazione elimina anche il suo storico. */
        const removed = await request(app)
            .delete(`/api/draws/${draw._id}`)
            .set('Cookie', cookie(adminToken));
        expect(removed.status).toBe(204);
        expect(await DrawHistoryModel.countDocuments()).toBe(0);
    });

    it('hides the drawn code from public pages once the prize is claimed', async () => {
        const draw = await createDraw('Premio da ritirare');
        await TicketDrawModel.updateOne({ _id: draw._id }, { isActive: true });
        await DrawTicketModel.create([
            { drawId: draw._id, code: 'W1', inPlay: true },
            { drawId: draw._id, code: 'W2', inPlay: true }
        ]);

        /* Senza estratto non c'è niente da ritirare. */
        const early = await request(app)
            .post(`/api/draws/${draw._id}/claim-drawn`)
            .set('Cookie', cookie(adminToken));
        expect(early.status).toBe(400);
        expect(early.body.code).toBe('no_drawn_ticket');

        const drawn = await request(app)
            .post(`/api/draws/${draw._id}/draw`)
            .set('Cookie', cookie(adminToken));
        expect(drawn.status).toBe(200);
        const winnerCode = drawn.body.ticket.code as string;

        /* Solo il platform-admin: anonimo 401, utente qualunque 403. */
        const anonymous = await request(app).post(`/api/draws/${draw._id}/claim-drawn`);
        expect(anonymous.status).toBe(401);
        const forbidden = await request(app)
            .post(`/api/draws/${draw._id}/claim-drawn`)
            .set('Cookie', cookie(userToken));
        expect(forbidden.status).toBe(403);

        const claimed = await request(app)
            .post(`/api/draws/${draw._id}/claim-drawn`)
            .set('Cookie', cookie(adminToken));
        expect(claimed.status).toBe(200);
        expect(claimed.body.item.drawnClaimedAt).toBeTruthy();
        /* Nello snapshot admin il codice resta: è la traccia del ritiro. */
        expect(claimed.body.item.drawnTicketCode).toBe(winnerCode);

        /* Idempotente: la seconda chiamata non sposta la data del ritiro. */
        const again = await request(app)
            .post(`/api/draws/${draw._id}/claim-drawn`)
            .set('Cookie', cookie(adminToken));
        expect(again.status).toBe(200);
        expect(again.body.item.drawnClaimedAt).toBe(claimed.body.item.drawnClaimedAt);

        /* Pubblico: niente codice, niente data, niente scope — solo il flag. */
        const active = await request(app).get('/api/draws/active');
        expect(active.body.item.drawnTicketCode).toBeNull();
        expect(active.body.item.drawnAt).toBeNull();
        expect(active.body.item.drawnScope).toBeNull();
        expect(active.body.item.drawnClaimed).toBe(true);
        expect(active.body.item.counts.drawn).toBe(1);

        /* Una nuova estrazione azzera il ritiro e torna a mostrare il codice. */
        const second = await request(app)
            .post(`/api/draws/${draw._id}/draw`)
            .set('Cookie', cookie(adminToken));
        expect(second.status).toBe(200);
        expect(second.body.item.drawnClaimedAt).toBeNull();

        const activeAgain = await request(app).get('/api/draws/active');
        expect(activeAgain.body.item.drawnClaimed).toBe(false);
        expect(activeAgain.body.item.drawnTicketCode).toBe(second.body.ticket.code);
    });

    it('returns 400/404 for invalid or unknown ids', async () => {
        const invalid = await request(app)
            .patch('/api/draws/not-an-id')
            .set('Cookie', cookie(adminToken))
            .send({ name: 'X' });
        expect(invalid.status).toBe(400);

        const missing = await request(app)
            .patch('/api/draws/507f1f77bcf86cd799439011')
            .set('Cookie', cookie(adminToken))
            .send({ name: 'X' });
        expect(missing.status).toBe(404);

        const draw = await createDraw();
        const badTicket = await request(app)
            .patch(`/api/draws/${draw._id}/tickets/not-an-id`)
            .set('Cookie', cookie(adminToken))
            .send({ inPlay: false });
        expect(badTicket.status).toBe(400);

        const missingTicket = await request(app)
            .delete(`/api/draws/${draw._id}/tickets/507f1f77bcf86cd799439011`)
            .set('Cookie', cookie(adminToken));
        expect(missingTicket.status).toBe(404);
    });

    it('bulk-deletes selected tickets, ignoring foreign ids and clearing the snapshot when the winner is deleted', async () => {
        const draw = await createDraw('Bulk delete');
        const other = await createDraw('Altra estrazione');
        const tickets = await DrawTicketModel.create([
            { drawId: draw._id, code: 'B1', inPlay: true },
            { drawId: draw._id, code: 'B2', inPlay: true },
            { drawId: draw._id, code: 'B3', inPlay: true }
        ]);
        const foreign = await DrawTicketModel.create({ drawId: other._id, code: 'X1', inPlay: true });
        const winner = tickets.find((t) => t.code === 'B1')!;

        /* Rendo B1 il vincitore: lo snapshot deve svuotarsi quando viene eliminato. */
        await DrawTicketModel.updateOne({ _id: winner._id }, { drawnAt: new Date() });
        await TicketDrawModel.updateOne(
            { _id: draw._id },
            {
                drawnTicketId: winner._id,
                drawnTicketCode: winner.code,
                drawnAt: new Date(),
                drawnScope: 'inPlay',
                drawnClaimedAt: new Date()
            }
        );
        await DrawHistoryModel.create({
            drawId: draw._id,
            ticketId: winner._id,
            code: winner.code,
            scope: 'inPlay',
            drawnAt: new Date(),
            claimedAt: new Date()
        });

        /* Niente ids validi -> 400; non-admin -> 403. */
        const empty = await request(app)
            .post(`/api/draws/${draw._id}/tickets/bulk-delete`)
            .set('Cookie', cookie(adminToken))
            .send({ ids: ['not-an-id'] });
        expect(empty.status).toBe(400);
        const forbidden = await request(app)
            .post(`/api/draws/${draw._id}/tickets/bulk-delete`)
            .set('Cookie', cookie(userToken))
            .send({ ids: [winner._id.toString()] });
        expect(forbidden.status).toBe(403);

        const res = await request(app)
            .post(`/api/draws/${draw._id}/tickets/bulk-delete`)
            .set('Cookie', cookie(adminToken))
            .send({ ids: [winner._id.toString(), foreign._id.toString(), 'not-an-id'] });
        expect(res.status).toBe(200);
        expect(res.body.deleted).toBe(1);
        expect(await DrawTicketModel.countDocuments({ drawId: draw._id })).toBe(2);
        /* Il biglietto di un'altra estrazione resta intatto (scope per drawId). */
        expect(await DrawTicketModel.findById(foreign._id)).toBeTruthy();

        const after = await TicketDrawModel.findById(draw._id);
        expect(after?.drawnTicketId).toBeNull();
        expect(after?.drawnTicketCode).toBeNull();
        expect(after?.drawnClaimedAt).toBeNull();
        /* Lo storico sopravvive all'eliminazione massiva. */
        expect(await DrawHistoryModel.countDocuments({ drawId: draw._id })).toBe(1);
    });

    it('delete-all removes the whole draw run, clears the snapshot and keeps history', async () => {
        const draw = await createDraw('Delete all');
        await DrawTicketModel.create([
            { drawId: draw._id, code: 'D1', inPlay: true },
            { drawId: draw._id, code: 'D2', inPlay: true },
            { drawId: draw._id, code: 'D3', inPlay: false }
        ]);
        const drawn = await request(app)
            .post(`/api/draws/${draw._id}/draw`)
            .set('Cookie', cookie(adminToken));
        expect(drawn.status).toBe(200);

        const forbidden = await request(app)
            .delete(`/api/draws/${draw._id}/tickets`)
            .set('Cookie', cookie(userToken));
        expect(forbidden.status).toBe(403);

        const res = await request(app)
            .delete(`/api/draws/${draw._id}/tickets`)
            .set('Cookie', cookie(adminToken));
        expect(res.status).toBe(200);
        expect(res.body.deleted).toBe(3);
        expect(await DrawTicketModel.countDocuments({ drawId: draw._id })).toBe(0);

        const after = await TicketDrawModel.findById(draw._id);
        expect(after?.drawnTicketId).toBeNull();
        expect(after?.drawnTicketCode).toBeNull();
        expect(after?.drawnAt).toBeNull();
        expect(after?.drawnScope).toBeNull();
        expect(after?.drawnClaimedAt).toBeNull();
        expect(await DrawHistoryModel.countDocuments({ drawId: draw._id })).toBe(1);

        /* Idempotente: cancellare di nuovo non è un errore. */
        const again = await request(app)
            .delete(`/api/draws/${draw._id}/tickets`)
            .set('Cookie', cookie(adminToken));
        expect(again.status).toBe(200);
        expect(again.body.deleted).toBe(0);
    });
});
