import * as argon2 from 'argon2';
import type { Express } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const metaState = vi.hoisted(() => ({
    accessToken: '',
    pageId: '',
    igUserId: ''
}));

vi.mock('@/config/env', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/config/env')>();
    return {
        ...actual,
        env: {
            ...actual.env,
            get META_PAGE_ACCESS_TOKEN() {
                return metaState.accessToken;
            },
            get META_PAGE_ID() {
                return metaState.pageId;
            },
            get META_IG_USER_ID() {
                return metaState.igUserId;
            }
        }
    };
});

import { EventModel } from '../../models/event.model';
import { EventPhotoModel } from '../../models/event-photo.model';
import { RoleModel } from '../../models/role.model';
import { SessionModel } from '../../models/session.model';
import { SocialPostModel } from '../../models/social-post.model';
import { UserModel } from '../../models/user.model';
import { UserRoleModel } from '../../models/user-role.model';
import { runSocialPublishQueueOnce } from '../../services/social-publish.service';
import {
    generateSessionToken,
    getSessionExpiryDate,
    hashSessionToken
} from '../../utils/session';
import { createTestApp } from '../helpers/test-app';

let app: Express;

async function createAuthSession(firstName: string) {
    const user = await UserModel.create({
        firstName,
        lastName: 'Social',
        email: `${firstName.toLowerCase()}-${Date.now()}-${Math.floor(Math.random() * 10000)}@test.com`,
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

    return { user, cookie: `sid=${sessionToken}` };
}

async function assignRole(userId: string, slug: string, eventId?: string) {
    const role = await RoleModel.create({
        name: `Role ${slug}`,
        slug,
        scope: eventId ? 'event' : 'platform',
        permissions: ['manage']
    });

    await UserRoleModel.create({
        userId,
        roleId: role._id,
        eventId,
        isActive: true
    });
}

async function createEvent(name = 'Sagra Social') {
    return EventModel.create({
        name,
        location: { label: 'Loc', coordinates: { type: 'Point', coordinates: [12.5, 41.9] } },
        startDate: new Date('2026-06-01'),
        endDate: new Date('2026-06-07'),
        currencyName: 'TC'
    });
}

async function createImagePhoto(
    eventId: string,
    createdBy: string,
    sequenceNumber = 1,
    format = 'jpg',
    urlSuffix = ''
) {
    return EventPhotoModel.create({
        eventId,
        type: 'image',
        image: {
            url: `https://res.cloudinary.com/demo/image/upload/photo${urlSuffix}.jpg`,
            publicId: `demo/photo${urlSuffix}`,
            width: 1080,
            height: 1080,
            format,
            bytes: 5000
        },
        sequenceNumber,
        takenAt: new Date(),
        createdBy
    });
}

function jsonResponse(payload: unknown) {
    return {
        ok: true,
        status: 200,
        json: async () => payload
    };
}

function installGraphFetchMock() {
    const calls: string[] = [];
    const bodies: { url: string; body: URLSearchParams }[] = [];
    let childCounter = 0;
    let fbPhotoCounter = 0;

    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = input.toString();
        calls.push(url);
        const body = new URLSearchParams(typeof init?.body === 'string' ? init.body : '');
        bodies.push({ url, body });

        // Status poll di qualunque container (singolo, figlio o padre).
        if (url.includes('?fields=status_code')) {
            return jsonResponse({ status_code: 'FINISHED' });
        }
        // Carosello Facebook: upload non pubblicato.
        if (url.includes('/page-123/photos') && body.get('published') === 'false') {
            fbPhotoCounter += 1;
            return jsonResponse({ id: `fb-photo-${fbPhotoCounter}` });
        }
        // Carosello Facebook: post unico sul feed.
        if (url.includes('/page-123/feed')) {
            return jsonResponse({ id: 'fb-feed-post-1' });
        }
        if (url.includes('/page-123/photos')) {
            return jsonResponse({ post_id: 'fb-post-1', id: 'photo-node-1' });
        }
        // Carosello Instagram: container figlio.
        if ((url.endsWith('/ig-456/media') || url.includes('/ig-456/media?')) && body.get('is_carousel_item') === 'true') {
            childCounter += 1;
            return jsonResponse({ id: `child-${childCounter}` });
        }
        // Carosello Instagram: container padre.
        if ((url.endsWith('/ig-456/media') || url.includes('/ig-456/media?')) && body.get('media_type') === 'CAROUSEL') {
            return jsonResponse({ id: 'carousel-parent-1' });
        }
        if (url.includes('/ig-456/media?') || url.endsWith('/ig-456/media')) {
            return jsonResponse({ id: 'container-1' });
        }
        if (url.includes('/ig-456/media_publish')) {
            return jsonResponse({
                id: body.get('creation_id') === 'carousel-parent-1' ? 'ig-carousel-1' : 'ig-post-1'
            });
        }
        if (url.includes('ig-carousel-1')) {
            return jsonResponse({ permalink: 'https://instagram.com/p/ig-carousel-1' });
        }
        if (url.includes('ig-post-1')) {
            return jsonResponse({ permalink: 'https://instagram.com/p/ig-post-1' });
        }
        if (url.includes('fb-feed-post-1')) {
            return jsonResponse({ permalink_url: 'https://facebook.com/fb-feed-post-1' });
        }
        if (url.includes('fb-post-1')) {
            return jsonResponse({ permalink_url: 'https://facebook.com/fb-post-1' });
        }

        throw new Error(`Unexpected fetch: ${url}`);
    });

    vi.stubGlobal('fetch', fetchMock);
    return { fetchMock, calls, bodies };
}

beforeEach(() => {
    metaState.accessToken = '';
    metaState.pageId = '';
    metaState.igUserId = '';
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('Integration: social publish endpoints', () => {
    it('requires authentication for config', async () => {
        app = createTestApp();
        const event = await createEvent();

        const res = await request(app).get(`/api/events/${event._id}/social/config`);

        expect(res.status).toBe(401);
    });

    it('forbids users without photo-admin role', async () => {
        app = createTestApp();
        const event = await createEvent();
        const { user, cookie } = await createAuthSession('Plain');

        const resPost = await request(app)
            .post(`/api/events/${event._id}/social/posts`)
            .set('Cookie', cookie)
            .send({ photoIds: ['x'], platforms: ['facebook'] });
        expect(resPost.status).toBe(403);

        await assignRole(user._id.toString(), 'photo-admin', event._id.toString());

        const resOk = await request(app)
            .get(`/api/events/${event._id}/social/config`)
            .set('Cookie', cookie);
        expect(resOk.status).toBe(200);
        expect(resOk.body).toEqual({ facebook: false, instagram: false });
    });

    it('validates payloads', async () => {
        app = createTestApp();
        const event = await createEvent();
        const { user, cookie } = await createAuthSession('Validator');
        await assignRole(user._id.toString(), 'photo-admin', event._id.toString());
        metaState.accessToken = 'token';
        metaState.pageId = 'page-123';

        const resEmpty = await request(app)
            .post(`/api/events/${event._id}/social/posts`)
            .set('Cookie', cookie)
            .send({ photoIds: [], platforms: ['facebook'] });
        expect(resEmpty.status).toBe(400);

        const resPlatform = await request(app)
            .post(`/api/events/${event._id}/social/posts`)
            .set('Cookie', cookie)
            .send({ photoIds: [event._id.toString()], platforms: ['twitter'] });
        expect(resPlatform.status).toBe(400);
    });

    it('rejects photos of another event and videos', async () => {
        app = createTestApp();
        const eventA = await createEvent('Evento A');
        const eventB = await createEvent('Evento B');
        const { user, cookie } = await createAuthSession('Foreign');
        await assignRole(user._id.toString(), 'photo-admin', eventA._id.toString());

        const foreignPhoto = await createImagePhoto(eventB._id.toString(), user._id.toString());

        const resForeign = await request(app)
            .post(`/api/events/${eventA._id}/social/posts`)
            .set('Cookie', cookie)
            .send({ photoIds: [foreignPhoto._id.toString()], platforms: ['facebook'] });
        expect(resForeign.status).toBe(404);

        await EventPhotoModel.create({
            eventId: eventA._id,
            type: 'video',
            video: {
                url: 'https://res.cloudinary.com/demo/video/upload/clip.mp4',
                publicId: 'demo/clip',
                width: 1920,
                height: 1080,
                format: 'mp4',
                bytes: 90000,
                duration: 5
            },
            sequenceNumber: 1,
            takenAt: new Date(),
            createdBy: user._id
        });

        const videoDoc = await EventPhotoModel.findOne({ eventId: eventA._id, type: 'video' });
        const resVideo = await request(app)
            .post(`/api/events/${eventA._id}/social/posts`)
            .set('Cookie', cookie)
            .send({ photoIds: [videoDoc!._id.toString()], platforms: ['facebook'] });
        expect(resVideo.status).toBe(400);
        expect(resVideo.body.message).toContain('solo per le foto');
    });

    it('creates pending posts and publishes them to Facebook and Instagram', async () => {
        app = createTestApp();
        const event = await createEvent();
        const { user, cookie } = await createAuthSession('Publisher');
        await assignRole(user._id.toString(), 'photo-admin', event._id.toString());

        metaState.accessToken = 'secret-token';
        metaState.pageId = 'page-123';
        metaState.igUserId = 'ig-456';

        const photo = await createImagePhoto(event._id.toString(), user._id.toString());
        const { calls } = installGraphFetchMock();

        const res = await request(app)
            .post(`/api/events/${event._id}/social/posts`)
            .set('Cookie', cookie)
            .send({
                photoIds: [photo._id.toString()],
                platforms: ['facebook', 'instagram'],
                caption: 'Sagra della porchetta!'
            });

        expect(res.status).toBe(201);
        expect(res.body.items).toHaveLength(2);
        expect(res.body.items.map((i: { status: string }) => i.status)).toEqual(['pending', 'pending']);

        const processed = await runSocialPublishQueueOnce();
        expect(processed).toBe(2);

        const fbCall = calls.find((c) => c.includes('/page-123/photos'));
        expect(fbCall).toBeTruthy();

        const igContainerCall = calls.find((c) => c.includes('/ig-456/media'));
        expect(igContainerCall).toBeTruthy();
        const igPublishCall = calls.find((c) => c.includes('/ig-456/media_publish'));
        expect(igPublishCall).toBeTruthy();

        const listRes = await request(app)
            .get(`/api/events/${event._id}/social/posts`)
            .set('Cookie', cookie);

        expect(listRes.status).toBe(200);
        const byPlatform = new Map<string, { status: string; remotePostId: string | null; permalink: string | null; attempts: number }>(
            listRes.body.items.map((i: { platform: string }) => [i.platform, i])
        );

        const fb = byPlatform.get('facebook')!;
        expect(fb.status).toBe('published');
        expect(fb.remotePostId).toBe('fb-post-1');
        expect(fb.permalink).toBe('https://facebook.com/fb-post-1');

        const ig = byPlatform.get('instagram')!;
        expect(ig.status).toBe('published');
        expect(ig.remotePostId).toBe('ig-post-1');
        expect(ig.permalink).toBe('https://instagram.com/p/ig-post-1');
        expect(ig.attempts).toBe(1);
    });

    it('marks posts failed immediately when platform is not configured', async () => {
        app = createTestApp();
        const event = await createEvent();
        const { user, cookie } = await createAuthSession('NoConfig');
        await assignRole(user._id.toString(), 'photo-admin', event._id.toString());

        const photo = await createImagePhoto(event._id.toString(), user._id.toString());

        const res = await request(app)
            .post(`/api/events/${event._id}/social/posts`)
            .set('Cookie', cookie)
            .send({ photoIds: [photo._id.toString()], platforms: ['facebook', 'instagram'] });

        expect(res.status).toBe(201);
        const statuses = res.body.items.map((i: { status: string; lastError: string | null }) => ({
            status: i.status,
            lastError: i.lastError
        }));

        expect(statuses).toHaveLength(2);
        statuses.forEach((s: { status: string; lastError: string | null }) => {
            expect(s.status).toBe('failed');
            expect(s.lastError).toContain('non configurata');
        });

        const processed = await runSocialPublishQueueOnce();
        expect(processed).toBe(0);
    });

    it('publishes a carousel as one post per platform, preserving slide order', async () => {
        app = createTestApp();
        const event = await createEvent();
        const { user, cookie } = await createAuthSession('Carousel');
        await assignRole(user._id.toString(), 'photo-admin', event._id.toString());

        metaState.accessToken = 'secret-token';
        metaState.pageId = 'page-123';
        metaState.igUserId = 'ig-456';

        const p1 = await createImagePhoto(event._id.toString(), user._id.toString(), 1, 'jpg', '1');
        const p2 = await createImagePhoto(event._id.toString(), user._id.toString(), 2, 'jpg', '2');
        const p3 = await createImagePhoto(event._id.toString(), user._id.toString(), 3, 'png', '3');
        const { bodies } = installGraphFetchMock();

        // Ordine scelto dall'admin (diverso da quello di galleria).
        const order = [p3._id.toString(), p1._id.toString(), p2._id.toString()];

        const res = await request(app)
            .post(`/api/events/${event._id}/social/posts`)
            .set('Cookie', cookie)
            .send({ photoIds: order, platforms: ['facebook', 'instagram'], caption: 'Recap', kind: 'carousel' });

        expect(res.status).toBe(201);
        expect(res.body.items).toHaveLength(2);
        res.body.items.forEach((item: { kind: string; photoIds: string[] }) => {
            expect(item.kind).toBe('carousel');
            expect(item.photoIds).toEqual(order);
        });

        const processed = await runSocialPublishQueueOnce();
        expect(processed).toBe(2);

        // Instagram: 3 figli in ordine, poi il padre CAROUSEL con gli stessi figli.
        const childBodies = bodies.filter((b) => b.body.get('is_carousel_item') === 'true');
        expect(childBodies.map((b) => b.body.get('image_url'))).toEqual([
            p3.image!.url,
            p1.image!.url,
            p2.image!.url
        ]);
        const parentBody = bodies.find((b) => b.body.get('media_type') === 'CAROUSEL')?.body;
        expect(parentBody?.get('children')).toBe('child-1,child-2,child-3');
        expect(bodies.some((b) => b.url.includes('/ig-456/media_publish'))).toBe(true);

        // Facebook: 3 upload non pubblicati, poi un unico feed con attached_media in ordine.
        const fbUploads = bodies.filter((b) => b.url.includes('/page-123/photos') && b.body.get('published') === 'false');
        expect(fbUploads.map((b) => b.body.get('url'))).toEqual([p3.image!.url, p1.image!.url, p2.image!.url]);
        const feedBody = bodies.find((b) => b.url.includes('/page-123/feed'))?.body;
        expect(feedBody).toBeTruthy();
        expect(JSON.parse(feedBody!.get('attached_media[0]')!)).toEqual({ media_fbid: 'fb-photo-1' });
        expect(JSON.parse(feedBody!.get('attached_media[1]')!)).toEqual({ media_fbid: 'fb-photo-2' });
        expect(JSON.parse(feedBody!.get('attached_media[2]')!)).toEqual({ media_fbid: 'fb-photo-3' });
        expect(feedBody!.get('message')).toBe('Recap');

        const listRes = await request(app)
            .get(`/api/events/${event._id}/social/posts`)
            .set('Cookie', cookie);
        const byPlatform = new Map<string, { status: string; remotePostId: string | null; permalink: string | null }>(
            listRes.body.items.map((i: { platform: string }) => [i.platform, i])
        );
        expect(byPlatform.get('instagram')).toMatchObject({
            status: 'published',
            remotePostId: 'ig-carousel-1',
            permalink: 'https://instagram.com/p/ig-carousel-1'
        });
        expect(byPlatform.get('facebook')).toMatchObject({
            status: 'published',
            remotePostId: 'fb-feed-post-1',
            permalink: 'https://facebook.com/fb-feed-post-1'
        });
    });

    it('validates carousel payloads: count, duplicates, format', async () => {
        app = createTestApp();
        const event = await createEvent();
        const { user, cookie } = await createAuthSession('CarouselVal');
        await assignRole(user._id.toString(), 'photo-admin', event._id.toString());
        metaState.accessToken = 'secret-token';
        metaState.pageId = 'page-123';
        metaState.igUserId = 'ig-456';

        const p1 = await createImagePhoto(event._id.toString(), user._id.toString(), 1, 'jpg', 'a1');
        const p2 = await createImagePhoto(event._id.toString(), user._id.toString(), 2, 'jpg', 'a2');

        // Una sola foto: non è un carosello.
        const one = await request(app)
            .post(`/api/events/${event._id}/social/posts`)
            .set('Cookie', cookie)
            .send({ photoIds: [p1._id.toString()], platforms: ['instagram'], kind: 'carousel' });
        expect(one.status).toBe(400);

        // Undici foto: oltre il massimo Meta.
        const many = await Promise.all(
            Array.from({ length: 11 }, (_, i) =>
                createImagePhoto(event._id.toString(), user._id.toString(), 10 + i, 'jpg', `m${i}`)
            )
        );
        const eleven = await request(app)
            .post(`/api/events/${event._id}/social/posts`)
            .set('Cookie', cookie)
            .send({ photoIds: many.map((p) => p._id.toString()), platforms: ['instagram'], kind: 'carousel' });
        expect(eleven.status).toBe(400);
        expect(eleven.body.message).toContain('da 2 a 10');

        // Duplicati: deduplicati preservando l'ordine, creazione OK.
        const dup = await request(app)
            .post(`/api/events/${event._id}/social/posts`)
            .set('Cookie', cookie)
            .send({
                photoIds: [p1._id.toString(), p2._id.toString(), p1._id.toString()],
                platforms: ['instagram'],
                kind: 'carousel'
            });
        expect(dup.status).toBe(201);
        expect(dup.body.items[0].photoIds).toEqual([p1._id.toString(), p2._id.toString()]);
    });

    it('rejects carousel photos with unsupported format', async () => {
        app = createTestApp();
        const event = await createEvent();
        const { user, cookie } = await createAuthSession('CarouselFmt');
        await assignRole(user._id.toString(), 'photo-admin', event._id.toString());
        metaState.accessToken = 'secret-token';
        metaState.pageId = 'page-123';
        metaState.igUserId = 'ig-456';

        const webp = await createImagePhoto(event._id.toString(), user._id.toString(), 1, 'webp', 'w1');
        const jpg = await createImagePhoto(event._id.toString(), user._id.toString(), 2, 'jpg', 'w2');

        const res = await request(app)
            .post(`/api/events/${event._id}/social/posts`)
            .set('Cookie', cookie)
            .send({ photoIds: [jpg._id.toString(), webp._id.toString()], platforms: ['instagram'], kind: 'carousel' });

        expect(res.status).toBe(400);
        expect(res.body.message).toContain('JPG o PNG');
    });

    it('allows only one carousel per day per platform', async () => {
        app = createTestApp();
        const event = await createEvent();
        const { user, cookie } = await createAuthSession('CarouselDay');
        await assignRole(user._id.toString(), 'photo-admin', event._id.toString());
        metaState.accessToken = 'secret-token';
        metaState.pageId = 'page-123';
        metaState.igUserId = 'ig-456';

        const p1 = await createImagePhoto(event._id.toString(), user._id.toString(), 1, 'jpg', 'd1');
        const p2 = await createImagePhoto(event._id.toString(), user._id.toString(), 2, 'jpg', 'd2');
        const ids = [p1._id.toString(), p2._id.toString()];

        const first = await request(app)
            .post(`/api/events/${event._id}/social/posts`)
            .set('Cookie', cookie)
            .send({ photoIds: ids, platforms: ['instagram'], kind: 'carousel' });
        expect(first.status).toBe(201);

        const second = await request(app)
            .post(`/api/events/${event._id}/social/posts`)
            .set('Cookie', cookie)
            .send({ photoIds: ids, platforms: ['instagram'], kind: 'carousel' });
        expect(second.status).toBe(409);

        // Un carosello fallito non blocca una nuova creazione.
        await SocialPostModel.updateMany({ eventId: event._id, kind: 'carousel' }, { status: 'failed' });
        const retry = await request(app)
            .post(`/api/events/${event._id}/social/posts`)
            .set('Cookie', cookie)
            .send({ photoIds: ids, platforms: ['instagram'], kind: 'carousel' });
        expect(retry.status).toBe(201);
    });
});
