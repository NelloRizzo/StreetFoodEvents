import * as argon2 from 'argon2';
import type { Express } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { UserModel } from '../../models/user.model';
import { isValidPassword } from '../../utils/password-policy';
import { createTestApp } from '../helpers/test-app';

const app: Express = createTestApp();

describe('SEC-13 password policy and uniform auth messages', () => {
  it('accepts only passwords between 12 and 128 characters', () => {
    expect(isValidPassword('Short123!')).toBe(false);
    expect(isValidPassword('Password123!')).toBe(true);
    expect(isValidPassword('x'.repeat(129))).toBe(false);
  });

  it('rejects missing identity fields and an invalid email at registration', async () => {
    // SEC-12: the password is no longer collected at registration — it is
    // chosen after email confirmation. Password policy applies at activation.
    const missing = await request(app).post('/api/auth/register').send({
      firstName: '',
      lastName: 'Test',
      email: `sec-missing-${Date.now()}@test.com`
    });
    expect(missing.status).toBe(400);

    const badEmail = await request(app).post('/api/auth/register').send({
      firstName: 'Sec',
      lastName: 'Test',
      email: 'not-an-email'
    });
    expect(badEmail.status).toBe(400);
    expect(badEmail.body.message).toMatch(/email/i);
  });

  it('returns the same 401 for an unknown email and a wrong password', async () => {
    const email = `sec-login-${Date.now()}@test.com`;
    await UserModel.create({
      firstName: 'Sec',
      lastName: 'Login',
      email,
      passwordHash: await argon2.hash('Password123!'),
      isActive: true,
      activatedAt: new Date()
    });

    const unknown = await request(app)
      .post('/api/auth/login')
      .send({ email: `nobody-${Date.now()}@test.com`, password: 'Password123!' });
    const wrongPassword = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'WrongPassword123!' });

    expect(unknown.status).toBe(401);
    expect(wrongPassword.status).toBe(401);
    expect(unknown.body.message).toBe(wrongPassword.body.message);
    expect(unknown.body.message).toBe('Invalid credentials');
  });
});
