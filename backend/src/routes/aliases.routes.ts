import { Router } from 'express';

import {
    createAlias,
    deleteAlias,
    getAliasById,
    listAliases,
    resolveAlias,
    resolveStandAliasInEvent,
    updateAlias
} from '../controllers/aliases.controller';
import { authMiddleware } from '../middlewares/auth.middleware';
import { hasRole } from '../middlewares/role.middleware';
import { asyncHandler } from '../utils/async-handler';

export const aliasesRouter = Router();

// SEC-21: gestione alias solo admin (le rotte /resolve restano pubbliche).
aliasesRouter.use(asyncHandler(authMiddleware));
aliasesRouter.use(asyncHandler(hasRole('platform-admin')));

aliasesRouter.get('/', asyncHandler(listAliases));
aliasesRouter.get('/:aliasId', asyncHandler(getAliasById));
aliasesRouter.post('/', asyncHandler(createAlias));
aliasesRouter.patch('/:aliasId', asyncHandler(updateAlias));
aliasesRouter.delete('/:aliasId', asyncHandler(deleteAlias));

export const resolveRouter = Router();

/* Registrata PRIMA di `/:entityType/:alias`: il segmento in piu' del link
   annidato (/show/stand/<evento>/<stand>) finirebbe altrimenti dentro `:alias`
   e la rotta semplice risponderebbe 404 su un alias che invece esiste. */
resolveRouter.get('/stand/:eventAlias/:standAlias', asyncHandler(resolveStandAliasInEvent));

resolveRouter.get('/:entityType/:alias', asyncHandler(resolveAlias));
