import * as argon2 from 'argon2';
import type { Express } from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/config/cloudinary', () => ({ cloudinary: { upload: { stream: vi.fn() }, api: { delete_resources: vi.fn() } } }));
vi.mock('@/services/cloudinary-upload.service', () => ({ deleteImage: vi.fn().mockResolvedValue(undefined), uploadImage: vi.fn(), uploadImages: vi.fn() }));

import { ContestPOIModel } from '../../models/contest-poi.model';
import { ContestModel } from '../../models/contest.model';
import { ContestParticipationModel } from '../../models/contest-participation.model';
import { EventModel } from '../../models/event.model';
import { RoleModel } from '../../models/role.model';
import { SessionModel } from '../../models/session.model';
import { UserModel } from '../../models/user.model';
import { UserRoleModel } from '../../models/user-role.model';
import { createTestApp } from '../helpers/test-app';
import { generateSessionToken, getSessionExpiryDate, hashSessionToken } from '../../utils/session';

let app: Express;

async function createAuthSession(email: string) {
    const user = await UserModel.create({ firstName: 'C', lastName: 'T', email, passwordHash: await argon2.hash('Password123!'), isActive: true });
    const sessionToken = generateSessionToken();
    await SessionModel.create({ userId: user._id, tokenHash: hashSessionToken(sessionToken), expiresAt: getSessionExpiryDate(), lastActivityAt: new Date() });
    return { user, sessionToken };
}

async function assignContestAdmin(userId: string, eventId: string) {
    const role = await RoleModel.findOneAndUpdate(
        { slug: 'contest-admin' },
        { $set: { name: 'Contest Admin', slug: 'contest-admin', scope: 'event', permissions: ['manage'], isActive: true, isSystem: true } },
        { upsert: true, new: true }
    );
    await UserRoleModel.create({ userId, roleId: role!._id, eventId, isActive: true });
}

async function createEvent(name: string) {
    return EventModel.create({ name, location: { label: 'Loc', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } }, startDate: new Date('2026-06-01'), endDate: new Date('2026-06-07'), currencyName: 'TC' });
}

describe('Integration: contest scope (SEC-23)', () => {
    it('denies contest-admin of another event on contest/POI management', async () => {
        app = createTestApp();
        const eventA = await createEvent('A');
        const eventB = await createEvent('B');
        const { user, sessionToken } = await createAuthSession(`ca-${Date.now()}@test.com`);
        await assignContestAdmin(user._id.toString(), eventA._id.toString());

        const poiB = await ContestPOIModel.create({ eventId: eventB._id, name: 'POI B', hints: [], groups: [], sequenceOrder: 1 });
        const contestB = await ContestModel.create({ eventId: eventB._id, name: 'Contest B', durationMinutes: 30, requireSequence: false, prizes: [], isActive: true, orderedPOIIds: [poiB._id], pickConfig: null, autoPickedPOIIds: [], poiHintSelections: [] });
        const part = await ContestParticipationModel.create({ contestId: contestB._id, participantId: 'p1', scannedPOIIds: [poiB._id], startedAt: new Date(), completedAt: new Date(), isWinner: true, prizeAwarded: false, claimCode: 'ABC123' });

        const cookie = `sid=${sessionToken}`;
        const list = await request(app).get(`/api/contests/contest-pois?eventId=${eventB._id}`).set('Cookie', cookie);
        expect(list.status).toBe(403);

        const createPoi = await request(app).post('/api/contests/contest-pois').set('Cookie', cookie).send({ eventId: eventB._id.toString(), name: 'X' });
        expect(createPoi.status).toBe(403);

        const patchPoi = await request(app).patch(`/api/contests/contest-pois/${poiB._id}`).set('Cookie', cookie).send({ name: 'Hacked' });
        expect(patchPoi.status).toBe(403);

        const delPoi = await request(app).delete(`/api/contests/contest-pois/${poiB._id}`).set('Cookie', cookie);
        expect(delPoi.status).toBe(403);

        const createContest = await request(app).post('/api/contests').set('Cookie', cookie).send({ eventId: eventB._id.toString(), name: 'X', durationMinutes: 30 });
        expect(createContest.status).toBe(403);

        const patchContest = await request(app).patch(`/api/contests/${contestB._id}`).set('Cookie', cookie).send({ name: 'Hacked' });
        expect(patchContest.status).toBe(403);

        const startContest = await request(app).post(`/api/contests/${contestB._id}/start`).set('Cookie', cookie);
        expect(startContest.status).toBe(403);

        const award = await request(app).patch(`/api/contests/${contestB._id}/participation/${part.participantId}/award`).set('Cookie', cookie);
        expect(award.status).toBe(403);

        const qrs = await request(app).get(`/api/contests/${contestB._id}/poi-qrcodes`).set('Cookie', cookie);
        expect(qrs.status).toBe(403);

        const delContest = await request(app).delete(`/api/contests/${contestB._id}`).set('Cookie', cookie);
        expect(delContest.status).toBe(403);

        expect((await ContestPOIModel.findById(poiB._id).lean())?.name).toBe('POI B');
        expect((await ContestModel.findById(contestB._id).lean())?.name).toBe('Contest B');
    });
});
