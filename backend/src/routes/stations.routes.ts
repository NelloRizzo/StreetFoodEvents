import { Router } from 'express';

import {
    createStation,
    deleteStation,
    getStationById,
    listStations,
    reorderStations,
    updateStation
} from '../controllers/stations.controller';
import { authMiddleware } from '../middlewares/auth.middleware';
import { hasRole } from '../middlewares/role.middleware';
import { asyncHandler } from '../utils/async-handler';

export const stationsRouter = Router();

stationsRouter.get('/', asyncHandler(listStations));
stationsRouter.get('/:stationId', asyncHandler(getStationById));

// SEC-21: le postazioni sono configurazione operativa; lo stand di appartenenza
// e' nel body (verificato nel controller), qui si richiede un ruolo abilitato.
stationsRouter.post('/', asyncHandler(authMiddleware), asyncHandler(hasRole(['platform-admin', 'event-admin', 'stand-admin'])), asyncHandler(createStation));
stationsRouter.patch('/reorder', asyncHandler(authMiddleware), asyncHandler(hasRole(['platform-admin', 'event-admin', 'stand-admin'])), asyncHandler(reorderStations));
stationsRouter.patch('/:stationId', asyncHandler(authMiddleware), asyncHandler(hasRole(['platform-admin', 'event-admin', 'stand-admin'])), asyncHandler(updateStation));
stationsRouter.delete('/:stationId', asyncHandler(authMiddleware), asyncHandler(hasRole(['platform-admin', 'event-admin', 'stand-admin'])), asyncHandler(deleteStation));
