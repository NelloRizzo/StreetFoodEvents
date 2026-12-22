import { Router } from 'express';

import {
    createEventProduct,
    deleteEventProduct,
    getEventProductById,
    listEventProducts,
    reorderEventProducts,
    updateEventProduct
} from '../controllers/event-products.controller';
import { authMiddleware } from '../middlewares/auth.middleware';
import { hasRole } from '../middlewares/role.middleware';
import { asyncHandler } from '../utils/async-handler';

export const eventProductsRouter = Router();

eventProductsRouter.get('/', asyncHandler(listEventProducts));
eventProductsRouter.get('/:epId', asyncHandler(getEventProductById));

eventProductsRouter.use(asyncHandler(authMiddleware));
// SEC-21: scritture di menu evento. Lo scope evento/stand e' verificato nel controller
// (l'id non e' nel path: arriva nel body), qui si esclude l'utente senza ruoli.
eventProductsRouter.use(asyncHandler(hasRole(['platform-admin', 'event-admin', 'stand-admin'])));

eventProductsRouter.post('/', asyncHandler(createEventProduct));
eventProductsRouter.patch('/reorder', asyncHandler(reorderEventProducts));
eventProductsRouter.patch('/:epId', asyncHandler(updateEventProduct));
eventProductsRouter.delete('/:epId', asyncHandler(deleteEventProduct));
