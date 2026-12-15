import type { Request, Response } from 'express';
import { type HydratedDocument, Types } from 'mongoose';

import { EventModel } from '../models/event.model';
import { EventPhotoModel } from '../models/event-photo.model';
import { SocialPostModel, type SocialPlatform, type SocialPost } from '../models/social-post.model';
import { getSocialPublishConfig } from '../services/social-publish.service';

const CAROUSEL_MIN_PHOTOS = 2;
const CAROUSEL_MAX_PHOTOS = 10;
const CAROUSEL_FORMATS = ['jpg', 'jpeg', 'png'];

function isValidObjectId(value: string | undefined): value is string {
    return value !== undefined && Types.ObjectId.isValid(value);
}

/** Giorno locale dell'evento (YYYY-MM-DD nel suo fuso): chiave del guard
 *  «un carosello al giorno». Fuso non valido → fallback UTC, mai 500. */
function localDayKey(timezone: string): string {
    try {
        const parts = new Intl.DateTimeFormat('en-US', {
            timeZone: timezone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
        }).formatToParts(new Date());
        const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
        return `${get('year')}-${get('month')}-${get('day')}`;
    } catch {
        return new Date().toISOString().slice(0, 10);
    }
}

function toPostResponse(post: HydratedDocument<SocialPost>) {
    const photoIds = post.photoIds?.length
        ? post.photoIds.map((id) => id.toString())
        : post.photoId
          ? [post.photoId.toString()]
          : [];
    return {
        id: post._id.toString(),
        eventId: post.eventId.toString(),
        photoId: post.photoId ? post.photoId.toString() : null,
        photoIds,
        kind: post.kind ?? 'single',
        platform: post.platform,
        caption: post.caption,
        status: post.status,
        attempts: post.attempts,
        lastError: post.lastError ?? null,
        remotePostId: post.remotePostId ?? null,
        permalink: post.permalink ?? null,
        publishedAt: post.publishedAt ?? null,
        createdAt: post.createdAt
    };
}

export async function getSocialPublishConfigView(_req: Request, res: Response) {
    return res.status(200).json(getSocialPublishConfig());
}

export async function createSocialPosts(req: Request, res: Response) {
    const { eventId } = req.params;

    if (!isValidObjectId(eventId)) {
        return res.status(400).json({ message: 'Invalid event id' });
    }

    const {
        photoIds,
        platforms,
        caption,
        kind: rawKind
    } = req.body as {
        photoIds?: unknown;
        platforms?: unknown;
        caption?: unknown;
        kind?: unknown;
    };

    const kind = rawKind === undefined ? 'single' : rawKind;
    if (kind !== 'single' && kind !== 'carousel') {
        return res.status(400).json({ message: 'Invalid kind' });
    }
    const isCarousel = kind === 'carousel';

    if (
        !Array.isArray(photoIds) ||
        photoIds.length === 0 ||
        photoIds.some((id) => !isValidObjectId(id))
    ) {
        return res.status(400).json({ message: 'Invalid photo ids' });
    }

    const validPlatforms: SocialPlatform[] = ['facebook', 'instagram'];
    if (
        !Array.isArray(platforms) ||
        platforms.length === 0 ||
        platforms.some((p) => typeof p !== 'string' || !validPlatforms.includes(p as SocialPlatform))
    ) {
        return res.status(400).json({ message: 'Invalid platforms' });
    }

    // Carosello: gli id duplicati si deduplicano preservando l'ordine
    // (è l'ordine delle slide). Per i 'single' il payload resta com'è.
    const uniquePhotoIds = isCarousel ? [...new Set(photoIds as string[])] : (photoIds as string[]);

    // Minimo 2 / massimo 10 sono vincoli dell'API Instagram per i caroselli.
    if (isCarousel && (uniquePhotoIds.length < CAROUSEL_MIN_PHOTOS || uniquePhotoIds.length > CAROUSEL_MAX_PHOTOS)) {
        return res.status(400).json({ message: 'Il carosello richiede da 2 a 10 foto' });
    }

    const photos = await EventPhotoModel.find({ _id: { $in: uniquePhotoIds }, eventId });

    if (photos.length !== uniquePhotoIds.length) {
        return res.status(404).json({ message: 'One or more photos not found' });
    }

    const videos = photos.filter((p) => p.type === 'video');
    if (videos.length > 0) {
        return res.status(400).json({ message: 'Pubblicazione social disponibile solo per le foto' });
    }

    // Instagram accetta solo JPEG/PNG nei container: meglio rifiutare subito
    // con un messaggio chiaro che fallire in coda dopo minuti di retry.
    if (isCarousel) {
        const badFormat = photos.some(
            (p) => !CAROUSEL_FORMATS.includes((p.image?.format ?? '').toLowerCase())
        );
        if (badFormat) {
            return res
                .status(400)
                .json({ message: 'Il carosello è disponibile solo per foto JPG o PNG' });
        }
    }

    const config = getSocialPublishConfig();
    const normalizedCaption = typeof caption === 'string' ? caption.trim() : '';
    const userId = req.user?.id ?? null;

    // Guard giornaliero: un carosello al giorno per evento+piattaforma.
    // Un carosello 'failed' non blocca una nuova creazione.
    let dailyKey: string | null = null;
    if (isCarousel) {
        const event = await EventModel.findById(eventId).select('timezone').lean();
        dailyKey = localDayKey(event?.timezone || 'Europe/Rome');

        for (const platform of platforms as SocialPlatform[]) {
            const existing = await SocialPostModel.exists({
                eventId,
                platform,
                kind: 'carousel',
                dailyKey,
                status: { $in: ['pending', 'processing', 'published'] }
            });
            if (existing) {
                const label = platform === 'facebook' ? 'Facebook' : 'Instagram';
                return res.status(409).json({
                    message: `Carosello di oggi già presente per ${label}: un carosello al giorno`
                });
            }
        }
    }

    const docs = isCarousel
        ? (platforms as SocialPlatform[]).map((platform) => ({
              eventId,
              photoId: uniquePhotoIds[0],
              photoIds: uniquePhotoIds,
              kind: 'carousel' as const,
              dailyKey,
              platform,
              caption: normalizedCaption,
              requestedByUserId: userId
          }))
        : (photoIds as string[]).flatMap((photoId) =>
              (platforms as SocialPlatform[]).map((platform) => ({
                  eventId,
                  photoId,
                  platform,
                  caption: normalizedCaption,
                  requestedByUserId: userId
              }))
          );

    const inserted = await SocialPostModel.insertMany(docs);
    const posts = await SocialPostModel.find({ _id: { $in: inserted.map((d) => d._id) } }).sort({
        createdAt: 1,
        _id: 1
    });

    for (const post of posts) {
        if (!config[post.platform]) {
            post.status = 'failed';
            post.lastError = `Piattaforma ${post.platform} non configurata`;
            await post.save();
        }
    }

    return res.status(201).json({ items: posts.map(toPostResponse) });
}

export async function listSocialPosts(req: Request, res: Response) {
    const { eventId } = req.params;

    if (!isValidObjectId(eventId)) {
        return res.status(400).json({ message: 'Invalid event id' });
    }

    const { ids } = req.query;
    let idFilter: string[] = [];

    if (typeof ids === 'string' && ids.trim().length > 0) {
        idFilter = ids.split(',').map((id) => id.trim()).filter((id) => isValidObjectId(id));
        if (idFilter.length === 0) {
            return res.status(200).json({ items: [] });
        }
    }

    const posts = await SocialPostModel.find({
        eventId,
        ...(idFilter.length > 0 ? { _id: { $in: idFilter } } : {})
    })
        .sort({ createdAt: -1 })
        .limit(100);

    return res.status(200).json({ items: posts.map(toPostResponse) });
}
