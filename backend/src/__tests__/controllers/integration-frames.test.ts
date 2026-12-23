import * as argon2 from 'argon2';
import type { Express } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/config/cloudinary', () => ({
    cloudinary: {
        upload: { stream: vi.fn() },
        api: { delete_resources: vi.fn() }
    }
}));

const deleteImageMock = vi.fn().mockResolvedValue(undefined);
const uploadImageBufferMock = vi.fn().mockResolvedValue({
    url: 'https://cloudinary.test/frame.png',
    publicId: 'frame-1',
    width: 800,
    height: 1200,
    format: 'png',
    bytes: 1234
});

vi.mock('@/services/cloudinary-upload.service', () => ({
    deleteImage: (...args: unknown[]) => deleteImageMock(...args),
    deleteMedia: vi.fn().mockResolvedValue(undefined),
    deleteImages: vi.fn().mockResolvedValue(undefined),
    uploadImageBuffer: (...args: unknown[]) => uploadImageBufferMock(...args)
}));

import { FrameModel } from '../../models/frame.model';
import { RoleModel } from '../../models/role.model';
import { SessionModel } from '../../models/session.model';
import { UserModel } from '../../models/user.model';
import { UserRoleModel } from '../../models/user-role.model';
import { generateSessionToken, getSessionExpiryDate, hashSessionToken } from '../../utils/session';
import { createTestApp } from '../helpers/test-app';

let app: Express;

async function createAuthSession() {
    const user = await UserModel.create({
        firstName: 'Frame',
        lastName: 'Tester',
        email: `frame-${Date.now()}-${Math.random().toString(36).slice(2)}@test.com`,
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

async function assignRole(userId: string, slug: string, scope: 'platform' | 'event') {
    const role = await RoleModel.create({ name: slug, slug, scope, permissions: ['manage'] });
    await UserRoleModel.create({ userId, roleId: role._id, isActive: true });
}

describe('Integration: frames (global, SEC-23)', () => {
    beforeEach(() => {
        deleteImageMock.mockClear();
        uploadImageBufferMock.mockClear();
    });

    it('denies photo-admin on global frame management and allows platform-admin', async () => {
        app = createTestApp();
        const photo = await createAuthSession();
        await assignRole(photo.user._id.toString(), 'photo-admin', 'event');

        const createDenied = await request(app)
            .post('/api/frames')
            .set('Cookie', `sid=${photo.sessionToken}`)
            .field('name', 'Frame')
            .attach('image', Buffer.from('fake-image'), { filename: 'frame.png', contentType: 'image/png' });
        expect(createDenied.status).toBe(403);

        const admin = await createAuthSession();
        await assignRole(admin.user._id.toString(), 'platform-admin', 'platform');

        const created = await request(app)
            .post('/api/frames')
            .set('Cookie', `sid=${admin.sessionToken}`)
            .field('name', 'Frame')
            .attach('image', Buffer.from('fake-image'), { filename: 'frame.png', contentType: 'image/png' });
        expect(created.status).toBe(201);

        const frameId = created.body.item.id;
        const delDenied = await request(app)
            .delete(`/api/frames/${frameId}`)
            .set('Cookie', `sid=${photo.sessionToken}`);
        expect(delDenied.status).toBe(403);

        const delOk = await request(app)
            .delete(`/api/frames/${frameId}`)
            .set('Cookie', `sid=${admin.sessionToken}`);
        expect(delOk.status).toBe(204);
        expect(await FrameModel.findById(frameId)).toBeNull();
    });
});
