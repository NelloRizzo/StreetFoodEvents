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
import { RoleModel } from '../../models/role.model';
import { SessionModel } from '../../models/session.model';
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

async function createAuthSession() {
    const user = await UserModel.create({
        firstName: 'UR',
        lastName: 'Tester',
        email: `ur-${Date.now()}@test.com`,
        passwordHash: await argon2.hash('Password123!'),
        isActive: true
    });

    await assignPlatformAdmin(user._id);

    const sessionToken = generateSessionToken();
    await SessionModel.create({
        userId: user._id,
        tokenHash: hashSessionToken(sessionToken),
        expiresAt: getSessionExpiryDate(),
        lastActivityAt: new Date()
    });

    return { user, sessionToken };
}

describe('UserRoles API', () => {
    it('lists user roles (only the platform-admin assignment)', async () => {
        app = createTestApp();
        const { sessionToken } = await createAuthSession();

        const res = await request(app)
            .get('/api/user-roles')
            .set('Cookie', `sid=${sessionToken}`);

        expect(res.status).toBe(200);
        expect(res.body.items).toHaveLength(1);
        expect(res.body.items[0].roleId.slug).toBe('platform-admin');
    });

    it('creates a user role', async () => {
        app = createTestApp();
        const { user, sessionToken } = await createAuthSession();

        const event = await EventModel.create({
            name: 'Event',
            location: { label: 'Loc', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } },
            startDate: new Date('2026-06-01'),
            endDate: new Date('2026-06-07'),
            currencyName: 'TC'
        });

        const role = await RoleModel.create({
            name: 'Event Admin',
            slug: 'event-admin',
            scope: 'event',
            permissions: ['manage']
        });

        const res = await request(app)
            .post('/api/user-roles')
            .set('Cookie', `sid=${sessionToken}`)
            .send({
                userId: user._id.toString(),
                roleId: role._id.toString(),
                eventId: event._id.toString()
            });

        expect(res.status).toBe(201);
        expect(res.body.item.roleId.toString()).toBe(role._id.toString());
        expect(res.body.item.isActive).toBe(true);
    });

    it('reactivates inactive user role', async () => {
        app = createTestApp();
        const { user, sessionToken } = await createAuthSession();

        const event = await EventModel.create({
            name: 'Event',
            location: { label: 'Loc', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } },
            startDate: new Date('2026-06-01'),
            endDate: new Date('2026-06-07'),
            currencyName: 'TC'
        });

        const role = await RoleModel.create({
            name: 'Event Staff',
            slug: 'event-staff',
            scope: 'event',
            permissions: ['scan']
        });

        const createRes = await request(app)
            .post('/api/user-roles')
            .set('Cookie', `sid=${sessionToken}`)
            .send({
                userId: user._id.toString(),
                roleId: role._id.toString(),
                eventId: event._id.toString()
            });
        expect(createRes.status).toBe(201);
        const userRoleId = createRes.body.item.id;

        await request(app)
            .patch(`/api/user-roles/${userRoleId}/toggle`)
            .set('Cookie', `sid=${sessionToken}`);
        const toggled = await UserRoleModel.findById(userRoleId);
        expect(toggled?.isActive).toBe(false);

        const reactivateRes = await request(app)
            .post('/api/user-roles')
            .set('Cookie', `sid=${sessionToken}`)
            .send({
                userId: user._id.toString(),
                roleId: role._id.toString(),
                eventId: event._id.toString()
            });

        expect(reactivateRes.status).toBe(200);
        expect(reactivateRes.body.item.isActive).toBe(true);
    });

    it('gets user role by filter', async () => {
        app = createTestApp();
        const { user, sessionToken } = await createAuthSession();

        const event = await EventModel.create({
            name: 'Event',
            location: { label: 'Loc', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } },
            startDate: new Date('2026-06-01'),
            endDate: new Date('2026-06-07'),
            currencyName: 'TC'
        });

        const roleA = await RoleModel.create({
            name: 'Role A',
            slug: 'role-a',
            scope: 'event',
            permissions: []
        });
        const roleB = await RoleModel.create({
            name: 'Role B',
            slug: 'role-b',
            scope: 'event',
            permissions: []
        });

        const otherUser = await UserModel.create({
            firstName: 'Other',
            lastName: 'User',
            email: `other-${Date.now()}@test.com`,
            passwordHash: await argon2.hash('Password123!'),
            isActive: true
        });

        await UserRoleModel.create({
            userId: user._id,
            roleId: roleA._id,
            eventId: event._id,
            isActive: true
        });
        await UserRoleModel.create({
            userId: otherUser._id,
            roleId: roleB._id,
            eventId: event._id,
            isActive: true
        });

        const res = await request(app)
            .get(`/api/user-roles?userId=${user._id}`)
            .set('Cookie', `sid=${sessionToken}`);

        expect(res.status).toBe(200);
        expect(res.body.items).toHaveLength(2);
        const roleAAssignment = res.body.items.find((item: { roleId: { slug: string } }) => item.roleId.slug === 'role-a');
        expect(roleAAssignment).toBeDefined();
    });

    it('toggles user role', async () => {
        app = createTestApp();
        const { user, sessionToken } = await createAuthSession();

        const event = await EventModel.create({
            name: 'Event',
            location: { label: 'Loc', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } },
            startDate: new Date('2026-06-01'),
            endDate: new Date('2026-06-07'),
            currencyName: 'TC'
        });

        const role = await RoleModel.create({
            name: 'Toggle Role',
            slug: 'toggle-role',
            scope: 'event',
            permissions: []
        });

        const ur = await UserRoleModel.create({
            userId: user._id,
            roleId: role._id,
            eventId: event._id,
            isActive: true
        });

        const res = await request(app)
            .patch(`/api/user-roles/${ur._id}/toggle`)
            .set('Cookie', `sid=${sessionToken}`);

        expect(res.status).toBe(200);
        expect(res.body.item.isActive).toBe(false);

        const res2 = await request(app)
            .patch(`/api/user-roles/${ur._id}/toggle`)
            .set('Cookie', `sid=${sessionToken}`);

        expect(res2.status).toBe(200);
        expect(res2.body.item.isActive).toBe(true);
    });

    it('deletes user role', async () => {
        app = createTestApp();
        const { user, sessionToken } = await createAuthSession();

        const event = await EventModel.create({
            name: 'Event',
            location: { label: 'Loc', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } },
            startDate: new Date('2026-06-01'),
            endDate: new Date('2026-06-07'),
            currencyName: 'TC'
        });

        const role = await RoleModel.create({
            name: 'Delete Role',
            slug: 'delete-role',
            scope: 'event',
            permissions: []
        });

        const ur = await UserRoleModel.create({
            userId: user._id,
            roleId: role._id,
            eventId: event._id,
            isActive: true
        });

        const res = await request(app)
            .delete(`/api/user-roles/${ur._id}`)
            .set('Cookie', `sid=${sessionToken}`);

        expect(res.status).toBe(204);

        const found = await UserRoleModel.findById(ur._id);
        expect(found).toBeNull();
    });

    it('returns 401 without auth', async () => {
        app = createTestApp();
        const res = await request(app).get('/api/user-roles');
        expect(res.status).toBe(401);
    });
});

describe('UserRoles API - event-admin scope (controller enforced)', () => {
    async function createEventAdminSession(eventId: import('mongoose').Types.ObjectId) {
        const user = await UserModel.create({
            firstName: 'EA', lastName: 'Manager', email: `ea-${Date.now()}-${Math.random()}@test.com`,
            passwordHash: await argon2.hash('Password123!'), isActive: true
        });
        const role = await RoleModel.findOneAndUpdate(
            { slug: 'event-admin', scope: 'event' },
            { $set: { name: 'Event Admin', slug: 'event-admin', scope: 'event', permissions: ['manage'], isActive: true, isSystem: true } },
            { upsert: true, new: true }
        );
        await UserRoleModel.create({ userId: user._id, roleId: role!._id, eventId, isActive: true });
        const sessionToken = generateSessionToken();
        await SessionModel.create({ userId: user._id, tokenHash: hashSessionToken(sessionToken), expiresAt: getSessionExpiryDate(), lastActivityAt: new Date() });
        return { user, sessionToken };
    }

    it('event-admin can list roles but only assignable (event/stand, no event-admin, no platform)', async () => {
        app = createTestApp();
        const event = await EventModel.create({ name: 'E', location: { label: 'L', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } }, startDate: new Date('2026-06-01'), endDate: new Date('2026-06-07'), currencyName: 'TC' });
        const { sessionToken } = await createEventAdminSession(event._id);
        await RoleModel.create({ name: 'Stand Admin', slug: 'stand-admin', scope: 'stand', permissions: [] });
        await RoleModel.create({ name: 'Platform Admin', slug: 'platform-admin', scope: 'platform', permissions: [], isSystem: true });

        const res = await request(app).get('/api/roles').set('Cookie', `sid=${sessionToken}`);
        expect(res.status).toBe(200);
        const slugs = res.body.items.map((r: { slug: string }) => r.slug);
        expect(slugs).toContain('stand-admin');
        expect(slugs).not.toContain('event-admin');
        expect(slugs).not.toContain('platform-admin');
    });

    it('event-admin cannot assign event-admin role (403) but can assign stand-admin on own event stand', async () => {
        app = createTestApp();
        const event = await EventModel.create({ name: 'E', location: { label: 'L', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } }, startDate: new Date('2026-06-01'), endDate: new Date('2026-06-07'), currencyName: 'TC' });
        const otherEvent = await EventModel.create({ name: 'E2', location: { label: 'L', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } }, startDate: new Date('2026-06-01'), endDate: new Date('2026-06-07'), currencyName: 'TC' });
        const { sessionToken } = await createEventAdminSession(event._id);
        const target = await UserModel.create({ firstName: 'T', lastName: 'U', email: `t-${Date.now()}@test.com`, passwordHash: await argon2.hash('Password123!'), isActive: true });
        const standRole = await RoleModel.create({ name: 'Stand Admin', slug: 'stand-admin-scope', scope: 'stand', permissions: [] });
        const eventAdminRole = await RoleModel.findOne({ slug: 'event-admin', scope: 'event' });
        const stand = await (await import('../../models/stand.model')).StandModel.create({ name: 'S', eventIds: [event._id] });
        const otherStand = await (await import('../../models/stand.model')).StandModel.create({ name: 'S2', eventIds: [otherEvent._id] });

        const denied = await request(app).post('/api/user-roles').set('Cookie', `sid=${sessionToken}`)
            .send({ userId: target._id.toString(), roleId: eventAdminRole!._id.toString(), eventId: event._id.toString() });
        expect(denied.status).toBe(403);

        const ok = await request(app).post('/api/user-roles').set('Cookie', `sid=${sessionToken}`)
            .send({ userId: target._id.toString(), roleId: standRole._id.toString(), standId: stand._id.toString() });
        expect(ok.status).toBe(201);

        const crossEvent = await request(app).post('/api/user-roles').set('Cookie', `sid=${sessionToken}`)
            .send({ userId: target._id.toString(), roleId: standRole._id.toString(), standId: otherStand._id.toString() });
        expect(crossEvent.status).toBe(403);
    });

    it('event-admin can list manageable users and paginated user-roles for own scope', async () => {
        app = createTestApp();
        const event = await EventModel.create({ name: 'E', location: { label: 'L', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } }, startDate: new Date('2026-06-01'), endDate: new Date('2026-06-07'), currencyName: 'TC' });
        const { sessionToken } = await createEventAdminSession(event._id);

        const usersRes = await request(app).get('/api/user-roles/users?search=ea&limit=10&page=1').set('Cookie', `sid=${sessionToken}`);
        expect(usersRes.status).toBe(200);
        expect(usersRes.body.page).toBe(1);
        expect(Array.isArray(usersRes.body.items)).toBe(true);
        expect(typeof usersRes.body.total).toBe('number');

        const listRes = await request(app).get(`/api/user-roles?eventId=${event._id.toString()}`).set('Cookie', `sid=${sessionToken}`);
        expect(listRes.status).toBe(200);
        // should not leak platform roles; only own event-admin assignment visible/allowed
        for (const item of listRes.body.items) {
            expect(['event-admin', 'event-cashier', 'exchange-admin', 'contest-admin', 'stand-admin', 'stand-staff', 'cashier', 'photo-admin', 'photo-print']).toContain(item.roleId.slug);
        }
    });
});
