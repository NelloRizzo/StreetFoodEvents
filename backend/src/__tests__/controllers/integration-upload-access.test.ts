import type { Express } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/config/cloudinary', () => ({
    cloudinary: {
        upload: { stream: vi.fn() },
        api: { delete_resources: vi.fn() }
    }
}));

const uploadImageBufferMock = vi.fn().mockResolvedValue({
    url: 'https://cloudinary.test/image.jpg',
    publicId: 'img-1',
    width: 800,
    height: 600,
    format: 'jpg',
    bytes: 1234
});
const uploadDocumentBufferMock = vi.fn().mockResolvedValue({
    url: 'https://cloudinary.test/doc.pdf',
    publicId: 'doc-1',
    format: 'pdf',
    bytes: 4321
});
const deleteImageMock = vi.fn().mockResolvedValue(undefined);
const deleteImagesMock = vi.fn().mockResolvedValue(undefined);
const deleteRawMock = vi.fn().mockResolvedValue(undefined);

vi.mock('@/services/cloudinary-upload.service', () => ({
    uploadImageBuffer: (...args: unknown[]) => uploadImageBufferMock(...args),
    uploadDocumentBuffer: (...args: unknown[]) => uploadDocumentBufferMock(...args),
    deleteImage: (...args: unknown[]) => deleteImageMock(...args),
    deleteImages: (...args: unknown[]) => deleteImagesMock(...args),
    deleteRaw: (...args: unknown[]) => deleteRawMock(...args)
}));

import { Types } from 'mongoose';

import { RoleModel } from '../../models/role.model';
import { SessionModel } from '../../models/session.model';
import { UserModel } from '../../models/user.model';
import { UserRoleModel } from '../../models/user-role.model';
import {
    assignEventAdmin,
    assignPlatformAdmin,
    assignRole,
    createTestUser
} from '../helpers/factory';
import {
    generateSessionToken,
    getSessionExpiryDate,
    hashSessionToken
} from '../../utils/session';
import { createTestApp } from '../helpers/test-app';

let app: Express;
let sequence = 0;

async function createSession(roles: Array<(userId: Types.ObjectId) => Promise<unknown>> = []) {
    const user = await UserModel.create(
        createTestUser({ email: `upload-access-${process.pid}-${sequence++}@example.com` })
    );
    for (const assign of roles) {
        await assign(user._id);
    }

    const token = generateSessionToken();
    await SessionModel.create({
        userId: user._id,
        tokenHash: hashSessionToken(token),
        expiresAt: getSessionExpiryDate(),
        lastActivityAt: new Date()
    });

    return { user, cookie: `sid=${token}` };
}

const withStandAdmin = (userId: Types.ObjectId) => assignRole(userId, 'stand-admin', 'stand');

describe('SEC-21 D4 — accessi upload/media', () => {
    beforeEach(() => {
        app = createTestApp();
        uploadImageBufferMock.mockClear();
        uploadDocumentBufferMock.mockClear();
        deleteImageMock.mockClear();
        deleteImagesMock.mockClear();
        deleteRawMock.mockClear();
    });

    it('richiede autenticazione per uploadare', async () => {
        const res = await request(app)
            .post('/api/upload/image')
            .attach('image', Buffer.from('fake-image'), { filename: 'photo.jpg', contentType: 'image/jpeg' });

        expect(res.status).toBe(401);
        expect(uploadImageBufferMock).not.toHaveBeenCalled();
    });

    it('utente senza ruoli non puo uploadare immagini', async () => {
        const { cookie } = await createSession();

        const res = await request(app)
            .post('/api/upload/image')
            .set('Cookie', cookie)
            .attach('image', Buffer.from('fake-image'), { filename: 'photo.jpg', contentType: 'image/jpeg' });

        expect(res.status).toBe(403);
        expect(uploadImageBufferMock).not.toHaveBeenCalled();
    });

    it('qualsiasi ruolo attivo abilita upload immagini e gallery', async () => {
        const { cookie } = await createSession([withStandAdmin]);

        const image = await request(app)
            .post('/api/upload/image')
            .set('Cookie', cookie)
            .attach('image', Buffer.from('fake-image'), { filename: 'photo.jpg', contentType: 'image/jpeg' });
        expect(image.status).toBe(200);
        expect(image.body.item.publicId).toBe('img-1');

        const gallery = await request(app)
            .post('/api/upload/gallery')
            .set('Cookie', cookie)
            .attach('images', Buffer.from('fake-image'), { filename: 'photo.jpg', contentType: 'image/jpeg' });
        expect(gallery.status).toBe(200);
    });

    it('ruolo non attivo non abilita upload', async () => {
        const { user, cookie } = await createSession();
        const role = await assignRole(user._id, 'stand-admin', 'stand');
        await UserRoleModel.updateMany({ userId: user._id, roleId: role._id }, { isActive: false });

        const res = await request(app)
            .post('/api/upload/image')
            .set('Cookie', cookie)
            .attach('image', Buffer.from('fake-image'), { filename: 'photo.jpg', contentType: 'image/jpeg' });

        expect(res.status).toBe(403);
        expect(uploadImageBufferMock).not.toHaveBeenCalled();
    });

    it('una riga inattiva non nega un altro ruolo attivo', async () => {
        const { user, cookie } = await createSession();
        const inactive = await assignRole(user._id, 'stand-admin', 'stand');
        await UserRoleModel.updateMany(
            { userId: user._id, roleId: inactive._id },
            { isActive: false }
        );
        await assignRole(user._id, 'writer', 'platform');

        const res = await request(app)
            .post('/api/upload/image')
            .set('Cookie', cookie)
            .attach('image', Buffer.from('fake-image'), { filename: 'photo.jpg', contentType: 'image/jpeg' });

        expect(res.status).toBe(200);
        expect(uploadImageBufferMock).toHaveBeenCalled();
    });

    it('ruolo disattivato nel catalogo non abilita upload', async () => {
        const { user, cookie } = await createSession();
        const role = await assignRole(user._id, 'stand-admin', 'stand');
        await RoleModel.updateOne({ _id: role._id }, { isActive: false });

        const res = await request(app)
            .post('/api/upload/image')
            .set('Cookie', cookie)
            .attach('image', Buffer.from('fake-image'), { filename: 'photo.jpg', contentType: 'image/jpeg' });

        expect(res.status).toBe(403);
        expect(uploadImageBufferMock).not.toHaveBeenCalled();
    });

    it('documento PDF: solo event-admin e platform-admin', async () => {
        const { cookie: standCookie } = await createSession([withStandAdmin]);

        const forbidden = await request(app)
            .post('/api/upload/document')
            .set('Cookie', standCookie)
            .attach('document', Buffer.from('%PDF-1.4'), { filename: 'regolamento.pdf', contentType: 'application/pdf' });
        expect(forbidden.status).toBe(403);
        expect(uploadDocumentBufferMock).not.toHaveBeenCalled();

        const { cookie: eventCookie } = await createSession([
            (userId) => assignEventAdmin(userId, new Types.ObjectId())
        ]);

        const allowed = await request(app)
            .post('/api/upload/document')
            .set('Cookie', eventCookie)
            .attach('document', Buffer.from('%PDF-1.4'), { filename: 'regolamento.pdf', contentType: 'application/pdf' });
        expect(allowed.status).toBe(200);
        expect(allowed.body.item.publicId).toBe('doc-1');
    });

    it('delete immagini/gallery: solo platform-admin', async () => {
        const { cookie } = await createSession([withStandAdmin]);

        const forbidden = await request(app)
            .delete('/api/upload/image')
            .set('Cookie', cookie)
            .send({ publicId: 'img-1' });
        expect(forbidden.status).toBe(403);
        expect(deleteImageMock).not.toHaveBeenCalled();

        const forbiddenGallery = await request(app)
            .delete('/api/upload/gallery')
            .set('Cookie', cookie)
            .send({ publicIds: ['img-1'] });
        expect(forbiddenGallery.status).toBe(403);
        expect(deleteImagesMock).not.toHaveBeenCalled();

        const { cookie: adminCookie } = await createSession([assignPlatformAdmin]);
        const allowed = await request(app)
            .delete('/api/upload/image')
            .set('Cookie', adminCookie)
            .send({ publicId: 'img-1' });
        expect(allowed.status).toBe(200);
        expect(deleteImageMock).toHaveBeenCalledWith('img-1');

        const allowedGallery = await request(app)
            .delete('/api/upload/gallery')
            .set('Cookie', adminCookie)
            .send({ publicIds: ['img-1'] });
        expect(allowedGallery.status).toBe(200);
        expect(deleteImagesMock).toHaveBeenCalledWith(['img-1']);
    });

    it('delete documento: event-admin e platform-admin, non stand-admin', async () => {
        const { cookie: standCookie } = await createSession([withStandAdmin]);

        const forbidden = await request(app)
            .delete('/api/upload/document')
            .set('Cookie', standCookie)
            .send({ publicId: 'doc-1' });
        expect(forbidden.status).toBe(403);
        expect(deleteRawMock).not.toHaveBeenCalled();

        const { cookie: eventCookie } = await createSession([
            (userId) => assignEventAdmin(userId, new Types.ObjectId())
        ]);

        const allowed = await request(app)
            .delete('/api/upload/document')
            .set('Cookie', eventCookie)
            .send({ publicId: 'doc-1' });
        expect(allowed.status).toBe(200);
        expect(deleteRawMock).toHaveBeenCalledWith('doc-1');
    });
});
