import * as argon2 from 'argon2';
import type { Express } from 'express';
import type { Types } from 'mongoose';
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
import { UserRoleModel } from '../../models/user-role.model';
import {
    generateSessionToken,
    getSessionExpiryDate,
    hashSessionToken
} from '../../utils/session';
import { createTestApp } from '../helpers/test-app';

const app: Express = createTestApp();

const OLD_PASSWORD = 'Password123!';
const NEW_PASSWORD = 'NewPassword123!';

async function createUser(email: string) {
    return UserModel.create({
        firstName: 'Session',
        lastName: 'Test',
        email,
        passwordHash: await argon2.hash(OLD_PASSWORD),
        isActive: true
    });
}

async function createSession(userId: Types.ObjectId, ageMinutes = 0, expired = false) {
    const token = generateSessionToken();
    const session = await SessionModel.create({
        userId,
        tokenHash: hashSessionToken(token),
        expiresAt: expired
            ? new Date(Date.now() - 60_000)
            : getSessionExpiryDate(),
        lastActivityAt: new Date(Date.now() - ageMinutes * 60_000)
    });
    return { token, session };
}

function cookieHeader(token: string) {
    return `sid=${token}`;
}

async function isRevoked(token: string) {
    const session = await SessionModel.findOne({ tokenHash: hashSessionToken(token) });
    return session?.isRevoked;
}

describe('SEC-14 session hardening', () => {
    it('revoca le sessioni più vecchie oltre il limite al login, senza bloccare l\'accesso', async () => {
        const email = `cap-${Date.now()}@test.com`;
        const user = await createUser(email);
        const tokens: string[] = [];

        // 5 sessioni attive: la più vecchia (20 min) deve cadere alla sesta.
        for (const age of [20, 16, 12, 8, 4]) {
            const { token } = await createSession(user._id, age);
            tokens.push(token);
        }

        const res = await request(app)
            .post('/api/auth/login')
            .send({ email, password: OLD_PASSWORD });

        expect(res.status).toBe(200);
        expect(await isRevoked(tokens[0]!)).toBe(true);
        for (const token of tokens.slice(1)) {
            expect(await isRevoked(token)).toBe(false);
        }
        expect(await SessionModel.countDocuments({ userId: user._id, isRevoked: false })).toBe(5);

        const setCookie = String(res.headers['set-cookie']?.[0] ?? '');
        expect(await request(app).get('/api/auth/me').set('Cookie', setCookie.split(';')[0] ?? '')).toMatchObject({
            status: 200
        });
    });

    it('le sessioni scadute non contano nel limite', async () => {
        const email = `expired-${Date.now()}@test.com`;
        const user = await createUser(email);
        const expiredTokens: string[] = [];

        for (let i = 0; i < 5; i += 1) {
            const { token } = await createSession(user._id, 100 + i, true);
            expiredTokens.push(token);
        }

        const res = await request(app)
            .post('/api/auth/login')
            .send({ email, password: OLD_PASSWORD });

        expect(res.status).toBe(200);
        for (const token of expiredTokens) {
            expect(await isRevoked(token)).toBe(false);
        }
        expect(await SessionModel.countDocuments({ userId: user._id, isRevoked: false })).toBe(6);
    });

    it('il cambio password revoca le altre sessioni e conserva quella corrente', async () => {
        const email = `change-${Date.now()}@test.com`;
        const user = await createUser(email);
        const { token: current } = await createSession(user._id, 1);
        const { token: other1 } = await createSession(user._id, 5);
        const { token: other2 } = await createSession(user._id, 10);

        const res = await request(app)
            .patch('/api/auth/me')
            .set('Cookie', cookieHeader(current))
            .send({ currentPassword: OLD_PASSWORD, newPassword: NEW_PASSWORD });

        expect(res.status).toBe(200);
        expect(await isRevoked(current)).toBe(false);
        expect(await isRevoked(other1)).toBe(true);
        expect(await isRevoked(other2)).toBe(true);

        // La vecchia password non apre più sessioni, la nuova sì.
        expect((await request(app).post('/api/auth/login').send({ email, password: OLD_PASSWORD })).status).toBe(401);
        expect((await request(app).post('/api/auth/login').send({ email, password: NEW_PASSWORD })).status).toBe(200);
    });

    it('il reset da admin revoca tutte le sessioni dell\'utente', async () => {
        const adminRole = await RoleModel.create({
            name: 'platform-admin',
            scope: 'platform',
            slug: 'platform-admin',
            permissions: [],
            isSystem: true,
            isActive: true
        });
        const admin = await createUser(`admin-${Date.now()}@test.com`);
        const { token: adminToken } = await createSession(admin._id, 1);
        await UserRoleModel.create({
            userId: admin._id,
            roleId: adminRole._id,
            isActive: true
        });

        const target = await createUser(`target-${Date.now()}@test.com`);
        const { token: targetToken1 } = await createSession(target._id, 2);
        const { token: targetToken2 } = await createSession(target._id, 8);

        const res = await request(app)
            .patch(`/api/users/${target._id}`)
            .set('Cookie', cookieHeader(adminToken))
            .send({ password: NEW_PASSWORD });

        expect(res.status).toBe(200);
        expect(await isRevoked(targetToken1)).toBe(true);
        expect(await isRevoked(targetToken2)).toBe(true);
        expect((await request(app).post('/api/auth/login').send({
            email: target.email,
            password: NEW_PASSWORD
        })).status).toBe(200);
    });

    it('updateMe rifiuta tipi errati, campi non ammessi e password incompleta', async () => {
        const email = `types-${Date.now()}@test.com`;
        const user = await createUser(email);
        const { token } = await createSession(user._id, 1);

        const invalidBodies = [
            { firstName: 42 },
            { lastName: true },
            { phone: 123456 },
            { avatar: { url: 'https://example.test/a.png' } },
            { isActive: false, firstName: 'Hack' },
            { currentPassword: OLD_PASSWORD }
        ];

        for (const body of invalidBodies) {
            const res = await request(app)
                .patch('/api/auth/me')
                .set('Cookie', cookieHeader(token))
                .send(body);
            expect(res.status).toBe(400);
        }

        const unchanged = await UserModel.findById(user._id);
        expect(unchanged!.firstName).toBe('Session');
        expect(unchanged!.lastName).toBe('Test');
        expect(unchanged!.isActive).toBe(true);
        expect(await isRevoked(token)).toBe(false);
    });

    it('updateMe accetta un profilo valido e normalizza le stringhe', async () => {
        const email = `valid-${Date.now()}@test.com`;
        const user = await createUser(email);
        const { token } = await createSession(user._id, 1);

        const res = await request(app)
            .patch('/api/auth/me')
            .set('Cookie', cookieHeader(token))
            .send({ firstName: '  Nuovo  ', lastName: 'Nome', phone: '  333  ' });

        expect(res.status).toBe(200);
        const updated = await UserModel.findById(user._id);
        expect(updated!.firstName).toBe('Nuovo');
        expect(updated!.lastName).toBe('Nome');
        expect(updated!.phone).toBe('333');
        expect(await isRevoked(token)).toBe(false);
    });
});
