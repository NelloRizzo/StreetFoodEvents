import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { app } from '../../app';

describe('SEC-10/11 CORS and CSRF origin guard', () => {
  it('allows CORS preflight from an allowed origin', async () => {
    const res = await request(app)
      .options('/api/auth/login')
      .set('Origin', 'https://streetfoodevents.onrender.com')
      .set('Access-Control-Request-Method', 'POST');

    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe('https://streetfoodevents.onrender.com');
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  it('does not reflect a disallowed origin', async () => {
    const res = await request(app)
      .options('/api/auth/login')
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'POST');

    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('blocks unsafe method with disallowed Origin', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('Origin', 'https://evil.example')
      .send({ email: 'a@b.com', password: 'password123' });

    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/CSRF/i);
  });

  it('blocks unsafe method with disallowed Referer when Origin missing', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('Referer', 'https://evil.example/phish')
      .send({ email: 'a@b.com', password: 'password123' });

    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/CSRF/i);
  });

  it('allows unsafe method with allowed Origin (passes CSRF guard)', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('Origin', 'https://streetfoodevents.onrender.com')
      .send({ email: 'a@b.com', password: 'password123' });

    // should NOT be blocked by CSRF guard (may be 400/401 from handler)
    expect(res.status).not.toBe(403);
  });

  it('allows unsafe method with no Origin/Referer (non-browser client)', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'a@b.com', password: 'password123' });

    expect(res.status).not.toBe(403);
  });
});
