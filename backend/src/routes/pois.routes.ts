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

// SEC-21: i POI sono configurazione dei contest (allineato a /contest-pois).
poisRouter.post('/', asyncHandler(authMiddleware), asyncHandler(hasRole(['contest-admin', 'platform-admin'])), asyncHandler(createPoi));
poisRouter.patch('/:poiId', asyncHandler(authMiddleware), asyncHandler(hasRole(['contest-admin', 'platform-admin'])), asyncHandler(updatePoi));
poisRouter.delete('/:poiId', asyncHandler(authMiddleware), asyncHandler(hasRole(['contest-admin', 'platform-admin'])), asyncHandler(deletePoi));
