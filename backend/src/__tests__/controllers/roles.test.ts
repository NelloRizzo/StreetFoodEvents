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

import { RoleModel } from '../../models/role.model';
import { SessionModel } from '../../models/session.model';
import { UserModel } from '../../models/user.model';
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
        firstName: 'Role',
        lastName: 'Tester',
        email: `role-${Date.now()}@test.com`,
        passwordHash: await argon2.hash('Password123!'),
        isActive: true
    });

    // SEC-21: i test happy-path operano come platform-admin.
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

describe('Roles API', () => {
    it('lists the platform-admin role (needed for authorization)', async () => {
        app = createTestApp();
        const { sessionToken } = await createAuthSession();

        const res = await request(app)
            .get('/api/roles')
            .set('Cookie', `sid=${sessionToken}`);

        expect(res.status).toBe(200);
        expect(res.body.items).toHaveLength(1);
        expect(res.body.items[0]!.slug).toBe('platform-admin');
    });

    it('lists roles with data', async () => {
        app = createTestApp();
        const { sessionToken } = await createAuthSession();

        await RoleModel.create({ name: 'Manager', slug: 'manager', scope: 'platform' });
        await RoleModel.create({ name: 'Operator', slug: 'operator', scope: 'event' });

        const res = await request(app)
            .get('/api/roles')
            .set('Cookie', `sid=${sessionToken}`);

        expect(res.status).toBe(200);
        const managed = res.body.items.filter((item: { slug: string }) => item.slug !== 'platform-admin');
        expect(managed).toHaveLength(2);
        expect(managed[0]!.name).toBe('Operator');
        expect(managed[1]!.name).toBe('Manager');
    });

    it('returns 401 without auth', async () => {
        app = createTestApp();
        const res = await request(app).get('/api/roles');
        expect(res.status).toBe(401);
    });
});
