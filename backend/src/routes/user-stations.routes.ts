import { Router } from 'express';

import {
    createUserStation,
    deleteUserStation,
    getUserStationById,
    listUserStations
} from '../controllers/user-stations.controller';
import { authMiddleware } from '../middlewares/auth.middleware';
import { hasRole } from '../middlewares/role.middleware';
import { asyncHandler } from '../utils/async-handler';

export const userStationsRouter = Router();

userStationsRouter.use(asyncHandler(authMiddleware));
// SEC-21 D5: assegnazioni postazione sono operative/admin, mai per utente standard.
userStationsRouter.use(asyncHandler(hasRole(['platform-admin', 'event-admin', 'stand-admin'])));

userStationsRouter.get('/', asyncHandler(listUserStations));
userStationsRouter.get('/:userStationId', asyncHandler(getUserStationById));
userStationsRouter.post('/', asyncHandler(createUserStation));
userStationsRouter.delete('/:userStationId', asyncHandler(deleteUserStation));
