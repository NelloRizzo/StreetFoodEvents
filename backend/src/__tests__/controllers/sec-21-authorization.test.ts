import * as argon2 from 'argon2';
import type { Express } from 'express';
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
import { FavoriteModel } from '../../models/favorite.model';
import { ProductModel } from '../../models/product.model';
import { RoleModel } from '../../models/role.model';
import { SessionModel } from '../../models/session.model';
import { StandModel } from '../../models/stand.model';
import { UserModel } from '../../models/user.model';
import { UserRoleModel } from '../../models/user-role.model';
import {
    generateSessionToken,
    getSessionExpiryDate,
    hashSessionToken
} from '../../utils/session';
import { assignPlatformAdmin } from '../helpers/factory';
import { createTestApp } from '../helpers/test-app';

let app: Express;

async function createUserWithSession(options: {
    email: string;
    role?: { slug: string; scope: 'platform' | 'event' | 'stand'; eventId?: unknown; standId?: unknown };
} = { email: `user-${Date.now()}-${Math.random()}@test.com` }) {
    const user = await UserModel.create({
        firstName: 'Sec',
        lastName: 'Test',
        email: options.email,
        passwordHash: await argon2.hash('Password123!'),
        isActive: true
    });

    if (options.role) {
        let role = await RoleModel.findOne({ slug: options.role.slug, scope: options.role.scope });
        if (!role) {
            role = await RoleModel.create({
                name: options.role.slug,
                slug: options.role.slug,
                scope: options.role.scope,
                permissions: [],
                isSystem: false,
                isActive: true
            });
        }
        await UserRoleModel.create({
            userId: user._id,
            roleId: role._id,
            eventId: options.role.eventId ?? null,
            standId: options.role.standId ?? null,
            assignedBy: null,
            isActive: true
        });
    }

    const sessionToken = generateSessionToken();
    await SessionModel.create({
        userId: user._id,
        tokenHash: hashSessionToken(sessionToken),
        expiresAt: getSessionExpiryDate(),
        lastActivityAt: new Date()
    });

    return { user, sessionToken };
}

function auth(sessionToken: string) {
    return { Cookie: `sid=${sessionToken}` };
}

describe('SEC-21 — autorizzazione negativa su route operative', () => {
    it('nega all’utente senza ruoli le route operative, anche con eventId nella query', async () => {
        app = createTestApp();
        const { sessionToken } = await createUserWithSession();

        const event = await EventModel.create({
            name: 'Evento SEC-21',
            startDate: new Date(Date.now() - 60_000),
            endDate: new Date(Date.now() + 60 * 60_000),
            currencyName: 'Token',
            exchangeRate: 1,
            location: { label: 'Roma', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } }
        });
        const stand = await StandModel.create({ name: 'Stand SEC-21' });

        await expect(request(app).get('/api/roles').set(auth(sessionToken))).resolves.toMatchObject({ status: 403 });
        await expect(request(app).get('/api/users').set(auth(sessionToken))).resolves.toMatchObject({ status: 403 });
        await expect(request(app).get('/api/users/select').query({ eventId: event._id.toString() }).set(auth(sessionToken))).resolves.toMatchObject({ status: 403 });
        await expect(request(app).get('/api/usage-contracts').set(auth(sessionToken))).resolves.toMatchObject({ status: 403 });
        await expect(request(app).get('/api/user-stations').set(auth(sessionToken))).resolves.toMatchObject({ status: 403 });
        await expect(request(app).get('/api/aliases').set(auth(sessionToken))).resolves.toMatchObject({ status: 403 });
        await expect(request(app).post('/api/products').set(auth(sessionToken)).send({ name: 'X', price: 1 })).resolves.toMatchObject({ status: 403 });
        await expect(request(app).post('/api/event-products').set(auth(sessionToken)).send({
            eventId: event._id.toString(),
            standId: stand._id.toString(),
            productId: new ProductModel()._id.toString(),
            stationIds: []
        })).resolves.toMatchObject({ status: 403 });
        await expect(request(app).post('/api/pois').set(auth(sessionToken)).send({ name: 'X' })).resolves.toMatchObject({ status: 403 });
        await expect(request(app).post('/api/stations').set(auth(sessionToken)).send({ name: 'X', standId: stand._id.toString() })).resolves.toMatchObject({ status: 403 });
    });

    it('nega al cashier di un evento il selettore clienti di un altro evento', async () => {
        app = createTestApp();
        const allowedEvent = await EventModel.create({
            name: 'Evento proprio',
            startDate: new Date(Date.now() - 60_000),
            endDate: new Date(Date.now() + 60 * 60_000),
            currencyName: 'Token',
            exchangeRate: 1,
            location: { label: 'Roma', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } }
        });
        const otherEvent = await EventModel.create({
            name: 'Evento altrui',
            startDate: new Date(Date.now() - 60_000),
            endDate: new Date(Date.now() + 60 * 60_000),
            currencyName: 'Token',
            exchangeRate: 1,
            location: { label: 'Roma', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } }
        });

        const { sessionToken } = await createUserWithSession({
            email: `cashier-${Date.now()}@test.com`,
            role: { slug: 'event-cashier', scope: 'event', eventId: allowedEvent._id }
        });

        const allowed = await request(app)
            .get('/api/users/select')
            .query({ eventId: allowedEvent._id.toString() })
            .set(auth(sessionToken));
        expect(allowed.status).toBe(200);

        const denied = await request(app)
            .get('/api/users/select')
            .query({ eventId: otherEvent._id.toString() })
            .set(auth(sessionToken));
        expect(denied.status).toBe(403);
    });

    it('limita la cancellazione dei preferiti al proprietario (D6)', async () => {
        app = createTestApp();
        const owner = await createUserWithSession({ email: `owner-${Date.now()}@test.com` });
        const other = await createUserWithSession({ email: `other-${Date.now()}@test.com` });
        const favorite = await FavoriteModel.create({ userId: owner.user._id, eventId: new EventModel()._id });

        const denied = await request(app)
            .delete(`/api/favorites/${favorite._id.toString()}`)
            .set(auth(other.sessionToken));
        expect(denied.status).toBe(404);

        const allowed = await request(app)
            .delete(`/api/favorites/${favorite._id.toString()}`)
            .set(auth(owner.sessionToken));
        expect(allowed.status).toBe(204);
    });

    it('nega il confronto eventi all’utente senza ruoli (D6)', async () => {
        app = createTestApp();
        const { sessionToken } = await createUserWithSession();
        const event = await EventModel.create({
            name: 'Evento confronto',
            startDate: new Date(Date.now() - 60_000),
            endDate: new Date(Date.now() + 60 * 60_000),
            currencyName: 'Token',
            exchangeRate: 1,
            location: { label: 'Roma', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } }
        });
        const other = await EventModel.create({
            name: 'Altro evento confronto',
            startDate: new Date(Date.now() - 60_000),
            endDate: new Date(Date.now() + 60 * 60_000),
            currencyName: 'Token',
            exchangeRate: 1,
            location: { label: 'Roma', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } }
        });

        const res = await request(app)
            .get(`/api/events/compare?ids=${event._id.toString()},${other._id.toString()}`)
            .set(auth(sessionToken));
        expect(res.status).toBe(403);
    });

    it('consente a platform-admin le route gestite', async () => {
        app = createTestApp();
        const { user, sessionToken } = await createUserWithSession();
        await assignPlatformAdmin(user._id);

        await expect(request(app).get('/api/roles').set(auth(sessionToken))).resolves.toMatchObject({ status: 200 });
        await expect(request(app).get('/api/users').set(auth(sessionToken))).resolves.toMatchObject({ status: 200 });
        await expect(request(app).get('/api/usage-contracts').set(auth(sessionToken))).resolves.toMatchObject({ status: 200 });
        await expect(request(app).get('/api/aliases').set(auth(sessionToken))).resolves.toMatchObject({ status: 200 });
    });
});
