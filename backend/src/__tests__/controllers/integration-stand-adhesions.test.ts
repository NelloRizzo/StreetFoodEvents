import * as argon2 from 'argon2';
import type { Express } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { EventModel } from '../../models/event.model';
import { RoleModel } from '../../models/role.model';
import { SessionModel } from '../../models/session.model';
import { StandAdhesionModel } from '../../models/stand-adhesion.model';
import { StandModel } from '../../models/stand.model';
import { UserModel } from '../../models/user.model';
import { UserRoleModel } from '../../models/user-role.model';
import {
    generateSessionToken,
    getSessionExpiryDate,
    hashSessionToken
} from '../../utils/session';
import { createTestApp } from '../helpers/test-app';

let app: Express;
async function createPlatformAdminSession() {
    const user = await UserModel.create({
        firstName: 'Platform',
        lastName: 'Admin',
        email: `pa-${Date.now()}-${Math.random().toString(36).slice(2)}@test.com`,
        passwordHash: await argon2.hash('Password123!'),
        isActive: true
    });
    const sessionToken = generateSessionToken();
    await SessionModel.create({ userId: user._id, tokenHash: hashSessionToken(sessionToken), expiresAt: getSessionExpiryDate(), lastActivityAt: new Date() });
    const role = await RoleModel.create({ name: 'Platform Admin', scope: 'platform', slug: 'platform-admin', permissions: [], isSystem: true, isActive: true });
    await UserRoleModel.create({ userId: user._id, roleId: role._id, isActive: true });
    return sessionToken;
}


async function createAuthSession(scope: 'admin' | 'stand') {
    const user = await UserModel.create({
        firstName: 'Adh',
        lastName: 'User',
        email: `adh-${scope}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.com`,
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

async function setupEnvironment() {
    app = createTestApp();
    const { user: adminUser, sessionToken: adminToken } = await createAuthSession('admin');
    const { user: standUser, sessionToken: standToken } = await createAuthSession('stand');

    const event = await EventModel.create({
        name: 'Wizard Event',
        location: { label: 'Loc', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } },
        startDate: new Date('2026-09-01'),
        endDate: new Date('2026-09-07'),
        currencyName: 'StreetCoin',
        exchangeRate: 2,
        participationFee: 150,
        deposit: 300,
        feeBands: [{ maxAmount: 1000, feePercent: 10, feeFlat: 20 }],
        cashPaymentsEnabled: true,
        regulationDocument: {
            url: 'https://example.com/regolamento.pdf',
            publicId: 'regolamento-1',
            format: 'pdf',
            bytes: 2048,
            originalName: 'regolamento.pdf'
        }
    });

    const eventAdminRole = await RoleModel.create({
        name: 'Event Admin',
        scope: 'event',
        slug: 'event-admin',
        permissions: ['events:read', 'events:update'],
        isSystem: true,
        isActive: true
    });

    const standRole = await RoleModel.create({
        name: 'Stand Admin',
        scope: 'stand',
        slug: 'stand-admin',
        permissions: ['stands:read', 'stands:update'],
        isSystem: true,
        isActive: true
    });

    await UserRoleModel.create({
        userId: adminUser._id,
        roleId: eventAdminRole._id,
        eventId: event._id,
        isActive: true
    });

    const stand = await StandModel.create({
        name: 'Stand Burger',
        description: 'Panini al burger',
        eventIds: [event._id],
        numbers: [{ eventId: event._id, number: 1 }]
    });

    await UserRoleModel.create({
        userId: standUser._id,
        roleId: standRole._id,
        standId: stand._id,
        isActive: true
    });

    return { adminToken, standToken, event, stand, standUser, adminUser };
}

const completePayload = (standId: string) => ({
    standId,
    standName: 'Stand Burger',
    standType: 'food',
    slogan: 'Il meglio del burger',
    description: 'Descrizione dello stand',
    contactName: 'Mario Rossi',
    contactEmail: 'mario@example.com',
    contactPhone: '3331234567',
    products: [
        {
            name: 'Burger classico',
            description: 'Burger 100% manzo',
            price: 8,
            ingredients: 'Pane, manzo, formaggio',
            allergens: ['gluten', 'milk'],
            isFrozen: false
        }
    ],
    haccpConfirmed: true,
    haccpNote: 'STP in regola',
    acceptsPointLight: true,
    energyNeeds: [{ equipment: 'Friggitrice', powerKw: 3, connectionType: 'monofase' }],
    participationFeeAccepted: true,
    depositAccepted: true,
    feesAccepted: true,
    regulationAccepted: true,
    exclusionAccepted: true,
    signature: 'Mario Rossi'
});

describe('Integration — Stand Adhesions', () => {
    it('create: admin creates adhesion for an event', async () => {
        const { adminToken, event, stand } = await setupEnvironment();

        const res = await request(app)
            .post(`/api/events/${event._id}/adhesions`)
            .set('Cookie', [`sid=${adminToken}`])
            .send(completePayload(stand._id.toString()));

        expect(res.status).toBe(201);
        expect(res.body.item).toMatchObject({
            status: 'draft',
            standName: 'Stand Burger',
            signature: 'Mario Rossi'
        });
        expect(res.body.item.standId).toBe(stand._id.toString());
    });

    /* La descrizione dello stand e dei prodotti embedded viene resa come
       markup nella pagina di gestione: si sanifica in scrittura e in lettura
       anche se il wizard non ha un editor ricco, perche' l'HTML si puo'
       incollare comunque nel campo. */
    it('sanitizes the stand and product descriptions', async () => {
        const { adminToken, event, stand } = await setupEnvironment();

        const payload = completePayload(stand._id.toString()) as Record<string, unknown>;
        payload.description = '<p>Buono</p><script>alert(1)</script>';
        payload.products = [
            {
                name: 'Burger classico',
                description: '<p>Manzo</p><script>alert(1)</script>',
                price: 8,
                ingredients: 'Pane, manzo',
                allergens: ['gluten'],
                isFrozen: false
            }
        ];

        const res = await request(app)
            .post(`/api/events/${event._id}/adhesions`)
            .set('Cookie', [`sid=${adminToken}`])
            .send(payload);

        expect(res.status).toBe(201);
        expect(res.body.item.description).toContain('<p>Buono</p>');
        expect(res.body.item.description).not.toContain('<script');
        expect(res.body.item.description).not.toContain('alert');
        const product = res.body.item.products[0];
        expect(product.description).toContain('<p>Manzo</p>');
        expect(product.description).not.toContain('<script');
        expect(product.description).not.toContain('alert');
    });

    it('create: plasticFreePractices round-trips with computed score', async () => {
        const { adminToken, event, stand } = await setupEnvironment();

        const payload = completePayload(stand._id.toString()) as Record<string, unknown>;
        payload.plasticFreePractices = ['compostable-plates', 'compostable-cups', 'digital-menu'];

        const res = await request(app)
            .post(`/api/events/${event._id}/adhesions`)
            .set('Cookie', [`sid=${adminToken}`])
            .send(payload);

        expect(res.status).toBe(201);
        expect(res.body.item.plasticFreePractices).toEqual(['compostable-plates', 'compostable-cups', 'digital-menu']);
        expect(res.body.item.plasticFreeScore).toBe(5);

        const id = res.body.item.id;
        const getRes = await request(app)
            .get(`/api/events/${event._id}/adhesions/${id}`)
            .set('Cookie', [`sid=${adminToken}`]);
        expect(getRes.status).toBe(200);
        expect(getRes.body.item.plasticFreePractices).toEqual(['compostable-plates', 'compostable-cups', 'digital-menu']);
        expect(getRes.body.item.plasticFreeScore).toBe(5);

        const patchRes = await request(app)
            .patch(`/api/events/${event._id}/adhesions/${id}`)
            .set('Cookie', [`sid=${adminToken}`])
            .send({ plasticFreePractices: ['used-oil-container'] });
        expect(patchRes.status).toBe(200);
        expect(patchRes.body.item.plasticFreePractices).toEqual(['used-oil-container']);
        expect(patchRes.body.item.plasticFreeScore).toBe(1);
    });

    it('foodWastePractices round-trips with computed score, separately from plastic free', async () => {
        const { adminToken, event, stand } = await setupEnvironment();

        const payload = completePayload(stand._id.toString()) as Record<string, unknown>;
        payload.plasticFreePractices = ['compostable-plates'];
        payload.foodWastePractices = ['purchase-planning', 'fifo-labelling', 'donate-surplus'];

        const res = await request(app)
            .post(`/api/events/${event._id}/adhesions`)
            .set('Cookie', [`sid=${adminToken}`])
            .send(payload);

        expect(res.status).toBe(201);
        expect(res.body.item.foodWastePractices).toEqual(['purchase-planning', 'fifo-labelling', 'donate-surplus']);
        /* 2 + 2 + 2 */
        expect(res.body.item.foodWasteScore).toBe(6);
        /* Le due liste restano indipendenti. */
        expect(res.body.item.plasticFreePractices).toEqual(['compostable-plates']);
        expect(res.body.item.plasticFreeScore).toBe(2);

        const id = res.body.item.id;
        const patchRes = await request(app)
            .patch(`/api/events/${event._id}/adhesions/${id}`)
            .set('Cookie', [`sid=${adminToken}`])
            .send({ foodWastePractices: ['waste-log'] });
        expect(patchRes.status).toBe(200);
        expect(patchRes.body.item.foodWastePractices).toEqual(['waste-log']);
        expect(patchRes.body.item.foodWasteScore).toBe(1);
        expect(patchRes.body.item.plasticFreePractices).toEqual(['compostable-plates']);
    });

    /* Le due pratiche ricategorizzate (km0 e documentazione sprechi) erano nella
     * lista plastic free: senza normalizzazione in lettura un'adesione gia'
     * salvata perderebbe il punteggio, perche' l'enum non accetta piu' le
     * chiavi vecchie. */
    it('normalizes the legacy plastic-free keys into the food waste list', async () => {
        const { adminToken, event, stand } = await setupEnvironment();

        const payload = completePayload(stand._id.toString()) as Record<string, unknown>;
        const res = await request(app)
            .post(`/api/events/${event._id}/adhesions`)
            .set('Cookie', [`sid=${adminToken}`])
            .send(payload);
        expect(res.status).toBe(201);

        /* Scrive direttamente le vecchie chiavi, come farebbe un record gia'
         * salvato prima della riorganizzazione (enum non applicato in lettura). */
        await StandAdhesionModel.updateOne(
            { _id: res.body.item.id },
            {
                $set: {
                    plasticFreePractices: ['compostable-plates', 'km0-ingredients', 'waste-reduction-docs'],
                    foodWastePractices: []
                }
            }
        );

        const getRes = await request(app)
            .get(`/api/events/${event._id}/adhesions/${res.body.item.id}`)
            .set('Cookie', [`sid=${adminToken}`]);
        expect(getRes.status).toBe(200);
        expect(getRes.body.item.plasticFreePractices).toEqual(['compostable-plates']);
        expect(getRes.body.item.plasticFreeScore).toBe(2);
        expect(getRes.body.item.foodWastePractices).toEqual(['local-suppliers', 'waste-log']);
        /* 1 + 1 */
        expect(getRes.body.item.foodWasteScore).toBe(2);
    });

    it('create: admin links adhesion by stand NAME (resolved to id)', async () => {
        const { adminToken, event, stand } = await setupEnvironment();

        const payload = completePayload(stand.name) as Partial<ReturnType<typeof completePayload>> & { standId?: string };
        payload.standId = stand.name;

        const res = await request(app)
            .post(`/api/events/${event._id}/adhesions`)
            .set('Cookie', [`sid=${adminToken}`])
            .send(payload);

        expect(res.status).toBe(201);
        expect(res.body.item.standId).toBe(stand._id.toString());
        expect(res.body.item.standName).toBe('Stand Burger');
    });

    it('create: unknown stand name → 400', async () => {
        const { adminToken, event, stand } = await setupEnvironment();

        const payload = completePayload(stand.name) as Partial<ReturnType<typeof completePayload>> & { standId?: string };
        payload.standId = 'Stand Inesistente';

        const res = await request(app)
            .post(`/api/events/${event._id}/adhesions`)
            .set('Cookie', [`sid=${adminToken}`])
            .send(payload);

        expect(res.status).toBe(400);
    });

    it('create: stand user cannot attach an adhesion to another stand (403)', async () => {
        const { standToken, event } = await setupEnvironment();
        const otherStand = await StandModel.create({
            name: 'Altro Stand',
            eventIds: [event._id],
            numbers: [{ eventId: event._id, number: 2 }]
        });

        const res = await request(app)
            .post(`/api/events/${event._id}/adhesions`)
            .set('Cookie', [`sid=${standToken}`])
            .send(completePayload(otherStand._id.toString()));

        expect(res.status).toBe(403);
    });

    it('create: stand user creates adhesion for own stand (201)', async () => {
        const { standToken, event, stand } = await setupEnvironment();

        const res = await request(app)
            .post(`/api/events/${event._id}/adhesions`)
            .set('Cookie', [`sid=${standToken}`])
            .send(completePayload(stand._id.toString()));

        expect(res.status).toBe(201);
        expect(res.body.item.status).toBe('draft');
    });

    it('list: admin sees all, stand user sees only own', async () => {
        const { adminToken, standToken, event, stand } = await setupEnvironment();
        const otherStand = await StandModel.create({
            name: 'Altro Stand',
            eventIds: [event._id],
            numbers: [{ eventId: event._id, number: 2 }]
        });

        await request(app)
            .post(`/api/events/${event._id}/adhesions`)
            .set('Cookie', [`sid=${standToken}`])
            .send(completePayload(stand._id.toString()));

        const payload = completePayload(otherStand._id.toString()) as Partial<ReturnType<typeof completePayload>> & { standId?: string };
        delete payload.standId;
        await StandAdhesionModel.create({
            eventId: event._id,
            standId: otherStand._id,
            standName: payload.standName,
            standType: payload.standType,
            status: 'submitted',
            haccpConfirmed: true,
            acceptsPointLight: true,
            participationFeeAccepted: true,
            depositAccepted: true,
            regulationAccepted: true,
            exclusionAccepted: true,
            signature: payload.signature,
            submittedAt: new Date()
        });

        const adminRes = await request(app)
            .get(`/api/events/${event._id}/adhesions`)
            .set('Cookie', [`sid=${adminToken}`]);
        expect(adminRes.status).toBe(200);
        expect(adminRes.body.items).toHaveLength(2);

        const standRes = await request(app)
            .get(`/api/events/${event._id}/adhesions`)
            .set('Cookie', [`sid=${standToken}`]);
        expect(standRes.status).toBe(200);
        expect(standRes.body.items).toHaveLength(1);
        expect(standRes.body.items[0].standId).toBe(stand._id.toString());
    });

    it('submit: incomplete adhesion → 400 with missing fields', async () => {
        const { adminToken, event } = await setupEnvironment();
        const res = await request(app)
            .post(`/api/events/${event._id}/adhesions`)
            .set('Cookie', [`sid=${adminToken}`])
            .send({ standName: 'Stand incompleto', signature: 'Firma sola' });
        const adhesionId = res.body.item.id;

        const submitRes = await request(app)
            .post(`/api/events/${event._id}/adhesions/${adhesionId}/submit`)
            .set('Cookie', [`sid=${adminToken}`]);
        expect(submitRes.status).toBe(400);
        expect(submitRes.body.message).toMatch(/Compilazione incompleta/);
    });

    it('submit: fees acceptance required when event has feeBands', async () => {
        const { adminToken, event, stand } = await setupEnvironment();
        const payload = completePayload(stand._id.toString()) as Partial<ReturnType<typeof completePayload>> & { feesAccepted?: boolean };
        delete payload.feesAccepted;

        const created = await request(app)
            .post(`/api/events/${event._id}/adhesions`)
            .set('Cookie', [`sid=${adminToken}`])
            .send(payload);
        expect(created.status).toBe(201);

        const submitRes = await request(app)
            .post(`/api/events/${event._id}/adhesions/${created.body.item.id}/submit`)
            .set('Cookie', [`sid=${adminToken}`]);
        expect(submitRes.status).toBe(400);
        expect(submitRes.body.message).toMatch(/accettazione dei fee/);
    });

    it('submit: fee/caparra not required when event has no participationFee/deposit', async () => {
        const { adminToken } = await setupEnvironment();
        const bareEvent = await EventModel.create({
            name: 'Bare Event',
            location: { label: 'Loc', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } },
            startDate: new Date('2027-01-01'),
            endDate: new Date('2027-01-05'),
            currencyName: 'Coin',
            regulationDocument: {
                url: 'https://example.com/regolamento.pdf',
                publicId: 'regolamento-bare',
                format: 'pdf',
                bytes: 2048,
                originalName: 'regolamento.pdf'
            }
        });

        const payload = completePayload('') as Partial<ReturnType<typeof completePayload>> & { standId?: string };
        delete payload.standId;
        delete payload.participationFeeAccepted;
        delete payload.depositAccepted;

        const created = await request(app)
            .post(`/api/events/${bareEvent._id}/adhesions`)
            .set('Cookie', [`sid=${adminToken}`])
            .send(payload);
        expect(created.status).toBe(201);

        const submitRes = await request(app)
            .post(`/api/events/${bareEvent._id}/adhesions/${created.body.item.id}/submit`)
            .set('Cookie', [`sid=${adminToken}`]);
        expect(submitRes.status).toBe(200);
        expect(submitRes.body.item.status).toBe('submitted');
    });

    it('referente: nome required for all; email required for new stand; email-or-phone for linked stand', async () => {
        const { adminToken, event, stand } = await setupEnvironment();

        const noNamePayload = { ...completePayload(stand._id.toString()), contactName: '' };
        const noNameCreated = await request(app)
            .post(`/api/events/${event._id}/adhesions`)
            .set('Cookie', [`sid=${adminToken}`])
            .send(noNamePayload);
        await request(app)
            .post(`/api/events/${event._id}/adhesions/${noNameCreated.body.item.id}/submit`)
            .set('Cookie', [`sid=${adminToken}`]);
        const noNameSubmit = await request(app)
            .post(`/api/events/${event._id}/adhesions/${noNameCreated.body.item.id}/submit`)
            .set('Cookie', [`sid=${adminToken}`]);
        expect(noNameSubmit.status).toBe(400);
        expect(noNameSubmit.body.message).toMatch(/nome del referente/);

        const linkedNoContact = { ...completePayload(stand._id.toString()), contactEmail: '', contactPhone: '' };
        const linkedCreated = await request(app)
            .post(`/api/events/${event._id}/adhesions`)
            .set('Cookie', [`sid=${adminToken}`])
            .send(linkedNoContact);
        const linkedSubmit = await request(app)
            .post(`/api/events/${event._id}/adhesions/${linkedCreated.body.item.id}/submit`)
            .set('Cookie', [`sid=${adminToken}`]);
        expect(linkedSubmit.status).toBe(400);
        expect(linkedSubmit.body.message).toMatch(/email o telefono del referente/);

        const linkedPhoneOnly = { ...completePayload(stand._id.toString()), contactEmail: '' };
        const phoneCreated = await request(app)
            .post(`/api/events/${event._id}/adhesions`)
            .set('Cookie', [`sid=${adminToken}`])
            .send(linkedPhoneOnly);
        const phoneSubmit = await request(app)
            .post(`/api/events/${event._id}/adhesions/${phoneCreated.body.item.id}/submit`)
            .set('Cookie', [`sid=${adminToken}`]);
        expect(phoneSubmit.status).toBe(200);

        const newNoEmail = completePayload('') as Partial<ReturnType<typeof completePayload>> & { standId?: string };
        delete newNoEmail.standId;
        newNoEmail.contactEmail = '';
        const newCreated = await request(app)
            .post(`/api/events/${event._id}/adhesions`)
            .set('Cookie', [`sid=${adminToken}`])
            .send(newNoEmail);
        const newSubmit = await request(app)
            .post(`/api/events/${event._id}/adhesions/${newCreated.body.item.id}/submit`)
            .set('Cookie', [`sid=${adminToken}`]);
        expect(newSubmit.status).toBe(400);
        expect(newSubmit.body.message).toMatch(/email del referente/);
    });

    it('submit: complete adhesion → submitted; approve by event-admin → approved; edit → 409', async () => {
        const { adminToken, event, stand } = await setupEnvironment();
        const created = await request(app)
            .post(`/api/events/${event._id}/adhesions`)
            .set('Cookie', [`sid=${adminToken}`])
            .send(completePayload(stand._id.toString()));
        const adhesionId = created.body.item.id;

        const submitRes = await request(app)
            .post(`/api/events/${event._id}/adhesions/${adhesionId}/submit`)
            .set('Cookie', [`sid=${adminToken}`]);
        expect(submitRes.status).toBe(200);
        expect(submitRes.body.item.status).toBe('submitted');

        const approveRes = await request(app)
            .post(`/api/events/${event._id}/adhesions/${adhesionId}/approve`)
            .set('Cookie', [`sid=${adminToken}`])
            .send({ reviewNote: 'Ok' });
        expect(approveRes.status).toBe(200);
        expect(approveRes.body.item.status).toBe('approved');
        expect(approveRes.body.item.reviewNote).toBe('Ok');

        const editRes = await request(app)
            .patch(`/api/events/${event._id}/adhesions/${adhesionId}`)
            .set('Cookie', [`sid=${adminToken}`])
            .send({ slogan: 'nuovo slogan' });
        expect(editRes.status).toBe(409);
    });

    it('withdraw: submitted → draft', async () => {
        const { adminToken, event, stand } = await setupEnvironment();
        const created = await request(app)
            .post(`/api/events/${event._id}/adhesions`)
            .set('Cookie', [`sid=${adminToken}`])
            .send(completePayload(stand._id.toString()));
        const adhesionId = created.body.item.id;

        await request(app)
            .post(`/api/events/${event._id}/adhesions/${adhesionId}/submit`)
            .set('Cookie', [`sid=${adminToken}`]);

        const withdrawRes = await request(app)
            .post(`/api/events/${event._id}/adhesions/${adhesionId}/withdraw`)
            .set('Cookie', [`sid=${adminToken}`]);
        expect(withdrawRes.status).toBe(200);
        expect(withdrawRes.body.item.status).toBe('draft');
        expect(withdrawRes.body.item.submittedAt).toBeNull();
    });

    it('reject: requires event-admin; sets reviewNote', async () => {
        const { adminToken, event, stand } = await setupEnvironment();
        const created = await request(app)
            .post(`/api/events/${event._id}/adhesions`)
            .set('Cookie', [`sid=${adminToken}`])
            .send(completePayload(stand._id.toString()));
        const adhesionId = created.body.item.id;

        const rejectRes = await request(app)
            .post(`/api/events/${event._id}/adhesions/${adhesionId}/reject`)
            .set('Cookie', [`sid=${adminToken}`])
            .send({ reviewNote: 'Manca licenza' });
        expect(rejectRes.status).toBe(200);
        expect(rejectRes.body.item.status).toBe('rejected');
        expect(rejectRes.body.item.reviewNote).toBe('Manca licenza');
    });

    it('integration: event-admin requests integration with note; stand edits and resubmits', async () => {
        const { adminToken, event, stand } = await setupEnvironment();
        const created = await request(app)
            .post(`/api/events/${event._id}/adhesions`)
            .set('Cookie', [`sid=${adminToken}`])
            .send(completePayload(stand._id.toString()));
        const adhesionId = created.body.item.id;

        await request(app)
            .post(`/api/events/${event._id}/adhesions/${adhesionId}/submit`)
            .set('Cookie', [`sid=${adminToken}`]);

        const missingNoteRes = await request(app)
            .post(`/api/events/${event._id}/adhesions/${adhesionId}/integration`)
            .set('Cookie', [`sid=${adminToken}`]);
        expect(missingNoteRes.status).toBe(400);

        const integrateRes = await request(app)
            .post(`/api/events/${event._id}/adhesions/${adhesionId}/integration`)
            .set('Cookie', [`sid=${adminToken}`])
            .send({ reviewNote: 'Manca il logo dello stand' });
        expect(integrateRes.status).toBe(200);
        expect(integrateRes.body.item.status).toBe('integration');
        expect(integrateRes.body.item.reviewNote).toBe('Manca il logo dello stand');

        const editRes = await request(app)
            .patch(`/api/events/${event._id}/adhesions/${adhesionId}`)
            .set('Cookie', [`sid=${adminToken}`])
            .send({ logo: null });
        expect(editRes.status).toBe(200);
        expect(editRes.body.item.status).toBe('integration');

        const resubmitRes = await request(app)
            .post(`/api/events/${event._id}/adhesions/${adhesionId}/submit`)
            .set('Cookie', [`sid=${adminToken}`]);
        expect(resubmitRes.status).toBe(200);
        expect(resubmitRes.body.item.status).toBe('submitted');
        expect(resubmitRes.body.item.reviewNote).toBeNull();
        expect(resubmitRes.body.item.reviewedAt).toBeNull();
    });

    it('approve: stand user without event role → 403', async () => {
        const { standToken, event, stand } = await setupEnvironment();
        const created = await request(app)
            .post(`/api/events/${event._id}/adhesions`)
            .set('Cookie', [`sid=${standToken}`])
            .send(completePayload(stand._id.toString()));
        const adhesionId = created.body.item.id;

        const approveRes = await request(app)
            .post(`/api/events/${event._id}/adhesions/${adhesionId}/approve`)
            .set('Cookie', [`sid=${standToken}`]);
        expect(approveRes.status).toBe(403);
    });

    it('events: participationFee and deposit round-trip through create and read', async () => {
        app = createTestApp();
        await setupEnvironment();
        const adminToken = await createPlatformAdminSession();

        const createRes = await request(app)
            .post('/api/events')
            .set('Cookie', [`sid=${adminToken}`])
            .send({
                name: 'Fee Event',
                location: { label: 'Loc', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } },
                startDate: '2026-10-01',
                endDate: '2026-10-05',
                currencyName: 'Coin',
                participationFee: 200,
                deposit: 250
            });
        expect(createRes.status).toBe(201);
        expect(createRes.body.item.participationFee).toBe(200);
        expect(createRes.body.item.deposit).toBe(250);

        const eventId = createRes.body.item.id;
        const getRes = await request(app).get(`/api/events/${eventId}`);
        expect(getRes.body.item.participationFee).toBe(200);
        expect(getRes.body.item.deposit).toBe(250);
    });

    it('events: participationFeeDeadline and depositDeadline round-trip through create and read', async () => {
        app = createTestApp();
        await setupEnvironment();
        const adminToken = await createPlatformAdminSession();

        const createRes = await request(app)
            .post('/api/events')
            .set('Cookie', [`sid=${adminToken}`])
            .send({
                name: 'Deadline Event',
                location: { label: 'Loc', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } },
                startDate: '2026-10-01',
                endDate: '2026-10-05',
                currencyName: 'Coin',
                participationFee: 200,
                deposit: 250,
                participationFeeDeadline: '2026-09-15',
                depositDeadline: '2026-08-15'
            });
        expect(createRes.status).toBe(201);
        expect(createRes.body.item.participationFeeDeadline).toMatch(/^2026-09-15/);
        expect(createRes.body.item.depositDeadline).toMatch(/^2026-08-15/);

        const eventId = createRes.body.item.id;
        const getRes = await request(app).get(`/api/events/${eventId}`);
        expect(getRes.body.item.participationFeeDeadline).toMatch(/^2026-09-15/);
        expect(getRes.body.item.depositDeadline).toMatch(/^2026-08-15/);
    });

    it('create: anonymous user creates adhesion for a NEW stand (201 + accessToken, no auth)', async () => {
        const { event } = await setupEnvironment();
        const payload = completePayload('') as Partial<ReturnType<typeof completePayload>> & { standId?: string };
        delete payload.standId;

        const res = await request(app)
            .post(`/api/events/${event._id}/adhesions`)
            .send(payload);

        expect(res.status).toBe(201);
        expect(res.body.item).toMatchObject({
            status: 'draft',
            standId: null,
            userId: null,
            standName: 'Stand Burger',
            signature: 'Mario Rossi'
        });
        expect(typeof res.body.accessToken).toBe('string');
        expect(res.body.accessToken.length).toBeGreaterThan(16);
    });

    it('create: anonymous user cannot attach an adhesion to an existing stand (403)', async () => {
        const { event, stand } = await setupEnvironment();

        const res = await request(app)
            .post(`/api/events/${event._id}/adhesions`)
            .send(completePayload(stand._id.toString()));

        expect(res.status).toBe(403);
    });

    it('create: event without regulationDocument → 400', async () => {
        const { adminToken } = await setupEnvironment();
        const bareEvent = await EventModel.create({
            name: 'Bare Event',
            location: { label: 'Loc', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } },
            startDate: new Date('2027-01-01'),
            endDate: new Date('2027-01-05'),
            currencyName: 'Coin'
        });

        const res = await request(app)
            .post(`/api/events/${bareEvent._id}/adhesions`)
            .set('Cookie', [`sid=${adminToken}`])
            .send(completePayload(''));

        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/regolamento/);
    });

    it('mine: anonymous resumes own adhesion via access token header', async () => {
        const { event } = await setupEnvironment();
        const payload = completePayload('') as Partial<ReturnType<typeof completePayload>> & { standId?: string };
        delete payload.standId;

        const created = await request(app)
            .post(`/api/events/${event._id}/adhesions`)
            .send(payload);
        const accessToken = created.body.accessToken as string;
        const adhesionId = created.body.item.id;

        const mineRes = await request(app)
            .get(`/api/events/${event._id}/adhesions/mine`)
            .set('x-access-token', accessToken);
        expect(mineRes.status).toBe(200);
        expect(mineRes.body.item.id).toBe(adhesionId);

        const wrongRes = await request(app)
            .get(`/api/events/${event._id}/adhesions/mine`)
            .set('x-access-token', 'wrong-token');
        expect(wrongRes.status).toBe(200);
        expect(wrongRes.body.item).toBeNull();
    });

    it('submit: anonymous new-stand adhesion creates an inactive user (or reuses existing email)', async () => {
        const { event } = await setupEnvironment();
        const payload = completePayload('') as Partial<ReturnType<typeof completePayload>> & { standId?: string };
        delete payload.standId;

        const created = await request(app)
            .post(`/api/events/${event._id}/adhesions`)
            .send(payload);
        const accessToken = created.body.accessToken as string;
        const adhesionId = created.body.item.id;

        const userCountBefore = await UserModel.countDocuments({ email: 'mario@example.com' });

        const submitRes = await request(app)
            .post(`/api/events/${event._id}/adhesions/${adhesionId}/submit`)
            .set('x-access-token', accessToken);
        expect(submitRes.status).toBe(200);
        expect(submitRes.body.item.status).toBe('submitted');
        expect(submitRes.body.item.userId).toBeTruthy();
        expect(typeof submitRes.body.activationUrl === 'string' || submitRes.body.activationUrl === null).toBe(true);

        const user = await UserModel.findOne({ email: 'mario@example.com' }).select('+passwordHash +activationTokenHash');
        expect(user).toBeTruthy();
        expect(user!.isActive).toBe(false);
        expect(user!.passwordHash).toBeNull();
        expect(user!.activationTokenHash).toBeTruthy();
        expect(userCountBefore).toBe(0);

        const userRole = await UserRoleModel.countDocuments({ userId: user!._id });
        expect(userRole).toBe(0);
    });

    it('approve: new-stand adhesion creates the Stand, links it and grants stand-admin to the owner', async () => {
        const { adminToken, event } = await setupEnvironment();
        const payload = completePayload('') as Partial<ReturnType<typeof completePayload>> & { standId?: string };
        delete payload.standId;

        const created = await request(app)
            .post(`/api/events/${event._id}/adhesions`)
            .send(payload);
        const accessToken = created.body.accessToken as string;
        const adhesionId = created.body.item.id;

        await request(app)
            .post(`/api/events/${event._id}/adhesions/${adhesionId}/submit`)
            .set('x-access-token', accessToken);

        const approveRes = await request(app)
            .post(`/api/events/${event._id}/adhesions/${adhesionId}/approve`)
            .set('Cookie', [`sid=${adminToken}`]);
        expect(approveRes.status).toBe(200);
        expect(approveRes.body.item.status).toBe('approved');
        expect(approveRes.body.item.standId).toBeTruthy();

        const stand = await StandModel.findById(approveRes.body.item.standId);
        expect(stand).toBeTruthy();
        expect(stand!.name).toBe('Stand Burger');
        expect(stand!.eventIds.map((id) => id.toString())).toContain(event._id.toString());
        expect(stand!.numbers![0]!.eventId.toString()).toBe(event._id.toString());
        expect(stand!.numbers![0]!.number).toBe(2);

        const userId = approveRes.body.item.userId;
        const role = await RoleModel.findOne({ scope: 'stand', slug: 'stand-admin' });
        const userRole = await UserRoleModel.findOne({ userId, roleId: role!._id, standId: stand!._id, isActive: true });
        expect(userRole).toBeTruthy();
    });

    it('approve: platform-admin without event-admin slug → 403', async () => {
        const { event, stand, adminToken } = await setupEnvironment();
        const platformRole = await RoleModel.create({
            name: 'Platform Admin',
            scope: 'platform',
            slug: 'platform-admin',
            permissions: ['*'],
            isSystem: true,
            isActive: true
        });
        const platformUser = await UserModel.create({
            firstName: 'Platform',
            lastName: 'Admin',
            email: `platform-${Date.now()}-${Math.random().toString(36).slice(2)}@test.com`,
            passwordHash: await argon2.hash('Password123!'),
            isActive: true
        });
        await UserRoleModel.create({ userId: platformUser._id, roleId: platformRole._id, isActive: true });
        const sessionToken = generateSessionToken();
        await SessionModel.create({
            userId: platformUser._id,
            tokenHash: hashSessionToken(sessionToken),
            expiresAt: getSessionExpiryDate(),
            lastActivityAt: new Date()
        });

        const created = await request(app)
            .post(`/api/events/${event._id}/adhesions`)
            .set('Cookie', [`sid=${adminToken}`])
            .send(completePayload(stand._id.toString()));
        expect(created.status).toBe(201);
        const adhesionId = created.body.item.id;

        const approveRes = await request(app)
            .post(`/api/events/${event._id}/adhesions/${adhesionId}/approve`)
            .set('Cookie', [`sid=${sessionToken}`]);
        expect(approveRes.status).toBe(403);
    });

    it('SEC-23: adhesion operations are bound to the event in path (cross-event id → 404)', async () => {
        const { event, adminToken } = await setupEnvironment();
        const otherEvent = await EventModel.create({
            name: 'Other Wizard Event',
            location: { label: 'Loc', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } },
            startDate: new Date('2026-09-01'),
            endDate: new Date('2026-09-07'),
            currencyName: 'StreetCoin'
        });
        const otherAdhesion = await StandAdhesionModel.create({
            eventId: otherEvent._id,
            standName: 'Stand Altro Evento',
            status: 'submitted',
            submittedAt: new Date()
        });
        const base = `/api/events/${event._id}/adhesions/${otherAdhesion._id}`;

        const getRes = await request(app).get(base).set('Cookie', [`sid=${adminToken}`]);
        expect(getRes.status).toBe(404);

        const patchRes = await request(app)
            .patch(base)
            .set('Cookie', [`sid=${adminToken}`])
            .send({ standName: 'Manipolato' });
        expect(patchRes.status).toBe(404);

        const integrationRes = await request(app)
            .post(`${base}/integration`)
            .set('Cookie', [`sid=${adminToken}`])
            .send({ reviewNote: 'Integrazioni' });
        expect(integrationRes.status).toBe(404);

        const rejectRes = await request(app)
            .post(`${base}/reject`)
            .set('Cookie', [`sid=${adminToken}`]);
        expect(rejectRes.status).toBe(404);

        const approveRes = await request(app)
            .post(`${base}/approve`)
            .set('Cookie', [`sid=${adminToken}`]);
        expect(approveRes.status).toBe(404);

        const unchanged = await StandAdhesionModel.findById(otherAdhesion._id);
        expect(unchanged?.status).toBe('submitted');
        expect(unchanged?.standName).toBe('Stand Altro Evento');
    });

    it('events: adhesionDeadline round-trips through create and read', async () => {
        app = createTestApp();
        await setupEnvironment();
        const adminToken = await createPlatformAdminSession();

        const createRes = await request(app)
            .post('/api/events')
            .set('Cookie', [`sid=${adminToken}`])
            .send({
                name: 'Adh Deadline Event',
                location: { label: 'Loc', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } },
                startDate: '2026-10-01',
                endDate: '2026-10-05',
                currencyName: 'Coin',
                adhesionDeadline: '2026-08-15'
            });
        expect(createRes.status).toBe(201);
        expect(createRes.body.item.adhesionDeadline).toMatch(/^2026-08-15/);

        const eventId = createRes.body.item.id;
        const getRes = await request(app).get(`/api/events/${eventId}`);
        expect(getRes.body.item.adhesionDeadline).toMatch(/^2026-08-15/);
    });

    it('deadline: create adhesion blocked when adhesionDeadline has passed (400)', async () => {
        const { adminToken } = await setupEnvironment();
        const pastEvent = await EventModel.create({
            name: 'Past Deadline Event',
            location: { label: 'Loc', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } },
            startDate: new Date('2026-09-01'),
            endDate: new Date('2026-09-07'),
            currencyName: 'Coin',
            adhesionDeadline: new Date('2020-01-01'),
            regulationDocument: {
                url: 'https://example.com/regolamento.pdf',
                publicId: 'regolamento-pd',
                format: 'pdf',
                bytes: 2048,
                originalName: 'regolamento.pdf'
            }
        });

        const res = await request(app)
            .post(`/api/events/${pastEvent._id}/adhesions`)
            .set('Cookie', [`sid=${adminToken}`])
            .send(completePayload(''));
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/scaduto/);
    });

    it('deadline: update and submit of a draft blocked once adhesionDeadline passes (400)', async () => {
        const { adminToken, event, stand } = await setupEnvironment();
        await EventModel.updateOne({ _id: event._id }, { adhesionDeadline: new Date('2099-01-01') });

        const created = await request(app)
            .post(`/api/events/${event._id}/adhesions`)
            .set('Cookie', [`sid=${adminToken}`])
            .send(completePayload(stand._id.toString()));
        expect(created.status).toBe(201);
        const adhesionId = created.body.item.id;

        await EventModel.updateOne({ _id: event._id }, { adhesionDeadline: new Date('2020-01-01') });

        const editRes = await request(app)
            .patch(`/api/events/${event._id}/adhesions/${adhesionId}`)
            .set('Cookie', [`sid=${adminToken}`])
            .send({ slogan: 'aggiornato' });
        expect(editRes.status).toBe(400);
        expect(editRes.body.message).toMatch(/scaduto/);

        const submitRes = await request(app)
            .post(`/api/events/${event._id}/adhesions/${adhesionId}/submit`)
            .set('Cookie', [`sid=${adminToken}`]);
        expect(submitRes.status).toBe(400);
        expect(submitRes.body.message).toMatch(/scaduto/);
    });
});