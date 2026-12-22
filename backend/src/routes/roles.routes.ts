import { Router } from 'express';

import { listRoles } from '../controllers/roles.controller';
import { authMiddleware } from '../middlewares/auth.middleware';
import { hasRole } from '../middlewares/role.middleware';
import { asyncHandler } from '../utils/async-handler';

export const rolesRouter = Router();

rolesRouter.use(asyncHandler(authMiddleware));

// SEC-21: elenco ruoli solo per chi gestisce assegnazioni (platform-admin).
rolesRouter.get('/', asyncHandler(hasRole('platform-admin')), asyncHandler(listRoles));
