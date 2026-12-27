import { Router } from 'express';

import { listRoles } from '../controllers/roles.controller';
import { authMiddleware } from '../middlewares/auth.middleware';
import { hasRole } from '../middlewares/role.middleware';
import { asyncHandler } from '../utils/async-handler';

export const rolesRouter = Router();

rolesRouter.use(asyncHandler(authMiddleware));

// Elenco ruoli: chi gestisce assegnazioni (platform-admin o event-admin).
// L'event-admin vede solo ruoli assegnabili nel proprio ambito (filtrati in controller).
rolesRouter.get('/', asyncHandler(hasRole(['platform-admin', 'event-admin'])), asyncHandler(listRoles));
