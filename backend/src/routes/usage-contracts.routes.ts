import { Router } from 'express';

import {
    createUsageContract,
    deleteUsageContract,
    getUsageContract,
    listUsageContracts,
    updateUsageContract,
} from '../controllers/usage-contracts.controller';
import { authMiddleware } from '../middlewares/auth.middleware';
import { hasRole } from '../middlewares/role.middleware';
import { asyncHandler } from '../utils/async-handler';

export const usageContractsRouter = Router();

usageContractsRouter.use(asyncHandler(authMiddleware));
// SEC-21 D5: contratti d'uso visibili/gestibili solo da platform-admin o event-admin.
usageContractsRouter.use(asyncHandler(hasRole(['platform-admin', 'event-admin'])));

usageContractsRouter.get('/', asyncHandler(listUsageContracts));
usageContractsRouter.post('/', asyncHandler(createUsageContract));
usageContractsRouter.get('/:id', asyncHandler(getUsageContract));
usageContractsRouter.patch('/:id', asyncHandler(updateUsageContract));
usageContractsRouter.delete('/:id', asyncHandler(deleteUsageContract));
