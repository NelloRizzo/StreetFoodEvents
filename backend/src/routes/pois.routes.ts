import { Router } from 'express';

import {
    createPoi,
    deletePoi,
    getPoiById,
    listPois,
    updatePoi
} from '../controllers/pois.controller';
import { authMiddleware } from '../middlewares/auth.middleware';
import { hasRole } from '../middlewares/role.middleware';
import { asyncHandler } from '../utils/async-handler';

export const poisRouter = Router();

poisRouter.get('/', asyncHandler(listPois));
poisRouter.get('/:poiId', asyncHandler(getPoiById));

// SEC-21/SEC-23: i POI sono configurazione dei contest (allineato a /contest-pois).
// Il guard è grossolano (eventId arriva dal body o dal documento): lo scope stretto
// sull'evento è verificato nel controller via getScopeAssignments.
poisRouter.post('/', asyncHandler(authMiddleware), asyncHandler(hasRole(['contest-admin', 'event-admin', 'platform-admin'])), asyncHandler(createPoi));
poisRouter.patch('/:poiId', asyncHandler(authMiddleware), asyncHandler(hasRole(['contest-admin', 'event-admin', 'platform-admin'])), asyncHandler(updatePoi));
poisRouter.delete('/:poiId', asyncHandler(authMiddleware), asyncHandler(hasRole(['contest-admin', 'event-admin', 'platform-admin'])), asyncHandler(deletePoi));
