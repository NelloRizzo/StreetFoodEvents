import * as argon2 from 'argon2';
import type { Express } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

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
import { createTestApp } from '../helpers/test-app';

let app: Express;
let seq = 0;

async function createSession(
    assignments: Array<{
        slug: string;
        scope: 'platform' | 'event' | 'stand';
        eventId?: unknown;
        standId?: unknown;
        startsAt?: Date | null;
        endsAt?: Date | null;
    }> = []
) {
    const user = await UserModel.create({
        firstName: 'SEC',
        lastName: 'Ventidue',
        email: `sec22-${process.pid}-${seq++}@example.com`,
        passwordHash: await argon2.hash('Password123!'),
        isActive: true
    });

    for (const item of assignments) {
        const role = await RoleModel.findOne({ slug: item.slug, scope: item.scope })
            ?? await RoleModel.create({
                name: item.slug,
                slug: item.slug,
                scope: item.scope,
                permissions: [],
                isActive: true
            });
        await UserRoleModel.create({
            userId: user._id,
            roleId: role._id,
            isActive: true,
            ...item
        });
    }

    const token = generateSessionToken();
    await SessionModel.create({
        userId: user._id,
        tokenHash: hashSessionToken(token),
        expiresAt: getSessionExpiryDate(),
        lastActivityAt: new Date()
    });

    return `sid=${token}`;
}

async function createEvent() {
    return EventModel.create({
        name: `Evento SEC-22 ${seq++}`,
        location: { label: 'Loc', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } },
        startDate: new Date('2026-06-01'),
        endDate: new Date('2026-06-07'),
        currencyName: 'TC'
    });
}

beforeEach(() => {
    app = createTestApp();
});

describe('SEC-22 — flag admin per slug esplicito e finestre temporali', () => {
    it('writer (scope platform) NON e platform-admin', async () => {
        const cookie = await createSession([{ slug: 'writer', scope: 'platform' }]);

        const roles = await request(app).get('/api/auth/me/roles').set('Cookie', cookie);
        expect(roles.status).toBe(200);
        expect(roles.body.isPlatformAdmin).toBe(false);
        expect(roles.body.isEventAdmin).toBe(false);
        expect(roles.body.roles).toHaveLength(1);

        const me = await request(app).get('/api/auth/me').set('Cookie', cookie);
        expect(me.body.user.isAdmin).toBe(false);
        expect(me.body.user.isPlatformAdmin).toBe(false);
    });

    it('platform-admin scaduto non autorizza né flag né guard', async () => {
        const event = await createEvent();
        const cookie = await createSession([{
            slug: 'platform-admin',
            scope: 'platform',
            endsAt: new Date(Date.now() - 60_000)
        }]);

        const roles = await request(app).get('/api/auth/me/roles').set('Cookie', cookie);
        expect(roles.body.isPlatformAdmin).toBe(false);
        expect(roles.body.roles).toEqual([]);

        const me = await request(app).get('/api/auth/me').set('Cookie', cookie);
        expect(me.body.user.isAdmin).toBe(false);

        const guard = await request(app).get(`/api/exchange/${event._id}/users`).set('Cookie', cookie);
        expect(guard.status).toBe(403);
    });

    it('event-admin non ancora valido non vede l\'evento nella lista gestione', async () => {
        const valid = await createEvent();
        const future = await createEvent();
        const cookie = await createSession([
            { slug: 'event-admin', scope: 'event', eventId: valid._id },
            {
                slug: 'event-admin',
                scope: 'event',
                eventId: future._id,
                startsAt: new Date(Date.now() + 60_000)
            }
        ]);

        const me = await request(app).get('/api/auth/me').set('Cookie', cookie);
        expect(me.body.user.isAdmin).toBe(true);
        expect(me.body.user.adminEventIds).toEqual([valid._id.toString()]);

        const guard = await request(app).get(`/api/exchange/${future._id}/users`).set('Cookie', cookie);
        expect(guard.status).toBe(403);

        /* La lista amministrativa filtra con getEventAccess: l'evento con
         * assegnazione futura non compare. */
        const list = await request(app).get('/api/events').set('Cookie', cookie);
        expect(list.status).toBe(200);
        expect(list.body.items.map((e: { id: string }) => e.id)).toEqual([valid._id.toString()]);
    });

    it('event-admin con finestra aperta vede solo il proprio evento', async () => {
        const mine = await createEvent();
        const other = await createEvent();
        const cookie = await createSession([{
            slug: 'event-admin',
            scope: 'event',
            eventId: mine._id,
            startsAt: new Date(Date.now() - 60_000),
            endsAt: new Date(Date.now() + 60_000)
        }]);

        const me = await request(app).get('/api/auth/me').set('Cookie', cookie);
        expect(me.body.user.isAdmin).toBe(true);
        expect(me.body.user.adminEventIds).toEqual([mine._id.toString()]);

        const guard = await request(app).get(`/api/exchange/${mine._id}/users`).set('Cookie', cookie);
        expect(guard.status).toBe(200);

        const cross = await request(app).get(`/api/exchange/${other._id}/users`).set('Cookie', cookie);
        expect(cross.status).toBe(403);
    });
});
