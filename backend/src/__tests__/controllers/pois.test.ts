import * as argon2 from 'argon2';
import type { Express } from 'express';
import { Types } from 'mongoose';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/config/cloudinary', () => ({
    cloudinary: {
        upload: { stream: vi.fn() },
        api: { delete_resources: vi.fn() }
    }
}));

vi.mock('@/services/cloudinary-upload.service', () => ({
    deleteImage: vi.fn().mockResolvedValue(undefined),
    uploadImage: vi.fn(),
    uploadImages: vi.fn()
}));

import { EventModel } from '../../models/event.model';
import { POIModel } from '../../models/poi.model';
import { SessionModel } from '../../models/session.model';
import { UserModel } from '../../models/user.model';
import {
    generateSessionToken,
    getSessionExpiryDate,
    hashSessionToken
} from '../../utils/session';
import { assignPlatformAdmin, assignRole } from '../helpers/factory';
import { createTestApp } from '../helpers/test-app';

let app: Express;

async function createAuthSession(assign: (userId: Types.ObjectId) => Promise<unknown> = assignPlatformAdmin) {
    const user = await UserModel.create({
        firstName: 'Poi',
        lastName: 'Tester',
        email: `poi-${Date.now()}-${Math.random()}@test.com`,
        passwordHash: await argon2.hash('Password123!'),
        isActive: true
    });

    // SEC-21: i test happy-path operano come platform-admin.
    await assign(user._id);
    const sessionToken = generateSessionToken();
    await SessionModel.create({
        userId: user._id,
        tokenHash: hashSessionToken(sessionToken),
        expiresAt: getSessionExpiryDate(),
        lastActivityAt: new Date()
    });

    return { user, sessionToken };
}

describe('POIs API', () => {
    it('lists POIs (empty)', async () => {
        app = createTestApp();
        const res = await request(app).get('/api/pois');
        expect(res.status).toBe(200);
        expect(res.body.items).toEqual([]);
    });

    it('creates a POI', async () => {
        app = createTestApp();
        const { sessionToken } = await createAuthSession();
        const event = await EventModel.create({
            name: 'POI Event',
            location: { label: 'Loc', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } },
            startDate: new Date('2026-06-01'),
            endDate: new Date('2026-06-07'),
            currencyName: 'TC'
        });

        const res = await request(app)
            .post('/api/pois')
            .set('Cookie', `sid=${sessionToken}`)
            .send({
                eventId: event._id.toString(),
                name: 'Bagno 1',
                location: { type: 'Point', coordinates: [12.5, 41.9] }
            });

        expect(res.status).toBe(201);
        expect(res.body.item.name).toBe('Bagno 1');
        expect(res.body.item.eventId).toBe(event._id.toString());
    });

    it('filters POIs by eventId', async () => {
        app = createTestApp();
        const eventA = await EventModel.create({
            name: 'Event A',
            location: { label: 'Loc', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } },
            startDate: new Date('2026-06-01'),
            endDate: new Date('2026-06-07'),
            currencyName: 'TC'
        });
        const eventB = await EventModel.create({
            name: 'Event B',
            location: { label: 'Loc', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } },
            startDate: new Date('2026-06-01'),
            endDate: new Date('2026-06-07'),
            currencyName: 'TC'
        });

        await POIModel.create({ eventId: eventA._id, name: 'POI A1', location: { type: 'Point', coordinates: [12.5, 41.9] } });
        await POIModel.create({ eventId: eventA._id, name: 'POI A2', location: { type: 'Point', coordinates: [12.5, 41.9] } });
        await POIModel.create({ eventId: eventB._id, name: 'POI B1', location: { type: 'Point', coordinates: [12.5, 41.9] } });

        const res = await request(app).get(`/api/pois?eventId=${eventA._id}`);
        expect(res.status).toBe(200);
        expect(res.body.items).toHaveLength(2);
        expect(res.body.items[0]!.name).toBe('POI A1');
        expect(res.body.items[1]!.name).toBe('POI A2');
    });

    it('gets POI by id', async () => {
        app = createTestApp();
        const event = await EventModel.create({
            name: 'POI Event',
            location: { label: 'Loc', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } },
            startDate: new Date('2026-06-01'),
            endDate: new Date('2026-06-07'),
            currencyName: 'TC'
        });
        const poi = await POIModel.create({
            eventId: event._id,
            name: 'Info Point',
            location: { type: 'Point', coordinates: [12.5, 41.9] }
        });

        const res = await request(app).get(`/api/pois/${poi._id}`);
        expect(res.status).toBe(200);
        expect(res.body.item.name).toBe('Info Point');
        expect(res.body.item.id).toBe(poi._id.toString());
    });

    it('updates POI', async () => {
        app = createTestApp();
        const { sessionToken } = await createAuthSession();
        const event = await EventModel.create({
            name: 'POI Event',
            location: { label: 'Loc', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } },
            startDate: new Date('2026-06-01'),
            endDate: new Date('2026-06-07'),
            currencyName: 'TC'
        });
        const poi = await POIModel.create({
            eventId: event._id,
            name: 'Vecchio Nome',
            location: { type: 'Point', coordinates: [12.5, 41.9] }
        });

        const res = await request(app)
            .patch(`/api/pois/${poi._id}`)
            .set('Cookie', `sid=${sessionToken}`)
            .send({ name: 'Updated' });

        expect(res.status).toBe(200);
        expect(res.body.item.name).toBe('Updated');
    });

    it('deletes POI', async () => {
        app = createTestApp();
        const { sessionToken } = await createAuthSession();
        const event = await EventModel.create({
            name: 'POI Event',
            location: { label: 'Loc', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } },
            startDate: new Date('2026-06-01'),
            endDate: new Date('2026-06-07'),
            currencyName: 'TC'
        });
        const poi = await POIModel.create({
            eventId: event._id,
            name: 'Da Eliminare',
            location: { type: 'Point', coordinates: [12.5, 41.9] }
        });

        const res = await request(app)
            .delete(`/api/pois/${poi._id}`)
            .set('Cookie', `sid=${sessionToken}`);

        expect(res.status).toBe(204);

        const found = await POIModel.findById(poi._id);
        expect(found).toBeNull();
    });

    it('returns 401 for create without auth', async () => {
        app = createTestApp();
        const res = await request(app)
            .post('/api/pois')
            .send({
                eventId: '000000000000000000000001',
                name: 'Test',
                location: { type: 'Point', coordinates: [12.5, 41.9] }
            });
        expect(res.status).toBe(401);
    });

    it('returns 404 for non-existent POI', async () => {
        app = createTestApp();
        const fakeId = '000000000000000000000001';
        const res = await request(app).get(`/api/pois/${fakeId}`);
        expect(res.status).toBe(404);
    });

    it('returns 400 for malformed eventId filter', async () => {
        app = createTestApp();
        const res = await request(app).get('/api/pois?eventId=not-an-id');
        expect(res.status).toBe(400);
    });
});

describe('POIs API — descrizione richtext', () => {
    async function createEvent() {
        return EventModel.create({
            name: 'POI Rich Event',
            location: { label: 'Loc', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } },
            startDate: new Date('2026-06-01'),
            endDate: new Date('2026-06-07'),
            currencyName: 'TC'
        });
    }

    it('sanitizza l’HTML in creazione conservando la formattazione', async () => {
        app = createTestApp();
        const { sessionToken } = await createAuthSession();
        const event = await createEvent();

        const res = await request(app)
            .post('/api/pois')
            .set('Cookie', `sid=${sessionToken}`)
            .send({
                eventId: event._id.toString(),
                name: 'Info Point',
                description: '<p>Testo <strong>grassetto</strong> <em>corsivo</em> <a href="javascript:alert(1)">link</a><script>evil()</script></p>',
                location: { type: 'Point', coordinates: [12.5, 41.9] }
            });

        expect(res.status).toBe(201);
        expect(res.body.item.description).toContain('<strong>grassetto</strong>');
        expect(res.body.item.description).toContain('<em>corsivo</em>');
        expect(res.body.item.description).not.toContain('<script');
        expect(res.body.item.description).not.toContain('javascript:');
    });

    it('sanitizza l’HTML in modifica e permette di svuotare la descrizione', async () => {
        app = createTestApp();
        const { sessionToken } = await createAuthSession();
        const event = await createEvent();
        const poi = await POIModel.create({
            eventId: event._id,
            name: 'Info Point',
            location: { type: 'Point', coordinates: [12.5, 41.9] }
        });

        const patched = await request(app)
            .patch(`/api/pois/${poi._id}`)
            .set('Cookie', `sid=${sessionToken}`)
            .send({ description: '<ul><li>Primo</li><li>Secondo<img src="x" onerror="evil()"></li></ul>' });

        expect(patched.status).toBe(200);
        expect(patched.body.item.description).toContain('<li>Primo</li>');
        expect(patched.body.item.description).not.toContain('onerror');

        const cleared = await request(app)
            .patch(`/api/pois/${poi._id}`)
            .set('Cookie', `sid=${sessionToken}`)
            .send({ description: null });

        expect(cleared.status).toBe(200);
        expect(cleared.body.item.description).toBeNull();
    });

    it('sanitizza in lettura i POI salvati prima della regola', async () => {
        app = createTestApp();
        const event = await createEvent();
        const poi = await POIModel.create({
            eventId: event._id,
            name: 'Info Point',
            description: '<p>Vecchio <strong>testo</strong><script>evil()</script></p>',
            location: { type: 'Point', coordinates: [12.5, 41.9] }
        });

        const detail = await request(app).get(`/api/pois/${poi._id}`);
        expect(detail.status).toBe(200);
        expect(detail.body.item.description).toContain('<strong>testo</strong>');
        expect(detail.body.item.description).not.toContain('<script');

        const list = await request(app).get(`/api/pois?eventId=${event._id}`);
        expect(list.status).toBe(200);
        expect(list.body.items[0]!.description).not.toContain('<script');
    });
});

describe('POIs API — scope evento (SEC-23)', () => {
    async function createEvents() {
        const eventA = await EventModel.create({
            name: 'Event A',
            location: { label: 'Loc', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } },
            startDate: new Date('2026-06-01'),
            endDate: new Date('2026-06-07'),
            currencyName: 'TC'
        });
        const eventB = await EventModel.create({
            name: 'Event B',
            location: { label: 'Loc', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } },
            startDate: new Date('2026-06-01'),
            endDate: new Date('2026-06-07'),
            currencyName: 'TC'
        });
        return { eventA, eventB };
    }

    it('contest-admin di un evento crea POI solo sul proprio evento', async () => {
        app = createTestApp();
        const { eventA, eventB } = await createEvents();
        const { sessionToken } = await createAuthSession((userId) =>
            assignRole(userId, 'contest-admin', 'event', { eventId: eventA._id })
        );

        const ok = await request(app)
            .post('/api/pois')
            .set('Cookie', `sid=${sessionToken}`)
            .send({ eventId: eventA._id.toString(), name: 'POI A', location: { type: 'Point', coordinates: [12.5, 41.9] } });
        expect(ok.status).toBe(201);

        const forbidden = await request(app)
            .post('/api/pois')
            .set('Cookie', `sid=${sessionToken}`)
            .send({ eventId: eventB._id.toString(), name: 'POI B', location: { type: 'Point', coordinates: [12.5, 41.9] } });
        expect(forbidden.status).toBe(403);
    });

    it('contest-admin di un evento non modifica né elimina POI di altro evento', async () => {
        app = createTestApp();
        const { eventA, eventB } = await createEvents();
        const poiB = await POIModel.create({
            eventId: eventB._id,
            name: 'POI B',
            location: { type: 'Point', coordinates: [12.5, 41.9] }
        });
        const { sessionToken } = await createAuthSession((userId) =>
            assignRole(userId, 'contest-admin', 'event', { eventId: eventA._id })
        );

        const patch = await request(app)
            .patch(`/api/pois/${poiB._id}`)
            .set('Cookie', `sid=${sessionToken}`)
            .send({ name: 'Hacked' });
        expect(patch.status).toBe(403);

        const del = await request(app)
            .delete(`/api/pois/${poiB._id}`)
            .set('Cookie', `sid=${sessionToken}`);
        expect(del.status).toBe(403);

        const stillThere = await POIModel.findById(poiB._id);
        expect(stillThere?.name).toBe('POI B');
    });

    it('event-admin può gestire i POI del proprio evento ma non quelli di altri', async () => {
        app = createTestApp();
        const { eventA, eventB } = await createEvents();
        const { sessionToken } = await createAuthSession((userId) =>
            assignRole(userId, 'event-admin', 'event', { eventId: eventA._id })
        );

        const ok = await request(app)
            .post('/api/pois')
            .set('Cookie', `sid=${sessionToken}`)
            .send({ eventId: eventA._id.toString(), name: 'POI A', location: { type: 'Point', coordinates: [12.5, 41.9] } });
        expect(ok.status).toBe(201);

        const forbidden = await request(app)
            .post('/api/pois')
            .set('Cookie', `sid=${sessionToken}`)
            .send({ eventId: eventB._id.toString(), name: 'POI B', location: { type: 'Point', coordinates: [12.5, 41.9] } });
        expect(forbidden.status).toBe(403);
    });

    it('utente senza ruolo non crea POI', async () => {
        app = createTestApp();
        const { eventA } = await createEvents();
        const { sessionToken } = await createAuthSession(async () => undefined);

        const res = await request(app)
            .post('/api/pois')
            .set('Cookie', `sid=${sessionToken}`)
            .send({ eventId: eventA._id.toString(), name: 'POI', location: { type: 'Point', coordinates: [12.5, 41.9] } });
        expect(res.status).toBe(403);
    });
});
