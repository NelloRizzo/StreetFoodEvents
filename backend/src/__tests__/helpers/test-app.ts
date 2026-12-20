import express from 'express';
import cookieParser from 'cookie-parser';
import { Error as MongooseError } from 'mongoose';

import { authRouter } from '../../routes/auth.routes';
import { eventsRouter } from '../../routes/events.routes';
import { standsRouter } from '../../routes/stands.routes';
import { stationsRouter } from '../../routes/stations.routes';
import { productsRouter } from '../../routes/products.routes';
import { usersRouter } from '../../routes/users.routes';
import { eventProductsRouter } from '../../routes/event-products.routes';
import { favoritesRouter } from '../../routes/favorites.routes';
import { ordersRouter } from '../../routes/orders.routes';
import { aliasesRouter, resolveRouter } from '../../routes/aliases.routes';
import { rolesRouter } from '../../routes/roles.routes';
import { userRolesRouter } from '../../routes/user-roles.routes';
import { userStationsRouter } from '../../routes/user-stations.routes';
import { eventPhotosRouter } from '../../routes/event-photos.routes';
import photoContestsRoutes from '../../routes/photo-contests.routes';
import { eventFramesRouter } from '../../routes/event-frames.routes';
import { poisRouter } from '../../routes/pois.routes';
import { usageContractsRouter } from '../../routes/usage-contracts.routes';
import { framesRouter } from '../../routes/frames.routes';
import { exchangeRouter } from '../../routes/exchange.routes';
import { contestsRouter } from '../../routes/contests.routes';
import { myPhotosRouter } from '../../routes/my-photos.routes';
import { eventSocialRouter } from '../../routes/social.routes';
import { syncRouter } from '../../routes/sync.routes';
import { adhesionFormRouter } from '../../routes/adhesion-form.routes';
import { promotionsRouter } from '../../routes/promotions.routes';
import { standAdhesionsRouter } from '../../routes/stand-adhesions.routes';
import { advertisementsRouter } from '../../routes/advertisements.routes';
import { drawsRouter } from '../../routes/draws.routes';
import { blogRouter } from '../../routes/blog.routes';
import { reviewsRouter } from '../../routes/reviews.routes';
import { visitorsRouter } from '../../routes/visitors.routes';
import { analyticsRouter } from '../../routes/analytics.routes';
import { badgesRouter } from '../../routes/badges.routes';
import { uploadRouter } from '../../routes/upload.routes';

export function createTestApp() {
    const app = express();

    app.use(cookieParser());
    app.use(express.json());
    app.use(express.urlencoded({ extended: true }));

    app.get('/health', (_req, res) => {
        res.status(200).json({ status: 'ok' });
    });

    app.use('/api/auth', authRouter);
    app.use('/api/events', eventsRouter);
    app.use('/api/stands', standsRouter);
    app.use('/api/stations', stationsRouter);
    app.use('/api/products', productsRouter);
    app.use('/api/users', usersRouter);
    app.use('/api/event-products', eventProductsRouter);
    app.use('/api/favorites', favoritesRouter);
    app.use('/api/orders', ordersRouter);
    app.use('/api/aliases', aliasesRouter);
    app.use('/api/resolve', resolveRouter);
    app.use('/api/roles', rolesRouter);
    app.use('/api/user-roles', userRolesRouter);
    app.use('/api/user-stations', userStationsRouter);
    app.use('/api/events/:eventId/photos', eventPhotosRouter);
    app.use('/api/events/:eventId/photo-contests', photoContestsRoutes);
    app.use('/api/events/:eventId/frames', eventFramesRouter);
    app.use('/api/frames', framesRouter);
    app.use('/api/pois', poisRouter);
    app.use('/api/usage-contracts', usageContractsRouter);
    app.use('/api/exchange', exchangeRouter);
    app.use('/api/contests', contestsRouter);
    app.use('/api/photos', myPhotosRouter);
    app.use('/api/events/:eventId/social', eventSocialRouter);
    app.use('/api/events/:eventId/adhesion-form', adhesionFormRouter);
    app.use('/api/events/:eventId/promotions', promotionsRouter);
    app.use('/api/events/:eventId/adhesions', standAdhesionsRouter);
    app.use('/api/advertisements', advertisementsRouter);
    app.use('/api/draws', drawsRouter);
    app.use('/api/blog', blogRouter);
    app.use('/api/sync', syncRouter);
    app.use('/api/events/:eventId/reviews', reviewsRouter);
    app.use('/api/events/:eventId/visitors', visitorsRouter);
app.use('/api/events/:eventId/analytics', analyticsRouter);
app.use('/api/badges', badgesRouter);
    app.use('/api/upload', uploadRouter);

    app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
        if (error instanceof MongooseError.ValidationError) {
            return res.status(400).json({ message: error.message });
        }
        console.error(error);
        return res.status(500).json({ message: 'Internal server error' });
    });

    return app;
}
