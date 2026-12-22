import { Router } from 'express';

import {
    createUser,
    deleteUser,
    getUserById,
    getUserByIdForSelect,
    listUsers,
    listUsersForSelect,
    resendInvite,
    updateUser
} from '../controllers/users.controller';
import { authMiddleware } from '../middlewares/auth.middleware';
import { hasRole } from '../middlewares/role.middleware';
import { asyncHandler } from '../utils/async-handler';

export const usersRouter = Router();

usersRouter.use(asyncHandler(authMiddleware));

// SEC-21 D1: endpoint leggero per selettore cliente cassa.
// Lo scope dell'eventId (che e' in query, non nel path) e' verificato nel controller.
usersRouter.get('/select', asyncHandler(hasRole(['platform-admin', 'event-admin', 'event-cashier', 'stand-admin', 'cashier'])), asyncHandler(listUsersForSelect));
usersRouter.get('/select/:userId', asyncHandler(hasRole(['platform-admin', 'event-admin', 'event-cashier', 'stand-admin', 'cashier'])), asyncHandler(getUserByIdForSelect));

// Lista completa e dettaglio: solo platform-admin
usersRouter.get('/', asyncHandler(hasRole('platform-admin')), asyncHandler(listUsers));
usersRouter.get('/:userId', asyncHandler(hasRole('platform-admin')), asyncHandler(getUserById));

usersRouter.post('/', asyncHandler(hasRole('platform-admin')), asyncHandler(createUser));
usersRouter.post('/:userId/resend-invite', asyncHandler(hasRole('platform-admin')), asyncHandler(resendInvite));
usersRouter.patch('/:userId', asyncHandler(hasRole('platform-admin')), asyncHandler(updateUser));
usersRouter.delete('/:userId', asyncHandler(hasRole('platform-admin')), asyncHandler(deleteUser));
