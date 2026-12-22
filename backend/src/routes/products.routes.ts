import { Router } from 'express';

import {
    createProduct,
    deleteProduct,
    getProductById,
    listProducts,
    updateProduct
} from '../controllers/products.controller';
import { authMiddleware } from '../middlewares/auth.middleware';
import { hasRole } from '../middlewares/role.middleware';
import { asyncHandler } from '../utils/async-handler';

export const productsRouter = Router();

productsRouter.get('/', asyncHandler(listProducts));
productsRouter.get('/:productId', asyncHandler(getProductById));

// SEC-21: il catalogo globale e' configurazione della piattaforma.
productsRouter.post('/', asyncHandler(authMiddleware), asyncHandler(hasRole('platform-admin')), asyncHandler(createProduct));
productsRouter.patch('/:productId', asyncHandler(authMiddleware), asyncHandler(hasRole('platform-admin')), asyncHandler(updateProduct));
productsRouter.delete('/:productId', asyncHandler(authMiddleware), asyncHandler(hasRole('platform-admin')), asyncHandler(deleteProduct));
