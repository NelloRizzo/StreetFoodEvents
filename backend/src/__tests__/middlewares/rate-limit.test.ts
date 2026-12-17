import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createAuthLimiter } from '../../middlewares/rate-limit.middleware';

function makeApp(skip?: () => boolean) {
  const app = express();
  app.post(
    '/login',
    createAuthLimiter({ windowMs: 60_000, limit: 2, ...(skip ? { skip } : {}) }),
    (_req, res) => res.status(200).json({ ok: true })
  );
  return app;
}

describe('SEC-13 auth rate limiter', () => {
  it('returns 429 after the configured number of attempts', async () => {
    const app = makeApp(() => false);

    const first = await request(app).post('/login');
    const second = await request(app).post('/login');
    const third = await request(app).post('/login');

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(third.status).toBe(429);
    expect(third.body.message).toBe('Troppe richieste, riprova più tardi');
  });

  it('does not count requests when skip returns true', async () => {
    const app = makeApp(() => true);

    for (let i = 0; i < 4; i += 1) {
      const res = await request(app).post('/login');
      expect(res.status).toBe(200);
    }
  });
});
