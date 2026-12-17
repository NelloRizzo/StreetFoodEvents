import { Error as MongooseError } from 'mongoose';
import { MulterError } from 'multer';

import compression from 'compression';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import morgan from 'morgan';

import { env } from './config/env';
import { getAllowedOrigins } from './config/origins';
import { csrfOriginGuard } from './middlewares/csrf-origin.middleware';
import { authRouter } from './routes/auth.routes';
import { eventProductsRouter } from './routes/event-products.routes';
import { eventsRouter } from './routes/events.routes';
import { favoritesRouter } from './routes/favorites.routes';
import { ordersRouter } from './routes/orders.routes';
import { productsRouter } from './routes/products.routes';
import { rolesRouter } from './routes/roles.routes';
import { standsRouter } from './routes/stands.routes';
import { stationsRouter } from './routes/stations.routes';
import { uploadRouter } from './routes/upload.routes';
import { userRolesRouter } from './routes/user-roles.routes';
import { userStationsRouter } from './routes/user-stations.routes';
import { usersRouter } from './routes/users.routes';
import { adhesionFormRouter } from './routes/adhesion-form.routes';
import { aliasesRouter, resolveRouter } from './routes/aliases.routes';
import { eventFramesRouter } from './routes/event-frames.routes';
import { eventPhotosRouter } from './routes/event-photos.routes';
import { eventSocialRouter } from './routes/social.routes';
import { framesRouter } from './routes/frames.routes';
import { myPhotosRouter } from './routes/my-photos.routes';
import { poisRouter } from './routes/pois.routes';
import { contestsRouter } from './routes/contests.routes';
import { emailSubscriptionsRouter } from './routes/email-subscriptions.routes';
import { exchangeRouter } from './routes/exchange.routes';
import { usageContractsRouter } from './routes/usage-contracts.routes';
import { categoriesRouter } from './routes/categories.routes';
import { syncRouter } from './routes/sync.routes';
import { promotionsRouter } from './routes/promotions.routes';
import { standAdhesionsRouter } from './routes/stand-adhesions.routes';
import { advertisementsRouter } from './routes/advertisements.routes';
import { drawsRouter } from './routes/draws.routes';
import { blogRouter } from './routes/blog.routes';
import photoContestsRoutes from './routes/photo-contests.routes.js';
import { reviewsRouter } from './routes/reviews.routes';
import { visitorsRouter } from './routes/visitors.routes';
import { analyticsRouter } from './routes/analytics.routes';
import { badgesRouter } from './routes/badges.routes';

export const app = express();

app.disable('x-powered-by');
app.set('sessionCookieName', env.AUTH_SESSION_COOKIE_NAME);
// Behind Render/other reverse proxy: needed so req.ip and rate-limit see the real client IP.
app.set('trust proxy', 1);

const allowedOrigins = getAllowedOrigins();

app.use(
    cors({
        origin: (origin, callback) => {
            if (!origin) {
                callback(null, true);
                return;
            }
            // Normalize to compare; allow only configured origins (strict allowlist).
            let normalized = origin;
            try {
                normalized = new URL(origin).origin;
            } catch {
                callback(null, false);
                return;
            }
            if (allowedOrigins.has(normalized)) {
                callback(null, true);
            } else {
                callback(null, false);
            }
        },
        credentials: true,
        methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Cookie', 'Authorization', 'x-access-token']
    })
);
app.use(helmet());
app.use(compression());
app.use(morgan(env.NODE_ENV === 'production' ? 'combined' : 'dev'));
app.use(cookieParser());
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));

// SEC-11 (D2 cross-site): block cookie-authenticated cross-site mutations when
// the browser supplies an Origin/Referer that is not in the allowlist.
app.use('/api', csrfOriginGuard);

app.get('/health', (_req, res) => {
    return res.status(200).json({
        status: 'ok'
    });
});

app.use('/api/auth', authRouter);
app.use('/api/events', eventsRouter);
app.use('/api/event-products', eventProductsRouter);
app.use('/api/favorites', favoritesRouter);
app.use('/api/orders', ordersRouter);
app.use('/api/roles', rolesRouter);
app.use('/api/stands', standsRouter);
app.use('/api/stations', stationsRouter);
app.use('/api/products', productsRouter);
app.use('/api/user-roles', userRolesRouter);
app.use('/api/user-stations', userStationsRouter);
app.use('/api/upload', uploadRouter);
app.use('/api/users', usersRouter);
app.use('/api/usage-contracts', usageContractsRouter);
app.use('/api/pois', poisRouter);
app.use('/api/contests', contestsRouter);
app.use('/api/exchange', exchangeRouter);
app.use('/api/categories', categoriesRouter);
app.use('/api/email-subscriptions', emailSubscriptionsRouter);
app.use('/api/aliases', aliasesRouter);
app.use('/api/resolve', resolveRouter);
app.use('/api/frames', framesRouter);
app.use('/api/events/:eventId/photos', eventPhotosRouter);
app.use('/api/events/:eventId/social', eventSocialRouter);
app.use('/api/photos', myPhotosRouter);
app.use('/api/events/:eventId/frames', eventFramesRouter);
app.use('/api/events/:eventId/adhesion-form', adhesionFormRouter);
app.use('/api/sync', syncRouter);
app.use('/api/events/:eventId/promotions', promotionsRouter);
app.use('/api/events/:eventId/adhesions', standAdhesionsRouter);
app.use('/api/advertisements', advertisementsRouter);
app.use('/api/draws', drawsRouter);
app.use('/api/blog', blogRouter);
app.use('/api/events/:eventId/photo-contests', photoContestsRoutes);
app.use('/api/events/:eventId/reviews', reviewsRouter);
app.use('/api/events/:eventId/visitors', visitorsRouter);
app.use('/api/events/:eventId/analytics', analyticsRouter);
app.use('/api/badges', badgesRouter);

app.use((req, res) => {
    return res.status(404).json({
        message: `Route not found: ${req.method} ${req.originalUrl}`
    });
});

app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof MulterError) {
        if (error.code === 'LIMIT_FILE_SIZE') {
            return res.status(413).json({
                message: 'File troppo grande: dimensione massima 100 MB per i video, 10 MB per le immagini'
            });
        }

        return res.status(400).json({
            message: 'Errore di caricamento file: ' + error.message
        });
    }

    if (error instanceof MongooseError.ValidationError) {
        return res.status(400).json({
            message: error.message
        });
    }

    console.error(error);

    return res.status(500).json({
        message: 'Internal server error'
    });
});
