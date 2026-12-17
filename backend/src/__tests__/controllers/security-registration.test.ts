import type { Express } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const emailState = vi.hoisted(() => ({
    sendActivationEmail: vi.fn()
}));

vi.mock('@/services/email.service', () => ({
    isEmailConfigured: () => true,
    sendPhotoEmail: vi.fn(),
    sendPhotosEmail: vi.fn(),
    sendActivationEmail: emailState.sendActivationEmail
}));

import { RoleModel } from '../../models/role.model';
import { SessionModel } from '../../models/session.model';
import { UserModel } from '../../models/user.model';
import { UserRoleModel } from '../../models/user-role.model';
import { createTestApp } from '../helpers/test-app';

const app: Express = createTestApp();

function lastUrl(): string {
    const calls = emailState.sendActivationEmail.mock.calls;
    const url = calls[calls.length - 1]?.[2];
    if (typeof url !== 'string') {
        throw new Error('Nessuna email di attivazione inviata');
    }
    return url;
}

function lastToken(): string {
    const token = lastUrl().split('/attiva/')[1];
    if (!token) {
        throw new Error('URL di attivazione malformato');
    }
    return token;
}

beforeEach(() => {
    vi.clearAllMocks();
    emailState.sendActivationEmail.mockResolvedValue(undefined);
});

describe('SEC-12: email-confirmed self-service registration', () => {
    it('creates an inactive standard account without password, session or role', async () => {
        // The role exists, so an automatic bootstrap assignment would be visible.
        await RoleModel.create({
            name: 'Platform admin',
            slug: 'platform-admin',
            scope: 'platform',
            permissions: [],
            isActive: true
        });

        const res = await request(app).post('/api/auth/register').send({
            firstName: 'Mario',
            lastName: 'Rossi',
            email: 'mario@sec12.test'
        });

        expect(res.status).toBe(202);
        expect(res.body).toEqual({ emailSent: true });
        expect(res.headers['set-cookie']).toBeUndefined();

        const user = await UserModel.findOne({ email: 'mario@sec12.test' })
            .select('+passwordHash +activationTokenHash');
        expect(user).not.toBeNull();
        expect(user!.isActive).toBe(false);
        expect(user!.activatedAt).toBeNull();
        expect(user!.passwordHash).toBeNull();
        expect(user!.activationTokenHash).toBeTruthy();
        expect(user!.activationTokenExpiresAt!.getTime()).toBeGreaterThan(Date.now());
        expect(await UserRoleModel.countDocuments({ userId: user!._id })).toBe(0);
        expect(await SessionModel.countDocuments({ userId: user!._id })).toBe(0);
        expect(emailState.sendActivationEmail).toHaveBeenCalledOnce();
        expect(lastUrl()).toContain('/attiva/');
    });

    it('never accepts a password at registration', async () => {
        const res = await request(app).post('/api/auth/register').send({
            firstName: 'Sec',
            lastName: 'Test',
            email: 'sec-password@sec12.test',
            password: 'Short123!'
        });

        expect(res.status).toBe(202);
        const user = await UserModel.findOne({ email: 'sec-password@sec12.test' }).select('+passwordHash');
        expect(user!.passwordHash).toBeNull();
        expect(user!.isActive).toBe(false);
    });

    it('rejects missing identity fields and invalid email before sending any mail', async () => {
        const missing = await request(app).post('/api/auth/register').send({
            firstName: '', lastName: 'Test', email: 'missing@sec12.test'
        });
        expect(missing.status).toBe(400);

        const invalid = await request(app).post('/api/auth/register').send({
            firstName: 'Sec', lastName: 'Test', email: 'not-an-email'
        });
        expect(invalid.status).toBe(400);
        expect(emailState.sendActivationEmail).not.toHaveBeenCalled();
        expect(await UserModel.countDocuments()).toBe(0);
    });

    it('fails closed and removes the account when the confirmation email cannot be delivered', async () => {
        emailState.sendActivationEmail.mockRejectedValue(new Error('Brevo down'));

        const res = await request(app).post('/api/auth/register').send({
            firstName: 'Sec', lastName: 'Test', email: 'undeliverable@sec12.test'
        });

        expect(res.status).toBe(503);
        expect(await UserModel.countDocuments({ email: 'undeliverable@sec12.test' })).toBe(0);
    });

    it('does not disclose unactivated accounts through login', async () => {
        await request(app).post('/api/auth/register').send({
            firstName: 'Sec', lastName: 'Test', email: 'pending@sec12.test'
        });

        const pending = await request(app).post('/api/auth/login').send({
            email: 'pending@sec12.test', password: 'AValidPassword1!'
        });
        const unknown = await request(app).post('/api/auth/login').send({
            email: 'nobody@sec12.test', password: 'AValidPassword1!'
        });

        expect(pending.status).toBe(401);
        expect(pending.body.message).toBe(unknown.body.message);
        expect(pending.body.message).toBe('Invalid credentials');
        expect(await SessionModel.countDocuments()).toBe(0);
    });

    it('resends a fresh link with a generic response and does not mail activated accounts', async () => {
        await request(app).post('/api/auth/register').send({
            firstName: 'Sec', lastName: 'Test', email: 'resend@sec12.test'
        });
        const oldToken = lastToken();

        const unknown = await request(app).post('/api/auth/resend-activation').send({
            email: 'nobody@sec12.test'
        });
        expect(unknown.status).toBe(200);
        expect(emailState.sendActivationEmail).toHaveBeenCalledOnce();

        const known = await request(app).post('/api/auth/resend-activation').send({
            email: 'resend@sec12.test'
        });
        expect(known.status).toBe(200);
        expect(known.body.message).toBe(unknown.body.message);
        expect(emailState.sendActivationEmail).toHaveBeenCalledTimes(2);

        const newToken = lastToken();
        expect(newToken).not.toBe(oldToken);

        const stale = await request(app).post('/api/auth/activate').send({
            token: oldToken, password: 'AValidPassword1!'
        });
        expect(stale.status).toBe(400);

        const activate = await request(app).post('/api/auth/activate').send({
            token: newToken, password: 'AValidPassword1!'
        });
        expect(activate.status).toBe(200);

        const afterActivation = await request(app).post('/api/auth/resend-activation').send({
            email: 'resend@sec12.test'
        });
        expect(afterActivation.status).toBe(200);
        expect(emailState.sendActivationEmail).toHaveBeenCalledTimes(2);
    });

    it('grants only a standard account after activation', async () => {
        await RoleModel.create({
            name: 'Platform admin',
            slug: 'platform-admin',
            scope: 'platform',
            permissions: [],
            isActive: true
        });
        await request(app).post('/api/auth/register').send({
            firstName: 'Sec', lastName: 'Test', email: 'standard@sec12.test'
        });
        const activate = await request(app).post('/api/auth/activate').send({
            token: lastToken(), password: 'AValidPassword1!'
        });
        expect(activate.status).toBe(200);

        const login = await request(app).post('/api/auth/login').send({
            email: 'standard@sec12.test', password: 'AValidPassword1!'
        });
        expect(login.status).toBe(200);
        expect(login.body.user.isAdmin).toBe(false);
        expect(login.body.user.isPlatformAdmin).toBe(false);
        expect(login.body.user.adminEventIds).toEqual([]);
    });
});
